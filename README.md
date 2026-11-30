# R.U.B.I. (Responsive User Backlog & Intelligence)

R.U.B.I. 3.0 is a voice-first smart to-do web application built for Indian students and working professionals.

Tap the microphone and speak naturally in **English, Hindi, or Hinglish**. R.U.B.I. transcribes speech into text (**speech-to-text only** — there is no text-to-speech anywhere), cleans spoken fillers and self-corrections, extracts proposed task mutations (`add`, `reschedule`, `update`, `delete`, reminders, effort estimates, and dependencies), and opens a **Review screen** before anything is saved.

## Getting started note

Downloaded models, API keys, Ollama, and the local speech program stay on the computer that downloaded them. They are gitignored under `data/` and `.env`. This project is published on GitHub under **Mindset**, and that repository should stay private. A clone does not include those files, and it is not a public copy of anyone's laptop. After cloning, install Ollama and the speech program on the machine that will run the downloaded models.

## Defaults (no install beyond Docker or Node)

| Job | Default | Needs |
| :--- | :--- | :--- |
| Speech to text | Groq is selected on a fresh start, but it stays **Needs key** until you configure it. Use **Browser speech** with zero keys, or **Configure** a cloud key. | Browser speech needs internet and the browser speech service. Cloud needs that provider's API key. |
| Task understanding | **Rules** | Nothing. Offline, no key, no Ollama. |

A downloaded model runs only after its program is installed on that same computer. No code changes are required. Follow [Use a local model](docs/LOCAL_MODELS.md), then see [How speech and task understanding work](#how-speech-and-task-understanding-work).

## Quickstart (Zero-Config Docker)

No `.env` file or API keys are required to start the full stack:

```bash
docker compose up --build
```

Open **http://localhost:3000** once the container starts.

- `db` runs PostgreSQL 16 (`postgres:16-alpine`) with a healthcheck and named volume `rubi_pgdata`.
- `app` runs Prisma schema push (`db push`), an idempotent demo seed, and serves both the `/api/*` backend and the built React SPA on port `3000`.
- Downloaded model files persist in the named volume `rubi_models` (`RUBI_MODELS_DIR=/app/data/models`).
- Docker does **not** install or start Ollama or a local speech server. `LOCAL_STT_URL` and `LOCAL_LLM_URL` point at `host.docker.internal` so a server you already run on the host can be reached. On Linux, Compose adds `host.docker.internal` via `extra_hosts`.
- Optional keys and URLs belong in a `.env` file next to `docker-compose.yml` (see [.env.example](.env.example)). Compose forwards them into `app`. Keys can also be saved from the **Models** page and are stored only on the backend (masked in API responses).

## How speech and task understanding work

Two separate jobs. Speech writes the transcript. Task understanding proposes task changes from that transcript. Review still has to approve them.

### Speech to text

| Option | What it does | Requirement |
| :--- | :--- | :--- |
| Browser speech | Mic uses the browser Web Speech API (`en-IN`, `hi-IN`). | Internet. Some browsers (Brave shields, blocked speech service) show an unreachable error. Switch to a cloud model. |
| Cloud (Groq, OpenAI, Deepgram, ElevenLabs, Mistral, Gnani Prisma) | Recorded audio is sent to that provider. | **Configure** with an API key, then **Use**. **Use** is hidden until the provider is connected. Only one speech engine is in use at a time. |
| Local transcription server | Posts audio to an OpenAI-compatible URL (`LOCAL_STT_URL`, default `http://localhost:8000/v1/audio/transcriptions`). | You run that server yourself. R.U.B.I. does not start it. |
| Download models | Saves a GGUF speech file (Parakeet, Nemotron, Whisper, and others) under the models directory. **Use** transcribes with the local speech program (`transcribe.dll` plus Python) and ffmpeg. | The program is installed on that computer, next to the model files (`data/bin`). It is not in a GitHub clone. The first transcription loads the file, so it takes longer. |

### Task understanding (decision making)

| Option | What it does | Requirement |
| :--- | :--- | :--- |
| Rules | Built-in Hinglish/English rules. Dates, times, reminders, and simple commands. Always the fallback. | None. This is the default. |
| Cloud (Gemini, OpenAI, Groq, Anthropic, OpenRouter, OpenAI-compatible URL) | Hybrid: Rules run first, then the LLM. If the LLM fails, Rules keep the result. | **Configure** a key (or a custom base URL), then **Use**. |
| Local model server | OpenAI-compatible chat URL (`LOCAL_LLM_URL`, default Ollama at `http://localhost:11434/v1/chat/completions`). | Ollama, LM Studio, or similar already running. |
| Download models | Saves a decision GGUF (SpeakoFlow Mini, Gemma 3 1B, Gemma 4 E2B, and others). **Use** registers it with Ollama as `rubi-<id>` and selects it. | **Ollama installed and running** on the machine that serves the API. If Ollama is missing, the file stays on disk and Rules stays in use. On server start, a downloaded model already marked in use is selected again. |

Another provider that speaks the OpenAI HTTP API can be used without a new card: **OpenAI-compatible URL** for task understanding, or **Local transcription server** for speech.

## Local Development

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

To run the production single-port server locally after building:

```bash
pnpm start
```

Development uses the API on port `3001` and the Vite client on port `3000` (`pnpm dev`). Model downloads land in `data/models` unless `RUBI_MODELS_DIR` is set.

## Architecture

TypeScript monorepo managed with `pnpm` workspaces:

- `apps/client` — React 18, Vite, Tailwind CSS (backed by CSS custom properties for colors and sizes in `apps/client/src/styles/tokens.css`), Radix UI primitives, `lucide-react`, `motion/react`, and `sonner`.
- `apps/server` — Node.js, Express, Prisma ORM, PostgreSQL 16. Serves `/api/*` and the compiled client bundle on port `3000`.
- `packages/shared` — Shared TypeScript DTOs, Zod validation schemas, provider catalog, transcript clean-up, deterministic Hinglish rules engine, fuzzy task matcher, and dependency cycle checker.

## Key Capabilities

- **Speech-to-text only (no TTS)**: Cloud providers (Groq, OpenAI, Deepgram, ElevenLabs, Mistral, Gnani Prisma), **Browser speech (free, needs internet)** via the Web Speech API (`en-IN`, `hi-IN`), a local OpenAI-compatible transcription URL (`LOCAL_STT_URL`), and a one-click download catalog of speech GGUF files. A downloaded speech file is transcribed on this computer by the local speech program. That program is not part of a clone.
- **Hybrid Task Understanding (Rules + LLM)**: Built-in offline **Rules** (default, no key) plus optional Cloud or local LLMs (Gemini, OpenAI, Groq, Anthropic, OpenRouter, any OpenAI-compatible URL, Ollama, LM Studio). Rules run first for dates, times, and reminder offsets. If an external model is unreachable, R.U.B.I. falls back to Rules. Downloaded decision models run only through Ollama.
- **Model library**: **On this computer** lists Recommended and All models (languages, size, accuracy, speed). **Download** streams the file into `RUBI_MODELS_DIR`. **Use** on a cloud card appears only after that provider is configured, and only one engine per job is active. `GET /api/models/discover` lists models from a running Ollama or LM Studio server.
- **Mandatory Review Gate**: Nothing from voice is ever saved without approval. Review cards are tagged `New`, `Moved`, or `Removed` with inline `Edit`, `Reject`, `Approve`, `Approve all`, batch totals (`Total tasks`, `Total time`), and dependency cycle blocking.
- **10-Second Undo & Activity Log**: Batch approvals snapshot prior state for instant atomic rollback within 10 seconds and log readable activity entries.
- **Custom Dictionary & Spoken Corrections**: Handles fillers and spoken corrections (`"nahi"`, `"scratch that"`, `"actually"`) and applies custom Dictionary replacements (such as course or subject acronyms).
- **Persistent Reminders**: Fires in-app toasts and Browser Notifications while the app is open (never TTS).
- **Themes & Accessibility**: `Light` (default), `Dark`, and `System` themes via CSS custom properties (`data-theme` on `<html>`), centered dialog modals for task creation and editing, `prefers-reduced-motion` support, keyboard navigation, and a multi-page spotlight **Guided Tour** (Home, Tasks, Models, Settings).

## Ported Pure Logic (from `rubi-2.0`)

Only pure domain logic was ported from `durgvijay-builder/rubi-2.0` into `packages/shared`:

1. **Hinglish Time Anchors** (`HINGLISH_TIME_ANCHORS` in `packages/shared/src/index.ts`): maps `subah`, `savere`, `dopahar`, `shaam`/`sham`, `raat`, `kal`, and `parso` to structured default times and time slots.
2. **Date Resolver & 15-Minute Rounding** (`resolveHinglishDateTime`, `roundToNearest15Minutes` in `packages/shared/src/index.ts`): resolves relative days, `Asia/Kolkata` orientation, explicit `baje`/`am`/`pm` times, and nearest 15-minute rounding.
3. **Intent Router** (`routeVoiceIntent` in `packages/shared/src/index.ts`): routes Hinglish and English utterances into `add`, `reschedule`, `update`, `delete`, `command_done`, and `command_show`.
4. **Dependency Cycle Check** (`detectDependencyCycle` in `packages/shared/src/index.ts`): depth-first DAG cycle detector used to block circular task dependencies before saving.

All UI, backend routes, Prisma schema, provider catalog, transcript clean-up, fuzzy task matcher, Undo snapshots, Settings, and Guided Tour are newly written for R.U.B.I. 3.0.

## Demo Script

1. Start the app with `docker compose up --build` and open `http://localhost:3000`.
2. Step through or skip the first-launch **Guided Tour** (replayable anytime under **Settings -> Take the tour**).
3. Tap the microphone on **Home**. With no cloud key, either switch to **Browser speech** or open **Models** and configure a key. The exact missing-key message is `"The key is not set. First of all set the key."` Task understanding stays on **Rules**, so review still works.
4. Open **Models**:
   - Speech to text: **Configure** a cloud card (for example Groq), then **Use**. Or **Use** **Browser speech (free, needs internet)** with zero keys.
   - Task understanding: leave **Rules** in use. A downloaded Gemma (or similar) needs Ollama before **Use** will switch off Rules.
5. Return to **Home**, click **Use sample sentence** (or speak it):
   > *"Aaj dost ka birthday hai, non-urgent tasks kal pe shift kar do. ML test next month hai, toh uski prep hata do. Maths for ML assignment add karo, kal raat 9 baje tak, do ghante ka kaam, do ghante pehle yaad dilana. DSA practice bhi add karo, ek ghanta."*
6. Click **Review your changes**: inspect the `Moved`, `Removed`, and `New` cards, edit any field inline, verify **Total tasks** and **Total time**, then click **Approve all**.
7. Observe Home totals and reminders update immediately, and test the 10-second **Undo** option if desired.
8. Open **Tasks** to filter, search, toggle subtasks, or add/edit tasks manually, and open **Settings** to switch `Light` / `Dark` / `System` appearance or manage your **Dictionary**.
