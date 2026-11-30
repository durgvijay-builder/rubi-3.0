export interface ClausePiece {
  text: string;
  start: number;
  end: number;
  /** True when the clause was joined by phir / then / uske baad (it follows the previous one). */
  followsPrevious: boolean;
}

const CONNECTORS = [
  'phir uske baad',
  'phir iske baad',
  'uske baad',
  'iske baad',
  'aur phir',
  'and then',
  'and also',
  'phir',
  'then',
  'also',
  'plus',
  'aur',
  'and'
];

const FOLLOWS = new Set([
  'phir uske baad',
  'phir iske baad',
  'uske baad',
  'iske baad',
  'aur phir',
  'and then',
  'phir',
  'then'
]);

function rangesForTitles(text: string, titles: string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const lower = text.toLowerCase();
  for (const title of titles) {
    const needle = title.trim().toLowerCase();
    if (needle.length < 3 || !/\b(and|aur|plus)\b/i.test(needle)) continue;
    let from = 0;
    while (from < lower.length) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      ranges.push([at, at + needle.length]);
      from = at + needle.length;
    }
  }
  return ranges;
}

function inside(index: number, ranges: Array<[number, number]>): boolean {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function pushPiece(
  pieces: ClausePiece[],
  text: string,
  start: number,
  end: number,
  followsPrevious: boolean
): void {
  const raw = text.slice(start, end);
  const leading = raw.match(/^\s*/)?.[0].length ?? 0;
  const trailing = raw.match(/\s*$/)?.[0].length ?? 0;
  const body = raw.trim();
  if (body.length < 2) return;
  pieces.push({
    text: body,
    start: start + leading,
    end: end - trailing,
    followsPrevious
  });
}

function splitPunctuation(text: string, ranges: Array<[number, number]>): ClausePiece[] {
  const pieces: ClausePiece[] = [];
  let cursor = 0;
  const pattern = /[,.!?;।]+/g;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (inside(at, ranges)) continue;
    const mark = match[0];
    if (mark === ',' && /\d/.test(text[at - 1] ?? '') && /\d/.test(text[at + 1] ?? '')) continue;
    pushPiece(pieces, text, cursor, at, false);
    cursor = at + mark.length;
  }
  pushPiece(pieces, text, cursor, text.length, false);
  return pieces.length > 0 ? pieces : [{ text: text.trim(), start: 0, end: text.length, followsPrevious: false }];
}

function earliestConnector(
  text: string,
  from: number,
  ranges: Array<[number, number]>
): { index: number; length: number; word: string } | null {
  let best: { index: number; length: number; word: string } | null = null;
  for (const word of CONNECTORS) {
    const pattern = new RegExp(`\\b${word.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    pattern.lastIndex = from;
    const match = pattern.exec(text);
    if (!match || match.index == null) continue;
    if (inside(match.index, ranges)) continue;
    if (
      !best ||
      match.index < best.index ||
      (match.index === best.index && match[0].length > best.length)
    ) {
      best = { index: match.index, length: match[0].length, word };
    }
  }
  return best;
}

function splitConnectors(piece: ClausePiece, ranges: Array<[number, number]>): ClausePiece[] {
  const text = piece.text;
  const base = piece.start;
  const out: ClausePiece[] = [];
  let cursor = 0;
  let follows = piece.followsPrevious;
  while (cursor < text.length) {
    const found = earliestConnector(text, cursor, ranges.map(([s, e]) => [s - base, e - base]));
    if (!found) break;
    pushPiece(out, text, cursor, found.index, follows);
    follows = FOLLOWS.has(found.word);
    cursor = found.index + found.length;
    // Rebase: pushPiece uses indexes into `text`, then we shift.
  }
  pushPiece(out, text, cursor, text.length, follows);
  if (out.length === 0) return [piece];
  return out.map((item) => ({
    ...item,
    start: base + item.start,
    end: base + item.end
  }));
}

const LEADING_CONNECTOR =
  /^(?:phir uske baad|phir iske baad|uske baad|iske baad|aur phir|and then|and also|also|plus|phir|then|aur|and)\b[\s,]*/i;

/**
 * Split a transcript into clauses on punctuation and Hinglish/English connectors.
 * Task titles that themselves contain "and" are left intact.
 */
export function splitClauses(transcript: string, taskTitles: string[] = []): ClausePiece[] {
  const text = transcript.trim();
  if (!text) return [];
  const ranges = rangesForTitles(text, taskTitles);
  const punctuated = splitPunctuation(text, ranges);
  const pieces = punctuated.flatMap((piece) => splitConnectors(piece, ranges));
  return pieces
    .map((piece) => {
      const stripped = piece.text.replace(LEADING_CONNECTOR, '').trim();
      if (!stripped || stripped.length < 2) return null;
      const delta = piece.text.length - piece.text.trimStart().length;
      const removed = piece.text.trimStart().length - stripped.length;
      return {
        ...piece,
        text: stripped,
        start: piece.start + delta + Math.max(0, removed),
        followsPrevious: piece.followsPrevious || FOLLOWS.has(piece.text.match(LEADING_CONNECTOR)?.[0]?.trim().toLowerCase() ?? '')
      };
    })
    .filter((piece): piece is ClausePiece => piece != null && piece.text.length > 1);
}
