# Use a local model

## Software

The app itself needs Node.js 20 or newer and pnpm. A downloaded model also needs the program that runs it:

| Job | Software |
| --- | --- |
| Task understanding | [Ollama](https://ollama.com) |
| Speech to text | Python 3.12, ffmpeg, and the speech program in section 2 |

What these programs do once **Use** is on:

- A decision model only adds or changes a task the person said. It does not invent a subject, and it updates an existing task instead of adding a copy. A spoken reminder ("tomorrow at 7", "kal 7 baje", "2 hours before") is saved on that task. "Remind me" with no clock uses the offset in Settings. Marking a task done marks its subtasks done.
- Speech records raw 16 kHz mono audio, not a compressed browser recording. A streaming model is fed in short pieces. An NVIDIA GPU is used when that chip is present. Hinglish leaves language detection to the model. English uses `en-US` and Hindi uses `hi-IN`.
- Home, Tasks and Review show Total tasks and Total time (the sum of each open task's estimated effort).

The rest of the product behavior is in the [README](../README.md).

You do not edit any code. Install the programs below, then use **Models** in the app. R.U.B.I. saves downloads in `apps/server/data/models` and runs them with those programs.

A clone from GitHub does not include model files or these programs.

Run every command from the repository folder in PowerShell.

## 1. Task understanding (Gemma and the other decision models)

Install Ollama:

```powershell
winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
```

Quit and reopen the terminal, then check it:

```powershell
ollama --version
```

Start the app:

```powershell
pnpm dev
```

Open **Models → Task understanding → On this computer**. Click **Download** on the model you want, then **Use**.

R.U.B.I. registers that file with Ollama as `rubi-<id>` and selects it. The first task can take longer while Ollama loads the file. If Ollama is not running, **Rules** stays in use.

A file that is already in `apps/server/data/models` with the catalog file name shows as downloaded. Click **Use**. You do not copy it anywhere else.

## 2. Speech to text (downloaded speech models)

Downloaded speech files need three programs that are not inside the repository: Python, ffmpeg, and the speech program.

```powershell
winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements
winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
```

Quit and reopen the terminal. Then download the speech program next to the model folder:

```powershell
New-Item -ItemType Directory -Force -Path apps\server\data\bin | Out-Null
curl.exe -L --fail -o apps\server\data\bin\transcribe-native.tar.gz https://github.com/handy-computer/transcribe.cpp/releases/download/v0.5.2/transcribe-native-0.5.2-windows-x86_64-cpu-vulkan.tar.gz
tar -xzf apps\server\data\bin\transcribe-native.tar.gz -C apps\server\data\bin
curl.exe -L --fail -o apps\server\data\bin\transcribe_cpp.whl https://github.com/handy-computer/transcribe.cpp/releases/download/v0.5.2/transcribe_cpp-0.5.2-py3-none-any.whl
New-Item -ItemType Directory -Force -Path apps\server\data\bin\whl | Out-Null
tar -xf apps\server\data\bin\transcribe_cpp.whl -C apps\server\data\bin\whl
py -3 --version
ffmpeg -version
```

Start the app with `pnpm dev` if it is not already running.

Open **Models → Speech to text → On this computer**. Click **Download**, then **Use**.

The microphone is sent to that program as 16 kHz mono audio. A streaming model receives it in short pieces, and an NVIDIA GPU is used when the computer has one. The first transcription loads the file, so that one takes longer. Browser speech and cloud speech still work if this program is missing. The next time the server starts, a model already marked in use is selected again when the file and this program are still there.

## 3. What you do not change

Do not edit source files, Docker, or environment files for this setup. `pnpm dev` already looks in `apps/server/data`. Those folders are gitignored.

Optional overrides, only if the programs are not in the normal place:

```powershell
$env:RUBI_OLLAMA = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
$env:RUBI_TRANSCRIBE_DIR = "apps\server\data\bin\transcribe-native-windows-x86_64-cpu-vulkan"
$env:RUBI_TRANSCRIBE_PYTHONPATH = "apps\server\data\bin\whl"
```
