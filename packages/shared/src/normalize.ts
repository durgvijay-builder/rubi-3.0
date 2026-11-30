/** Hunterian-style Devanagari → Roman, plus clock/duration number words. */

const VIRAMA = '\u094D';
const ANUSVARA = '\u0902';
const CANDRABINDU = '\u0901';
const VISARGA = '\u0903';
/** Marks an inherent schwa so Latin override words like "yoga" keep their final a. */
const INHERENT_A = '\u0001';

const INDEPENDENT_VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  ऍ: 'e',
  ऑ: 'o'
};

const MATRAS: Record<string, string> = {
  '\u093E': 'aa',
  '\u093F': 'i',
  '\u0940': 'ee',
  '\u0941': 'u',
  '\u0942': 'oo',
  '\u0943': 'ri',
  '\u0947': 'e',
  '\u0948': 'ai',
  '\u094B': 'o',
  '\u094C': 'au'
};

const CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'ng',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'ny',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  ळ: 'l',
  क़: 'q',
  ख़: 'kh',
  ग़: 'g',
  ज़: 'z',
  फ़: 'f',
  ड़: 'd',
  ढ़: 'dh'
};

const DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9'
};

const WORD_OVERRIDES: Record<string, string> = {
  कल: 'kal',
  परसों: 'parso',
  परसो: 'parso',
  आज: 'aaj',
  सुबह: 'subah',
  शाम: 'shaam',
  रात: 'raat',
  दोपहर: 'dopahar',
  बजे: 'baje',
  बुज: 'baje',
  बजकर: 'bajkar',
  मिनट: 'minute',
  घंटा: 'ghanta',
  घंटे: 'ghante',
  पहले: 'pehle',
  'याद दिला देना': 'yaad dilana',
  'याद दिलाना': 'yaad dilana',
  'याद दिलाओ': 'yaad dilana',
  याद: 'yaad',
  दिलाना: 'dilana',
  करना: 'karna',
  करनी: 'karni',
  है: 'hai',
  हैं: 'hai',
  और: 'aur',
  फिर: 'phir',
  बाद: 'baad',
  सोमवार: 'somvar',
  मंगलवार: 'mangalvar',
  बुधवार: 'budhvar',
  गुरुवार: 'guruvar',
  शुक्रवार: 'shukravar',
  शनिवार: 'shanivar',
  रविवार: 'ravivar',
  'मशीन लर्निंग': 'machine learning',
  मशीनलर्निंग: 'machine learning',
  मशीन: 'machine',
  लर्निंग: 'learning',
  'फुल लर्निंग': 'full learning',
  फुल: 'full',
  असाइनमेंट: 'assignment',
  असाइनमेन्ट: 'assignment',
  डीबीएमएस: 'dbms',
  जिम: 'gym',
  योगा: 'yoga',
  बर्थडे: 'birthday',
  मीटिंग: 'meeting',
  'रिमाइंड मी': 'remind me',
  रिमाइंडर: 'reminder',
  रिमाइंड: 'remind',
  'वन डेफोर': 'one day before',
  'वन डे बिफोर': 'one day before',
  शिफ्ट: 'shift',
  डिलीट: 'delete',
  कैंसल: 'cancel',
  दिसंबर: 'december',
  दिसम्बर: 'december',
  जमा: 'jama',
  'सब टैक्स': 'subtask',
  सबटास्क: 'subtask',
  सबमिट: 'submit',
  'चैप्टर वन एंड टू': 'chapter one and two',
  'चैप्टर वन': 'chapter one',
  चैप्टर: 'chapter',
  बिफोर: 'before',
  डेडलाइन: 'deadline',
  'ऐड कर देना': 'add kar dena',
  'ऐड कर दो': 'add kar dena',
  ऐड: 'add',
  एंड: 'and',
  मुझे: 'mujhe',
  'मेरे दोस्त': 'mere dost',
  'उसके लिए': 'uske liye',
  लिए: 'liye',
  'लेने हैं': 'lena hai',
  'लेना है': 'lena hai',
  लेना: 'lena',
  गिफ्ट्स: 'gift',
  गिफ्ट: 'gift',
  राहुल: 'rahul',
  रोहित: 'rohit',
  मॉर्निंग: 'morning',
  मोरनिंग: 'morning',
  'तो तो': 'toh',
  तो: 'toh',
  में: 'me',
  कि: 'ki',
  का: 'ka',
  की: 'ki',
  को: 'ko',
  के: 'ke',
  कुछ: 'kuch',
  'इज़ जस्ट': 'is',
  /** Common English loanwords that Hunterian would mangle (phijiks, riveejan, taiks). */
  फिजिक्स: 'physics',
  फिजिक्स्: 'physics',
  'फिज़िक्स': 'physics',
  रिवीजन: 'revision',
  रिविजन: 'revision',
  टास्क: 'task',
  टैस्क: 'task',
  /** STT often writes "task" as टैक्स in Hindi/Hinglish speech. */
  टैक्स: 'task',
  /**
   * English spoken into a Hindi STT path (Nemotron auto / hi-IN) often lands as
   * Devanagari phonetics: "आई वांट टू स्टडी…" for "I want to study…".
   */
  'आई वांट': 'i want',
  'पी एम': 'pm',
  'पीएम': 'pm',
  'ए पी एम': 'am',
  'द फिजिक्स': 'the physics',
  'द इवनिंग': 'the evening',
  'द मशीन': 'the machine',
  आई: 'i',
  वांट: 'want',
  टू: 'to',
  स्टडी: 'study',
  इवनिंग: 'evening',
  सेवन: 'seven',
  केन: 'can',
  यू: 'you',
  एट: 'at',
  दैट: 'that',
  टाइम: 'time',
  असाइन: 'assign',
  ऑफ: 'of',
  फॉर: 'for',
  टुमॉरो: 'tomorrow',
  टुमॉर्रो: 'tomorrow',
  टुमारो: 'tomorrow',
  /** "at 8 am" often lands as एट एट एम (eight → at, am → em). */
  'एट एट एम': 'at 8 am',
  'एट एट ए एम': 'at 8 am',
  'एट एम': 'am',
  'ए एम': 'am',
  फंडामेंटल्स: 'fundamentals',
  फन्डामेंटल्स: 'fundamentals',
  लर्न: 'learn',
  आल: 'all',
  ओल: 'all',
  आंड: 'and',
  बट: 'but',
  विश: 'which',
  इज: 'is',
  लास्ट: 'last',
  डेट: 'date',
  सबमिशन: 'submission',
  सबमिस्शन: 'submission',
  शेड्यूल: 'schedule',
  दस: 'das',
  पांच: 'paanch',
  पाँच: 'paanch',
  सात: 'saat',
  आठ: 'aath',
  नौ: 'nau',
  एक: 'ek',
  दो: 'do',
  तीन: 'teen',
  चार: 'char',
  छह: 'chhe',
  छः: 'chhe'
};

/** After Devanagari→Roman, fix Hunterian spellings of known loanwords / English phonetics. */
const ROMAN_WORD_FIXES: Record<string, string> = {
  phijiks: 'physics',
  phisiks: 'physics',
  fiziks: 'physics',
  riveejan: 'revision',
  rivijan: 'revision',
  rivision: 'revision',
  taiks: 'task',
  aaee: 'i',
  vaant: 'want',
  stadee: 'study',
  ivaning: 'evening',
  sevan: 'seven',
  kain: 'can',
  yoo: 'you',
  rimaai: 'remind',
  taaim: 'time',
  asaain: 'assign',
  oph: 'of',
  phaor: 'for',
  tumaoro: 'tomorrow',
  tumaaroo: 'tomorrow',
  phandaametals: 'fundamentals',
  dait: 'that',
  larn: 'learn'
};

const NUMBER_CONTEXT =
  /^(?:baje|bajkar|am|pm|a\.m\.|p\.m\.|minute|minutes|min|ghanta|ghante|hour|hours|tarikh|date|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/i;

const WORD_DIGIT: Record<string, string> = {
  ek: '1',
  one: '1',
  do: '2',
  two: '2',
  teen: '3',
  three: '3',
  char: '4',
  chaar: '4',
  four: '4',
  paanch: '5',
  panch: '5',
  five: '5',
  chhe: '6',
  chhah: '6',
  six: '6',
  saat: '7',
  seven: '7',
  aath: '8',
  eight: '8',
  nau: '9',
  nine: '9',
  das: '10',
  ten: '10',
  gyarah: '11',
  eleven: '11',
  barah: '12',
  twelve: '12'
};

function isDevanagariLetter(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x0900 && code <= 0x097f;
}

function applyWordOverrides(text: string): string {
  let out = text;
  const entries = Object.entries(WORD_OVERRIDES).sort((a, b) => b[0].length - a[0].length);
  for (const [deva, roman] of entries) {
    out = out.split(deva).join(roman);
  }
  return out;
}

/**
 * Rule-based Hunterian-style Devanagari → Roman.
 * Drops the inherent "a" at the end of a word ("kal", not "kala").
 */
export function transliterateDevanagari(text: string): string {
  let out = applyWordOverrides(text);
  out = out.replace(/।/g, '.');
  for (const [deva, digit] of Object.entries(DIGITS)) {
    out = out.split(deva).join(digit);
  }

  let result = '';
  let i = 0;
  const chars = [...out];

  while (i < chars.length) {
    const ch = chars[i] ?? '';

    if (!isDevanagariLetter(ch) && ch !== VIRAMA) {
      if (result.endsWith(INHERENT_A) && !/[a-zA-Z\u0900-\u097F]/.test(ch)) {
        result = result.slice(0, -1);
      }
      result += ch;
      i += 1;
      continue;
    }

    if (ch in INDEPENDENT_VOWELS) {
      result += INDEPENDENT_VOWELS[ch];
      i += 1;
      continue;
    }

    if (ch === ANUSVARA || ch === CANDRABINDU) {
      result += 'n';
      i += 1;
      continue;
    }

    if (ch === VISARGA) {
      result += 'h';
      i += 1;
      continue;
    }

    let cons = ch;
    if (chars[i + 1] === '\u093C') {
      const nuktaForm = ch + '\u093C';
      if (nuktaForm in CONSONANTS) {
        cons = nuktaForm;
        i += 1;
      }
    }

    if (cons in CONSONANTS) {
      const base = CONSONANTS[cons]!;
      i += 1;
      const next = chars[i] ?? '';
      if (next === VIRAMA) {
        result += base;
        i += 1;
        continue;
      }
      if (next in MATRAS) {
        result += base + MATRAS[next];
        i += 1;
        continue;
      }
      result += base + INHERENT_A;
      continue;
    }

    if (ch in MATRAS) {
      result += MATRAS[ch];
      i += 1;
      continue;
    }

    if (ch !== VIRAMA && ch !== '\u093C') {
      result += ch;
    }
    i += 1;
  }

  if (result.endsWith(INHERENT_A)) {
    result = result.slice(0, -1);
  }
  result = result.split(INHERENT_A).join('a');
  return result;
}

function stripPunct(token: string): { bare: string; trail: string } {
  const m = token.match(/^(.*?)([.,;:!?]*)$/);
  return { bare: m?.[1] ?? token, trail: m?.[2] ?? '' };
}

/**
 * Map number words to digits only when next to clock/duration/date context.
 * Keeps "kar do" from becoming "kar 2".
 */
export function normalizeNumbers(text: string): string {
  let out = text;

  // Devanagari English spellings before months / baje (while still Devanagari).
  const devaPairs: Array<[RegExp, string]> = [
    [/सेवन/g, '7'],
    [/एट/g, '8'],
    [/नाइन/g, '9'],
    [/टेन/g, '10'],
    [/इलेवन/g, '11'],
    [/ट्वेल्व|ट्वेलव/g, '12'],
    [/वन/g, '1'],
    [/टू/g, '2'],
    [/थ्री/g, '3'],
    [/फोर/g, '4'],
    [/फाइव/g, '5'],
    [/सिक्स/g, '6']
  ];
  for (const [pattern, digit] of devaPairs) {
    out = out.replace(
      new RegExp(
        `(${pattern.source})(\\s*)(दिसंबर|दिसम्बर|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|बजे|बजकर)`,
        'g'
      ),
      `${digit}$2$3`
    );
  }

  out = out.replace(/\bsaadhe\s+(paanch|panch|5)\b/gi, '5:30');
  out = out.replace(/\bsaadhe\s+(saat|7)\b/gi, '7:30');
  out = out.replace(/\bsaadhe\s+(char|chaar|4)\b/gi, '4:30');
  out = out.replace(/\bsaadhe\s+(teen|3)\b/gi, '3:30');
  out = out.replace(/\bsaadhe\s+(do|2)\b/gi, '2:30');
  out = out.replace(/\bsaadhe\s+(ek|1)\b/gi, '1:30');
  out = out.replace(/\bsaadhe\s+(aath|8)\b/gi, '8:30');
  out = out.replace(/\bsaadhe\s+(nau|9)\b/gi, '9:30');
  out = out.replace(/\bsaadhe\s+(chhe|chhah|6)\b/gi, '6:30');
  out = out.replace(/\bsawa\s+(paanch|panch|5)\b/gi, '5:15');
  out = out.replace(/\bpaune\s+(paanch|panch|5)\b/gi, '4:45');
  out = out.replace(/\bdhai\b/gi, '2.5');
  out = out.replace(/\bdedh\b/gi, '1.5');

  out = out.replace(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|ek|do|teen|char|chaar|paanch|panch|chhe|chhah|saat|aath|nau|das|gyarah|barah)\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/gi,
    (_m, word: string, month: string) => `${WORD_DIGIT[word.toLowerCase()] ?? word} ${month}`
  );

  const parts = out.split(/(\s+)/);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? '';
    if (/^\s*$/.test(part)) continue;
    const { bare, trail } = stripPunct(part);
    const key = bare.toLowerCase();
    if (!(key in WORD_DIGIT)) continue;

    let hasCtx = false;
    for (let j = i + 1; j < parts.length; j += 1) {
      const n = (parts[j] ?? '').trim();
      if (!n) continue;
      if (NUMBER_CONTEXT.test(stripPunct(n).bare)) hasCtx = true;
      break;
    }
    if (!hasCtx) {
      for (let j = i - 1; j >= 0; j -= 1) {
        const p = (parts[j] ?? '').trim();
        if (!p) continue;
        const pb = stripPunct(p).bare;
        if (NUMBER_CONTEXT.test(pb) || /^\d{1,2}(?::\d{2})?$/.test(pb)) hasCtx = true;
        break;
      }
    }
    if (hasCtx) {
      parts[i] = WORD_DIGIT[key] + trail;
    }
  }

  return parts.join('');
}

/** Repair common STT clock damage before Rules/LLM see the line. */
export function repairSttClockTokens(text: string): string {
  let out = text;
  // "at eight am" → "at at em" / "at at am" (eight misheard as a second "at")
  out = out.replace(/\bat\s+at\s+(?:em|am)\b/gi, 'at 8 am');
  out = out.replace(/\bat\s+(?:eight|ait|eit|ate)\s+(?:em|am)\b/gi, 'at 8 am');
  // Only repair "em" when a digit is already present — bare "at em" must not invent a clock.
  out = out.replace(/\b(\d{1,2})\s+em\b/gi, '$1 am');
  out = out.replace(/\b(\d{1,2})\s+pee\s*m\b/gi, '$1 pm');
  out = out.replace(/\bpee\s+em\b/gi, 'pm');
  out = out.replace(/\bpee\s+ee\s+em\b/gi, 'pm');
  out = out.replace(/\bee\s+em\b/gi, 'am');
  return out;
}

function applyRomanWordFixes(text: string): string {
  let out = text
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s+$/.test(part)) return part;
      const { bare, trail } = stripPunct(part);
      const key = bare.toLowerCase();
      const fixed = ROMAN_WORD_FIXES[key];
      return fixed ? fixed + trail : part;
    })
    .join('');
  out = repairSttClockTokens(out);
  return out;
}

/** Drop streaming STT stutters: "can can can" → "can". */
export function collapseRepeatedWords(text: string): string {
  return text.replace(/\b([a-z0-9']+)(?:\s+\1)+\b/gi, '$1');
}

/** Unicode NFC → Devanagari Roman → number words → lowercase → collapse spaces. */
export function normalizeTranscript(text: string): string {
  let out = text.normalize('NFC');
  // Phrase overrides (incl. clock rescue) run inside transliterateDevanagari via WORD_OVERRIDES.
  out = normalizeNumbers(out);
  out = transliterateDevanagari(out);
  out = applyRomanWordFixes(out);
  out = normalizeNumbers(out);
  out = out.toLowerCase().replace(/\s+/g, ' ').trim();
  out = collapseRepeatedWords(out);
  out = repairSttClockTokens(out);
  return out;
}
