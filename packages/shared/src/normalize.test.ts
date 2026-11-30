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

  it('maps Hindi physics revision add line to English loanwords', () => {
    const out = normalizeTranscript(
      'फिजिक्स रिवीजन ऐड कर दो, कल शाम सात बजे के लिए एक घंटे का टैक्स है।'
    );
    expect(out).toContain('physics revision');
    expect(out).toContain('add kar dena');
    expect(out).toContain('1 ghante');
    expect(out).toContain('task');
    expect(out).not.toMatch(/phijiks|riveejan|taiks/);
  });

  it('fixes Hunterian spellings of physics and revision', () => {
    expect(normalizeTranscript('phijiks riveejan kal shaam')).toBe('physics revision kal shaam');
  });

  it('recovers English spoken as Devanagari phonetics', () => {
    const out = normalizeTranscript(
      'आई वांट टू स्टडी द फिजिक्स इन द इवनिंग सेवन पी एम केन केन यू रिमाइंड मी एट दैट टाइम'
    );
    expect(out).toContain('i want to study the physics');
    expect(out).toContain('evening');
    expect(out).toMatch(/7\s*pm/);
    expect(out).toContain('can you remind me at that time');
    expect(out).not.toMatch(/\bcan can\b/);
  });

  it('repairs Nemotron “at 8 am” damaged as एट एट एम / at at em', () => {
    expect(normalizeTranscript('आई वांट टू स्टडी फिजिक्स टुमॉरो एट एट एम')).toMatch(
      /study physics tomorrow at 8 am/
    );
    expect(normalizeTranscript('i want to study physics tomorrow at at em')).toContain('at 8 am');
    expect(normalizeTranscript('physics at 7 em')).toContain('7 am');
    // Bare "at em" keeps no invented hour — only digit+em or at-at-em are repaired.
    expect(normalizeTranscript('physics tomorrow at em')).not.toMatch(/\b\d{1,2}\s*am\b/);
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
