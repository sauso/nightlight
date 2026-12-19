// The "no typed-in English" guard (issue #1282, translations phase 2h). Phases 2a to 2g moved every screen's words into
// locales/en.json. This test is what keeps it that way: a word typed straight into a screen (JSX text, a string child, or
// aria-label / title / placeholder / alt) fails CI with the file and line, instead of reaching a person who reads another
// language as one stray English button. The key guard (i18nKeys.test.js) cannot see this: it only checks keys that ARE used.
//
// THE CLAIMS, each with the test below that fails without it:
//   - no screen under src types a word the person reads                                "no screen types a word"
//   - the scanner sees each shape it claims (JSX text, string child, either branch of a
//     ternary or `&&`, the fixed pieces of a template, every word attribute)            "the scanner finds every shape"
//   - it does NOT flag the code that is how words arrive (t(), a variable, a className,
//     a symbol, a comment)                                                              "the scanner leaves alone what is not a typed word"
//   - every allowlist entry says why, and matches something: an entry for text that was
//     later translated or deleted fails, so the list cannot rot into a blanket pass     "the allowlist is exact and carries its reasons"
//
// WHAT IT CANNOT SEE (it reads syntax): English built in a plain .js helper and passed in as a variable, text kept in a data
// array and drawn later, and a native window.confirm(). The real-provider walk tests (test/i18n*.test.jsx) cover those per
// screen. See helpers/englishScan.js for the exact shapes.
//
// THE ALLOWLIST is what is English ON PURPOSE. Each entry names the file, the kind (`text`, `child`, or the attribute), the
// exact text and WHY. Matching is by file + kind + text, not line number, so editing a screen does not break an entry. A NEW
// typed word is never allowed by adding it here to get past CI: translate it (docs/translating.md). The legitimate reasons
// are the ones below: a product or protocol name, a unit symbol that phase 3 turns into a formatted unit, an example value in
// a placeholder (a URL, a token shape, a sample code), and the caller-supplied noun of a shared load notice (documented seam).
import { describe, test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanJsx, WORD_ATTRIBUTES } from './helpers/englishScan.js';

// Relative to the frontend folder, where the tests run (the same reason i18nKeys.test.js gives).
const SRC = 'src';

const BRAND = 'a product name, not a word to translate';
const UNIT = 'a unit symbol; formatting units (and the spacing and order around them) is phase 3 of #1282';
const EXAMPLE = 'an example value shown in an empty field, not a sentence; it is the same in every language';
const NOUN = 'the caller-supplied noun of a shared load notice; documented in docs/translating.md as a seam. LoadFailed also takes a `whatKey` for a translated noun; moving these over is a later cleanup, not part of the guard';

export const ALLOWED = [
  // product and protocol names
  { file: 'components/SetupStepShell.jsx', kind: 'text', text: 'Nightlight', why: 'the wordmark: the app\'s own name' },
  { file: 'pages/DetectionSettings.jsx', kind: 'text', text: 'Nightlight', why: 'the name of the first detection source, a button labelled with the app\'s own name' },
  { file: 'pages/TvMonitor.jsx', kind: 'child', text: 'Nightlight', why: 'the wordmark on the TV: the app\'s own name' },
  { file: 'pages/Cameras.jsx', kind: 'text', text: 'ONVIF', why: 'a protocol name shown as a badge' },
  { file: 'pages/Cameras.jsx', kind: 'text', text: 'PTZ', why: 'a camera capability badge (pan, tilt, zoom), an industry acronym' },
  { file: 'pages/SettingsRemoteAccess.jsx', kind: 'child', text: 'Tailscale', why: BRAND },
  { file: 'pages/SettingsRemoteAccess.jsx', kind: 'child', text: 'VPN', why: 'a networking acronym' },
  { file: 'pages/SettingsEsphome.jsx', kind: 'title', text: 'ESPHome', why: BRAND },
  { file: 'pages/SettingsMqtt.jsx', kind: 'title', text: 'MQTT', why: 'a protocol name' },
  { file: 'pages/SettingsPushFirebase.jsx', kind: 'title', text: 'Firebase', why: BRAND },
  { file: 'pages/SettingsPushGotify.jsx', kind: 'title', text: 'Gotify', why: BRAND },
  { file: 'pages/SettingsPushNtfy.jsx', kind: 'title', text: 'ntfy', why: BRAND },
  { file: 'pages/SettingsPushPushover.jsx', kind: 'title', text: 'Pushover', why: BRAND },
  // unit symbols (phase 3 formats them)
  { file: 'components/ClipPlayerModal.jsx', kind: 'child', text: 's', why: UNIT },
  { file: 'pages/ClipManagement.jsx', kind: 'child', text: 's', why: UNIT },
  { file: 'pages/NightReview.jsx', kind: 'text', text: 'm', why: UNIT },
  { file: 'pages/SettingsGeneral.jsx', kind: 'text', text: '°C', why: UNIT },
  { file: 'pages/SettingsGeneral.jsx', kind: 'text', text: '°F', why: UNIT },
  { file: 'pages/SleepDetail.jsx', kind: 'text', text: 'bpm', why: UNIT },
  { file: 'pages/SleepDetail.jsx', kind: 'text', text: '/min', why: UNIT },
  // example values in placeholders
  { file: 'components/CameraForm.jsx', kind: 'placeholder', text: '/Streaming/Channels/101', why: EXAMPLE },
  { file: 'components/CameraForm.jsx', kind: 'placeholder', text: '/Streaming/Channels/102', why: EXAMPLE },
  { file: 'components/CribZonePicker.jsx', kind: 'placeholder', text: '[{"x":0.2,"y":0.3,"w":0.4,"h":0.5}]', why: EXAMPLE },
  { file: 'pages/DetectionSettings.jsx', kind: 'placeholder', text: 'http://camera/snapshot.jpg', why: EXAMPLE },
  { file: 'pages/PairTv.jsx', kind: 'placeholder', text: 'BCDF-GHJK', why: EXAMPLE },
  { file: 'pages/SettingsMqtt.jsx', kind: 'placeholder', text: '-----BEGIN CERTIFICATE----- … -----END CERTIFICATE-----', why: EXAMPLE },
  { file: 'pages/SettingsPushGotify.jsx', kind: 'placeholder', text: 'https://gotify.example.com', why: EXAMPLE },
  { file: 'pages/SettingsPushGotify.jsx', kind: 'placeholder', text: 'A…', why: EXAMPLE },
  { file: 'pages/SettingsPushNtfy.jsx', kind: 'placeholder', text: 'https://ntfy.sh', why: EXAMPLE },
  { file: 'pages/SettingsPushNtfy.jsx', kind: 'placeholder', text: 'nightlight-alerts-x8k2', why: EXAMPLE },
  { file: 'pages/SettingsPushNtfy.jsx', kind: 'placeholder', text: 'tk_…', why: EXAMPLE },
  { file: 'pages/SettingsPushPushover.jsx', kind: 'placeholder', text: 'a1b2c3…', why: EXAMPLE },
  { file: 'pages/SettingsPushPushover.jsx', kind: 'placeholder', text: 'u1v2w3…', why: EXAMPLE },
  // the noun a shared load notice is handed (`what="this camera"`), one entry per use so a new one is a decision
  { file: 'components/CameraForm.jsx', kind: 'what', text: 'this camera', why: NOUN },
  { file: 'components/LiveMonitor.jsx', kind: 'what', text: 'cameras', why: NOUN },
  { file: 'components/TailscaleCard.jsx', kind: 'what', text: 'Tailscale details', why: NOUN },
  { file: 'pages/Cameras.jsx', kind: 'what', text: 'cameras', why: NOUN },
  { file: 'pages/ChildDetail.jsx', kind: 'what', text: 'alerts', why: NOUN },
  { file: 'pages/ChildDetail.jsx', kind: 'what', text: 'this child', why: NOUN },
  { file: 'pages/Children.jsx', kind: 'what', text: 'children', why: NOUN },
  { file: 'pages/ClipManagement.jsx', kind: 'what', text: 'clips', why: NOUN },
  { file: 'pages/DetectionSettings.jsx', kind: 'what', text: 'this camera', why: NOUN },
  { file: 'pages/NightlightCameraSettings.jsx', kind: 'what', text: 'this camera', why: NOUN },
  { file: 'pages/NightlightCameraSettings.jsx', kind: 'what', text: "this camera's sensors", why: NOUN },
  { file: 'pages/RoomClimateSettings.jsx', kind: 'what', text: 'this camera', why: NOUN },
  { file: 'pages/RoomClimateSettings.jsx', kind: 'what', text: "this camera's room climate", why: NOUN },
  { file: 'pages/SleepDetail.jsx', kind: 'what', text: 'this night', why: NOUN },
  { file: 'pages/SleepReport.jsx', kind: 'what', text: 'this report', why: NOUN },
];

function sourceFiles(dir = SRC) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(jsx|js)$/.test(entry.name)) files.push(path);
  }
  return files;
}

// Everything the scanner finds under src, with `file` relative to src and forward slashes (so an entry reads the same on every OS).
export function scanTree() {
  const hits = [];
  for (const path of sourceFiles()) {
    const file = path.slice(SRC.length + 1).replace(/\\/g, '/');
    hits.push(...scanJsx(file, readFileSync(path, 'utf8')));
  }
  return hits;
}

const sameEntry = (entry, hit) => entry.file === hit.file && entry.kind === hit.kind && entry.text === hit.text;

// Splits hits into the ones nothing allows, and reports allowlist entries that matched nothing.
export function applyAllowlist(hits, allowed) {
  const used = new Set();
  const rejected = hits.filter((hit) => {
    const index = allowed.findIndex((entry) => sameEntry(entry, hit));
    if (index < 0) return true;
    used.add(index);
    return false;
  });
  const stale = allowed.filter((_, index) => !used.has(index));
  return { rejected, stale };
}

const describeHit = (hit) => `${hit.file}:${hit.line} [${hit.kind}] ${JSON.stringify(hit.text)}`;

describe('no typed-in English under src', () => {
  test('no screen types a word', () => {
    const hits = scanTree();
    const { rejected } = applyAllowlist(hits, ALLOWED);
    // The message is the instruction: it names each place and what to do, so a contributor does not have to open this file.
    expect(rejected.map(describeHit), 'Typed-in English found. Move each phrase to src/locales/en.json and read it with t() (docs/translating.md). If it is a product name, a unit or an example value, add an entry to ALLOWED in test/noTypedEnglish.test.js with the reason.').toEqual([]);
  });

  test('the allowlist is exact and carries its reasons', () => {
    for (const entry of ALLOWED) {
      expect(entry.why, `${entry.file} ${entry.text}`).toMatch(/\S{3,}/);
      expect(['text', 'child', ...WORD_ATTRIBUTES]).toContain(entry.kind);
    }
    const { stale } = applyAllowlist(scanTree(), ALLOWED);
    expect(stale.map((entry) => `${entry.file} [${entry.kind}] ${JSON.stringify(entry.text)}`)).toEqual([]);
    // No entry twice: two lines for one phrase hide which one is stale.
    const keys = ALLOWED.map((entry) => `${entry.file}|${entry.kind}|${entry.text}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('the scanner', () => {
  const scan = (source) => scanJsx('fixture.jsx', source).map((hit) => `${hit.kind}:${hit.text}`);

  test('the scanner finds every shape', () => {
    expect(scan('const A = () => <button>Save changes</button>;')).toEqual(['text:Save changes']);
    expect(scan('const A = () => <p>{"Saved"}</p>;')).toEqual(['child:Saved']);
    expect(scan('const A = ({ b }) => <p>{b ? "Saving…" : "Save"}</p>;')).toEqual(['child:Saving…', 'child:Save']);
    expect(scan('const A = ({ b }) => <p>{b && "Only when set"}</p>;')).toEqual(['child:Only when set']);
    // The common fallback shape (a typed string on the right of ||) and the rarer one (on the left).
    expect(scan('const A = ({ name }) => <p>{name || "Unknown"}</p>;')).toEqual(['child:Unknown']);
    expect(scan('const A = ({ name }) => <p>{"Typed first" || name}</p>;')).toEqual(['child:Typed first']);
    expect(scan('const A = ({ n }) => <p>{`Saved ${n} times`}</p>;')).toEqual(['child:Saved', 'child:times']);
    expect(scan('const A = () => <img alt="A sleeping child" />;')).toEqual(['alt:A sleeping child']);
    expect(scan('const A = () => <input placeholder="Search" title="Find" aria-label="Find it" />;'))
      .toEqual(['placeholder:Search', 'title:Find', 'aria-label:Find it']);
    expect(scan('const A = ({ x }) => <b aria-label={x ? "Open" : "Close"} />;')).toEqual(['aria-label:Open', 'aria-label:Close']);
    expect(scan('const A = () => <Notice what="this camera" />;')).toEqual(['what:this camera']);
    // A word split across lines and entities is still one phrase, trimmed.
    expect(scan('const A = () => <p>\n  Hello\n  there\n</p>;')).toEqual(['text:Hello there']);
    // Words INSIDE a template's ${}, and a sentence stitched with +.
    expect(scan('const A = ({ b }) => <p>{`${b ? "Saving" : "Save"}`}</p>;')).toEqual(['child:Saving', 'child:Save']);
    expect(scan('const A = ({ n }) => <p title={"Saved " + n} />;')).toEqual(['title:Saved']);
    // A fragment's children, and our own components' word props.
    expect(scan('const A = () => <>Hello</>;')).toEqual(['text:Hello']);
    expect(scan('const A = () => <SwitchRow label="Enable alerts" sub="Tell me" />;')).toEqual(['label:Enable alerts', 'sub:Tell me']);
    // Every attribute in the list is read, not just the common ones.
    for (const name of WORD_ATTRIBUTES) expect(scan(`const A = () => <X ${name}="Words here" />;`), name).toEqual([`${name}:Words here`]);
    // A word in another script or with an accent is still a word.
    expect(scan('const A = () => <p>Sauvegardé</p>;')).toEqual(['text:Sauvegardé']);
    expect(scan('const A = () => <p>Сохранить</p>;')).toEqual(['text:Сохранить']);
    // The line is reported (the message a contributor reads names it).
    expect(scanJsx('f.jsx', 'const A = () => (\n  <p>\n    Hi\n  </p>\n);')[0].line).toBe(3);
    // A file that does not parse is named, not a bare syntax error.
    expect(() => scanJsx('broken/File.jsx', 'const A = <p>')).toThrow(/broken\/File\.jsx/);
    // A single stray letter is a word: it is how a hand-made plural ("{n} min{n === 1 ? \'\' : \'s\'}") shows up.
    expect(scan('const A = ({ n }) => <p>{n}{n === 1 ? "" : "s"}</p>;')).toEqual(['child:s']);
  });

  test('the scanner leaves alone what is not a typed word', () => {
    const quiet = [
      'const A = ({ t }) => <button>{t("save")}</button>;',
      'const A = ({ label }) => <button>{label}</button>;',
      'const A = () => <div className="card big" id="x" data-testid="the card" role="button" />;',
      'const A = () => <p>{" "}×{" "}·{" "}…{" "}→ 12</p>;',
      'const A = ({ t, n }) => <p aria-label={t("x", { n })}>{n}</p>;',
      'const A = () => <p>{/* Save the world */}</p>;',
      '// <p>Save</p>\nconst A = () => <p />;',
      'const A = ({ t }) => <p>{`${t("a")}`}</p>;',
      'const A = () => <p>{12}%</p>;',
    ];
    for (const source of quiet) expect(scan(source), source).toEqual([]);
  });

  test('the allowlist is exact and carries its reasons, proven on fixtures', () => {
    const hits = [
      { file: 'a.jsx', line: 1, kind: 'text', text: 'ONVIF' },
      { file: 'a.jsx', line: 9, kind: 'text', text: 'Save' },
    ];
    const entry = { file: 'a.jsx', kind: 'text', text: 'ONVIF', why: 'a protocol name' };
    // An allowed phrase passes; a different phrase in the same file still fails.
    expect(applyAllowlist(hits, [entry]).rejected.map((hit) => hit.text)).toEqual(['Save']);
    // The same text in another file, or as another kind, is not allowed.
    expect(applyAllowlist(hits, [{ ...entry, file: 'b.jsx' }]).rejected).toHaveLength(2);
    expect(applyAllowlist(hits, [{ ...entry, kind: 'title' }]).rejected).toHaveLength(2);
    // Matching ignores the line number, so editing a screen does not break an entry.
    expect(applyAllowlist([{ ...hits[0], line: 400 }], [entry]).rejected).toEqual([]);
    // An entry that matches nothing is reported as stale.
    expect(applyAllowlist([hits[1]], [entry]).stale).toEqual([entry]);
  });
});
