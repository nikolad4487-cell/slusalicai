import { pipeline, env } from "@huggingface/transformers";
env.allowLocalModels = false;
self.onmessage = async ({ data: { samples, language } }) => {
  try {
    const model = await pipeline(
      "automatic-speech-recognition",
      "onnx-community/whisper-base",
      {
        dtype: "q8",
        device: "wasm",
        progress_callback: (progress: any) => {
          if (progress.status === "progress")
            self.postMessage({
              message:
                "Preuzimam model govora · " +
                Math.round(progress.progress) +
                " %",
            });
        },
      },
    );
    const cues = [];
    // Transcribe every window independently; the model returns relative timestamps.
    for (let offset = 0; offset < samples.length; offset += 25 * 16000) {
      const segment = samples.slice(offset, offset + 25 * 16000);
      const start = offset / 16000,
        end = start + segment.length / 16000;
      self.postMessage({
        message:
          "Prepoznajem riječi · " +
          Math.floor(start) +
          " / " +
          Math.ceil(samples.length / 16000) +
          " s",
      });
      const result = await model(segment, {
        language,
        task: "transcribe",
        return_timestamps: true,
      });
      const speech = Array.isArray(result) ? result[0] : result;
      for (const c of speech.chunks || []) {
        const from = start + (c.timestamp[0] ?? 0),
          to = Math.min(
            end,
            start + (c.timestamp[1] ?? segment.length / 16000),
          );
        if (c.text.trim() && to > from)
          cues.push({ start: from, end: to, text: c.text.trim() });
      }
    }
    self.postMessage({ cues });
  } catch {
    self.postMessage({
      error:
        "Prepoznavanje nije uspjelo. Provjeri vezu i dostupnu memoriju ili upotrijebi unesene stihove.",
    });
  }
};
