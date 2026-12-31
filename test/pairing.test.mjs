import assert from 'node:assert/strict';
import test from 'node:test';
import { b64, b64u, hex, sixDigits, unb64u, unhex } from 'pond-desktop/bytes';
import { deriveKeys, newSession, openResponse, passphraseOf, responsePath, sasOf, transcriptHash, wipeSession } from 'pond-desktop/hopmap-pairing';
import { p256Private, p256Public, p256Shared } from 'pond-desktop/p256';
import { qrMatrix, qrSvg } from 'pond-desktop/qr';
import { x25519, x25519Public } from 'pond-desktop/x25519';

const { subtle } = globalThis.crypto;

test('X25519: RFC 7748, section 6.1', async () => {
  const a = unhex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
  const b = unhex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
  assert.equal(hex(await x25519Public(a)), '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
  assert.equal(hex(await x25519Public(b)), 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
  assert.equal(hex(await x25519(a, await x25519Public(b))), '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742');
  await assert.rejects(x25519(a, new Uint8Array(32)), (e) => ['lowOrder', 'badKey'].includes(e.code));
  await assert.rejects(x25519(a, new Uint8Array(31)), { code: 'badKey' });
});

// The vectors of HopMap docs/PAIRING-V2.md, section 13, made by the phone's test.
const V = {
  viewerPriv: 'a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9babbbcbdbebf',
  phonePriv: 'c0c1c2c3c4c5c6c7c8c9cacbcccdcecfd0d1d2d3d4d5d6d7d8d9dadbdcdddedf',
  id: '00112233445566778899aabbccddeeff',
  s: '101112131415161718191a1b1c1d1e1f',
  exp: 1800000000,
  P: 'e0e1e2e3e4e5e6e7e8e9eaebecedeeeff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff',
  nonce: '202122232425262728292a2b',
  qr: 'hopmap-pair:v2?id=00112233445566778899aabbccddeeff&vk=YFpyXSpK3-6xop4X7dYhwbdZPujNvESsbEq24vgF0jw&s=EBESExQVFhcYGRobHB0eHw&exp=1800000000',
  pk: 'dc2cca31e8e43bbd91dff7e475cca3347eb478107d5bd765aba4ae4a30c35d44',
  shared: '3b87c5035cce13678dd93d2dbc3a3d42039ebec86444a1ff82cd61b84c6fe968',
  th: '87503fb55fafeb13964c61bf978ab63c6297d8c48685c44f46c71c93f8238735',
  kEnc: 'c39c2b5b20a42b1e35f29b8daf2f4182752f3927d3dc24fd5e491e19fc5b13f8',
  kSas: '787320e51a424768cc586c209570e86ee0fc959ce9d4248db17a97d3a8df00d5',
  ct: 'b3a8f526b7c95db99d731a02a6975270f47cfda961c7d5ac9b0109c6a88476c36d081cce6fabe1d0d7bdf3e196f5d51c',
  sas: '300 277',
  passphrase: '4OHi4-Tl5ufo6err7O3u7_Dx8vP09fb3-Pn6-_z9_v8',
};
const session = (more) => newSession({ vkPriv: unhex(V.viewerPriv), id: unhex(V.id), s: unhex(V.s), exp: V.exp, ...more });
const answer = { v: 2, pk: b64(unhex(V.pk)), nonce: b64(unhex(V.nonce)), ct: b64(unhex(V.ct)), createdAt: 1799999990000 };

test('HopMap pairing v2: the shared vectors', async () => {
  const one = await session();
  assert.equal(one.qr, V.qr);
  assert.equal(responsePath('HopMap', one), `HopMap/pairing/${V.id}.resp.json`);
  const pk = await x25519Public(unhex(V.phonePriv));
  assert.equal(hex(pk), V.pk);
  const shared = await x25519(unhex(V.phonePriv), one.vk);
  assert.equal(hex(shared), V.shared);
  const th = await transcriptHash(one, pk);
  assert.equal(hex(th), V.th);
  const { kEnc, kSas } = await deriveKeys(shared, one.s, th);
  assert.deepEqual([hex(kEnc), hex(kSas), await sasOf(kSas)], [V.kEnc, V.kSas, V.sas]);
  const aes = await subtle.importKey('raw', kEnc, 'AES-GCM', false, ['encrypt']);
  assert.equal(hex(new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: unhex(V.nonce), additionalData: th }, aes, unhex(V.P)))), V.ct);
  assert.equal(passphraseOf(unhex(V.P)), V.passphrase);
  const opened = await openResponse(one, answer);
  assert.deepEqual([hex(opened.p), opened.sas, opened.passphrase], [V.P, V.sas, V.passphrase]);
});

test('HopMap pairing v2: another session, a changed or malformed answer are refused', async () => {
  const flipped = unhex(V.ct);
  flipped[0] ^= 1;
  await assert.rejects(openResponse(await session({ exp: V.exp + 1 }), answer), { code: 'mismatch' });
  for (const [change, code] of [[{ ct: b64(flipped) }, 'mismatch'], [{ v: 1 }, 'version'], [{ pk: b64(new Uint8Array(31)) }, 'malformed'], [{ nonce: '?' }, 'malformed']]) {
    await assert.rejects(openResponse(await session(), { ...answer, ...change }), { code });
  }
  const [a, b] = [await newSession({ nowSec: 1000 }), await newSession({ nowSec: 1000 })];
  assert.notEqual(a.idHex, b.idHex);
  assert.match(a.qr, /^hopmap-pair:v2\?id=[0-9a-f]{32}&vk=[\w-]{43}&s=[\w-]{22}&exp=1600$/);
  wipeSession(a);
  assert.ok(a.vkPriv.every((x) => x === 0) && a.s.every((x) => x === 0) && !a.qr);
});

test('P-256: both sides find the same secret', () => {
  const [a, b] = [p256Private(), p256Private()];
  assert.deepEqual([a.length, p256Public(a).length], [32, 65]);
  assert.deepEqual(p256Shared(a, p256Public(b)), p256Shared(b, p256Public(a)));
  assert.throws(() => p256Shared(a, Buffer.alloc(65, 4)));
});

test('encodings and digits', () => {
  assert.equal(b64u(Uint8Array.from([251, 255, 0])), '-_8A');
  assert.deepEqual([...unb64u('-_8A')], [251, 255, 0]);
  assert.equal(sixDigits([255, 255, 255, 255]), '967295');
  assert.equal(sixDigits([0, 0, 0, 7]), '000007');
});

test('a QR code is drawn', () => {
  const m = qrMatrix('lilypad://computer?v=1');
  assert.equal(m.length, m[0].length);
  assert.deepEqual(m[0].slice(0, 8), [true, true, true, true, true, true, true, false], 'the corner that cameras look for');
  assert.match(qrSvg('x'), /^<svg [^>]*viewBox="0 0 29 29"/);
});
