# MultiDocs2Vox

**Created by Carl Oginski · [COLNAT SOFTWARE LLC](https://colnatsoft.com/)**

MultiDocs2Vox is an independent software showcase project published by COLNAT SOFTWARE LLC. Source code: [GitHub](https://github.com/d3NNEb/MultiDocs2Vox).

**From documents to natural-sounding audio.**

MultiDocs2Vox is a Windows desktop application that converts EPUB books and common text documents into audio using the Kokoro text-to-speech engine locally on your computer. Document contents are not sent to a cloud TTS service.

## Features

- Import EPUB, TXT, RTF, DOCX, legacy DOC, and PDF documents.
- Preserve EPUB navigation and chapter structure; detect common headings in other formats.
- Choose Kokoro voices and speaking speed.
- Preview voices, with cached previews to make switching voices faster.
- Clean common markup and bullet symbols from narration text.
- Preserve line and paragraph boundaries as natural pauses in generated audio.
- Monitor generation progress and cancel a generation.
- Export a complete recording, separate MP3 files by section, or an M4B file with chapter metadata.
- Keep document processing and speech synthesis local.

## Supported formats and limitations

| Format | Support |
|---|---|
| EPUB | Imports navigation and chapter structure |
| TXT | UTF-8, UTF-16 LE/BE, with Windows-1252 fallback |
| RTF | Extracts text and paragraph breaks |
| DOCX | Extracts paragraphs and uses Word heading styles where available |
| DOC | Extracts text from legacy binary Word documents |
| PDF | Extracts selectable/embedded text |

PDF files made only of scanned page images are not OCR'd. Complex multi-column layouts, tables, headers, footers, and unusual reading order may need review. Password-protected PDFs are not currently supported through the import interface. Documents without detectable headings are treated as a single section.

## First launch and offline use

The first launch requires an internet connection to download and prepare the local speech engine:

- A verified uv runtime and private Python 3.12 environment.
- Kokoro dependencies, including kokoro-onnx 0.6.1 and onnxruntime 1.31.1.
- The Kokoro-82M ONNX model and voice pack (approximately 354 MB), verified against pinned SHA-256 digests.

After setup, the installed runtime and model are reused, and narration works offline. The installer does not bundle the model or private Python runtime.

## Speech engine

The application uses a persistent Kokoro ONNX worker. ONNX Runtime is configured for CPUExecutionProvider. Speech is generated as 24 kHz WAV audio and then processed through the FFmpeg export pipeline. Long documents are divided into bounded text chunks for synthesis.

## Install

Download the Windows installer from the [Releases](https://github.com/d3NNEb/MultiDocs2Vox/releases) page when a release is available. The installer is currently unsigned, so Windows SmartScreen may show an unrecognized-app warning.

## Build from source

Requirements: Windows 11 x64, Node.js 22 or later, and npm.

```powershell
npm ci
npm run check
npm run dist
```

The installer is written to dist/. On first launch, the application downloads and verifies the local Kokoro runtime and model. A system-wide Python installation is not required.

## Testing status

The Windows NSIS installer has been generated successfully through GitHub Actions and has been installed and launched successfully on a Windows machine. `npm run check` runs JavaScript syntax checks and narration-cleanup/paragraph-pause regression tests. The application has not yet been validated against a representative corpus of real-world DOC, DOCX, RTF, PDF, and TXT files or through a complete end-to-end test of every export format. Please test document compatibility with your own sample files and report reproducible issues.

## Privacy

Speech synthesis runs locally after first-run setup. The application does not upload document contents to a cloud TTS provider. The first-run setup does require internet access to obtain the runtime, dependencies, model, and voice data.

## Credits and licensing

MultiDocs2Vox is released under the MIT License. Project development and publication are credited to Carl Oginski and COLNAT SOFTWARE LLC. It uses third-party open-source components and model/voice assets; see THIRD_PARTY_NOTICES.md for the attribution information currently identified. The third-party notice inventory should be reviewed against each packaged release, including bundled binaries and transitive dependencies.
