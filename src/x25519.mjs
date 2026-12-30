// X25519 with raw 32-byte keys, by the platform's own WebCrypto; for a page as for Node.
import { concat, unb64u } from './bytes.mjs';

/** [code] is 'badKey' or 'lowOrder', for the program's own words. */
export class KeyError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// What comes before a raw private key in PKCS #8 (RFC 8410).
const PKCS8 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);

function importPrivate(priv, subtle) {
  if (priv?.length !== 32) throw new KeyError('badKey', 'X25519: keys must be 32 bytes');
  return subtle.importKey('pkcs8', concat(PKCS8, priv), { name: 'X25519' }, true, ['deriveBits']);
}

/** The public key of a private one. */
export async function x25519Public(priv, subtle = globalThis.crypto.subtle) {
  return unb64u((await subtle.exportKey('jwk', await importPrivate(priv, subtle))).x);
}

/** The shared secret. One that is all zero (a low-order key of the other side) is refused. */
export async function x25519(priv, pub, subtle = globalThis.crypto.subtle) {
  if (pub?.length !== 32) throw new KeyError('badKey', 'X25519: keys must be 32 bytes');
  const mine = await importPrivate(priv, subtle);
  let bits;
  try {
    const peer = await subtle.importKey('raw', pub, { name: 'X25519' }, true, []);
    bits = new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: peer }, mine, 256));
  } catch {
    throw new KeyError('badKey', 'X25519: bad key'); // some platforms refuse a low-order key here
  }
  if (bits.every((b) => b === 0)) throw new KeyError('lowOrder', 'X25519: low-order key');
  return bits;
}
