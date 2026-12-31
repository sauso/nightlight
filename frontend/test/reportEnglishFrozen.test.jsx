// THE REPORT'S ENGLISH IS FROZEN (issue #1282, translations phase 7).
//
// Phase 7 moves every sentence of the weekly and monthly report (the ones the page and the PDF share, in lib/reportFormat.js, and the PDF's
// own, in lib/reportLayout.js) out of the code and into the word files. The rule for the move is "English unchanged, word for word, on
// screen and in the PDF": a person who reads English must not see one sentence, one position or one page break differ.
//
// THIS FILE WAS WRITTEN FIRST, in its own commit, on the UNMODIFIED code, and passed before anything moved. The fixture was generated from
// that code (a throwaway script, not kept) and has not been edited since (`git log` on it shows one commit); the move changed only how
// this test REACHES the code (helpers/reportEnglishApi.js), never what it expects. A reworded sentence, a moved line, a changed page break
// or a different plural fails here. A deliberate rewording updates the fixture in the same commit and says so.
//
//   - "the page models": for each report shape (a week with scores, a month, a child with no score, too few nights, a period still
//     running, a camera change, every reason a night does not count, a night with one and a half wake-ups, a one-night period, a very long
//     name, no name) at en-GB and en-US: the title, every text op in order with its position and size, the paper, and how many other ops
//     each page holds. Dates and the clock are the "browser's" (the test stands in for it: fixtures/reportEnglishCases.js).
//   - "the shared helpers": the output of each lib/reportFormat.js helper on a table of inputs.
import { describe, test, expect } from 'vitest';
import FROZEN from './fixtures/reportEnglishFrozen.json';
import { api } from './helpers/reportEnglishApi.js';
import { REPORT_CASES, LOCALES, helperTable, pageModels } from './fixtures/reportEnglishCases.js';

describe('the report\'s English is frozen', () => {
  test('precondition: the pin is not vacuous (every report shape at every locale, and the helper table has every section)', () => {
    expect(Object.keys(FROZEN.models)).toHaveLength((Object.keys(REPORT_CASES).length + 1) * LOCALES.length);
    const lines = Object.values(FROZEN.models).flatMap((m) => m.pages.flatMap((p) => p.text));
    expect(lines.length).toBeGreaterThan(1000);
    // A month runs onto a second page, and the two paper sizes are both in it.
    expect(FROZEN.models['month | en-GB'].pages.length).toBeGreaterThan(1);
    expect(new Set(Object.values(FROZEN.models).map((m) => m.page.paper))).toEqual(new Set(['a4', 'letter']));
    for (const section of ['tiles', 'typicalText', 'spreadText', 'changeText', 'gapWords', 'chartModel', 'slotNames', 'gapSummary', 'notReadyWords', 'soFarText',
      'contextChangedText', 'insufficientText', 'comparedWithText', 'periodTitle', 'driftHint', 'estimateNote', 'extremeRows']) {
      expect(FROZEN.helpers, section).toHaveProperty(section);
    }
  });

  const models = pageModels(api);
  test.each(Object.keys(FROZEN.models))('the page model: %s', (name) => {
    expect(models[name]).toEqual(FROZEN.models[name]);
  });

  const helpers = helperTable(api);
  test.each(Object.keys(FROZEN.helpers))('the shared helper: %s', (section) => {
    expect(helpers[section]).toEqual(FROZEN.helpers[section]);
  });
});
