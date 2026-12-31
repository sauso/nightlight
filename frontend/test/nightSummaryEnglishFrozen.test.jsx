// THE NIGHT SUMMARY'S ENGLISH IS FROZEN (issue #1282, translations phase 6).
//
// Phase 6 moves every headline, observation and blurb sentence out of lib/nightSummaryPhrases.js into the word files, where a
// translator can reach them. The rule for the move is "English unchanged, word for word": a person who reads English must not
// see one sentence differ, and a night that picked the third variant yesterday must pick the third variant tomorrow.
//
// THIS FILE WAS WRITTEN FIRST, in its own commit, on the UNMODIFIED code, and passed before anything moved. The two fixtures
// were generated from that code and have not been edited since (`git log` on them shows one commit); the move changed only
// how this test READS the words (`englishWords()` below: from en.json through test/helpers/summaryWords.js), never what it
// expects. A reworded sentence, a reordered variant, a dropped variant or a changed
// hash input fails here. A deliberate rewording updates the fixtures in the same commit and says so.
//
//   - "every variant of every key": nightSummaryEnglish.json (exact strings, variants in order, the selector of each key)
//   - "the sentences a night actually reads": nightSummaryEnglishRendered.json, for three fixed seeds, every key, every group
//     (see fixtures/nightSummaryRenderCases.js for what is fed in). Clock times are compared in 24-hour form because the
//     English display leaves the 12/24-hour choice to the machine running the test.
import { describe, test, expect } from 'vitest';
import { nightSummaryText, nightBlurbText, headlineText } from '../src/lib/nightSummaryPhrases.js';
import { ENGLISH } from '../src/lib/i18n.js';
import { englishInOldShape } from './helpers/summaryWords.js';
import WORDS from './fixtures/nightSummaryEnglish.json';
import RENDERED from './fixtures/nightSummaryEnglishRendered.json';
import { RENDER_CASES } from './fixtures/nightSummaryRenderCases.js';

// How this test reaches the library's English words, in the shape of the fixture: from en.json, through the library's shape
// table (the adapter renames the new `none` group back to the old `zero` and turns the `count` plural object back into the old
// `one` and `other` groups; it adds and removes no word).
const englishWords = () => englishInOldShape(ENGLISH);

describe('the night summary\'s English is frozen', () => {
  test('precondition: the fixture is the whole library (6 headlines, 19 observation keys, 7 blurb sentences)', () => {
    expect(Object.keys(WORDS.headline)).toHaveLength(6);
    expect(Object.keys(WORDS.observation)).toHaveLength(19);
    expect(Object.keys(WORDS.blurb)).toHaveLength(7);
  });

  test('every variant of every headline, observation group and blurb sentence is exactly the frozen string, in order', () => {
    expect(englishWords()).toEqual(WORDS);
  });

  test('the sentences read for three seeds, every key and every group, are exactly the frozen ones', () => {
    const rendered = RENDER_CASES.render({ nightSummaryText, nightBlurbText, headlineText });
    expect(rendered).toEqual(RENDERED);
  });

  test('precondition: the rendering pin is not vacuous (every seed, many lines, and the three seeds do not all read alike)', () => {
    const seeds = Object.keys(RENDERED);
    expect(seeds).toHaveLength(3);
    for (const seed of seeds) expect(RENDERED[seed].celsius.observations.length).toBeGreaterThan(30);
    const first = JSON.stringify(RENDERED[seeds[0]]);
    expect(seeds.slice(1).some((s) => JSON.stringify(RENDERED[s]) !== first)).toBe(true);
  });
});
