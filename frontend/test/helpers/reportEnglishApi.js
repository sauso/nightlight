// How the frozen-English pin (reportEnglishFrozen.test.jsx) reaches the report's words and layout. THIS is the only file that changes
// when an export is renamed or moved (issue #1282, phase 7: the words moved into the word files); the inputs (fixtures/
// reportEnglishCases.js) and the expected words (fixtures/reportEnglishFrozen.json) never do.
import { buildReportPage } from '../../src/lib/reportLayout.js';
import {
  DRIFT_HINT, ESTIMATE_NOTE, FIGURE_TILES, changeText, chartModel, comparedWithText, contextChangedText, extremeRows, gapSummary, gapWords,
  insufficientText, notReadyWords, periodTitle, slotName, soFarText, spreadText, typicalText,
} from '../../src/lib/reportFormat.js';

export const api = {
  buildReportPage,
  tiles: () => FIGURE_TILES.map((s) => ({ key: s.key, label: s.label, unit: s.unit ?? null, change: s.change })),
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
  driftHint: () => DRIFT_HINT,
  estimateNote: () => ESTIMATE_NOTE,
  extremeRows,
};
