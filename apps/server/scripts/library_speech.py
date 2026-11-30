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
                model = transcribe_cpp.Model(model_path, backend="cpu")
                loaded_path = model_path
            pcm = open(request["pcm"], "rb").read()
            samples = array.array("f")
            samples.frombytes(pcm)
            language = request.get("language") or None
            result = transcribe_cpp.transcribe(
                model,
                samples,
                language=language,
                timestamps="none",
            )
            payload = {"ok": True, "text": (result.text or "").strip()}
        except Exception as err:
            payload = {"ok": False, "error": str(err)}
        protocol.write(json.dumps(payload) + "\n")
        protocol.flush()


if __name__ == "__main__":
    main()
