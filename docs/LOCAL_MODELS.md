# Use a local model

Home, Tasks and Review show Total tasks and Total time (the sum of each open task's estimated effort). Product behaviour is in the [README](../README.md). How the Rules pipeline and Hindi models fit together is in [HINGLISH.md](HINGLISH.md).

## A. Docker (judges)

Downloaded models run with `pnpm dev` on the computer that has the file and Ollama. The `node:20-alpine` app container has no Ollama, Python, ffmpeg, or transcribe.cpp. In Docker, set `OLLAMA_BASE_URL` and `LOCAL_LLM_URL` to an Ollama process already running on the host. For a one-command demo use:

- Browser speech + Rules (defaults, no keys), or
- a cloud key on the Models page, or
- a model server on the **host**, pointed at with `LOCAL_LLM_URL`, `LOCAL_STT_URL`, and/or `OLLAMA_BASE_URL` (Compose defaults use `host.docker.internal`).

```yaml
# docker-compose.yml (excerpt)
LOCAL_LLM_URL: ${LOCAL_LLM_URL:-http://host.docker.internal:11434/v1/chat/completions}
OLLAMA_BASE_URL: ${OLLAMA_BASE_URL:-http://host.docker.internal:11434}
LOCAL_STT_URL: ${LOCAL_STT_URL:-http://host.docker.internal:8000/v1/audio/transcriptions}
```

## B. Native Windows (`pnpm dev`)

Install the programs below, then use **Models** in the app. Downloads land in `apps/server/data/models`. A clone does not include model files or these programs. Run every command from the repository folder in PowerShell.

### Task understanding (Ollama)

```powershell
winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
```

Quit and reopen the terminal, then `ollama --version`. Start the app with `pnpm dev`. Open **Models → Task understanding → On this computer**, **Download**, then **Use**. R.U.B.I. registers the file with Ollama as `rubi-<id>`. If Ollama is not running, **Rules** stays in use.

Hindi and Hinglish downloads. A 6 GB GPU can run the Q4_K_M files below with a 4096 context. Llama 3.1 8B is tight on 6 GB; use that context length or partial CPU offload. The app leaves the Ollama tags alone. When Ollama is already running, pull an equivalent yourself:

| Model | Download size | License line | 6 GB GPU | Ollama tag |
| :--- | :--- | :--- | :--- | :--- |
| Qwen 2.5 7B Instruct | 4,683,074,240 bytes (~4.4 GB), Q4_K_M | Qwen2.5 by Alibaba Cloud (Apache-2.0) | Yes. Weights are about 4.7 GB. Context 4096. | `qwen2.5:7b` (~4.7 GB) |
| Llama 3.1 8B Instruct | 4,920,739,232 bytes (~4.6 GB), Q4_K_M | Built with Llama | Tight. Context 4096, or partial CPU offload. | `llama3.1:8b` (~4.9 GB) |
| Gemma 3 4B | 2,489,757,856 bytes (~2.3 GB), Q4_K_M | Gemma is provided under the Gemma Terms of Use | Yes, comfortable. | `gemma3:4b` (~3.3 GB) |

```powershell
ollama pull qwen2.5:7b
ollama pull llama3.1:8b
ollama pull gemma3:4b
```

### Speech to text (downloaded speech models)

```powershell
winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements
winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
New-Item -ItemType Directory -Force -Path apps\server\data\bin | Out-Null
curl.exe -L --fail -o apps\server\data\bin\transcribe-native.tar.gz https://github.com/handy-computer/transcribe.cpp/releases/download/v0.5.2/transcribe-native-0.5.2-windows-x86_64-cpu-vulkan.tar.gz
tar -xzf apps\server\data\bin\transcribe-native.tar.gz -C apps\server\data\bin
curl.exe -L --fail -o apps\server\data\bin\transcribe_cpp.whl https://github.com/handy-computer/transcribe.cpp/releases/download/v0.5.2/transcribe_cpp-0.5.2-py3-none-any.whl
New-Item -ItemType Directory -Force -Path apps\server\data\bin\whl | Out-Null
tar -xf apps\server\data\bin\transcribe_cpp.whl -C apps\server\data\bin\whl
```

Open **Models → Speech to text → On this computer**, **Download**, then **Use**. The mic is sent as raw 16 kHz mono audio.

**Translate speech to English** (Models, on a connected speech provider) sends audio through Whisper's translations endpoint. It applies to a local speech server, OpenAI Whisper models, and Groq `whisper-large-v3`. On Groq, turbo falls back to `whisper-large-v3`. A downloaded speech file that supports translation shows **Translate to English** on its card.

Optional overrides if programs are not in the normal place:

```powershell
$env:RUBI_OLLAMA = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
$env:RUBI_TRANSCRIBE_DIR = "apps\server\data\bin\transcribe-native-windows-x86_64-cpu-vulkan"
$env:RUBI_TRANSCRIBE_PYTHONPATH = "apps\server\data\bin\whl"
```

## C. Native macOS / Linux

```bash
# Task understanding
brew install ollama
# or: curl -fsSL https://ollama.com/install.sh | sh
ollama serve
ollama pull llama3.2
ollama pull qwen2.5:7b
ollama pull llama3.1:8b
ollama pull gemma3:4b
```

For speech, run a faster-whisper (or other OpenAI-compatible) server on port 8000 and set `LOCAL_STT_URL=http://localhost:8000/v1/audio/transcriptions` (see `.env.example`).

## Request formats the server sends

**LLM** (OpenAI chat completions):

```json
{
  "model": "<model id>",
  "temperature": 0.1,
  "messages": [
    { "role": "system", "content": "…" },
    { "role": "user", "content": "…" }
  ]
}
```

Ollama requests also send `"format": "json"`. The understand call waits 12 seconds, then uses Rules.

**STT**: multipart form with fields `file` and `model`, with a **12 s** timeout.

`OLLAMA_BASE_URL` (optional) overrides the Ollama HTTP origin used for `/api/tags` and related calls. If unset, the origin of `LOCAL_LLM_URL` is used, then `http://127.0.0.1:11434`.
