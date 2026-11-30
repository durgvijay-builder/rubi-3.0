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
  originalTranscript?: string;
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

const FEW_SHOT = [
  'Examples assume it is Tuesday 1 Dec 2026, 09:00 IST. The ids below are illustrations. Use ids from Existing tasks.',
  'Transcript: "Gym ko parso shift kar do aur lab record ka reminder ek ghanta pehle laga do"',
  '[{"action":"reschedule","targetTaskId":"t3","title":"Gym","scheduledFor":"2026-12-03T19:00:00+05:30","priority":"medium"},{"action":"remind","targetTaskId":"t1","title":"Lab record","reminderOffsetMinutes":60,"priority":"medium"}]',
  'Transcript: "So basically I need to finish OS notes by Thursday and also the gym thing move it to 8 pm"',
  '[{"action":"add","title":"OS notes","deadline":"2026-12-03T23:45:00+05:30","priority":"medium"},{"action":"reschedule","targetTaskId":"t3","title":"Gym","scheduledFor":"2026-12-01T20:00:00+05:30","priority":"medium"}]',
  'Transcript: "Mujhe yaad dilana ki kal subah 8 baje medicine leni hai"',
  '[{"action":"add","title":"Medicine","scheduledFor":"2026-12-02T08:00:00+05:30","remindAt":"2026-12-02T08:00:00+05:30","reminderOffsetMinutes":0,"priority":"medium"}]',
  'Transcript: "ML test prep cancel karo, uski jagah project report likhni hai kal"',
  '[{"action":"delete","targetTaskId":"t4","title":"ML test preparation"},{"action":"add","title":"Project report","scheduledFor":"2026-12-02T23:45:00+05:30","priority":"medium"}]'
].join('\n');

function buildSystemPrompt(existingTasks: TaskDto[], timezone: string): string {
  const taskList = existingTasks
    .filter((t) => t.status !== 'cancelled')
    .map(
      (t) =>
        `- id:${t.id} | title:"${t.title}" | start:${t.scheduledFor ?? 'none'} | effort:${t.effortMinutes ?? 'none'} | priority:${t.priority}`
    )
    .join('\n');
  const z = zoneContext(timezone);

  return [
    'You turn spoken English, Hindi, or Hinglish (Roman or Devanagari) into task changes for R.U.B.I.',
    `It is now ${z.nowLabel} (${timezone}, IST when the zone is Asia/Kolkata). Today is ${z.todayYmd}. Tomorrow is ${z.tomorrowYmd}.`,
    `Return ONLY a JSON array of proposed changes. No markdown and no wrapper object.`,
    'Each item uses action "add" | "reschedule" | "update" | "delete" | "remind" | "complete" | "unclear".',
    'Use the exact task id for an edit. Never invent a task, person, or time that was not spoken.',
    `Write datetimes as ISO-8601 with offset ${z.offset}. A date with no clock is ${z.todayYmd.slice(0, 4)}-MM-DDT23:45:00${z.offset}.`,
    'A title is a short name, not the sentence. If a clause is not a task, use action "unclear" and put the clause in rawText.',
    'effortMinutes is set only when minutes or hours were spoken. Otherwise null.',
    FEW_SHOT,
    'Existing tasks:',
    taskList || '(none)'
  ].join('\n');
}

function parseJsonFromLlmText(rawText: string): unknown[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  const arrayStart = cleaned.indexOf('[');
  const objectStart = cleaned.indexOf('{');
  const start =
    arrayStart >= 0 && (objectStart < 0 || arrayStart < objectStart) ? arrayStart : objectStart;
  const endChar = start === arrayStart ? ']' : '}';
  const end = cleaned.lastIndexOf(endChar);
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(jsonSlice) as unknown;
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { changes?: unknown }).changes)) {
    return (parsed as { changes: unknown[] }).changes;
  }
  return [];
}

function normalizeLlmChanges(rawChanges: unknown[], existingTasks: TaskDto[]): ProposedChange[] {
  const normalized: ProposedChange[] = [];
  let seq = 1;

  for (const item of rawChanges) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const actionRaw = String(obj.action || 'add').toLowerCase();
    const known = ['add', 'reschedule', 'update', 'delete', 'remind', 'complete', 'unclear'];
    const action = known.includes(actionRaw) ? actionRaw : 'add';
    const badge =
      action === 'add'
        ? 'New'
        : action === 'delete'
          ? 'Removed'
          : action === 'remind'
            ? 'Reminder'
            : action === 'complete'
              ? 'Done'
              : action === 'unclear'
                ? 'Check'
                : 'Moved';

    const providedId = typeof obj.targetTaskId === 'string' ? obj.targetTaskId : null;
    const targetQuery = String(obj.targetTaskTitle || obj.title || '');
    const matchedByTitle =
      !providedId && action !== 'add' && action !== 'unclear'
        ? findBestMatchingTask(targetQuery, existingTasks)
        : null;
    const matched = providedId
      ? existingTasks.find((task) => task.id === providedId) ?? null
      : matchedByTitle;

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
      targetTaskId: providedId ?? matched?.id ?? null,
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
      rawText: typeof obj.rawText === 'string' ? obj.rawText : undefined,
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
  const original = params.originalTranscript?.trim() || params.cleanedTranscript;
  const userContent = [
    'Return a JSON array only.',
    `Normalized transcript:\n${params.cleanedTranscript}`,
    `Original transcript:\n${original}`
  ].join('\n\n');
  const base = (params.baseUrl || '').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), isLocal ? 12_000 : 25_000);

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
          contents: [{ role: 'user', parts: [{ text: userContent }] }],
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
          messages: [{ role: 'user', content: userContent }]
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
      const chatBody: Record<string, unknown> = {
        model: chatModel,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      };
      if (isLocal) chatBody.format = 'json';
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify(chatBody)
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
    return normalizeLlmChanges(parsed, params.existingTasks);
  } finally {
    clearTimeout(timer);
  }
}
