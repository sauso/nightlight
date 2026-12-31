// THE NIGHT SUMMARY'S VOICE, IN EVERY LANGUAGE (issue #1282, translations phase 6).
//
// The English voice rules (lib/nightSummaryPhrases.js: descriptive only, calm, short, past tense, no advice or cause or verdict, no
// sleep stage, no pronoun or name for the child, "bed" and never "crib") are the owner's, and they apply in EVERY language. A
// mechanical test cannot read French or Polish, so each language carries a list of BANNED WORDS (test/voice/<code>.json) and a
// native reader signs it: `reviewedBy` is null until someone has, and the registry may not call a language `complete` while it is.
// The rules that need no language at all (no "!", no emoji, one sentence ending in a full stop, under 120 characters, a headline
// under 40) are shared by every language.
//
// THE CLAIMS, each with the test that fails without it:
//   - every registered language that has summary words has a voice file with a list of words and a reviewedBy of null or a name;
//     a `complete` language has a name; a language with words and no file FAILS      "the voice files"
//   - every variant of every language obeys the shared rules and avoids its language's banned words   "every variant, every language"
//   - the matching is Unicode whole-word, case-insensitive, and treats "’" as "'"   "the matching"
//   - the English list is the one the guardrail test had before the move, unchanged   "the English list is unchanged"
//   - the French list holds the words the voice rules need, and does not ban "l'" (also the article)    "the French list"
//   - the guard can fail: a hostile French sentence is caught                         "the guard catches what it claims"
//
// WHAT THIS DOES NOT PROVE: that a French sentence is good French (a machine draft; the list is what a native reader signs), nor
// that the banned list is complete for a language. A banned list is a net with holes, and a reviewer reads the sentences too.
import { describe, test, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { REGISTRY, ENGLISH } from '../src/lib/i18n.js';
import { flatVariants } from './helpers/summaryWords.js';
import { isBanned, bannedRe } from './helpers/voiceMatch.js';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const hasSummary = (messages) => Object.keys(messages).some((k) => k.startsWith('summary.'));
const messagesOf = (code) => (code === 'en' ? ENGLISH : readJson(`src/locales/${code}.json`));
const voiceOf = (code) => (existsSync(`test/voice/${code}.json`) ? readJson(`test/voice/${code}.json`) : undefined);

// The problems with the voice files of a registry, as sentences ([] = fine). Pure, so a fixture registry can exercise every rule:
// the real registry is `partial` for French, so "complete needs reviewedBy" could never fail on it.
// THE REFERENCE LANGUAGE (English) IS EXEMPT FROM THE SIGN-OFF RULE ONLY: it is registered `complete` and its list is the owner's own
// original guardrail (nobody else reads English for it), so "no reviewedBy" there is not a gap. Every other language that is called
// `complete` needs a named reader, and a fixture registry (code 'xx') proves that rule fires.
export function voiceProblems(registry, messagesByCode, voiceByCode, { reference = 'en' } = {}) {
  const problems = [];
  for (const entry of registry) {
    if (!hasSummary(messagesByCode[entry.code] ?? {})) continue; // no summary words, no voice to hold
    const voice = voiceByCode[entry.code];
    if (!voice) { problems.push(`${entry.code}: has summary words and no test/voice/${entry.code}.json`); continue; }
    if (!Array.isArray(voice.banned) || voice.banned.length === 0 || !voice.banned.every((w) => typeof w === 'string' && w.trim() !== '')) {
      problems.push(`${entry.code}: "banned" must be a non-empty list of words`);
    }
    const signed = typeof voice.reviewedBy === 'string' && voice.reviewedBy.trim() !== '';
    if (voice.reviewedBy !== null && !signed) problems.push(`${entry.code}: "reviewedBy" must be null or a name`);
    if (entry.status === 'complete' && entry.code !== reference && !signed) problems.push(`${entry.code}: the language is "complete" and its voice list has no reviewedBy`);
  }
  return problems;
}

const EMOJI = /\p{Extended_Pictographic}/u;
// The problems with one language's sentences ([] = fine): the shared rules, then the language's banned words.
export function sentenceProblems(variants, banned) {
  const problems = [];
  for (const v of variants) {
    const where = `${v.kind} ${v.key}/${v.group}${v.category ? `.${v.category}` : ''}[${v.i}] "${v.text}"`;
    for (const word of banned) if (isBanned(v.text, word)) problems.push(`${where}: banned word "${word}"`);
    if (v.text.includes('!')) problems.push(`${where}: has an exclamation mark`);
    if (EMOJI.test(v.text)) problems.push(`${where}: has an emoji`);
    if (v.text.length >= 120) problems.push(`${where}: is ${v.text.length} characters (limit 119)`);
    if (v.kind === 'headline' && v.text.length >= 40) problems.push(`${where}: a headline is ${v.text.length} characters (limit 39)`);
    // One sentence, ending in a full stop: no other full stop once placeholders and digits are out of the way.
    if (!/^[^.]+\.$/.test(v.text.replace(/\{\w+\}/g, 'x').replace(/\d/g, 'x'))) problems.push(`${where}: is not one sentence ending in a full stop`);
  }
  return problems;
}

const WITH_WORDS = REGISTRY.filter((e) => hasSummary(messagesOf(e.code)));
const MESSAGES = Object.fromEntries(REGISTRY.map((e) => [e.code, messagesOf(e.code)]));
const VOICES = Object.fromEntries(REGISTRY.map((e) => [e.code, voiceOf(e.code)]));

describe('the voice files', () => {
  test('precondition: English and French both have summary words and a voice file', () => {
    expect(WITH_WORDS.map((e) => e.code)).toEqual(expect.arrayContaining(['en', 'fr']));
    for (const code of ['en', 'fr']) expect(VOICES[code], code).toBeDefined();
  });

  test('every registered language with summary words has a valid voice file', () => {
    expect(voiceProblems(REGISTRY, MESSAGES, VOICES)).toEqual([]);
  });

  test('a language with summary words and no voice file FAILS; one without summary words needs none', () => {
    const registry = [{ code: 'xx', status: 'partial' }, { code: 'yy', status: 'partial' }];
    const messages = { xx: { 'summary.headline.settled': ['Calme.'] }, yy: { 'nav.live': 'Live' } };
    expect(voiceProblems(registry, messages, {})).toEqual(['xx: has summary words and no test/voice/xx.json']);
  });

  test('a `complete` language must have reviewedBy set (a fixture registry: the real French is partial)', () => {
    const messages = { xx: { 'summary.headline.settled': ['Calme.'] } };
    const registry = (status) => [{ code: 'xx', status }];
    const voice = (reviewedBy) => ({ xx: { banned: ['mot'], reviewedBy } });
    expect(voiceProblems(registry('partial'), messages, voice(null))).toEqual([]);
    expect(voiceProblems(registry('complete'), messages, voice(null))).toEqual(['xx: the language is "complete" and its voice list has no reviewedBy']);
    expect(voiceProblems(registry('complete'), messages, voice('  '))).toEqual([
      'xx: "reviewedBy" must be null or a name', 'xx: the language is "complete" and its voice list has no reviewedBy']);
    expect(voiceProblems(registry('complete'), messages, voice('A. Reader'))).toEqual([]);
    expect(voiceProblems(registry('partial'), messages, voice(7))).toEqual(['xx: "reviewedBy" must be null or a name']);
    // Only the reference language is exempt: the same fixture under its code is not.
    const asEnglish = { en: { 'summary.headline.settled': ['Calme.'] } };
    const unsigned = { en: { banned: ['mot'], reviewedBy: null } };
    expect(voiceProblems([{ code: 'en', status: 'complete' }], asEnglish, unsigned)).toEqual([]);
    expect(voiceProblems([{ code: 'en', status: 'complete' }], asEnglish, unsigned, { reference: 'zz' }))
      .toEqual(['en: the language is "complete" and its voice list has no reviewedBy']);
  });

  test('a voice file with no words, or a blank or non-string word, is a problem', () => {
    const messages = { xx: { 'summary.headline.settled': ['Calme.'] } };
    const registry = [{ code: 'xx', status: 'partial' }];
    for (const banned of [[], ['mot', ''], ['mot', 5], 'mot', undefined]) {
      expect(voiceProblems(registry, messages, { xx: { banned, reviewedBy: null } })).toEqual(['xx: "banned" must be a non-empty list of words']);
    }
  });
});

describe('every variant, every language', () => {
  for (const entry of WITH_WORDS) {
    test(`${entry.code}: the shared rules and the language's banned words hold for every variant`, () => {
      const variants = flatVariants(MESSAGES[entry.code]);
      expect(variants.length).toBeGreaterThan(60); // precondition: the walk really found the sentences
      expect(sentenceProblems(variants, VOICES[entry.code].banned)).toEqual([]);
    });
  }
});

describe('the matching', () => {
  test('whole words only: "cot" is not in "scotch", "il" is not in "fil" or "utile"', () => {
    expect(isBanned('A scotch', 'cot')).toBe(false);
    expect(isBanned('Un fil utile', 'il')).toBe(false);
    expect(isBanned('Il a dormi', 'il')).toBe(true);
    expect(isBanned('Dormi, il a', 'il')).toBe(true);
  });

  test('any case, in any script: "REM" finds "rem", and "sûr" finds "SÛR" but not "sûre"', () => {
    expect(isBanned('the rem phase', 'REM')).toBe(true);
    expect(isBanned('Un SÛR repos', 'sûr')).toBe(true);
    expect(isBanned('Une nuit sûre', 'sûr')).toBe(false);
    expect(isBanned('Une nuit sûre', 'sûre')).toBe(true);
  });

  test('an accented letter is a letter, not a boundary (a \\b match would find "id" inside "idéal")', () => {
    expect(isBanned('Un idéal', 'id')).toBe(false);
    expect(/\bid\b/i.test('Un idéal')).toBe(true); // what a \b based match would have done
    expect(isBanned('Un idéal', 'idéal')).toBe(true);
  });

  test('a space in a term matches any run of whitespace, a no-break space included', () => {
    expect(isBanned('Du sommeil profond', 'sommeil profond')).toBe(true);
    expect(isBanned('Du sommeil   profond', 'sommeil profond')).toBe(true);
    expect(isBanned('Du sommeilprofond', 'sommeil profond')).toBe(false);
  });

  test('"’" and "\'" are the same: the text and the term are both reduced first', () => {
    expect(isBanned('Un lit d’enfant', 'lit d\'enfant')).toBe(true);
    expect(isBanned('Un lit d\'enfant', 'lit d’enfant')).toBe(true);
    expect(isBanned('Un lit d’enfant', 'lit d’enfant')).toBe(true);
  });

  test('a term that ends in an apostrophe is a word start: no trailing boundary', () => {
    expect(isBanned('Jusqu’à demain', 'jusqu\'')).toBe(true);
    expect(isBanned('Jusqu\'a demain', 'jusqu’')).toBe(true);
    // And an ordinary term still needs its trailing boundary.
    expect(isBanned('Jusquà demain', 'jusqu')).toBe(false);
  });

  test('look-alike characters are the same: a no-break hyphen, a decomposed accent and a modifier apostrophe do not hide a word', () => {
    expect(isBanned('Elle‑même', 'elle-même')).toBe(true);
    expect(isBanned('Une nuit sûre', 'sûre')).toBe(true);
    expect(isBanned('Un lit dʼenfant', "lit d'enfant")).toBe(true);
  });

  test('regex characters in a term are literal, not syntax', () => {
    expect(isBanned('a (b) c', '(b)')).toBe(true);
    expect(isBanned('a b c', '(b)')).toBe(false); // as a pattern, "(b)" would match a bare "b"
    expect(isBanned('a.b', 'a.b')).toBe(true);
    expect(isBanned('axb', 'a.b')).toBe(false);
    expect(bannedRe('a+b').test('a+b')).toBe(true);
  });
});

describe('the English list is unchanged', () => {
  test('the list moved to test/voice/en.json is the one the guardrail test had, in the same order', () => {
    expect(voiceOf('en').banned).toEqual(['ideal', 'safe', 'healthy', 'badly', 'poor', 'because', 'parent', 'mum', 'dad', 'deep sleep', 'REM', 'light sleep', 'should', 'crib', 'cot',
      'he', 'she', 'they', 'them', 'their', 'his', 'her', 'him', 'hers']);
  });
});

describe('the French list', () => {
  const banned = voiceOf('fr').banned;

  test('holds each kind of word the voice rules ban: pronouns, verdicts, cause and advice, people, sleep stages and the cot', () => {
    for (const word of ['il', 'elle', 'ils', 'elles', 'lui', 'leur', 'leurs', 'son', 'sa', 'ses', 'eux', 'elle-même']) expect(banned, word).toContain(word);
    for (const word of ['sûr', 'sain', 'idéal', 'mauvais', 'mal', 'bien']) expect(banned, word).toContain(word);
    for (const word of ['parce que', 'car', 'afin de', 'devrait', 'devriez']) expect(banned, word).toContain(word);
    for (const word of ['parent', 'parents', 'maman', 'papa']) expect(banned, word).toContain(word);
    for (const word of ['sommeil profond', 'sommeil léger', 'sommeil paradoxal', 'REM']) expect(banned, word).toContain(word);
    for (const word of ['berceau', 'lit de bébé']) expect(banned, word).toContain(word);
  });

  test('does NOT ban "l\'" (it is also the article, and the pronoun forms are listed whole) and is still a draft: nobody has signed it', () => {
    expect(banned).not.toContain('l\'');
    expect(banned).not.toContain('l’');
    expect(voiceOf('fr').reviewedBy).toBeNull();
    expect(REGISTRY.find((e) => e.code === 'fr').status).toBe('partial');
  });

  test('is a list of lower-case or fixed words with no duplicates, in the style of the English one', () => {
    expect(new Set(banned.map((w) => w.toLowerCase())).size).toBe(banned.length);
  });
});

describe('the guard catches what it claims (hostile sentences)', () => {
  const v = (text, kind = 'observation') => [{ kind, key: 'k', group: 'all', category: null, i: 0, text }];
  const FR_BANNED = voiceOf('fr').banned;

  test('each shared rule fires on its own sentence', () => {
    expect(sentenceProblems(v('Une bonne nuit!'), [])).toEqual(expect.arrayContaining([expect.stringContaining('exclamation')]));
    expect(sentenceProblems(v('Une nuit \u{1F634}.'), [])).toEqual(expect.arrayContaining([expect.stringContaining('emoji')]));
    expect(sentenceProblems(v('Une nuit sans fin'), [])).toEqual(expect.arrayContaining([expect.stringContaining('full stop')]));
    expect(sentenceProblems(v('Une phrase. Puis une autre.'), [])).toEqual(expect.arrayContaining([expect.stringContaining('full stop')]));
    expect(sentenceProblems(v(`${'mot '.repeat(40)}fin.`), [])).toEqual(expect.arrayContaining([expect.stringContaining('limit 119')]));
    expect(sentenceProblems(v('Une phrase de quarante caractères tout rond.', 'headline'), [])).toEqual(expect.arrayContaining([expect.stringContaining('headline')]));
    // The same sentence as an observation is fine on length (under 120), so the headline limit is its own rule.
    expect(sentenceProblems(v('Une phrase de quarante caractères tout rond.'), [])).toEqual([]);
    // A placeholder or digits are not full stops.
    expect(sentenceProblems(v('Un total de {minutes} de sommeil, soit 10.5 heures.'), [])).toEqual(expect.arrayContaining([expect.stringContaining('full stop')]));
    expect(sentenceProblems(v('Un total de {minutes} de sommeil.'), [])).toEqual([]);
  });

  test('a French sentence with a pronoun, a verdict, a cause, a person, a sleep stage or a cot is caught, in the real list', () => {
    for (const text of [
      'Il a dormi toute la nuit.', 'Une nuit mauvaise.', 'Un sommeil sain.', 'Une nuit calme parce que tout allait bien.',
      'Maman est passée vers 2:00.', 'Du sommeil profond jusqu’à l’aube.', 'Une nuit dans le berceau.', 'Un réveil de lui.',
      'Leur nuit a été longue.',
    ]) {
      expect(sentenceProblems(v(text), FR_BANNED), text).not.toEqual([]);
    }
  });

  test('and the draft itself, with one of its sentences replaced by a hostile one, fails', () => {
    const fr = readJson('src/locales/fr.json');
    const tampered = { ...fr, 'summary.settling_time.all': ['Il a mis du temps à s’endormir.', ...fr['summary.settling_time.all'].slice(1)] };
    expect(sentenceProblems(flatVariants(tampered), FR_BANNED)).toEqual([expect.stringContaining('banned word "il"')]);
    expect(sentenceProblems(flatVariants(fr), FR_BANNED)).toEqual([]);
  });
});
