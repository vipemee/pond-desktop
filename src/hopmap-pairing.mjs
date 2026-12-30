// Pairing with HopMap, protocol v2, the computer's side; for a page as for Node. The specification is
// docs/PAIRING-V2.md of HopMap, and the phone's Pairing.kt is the contract.
//
// Nothing here logs or stores anything: the caller keeps the session in memory only, and wipes it at the end.
import { b64u, be64, concat, hex, sixDigits, spaced, unb64 } from './bytes.mjs';
import { x25519, x25519Public } from './x25519.mjs';

const enc = new TextEncoder();
const LABEL = enc.encode('HopMap-pair-v2');
const LABEL_KEYS = enc.encode('HopMap-pair-v2 keys');
const LABEL_SAS = enc.encode('HopMap-pair-v2 sas');

export const QR_PREFIX = 'hopmap-pair:v2?';
export const PAIRING_FOLDER = 'pairing';
export const VIEWER_SEALED_NAME = 'keystore.sealed.viewer';

/** [code] is 'version', 'malformed' or 'mismatch'; x25519 adds 'badKey' and 'lowOrder'. */
export class PairingError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** { id, idHex, vkPriv, vk, s, exp, qr }: random, unless a test gives the values. */
export async function newSession({ nowSec, ttlSec = 600, vkPriv, id, s, exp, cryptoImpl = globalThis.crypto } = {}) {
  const random = (n) => cryptoImpl.getRandomValues(new Uint8Array(n));
  const session = {
    vkPriv: vkPriv || random(32),
    id: id || random(16),
    s: s || random(16),
    exp: exp ?? Math.floor(nowSec ?? Date.now() / 1000) + ttlSec,
  };
  session.vk = await x25519Public(session.vkPriv);
  session.idHex = hex(session.id);
  session.qr = `${QR_PREFIX}id=${session.idHex}&vk=${b64u(session.vk)}&s=${b64u(session.s)}&exp=${session.exp}`;
  return session;
}

/** To be called when the pairing ends, well or not. */
export function wipeSession(session) {
  if (!session) return;
  for (const k of ['vkPriv', 's']) session[k]?.fill(0);
  session.qr = '';
}

/** Where the phone answers; [root] is the app's folder on the account. */
export const responsePath = (root, session) => `${root}/${PAIRING_FOLDER}/${session.idHex}.resp.json`;

export async function transcriptHash(session, pk, subtle = globalThis.crypto.subtle) {
  return new Uint8Array(await subtle.digest('SHA-256', concat(LABEL, session.id, session.vk, pk, be64(session.exp))));
}

export async function deriveKeys(shared, s, th, subtle = globalThis.crypto.subtle) {
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const okm = new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info: concat(LABEL_KEYS, th) }, ikm, 512));
  return { kEnc: okm.slice(0, 32), kSas: okm.slice(32, 64) };
}

/** Shown on both screens: "123 456". */
export async function sasOf(kSas, subtle = globalThis.crypto.subtle) {
  const key = await subtle.importKey('raw', kSas, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return spaced(sixDigits(new Uint8Array(await subtle.sign('HMAC', key, LABEL_SAS))));
}

export const passphraseOf = (p) => b64u(p);

/** Opens the phone's answer: { p, sas, passphrase }. After an error it is never tried again with another file. */
export async function openResponse(session, resp, subtle = globalThis.crypto.subtle) {
  if (resp?.v !== 2) throw new PairingError('version', 'pairing failed: unsupported version');
  const malformed = () => new PairingError('malformed', 'pairing failed: malformed answer');
  let pk;
  let nonce;
  let ct;
  try {
    [pk, nonce, ct] = [unb64(resp.pk), unb64(resp.nonce), unb64(resp.ct)];
  } catch {
    throw malformed();
  }
  if (pk.length !== 32 || nonce.length !== 12 || ct.length !== 32 + 16) throw malformed();
  const th = await transcriptHash(session, pk, subtle);
  const { kEnc, kSas } = await deriveKeys(await x25519(session.vkPriv, pk, subtle), session.s, th, subtle);
  const aes = await subtle.importKey('raw', kEnc, 'AES-GCM', false, ['decrypt']);
  let p;
  try {
    p = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: th, tagLength: 128 }, aes, ct));
  } catch {
    throw new PairingError('mismatch', 'pairing failed: the answer does not match this session');
  }
  kEnc.fill(0);
  const sas = await sasOf(kSas, subtle);
  kSas.fill(0);
  return { p, sas, passphrase: passphraseOf(p) };
}
