/** Spoken filler. Stripped from titles only — never before intent scoring. */
export const FILLER_PHRASES: readonly string[] = [
  'schedule a task for',
  'schedule a task',
  'schedule task for',
  'schedule task',
  'could you',
  'would you',
  'can you',
  'i need to',
  'i want to',
  'i have to',
  'a task',
  'the task',
  'task for',
  'okay',
  'ok',
  'so',
  'basically',
  'actually',
  'um',
  'uh',
  'uhh',
  'hmm',
  'matlab',
  'yaar',
  'please',
  'plz',
  'mujhe',
  'humko',
  'hume',
  'mera',
  'meri',
  'wala',
  'wali',
  'kaam',
  'thing',
  'bhi',
  'hi',
  'just',
  'ah'
];

const PHRASES = [...FILLER_PHRASES].sort((a, b) => b.length - a.length);

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Remove filler words from a title. Leaves intent words alone when they are the task. */
export function stripFillerFromTitle(title: string): string {
  let text = title.replace(/\bthe\s+([a-z0-9]+)\s+thing\b/gi, '$1');
  for (const phrase of PHRASES) {
    const pattern = new RegExp(`\\b${escapeRegex(phrase)}\\b`, 'gi');
    text = text.replace(pattern, ' ');
  }
  return text.replace(/\s+/g, ' ').trim();
}
