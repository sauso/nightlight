// The Docker Hub page is generated from README.md (scripts/dockerhub-readme.mjs). Run against the REAL README,
// so an edit there that Docker Hub cannot show fails here and not at a release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { render, publish } from '../../scripts/dockerhub-readme.mjs';

const readme = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8');

test('every link in the page works away from the repository', () => {
  const page = render(readme);
  const targets = [...page.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
  assert.ok(targets.length > 20);
  for (const target of targets) {
    assert.match(target, /^https:\/\//, target);
    const file = target.match(/^https:\/\/(?:github\.com\/sauso\/nightlight\/blob|raw\.githubusercontent\.com\/sauso\/nightlight)\/main\/([^#]+)/);
    if (file) assert.ok(fs.existsSync(new URL(`../../${file[1]}`, import.meta.url)), `no such file: ${file[1]}`);
  }
});

test('the screenshot tables arrive as markdown, with every image', () => {
  const page = render(readme);
  assert.equal(page.includes('<table'), false);
  assert.equal(
    [...page.matchAll(/!\[[^\]]*\]\(https:\/\/raw\.githubusercontent\.com\//g)].length,
    [...readme.matchAll(/<img /g)].length,
  );
});

test('HTML Docker Hub cannot show, and an over-long page, are refused', () => {
  assert.throws(() => render('<details>more</details>'), /does not render HTML/);
  assert.throws(() => render('<table><tr><th>A</th></tr></table>'), /only a table/);
  assert.throws(() => render('x'.repeat(25001)), /Docker Hub takes/);
  assert.equal(render('open `http://<server-ip>:4000`'), 'open `http://<server-ip>:4000`');
});

test('publishing signs in, then replaces the overview; a refusal is an error', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push([options.method, url, options.headers.Authorization, JSON.parse(options.body)]);
    return { ok: true, status: 200, json: async () => ({ token: 't1' }) };
  };
  await publish('PAGE', { username: 'u', password: 'p', fetchImpl });
  assert.deepEqual(calls, [
    ['POST', 'https://hub.docker.com/v2/users/login', undefined, { username: 'u', password: 'p' }],
    ['PATCH', 'https://hub.docker.com/v2/repositories/sauso/nightlight/', 'JWT t1', { full_description: 'PAGE' }],
  ]);
  await assert.rejects(
    publish('PAGE', { username: 'u', password: 'p', fetchImpl: async () => ({ ok: false, status: 403 }) }),
    /answered 403/,
  );
});
