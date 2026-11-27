# SPDX-License-Identifier: MIT
# Based on the Kokoro inference lifecycle used by TTSNative (Carson McRae, MIT).
# Model weights: Kokoro-82M, Apache-2.0. See THIRD_PARTY_NOTICES.md.
"""Persistent local Kokoro worker. JSON-lines protocol over stdin/stdout."""
from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from pathlib import Path
from typing import Any

LANGUAGES = {
    "a": "en-us", "b": "en-gb", "e": "es", "f": "fr-fr",
    "h": "hi", "i": "it", "j": "ja", "p": "pt-br", "z": "cmn",
}


def send(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=True, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    args = parser.parse_args()
    model_dir = Path(args.model_dir)
    model_path = model_dir / "kokoro-v1.0.onnx"
    voices_path = model_dir / "voices-v1.0.bin"

    try:
        # Match TTSNative: disable ORT telemetry and explicitly pin CPUExecutionProvider.
        os.environ.setdefault("ORT_DISABLE_TELEMETRY", "1")
        import onnxruntime as ort
        ort.disable_telemetry_events()
        from kokoro_onnx import Kokoro
        import soundfile as sf
        import numpy as np

        session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        model = Kokoro.from_session(session, str(voices_path))
        voice_ids = sorted(model.get_voices())
        send({
            "type": "ready",
            "voices": [
                {
                    "id": voice_id,
                    "name": voice_id.split("_", 1)[-1].replace("_", " ").title(),
                    "language": LANGUAGES.get(voice_id[:1], "en-us"),
                }
                for voice_id in voice_ids
            ],
            "provider": session.get_providers(),
        })

        for raw in sys.stdin:
            request_id = None
            try:
                request = json.loads(raw)
                request_id = request.get("id")
                command = request.get("command")
                if command == "shutdown":
                    send({"id": request_id, "ok": True})
                    return 0
                if command != "synthesize":
                    send({"id": request_id, "ok": False, "error": "Unknown worker command."})
                    continue

                text = str(request.get("text", "")).strip()
                # Remove escaped lone surrogates before Kokoro UTF-8 tokenization.
                text = "".join(ch for ch in text if not 0xD800 <= ord(ch) <= 0xDFFF)
                voice = str(request.get("voice", "af_heart"))
                speed = min(2.0, max(0.5, float(request.get("speed", 1.0))))
                output_path = Path(str(request.get("outputPath", "")))
                if not text:
                    raise ValueError("Cannot synthesize empty text.")
                if voice not in voice_ids:
                    raise ValueError(f"Unknown Kokoro voice: {voice}")
                lang = LANGUAGES.get(voice[:1], "en-us")
                samples, sample_rate = model.create(text, voice=voice, speed=speed, lang=lang)
                audio = np.asarray(samples, dtype=np.float32)
                if audio.size == 0 or not np.isfinite(audio).all():
                    raise RuntimeError("Kokoro returned empty or invalid audio.")
                output_path.parent.mkdir(parents=True, exist_ok=True)
                sf.write(str(output_path), audio, int(sample_rate), format="WAV", subtype="PCM_16")
                send({
                    "id": request_id,
                    "ok": True,
                    "duration": float(audio.size / int(sample_rate)),
                    "sampleRate": int(sample_rate),
                })
            except Exception as exc:  # report safe error details; keep the worker alive
                send({"id": locals().get("request_id"), "ok": False, "error": f"{type(exc).__name__}: {exc}"})
    except Exception as exc:
        send({"type": "fatal", "error": f"{type(exc).__name__}: {exc}"})
        traceback.print_exc(file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
