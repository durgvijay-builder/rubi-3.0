# Hinglish and Hindi understanding

Product behaviour for users is in the [README](../README.md) (§ How R.U.B.I. understands you, Demo, Known limits). Local model install is in [LOCAL_MODELS.md](LOCAL_MODELS.md). This page is for how the code path works.

## Two jobs

1. **Speech** writes a transcript (Browser, cloud, local STT, or a downloaded speech file).
2. **Task understanding** turns that transcript into review cards. Nothing is saved until Approve.

On a fresh database the defaults are **Browser speech** and **Rules**. No API key and no Ollama are required for the demo.

## Rules pipeline (keyless default)

Code lives under `packages/shared`:

| Step | Module | Role |
| :--- | :--- | :--- |
| Normalize | `src/normalize.ts` | NFC → Devanagari→Roman (Hunterian + overrides) → clock/duration number words → lowercase. Runs first inside `cleanTranscript`. The original text stays in `rawTranscript`. |
| Split | `src/pipeline/split.ts` | Split on sentence punctuation and connectors (`aur`, `and`, `phir`, `uske baad`, …). Protects known task titles that contain “and”. |
| Intent | `src/pipeline/intent.ts` | Score each clause (done, delete, remind, priority, shift, move-next, reschedule, add, commands). |
| Extract | `src/pipeline/extract.ts` | Date/time (`resolveHinglishDateTime`), duration, reminder offset, priority, fuzzy task match, title cleaner, pronouns such as `uski jagah`. |
| Run | `src/pipeline/run.ts` | Build `ProposedChange` cards. Low confidence → `action: 'unclear'`, badge **Check**. |

`extractProposedChangesWithRules` prefers this pipeline when it produces at least one confident card. Older pattern handlers remain as a fallback for gift/subtask/calendar shapes the pipeline does not cover yet.

Unseen-sentence coverage: `packages/shared/src/unseen.test.ts` (fixtures in `src/fixtures/unseen.ts`). Report helper: `node packages/shared/scripts/unseen-report.mjs` after `pnpm --filter @rubi/shared build`.

## Check cards

A clause that cannot become a safe task becomes a **Check** card (`Didn't understand`) with the clause in `rawText`. Review offers **Edit as new task** or **Dismiss**. Approve all and `/tasks/batch` skip `unclear` cards.

## Optional decision models

When a cloud or downloaded LLM is **Use**d:

- The model proposes cards from the normalized transcript plus the original, existing tasks, and IST “now”.
- Rules validate JSON, task ids, titles, and times. A bad card is replaced by the Rules card for that clause.
- If the local model is missing or times out (12 s), the response is still 200, cards come from Rules, and Review shows that the Hindi model is not running. `engineUsed` becomes `Rules (model unavailable)`.

Recommended download for Hindi/Hinglish: **Qwen 2.5 7B Instruct**. Lighter option: **Gemma 3 4B**. See [LOCAL_MODELS.md](LOCAL_MODELS.md) for sizes, licenses, and Ollama tags.

## Speech language and Whisper translate

| Settings language | Mic BCP-47 | Notes |
| :--- | :--- | :--- |
| Hinglish (recommended) | `en-IN` | Mixed Hindi/English; Chrome usually returns Roman text (`kal 5 baje gym`). |
| Hindi | `hi-IN` | Devanagari text; normalizer converts before Rules/LLM. |
| English | `en-IN` | English. |

On Whisper-compatible speech providers (Groq `whisper-large-v3`, OpenAI Whisper, local STT), **Translate speech to English** posts to `/audio/translations`. Preference is stored in the browser (`localStorage`) and sent as `translate: true` on `/api/voice/transcribe`. Groq turbo falls back to `whisper-large-v3` when translate is on.

## Credits (models and libraries only)

Third-party license lines for downloaded models belong in the app credits UI and [LOCAL_MODELS.md](LOCAL_MODELS.md). Do not add AI or tooling attribution in commits, README, or UI.
