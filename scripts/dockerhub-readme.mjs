// The Docker Hub overview page IS the README, rewritten for Docker Hub. There was a second, hand-written file
// (docker-hub-overview.md); nothing published it, so the live page still said host networking was required and
// left --stop-timeout out of its docker run examples long after the README had changed.
//
//   node scripts/dockerhub-readme.mjs             print the page (to read it, or paste it in by hand)
//   node scripts/dockerhub-readme.mjs --publish   send it to Docker Hub (DOCKERHUB_USERNAME, DOCKERHUB_TOKEN)
//
// Docker Hub shows the page outside the repository and does not render HTML, so relative links become GitHub
// URLs and the screenshot tables become markdown tables. Any other HTML is an error, not something to publish.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const REPO = 'sauso/nightlight';
const GITHUB = `https://github.com/${REPO}`;
const FILES = `${GITHUB}/blob/main/`;
const RAW = `https://raw.githubusercontent.com/${REPO}/main/`;
const LIMIT = 25000; // Docker Hub refuses a longer full description

const cells = (table, re) => [...table.matchAll(re)].map((m) => m.slice(1));

function markdownTable(table) {
  const heads = cells(table, /<th[^>]*>([\s\S]*?)<\/th>/g).map(([text]) => text.trim());
  const images = cells(table, /<img src="([^"]+)" alt="([^"]*)"[^>]*>/g)
    .map(([src, alt]) => `![${alt}](${/^https?:/.test(src) ? src : RAW + src})`);
  if (!heads.length || heads.length !== images.length) {
    throw new Error('only a table of headings over one image each can be turned into markdown');
  }
  const row = (items) => `| ${items.join(' | ')} |`;
  return [row(heads), row(heads.map(() => ':---:')), row(images)].join('\n');
}

export function render(readme) {
  const page = readme
    .replace(/\r\n/g, '\n')
    .replace(/<table>[\s\S]*?<\/table>/g, markdownTable)
    .replace(/\]\(#([^)\s]+)\)/g, `](${GITHUB}#$1)`)
    .replace(/\]\((?!https?:|mailto:)([^)\s]+)\)/g, `](${FILES}$1)`);
  // Code is left out of the check: `<server-ip>` there is a placeholder, not HTML.
  const prose = page.replace(/```[\s\S]*?```|`[^`\n]*`/g, '');
  const html = prose.match(/<\/?[a-z][^>]*>/i);
  if (html) throw new Error(`Docker Hub does not render HTML: ${html[0]}`);
  if (page.length > LIMIT) throw new Error(`the page is ${page.length} characters; Docker Hub takes ${LIMIT}`);
  return page;
}

export async function publish(page, { username, password, fetchImpl = fetch }) {
  const send = async (url, options) => {
    const res = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(30000) });
    // The body of a failed login can repeat what was sent, so only the status is reported.
    if (!res.ok) throw new Error(`Docker Hub answered ${res.status} to ${options.method} ${url}`);
    return res.json();
  };
  const json = { 'Content-Type': 'application/json' };
  const { token } = await send('https://hub.docker.com/v2/users/login', {
    method: 'POST', headers: json, body: JSON.stringify({ username, password }),
  });
  await send(`https://hub.docker.com/v2/repositories/${REPO}/`, {
    method: 'PATCH', headers: { ...json, Authorization: `JWT ${token}` }, body: JSON.stringify({ full_description: page }),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const page = render(fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8'));
  if (process.argv.includes('--publish')) {
    const { DOCKERHUB_USERNAME: username, DOCKERHUB_TOKEN: password } = process.env;
    if (!username || !password) throw new Error('DOCKERHUB_USERNAME and DOCKERHUB_TOKEN must be set');
    await publish(page, { username, password });
    console.log(`Docker Hub overview updated (${page.length} characters).`);
  } else {
    process.stdout.write(page);
  }
}
