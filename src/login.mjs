// Nextcloud Login Flow v2 (Node only): the user signs in on the server's own page, in the browser, and the program
// gets an app password of its own. It never sees the password of the account.
import { basic, DavError, isLoopback, request, serverUrl } from './dav.mjs';

/**
 * Whether the server at [serverHost] may send the program to [host]: itself, or its domain (a single sign-on page).
 * The domain is the last two names, or three under a short second one, as in example.co.uk.
 */
export function sameDomain(host, serverHost) {
  const h = String(host ?? '').toLowerCase();
  const s = String(serverHost ?? '').toLowerCase();
  if (!h || !s) return false;
  if (h === s) return true;
  if (/^[\d.]+$/.test(s) || s.startsWith('[')) return false; // an IP address has no domain
  const names = s.split('.');
  const short = names.length > 2 && names.at(-1).length === 2 && names.at(-2).length <= 3;
  const domain = names.slice(short ? -3 : -2).join('.');
  return h === domain || h.endsWith(`.${domain}`);
}

/** An address the server answered: HTTPS and on its domain, else it throws. */
function own(address, server) {
  const url = new URL(serverUrl(address));
  const from = new URL(server);
  if (!sameDomain(url.hostname, from.hostname) || (url.protocol === 'http:' && !isLoopback(from.hostname))) throw new DavError('badAnswer', 'sign-in');
  return address;
}

function answered(data) {
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    throw new DavError('badAnswer', 'sign-in');
  }
}

/** { server, loginUrl, endpoint, token }: loginUrl is for the browser. */
export async function startLogin(server, { userAgent, timeoutMs } = {}) {
  const root = serverUrl(server);
  const answer = await request('POST', `${root}/index.php/login/v2`, { headers: { 'User-Agent': userAgent }, body: '', timeoutMs, maxBytes: 1e6, what: 'sign-in' });
  if (answer.status !== 200) throw new DavError('server', 'sign-in', { status: answer.status });
  const { login, poll } = answered(answer.data);
  if (typeof login !== 'string' || typeof poll?.endpoint !== 'string' || typeof poll.token !== 'string') throw new DavError('badAnswer', 'sign-in');
  return { server: root, loginUrl: own(login, root), endpoint: own(poll.endpoint, root), token: poll.token };
}

/** { server, login, password }; null while the user has not agreed yet. */
export async function pollLogin(start, { userAgent, timeoutMs } = {}) {
  const answer = await request('POST', start.endpoint, {
    headers: { 'User-Agent': userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `token=${encodeURIComponent(start.token)}`, timeoutMs, maxBytes: 1e6, what: 'sign-in',
  });
  if (answer.status === 404) return null;
  if (answer.status !== 200) throw new DavError('server', 'sign-in', { status: answer.status });
  const { server, loginName, appPassword } = answered(answer.data);
  if (typeof server !== 'string' || typeof loginName !== 'string' || typeof appPassword !== 'string') throw new DavError('badAnswer', 'sign-in');
  return { server: serverUrl(own(server, start.server)), login: loginName, password: appPassword };
}

const wait = (ms, signal) => new Promise((resolve) => {
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done);
});

/**
 * The whole sign-in: [open] shows the address in the browser. Resolves with { server, login, password }, or null
 * when [signal] is aborted or nothing came in time (Nextcloud gives 20 minutes).
 */
export async function signIn({ server, open, signal, everyMs = 2000, forMs = 20 * 60_000, userAgent, timeoutMs }) {
  const start = await startLogin(server, { userAgent, timeoutMs });
  if (signal?.aborted) return null;
  await open(start.loginUrl);
  for (const end = Date.now() + forMs; Date.now() < end && !signal?.aborted;) {
    await wait(everyMs, signal);
    if (signal?.aborted) return null;
    try {
      const account = await pollLogin(start, { userAgent, timeoutMs });
      // Given only once: also kept when the user has just given up, for the caller to revoke.
      if (account) return account;
    } catch (e) {
      if (e.code !== 'offline' && !(e.status >= 500)) throw e; // the network may come back
    }
  }
  return null;
}

/** Takes the app password back from the program. False when it could not be done. */
export async function revoke({ server, login, password }, { userAgent, timeoutMs } = {}) {
  try {
    const answer = await request('DELETE', `${serverUrl(server)}/ocs/v2.php/core/apppassword`, {
      headers: { Authorization: basic(login, password), 'OCS-APIRequest': 'true', 'User-Agent': userAgent }, timeoutMs, maxBytes: 1e6, what: 'sign-out',
    });
    return answer.status === 200;
  } catch {
    return false;
  }
}
