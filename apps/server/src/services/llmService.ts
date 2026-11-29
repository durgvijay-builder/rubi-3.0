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
    'Each item in "changes" must have:',
    '- action: "add" | "reschedule" | "update" | "delete"',
    '- targetTaskTitle: string | null (match closest existing task title for reschedule/update/delete)',
    '- title: concise task title',
    '- description: string | null',
    '- priority: "low" | "medium" | "high" | "urgent"',
    '- effortMinutes: integer (default 30, round cleanly)',
    '- timeSlot: "Morning" | "Afternoon" | "Evening" | "Night" | null',
    '- scheduledFor: ISO-8601 datetime string | null (rounded to nearest 15 minutes)',
    '- deadline: ISO-8601 datetime string | null',
    '- reminderOffsetMinutes: integer | null (minutes before deadline/scheduledFor)',
    '- subtasks: array of { "title": string, "done": false }',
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
        : scheduledIso;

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
        typeof obj.effortMinutes === 'number' && Number.isFinite(obj.effortMinutes)
          ? Math.max(5, Math.min(1440, Math.round(obj.effortMinutes)))
          : matched?.effortMinutes ?? 30,
      timeSlot: typeof obj.timeSlot === 'string' ? obj.timeSlot : matched?.timeSlot ?? null,
      scheduledFor: scheduledIso ?? matched?.scheduledFor ?? null,
      deadline: deadlineIso ?? matched?.deadline ?? null,
      reminderOffsetMinutes:
        typeof obj.reminderOffsetMinutes === 'number' && Number.isFinite(obj.reminderOffsetMinutes)
          ? Math.max(0, Math.round(obj.reminderOffsetMinutes))
          : matched?.reminderOffsetMinutes ?? null,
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
  const timer = setTimeout(() => controller.abort(), 25_000);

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
            { role: 'user', content: params.cleanedTranscript }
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
