import assert from 'node:assert/strict';
import test from 'node:test';
import { makeSerialRunner, shareInFlight } from 'pond-desktop/once';
import { compareTexts, createTexts } from 'pond-desktop/texts';

test('texts in the language of the user', () => {
  const x = createTexts({ en: { hello: 'Hello {name}', only: 'Only here' }, fr: { hello: 'Bonjour {name}' } });
  assert.equal(x.use(['de', 'fr-CH', 'en']), 'fr');
  assert.deepEqual([x.t('hello', { name: 'Ada' }), x.t('hello'), x.t('only'), x.t('none'), x.dates()], ['Bonjour Ada', 'Bonjour {name}', 'Only here', 'none', 'fr-CH']);
  assert.deepEqual(x.all(), { hello: 'Bonjour {name}', only: 'Only here' });
  assert.equal(x.use(['de']), 'en');
  assert.equal(x.use(undefined), 'en');
  assert.equal(x.dates(), undefined);
});

test('catalogues are compared', () => {
  const faults = compareTexts({ en: { a: '{x}', b: 'b', d: 'd' }, fr: { a: '{y}', c: 'c', d: 'd' } });
  assert.deepEqual(faults.sort(), ['a: other placeholders in fr', 'b: not in fr', 'c: not in English']);
});

test('one run at a time, and one more when asked', async () => {
  let runs = 0;
  const run = makeSerialRunner(async () => {
    runs++;
    await new Promise((r) => { setTimeout(r, 5); });
  });
  const first = run();
  run({ ifIdle: true });
  run();
  run();
  await first;
  assert.equal(runs, 2);
  const again = makeSerialRunner(async () => { throw new Error('x'); });
  await assert.rejects(again());
  await assert.rejects(again(), 'free again after a failure');
});

test('the same work in flight is shared', async () => {
  const map = new Map();
  let n = 0;
  const work = async () => ++n;
  assert.deepEqual(await Promise.all([shareInFlight(map, 'a', work), shareInFlight(map, 'a', work)]), [1, 1]);
  assert.equal(await shareInFlight(map, 'a', work), 2);
});
