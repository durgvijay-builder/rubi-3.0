import { describe, expect, it } from 'vitest';
import { normalizeNumbers, normalizeTranscript, transliterateDevanagari } from './normalize.js';

describe('normalizeTranscript', () => {
  it('maps कल सुबह दस बजे to kal subah 10 baje', () => {
    expect(normalizeTranscript('कल सुबह दस बजे')).toBe('kal subah 10 baje');
  });

  it('romanizes parso DBMS assignment line', () => {
    const out = normalizeTranscript('परसों शाम पांच बजे डीबीएमएस असाइनमेंट जमा करना है');
    expect(out).toContain('parso shaam 5 baje dbms assignment');
  });

  it('maps सात बजे योगा करना है', () => {
    expect(normalizeTranscript('सात बजे योगा करना है')).toBe('7 baje yoga karna hai');
  });

  it('maps सेवन दिसंबर', () => {
    expect(normalizeTranscript('सेवन दिसंबर')).toBe('7 december');
  });

  it('keeps kar do from becoming kar 2', () => {
    expect(normalizeTranscript('Gym ko kar do')).toBe('gym ko kar do');
  });

  it('maps saadhe paanch baje to 5:30 baje', () => {
    expect(normalizeTranscript('saadhe paanch baje')).toBe('5:30 baje');
  });

  it('mixes Latin digits with Devanagari baje', () => {
    expect(normalizeTranscript('kal 5 बजे gym')).toBe('kal 5 baje gym');
  });
});

describe('normalizeNumbers helpers', () => {
  it('only converts do next to baje', () => {
    expect(normalizeNumbers('do baje')).toMatch(/2 baje/i);
    expect(normalizeNumbers('kar do')).toMatch(/kar do/i);
  });

  it('transliterates दिसंबर via overrides path', () => {
    expect(transliterateDevanagari('दिसंबर')).toMatch(/december/i);
  });
});
