// The scanner behind the "no typed-in English" guard (issue #1282, translations phase 2h). It reads SOURCE text, not the
// running app, so it needs no render and sees every branch of every screen, including the ones no test opens.
//
// WHAT IT FINDS: a word a person would read or hear, typed straight into a screen instead of going through t():
//   - text between JSX tags                          <button>Save</button>
//   - a string child                                 {'Save'}, {busy ? 'Saving…' : 'Save'}, {`Saved ${n}`}
//   - a string in an attribute people read or hear   aria-label, title, placeholder, alt (and the aria-* naming ones)
// "Typed" includes both branches of a ternary and either side of `&&`/`||`/`??`, and the fixed pieces of a template.
//
// WHAT IT DOES NOT FIND, and cannot by reading syntax: English that is built in a plain .js helper and passed in as a
// variable (`label={describe(x)}`), text stored in a data array (`{ label: 'Save' }` rendered later), and `window.confirm()`
// text. Those are what the real-provider walk tests (test/i18n*.test.jsx) cover for the screens that have one; this guard is the
// cheap check that covers EVERY screen for the common mistake.
//
// Parsing, not a regex: a regex cannot tell JSX text from a string in code, and the two differ in what is a word.
import { parse } from '@babel/parser';

// The attributes a screen reader or a tooltip turns into words. `aria-label` and `title` are the common two; the others are the
// same idea (a description, a placeholder, a roledescription) and cost nothing to include. `what` is the one prop of our own
// that carries a typed noun ("this camera") into a shared load notice's sentence; no other component prop holds words (probed
// across src in phase 2h: label, text, heading, hint, description, message, caption, tooltip and the like are never a typed string).
export const WORD_ATTRIBUTES = new Set([
  'aria-label', 'aria-description', 'aria-roledescription', 'aria-placeholder', 'aria-valuetext',
  'title', 'placeholder', 'alt', 'what',
]);

// A string is "a word" when it holds at least one ASCII letter. Digits, punctuation, symbols (× · … →), and emoji are not
// words. A single letter counts: a stray "x" or "s" typed next to a number is exactly the kind of thing that breaks a plural.
const HAS_LETTER = /[A-Za-z]/;

// The strings an expression can produce by itself: a literal, either side of a conditional or logical expression, the fixed
// pieces of a template, and anything wrapped in parentheses or a TS-style cast. A call (`t('x')`), an identifier, and a member
// access produce no typed string, which is the point: they are where the words come from.
function typedStrings(node, out = []) {
  if (!node) return out;
  switch (node.type) {
    case 'StringLiteral':
      out.push(node.value);
      break;
    case 'TemplateLiteral':
      // Only the fixed pieces. `${t('x')}` is fine; the "Saved " around it is not (a sentence stitched from parts).
      for (const quasi of node.quasis) out.push(quasi.value.cooked ?? quasi.value.raw);
      break;
    case 'ConditionalExpression':
      typedStrings(node.consequent, out);
      typedStrings(node.alternate, out);
      break;
    case 'LogicalExpression':
      // `cond && 'text'`: the right side is what is shown. The left side of `||` / `??` can be a fallback string too.
      typedStrings(node.left, out);
      typedStrings(node.right, out);
      break;
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
      typedStrings(node.expression, out);
      break;
    default:
      break;
  }
  return out;
}

const clean = (text) => text.replace(/\s+/g, ' ').trim();

// scanJsx(name, text) -> [{ file, line, kind, text }]. `kind` is 'text', 'child' or the attribute name.
export function scanJsx(file, source) {
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'], errorRecovery: false });
  const found = [];
  const add = (node, kind, text) => {
    const shown = clean(text);
    if (shown && HAS_LETTER.test(shown)) found.push({ file, line: node.loc.start.line, kind, text: shown });
  };

  (function walk(node, parent) {
    if (!node || typeof node.type !== 'string') return;

    if (node.type === 'JSXText') {
      add(node, 'text', node.value);
    } else if (node.type === 'JSXExpressionContainer' && parent && (parent.type === 'JSXElement' || parent.type === 'JSXFragment')) {
      // A child expression: {'Save'}, {busy ? 'Saving…' : 'Save'}. An attribute's own container is handled below.
      for (const text of typedStrings(node.expression)) add(node, 'child', text);
    } else if (node.type === 'JSXAttribute' && node.name.type === 'JSXIdentifier' && WORD_ATTRIBUTES.has(node.name.name)) {
      const name = node.name.name;
      const value = node.value;
      if (value?.type === 'StringLiteral') add(value, name, value.value);
      else if (value?.type === 'JSXExpressionContainer') for (const text of typedStrings(value.expression)) add(value, name, text);
    } else if (node.type === 'JSXAttribute' && node.name.type === 'JSXNamespacedName') {
      // xlink:title and friends are not used here; walking on is enough.
    }

    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
      const child = node[key];
      if (Array.isArray(child)) child.forEach((item) => walk(item, node));
      else if (child && typeof child === 'object') walk(child, node);
    }
  })(ast.program, null);

  return found;
}
