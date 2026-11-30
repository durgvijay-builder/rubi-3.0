# R.U.B.I. (Responsive User Backlog & Intelligence)

R.U.B.I. 3.0 is a voice-first smart to-do web application built for Indian students and working professionals.

Tap the microphone and speak naturally in **English, Hindi, or Hinglish**. R.U.B.I. transcribes speech into text (**speech-to-text only** — there is no text-to-speech anywhere), cleans spoken fillers and self-corrections, and proposes task changes (`add`, `reschedule`, `update`, `delete`). A spoken paragraph becomes a short name, a description, subtasks, a schedule, a deadline, and a reminder. Effort stays empty until a duration is spoken. **Review** must approve the cards before anything is saved.

## Getting started note

Downloaded models, API keys, Ollama, and the local speech program stay on the computer that downloaded them. They are gitignored under `data/` and `.env`. A clone does not include those files. After cloning, install Ollama and the speech program on the machine that will run the downloaded models.

## Defaults (no install beyond Docker or Node)

| Job | Default | Needs |
| :--- | :--- | :--- |
| Speech to text | **Browser speech** on a fresh start. | Internet and the browser speech service. A cloud model needs that provider's API key. |
| Task understanding | **Rules** | Nothing. Offline, no key, no Ollama. |

A downloaded model runs only after its program is installed on that same computer. No code changes are required. Follow [Use a local model](docs/LOCAL_MODELS.md), then see [How speech and task understanding work](#how-speech-and-task-understanding-work).

## Quickstart (Zero-Config Docker)

No `.env` file or API keys are required to start the full stack:

```bash
docker compose up --build
```

The first build can take a few minutes. When Compose reports the app **healthy**, open **http://localhost:3000**.

- `db` runs PostgreSQL 16 (`postgres:16-alpine`) with a healthcheck and named volume `rubi_pgdata`. Its port stays on the compose network, so a Postgres already listening on the computer is left alone.
- `app` runs Prisma schema push (`db push`), an idempotent demo seed, and serves both the `/api/*` backend and the built React SPA on port `3000`. The demo seed has five tasks. The sample sentence moves the non-urgent ones to tomorrow, removes ML test preparation, and adds Maths for ML assignment and DSA practice.
- Downloaded model files persist in the named volume `rubi_models` (`RUBI_MODELS_DIR=/app/data/models`).
- Docker does **not** install or start Ollama or a local speech server. `LOCAL_STT_URL`, `LOCAL_LLM_URL`, and `OLLAMA_BASE_URL` point at `host.docker.internal` so a server you already run on the host can be reached. On Linux, Compose adds `host.docker.internal` via `extra_hosts`. See [Use a local model](docs/LOCAL_MODELS.md) for Docker vs native setup.
- Optional keys and URLs belong in a `.env` file next to `docker-compose.yml` (see [.env.example](.env.example)). Compose forwards them into `app`. Keys can also be saved from the **Models** page and are stored only on the backend (masked in API responses).

## How speech and task understanding work

Two separate jobs. Speech writes the transcript. Task understanding proposes task changes from that transcript. Review still has to approve them.

### Speech to text

| Option | What it does | Requirement |
| :--- | :--- | :--- |
| Browser speech | Mic uses the browser Web Speech API (`en-IN`, `hi-IN`). This is the fresh default. | Internet. Some browsers (Brave shields, blocked speech service) show an unreachable error. Switch to a cloud model or a downloaded model. |
| Cloud (Groq, OpenAI, Deepgram, ElevenLabs, Mistral, Gnani Prisma) | Recorded audio is sent to that provider. | **Configure** with an API key, then **Use**. **Use** is hidden until the provider is connected. Only one speech engine is in use at a time. |
| Local transcription server | Posts audio to an OpenAI-compatible URL (`LOCAL_STT_URL`, default `http://localhost:8000/v1/audio/transcriptions`). | You run that server yourself. R.U.B.I. does not start it. |
| Download models | Saves a GGUF speech file (Parakeet, Nemotron, Whisper, and others). **Use** transcribes on this computer from raw 16 kHz mono audio. A streaming model is fed in short pieces. An NVIDIA GPU is used when that chip is present. Hinglish leaves language detection to the model. English uses `en-US` and Hindi uses `hi-IN`. | Python, ffmpeg, and the speech program in `apps/server/data/bin`. They are not in a GitHub clone. See [Use a local model](docs/LOCAL_MODELS.md). |

### Task understanding (decision making)

| Option | What it does | Requirement |
| :--- | :--- | :--- |
| Rules | Built-in Hinglish/English rules. Dates, times, reminders, and simple commands. Always the fallback. | None. This is the default. |
| Cloud (Gemini, OpenAI, Groq, Anthropic, OpenRouter, OpenAI-compatible URL) | The model proposes the cards. Rules check ids, titles, and times. If the model fails, Rules keep the result. Groq starts on `openai/gpt-oss-120b`. | **Configure** a key (or a custom base URL), then **Use**. |
| Local model server | OpenAI-compatible chat URL (`LOCAL_LLM_URL`, default Ollama at `http://localhost:11434/v1/chat/completions`). | Ollama, LM Studio, or similar already running. |
| Download models | Saves a decision GGUF (Qwen 2.5 7B Instruct, Llama 3.1 8B Instruct, Gemma 3 4B, SpeakoFlow Mini, and others). **Use** registers it with Ollama as `rubi-<id>` and selects it. | **Ollama installed and running** on the machine that serves the API. If Ollama is missing, the file stays on disk and Rules stays in use. On server start, a downloaded model already marked in use is selected again. |

Another provider that speaks the OpenAI HTTP API can be used without a new card: **OpenAI-compatible URL** for task understanding, or **Local transcription server** for speech.

### What a recording becomes

Rules always run. When a decision model is in use and returns valid cards, those cards are the proposal. Rules check that each card parses, that a target task exists, and that titles and times are usable. A card that fails is replaced by the Rules card for that clause. If a local model is not running or does not answer within 12 seconds, Rules are used and Review says the Hindi model is not running.

For each spoken request the review card can hold:

1. A short name, not the whole sentence.
2. A description for the detail that is not the name.
3. Subtasks, when the person asks for a subtask. A subtask does not create a dependency.
4. A schedule, when they name a start time such as tomorrow at 9:00.
5. A deadline, when they name a last date, a due date, or `tak`. A date with no clock is stored at 23:45 local time so it stays on that day.
6. A reminder. See below.
7. Effort, only when they say minutes or hours. Otherwise the field stays **Not set**. The app does not invent 30 minutes.
8. Priority, when they say so. "Yeh zyada important hai" is high. "Yeh kam important hai" is low. Naming an assignment does not by itself make it high.

A cloud model returns one card per task the person has to do. A birthday or other occasion is not its own card; its time goes on the task that prepares for it. Two gifts are separate cards only when they have different reminder times. Hindi in the same utterance counts. The model may only add or change tasks the person said. It does not invent a description, a subtask, or a subject, and it updates a task that already exists instead of adding a second copy. Checking a task done also checks its subtasks.

### Reminders

A reminder is saved when the person asks for one:

- a lead time, such as "2 hours before" or "do ghante pehle"
- a clock time, such as "tomorrow at 7", "kal 7 baje", or "4 December at 7 pm"
- "remind me" with no time, which uses **Settings → default reminder offset**

The task card shows that reminder time. Reminders fire as in-app toasts and browser notifications while R.U.B.I. is open. There is no spoken alert.

### What the screens show

Home, Tasks and Review show **Total tasks** and **Total time** (the sum of each open task's estimated effort). Home also shows the reminder count and timezone. Review cards still show each card's schedule, deadline, and reminder.

The first transcription or the first decision after **Use** loads the file, so that one takes longer. On the next server start, a downloaded speech or decision model that is already in use is selected again when its file and program are still there.

## How R.U.B.I. understands you

The keyless default is a rule-based Hinglish pipeline: **normalize → split → intent → extract**. It runs offline and needs no API key.

Common commands (add, move, remind, complete, delete, priority) become review cards. An unclear clause becomes a **Check** card you can edit or dismiss.

Free-form Hindi or Hinglish that those rules do not cover: on **Models**, download **Qwen 2.5 7B** (recommended) or **Gemma 3 4B** (low RAM), or add a cloud key. Setup is in [Use a local model](docs/LOCAL_MODELS.md).

Speech language: **Hinglish (en-IN)** is recommended (Settings → Language → Hinglish). Hindi (`hi-IN`) returns Devanagari, which R.U.B.I. converts automatically before it reads the sentence. Local model install steps are in [Use a local model](docs/LOCAL_MODELS.md).

## Screenshots

Home — speak or type, then review before anything is saved:

![Home](docs/screenshots/home.png)

Tasks — totals, filters, and the demo seed list:

![Tasks](docs/screenshots/tasks.png)

Models — Browser speech in use; cloud cards need a key; downloaded models sit under **On this computer**:

![Models](docs/screenshots/models.png)

Settings — language (Hinglish recommended), timezone, and reminders:

![Settings](docs/screenshots/settings.png)

## Known limits

- Rules do not understand arbitrary paraphrases.
- Devanagari transliteration is rule-based.
- Model quality depends on the model.
- Gift, subtask, and some calendar paragraphs may still use older Rules patterns until the pipeline covers them.

## Local Development

```bash
pnpm install
pnpm --filter @rubi/server exec prisma generate
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

To run the production single-port server locally after building:

```bash
pnpm start
```

Development uses the API on port `3001` and the Vite client on port `3000` (`pnpm dev`). The package manager is pnpm 12.15.0. Model downloads land in `apps/server/data/models` unless `RUBI_MODELS_DIR` is set. `data/`, model files, and `library-state.json` are gitignored.

## Architecture

TypeScript monorepo managed with `pnpm` workspaces:

- `apps/client` — React 18, Vite, Tailwind CSS (backed by CSS custom properties for colors and sizes in `apps/client/src/styles/tokens.css`), Radix UI primitives, `lucide-react`, `motion/react`, and `sonner`.
- `apps/server` — Node.js, Express, Prisma ORM, PostgreSQL 16. Serves `/api/*` and the compiled client bundle on port `3000`.
- `packages/shared` — Shared TypeScript DTOs, Zod validation schemas, provider catalog, Devanagari normalizer, Hinglish rules pipeline (`pipeline/`), legacy pattern fallback, fuzzy task matcher, schedule clash helpers, and dependency cycle checker.

## Key Capabilities

- **Speech-to-text only (no TTS)**: Cloud providers (Groq, OpenAI, Deepgram, ElevenLabs, Mistral, Gnani Prisma), **Browser speech (free, needs internet)** via the Web Speech API (`en-IN`, `hi-IN`), a local OpenAI-compatible transcription URL (`LOCAL_STT_URL`), and a one-click download catalog of speech GGUF files. A downloaded file is transcribed from raw 16 kHz audio by the local speech program, streaming when the model supports it and using an NVIDIA GPU when one is present. That program is not part of a clone.
- **Hybrid Task Understanding (Rules + LLM)**: Built-in offline **Rules** pipeline (default, no key) plus optional Cloud or local LLMs (Gemini, OpenAI, Groq default `openai/gpt-oss-120b`, Anthropic, OpenRouter, any OpenAI-compatible URL, Ollama, LM Studio). When a model is active it proposes cards; Rules validate ids, titles, and times. A spoken task gets a short name, description, subtasks, schedule, deadline, and reminder. Effort is set only from spoken minutes or hours. Unclear speech becomes a **Check** card, not a junk title. If a local model is unreachable, R.U.B.I. keeps Rules and says so in Review. Downloaded decision models run only through Ollama. Hindi/Hinglish downloads are tagged on Models (Qwen 2.5 7B recommended).
- **Model library**: **On this computer** lists Recommended and All models (languages, size, accuracy, speed, tags). **Download** streams the file into `RUBI_MODELS_DIR`. **Use** on a cloud card appears only after that provider is configured, and only one engine per job is active. `GET /api/models/discover` lists models from a running Ollama or LM Studio server.
- **Mandatory Review Gate**: Nothing from voice is ever saved without approval. Review cards are tagged `New`, `Moved`, `Removed`, `Reminder`, `Done`, `Priority`, `Choose`, or `Check` with inline `Edit`, `Reject`, `Approve`, `Approve all`, **Total tasks** and **Total time**, clash warnings, and dependency cycle blocking. Approve all skips `Check` cards.
- **Time clash management**: Overlapping schedules are detected on half-open intervals (default 30 minutes when effort is unset). Review offers **Keep both**, **Move to** the next free IST slot (08:00–22:00, 15-minute steps, 7-day search), or **Pick another time**. Total time is work effort; overlaps are not merged.
- **10-Second Undo & Activity Log**: Batch approvals snapshot prior state for instant atomic rollback within 10 seconds and log readable activity entries.
- **Custom Dictionary & Spoken Corrections**: Handles fillers and spoken corrections (`"nahi"`, `"scratch that"`, `"actually"`) and applies custom Dictionary replacements (such as course or subject acronyms).
- **Persistent Reminders**: A spoken clock time or a "before" offset is stored on the task and shown on the card. "Remind me" with no time uses the Settings offset. Toasts and browser notifications fire while the app is open (never TTS).
- **Themes & Accessibility**: `Light` (default), `Dark`, and `System` themes via CSS custom properties (`data-theme` on `<html>`), centered dialog modals for task creation and editing, `prefers-reduced-motion` support, keyboard navigation, live announcements, focus moves into Review and back to Summary after Approve/Discard, and a multi-page spotlight **Guided Tour** (Home, Tasks, Models, Settings). Shortcuts: **Alt+M** toggles the mic; **Alt+Enter** runs Approve all while Review is open (ignored in text fields).

## Ported Pure Logic (from `rubi-2.0`)

Only pure domain logic was ported from `durgvijay-builder/rubi-2.0` into `packages/shared`:

1. **Hinglish Time Anchors** (`HINGLISH_TIME_ANCHORS` in `packages/shared/src/index.ts`): maps `subah`, `savere`, `dopahar`, `shaam`/`sham`, `raat`, `kal`, and `parso` to structured default times and time slots.
2. **Date Resolver & 15-Minute Rounding** (`resolveHinglishDateTime`, `roundToNearest15Minutes` in `packages/shared/src/index.ts`): resolves relative days, `Asia/Kolkata` orientation, explicit `baje`/`am`/`pm` times, and nearest 15-minute rounding.
3. **Intent Router** (`routeVoiceIntent` in `packages/shared/src/index.ts`): routes Hinglish and English utterances into `add`, `reschedule`, `update`, `delete`, `command_done`, and `command_show`.
4. **Dependency Cycle Check** (`detectDependencyCycle` in `packages/shared/src/index.ts`): depth-first DAG cycle detector used to block circular task dependencies before saving.

All UI, backend routes, Prisma schema, provider catalog, transcript clean-up, fuzzy task matcher, Undo snapshots, Settings, and Guided Tour are newly written for R.U.B.I. 3.0.

## Demo

Use Chrome. On **Settings**, set Language to **Hinglish (recommended)** (`en-IN`). On **Models**, leave task understanding on **Rules** (the fresh default, no key). Open the app at `http://localhost:3000` after `docker compose up --build`, or use `pnpm dev`.

The seed already has Lab record and ML test preparation. Add a task named **Gym** for today at 7:00 pm before the Gym lines. Discard the sample review so ML test preparation stays on the list.

1. On **Home**, press **Use sample sentence**:

   `Aaj dost ka birthday hai, non-urgent tasks kal pe shift kar do. ML test next month hai, toh uski prep hata do. Maths for ML assignment add karo, kal raat 9 baje tak, do ghante ka kaam, do ghante pehle yaad dilana. DSA practice bhi add karo, ek ghanta.`

   Review shows `New`, `Moved`, and `Removed` cards plus **Total tasks** and **Total time**. The line under the heading starts with `Rules:`. Discard it.
2. Type these sentences one at a time, and discard each review before the next. Spoken days follow today's clock.

   | Row | Type this | Review |
   | :--- | :--- | :--- |
   | 1 | Okay can you schedule task for physics revision kal shaam ko 7 baje | `New` Physics revision, tomorrow evening at 7:00 |
   | 3 | Gym ko parso shift kar do aur lab record ka reminder ek ghanta pehle laga do | `Moved` Gym to the day after tomorrow at 7:00 pm; `Reminder` on Lab record, 1 hour before |
   | 9 | Mujhe yaad dilana ki kal subah 8 baje medicine leni hai | `New` Medicine, tomorrow at 8:00, with a reminder |
   | 14 | ML test prep cancel karo, uski jagah project report likhni hai kal | `Removed` ML test preparation and `New` Project report for tomorrow |
   | 12 | Aaj raat 9 baje Python practice aur 9 baje hi DSA practice bhi | Two `New` cards at 9:00 tonight, with a clash warning |

3. Type one junk line, `okay so um`. Review shows a **Check** card (`Didn't understand`).
4. If Qwen 2.5 7B is installed: **Models → Task understanding → On this computer → Use** on **Qwen 2.5 7B Instruct (Hindi/Hinglish)**. Repeat row 6: `So basically I need to finish OS notes by Thursday and also the gym thing move it to 8 pm`. The Review line changes from `Rules:` to `Qwen 2.5 7B Instruct (Hindi/Hinglish):`. If the file is not installed, Rules stays in use.

## Voice commands

| Intent | English | Hinglish |
| :--- | :--- | :--- |
| Add | Add DSA practice for one hour | DSA practice add karo, ek ghanta |
| Reschedule | Move gym to tomorrow 6 pm | Gym ko kal sham 6 baje shift kar do |
| Shift | Push gym by one hour | Gym ko ek ghanta peeche kar do |
| Next free slot | Move gym to the next free slot | Gym ko next slot pe kar do |
| Priority | Make OS reading high priority | OS reading ko high priority kar do |
| Remind | Remind me about Lab record 30 minutes before | Lab record ke baare mein 30 minute pehle yaad dilana |
| Complete | Mark DBMS assignment done | DBMS assignment done mark kar do |
| Delete | Delete ML test preparation | ML test prep hata do |
| Undo / next / show | undo · next task · show my tasks | undo · next task · mere tasks dikhao |

## Time clashes

A todo with `scheduledFor` occupies `[start, start + (effortMinutes ?? 30))` (half-open). Touching edges do not clash. Working hours for free-slot search are **08:00–22:00 IST**, stepped by **15 minutes**, looking up to **7 days** ahead. Review warnings offer **Keep both**, **Move to** the suggested slot, or **Pick another time**. **Total time** is the sum of effort (work), not a merged calendar span.

## Accessibility

- Mic button announces Start/Stop recording; a polite live region says Listening / Transcribing.
- Focus moves to the Review heading when cards appear, and back to the Summary region after Approve or Discard, with a spoken summary of totals.
- Guided Tour traps Tab, focuses its primary button on open, restores prior focus on close, and keeps Escape.
- Task dialogs return focus to the control that opened them. Reminder Dismiss buttons name the task.
- `prefers-reduced-motion` and `MotionConfig reducedMotion="user"` remain in force.
- Shortcuts: **Alt+M** (mic), **Alt+Enter** (Approve all) — ignored while typing in a field.
