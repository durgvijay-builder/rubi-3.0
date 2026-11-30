export type PipelineIntent =
  | 'done'
  | 'delete'
  | 'remind'
  | 'priority'
  | 'shift'
  | 'move-next'
  | 'reschedule'
  | 'add';

const TIE_ORDER: PipelineIntent[] = [
  'done',
  'delete',
  'remind',
  'priority',
  'shift',
  'move-next',
  'reschedule',
  'add'
];

export interface IntentScore {
  intent: PipelineIntent;
  confidence: number;
}

export interface IntentFlags {
  hasTask: boolean;
  ambiguous: boolean;
  hasDate: boolean;
  hasDuration: boolean;
  hasClock: boolean;
}

function targetConfidence(flags: IntentFlags): number {
  return flags.hasTask || flags.ambiguous ? 1 : 0.4;
}

/**
 * Highest confidence wins. Equal scores break toward done, then delete, remind,
 * priority, shift, move-next, reschedule, and add.
 */
export function scoreClause(clause: string, flags: IntentFlags): IntentScore | null {
  const c = clause.toLowerCase();
  const scored: IntentScore[] = [];
  const aimed = targetConfidence(flags);

  const done =
    /\b(done|ho gaya|ho gya|kar diya|kar liya|khatam|complete|completed|finished)\b/.test(c) ||
    /\bmark\b.{0,32}\b(done|complete)\b/.test(c);
  if (done) scored.push({ intent: 'done', confidence: aimed });

  const bareCancel = /^\s*(cancel karo|cancel|nahi)\s*$/.test(c);
  const del =
    /\b(delete|remove|hata do|hatao|hata dena|cancel karo|cancel kar do|mat karo|nahi karna|drop)\b/.test(
      c
    );
  if (del && !bareCancel) scored.push({ intent: 'delete', confidence: aimed });

  const remindMeTo = /\bremind me to\b/.test(c);
  const remind =
    !remindMeTo &&
    /\b(remind|reminder|yaad dilana|yaad dila|yaad karana|alarm|notify)\b/.test(c);
  if (remind) {
    const remindToNew =
      /\b(yaad dilana|yaad dila|remind me)\b/.test(c) &&
      /\b(karna|karni|leni|lena|likhni|likhna|jaana|jana|banana|padhna)\s+hai\b/.test(c) &&
      !flags.hasTask;
    scored.push({ intent: 'remind', confidence: remindToNew ? 0.4 : aimed });
  }

  const priority =
    /\b(priority|zaroori|asap)\b/.test(c) ||
    /\b(high|low)\s+priority\b/.test(c) ||
    /\bpriority\s+(high|low|kam)\b/.test(c) ||
    /\b(important|urgent)\b/.test(c) ||
    (/\b(high|low)\b/.test(c) && /\b(priority|important|kar do|bana do|banao)\b/.test(c));
  if (priority) scored.push({ intent: 'priority', confidence: aimed });

  const shiftCue =
    /\b(aage kar|aage badha|baad kar|push|delay)\b/.test(c) ||
    (/\bpostpone\b/.test(c) && flags.hasDuration);
  if (shiftCue && flags.hasDuration) scored.push({ intent: 'shift', confidence: aimed });

  const moveNext =
    /\b(next day|agle din|next week|agle hafte|next slot|next free slot|free slot|khali time)\b/.test(
      c
    ) ||
    (/\bpostpone\b/.test(c) && !flags.hasDuration && !flags.hasClock);
  if (moveNext) scored.push({ intent: 'move-next', confidence: aimed });

  const reschedule =
    /\b(reschedule|shift|move)\b/.test(c) ||
    /\bchange\s+time\b/.test(c) ||
    /\btime\s+to\b/.test(c) ||
    (/\bkar do\b/.test(c) && flags.hasTask && flags.hasDate) ||
    (/\b(jama|submit)\b/.test(c) && flags.hasTask && flags.hasDate) ||
    (/\bpostpone\b/.test(c) && flags.hasClock && !flags.hasDuration);
  if (reschedule) scored.push({ intent: 'reschedule', confidence: aimed });

  const add =
    remindMeTo ||
    /\b(add|create|schedule|new task|new)\b/.test(c) ||
    /\b(karna|karni|jaana|jana|leni|lena|likhni|likhna|banana|banani|padhna|padhni)\s+hai\b/.test(c) ||
    /\b(call|meet|meeting)\b/.test(c) ||
    /\b(need to|have to|finish|submit|jama)\b/.test(c);
  if (add) scored.push({ intent: 'add', confidence: 1 });

  if (scored.length === 0) return null;
  scored.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return TIE_ORDER.indexOf(a.intent) - TIE_ORDER.indexOf(b.intent);
  });
  return scored[0] ?? null;
}
