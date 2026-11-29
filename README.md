# R.U.B.I. (Responsive User Backlog & Intelligence)

R.U.B.I. 3.0 is a voice-first smart to-do web application built for Indian students and working professionals.

Tap the microphone and speak naturally in **English, Hindi, or Hinglish**. R.U.B.I. transcribes speech into text (**speech-to-text only** — there is no text-to-speech anywhere), cleans spoken fillers and self-corrections, extracts proposed task mutations (`add`, `reschedule`, `update`, `delete`, reminders, effort estimates, and dependencies), and opens a **Review screen** before anything is saved.

## Quickstart (Zero-Config Docker)

No `.env` file or API keys are required to start the full stack:

```bash
docker compose up --build
```

Open **http://localhost:3000** once the container starts.

- `db` runs PostgreSQL 16 (`postgres:16-alpine`) with a healthcheck and named volume.
- `app` runs Prisma schema push (`db push`), an idempotent demo seed, and serves both the `/api/*` backend and the built React SPA on port `3000`.
- See [.env.example](.env.example) for optional environment variables (cloud API keys and local model URLs). All API keys can also be configured directly from the **Models** page and are stored only on the backend (masked in API responses).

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

## Architecture

TypeScript monorepo managed with `pnpm` workspaces:

- `apps/client` — React 18, Vite, Tailwind CSS (backed by CSS custom properties for colors and sizes in `apps/client/src/styles/tokens.css`), Radix UI primitives, `lucide-react`, `motion/react`, and `sonner`.
- `apps/server` — Node.js, Express, Prisma ORM, PostgreSQL 16. Serves `/api/*` and the compiled client bundle on port `3000`.
- `packages/shared` — Shared TypeScript DTOs, Zod validation schemas, provider catalog, transcript clean-up, deterministic Hinglish rules engine, fuzzy task matcher, and dependency cycle checker.

## Key Capabilities

- **Speech-to-text only (no TTS)**: Supports Cloud providers (Groq, OpenAI, Deepgram, ElevenLabs, Mistral, Gnani Prisma), **Browser speech (free, needs internet)** via the Web Speech API (`en-IN`, `hi-IN`), and local OpenAI-compatible transcription servers (`LOCAL_STT_URL`).
- **Task understanding**: Built-in offline **Rules** engine (always ready, no key), Cloud LLM providers (Gemini, OpenAI, Groq, Anthropic, OpenRouter, or any OpenAI-compatible URL), and local model servers (`LOCAL_LLM_URL`, e.g., Ollama).
- **Mandatory Review Gate**: Nothing from voice is ever saved without approval. Review cards are tagged `New`, `Moved`, or `Removed` with inline `Edit`, `Reject`, `Approve`, `Approve all`, batch totals (`Total tasks`, `Total time`), and dependency cycle blocking.
- **10-Second Undo & Activity Log**: Batch approvals snapshot prior state for instant atomic rollback within 10 seconds and log readable activity entries.
- **Custom Dictionary & Spoken Corrections**: Handles fillers and spoken corrections (`"nahi"`, `"scratch that"`, `"actually"`) and applies custom Dictionary replacements (such as course or subject acronyms).
- **Persistent Reminders**: Fires in-app toasts and Browser Notifications while the app is open (never TTS).
- **Themes & Accessibility**: `Light`, `Dark`, and `System` themes via CSS variables (`data-theme` on `<html>`), `prefers-reduced-motion` support, keyboard navigation, and an interactive spotlight **Guided Tour**.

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
3. Tap the microphone on **Home** before adding any key: R.U.B.I. displays `"The key is not set. First of all set the key."` with an **Open Models** button while the app remains fully usable.
4. Open **Models**:
   - Click **Use** on **Browser speech (free, needs internet)** to try live voice with zero keys, or click any Cloud provider card (e.g., Groq) to enter an API key and test a real connection with **Save and connect**.
5. Return to **Home**, click **Use sample sentence** (or speak it):
   > *"Aaj dost ka birthday hai, non-urgent tasks kal pe shift kar do. ML test next month hai, toh uski prep hata do. Maths for ML assignment add karo, kal raat 9 baje tak, do ghante ka kaam, do ghante pehle yaad dilana. DSA practice bhi add karo, ek ghanta."*
6. Click **Review your changes**: inspect the `Moved`, `Removed`, and `New` cards, edit any field inline, verify **Total tasks** and **Total time**, then click **Approve all**.
7. Observe Home totals and reminders update immediately, and test the 10-second **Undo** option if desired.
8. Open **Tasks** to filter, search, toggle subtasks, or add/edit tasks manually, and open **Settings** to switch `Light` / `Dark` / `System` appearance or manage your **Dictionary**.
