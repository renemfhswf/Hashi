import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { makeBookletCode, parseBookletCode } from '../js/booklet-code.js';

const counts = (easy = 0, medium = 0, hard = 0, expert = 0) => ({
  easy,
  medium,
  hard,
  expert,
});

describe('Heft-Code', () => {
  test('Standard-Seed ergibt einen lesbaren Code', () => {
    assert.equal(
      makeBookletCode({ seed: 'K4F9-2QXZ', level: 'medium', count: 8, withSolutions: true }),
      'K4F9-2QXZ.00080000SK',
    );
  });

  test('der Code lässt sich wieder vollständig lesen', () => {
    for (const level of ['easy', 'medium', 'hard', 'expert']) {
      for (const count of [1, 8, 20, 50, 100]) {
        for (const withSolutions of [true, false]) {
          for (const withRules of [true, false]) {
            const booklet = {
              seed: 'ABCD-EFGH',
              counts: { ...counts(), [level]: count },
              withSolutions,
              withRules,
            };
            assert.deepEqual(parseBookletCode(makeBookletCode(booklet)), booklet);
          }
        }
      }
    }
  });

  test('gemischte Schwierigkeiten bleiben erhalten', () => {
    const booklet = {
      seed: 'K4F9-2QXZ',
      counts: counts(10, 12, 5, 0),
      withSolutions: true,
      withRules: true,
    };
    const code = makeBookletCode(booklet);
    assert.equal(code, 'K4F9-2QXZ.0A0C0500SR');
    assert.deepEqual(parseBookletCode(code), booklet);
  });

  test('Kleinbuchstaben und Leerzeichen werden toleriert', () => {
    assert.deepEqual(parseBookletCode('  abcd-efgh.00080000sk  '), {
      seed: 'ABCD-EFGH',
      counts: counts(0, 8, 0, 0),
      withSolutions: true,
      withRules: false,
    });
  });

  test('alte Codes mit einer Stufe werden weiterhin gelesen', () => {
    assert.deepEqual(parseBookletCode('K4F9-2QXZ.M08S'), {
      seed: 'K4F9-2QXZ',
      counts: counts(0, 8, 0, 0),
      withSolutions: true,
      withRules: false,
    });
    assert.deepEqual(parseBookletCode('ABCD-EFGH.H14N'), {
      seed: 'ABCD-EFGH',
      counts: counts(0, 0, 40, 0),
      withSolutions: false,
      withRules: false,
    });
  });

  test('alte oder eigene Seeds werden kodiert und bleiben erhalten', () => {
    const booklet = {
      seed: 'Mein eigener Seed',
      counts: counts(0, 0, 20, 0),
      withSolutions: false,
      withRules: true,
    };
    const code = makeBookletCode(booklet);
    assert.match(code, /^~/);
    assert.deepEqual(parseBookletCode(code), booklet);
  });

  test('auch die Schreibweise eines Seeds bleibt erhalten', () => {
    const booklet = {
      seed: 'abcd-efgh',
      counts: counts(1, 0, 0, 0),
      withSolutions: true,
      withRules: false,
    };
    const code = makeBookletCode(booklet);
    assert.match(code, /^~/);
    assert.deepEqual(parseBookletCode(code), booklet);
  });

  test('ungültige Codes werden abgelehnt', () => {
    for (const code of [
      '',
      'K4F9-2QXZ',
      'K4F9-2QXZ.00080000S',
      'K4F9-2QXZ.00080000SKX',
      'K4F9-2QXZ.00000000SK',
      'K4F9-2QXZ.ZZZZZZZZSK',
      'K4F9-2QXZ.M08',
      'K4F9-2QXZ.M00S',
      'K4F9-2QXZ.MZZS',
    ]) {
      assert.equal(parseBookletCode(code), null, `Code "${code}" hätte abgelehnt werden müssen`);
    }
  });

  test('ungültige Heft-Daten lassen sich nicht kodieren', () => {
    assert.throws(() => makeBookletCode({ seed: 'ABCD-EFGH', level: 'unbekannt', count: 8 }));
    assert.throws(() => makeBookletCode({ seed: 'ABCD-EFGH', level: 'easy', count: 0 }));
    assert.throws(() => makeBookletCode({ seed: 'ABCD-EFGH', level: 'easy', count: 101 }));
    assert.throws(() => makeBookletCode({ seed: '', level: 'easy', count: 8 }));
    assert.throws(() => makeBookletCode({ seed: 'ABCD-EFGH', counts: counts() }));
    assert.throws(() =>
      makeBookletCode({ seed: 'ABCD-EFGH', counts: counts(30, 30, 30, 20) }),
    );
    assert.throws(() => makeBookletCode({ seed: 'ABCD-EFGH', counts: counts(-1, 8, 0, 0) }));
  });
});
