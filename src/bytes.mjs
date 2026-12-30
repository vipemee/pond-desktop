// Encodings, for a page as for Node.

export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export function unhex(h) {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new Error('bad hex');
  return Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
}

export function b64(b) {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

export const unb64 = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));

/** base64url without padding. */
export const b64u = (b) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const unb64u = (s) => unb64(String(s).replace(/-/g, '+').replace(/_/g, '/'));

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Eight bytes, the highest first. */
export function be64(v) {
  const out = new Uint8Array(8);
  let x = BigInt(v);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(x & 255n);
    x >>= 8n;
  }
  return out;
}

/** The first four bytes, highest first, as six digits: the code that both screens show. */
export function sixDigits(mac) {
  const v = ((mac[0] << 24) >>> 0) + (mac[1] << 16) + (mac[2] << 8) + mac[3];
  return String(v % 1_000_000).padStart(6, '0');
}

/** "123456" as "123 456". */
export const spaced = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;
