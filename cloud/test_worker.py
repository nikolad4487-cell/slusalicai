"""Contract checks without a GPU, network, or real credentials."""
import os
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from ace_modal import bucket, gateway, render


class WorkerTest(unittest.TestCase):
    def test_inference_parameters(self):
        for voice, lyrics, expected in [
            ("male", "Čujem žubor", "Čujem žubor"),
            ("female", "", "Novi stih"),
            ("instrumental", "", "[Instrumental]"),
        ]:
            with TemporaryDirectory() as folder:
                def generate(dit, lm, params, config, save_dir):
                    self.assertEqual(params.lyrics, expected)
                    self.assertEqual(params.instrumental, voice == "instrumental")
                    if not params.instrumental:
                        self.assertEqual(params.vocal_language, "hr")
                    self.assertEqual(params.duration, 360)
                    self.assertEqual(config.batch_size, 1)
                    path = Path(save_dir) / "test.wav"
                    path.write_bytes(b"fixture")
                    return SimpleNamespace(success=True, audios=[{"path": str(path)}])

                mock = SimpleNamespace(GenerationParams=SimpleNamespace, GenerationConfig=SimpleNamespace,
                                       generate_music=generate,
                                       create_sample=lambda *a, **kw: SimpleNamespace(success=True, lyrics="Novi stih"))
                with patch.dict(sys.modules, {"acestep.inference": mock}):
                    render(dict(voice=voice, lyrics=lyrics, language="hr", format="wav",
                                prompt="probe", genre="pop", duration=360), None, None, folder)

    def test_storage_signature(self):
        endpoint = "https://test.storage.supabase.co/storage/v1/s3"
        with patch.dict(os.environ, STORAGE_ENDPOINT=endpoint + "/", STORAGE_REGION="eu-west-1",
                        STORAGE_ACCESS_KEY_ID="test", STORAGE_SECRET_ACCESS_KEY="fake"):
            client = bucket()
            with patch.object(client, "head_object"), patch("ace_modal.bucket", return_value=client):
                uid = str(uuid4())
                result = gateway.local(dict(action="status", id=uid, format="mp3"))
                for url in (result["url"], result["download"]):
                    self.assertTrue(url.startswith(f"{endpoint}/songs/tracks/{uid}.mp3?"))
                    self.assertIn("X-Amz-Signature=", url)
                    self.assertIn("X-Amz-Expires=900", url)

    def test_private_links(self):
        with patch("ace_modal.bucket") as client:
            client.return_value.generate_presigned_url.return_value = "test"
            result = gateway.local(dict(action="status", id=str(uuid4()), format="mp3"))
            self.assertEqual(result["state"], "ready")
            for call in client.return_value.generate_presigned_url.call_args_list:
                self.assertEqual(call.kwargs["ExpiresIn"], 900)


if __name__ == "__main__":
    unittest.main()
