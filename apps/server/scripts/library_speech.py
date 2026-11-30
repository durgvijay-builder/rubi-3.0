"""Transcribe 16 kHz mono float32 audio with a local speech model.

The native library stays on this computer. A clone of the repository does not
include it. The parent process sets TRANSCRIBE_LIBRARY and PYTHONPATH.
"""

from __future__ import annotations

import array
import json
import os
import sys

# Native libraries write progress to the process stdout. Keep that off the
# protocol pipe so R.U.B.I. only reads READY and JSON lines.
protocol = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
os.dup2(2, 1)

import transcribe_cpp


def preferred_device():
    try:
        devices = transcribe_cpp.backends()
    except Exception:
        return None
    discrete = [
        device
        for device in devices
        if device.device_type == "gpu" and "nvidia" in (device.description or "").lower()
    ]
    if discrete:
        return discrete[0]
    gpus = [device for device in devices if device.device_type == "gpu"]
    return gpus[0] if gpus else None


def open_model(model_path: str):
    device = preferred_device()
    if device is not None:
        try:
            return transcribe_cpp.Model(model_path, backend="vulkan", device=device)
        except Exception:
            pass
    return transcribe_cpp.Model(model_path, backend="auto")


def trim_edges(samples: array.array) -> array.array:
    sample_rate = 16000
    if len(samples) < sample_rate // 5:
        return samples
    window = sample_rate // 50
    threshold = 0.015

    def loud(start: int) -> bool:
        end = min(len(samples), start + window)
        if end <= start:
            return False
        total = 0.0
        for index in range(start, end):
            value = samples[index]
            total += value * value
        return (total / (end - start)) ** 0.5 >= threshold

    first = 0
    while first < len(samples) and not loud(first):
        first += window
    last = len(samples)
    while last > first and not loud(max(0, last - window)):
        last -= window
    pad = int(sample_rate * 0.2)
    start = max(0, first - pad)
    end = min(len(samples), last + pad)
    if end - start < sample_rate // 5:
        return samples
    return samples[start:end]


def _is_unsupported_language(err: BaseException) -> bool:
    text = str(err).lower()
    return "unsupported language" in text or "status 10" in text


def _transcribe_once(model, samples: array.array, language: str | None) -> str:
    if not getattr(model.capabilities, "supports_streaming", False):
        result = transcribe_cpp.transcribe(model, samples, language=language, timestamps="none")
        return (result.text or "").strip()

    session = model.session()
    try:
        stream = session.stream(language=language, timestamps="none")
        step = 8000
        for start in range(0, len(samples), step):
            stream.feed(samples[start : start + step])
        stream.finalize()
        text = stream.text().full or ""
        stream.reset()
        return text.strip()
    except Exception as err:
        if _is_unsupported_language(err):
            raise
        # Non-language stream failures fall through to the batch path below.
    finally:
        session.close()
    result = transcribe_cpp.transcribe(model, samples, language=language, timestamps="none")
    return (result.text or "").strip()


def transcribe_samples(model, samples: array.array, language: str | None) -> str:
    samples = trim_edges(samples)
    try:
        return _transcribe_once(model, samples, language)
    except Exception as err:
        # Some GGUFs advertise en/hi but reject an explicit code at run time.
        if language and _is_unsupported_language(err):
            return _transcribe_once(model, samples, None)
        raise


def main() -> None:
    model = None
    loaded_path = None
    protocol.write("READY\n")
    protocol.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            model_path = request["model"]
            if model is None or loaded_path != model_path:
                if model is not None:
                    model.close()
                model = open_model(model_path)
                loaded_path = model_path
            pcm = open(request["pcm"], "rb").read()
            samples = array.array("f")
            samples.frombytes(pcm)
            language = request.get("language") or None
            payload = {"ok": True, "text": transcribe_samples(model, samples, language)}
        except Exception as err:
            payload = {"ok": False, "error": str(err)}
        protocol.write(json.dumps(payload) + "\n")
        protocol.flush()


if __name__ == "__main__":
    main()
