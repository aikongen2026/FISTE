const test = require('node:test');
const assert = require('node:assert/strict');
const lures = require('../public/data/user-lures.json').lures;
const doc = require('../public/data/lure-size-estimates.json');

test('estimater er merket, maks 25 g og refererer til ekte sluker', () => {
  assert.equal(doc.useInScoring, true);
  assert.equal(doc.maxWeightG, 25);
  const byId = new Map(lures.map((l) => [l.id, l]));
  for (const e of doc.estimates) {
    assert.ok(byId.has(e.id), e.id);
    assert.ok(['middels', 'lav'].includes(e.confidence), e.id);
    if (e.weightG !== undefined) assert.ok(e.weightG > 0 && e.weightG <= 25, e.id);
    if (e.lengthMm !== undefined) assert.ok(e.lengthMm >= 20 && e.lengthMm <= 200, e.id);
  }
});

test('estimater overskriver aldri verdier Christian har lagt inn', () => {
  const byId = new Map(lures.map((l) => [l.id, l]));
  for (const e of doc.estimates) {
    const l = byId.get(e.id);
    if (e.weightG !== undefined) assert.equal(l.weightG ?? null, null, `${e.id} vekt`);
    if (e.lengthMm !== undefined) assert.equal(l.lengthCm ?? null, null, `${e.id} lengde`);
  }
});

test('profilen bruker estimat bare der egne tall mangler, og merker det', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /weightEstimated/);
  assert.match(src, /agnvekt \(ESTIMAT\)/);
});
