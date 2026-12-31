// How the programs take the library: from CommonJS, and bundled for a page.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { build } from 'esbuild';

test('CommonJS can require it', () => {
  const require = createRequire(import.meta.url);
  for (const part of ['dav', 'login', 'secrets', 'shell', 'files', 'bytes', 'x25519', 'p256', 'hopmap-pairing', 'qr', 'texts', 'once', 'testing']) {
    assert.ok(Object.keys(require(`pond-desktop/${part}`)).length, part);
  }
});

test('a page can have what needs no Node', async () => {
  const contents = ['bytes', 'x25519', 'hopmap-pairing', 'qr', 'texts', 'once'].map((p, i) => `import * as m${i} from 'pond-desktop/${p}'; globalThis.m${i} = m${i};`).join('\n');
  const { outputFiles } = await build({ stdin: { contents, resolveDir: import.meta.dirname }, bundle: true, write: false, platform: 'browser', format: 'iife', logLevel: 'silent' });
  assert.ok(outputFiles[0].text.length > 10_000);
});
