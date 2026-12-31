// #555 bullets 1 and 2: a child's colour and birthday, and the type of an avatar photo, are validated.
//
// Before: `POST /api/children` with `color: 'red;background:url(//evil/x)'` returned 201 and stored it, as did any
// string for birthday; a photo only had to start with `data:image/`, which includes image/svg+xml.
// The router and database are real. Each refusal also asserts NOTHING was written, because a 400 that still
// stored the row would look right from the response alone.
//
// What is pinned as UNCHANGED: an omitted or null colour, and a blank birthday, still mean default / keep / clear (an EMPTY
// colour now means "no colour", see the tests below), a value equal to
// the stored one is accepted (the edit form re-sends the whole record), and the colours the app's own palette
// sends and the date <input type="date"> sends pass.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, makeChild, signToken, mountRouter, call,
} from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { default: childrenRouter } = await import('../src/routes/children.js');

let server;
let token;
const KID = 'kid-validate';
const post = (body) => call(`${server.url}/api/children`, { method: 'POST', token, body });
const put = (body) => call(`${server.url}/api/children/${KID}`, { method: 'PUT', token, body });
const row = () => db.prepare('SELECT * FROM children WHERE id = ?').get(KID);
const count = () => db.prepare('SELECT COUNT(*) AS c FROM children').get().c;

before(async () => {
  server = await mountRouter('/api/children', childrenRouter);
  const admin = makeUser(db, { id: 'u-v', username: 'admin', role: 'admin' });
  token = signToken({ sub: admin.id, role: 'admin', sid: makeSession(db, admin.id) });
});
after(async () => {
  await server.close();
  cleanupTempDataDirs();
});
beforeEach(() => {
  db.prepare('DELETE FROM children').run();
  makeChild(db, { id: KID, name: 'Original' });
  db.prepare('UPDATE children SET color = ?, birthday = ? WHERE id = ?').run('#7FBFA3', '2023-04-01', KID);
});

const BAD_COLORS = ['red;background:url(//evil/x)', 'red', '#fff', '#12345', '#1234567', '#GGGGGG', ' #112233', '#112233 ', 12, {}, ['#112233'], true];
// The last two (post-merge review of PR #702, mutant CH11): JavaScript's expanded-year dates. Both survive the Date
// round trip (toISOString().slice(0, 10) gives them back unchanged), so only the YYYY-MM-DD shape check refuses
// them; without these entries that check could be deleted and every case here still passed.
const BAD_BIRTHDAYS = ['yesterday', '2023-4-1', '2023-02-31', '2023-13-01', '2023-00-10', '20230401', '2023-04-01T00:00:00Z', 5, {}, ['2023-04-01'], true, '+010000-01', '-000001-01'];

describe('colour', () => {
  for (const bad of BAD_COLORS) {
    test(`POST with colour ${JSON.stringify(bad)} is a 400 and nothing is created`, async () => {
      const res = await post({ name: 'New', color: bad });
      assert.equal(res.status, 400);
      assert.match(res.body.error, /Colour must be a hex colour/);
      assert.equal(count(), 1);
    });
    test(`PUT with colour ${JSON.stringify(bad)} is a 400 and the stored colour stays`, async () => {
      const res = await put({ name: 'Renamed', color: bad });
      assert.equal(res.status, 400);
      assert.equal(row().color, '#7FBFA3');
      assert.equal(row().name, 'Original', 'a refused request must write nothing, the name included');
    });
  }

  test('the palette colours and the default are accepted, upper or lower case', async () => {
    for (const c of ['#f4c56a', '#7FBFA3', '#8A9FE0', '#E0A5C9', '#E0B27F', '#7c83db']) {
      assert.equal((await put({ color: c })).status, 200, c);
      assert.equal(row().color, c);
    }
    const created = await post({ name: 'New', color: '#ABCDEF' });
    assert.equal(created.status, 201);
    assert.equal(created.body.color, '#ABCDEF');
  });

  test('an omitted or null colour keeps the default on POST and the stored value on PUT, as before', async () => {
    const created = await post({ name: 'New' });
    assert.equal(created.status, 201);
    assert.equal(created.body.color, '#F5D9A8');
    const createdNull = await post({ name: 'New null', color: null });
    assert.equal(createdNull.status, 201);
    assert.equal(createdNull.body.color, '#F5D9A8');
    for (const unsent of [null, undefined]) {
      assert.equal((await put({ name: 'Original', color: unsent })).status, 200);
      assert.equal(row().color, '#7FBFA3');
    }
    // A partial PUT that never mentions the colour (the photo-only save) must not touch it either.
    assert.equal((await put({ name: 'Original' })).status, 200);
    assert.equal(row().color, '#7FBFA3');
  });

  // The colour is optional (owner, 2026-11-15): '' is "no colour", stored as '' (no migration: the column is NOT NULL and '' satisfies it).
  // Before this, a POST of '' stored the gold default and a PUT of '' silently kept the old colour, so a child could never have none.
  test('POST with an empty colour creates a child with no colour, and GET returns it', async () => {
    const created = await post({ name: 'No colour' });
    const none = await post({ name: 'Plain', color: '' });
    assert.equal(none.status, 201);
    assert.equal(none.body.color, '');
    assert.equal(db.prepare('SELECT color FROM children WHERE id = ?').get(none.body.id).color, '');
    assert.equal(created.body.color, '#F5D9A8', 'a sibling created without a colour still gets the default');
    const list = await call(`${server.url}/api/children`, { token });
    assert.equal(list.body.find((c) => c.id === none.body.id).color, '', 'the list returns the empty colour as it is stored');
  });

  test('PUT with an empty colour clears it, a later hex sets it again, and re-sending the cleared value is fine', async () => {
    assert.equal((await put({ color: '' })).status, 200);
    assert.equal(row().color, '');
    assert.equal((await put({ name: 'Renamed', color: '' })).status, 200, 'the edit form re-sends the stored empty colour');
    assert.equal(row().color, '');
    assert.equal((await put({ name: 'Renamed' })).status, 200);
    assert.equal(row().color, '', 'a PUT that does not mention the colour leaves a cleared colour cleared');
    assert.equal((await put({ color: '#8A9FE0' })).status, 200);
    assert.equal(row().color, '#8A9FE0');
  });

  test('a refused colour does not change a cleared colour either', async () => {
    assert.equal((await put({ color: '' })).status, 200);
    for (const bad of ['red', '#abc']) {
      assert.equal((await put({ color: bad })).status, 400);
      assert.equal(row().color, '');
    }
  });

  test('an old client that sends the stored hex back unchanged still passes', async () => {
    assert.equal((await put({ name: 'Original', color: '#7FBFA3' })).status, 200);
    assert.equal(row().color, '#7FBFA3');
  });

  test('a colour stored before this check is accepted when re-sent unchanged, refused when changed to another bad one', async () => {
    db.prepare('UPDATE children SET color = ? WHERE id = ?').run('legacy-not-hex', KID);
    assert.equal((await put({ name: 'Renamed', color: 'legacy-not-hex' })).status, 200);
    assert.equal(row().name, 'Renamed');
    assert.equal((await put({ color: 'another-bad' })).status, 400);
  });
});

describe('birthday', () => {
  for (const bad of BAD_BIRTHDAYS) {
    test(`POST with birthday ${JSON.stringify(bad)} is a 400 and nothing is created`, async () => {
      const res = await post({ name: 'New', birthday: bad });
      assert.equal(res.status, 400);
      assert.match(res.body.error, /Birthday must be a date/);
      assert.equal(count(), 1);
    });
    test(`PUT with birthday ${JSON.stringify(bad)} is a 400 and the stored birthday stays`, async () => {
      const res = await put({ name: 'Renamed', birthday: bad });
      assert.equal(res.status, 400);
      assert.equal(row().birthday, '2023-04-01');
      assert.equal(row().name, 'Original');
    });
  }

  test('real dates are accepted, including a leap day and a future date; blank clears, omitted keeps', async () => {
    for (const d of ['2024-02-29', '2023-04-01', '2999-12-31']) {
      assert.equal((await put({ birthday: d })).status, 200, d);
      assert.equal(row().birthday, d);
    }
    assert.equal((await put({ birthday: '' })).status, 200);
    assert.equal(row().birthday, '', 'an explicit blank still clears (children-route.test.js)');
    assert.equal((await post({ name: 'New', birthday: '2024-02-29' })).status, 201);
    // 2023-02-29 does not exist (2023 is not a leap year); 2024-02-29 does.
    assert.equal((await put({ birthday: '2023-02-29' })).status, 400);
  });

  // The birthday twin of the colour test above (PR #702 review: dropping `|| birthday === existing` from
  // badBirthday survived, because only the colour had a "stored before this check" case).
  test('a birthday stored before this check is accepted when re-sent unchanged, refused when changed to another bad one', async () => {
    db.prepare('UPDATE children SET birthday = ? WHERE id = ?').run('legacy-not-a-date', KID);
    assert.equal((await put({ name: 'Renamed', birthday: 'legacy-not-a-date' })).status, 200);
    assert.equal(row().name, 'Renamed');
    assert.equal(row().birthday, 'legacy-not-a-date');
    assert.equal((await put({ name: 'Again', birthday: 'another-bad' })).status, 400);
    assert.equal(row().name, 'Renamed', 'a refused request must write nothing');
  });
});

describe('photo type', () => {
  const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';
  test('jpeg, png and webp are accepted on POST and PUT', async () => {
    for (const p of [JPEG, 'data:image/png;base64,iVBORw0K', 'data:image/webp;base64,UklGRg==']) {
      assert.equal((await put({ photo: p })).status, 200, p);
      assert.equal(row().photo, p);
    }
    assert.equal((await post({ name: 'New', photo: JPEG })).status, 201);
  });

  test('svg, gif, a non-base64 image URL and an upper-case MIME type are refused and nothing is stored', async () => {
    for (const p of [
      'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+', 'data:image/gif;base64,R0lGODlh',
      'data:image/png,rawbytes', 'data:IMAGE/PNG;base64,AAAA', 'data:image/jpeg;charset=utf-8;base64,AAAA',
    ]) {
      const res = await put({ photo: p });
      assert.equal(res.status, 400, p);
      assert.match(res.body.error, /Photo must be/);
      assert.equal(res.body.code, p.startsWith('data:image/') ? 'photo.bad_type' : 'photo.not_data_url', p);
      assert.equal(row().photo, null);
      assert.equal((await post({ name: 'New', photo: p })).status, 400, p);
    }
    assert.equal(count(), 1);
  });

  test('a photo stored before the allowlist (a gif) does not block saving the child, when re-sent unchanged', async () => {
    const gif = 'data:image/gif;base64,R0lGODlh';
    db.prepare('UPDATE children SET photo = ? WHERE id = ?').run(gif, KID);
    assert.equal((await put({ name: 'Renamed', photo: gif })).status, 200);
    assert.equal(row().name, 'Renamed');
    assert.equal(row().photo, gif);
    assert.equal((await put({ photo: 'data:image/svg+xml;base64,AA==' })).status, 400);
  });

  // INTENDED (see the comment on normalizePhoto in lib/photo.js): a value equal to the stored one is accepted
  // UNCHECKED, size included. The cap used to be 700 KB, and a photo stored under it (up to the ~99 KB the
  // 100 KB body limit let through) can sit above today's 90 KB cap; refusing it on a re-send would block every
  // later save of that child, a rename included. Only a CHANGED photo is held to the cap. 95 KB keeps the whole
  // PUT body under the 100 KB express.json limit, so this is a request the real app can make.
  test('a photo above the cap that was stored earlier is accepted when re-sent unchanged; a new one above the cap is refused', async () => {
    const big = `data:image/jpeg;base64,${'A'.repeat(95 * 1024)}`;
    db.prepare('UPDATE children SET photo = ? WHERE id = ?').run(big, KID);
    assert.equal((await put({ name: 'Renamed', photo: big })).status, 200);
    assert.equal(row().name, 'Renamed');
    assert.equal(row().photo, big);
    const other = `data:image/jpeg;base64,${'B'.repeat(95 * 1024)}`;
    const res = await put({ name: 'Again', photo: other });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /too large/);
    assert.equal(res.body.code, 'photo.too_large', 'the route answers with the code the library threw');
    assert.equal(row().photo, big, 'a refused photo must not replace the stored one');
    assert.equal(row().name, 'Renamed');
  });
});
