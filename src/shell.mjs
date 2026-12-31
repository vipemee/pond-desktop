// The window of a program and what its page may do. Electron is given by the caller, so that this library does not
// depend on it: `import * as electron from 'electron'`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * (address) => whether it is this [file], for isPage below. The paths are compared, not the addresses: Node and
 * Chromium do not write the same ones, as for C:\Users\ALICE~1, where a portable .exe is often unpacked.
 */
export function pageOf(file) {
  const plain = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return (address) => {
    try {
      const url = new URL(address);
      return url.protocol === 'file:' && plain(fileURLToPath(url)) === plain(file);
    } catch {
      return false;
    }
  };
}

/** False when the program runs already: it is then told, and this one is to end. */
export function onlyOne(app, onAgain) {
  if (!app.requestSingleInstanceLock()) return false;
  app.on('second-instance', onAgain);
  return true;
}

/** Opens an address in the browser: HTTPS, or HTTP when [plain] is set. Nothing else, as a file or a program. */
export async function openInBrowser(shell, address, { plain = false } = {}) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && !(plain && url.protocol === 'http:')) return false;
  await shell.openExternal(url.href);
  return true;
}

/**
 * A window whose page has no access to Node, cannot go elsewhere nor open a window, and is refused every permission.
 *
 * @param o.isPage   (address) => whether it is the program's own page
 * @param o.outside  (address) => what to do with a link that leads out; nothing by default
 * @param o.network  (address) => whether the page may load it; undefined leaves that to the page's content policy
 * @param o.options  for BrowserWindow: size, title, icon, webPreferences.preload...
 */
export function secureWindow({ BrowserWindow }, { isPage, outside = () => {}, network, options }) {
  const window = new BrowserWindow({
    autoHideMenuBar: true,
    ...options,
    webPreferences: { ...options.webPreferences, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false },
  });
  const page = window.webContents;
  const stay = (event, address) => {
    if (isPage(address)) return;
    event.preventDefault();
    outside(address);
  };
  page.on('will-navigate', stay);
  page.on('will-redirect', stay);
  page.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: 'deny' };
  });
  page.session.setPermissionRequestHandler((_, __, answer) => answer(false));
  page.session.setPermissionCheckHandler(() => false);
  if (network) page.session.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !isPage(url) && !network(url) }));
  return window;
}

/**
 * Whether a call comes from the main frame of the program's own page.
 * @param o.window  () => the window, or null
 */
export function trusted(event, { window, isPage }) {
  const frame = event.senderFrame;
  const w = window();
  return !!w && !!frame && frame === w.webContents.mainFrame && isPage(frame.url);
}

/** handle(name, work): answers the page's calls, and refuses all others. */
export function pageCalls(ipcMain, from) {
  return (name, work) => ipcMain.handle(name, (event, ...args) => {
    if (!trusted(event, from)) throw new Error('refused');
    return work(...args);
  });
}

/**
 * "Start with the computer", also for a program without an installer: a portable .exe runs from a temporary folder
 * and an AppImage from a mount, so the file that the user started is what must be started again.
 *
 * { possible, get(), set(on), refresh() }: refresh() is for each start of a program that the user wants started
 * so, in case its file has moved or been replaced by a newer one.
 */
export function startWithComputer({ app, name, id, args = [], platform = process.platform, env = process.env }) {
  if (platform === 'win32') {
    const program = { name, path: env.PORTABLE_EXECUTABLE_FILE || process.execPath, args };
    const entry = () => app.getLoginItemSettings({ path: program.path, args }).launchItems?.find((i) => i.name === name && i.scope === 'user');
    return {
      possible: app.isPackaged,
      // Also false when the user turned it off in the task manager.
      get: () => !!entry()?.enabled,
      set: (on) => app.setLoginItemSettings({ ...program, openAtLogin: on, enabled: on }),
      // Not when there is an entry that the user turned off.
      refresh() { if (app.isPackaged && !entry()) this.set(true); },
    };
  }
  const file = path.join(env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart', `${id}.desktop`);
  // The Exec line of the desktop entry specification: quoted, with its own escapes, and %% for %.
  const quoted = (s) => `"${s.replace(/[\\"`$]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;
  const text = () => ['[Desktop Entry]', 'Type=Application', `Name=${name}`, `Exec=${[env.APPIMAGE, ...args].map(quoted).join(' ')}`, 'X-GNOME-Autostart-enabled=true', ''].join('\n');
  const get = () => fs.existsSync(file);
  const set = (on) => {
    if (!on) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text());
  };
  return { possible: platform === 'linux' && !!env.APPIMAGE, get, set, refresh: () => { if (env.APPIMAGE) set(true); } };
}
