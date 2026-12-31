import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { revoke, sameDomain, signIn, startLogin } from 'pond-desktop/login';
import { fakeCloud } from 'pond-desktop/testing';

const quick = { everyMs: 10, userAgent: 'test' };

test('the user agrees in the browser, and the app password can be taken back', async (t) => {
  const cloud = await fakeCloud();
  t.after(() => cloud.close());
  let shown;
  const account = await signIn({ ...quick, server: cloud.url, open: (url) => { shown = url; setTimeout(cloud.approve, 50); } });
  assert.equal(shown, cloud.loginUrl);
  assert.deepEqual(account, { server: cloud.url, login: cloud.account.login, password: cloud.account.password });
  assert.equal(await revoke({ ...account, password: 'other' }), false);
  assert.equal(await revoke(account), true);
  assert.equal(cloud.revoked, true);
  assert.equal(await revoke({ ...account, server: 'http://127.0.0.1:1' }), false);
});

test('the user gives up, or never agrees', async (t) => {
  const cloud = await fakeCloud();
  t.after(() => cloud.close());
  const stop = new AbortController();
  assert.equal(await signIn({ ...quick, server: cloud.url, signal: stop.signal, open: () => { setTimeout(() => stop.abort(), 30); } }), null);
  assert.equal(await signIn({ ...quick, server: cloud.url, forMs: 50, open: () => {} }), null);
});

test('a server that sends the program elsewhere is not followed', async (t) => {
  let says;
  const server = http.createServer((_, res) => res.end(JSON.stringify(says)));
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => server.close());
  const at = `http://127.0.0.1:${server.address().port}`;
  const poll = { token: 'x', endpoint: `${at}/poll` };
  for (const bad of [{ login: 'https://evil.org/', poll }, { login: `${at}/`, poll: { ...poll, endpoint: 'https://evil.org/' } }, { login: 'file:///c:/x', poll }, { login: `${at}/` }, null, 'x']) {
    says = bad;
    await assert.rejects(startLogin(at, { userAgent: 'test' }));
  }
  says = { login: `${at}/`, poll };
  assert.equal((await startLogin(at, { userAgent: 'test' })).loginUrl, `${at}/`);
});

test('the domain of a server', () => {
  for (const [host, server, same] of [
    ['murena.io', 'murena.io', true], ['accounts.murena.io', 'murena.io', true], ['murena.io', 'cloud.murena.io', true],
    ['murena.io.evil.org', 'murena.io', false], ['evilmurena.io', 'murena.io', false], ['', 'murena.io', false],
    ['sso.example.co.uk', 'cloud.example.co.uk', true], ['evil.co.uk', 'cloud.example.co.uk', false],
    ['10.0.0.2', '10.1.0.2', false], ['10.0.0.2', '10.0.0.2', true],
  ]) assert.equal(sameDomain(host, server), same, `${host} for ${server}`);
});
