"""Private, scale-to-zero ACE-Step 1.5 worker for Slušalica."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

import modal

app = modal.App("slusalicai-ace")
secrets = [modal.Secret.from_name("slusalicai-r2")]
storage_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]", "boto3==1.45.10"
)
# Commit recorded in the supplied ACE-Step-1.5-main.zip archive.
revision = "2e59c9d00d62c86ddb3d3b779203a20663f001f7"
root = "/opt/ace"
gpu_image = (
    storage_image.apt_install("git", "ffmpeg", "libsndfile1", "libgomp1")
    .pip_install("uv")
    .run_commands(
        f"git init {root} && cd {root} && git fetch --depth 1 "
        f"https://github.com/ace-step/ACE-Step-1.5.git {revision} && git checkout --detach FETCH_HEAD",
        f"cd {root} && uv sync --python 3.11 --frozen --no-dev && .venv/bin/python -m acestep.model_downloader --dir {root}/checkpoints",
    )
)


def bucket():
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3", region_name="auto",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      request_checksum_calculation="when_required"),
    )


def object_key(payload):
    if payload["format"] not in ("wav", "mp3"):
        raise ValueError("Invalid format")
    return f"songs/{UUID(payload['id'])}.{payload['format']}"


def render(payload, dit, lm, directory):
    from acestep.inference import GenerationConfig, GenerationParams, create_sample, generate_music

    instrumental = payload["voice"] == "instrumental"
    voice = "instrumental, no vocals" if instrumental else payload["voice"] + " lead vocals"
    caption = f"{payload['genre']}, {voice}, {payload['prompt']}"
    lyrics = "[Instrumental]" if instrumental else payload["lyrics"]
    if not lyrics.strip():
        sample = create_sample(lm, query=caption, instrumental=False, vocal_language=payload["language"])
        if not sample.success or not sample.lyrics.strip():
            raise RuntimeError("ACE lyric generation failed")
        lyrics = sample.lyrics
    if len(lyrics) >= 4096:
        raise ValueError("ACE lyric limit")
    params = GenerationParams(
        caption=caption, lyrics=lyrics, instrumental=instrumental,
        vocal_language="unknown" if instrumental else payload["language"],
        duration=payload["duration"], inference_steps=8,
        thinking=False, use_cot_caption=False, use_cot_language=False, use_cot_metas=False,
    )
    config = GenerationConfig(batch_size=1, audio_format=payload["format"])
    result = generate_music(dit, lm, params, config, save_dir=directory)
    if not result.success or not result.audios or not result.audios[0].get("path"):
        raise RuntimeError("ACE audio generation failed")
    file = Path(result.audios[0]["path"]).resolve()
    if not file.is_relative_to(Path(directory).resolve()) or not file.is_file() or not file.stat().st_size:
        raise RuntimeError("Missing output")
    return file


@app.cls(image=gpu_image, gpu="L40S", secrets=secrets, timeout=1800,
         max_containers=1, scaledown_window=60, retries=0)
class Studio:
    @modal.enter()
    def load(self):
        import sys
        import site
        os.chdir(root)
        packages = root + "/.venv/lib/python3.11/site-packages"
        site.addsitedir(packages)
        sys.path[:0] = [root, packages]
        from acestep.handler import AceStepHandler
        from acestep.llm_inference import LLMHandler

        self.dit = AceStepHandler()
        self.lm = LLMHandler()
        _, ok = self.dit.initialize_service(project_root=root, config_path="acestep-v15-turbo", device="cuda")
        if not ok:
            raise RuntimeError("Unable to load ACE-Step")
        _, ok = self.lm.initialize(checkpoint_dir=root + "/checkpoints",
                                   lm_model_path="acestep-5Hz-lm-1.7B", backend="pt", device="cuda")
        if not ok:
            raise RuntimeError("Unable to load ACE language model")

    @modal.method()
    def generate(self, payload: dict):
        key = object_key(payload)
        with TemporaryDirectory() as directory:
            file = render(payload, self.dit, self.lm, directory)
            mime = "audio/mpeg" if payload["format"] == "mp3" else "audio/wav"
            bucket().upload_file(str(file), os.environ["R2_BUCKET"], key,
                                 ExtraArgs={"ContentType": mime})
        return True


@app.function(image=storage_image, secrets=secrets, timeout=60)
@modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
def gateway(payload: dict):
    from botocore.exceptions import ClientError
    from fastapi import HTTPException

    key = object_key(payload)
    if payload["action"] == "generate":
        if (payload["duration"] not in (30, 180, 240, 300, 360)
                or payload["language"] not in ("hr", "en")
                or payload["voice"] not in ("male", "female", "instrumental")
                or len(payload["lyrics"]) >= 4096 or len(payload["prompt"]) > 400
                or len(payload["genre"]) > 60):
            raise HTTPException(400)
        return {"job": Studio().generate.spawn(payload).object_id}
    if payload["action"] != "status":
        raise HTTPException(400)
    s3 = bucket()
    args = {"Bucket": os.environ["R2_BUCKET"], "Key": key}
    try:
        s3.head_object(**args)
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        if not payload.get("job"):
            return {"state": "unknown"}
        try:
            modal.FunctionCall.from_id(payload["job"]).get(timeout=0)
        except TimeoutError:
            return {"state": "queued"}
        except Exception:
            return {"state": "failed"}
        return {"state": "unknown"}
    def sign(**options):
        return s3.generate_presigned_url("get_object", Params={**args, **options}, ExpiresIn=900)
    return {"state": "ready", "url": sign(),
            "download": sign(ResponseContentDisposition=f'attachment; filename="{Path(key).name}"')}
