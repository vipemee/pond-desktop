// P-256 (Node only, without waiting): public keys are 65 bytes, private ones and secrets 32.
import crypto from 'node:crypto';

const CURVE = 'prime256v1';
const pad = (b) => Buffer.concat([Buffer.alloc(32 - b.length), b]);

function of(priv) {
  const ecdh = crypto.createECDH(CURVE);
  ecdh.setPrivateKey(priv);
  return ecdh;
}

/** A new private key. */
export function p256Private() {
  const ecdh = crypto.createECDH(CURVE);
  ecdh.generateKeys();
  return pad(ecdh.getPrivateKey());
}

export const p256Public = (priv) => of(priv).getPublicKey();

/** Throws when [pub] is not a point of the curve. */
export const p256Shared = (priv, pub) => of(priv).computeSecret(pub);
