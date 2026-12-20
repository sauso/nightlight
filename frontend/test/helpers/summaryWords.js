// Reading the night summary's words out of a word file, for the tests (translations phase 6, issue #1282).
//
// A language's summary sentences are `summary.*` keys whose values are LISTS of variants, or plural objects of lists (see
// lib/nightSummaryPhrases.js for the shape and why). Four test files need to walk them (the frozen English, the
// per-language shape guard, the voice guard, the guardrails over English), so the walk lives here once. The SHAPE table
// is the library's own: a key a word file has and the shape lacks is NOT listed (nightSummaryWords.test.jsx asserts there is
// none), and a key the shape has and the file lacks is listed with `raw: undefined`.
import { SHAPE, phraseKey } from '../../src/lib/nightSummaryPhrases.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Every (kind, key, group) the shape has, with the word-file key and what `messages` holds there.
export function shapeEntries(messages) {
  const out = [];
  for (const kind of ['headline', 'observation', 'blurb']) {
    for (const [key, entry] of Object.entries(SHAPE[kind])) {
      for (const group of entry.groups) {
        const textKey = phraseKey(kind, key, group);
        out.push({ kind, key, group, textKey, by: entry.by, raw: Object.hasOwn(messages, textKey) ? messages[textKey] : undefined });
      }
    }
  }
  return out;
}

// Every VARIANT of every entry the file has, flat: { kind, key, group, category, i, text, textKey }. `category` is the plural
// category for a plural group and null for a list.
export function flatVariants(messages) {
  const out = [];
  for (const e of shapeEntries(messages)) {
    if (e.raw === undefined) continue;
    const lists = Array.isArray(e.raw) ? [[null, e.raw]] : isObject(e.raw) ? Object.entries(e.raw) : [];
    for (const [category, list] of lists) {
      (Array.isArray(list) ? list : []).forEach((text, i) => out.push({ ...e, category, i, text }));
    }
  }
  return out;
}

// The English words in the OLD shape the frozen fixture was written in (headline: { key: [..] }, observation: { key: { by,
// groups: { zero, one, other, ... } } }, blurb: { name: [..] }): `none` is the old `zero`, and the `count` plural object's `one`
// and `other` are the old `one` and `other` groups. This adapter is the ONLY thing phase 6 changed in the frozen test.
export function englishInOldShape(english) {
  const words = { headline: {}, observation: {}, blurb: {} };
  for (const e of shapeEntries(english)) {
    if (e.kind === 'headline') words.headline[e.key] = e.raw;
    else if (e.kind === 'blurb') words.blurb[e.key] = e.raw;
    else {
      const slot = (words.observation[e.key] ??= { by: e.by ?? null, groups: {} });
      if (e.group === 'none') slot.groups.zero = e.raw;
      else if (e.group === 'count') Object.assign(slot.groups, e.raw);
      else slot.groups[e.group] = e.raw;
    }
  }
  return words;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The per-language SHAPE guard (nightSummaryWords.test.jsx). Returns the problems in one language's `summary.*` words as plain
// sentences ([] = fine), so the test can prove the guard fails on a fixture and passes on the real files.
//   - a `summary.*` key the shape does not have is a problem (a stray key);
//   - a partial language may leave out a WHOLE (kind, key) but never half of one (some groups present, some missing); a
//     `complete` language has every key;
//   - every list has 1 to 4 variants, each a non-empty string; a plural group is an object with every category the language's
//     own Intl.PluralRules has, each a list;
//   - each variant has every placeholder that ALL of English's variants of that group have, and none outside the union of
//     English's (so a translator cannot drop the minutes or invent a parameter). For a plural group the English reference is the
//     same category, or English's `other` for a category English lacks (French `many`).
const PLACEHOLDER = /\{(\w+)\}/g;
const holdersOf = (text) => new Set([...String(text).matchAll(PLACEHOLDER)].map((m) => m[1]));

function referenceSets(lists) {
  const sets = lists.map(holdersOf);
  const required = sets.length === 0 ? new Set() : new Set([...sets[0]].filter((n) => sets.every((s) => s.has(n))));
  const allowed = new Set(sets.flatMap((s) => [...s]));
  return { required, allowed };
}

export function summaryProblems(english, messages, { code, status }) {
  const problems = [];
  const entries = shapeEntries(messages);
  const known = new Set(entries.map((e) => e.textKey));
  for (const key of Object.keys(messages)) {
    if (key.startsWith('summary.') && !known.has(key)) problems.push(`${code}: "${key}" is not a summary key`);
  }
  const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories;

  const byEntry = new Map();
  for (const e of entries) {
    const id = `${e.kind}/${e.key}`;
    byEntry.set(id, [...(byEntry.get(id) ?? []), e]);
  }
  for (const [id, groups] of byEntry) {
    const present = groups.filter((g) => g.raw !== undefined);
    if (present.length === 0) {
      if (status === 'complete') problems.push(`${code}: "${id}" is missing (the language is "complete")`);
      continue;
    }
    for (const g of groups) if (g.raw === undefined) problems.push(`${code}: "${g.textKey}" is missing, but its sibling groups are not (a key is all or nothing)`);
  }

  for (const e of entries) {
    if (e.raw === undefined) continue;
    const reference = english[e.textKey];
    const isPluralGroup = isObject(reference); // English's own shape decides: a plural object of lists
    const where = `${code}: "${e.textKey}"`;
    const checkList = (list, ref, label) => {
      if (!Array.isArray(list)) { problems.push(`${label} must be a list of variants`); return; }
      if (list.length < 1 || list.length > 4) problems.push(`${label} has ${list.length} variants (1 to 4 are allowed)`);
      const { required, allowed } = referenceSets(Array.isArray(ref) ? ref : []);
      list.forEach((text, i) => {
        if (typeof text !== 'string' || text === '') { problems.push(`${label}[${i}] is not a non-empty string`); return; }
        const got = holdersOf(text);
        for (const name of required) if (!got.has(name)) problems.push(`${label}[${i}] lost {${name}}`);
        for (const name of got) if (!allowed.has(name)) problems.push(`${label}[${i}] has {${name}}, which English does not`);
      });
    };
    if (isPluralGroup) {
      if (!isObject(e.raw)) { problems.push(`${where} must have plural forms`); continue; }
      for (const cat of categories) if (!Object.hasOwn(e.raw, cat)) problems.push(`${where} has no "${cat}" form`);
      for (const [cat, list] of Object.entries(e.raw)) {
        const ref = Array.isArray(reference[cat]) ? reference[cat] : reference.other;
        checkList(list, ref, `${code}: "${e.textKey}.${cat}"`);
      }
    } else {
      checkList(e.raw, reference, where);
    }
  }
  return problems;
}
