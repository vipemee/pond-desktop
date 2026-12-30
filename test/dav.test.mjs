import assert from 'node:assert/strict';
import test from 'node:test';
import { Dav, cleanTag, findAccount, parseEntries, serverUrl } from 'pond-desktop/dav';
import { fakeCloud } from 'pond-desktop/testing';

const userAgent = 'test';

async function setup(t, { policy = () => true, ...more } = {}) {
  const cloud = await fakeCloud(more.cloud);
  t.after(() => cloud.close());
  const found = await findAccount({ server: cloud.url, ...cloud.account, userAgent });
  return { cloud, found, dav: new Dav({ ...found, policy, userAgent, timeoutMs: 500, maxBytes: 10_000, ...more.dav }) };
}

test('the account is found by its id, by the older address, and a wrong password is told', async (t) => {
  const { cloud, found } = await setup(t);
  assert.equal(found.userId, 'alice');
  assert.equal(found.base, `${cloud.url}/remote.php/dav/files/alice`);
  await assert.rejects(findAccount({ server: cloud.url, login: 'alice', password: 'no', userAgent }), { code: 'denied' });
  await assert.rejects(findAccount({ server: 'http://127.0.0.1:1', login: 'a', password: 'b', userAgent }), { code: 'offline' });
});

test('files are written, read, listed, moved and deleted', async (t) => {
  const { cloud, dav } = await setup(t);
  await assert.rejects(dav.put('Notes/a.md', 'x', { replaces: null }), { code: 'noParent' });
  assert.equal(await dav.mkdir('Notes'), true);
  assert.equal(await dav.mkdir('Notes'), false);
  await dav.mkdirs('Notes/é & <b>/100 %?#');
  const name = 'Notes/é & <b>/100 %?#/a+b "c" \'d\'.md';
  const tag = await dav.put(name, 'one', { replaces: null });
  assert.equal(tag, cloud.tag(name));
  const [entry] = await dav.list('Notes/é & <b>/100 %?#');
  assert.deepEqual([entry.path, entry.tag, entry.size, entry.folder], [name, tag, 3, false]);
  assert.ok(Math.abs(entry.modified - Date.now()) < 60_000);
  assert.equal((await dav.stat('Notes')).folder, true);
  assert.equal(await dav.stat('Notes/none'), null);
  await assert.rejects(dav.list('Notes/none'), { code: 'notFound' });
  await assert.rejects(dav.list(name), { code: 'badAnswer' }, 'a file is no folder');

  const got = await dav.get(name);
  assert.deepEqual([got.status, got.data.toString(), got.tag], [200, 'one', tag]);
  assert.ok(Date.parse(got.date));
  assert.deepEqual(await dav.get(name, { tag }).then((r) => [r.status, r.data]), [304, null]);

  await assert.rejects(dav.put(name, 'two', { replaces: null }), { code: 'changed' });
  await assert.rejects(dav.put(name, 'two', { replaces: 'old' }), { code: 'changed' });
  const next = await dav.put(name, 'two', { replaces: tag });
  await dav.put('Notes/b.md', 'b', { replaces: null });
  await assert.rejects(dav.move(name, 'Notes/b.md'), { code: 'changed' }, 'never over something');
  await assert.rejects(dav.move(name, 'Notes/c.md', { tag }), { code: 'changed' }, 'another version than the one meant');
  await assert.rejects(dav.move(name, 'Other/c.md'), { code: 'noParent' });
  await dav.move(name, 'Notes/c d.md', { tag: next });
  assert.equal(cloud.read('Notes/c d.md').toString(), 'two');
  await dav.put('Notes/c d.md', 'three', { replaces: 'any' });
  await dav.delete('Notes/c d.md');
  assert.equal(await dav.delete('Notes/c d.md'), true);
  assert.equal(cloud.has('Notes/c d.md'), false);
});

test('nothing goes out against the policy, or for a path that could lead elsewhere', async (t) => {
  const { cloud, dav } = await setup(t, { policy: (op, path, { to } = {}) => (op === 'read' && path.startsWith('HopMap')) || (['put', 'delete'].includes(op) && /^HopMap\/solo\/[^/]+\/watch\.req$/.test(path)) || (op === 'move' && to === 'HopMap/x') });
  cloud.mkdirs('HopMap/solo/d');
  await dav.put('HopMap/solo/d/watch.req', 'x', { replaces: 'any' });
  await dav.get('HopMap/solo/d/watch.req');
  await dav.delete('HopMap/solo/d/watch.req');
  const before = cloud.requests.length;
  const refused = (p) => assert.rejects(p, { code: 'refused' });
  await refused(dav.get('Documents/a'));
  await refused(dav.put('HopMap/solo/d/other', 'x', { replaces: 'any' }));
  await refused(dav.put('HopMap/solo/d/watch.req', 'x', {}));
  await refused(dav.mkdir('HopMap/solo/e'));
  await refused(dav.move('HopMap/solo/d', 'HopMap/y'));
  await refused(dav.move('HopMap/solo/d', '../x'));
  await refused(dav.owner('HopMap'));
  for (const p of ['', '/', 'HopMap/', '/HopMap', 'HopMap//a', 'HopMap/../Documents', 'HopMap/./a', 'HopMap\\..\\x', 'HopMap/a\u0000b', 'HopMap/a\nb']) await refused(dav.get(p));
  assert.equal(cloud.requests.length, before);
});

test('an answer that is cut, late or lost is no answer', async (t) => {
  const { cloud, dav } = await setup(t);
  cloud.put('Notes/a.md', 'x'.repeat(5000));
  for (const what of ['cut', 'offline', 'lost']) {
    cloud.before = () => what;
    await assert.rejects(dav.list('Notes'), { code: 'offline' }, what);
    await assert.rejects(dav.get('Notes/a.md'), { code: 'offline' }, what);
  }
  cloud.before = () => new Promise((r) => { setTimeout(r, 900); });
  await assert.rejects(dav.get('Notes/a.md'), { code: 'offline' });
  cloud.before = () => 'lost';
  await assert.rejects(dav.put('Notes/b.md', 'b', { replaces: null }), { code: 'offline' });
  cloud.before = null;
  assert.equal(cloud.read('Notes/b.md').toString(), 'b', 'the server did it all the same');
});

test('failures are told apart, without a word of what was asked', async (t) => {
  const { cloud, dav } = await setup(t);
  cloud.put('Notes/secret plan.md', 'x'.repeat(20_000));
  for (const [status, code] of [[401, 'denied'], [403, 'forbidden'], [423, 'busy'], [500, 'server'], [302, 'server']]) {
    cloud.before = () => ({ status, headers: status === 302 ? { Location: 'http://127.0.0.1:1/' } : {} });
    for (const p of [dav.get('Notes/secret plan.md'), dav.list('Notes'), dav.put('Notes/secret plan.md', 'x', { replaces: 'any' }), dav.move('Notes/secret plan.md', 'x'), dav.mkdir('Notes/secret'), dav.delete('Notes/secret plan.md')]) {
      await assert.rejects(p, (e) => e.code === code && e.status === status && !/secret|Notes|alice|password/.test(`${e.message}${e.stack.split('\n')[0]}`));
    }
  }
  cloud.before = () => ({ status: 429, headers: { 'Retry-After': '30' } });
  await assert.rejects(dav.list('Notes'), { code: 'busy', retryAfter: 30 });
  cloud.before = null;
  await assert.rejects(dav.get('Notes/secret plan.md'), { code: 'tooLarge' });
});

test('who owns a folder', async (t) => {
  const { cloud, dav } = await setup(t);
  cloud.mkdirs('LilyPad');
  assert.deepEqual(await dav.owner('LilyPad'), { owner: 'alice', shared: false });
  cloud.mark('LilyPad', { owner: 'mallory', shared: true });
  assert.deepEqual(await dav.owner('LilyPad'), { owner: 'mallory', shared: true });
  assert.equal(await dav.owner('None'), null);
});

test('a listing that is not whole or not understood is refused, and other forms of it are read', () => {
  const xml = (inner) => `<?xml version="1.0"?><multistatus xmlns="DAV:">${inner}</multistatus>`;
  const [e] = parseEntries(xml('<response><href>https://x.org/remote.php/webdav/a%20&amp;%20b/</href><propstat><prop><getetag>W/"abc-gzip"</getetag><resourcetype><collection/></resourcetype></prop></propstat></response>'));
  assert.deepEqual([e.names.at(-1), e.tag, e.folder], ['a & b', 'abc', true]);
  for (const bad of ['', '<multistatus><response><href>/a</href></response>', xml('<response></response>'), xml('<response><href>/a%ZZ</href></response>'), xml('<response><href>/a/..%2Fb</href></response>'), xml('<response><href>/a/%2E%2E</href></response>')]) {
    assert.throws(() => parseEntries(bad), { code: 'badAnswer' }, bad);
  }
});

test('version tags are compared without what a proxy adds', () => {
  for (const t of ['"abc"', 'abc', 'W/"abc"', '"abc-gzip"', '&quot;abc&quot;', ' "abc" ']) assert.equal(cleanTag(t), 'abc');
  assert.equal(cleanTag(undefined), '');
});

test('addresses are HTTPS, but for this very computer', () => {
  assert.equal(serverUrl(' murena.io/ '), 'https://murena.io');
  assert.equal(serverUrl('https://a.org/cloud/'), 'https://a.org/cloud');
  assert.equal(serverUrl('http://127.0.0.1:80/x'), 'http://127.0.0.1/x');
  for (const bad of ['', 'http://murena.io', 'ftp://a', 'https://u:p@murena.io', 'http://127.0.0.1.evil.org']) assert.throws(() => serverUrl(bad), undefined, bad);
});
