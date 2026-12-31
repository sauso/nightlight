// How the frozen-English pin (reportEnglishFrozen.test.jsx) reaches the report's words and layout. THIS is the only file that changes
// when an export is renamed or moved (issue #1282, phase 7: the words moved into the word files); the inputs (fixtures/
// reportEnglishCases.js) and the expected words (fixtures/reportEnglishFrozen.json) never do.
import { buildReportPage } from '../../src/lib/reportLayout.js';
import {
  FIGURE_TILES, changeText, chartModel, comparedWithText, contextChangedText, driftHintText, estimateNoteText, extremeRows, gapSummary, gapWords,
  insufficientText, notReadyWords, periodTitle, slotName, soFarText, spreadText, typicalText,
} from '../../src/lib/reportFormat.js';
import { createTranslator, ENGLISH } from '../../src/lib/i18n.js';

// Phase 7: the tiles' labels and units moved from the table into the word files (`labelKey` / `unitKey`), the two fixed sentences became
// functions of a translator, and every helper answers English with no translator. Only how the pin READS them changed.
const english = createTranslator(ENGLISH);

export const api = {
  buildReportPage,
  tiles: () => FIGURE_TILES.map((s) => ({ key: s.key, label: english(s.labelKey), unit: s.unitKey ? english(s.unitKey) : null, change: s.change })),
  typicalText,
  spreadText,
  changeText,
  gapWords,
  chartModel,
  slotName,
  gapSummary,
  notReadyWords,
  soFarText,
  contextChangedText,
  insufficientText,
  comparedWithText,
  periodTitle,
  driftHint: () => driftHintText(),
  estimateNote: () => estimateNoteText(),
  extremeRows,
};
