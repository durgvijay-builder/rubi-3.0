import {
  extractProposedChangesWithRules,
  findBestMatchingTask,
  LIBRARY_MODELS,
  MISSING_KEY_MESSAGE,
  ollamaModelName,
  ProposedChangeSchema,
  roundToNearest15Minutes,
  type ProposedChange,
  type TaskDto
} from '@rubi/shared';

export interface LlmUnderstandParams {
  providerId: string;
  apiKey: string | null;
  baseUrl: string | null;
  model: string;
  cleanedTranscript: string;
  existingTasks: TaskDto[];
  timezone: string;
}

function buildSystemPrompt(existingTasks: TaskDto[], timezone: string): string {
  const taskList = existingTasks
    .filter((t) => t.status !== 'cancelled')
    .map((t) => `- id:${t.id} | title:"${t.title}" | priority:${t.priority} | status:${t.status}`)
    .join('\n');

  return [
    'You are a structured task parser for R.U.B.I., a voice-first smart to-do app for Indian students and working professionals.',
    `Current ISO time: ${new Date().toISOString()} (User timezone: ${timezone}).`,
    'Input may be English, Hindi, or Hinglish. Return ONLY valid JSON matching: { "changes": [ ... ] }.',
    'Use only words and tasks the person actually said. Do not invent a subject, course, or task from the existing list.',
    'Do not write machine learning, ML, DSA, or any other name unless that name is in the transcript.',
    'If they are adjusting a task that already exists, update or reschedule that task. Never add a second copy of it.',
    'Return one change for each distinct thing they asked to do or be reminded about. An assignment, a birthday, and each gift are separate changes.',
    'Hindi in the same utterance counts. घड़ी means watch, खरीदना means buy, याद दिलाना means remind me.',
    'Do not return one change for every existing task.',
    'The transcript may contain speech-recognition mistakes. Recover only what was spoken. Do not copy the whole paragraph into the title.',
    'Never invent a description, topic, or subtask. If those words are not in the transcript, use null and an empty subtask list.',
    'Work in this order for every spoken task: 1) short name, 2) description, 3) subtasks, 4) schedule time, 5) deadline, 6) reminder, 7) effort only if a duration was spoken.',
    'Each item in "changes" must have:',
    '- action: "add" | "reschedule" | "update" | "delete"',
    '- targetTaskTitle: string | null (closest existing task for reschedule, update, delete, or for adding a subtask)',
    '- title: 1 to 6 words taken from the transcript, such as "Math". Never a sentence, and never a name they did not say.',
    '- description: detail copied from the transcript, or null. Never invent what the assignment is about.',
    '- priority: "low" | "medium" | "high" | "urgent"',
    '- effortMinutes: integer only when the person said minutes or hours for that task. Otherwise null. Never guess. Never use 30 as a placeholder.',
    '- timeSlot: "Morning" | "Afternoon" | "Evening" | "Night" | null',
    '- scheduledFor: ISO-8601 datetime when they schedule a time, such as tomorrow at 9:00. Null if they only gave a deadline.',
    '- deadline: ISO-8601 datetime only for a due date, last date, or "tak". Null when they only named a reminder or a start time.',
    '- reminderOffsetMinutes: an integer, the minutes BEFORE the deadline, or before the scheduled time when there is no deadline. Never put a datetime in this field.',
    '- remindAt: ISO-8601 datetime when they name the reminder clock time, such as tomorrow at 7 pm or 4 December at 7 pm. Null if they did not name a clock time.',
    '- subtasks: array of { "title": string, "done": false } only for parts they named, such as shoes or a watch. Otherwise [].',
    'Existing tasks:',
    taskList || '(none)'
  ].join('\n');
}

function parseJsonFromLlmText(rawText: string): { changes?: unknown[] } {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(jsonSlice) as { changes?: unknown[] };
}

function normalizeLlmChanges(rawChanges: unknown[], existingTasks: TaskDto[]): ProposedChange[] {
  const normalized: ProposedChange[] = [];
  let seq = 1;

  for (const item of rawChanges) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const actionRaw = String(obj.action || 'add').toLowerCase();
    const action =
      actionRaw === 'reschedule' || actionRaw === 'update' || actionRaw === 'delete'
        ? actionRaw
        : 'add';
    const badge = action === 'add' ? 'New' : action === 'delete' ? 'Removed' : 'Moved';

    const targetQuery = String(obj.targetTaskTitle || obj.title || '');
    const matched = action !== 'add' ? findBestMatchingTask(targetQuery, existingTasks) : null;

    const scheduledIso =
      typeof obj.scheduledFor === 'string' && !Number.isNaN(Date.parse(obj.scheduledFor))
        ? roundToNearest15Minutes(new Date(obj.scheduledFor)).toISOString()
        : null;
    const deadlineIso =
      typeof obj.deadline === 'string' && !Number.isNaN(Date.parse(obj.deadline))
        ? roundToNearest15Minutes(new Date(obj.deadline)).toISOString()
        : null;

    const reminderText = [obj.remindAt, obj.reminderAt, obj.reminderOffsetMinutes].find(
      (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value))
    );
    const remindAt =
      typeof reminderText === 'string' ? roundToNearest15Minutes(new Date(reminderText)).toISOString() : null;
    const anchorIso = deadlineIso ?? scheduledIso ?? matched?.deadline ?? matched?.scheduledFor ?? null;
    const offsetFromClock =
      remindAt && anchorIso
        ? Math.round((Date.parse(anchorIso) - Date.parse(remindAt)) / 60_000)
        : null;

    const candidate = {
      id: `llm_${seq++}`,
      action,
      badge,
      targetTaskId: matched?.id ?? null,
      targetTaskTitle: matched?.title ?? (typeof obj.targetTaskTitle === 'string' ? obj.targetTaskTitle : null),
      title: String(obj.title || matched?.title || 'Untitled task').trim(),
      description: typeof obj.description === 'string' ? obj.description : null,
      priority:
        obj.priority === 'low' || obj.priority === 'medium' || obj.priority === 'high' || obj.priority === 'urgent'
          ? obj.priority
          : matched?.priority ?? 'medium',
      effortMinutes:
        typeof obj.effortMinutes === 'number' && Number.isFinite(obj.effortMinutes) && obj.effortMinutes > 0
          ? Math.max(5, Math.min(1440, Math.round(obj.effortMinutes)))
          : action === 'add'
            ? null
            : matched?.effortMinutes ?? null,
      timeSlot: typeof obj.timeSlot === 'string' ? obj.timeSlot : matched?.timeSlot ?? null,
      scheduledFor: scheduledIso ?? matched?.scheduledFor ?? null,
      deadline: deadlineIso ?? matched?.deadline ?? null,
      reminderOffsetMinutes:
        typeof obj.reminderOffsetMinutes === 'number' && Number.isFinite(obj.reminderOffsetMinutes)
          ? Math.max(0, Math.round(obj.reminderOffsetMinutes))
          : offsetFromClock != null && offsetFromClock >= 0 && offsetFromClock <= 10080
            ? offsetFromClock
            : matched?.reminderOffsetMinutes ?? null,
      remindAt,
      subtasks: Array.isArray(obj.subtasks)
        ? obj.subtasks
            .filter((s): s is { title: string; done?: boolean } => Boolean(s && typeof (s as { title?: unknown }).title === 'string'))
            .map((s) => ({ title: s.title, done: Boolean(s.done) }))
        : [],
      dependencyIds: matched?.dependencyIds ?? []
    };

    const validated = ProposedChangeSchema.safeParse(candidate);
    if (validated.success) {
      normalized.push(validated.data);
    }
  }

  return normalized;
}

/**
 * Deterministic mock extraction for offline tests (RUBI_MOCK_LLM=1).
 */
export function extractWithMockLlm(
  cleanedTranscript: string,
  existingTasks: TaskDto[]
): ProposedChange[] {
  return extractProposedChangesWithRules(cleanedTranscript, existingTasks).changes;
}

export async function understandWithLlmProvider(
  params: LlmUnderstandParams
): Promise<ProposedChange[]> {
  if (process.env.RUBI_MOCK_LLM === '1') {
    return extractWithMockLlm(params.cleanedTranscript, params.existingTasks);
  }

  const isLocal = params.providerId === 'local-llm' || params.providerId === 'library-llm';
  if (!isLocal && !params.apiKey?.trim()) {
    const err = new Error(MISSING_KEY_MESSAGE) as Error & { code?: string };
    err.code = 'MISSING_KEY';
    throw err;
  }

  const systemPrompt = buildSystemPrompt(params.existingTasks, params.timezone);
  const base = (params.baseUrl || '').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), isLocal ? 90_000 : 25_000);

  try {
    let rawText = '';

    if (params.providerId === 'gemini') {
      const url = `${base || 'https://generativelanguage.googleapis.com/v1beta'}/models/${encodeURIComponent(
        params.model
      )}:generateContent?key=${encodeURIComponent(params.apiKey || '')}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: params.cleanedTranscript }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
        })
      });
      if (!res.ok) {
        throw new Error(`Gemini error (HTTP ${res.status}): ${(await res.text()).slice(0, 160)}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (params.providerId === 'anthropic') {
      const res = await fetch(`${base || 'https://api.anthropic.com/v1'}/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': params.apiKey || '',
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: params.model,
          max_tokens: 1024,
          temperature: 0.1,
          system: systemPrompt,
          messages: [{ role: 'user', content: params.cleanedTranscript }]
        })
      });
      if (!res.ok) {
        throw new Error(`Anthropic error (HTTP ${res.status}): ${(await res.text()).slice(0, 160)}`);
      }
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      rawText = data.content?.[0]?.text || '';
    } else {
      // OpenAI, Groq, OpenRouter, OpenAI-compatible URL, Local LLM (Ollama / vLLM)
      const endpoint = isLocal
        ? base || 'http://localhost:11434/v1/chat/completions'
        : `${base}/chat/completions`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (params.apiKey?.trim()) {
        headers.Authorization = `Bearer ${params.apiKey.trim()}`;
      }
      const chatModel =
        params.providerId === 'library-llm'
          ? ollamaModelName(
              LIBRARY_MODELS.find(
                (entry) => entry.job === 'llm' && (entry.name === params.model || entry.id === params.model)
              )?.id || params.model
            )
          : params.model;
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model: chatModel,
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            {
              role: 'user',
              content: `Split this into one change per thing they asked to do or be reminded about. Do not invent subtasks or a description.\n${params.cleanedTranscript}`
            }
          ]
        })
      });
      if (!res.ok) {
        throw new Error(`Model error (HTTP ${res.status}): ${(await res.text()).slice(0, 160)}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawText = data.choices?.[0]?.message?.content || '';
    }

    const parsed = parseJsonFromLlmText(rawText);
    return normalizeLlmChanges(Array.isArray(parsed.changes) ? parsed.changes : [], params.existingTasks);
  } finally {
    clearTimeout(timer);
  }
}
