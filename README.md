## Narration preparation (v0.7.5)

Before synthesis, text is normalized for spoken output: Unicode vulgar fractions are expanded into words, common recipe measurement abbreviations are expanded, degree symbols are spoken as “degrees,” and source line/paragraph breaks are rendered as short/long pauses. The pause timings are 240 ms for a line break and 480 ms for a blank-line paragraph break.

# MultiDocs2Vox v0.7.6

**From documents to natural-sounding audio.**


## v0.7.2 natural narration pauses

Preserves source line and paragraph boundaries through chunking. Short line breaks (including list-item boundaries) add approximately 240 ms of silence; blank-line paragraph boundaries add approximately 480 ms. The pauses are inserted into the exported audio, not spoken as text. Sentence-only text remains continuous. Pause audio is inserted during MP3 assembly, so it does not require extra Kokoro synthesis calls.

## v0.7.1 narration cleanup

Adds a conservative cleanup pass immediately before text is split into speech segments. It removes common bullet/dingbat markers, Markdown heading/list/emphasis/code delimiters, stray caret symbols that Kokoro may announce as “circumflex,” and decorative divider rows. Clear exponent notation such as `x^2` is converted to “x to the power of 2.” Paragraphs and ordinary punctuation are preserved.

Run `npm run check` to execute the syntax checks and narration-cleanup regression tests.
A Windows desktop application that turns EPUB books and common text documents into locally generated audio. Speech synthesis runs on-device with a private Kokoro worker; document contents are not uploaded to a cloud TTS service.

## Supported input formats

- **EPUB** — imports the book navigation and chapter structure.
- **TXT** — supports UTF-8, UTF-16 little-endian/big-endian, and a Windows-1252 fallback.
- **RTF** — extracts formatted text and paragraph breaks.
- **DOCX** — extracts document paragraphs and uses Word heading styles when available to suggest sections.
- **DOC** — extracts text from legacy binary Word documents using a pure-JavaScript parser.
- **PDF** — extracts selectable text and PDF title/author metadata where available.

The import pipeline normalizes these formats into one document model, then uses the same section selection, Kokoro voice settings, preview cache, cancellation, and MP3/M4B export pipeline. Documents with no detectable chapter structure are imported as one section; users can narrate the whole document or use the section selector to choose what to include.

### PDF limitations

PDF support currently extracts embedded/selectable text. Scanned PDFs that contain only page images are not OCR'd; the application reports when no usable text is found rather than generating a blank audio file. Complex multi-column layouts, tables, headers, footers, and unusual reading order may need manual review. Password-protected PDFs are not currently supported through the import interface.

### Document structure

EPUB navigation is preserved. DOCX heading styles and common explicit headings such as `Chapter 1`, `Part II`, `Prologue`, and `Appendix` are used to suggest sections in other formats. A plain text or PDF document without recognizable headings remains a single section. This release does not yet include a full document editor for manually splitting/merging sections or OCR for scanned PDFs.

## First launch and local speech engine

The first launch requires an internet connection and downloads:

- A verified `uv` runtime and a private Python 3.12 environment.
- The Kokoro dependencies: `kokoro-onnx==0.6.1`, `onnxruntime==1.31.1`, NumPy and SoundFile.
- The Kokoro-82M ONNX model and voice pack (approximately 354 MB), both checked against pinned SHA-256 digests.

The setup screen locks the application while the engine is prepared, shows one live setup message at a time with an overall progress bar and download sizes, then switches to a compact Ready state. Later launches reuse the installed runtime and model. After setup, narration works offline.

## Inference implementation

- One persistent Kokoro model/session is loaded and kept warm for the lifetime of the worker.
- ONNX Runtime is explicitly pinned to `CPUExecutionProvider`, matching TTSNative's implementation rather than the slower CUDA path observed in earlier tests.
- Speech is generated using `Kokoro.create(text, voice, speed, lang)` and written as 24 kHz WAV before conversion by the FFmpeg pipeline.
- Long document content is split into bounded text chunks before synthesis.

## Features

- Local document import and text extraction.
- EPUB chapter navigation and section selection for other formats.
- Kokoro voice selection, speaking speed, and a fixed-sample voice preview.
- Persistent preview cache keyed by voice, speed, and preview text.
- Progress reporting and cancellation between synthesis chunks.
- Single MP3, separate MP3 per section, and M4B export with chapter metadata.
- Local processing; no cloud TTS subscription or API token.

## Windows installer and GitHub releases

The project is configured to produce a Windows NSIS `.exe` installer. Push a version tag (for example, `v0.7.1`) to the GitHub repository. The included GitHub Actions workflow builds the installer on a Windows runner, attaches the `.exe` to the GitHub Release, and retains a downloadable workflow artifact. You can also run the workflow manually from the Actions tab.

The installer is unsigned. Windows SmartScreen may display an “unrecognized app” warning until the application has an established reputation or is signed with a code-signing certificate. No publisher identity or signing certificate is configured.

## Build from source

Windows 11 x64, Node.js 22+, npm:

```powershell
npm install
npm run check
npm run dist
```

The installer is written to `dist/`. It does not bundle the approximately 354 MB Kokoro model or Python runtime; the application downloads and verifies those on first launch. No system-wide Python installation is required.

## Testing note

`npm run check` validates JavaScript syntax. The document extractors depend on the packages declared in `package.json`; run `npm install` before testing. The Windows installer workflow runs the syntax check before packaging. This source package has not been exercised against a representative corpus of real-world DOC, DOCX, RTF, PDF, and TXT files or through a packaged Windows build in this environment. In particular, verify PDF reading order and legacy DOC compatibility with sample documents before treating those formats as production-hardened.

## Third-party components

The application uses Mammoth for DOCX text extraction, PDF.js for PDF text extraction, Word Extractor for legacy DOC files, and `@iarna/rtf-to-html` for RTF conversion. See `THIRD_PARTY_NOTICES.md` and the package metadata for component licensing and attribution.
