// The files of a Murena / Nextcloud account over WebDAV (Node only).
//
// Every request first goes through the policy that the program gives: it says which paths may be read and
// written. No error holds a path, a name or a secret, so that it can be logged and shown.
import http from 'node:http';
import https from 'node:https';

/**
 * What went wrong, by [code]:
 * offline     no answer, too slow, or cut before its end: whether a change was made is not known
 * denied      the account refused the app password (401)
 * forbidden   not allowed there (403)
 * notFound    not there (404)
 * noParent    the folder it goes in is not there (409)
 * changed     not the version expected, or something is there already (412)
 * busy        later: locked, too many requests, or maintenance (423, 429, 503); [retryAfter] in seconds, or 0
 * tooLarge    more than maxBytes
 * refused     by the program's own policy: nothing was sent
 * badAnswer   an answer that is not understood, or not whole
 * server      anything else; [status] is the HTTP one
 */
export class DavError extends Error {
  constructor(code, what, { status = 0, retryAfter = 0 } = {}) {
    super(`${what}: ${status ? `HTTP ${status}` : code}`);
    Object.assign(this, { code, status, retryAfter });
  }
}

const CODES = { 401: 'denied', 403: 'forbidden', 404: 'notFound', 409: 'noParent', 412: 'changed', 423: 'busy', 429: 'busy', 503: 'busy' };

function failed(what, answer) {
  const after = Number(answer.headers['retry-after']);
  return new DavError(CODES[answer.status] ?? 'server', what, { status: answer.status, retryAfter: after > 0 ? after : 0 });
}

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])$/;
export const isLoopback = (host) => LOOPBACK.test(host);

/** The address of a server as typed. HTTPS only; plain HTTP on this very computer is for tests. */
export function serverUrl(typed) {
  let text = String(typed ?? '').trim();
  if (!text.includes('://')) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('not an address');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) throw new Error('HTTPS is mandatory');
  if (url.username || url.password) throw new Error('not an address');
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/**
 * One request; redirects are not followed, so that nothing goes to another server. Resolves with
 * { status, headers, data } once the answer is whole.
 */
export function request(method, address, { headers = {}, body, timeoutMs = 20_000, maxBytes = Infinity, what = method } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(address);
    const plain = url.protocol === 'http:' && isLoopback(url.hostname);
    if (url.protocol !== 'https:' && !plain) return reject(new DavError('refused', what));
    const lost = () => reject(new DavError('offline', what));
    let answered = false;
    const req = (plain ? http : https).request(url, {
      method, timeout: timeoutMs, agent: plain ? http.globalAgent : https.globalAgent,
      headers: Object.fromEntries(Object.entries({ ...headers, 'Content-Length': body === undefined ? undefined : Buffer.byteLength(body) }).filter(([, v]) => v !== undefined)),
    }, (res) => {
      answered = true;
      const parts = [];
      let size = 0;
      res.on('data', (part) => {
        size += part.length;
        if (size > maxBytes) {
          reject(new DavError('tooLarge', what));
          return req.destroy();
        }
        parts.push(part);
      });
      // An answer that is cut has no 'end', or one with complete === false.
      res.on('end', () => (res.complete ? resolve({ status: res.statusCode, headers: res.headers, data: Buffer.concat(parts) }) : lost()));
      res.on('error', lost);
      res.on('close', lost);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => {
      // A connection kept from an earlier request, that the server had just closed: asked again on a new one.
      if (answered || !req.reusedSocket || !['GET', 'PROPFIND'].includes(method)) return lost();
      return request(method, address, { headers, body, timeoutMs, maxBytes, what }).then(resolve, reject);
    });
    req.end(body);
  });
}

export const basic = (login, password) => `Basic ${Buffer.from(`${login}:${password}`, 'utf8').toString('base64')}`;

/** A version tag without what differs from one answer to another: W/, quotes, what a proxy adds. */
export const cleanTag = (tag) => String(tag ?? '').replace(/&quot;/g, '"').trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-gzip$/, '').trim();

const PROPS = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>';
const OWNER = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:owner-id/><oc:share-types/></d:prop></d:propfind>';

const unescape = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|quot|apos|amp));/gi, (_, dec, hex, name) =>
  (name ? { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
const inside = (block, name) => new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(block)?.[1];

/**
 * The entries of a PROPFIND answer: { names, tag, size, modified, folder }, with the path as decoded names.
 * Throws when it is not whole or not understood: an entry that is left out would look deleted.
 */
export function parseEntries(xml) {
  if (!/<\/(?:\w+:)?multistatus>\s*$/i.test(xml)) throw new DavError('badAnswer', 'list');
  return [...xml.matchAll(/<(?:\w+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?response>/gi)].map(([, block]) => {
    const href = inside(block, 'href');
    let names;
    try {
      names = unescape(href).trim().replace(/^[a-z]+:\/\/[^/]*/i, '').split('/').filter((n) => n).map(decodeURIComponent);
    } catch {
      throw new DavError('badAnswer', 'list');
    }
    if (names.some((n) => n.includes('/') || n === '.' || n === '..')) throw new DavError('badAnswer', 'list');
    return {
      names,
      tag: cleanTag(unescape(inside(block, 'getetag') ?? '')),
      size: Number(inside(block, 'getcontentlength')) || 0,
      modified: Date.parse(inside(block, 'getlastmodified')) || 0,
      folder: /<(?:\w+:)?collection[\s/>]/i.test(inside(block, 'resourcetype') ?? ''),
    };
  });
}

/** The names of a path; throws for one that could lead elsewhere. */
function names(path) {
  const parts = String(path).split('/');
  if (parts.some((n) => n === '' || n === '.' || n === '..' || /[\\\u0000-\u001f\u007f]/.test(n))) throw new DavError('refused', 'path');
  return parts;
}

export class Dav {
  /**
   * @param o.base      the account's files, as findAccount() gives it
   * @param o.login     its login and app password
   * @param o.policy    (op, path, { data, to }) => whether it may be done. op is 'read' (list, stat, get), 'put',
   *                    'mkdir', 'delete', 'move' (to is where it goes) or 'owner'. Paths are relative to the account's files.
   * @param o.maxBytes  the largest file that is read
   */
  constructor({ base, login, password, policy, userAgent, timeoutMs, maxBytes }) {
    this.base = serverUrl(base);
    this.policy = policy;
    this.timeoutMs = timeoutMs;
    this.maxBytes = maxBytes;
    this.headers = { Authorization: basic(login, password), 'User-Agent': userAgent };
    this.depth = new URL(this.base).pathname.split('/').filter((n) => n).length;
  }

  /** The address of [path], when the policy lets [op] be done there. */
  url(op, path, more = {}) {
    const parts = names(path);
    if (more.to !== undefined) names(more.to);
    if (this.policy(op, path, more) !== true) throw new DavError('refused', op);
    return `${this.base}/${parts.map(encodeURIComponent).join('/')}`;
  }

  send(method, url, what, { headers = {}, body, maxBytes } = {}) {
    return request(method, url, { headers: { ...this.headers, ...headers }, body, timeoutMs: this.timeoutMs, maxBytes, what });
  }

  async entries(path, depth) {
    const answer = await this.send('PROPFIND', this.url('read', path), 'list', { headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' }, body: PROPS });
    if (answer.status !== 207) throw failed('list', answer);
    const at = this.depth + path.split('/').length;
    const all = parseEntries(answer.data.toString('utf8'));
    const self = all.filter((e) => e.names.length === at);
    if (self.length !== 1 || all.some((e) => e.names.length !== at && e.names.length !== at + 1)) throw new DavError('badAnswer', 'list');
    return { self: self[0], children: all.filter((e) => e !== self[0]) };
  }

  /** What is in a folder: [{ name, path, tag, size, modified, folder }]. Throws 'notFound' when it is not there. */
  async list(path) {
    const { self, children } = await this.entries(path, 1);
    if (!self.folder) throw new DavError('badAnswer', 'list');
    return children.map(({ names: n, ...e }) => ({ name: n.at(-1), path: `${path}/${n.at(-1)}`, ...e }));
  }

  /** One entry; null when it is not there. */
  async stat(path) {
    try {
      const { names: n, ...e } = (await this.entries(path, 0)).self;
      return { name: n.at(-1), path, ...e };
    } catch (e) {
      if (e.code === 'notFound') return null;
      throw e;
    }
  }

  /**
   * { status, data, tag, date }: date is the server's clock, as it writes it. With the [tag] of a version already
   * here, status is 304 and there is no data when it is still that one.
   */
  async get(path, { tag } = {}) {
    const answer = await this.send('GET', this.url('read', path), 'get', { headers: tag ? { 'If-None-Match': `"${tag}"` } : {}, maxBytes: this.maxBytes });
    if (answer.status !== 200 && !(tag && answer.status === 304)) throw Object.assign(failed('get', answer), { date: answer.headers.date });
    const got = cleanTag(answer.headers['oc-etag'] ?? answer.headers.etag);
    return { status: answer.status, data: answer.status === 200 ? answer.data : null, tag: got || null, date: answer.headers.date ?? null };
  }

  /**
   * Writes a file. [replaces] is the tag of the version it replaces, null for a file that is not to be there yet,
   * or 'any' for whatever is there: else it throws 'changed'. Returns the new tag, null when the server does not tell.
   */
  async put(path, data, { replaces }) {
    if (replaces === undefined || replaces === '') throw new DavError('refused', 'put');
    const url = this.url('put', path, { data });
    const headers = replaces === 'any' ? {} : replaces === null ? { 'If-None-Match': '*' } : { 'If-Match': `"${replaces}"` };
    const answer = await this.send('PUT', url, 'put', { headers: { 'Content-Type': 'application/octet-stream', ...headers }, body: data });
    if (answer.status < 200 || answer.status > 299) throw failed('put', answer);
    return cleanTag(answer.headers['oc-etag'] ?? answer.headers.etag) || null;
  }

  /** Never over something: throws 'changed' then, or when [tag] is not the version there. No [tag] for a folder: Nextcloud refuses any. */
  async move(from, to, { tag } = {}) {
    const url = this.url('move', from, { to });
    const target = `${this.base}/${names(to).map(encodeURIComponent).join('/')}`;
    const answer = await this.send('MOVE', url, 'move', { headers: { Destination: target, Overwrite: 'F', ...(tag ? { 'If-Match': `"${tag}"` } : {}) } });
    if (answer.status !== 201 && answer.status !== 204) throw failed('move', answer);
  }

  /** False when it is there already. */
  async mkdir(path) {
    const answer = await this.send('MKCOL', this.url('mkdir', path), 'mkdir');
    if (answer.status === 405) return false;
    if (answer.status !== 201) throw failed('mkdir', answer);
    return true;
  }

  /** With the folders it is in, from the [from]th name on: the policy need not allow the others. */
  async mkdirs(path, from = 1) {
    const parts = names(path);
    for (let n = from; n <= parts.length; n++) await this.mkdir(parts.slice(0, n).join('/'));
  }

  /** For good, or to the server's own trash. True as well when it is not there. */
  async delete(path) {
    const answer = await this.send('DELETE', this.url('delete', path), 'delete');
    if (answer.status !== 404 && (answer.status < 200 || answer.status > 299)) throw failed('delete', answer);
    return true;
  }

  /** { owner, shared } of a folder, null when it is not there: another account may have put its own under that name. */
  async owner(path) {
    const answer = await this.send('PROPFIND', this.url('owner', path), 'owner', { headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, body: OWNER });
    if (answer.status === 404) return null;
    if (answer.status !== 207) throw failed('owner', answer);
    const xml = answer.data.toString('utf8');
    return { owner: unescape(inside(xml, 'owner-id') ?? '').trim(), shared: /<(?:\w+:)?share-type>/i.test(xml) };
  }
}

const usableId = (id) => typeof id === 'string' && id.trim() !== '' && id.length <= 255 && id !== '.' && id !== '..' && !/[/\\\u0000-\u001f]/.test(id);

/**
 * Checks a sign-in and finds the account's files: { server, login, password, userId, base }. The login may be an
 * e-mail address, while the files are under the account's id, which the server tells; the older address of the
 * files needs no id. Throws 'denied' when the server refuses the app password.
 */
export async function findAccount({ server, login, password, userAgent, timeoutMs }) {
  const root = serverUrl(server);
  const headers = { Authorization: basic(login, password), 'User-Agent': userAgent };
  const told = await request('GET', `${root}/ocs/v2.php/cloud/user?format=json`, { headers: { ...headers, 'OCS-APIRequest': 'true' }, timeoutMs, maxBytes: 1e6, what: 'account' });
  if (told.status === 401) throw failed('account', told);
  let userId = null;
  try {
    userId = JSON.parse(told.data.toString('utf8')).ocs.data.id;
  } catch {
    // Some servers do not tell.
  }
  if (!usableId(userId)) userId = null;
  const files = (id) => `${root}/remote.php/dav/files/${encodeURIComponent(id)}`;
  let last;
  for (const base of [...(userId ? [files(userId)] : []), `${root}/remote.php/webdav`, ...(usableId(login) ? [files(login)] : [])]) {
    last = await request('PROPFIND', `${base}/`, { headers: { ...headers, Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, body: PROPS, timeoutMs, maxBytes: 1e6, what: 'account' });
    if (last.status === 207) return { server: root, login, password, userId: userId ?? login, base };
    if (last.status === 401) break;
  }
  throw failed('account', last);
}
