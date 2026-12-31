// The rules around Electron, with a stand-in for it: LilyPad Bridge's end-to-end test runs them in the real one.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeSafely } from 'pond-desktop/files';
import { hasKeychain, secretFile } from 'pond-desktop/secrets';
import { openInBrowser, pageCalls, pageOf, secureWindow, startWithComputer } from 'pond-desktop/shell';

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pond-desktop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** "Encrypts" by turning the text round. */
const safeStorage = {
  works: true,
  isAsyncEncryptionAvailable: async () => safeStorage.works,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptStringAsync: async (s) => Buffer.from(`!${[...s].reverse().join('')}`),
  async decryptStringAsync(b) {
    const s = b.toString();
    if (!/^[!?]/.test(s)) throw new Error('no');
    return { result: [...s.slice(1)].reverse().join(''), shouldReEncrypt: s[0] === '?' };
  },
};

test('a secret is kept whole, and one that cannot be read is an error', async (t) => {
  const file = path.join(folder(t), 'in', 'a.sealed');
  const s = secretFile(safeStorage, file, 'win32');
  assert.equal(await s.read(), null);
  await s.write('clé');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('clé'));
  assert.equal(await s.read(), 'clé');
  fs.writeFileSync(file, '?élc');
  assert.equal(await s.read(), 'clé');
  assert.equal(fs.readFileSync(file, 'utf8'), '!élc', 'encrypted anew when the system asks for it');
  fs.writeFileSync(file, 'damaged');
  await assert.rejects(s.read(), { code: 'unreadable' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'damaged');
  safeStorage.works = false;
  await assert.rejects(s.read(), { code: 'noKeychain' });
  await assert.rejects(s.write('x'), { code: 'noKeychain' });
  safeStorage.works = true;
  await s.clear();
  assert.equal(await s.read(), null);
});

test('a Linux without a keyring is refused', async () => {
  for (const [backend, ok] of [['basic_text', false], ['unknown', false], ['kwallet6', true]]) {
    assert.equal(await hasKeychain({ ...safeStorage, getSelectedStorageBackend: () => backend }, 'linux'), ok);
  }
});

test('a file is written whole or not at all', (t) => {
  const file = path.join(folder(t), 'a');
  writeSafely(file, '1');
  assert.throws(() => writeSafely(file, '2', { check() { throw new Error('changed'); } }));
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readdirSync(path.dirname(file))], ['1', ['a']]);
});

test('the page stays where it is, and only it may call', async () => {
  let made;
  class BrowserWindow {
    constructor(options) {
      made = options;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: 'app://page' },
        setWindowOpenHandler: (f) => { this.opens = f; },
        session: { setPermissionRequestHandler: (f) => { this.asks = f; }, setPermissionCheckHandler: (f) => { this.may = f; }, webRequest: { onBeforeRequest: (f) => { this.loads = f; } } },
      });
    }
  }
  const out = [];
  const isPage = (u) => u === 'app://page';
  const w = secureWindow({ BrowserWindow }, { isPage, outside: (u) => out.push(u), network: () => false, options: { width: 1, webPreferences: { preload: 'p', nodeIntegration: true, sandbox: false } } });
  assert.deepEqual(made.webPreferences, { preload: 'p', nodeIntegration: false, sandbox: true, contextIsolation: true, webviewTag: false });
  let stopped = 0;
  const event = { preventDefault: () => { stopped++; } };
  w.webContents.emit('will-navigate', event, 'https://a.org');
  w.webContents.emit('will-navigate', event, 'app://page');
  assert.deepEqual([stopped, w.opens({ url: 'https://b.org' }).action, out], [1, 'deny', ['https://a.org', 'https://b.org']]);
  w.asks(null, 'media', (yes) => assert.equal(yes, false));
  assert.equal(w.may(), false);
  w.loads({ url: 'https://a.org' }, (r) => assert.equal(r.cancel, true));

  let call;
  pageCalls({ handle: (_, f) => { call = f; } }, { window: () => w, isPage })('x', (a) => a + 1);
  assert.equal(call({ senderFrame: w.webContents.mainFrame }, 1), 2);
  assert.throws(() => call({ senderFrame: { url: 'app://page' } }, 1), /refused/);
  w.webContents.mainFrame.url = 'https://a.org';
  assert.throws(() => call({ senderFrame: w.webContents.mainFrame }, 1), /refused/);
});

test('only web addresses go to the browser', async () => {
  const opened = [];
  const shell = { openExternal: async (u) => opened.push(u) };
  for (const u of ['https://a.org/x', 'http://a.org', 'file:///c:/x.exe', 'ms-settings:', 'nonsense']) await openInBrowser(shell, u);
  await openInBrowser(shell, 'http://127.0.0.1/', { plain: true });
  assert.deepEqual(opened, ['https://a.org/x', 'http://127.0.0.1/']);
});

test('started with the computer: the file that the user started, not where it runs from', (t) => {
  const items = [];
  const app = {
    isPackaged: true, getPath: () => folder(t),
    setLoginItemSettings(o) {
      items.splice(0, items.length, ...items.filter((i) => i.name !== o.name));
      if (o.openAtLogin) items.push({ name: o.name, path: o.path, args: o.args, scope: 'user', enabled: o.enabled });
    },
    getLoginItemSettings: ({ path: p }) => ({ launchItems: items.filter((i) => i.path === p) }),
  };
  const of = (file) => startWithComputer({ app, name: 'LilyPad', id: 'lilypad', args: ['--hidden'], platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: file } });
  const old = of('C:\\old.exe');
  assert.equal(old.get(), false);
  old.set(true);
  assert.deepEqual([old.get(), items[0].path, items[0].args], [true, 'C:\\old.exe', ['--hidden']]);
  of('C:\\new.exe').refresh();
  assert.deepEqual([items.length, items[0].path], [1, 'C:\\new.exe']);
  items[0].enabled = false;
  of('C:\\new.exe').refresh();
  assert.equal(of('C:\\new.exe').get(), false, 'turned off in the task manager: it stays off');
  of('C:\\new.exe').set(false);
  assert.equal(items.length, 0);

  const config = folder(t);
  const linux = (file) => startWithComputer({ app, name: 'LilyPad', id: 'lilypad', args: ['--hidden'], platform: 'linux', env: { APPIMAGE: file, XDG_CONFIG_HOME: config } });
  assert.equal(linux(undefined).possible, false);
  linux('/home/a/My 100% $HOME.AppImage').set(true);
  assert.match(fs.readFileSync(path.join(config, 'autostart', 'lilypad.desktop'), 'utf8'), /^Exec="\/home\/a\/My 100%% \\\\\$HOME\.AppImage" "--hidden"$/m);
  linux('/new').refresh();
  assert.match(fs.readFileSync(path.join(config, 'autostart', 'lilypad.desktop'), 'utf8'), /^Exec="\/new" /m);
  linux('/new').set(false);
  assert.equal(linux('/new').get(), false);
});

test('the page is known by its path, however its address is written', () => {
  const root = process.platform === 'win32' ? 'C:\\' : '/';
  const file = path.join(root, 'Users', 'ALICE~1', 'é #1', 'index.html');
  const start = process.platform === 'win32' ? 'file:///C:' : 'file://';
  const isPage = pageOf(file);
  for (const at of ['/Users/ALICE~1/%C3%A9%20%231/index.html', '/Users/ALICE%7E1/%C3%A9%20%231/index.html', '/Users/ALICE~1/%C3%A9%20%231/index.html#x']) assert.equal(isPage(start + at), true, at);
  for (const at of [`${start}/Users/ALICE~1/%C3%A9%20%231/other.html`, `${start}/Users/ALICE~1/index.html`, 'https://example.org/index.html', 'file://host/Users/x', 'about:blank', '', undefined]) assert.equal(isPage(at), false, String(at));
});
