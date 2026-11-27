# Third-party runtime notices

This application automatically provisions its local Kokoro runtime on first launch. It does not require the separate TTSNative desktop application or its API.

- **TTSNative Kokoro engine implementation** — Based on the Kokoro engine lifecycle and inference approach in TTSNative by Carson McRae, MIT License. Source: https://github.com/carsonmcrae/ttsnative. This application reuses the same `kokoro-onnx` inference library and mirrors the upstream engine's persistent model session, explicit CPU provider, native pace control, and `Kokoro.create()` synthesis call. It does not copy the full TTSNative application or server.
- **kokoro-onnx 0.6.1** — MIT License. Source: https://github.com/thewh1teagle/kokoro-onnx
- **Kokoro-82M ONNX model and voice data** — Apache-2.0 model weights. Source: https://huggingface.co/hexgrad/Kokoro-82M. The model files are downloaded from the upstream kokoro-onnx `model-files-v1.1` release and SHA-256 verified against the TTSNative model manifest.
- **ONNX Runtime 1.31.1** — MIT License. Source: https://onnxruntime.ai/
- **uv 0.13.10** — Astral, MIT OR Apache-2.0. Source: https://github.com/astral-sh/uv. The Windows x64 executable is downloaded from the official release and SHA-256 verified before use.
- **NumPy** — BSD-3-Clause. Source: https://numpy.org/
- **SoundFile** — BSD-3-Clause. Source: https://python-soundfile.readthedocs.io/
- **eSpeak NG / phonemization dependencies** — Installed as transitive dependencies of `kokoro-onnx`; see their respective package and project license notices.

Runtime dependencies are installed into the application's private user-data directory. The first launch requires an internet connection to download the runtime, Python environment, packages, and approximately 354 MB of Kokoro model and voice files. Once provisioned, synthesis runs locally and can run offline.

## Document import dependencies added in v0.7.0

- **Mammoth** — BSD-2-Clause License. Source: https://github.com/mwilliamson/mammoth.js
- **PDF.js (`pdfjs-dist`)** — Apache-2.0 License. Source: https://github.com/mozilla/pdf.js
- **Word Extractor** — MIT License. Source: https://github.com/morungos/node-word-extractor
- **`@iarna/rtf-to-html`** — ISC License. Source: https://github.com/iarna/rtf-to-html
