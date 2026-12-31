// For tests: a Nextcloud server in memory, on this computer only. It has the files with their version tags (that of
// a folder changes with anything in it), Login Flow v2, and faults to be made at will.
import crypto from 'node:crypto';
import http from 'node:http';

const FILES = /^\/remote\.php\/(?:dav\/files\/([^/]+)|webdav)(\/.*)?$/;
const parent = (path) => path.split('/').slice(0, -1).join('/');
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * @returns { url, account, put, mkdirs, remove, move, read, has, tag, tree, requests, close,
 *   before, approve(), loginUrl, revoked }
 *
 * before: set it to (request) => ..., called ahead of each request { method, path, to, body, headers }. It may change
 * the files, and return what becomes of the request: undefined (it is served), { status, headers } (refused with
 * this), 'offline' (nothing is done), 'lost' (done, but the answer never comes), or 'cut' (the answer stops half way).
 * requests: every one so far, with its status.
 */
export async function fakeCloud({ userId = 'alice', login = 'alice@example.org', password = 'app-password', port = 0 } = {}) {
  const nodes = new Map(); // path -> { folder, data, tag, modified }
  let count = 0;
  const touch = (path) => {
    for (let at = path; ; at = parent(at)) {
      if (nodes.has(at)) nodes.get(at).tag = `t${(++count).toString(16)}`;
      if (!at) return;
    }
  };
  nodes.set('', { folder: true, modified: Date.now() });
  touch('');

  const cloud = {
    account: { userId, login, password },
    requests: [],
    before: null,
    revoked: false,
    loginUrl: null,
    mkdirs(path) {
      const names = path.split('/');
      for (let n = 1; n <= names.length; n++) {
        const at = names.slice(0, n).join('/');
        if (!nodes.has(at)) {
          nodes.set(at, { folder: true, modified: Date.now() });
          touch(at);
        }
      }
    },
    put(path, data) {
      if (parent(path)) cloud.mkdirs(parent(path));
      nodes.set(path, { folder: false, data: Buffer.from(data), modified: Date.now() });
      touch(path);
    },
    remove(path) {
      for (const p of [...nodes.keys()]) if (p === path || p.startsWith(`${path}/`)) nodes.delete(p);
      touch(parent(path));
    },
    move(from, to) {
      if (parent(to)) cloud.mkdirs(parent(to));
      for (const [p, node] of [...nodes]) {
        if (p !== from && !p.startsWith(`${from}/`)) continue;
        nodes.delete(p);
        nodes.set(to + p.slice(from.length), node);
      }
      touch(parent(from));
      touch(to);
    },
    read: (path) => nodes.get(path)?.data,
    has: (path) => nodes.has(path),
    tag: (path) => nodes.get(path)?.tag,
    /** The files below [path], as { path from there: Buffer }. */
    tree: (path) => Object.fromEntries([...nodes].filter(([p, n]) => p.startsWith(`${path}/`) && !n.folder).map(([p, n]) => [p.slice(path.length + 1), n.data])),
    /** The user agrees in the browser. */
    approve() { flow.agreed = true; },
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
  const flow = { token: crypto.randomBytes(16).toString('hex'), agreed: false };

  function entry(href, path) {
    const n = nodes.get(path);
    const at = `${href}${path.split('/').map(encodeURIComponent).join('/')}${n.folder ? '/' : ''}`;
    const type = n.folder ? '<d:resourcetype><d:collection/></d:resourcetype>' : `<d:resourcetype/><d:getcontentlength>${n.data.length}</d:getcontentlength>`;
    return `<d:response><d:href>${xml(at)}</d:href><d:propstat><d:prop><d:getetag>&quot;${n.tag}&quot;</d:getetag><d:getlastmodified>${new Date(n.modified).toUTCString()}</d:getlastmodified>${type}`
      + `<oc:owner-id>${xml(n.owner ?? userId)}</oc:owner-id><oc:share-types>${n.shared ? '<oc:share-type>0</oc:share-type>' : ''}</oc:share-types></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  }

  /** [status, headers, body] */
  function serve({ method, path, to, body, headers }, root) {
    const n = nodes.get(path);
    const tag = (h) => h?.replace(/^W\//, '').replace(/"/g, '');
    // As Nextcloud's WebDAV library (sabre/dav): the tag of a folder never matches.
    if (headers['if-match'] && (n?.folder || tag(headers['if-match']) !== n?.tag)) return [412];
    if (method === 'GET' && n && !n.folder) {
      const own = { ETag: `"${n.tag}"`, 'OC-ETag': `"${n.tag}"` };
      return tag(headers['if-none-match']) === n.tag ? [304, own] : [200, own, n.data];
    }
    if (method === 'PROPFIND' && n) {
      const inside = headers.depth === '0' || !n.folder ? [] : [...nodes.keys()].filter((p) => p && p !== path && parent(p) === path);
      return [207, { 'Content-Type': 'application/xml; charset=utf-8' },
        `<?xml version="1.0"?>\n<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${[path, ...inside].map((p) => entry(root, p)).join('')}</d:multistatus>\n`];
    }
    if (method === 'PUT') {
      if (headers['if-none-match'] === '*' && n) return [412];
      if (n?.folder || !nodes.get(parent(path))?.folder) return [409];
      cloud.put(path, body);
      return [n ? 204 : 201, { ETag: `"${nodes.get(path).tag}"`, 'OC-ETag': `"${nodes.get(path).tag}"` }];
    }
    if (method === 'MKCOL') {
      if (n) return [405];
      if (!nodes.get(parent(path))?.folder) return [409];
      cloud.mkdirs(path);
      return [201];
    }
    if (!n) return [404];
    if (method === 'DELETE') {
      cloud.remove(path);
      return [204];
    }
    if (method === 'MOVE') {
      if (nodes.has(to) && headers.overwrite === 'F') return [412];
      if (!nodes.get(parent(to))?.folder) return [409];
      if (nodes.has(to)) cloud.remove(to);
      cloud.move(path, to);
      return [201];
    }
    return [405];
  }

  function other(req, address, body, signedIn) {
    const json = (o) => [200, { 'Content-Type': 'application/json' }, JSON.stringify(o)];
    if (req.method === 'POST' && address.pathname === '/index.php/login/v2') {
      flow.agreed = false;
      cloud.loginUrl = `${cloud.url}/index.php/login/v2/flow/${flow.token}`;
      return json({ poll: { token: flow.token, endpoint: `${cloud.url}/index.php/login/v2/poll` }, login: cloud.loginUrl });
    }
    if (req.method === 'POST' && address.pathname === '/index.php/login/v2/poll') {
      if (!flow.agreed || body.toString() !== `token=${flow.token}`) return [404];
      flow.agreed = false;
      cloud.revoked = false;
      return json({ server: cloud.url, loginName: login, appPassword: password });
    }
    if (!signedIn) return [401];
    if (req.method === 'GET' && address.pathname === '/ocs/v2.php/cloud/user') return json({ ocs: { data: { id: userId } } });
    if (req.method === 'DELETE' && address.pathname === '/ocs/v2.php/core/apppassword') {
      cloud.revoked = true;
      return json({ ocs: { data: [] } });
    }
    return [404];
  }

  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts);
    const address = new URL(req.url, 'http://x');
    const where = (pathname) => {
      const m = FILES.exec(pathname);
      return m && (m[1] === undefined || decodeURIComponent(m[1]) === userId) ? decodeURIComponent((m[2] ?? '').replace(/^\/|\/$/g, '')) : null;
    };
    const path = where(address.pathname);
    const signedIn = !cloud.revoked && req.headers.authorization === `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`;
    let what;
    let answer;
    if (path === null) answer = other(req, address, body, signedIn);
    else {
      const asked = { method: req.method, path, body, headers: req.headers };
      if (req.headers.destination) asked.to = where(new URL(req.headers.destination).pathname);
      what = await cloud.before?.(asked);
      if (!signedIn) answer = [401];
      else if (what?.status) answer = [what.status, what.headers];
      else if (what !== 'offline') answer = serve(asked, address.pathname.slice(0, address.pathname.length - encodeLength(address.pathname)));
      cloud.requests.push({ ...asked, status: answer?.[0] ?? 0 });
    }
    if (what === 'offline' || what === 'lost') return req.socket.destroy();
    const [status, headers = {}, data = ''] = answer;
    if (what === 'cut') {
      const whole = Buffer.from(data);
      res.writeHead(status, { ...headers, 'Content-Length': whole.length + 10 });
      res.write(whole.subarray(0, whole.length >> 1));
      return setTimeout(() => req.socket.destroy(), 20);
    }
    res.writeHead(status, { ...headers, Date: new Date().toUTCString() });
    return res.end(data);
  });
  /** How much of the address is the path within the files. */
  const encodeLength = (pathname) => (FILES.exec(pathname)[2] ?? '/').length - 1;

  await new Promise((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  cloud.url = `http://127.0.0.1:${server.address().port}`;
  /** As if another account had put the folder there, or it was shared. */
  cloud.mark = (path, more) => Object.assign(nodes.get(path), more);
  return cloud;
}
