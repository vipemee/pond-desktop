# pond-desktop

What the desktop programs of the Pond apps share: signing in to Murena and its files, pairing with the phone, key storage, the window. For [LilyPad Bridge](https://github.com/vipemee/lilypad-bridge) and [HopMap Viewer](https://github.com/vipemee/hopmap-viewer). It is a library, not a program.

Plain ES modules, no runtime dependency, Node 22.12 or later (Electron 45 has a later one).

## Taking it

At a fixed commit, by HTTPS, so that `npm ci` needs neither an SSH key nor an account:

```json
"dependencies": { "pond-desktop": "git+https://github.com/vipemee/pond-desktop.git#<commit>" }
```

LilyPad Bridge 0.2.0-beta1 uses commit 7a4da60e4c75608a6b0534f9f0b42817cd598b44 (version 0.1.0, the parts below).

- **ES modules:** `import { Dav } from 'pond-desktop/dav'`.
- **CommonJS** (the main process of HopMap Viewer): `const { Dav } = require('pond-desktop/dav')`. Node loads these modules at once, as none has a top-level `await`.
- **A page bundled with esbuild** (HopMap Viewer): the same `import`, for the parts marked *page*. The others need Node.
- **A page without a bundler** (LilyPad Bridge): let the main process make the QR code (`qrDataUrl`) and the texts (`all()`), and send them.

## Parts

| `pond-desktop/…` | | |
|---|---|---|
| `dav` | | `Dav`: `list`, `stat`, `get`, `put`, `move`, `mkdir`, `mkdirs`, `delete`, `owner`. `findAccount`, `serverUrl`, `request`, `DavError` |
| `login` | | `signIn` (Login Flow v2 in the browser), or its steps `startLogin` and `pollLogin`; `revoke`, `sameDomain` |
| `secrets` | | `secretFile(safeStorage, file)`: `read`, `write`, `clear`. `hasKeychain` |
| `shell` | | `onlyOne`, `secureWindow`, `pageOf`, `pageCalls`, `trusted`, `openInBrowser`, `startWithComputer` |
| `files` | | `writeSafely`: whole or not at all |
| `p256` | | `p256Private`, `p256Public`, `p256Shared` |
| `x25519` | page | `x25519`, `x25519Public` |
| `hopmap-pairing` | page | HopMap's pairing v2: `newSession`, `openResponse`, `responsePath`, `wipeSession`… |
| `bytes` | page | hexadecimal, base64, base64url, `sixDigits`, `spaced` |
| `qr` | page | `qrDataUrl`, `qrSvg`, `qrMatrix` |
| `texts` | page | `createTexts`, `compareTexts` |
| `once` | page | `makeSerialRunner`, `shareInFlight` |
| `testing` | | `fakeCloud`: a Nextcloud server in memory, with faults on demand |

The comments in `src/` say what each one takes and returns.

### Files

```js
const account = await findAccount({ server: 'https://murena.io', login, password, userAgent });
const dav = new Dav({ ...account, userAgent, policy, maxBytes: 50e6 });
```

`policy(op, path, { data, to })` says whether something may be done, before anything is sent; anything but `true` refuses. `op` is `read` (list, stat, get), `put`, `mkdir`, `move`, `delete` or `owner`. Paths start at the account's files and can hold neither `..`, an empty name, a backslash nor a control character. HopMap Viewer's rule would be:

```js
const WATCH = /^HopMap\/solo\/[^/]+\/watch\.req$/;
const policy = (op, path) => op === 'read' ? /^HopMap(\/|$)/.test(path)
  : op === 'mkdir' ? /^HopMap(\/solo(\/[^/]+)?)?$/.test(path)
  : op === 'put' ? WATCH.test(path)
  : op === 'delete' && (WATCH.test(path) || /^HopMap\/pairing\/[^/]+\.resp\.json$/.test(path));
```

- `put(path, data, { replaces })` always says what it replaces: a version tag, `null` for a file that is not there yet, `'any'` for whatever is there (`watch.req`). When that is not so, it throws `changed`.
- `get(path, { tag })` answers `{ status: 304 }` when the version is still that one. `date` is the server's clock.
- An answer that is cut, late or incomplete is an error, never an empty folder or a short file. After `offline` a change may have been made all the same.
- Errors have a `code` (listed in `dav.mjs`), and never hold a path, a name or a secret.
- HTTPS only, except to this very computer, for tests. Redirects are not followed.

### Pairing errors

`openResponse` and `x25519` throw errors with a `code`: `version`, `malformed`, `mismatch`, `badKey`, `lowOrder`. The program gives them its own words, in its languages.

## Development

`npm ci && npm test`. `vendor/qrcode.mjs` is `dist/qrcode.mjs` of [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT), copied unchanged from the npm registry, whose SHA-512 integrity was checked.

License: AGPL-3.0-only.
