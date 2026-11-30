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

function zoneContext(timezone: string, now = new Date()) {
  const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(d);
  const zone =
    new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
      .formatToParts(now)
      .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  return {
    nowLabel: new Intl.DateTimeFormat('en-IN', { timeZone: timezone, dateStyle: 'full', timeStyle: 'short' }).format(now),
    todayYmd: ymd(now),
    tomorrowYmd: ymd(new Date(now.getTime() + 86_400_000)),
    offset: zone === 'GMT' ? '+00:00' : zone.replace('GMT', '')
  };
}

function buildSystemPrompt(existingTasks: TaskDto[], timezone: string): string {
  const taskList = existingTasks
    .filter((t) => t.status !== 'cancelled')
    .map((t) => `- id:${t.id} | title:"${t.title}" | priority:${t.priority} | status:${t.status}`)
    .join('\n');
  const z = zoneContext(timezone);

  const year = z.todayYmd.slice(0, 4);
  const deadlineExample = `${year}-12-05T17:00:00${z.offset}`;
  const remindExample = `${z.todayYmd}T17:00:00${z.offset}`;
  const deadlineGap = Math.max(0, Math.round((Date.parse(deadlineExample) - Date.parse(remindExample)) / 60_000));
  const example = `Example of messy speech. Transcript: "okay today in the Python we have to create a library to complete the assignment the deadline of the assignment is five December remind me five PM today so I can complete the assignment and my friend Roth birthday and remind me to give him gift shoes or watch for the shoes remind me nine AM tomorrow and watch के तीन बजे"
Reply: {"changes":[
{"action":"add","targetTaskTitle":null,"title":"Python assignment","description":"Create a library to complete the assignment.","priority":"medium","effortMinutes":null,"timeSlot":"Evening","scheduledFor":null,"deadline":"${deadlineExample}","reminderOffsetMinutes":${deadlineGap},"remindAt":"${remindExample}","subtasks":[]},
{"action":"add","targetTaskTitle":null,"title":"Gift shoes","description":"Gift for Roth's birthday.","priority":"medium","effortMinutes":null,"timeSlot":"Morning","scheduledFor":null,"deadline":null,"reminderOffsetMinutes":0,"remindAt":"${z.tomorrowYmd}T09:00:00${z.offset}","subtasks":[]},
{"action":"add","targetTaskTitle":null,"title":"Gift watch","description":"Gift for Roth's birthday.","priority":"medium","effortMinutes":null,"timeSlot":"Afternoon","scheduledFor":null,"deadline":null,"reminderOffsetMinutes":0,"remindAt":"${z.tomorrowYmd}T15:00:00${z.offset}","subtasks":[]}]}`;

  return [
    'You are a structured task parser for R.U.B.I., a voice-first smart to-do app for Indian students and working professionals.',
    `It is now ${z.nowLabel} (${timezone}). Today is ${z.todayYmd}. Tomorrow is ${z.tomorrowYmd}.`,
    `Write every datetime as ISO-8601 ending in ${z.offset}, for example ${z.tomorrowYmd}T09:00:00${z.offset}.`,
    'Return ONLY valid JSON matching: { "changes": [ ... ] }. No markdown.',
    'The text is speech recognition. Drop uh, um, okay, and repeated words. Nonsense that is not a task ("schedulate suffer by than") is noise. Keep the task that is clear.',
    'Never use Okay, Uh, Watch, Shoes, Gift, or Birthday as a title. Never paste the transcript into a title or a description.',
    'A title is 2 to 4 words, such as "Python assignment" or "Gift shoes".',
    'A description is one short sentence. If there is nothing to add, use null.',
    'Use only tasks the person actually said. Never invent a task, subject, name, or time.',
    'Return one change per task they have to do. The same task said twice is one change.',
    'A birthday, meeting, or class is not a card. Name it in the description of the gift or the homework. Never return a card for the occasion.',
    'Shoes and a watch are two cards when their reminder times differ. Nine AM belongs to the shoes. तीन बजे / teen baje belongs to the watch and means 3:00 PM.',
    '"Deadline is five December" is the deadline. "Remind me five PM today" is remindAt for that same task, not a second card, and not the deadline.',
    '"Morning" means AM. If the clock disagrees with the word ("morning nine PM"), follow the word.',
    '"Today" and "tomorrow" stay in force until another day is named. If no time was spoken, use null.',
    'If they are adjusting a task that already exists, update that task. Never add a second copy.',
    'Hindi in the same utterance counts. घड़ी means watch, खरीदना means buy, याद दिलाना means remind me. तीन बजे means 3:00 PM.',
    'Each item in "changes" must have:',
    '- action: "add" | "reschedule" | "update" | "delete"',
    '- targetTaskTitle: string | null (closest existing task for reschedule, update, delete, or for adding a subtask)',
    '- title: 1 to 6 words from the transcript. Never a sentence.',
    '- description: one clean sentence using only what they said, in the language and script they spoke. null if there is nothing to add.',
    '- priority: "low" | "medium" | "high" | "urgent". High when the deadline is within 24 hours, urgent only if they say urgent or ASAP, low if they say whenever, otherwise medium.',
    '- effortMinutes: integer only when they said minutes or hours for that task. Otherwise null. Never guess.',
    '- timeSlot: "Morning" | "Afternoon" | "Evening" | "Night" | null',
    '- scheduledFor: ISO-8601 datetime when they schedule a time to do it. Null if they only gave a deadline.',
    '- deadline: ISO-8601 datetime only for a due date, last date, or "tak". Null otherwise.',
    '- reminderOffsetMinutes: integer, minutes BEFORE the deadline (or the scheduled time if no deadline). Never a datetime.',
    '- remindAt: ISO-8601 datetime when they name the reminder clock time. Null otherwise.',
    '- subtasks: array of { "title": string, "done": false } only for parts they named. Otherwise [].',
    example,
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
              content: `Return JSON only. One card per task they must do. A title is 2 to 4 words, never Okay and never the transcript. The description is one short sentence.\n${params.cleanedTranscript}`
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
