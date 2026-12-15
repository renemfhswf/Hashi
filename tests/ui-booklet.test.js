/**
 * Oberflächentests für das Rätselheft (`puzzlebook.html` + `js/booklet.js`).
 *
 * Wie bei den Spieltests läuft die echte Seite in einem kleinen DOM
 * (tests/helpers/dom.js). Geprüft wird, dass jeder Knopf verdrahtet ist und
 * wirklich etwas auslöst – und dass das Heft erst auf Klick entsteht.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { mountPage, makeEvent } from './helpers/dom.js';
import { makeBookletCode } from '../js/booklet-code.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Baut die Heftseite auf; Standard: ein leichtes Rätsel ohne vorgegebenen Code. */
const mount = (hash = '#d=easy&n=1') =>
  mountPage(path.join(ROOT, 'puzzlebook.html'), path.join(ROOT, 'js', 'booklet.js'), { hash });

const info = (doc) => doc.getElementById('bookletInfo');
const codeValue = (doc) => doc.getElementById('codeInput').value;
const counts = (easy = 0, medium = 0, hard = 0, expert = 0) => ({
  easy,
  medium,
  hard,
  expert,
});
const code = (seed, c, withSolutions = true, withRules = true) =>
  makeBookletCode({ seed, counts: c, withSolutions, withRules });

/** Setzt ein Zählfeld und löst das erwartete change-Ereignis aus. */
function setCount(doc, level, value) {
  const input = doc.querySelector(`#levelCounts input[data-level="${level}"]`);
  assert.ok(input, `kein Eingabefeld für ${level}`);
  input.value = String(value);
  input.dispatchEvent(makeEvent('change', input));
  return input;
}

/** Wartet, bis `check()` wahr wird (die Erzeugung läuft in mehreren Schritten). */
async function waitFor(check, timeout = 120000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('Zeitüberschreitung beim Warten');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('Beim Start ist die Vorschau leer – es wird nichts erzeugt', async () => {
  const { document, window } = await mount();

  const sheets = document.getElementById('sheets');
  assert.equal(sheets.querySelectorAll('.bogen').length, 0, 'beim Start wurde schon ein Heft erzeugt');
  assert.equal(sheets.querySelectorAll('.empty').length, 1, 'der Platzhalter fehlt');
  assert.equal(info(document).textContent, 'Bereit – bitte „Heft erzeugen" klicken.');
  assert.equal(document.getElementById('generateBtn').disabled, false);

  // Einstellungen aus dem Link sind übernommen: ein leichtes Rätsel.
  assert.equal(
    document.querySelector('#levelCounts input[data-level="easy"]').value,
    '1',
  );
  assert.equal(document.getElementById('countTotal').textContent, 'Gesamt: 1 Rätsel');

  // Vor der Erzeugung gibt es noch keinen Heft-Code – auch nicht in der Adresse.
  const codeInput = document.getElementById('codeInput');
  assert.equal(codeInput.value, '');
  assert.equal(codeInput.hasAttribute('readonly'), true);
  assert.equal(window.location.hash.includes('seed='), false, 'die Adresse enthält schon einen Seed');
  assert.match(window.location.hash, /(^#|&)e=1(&|$)/);
  assert.equal(document.getElementById('copyCodeBtn').disabled, true);
  assert.equal(document.getElementById('copyBtn').disabled, true);
  assert.equal(document.getElementById('printBtn').disabled, true, 'Drucken ist vor der Erzeugung aktiv');

  // Titel und Regeln sind standardmässig aktiv.
  assert.equal(document.getElementById('withRules').checked, true);
  assert.equal(document.getElementById('withSolutions').checked, true);

  // Die früheren Auswahlfelder gibt es nicht mehr.
  assert.equal(document.getElementById('perPage'), null, 'die Auswahl «Rätsel pro Seite» ist noch da');
  assert.equal(document.getElementById('difficulty'), null, 'die alte Stufen-Auswahl ist noch da');
  assert.equal(document.getElementById('countInput'), null, 'das alte Anzahl-Feld ist noch da');

  // Der Textblock «Inseln pro Rätsel» ist für die Bedienung nicht nötig.
  assert.equal(document.getElementById('islandsInfo'), null, 'der Textblock «Inseln pro Rätsel» ist noch da');
  assert.equal(document.body.textContent.includes('Inseln pro Rätsel'), false);
});

test('Jeder Knopf der Heftseite hat einen Klick-Handler', async () => {
  const { document } = await mount();

  const buttons = document.body.querySelectorAll('button');
  // Heft + Druck + Code + Link + Laden
  assert.equal(buttons.length, 5, `unerwartete Knopfzahl: ${buttons.length}`);

  for (const button of buttons) {
    const name = button.id || button.textContent.trim() || '?';
    assert.equal(button.hasListener('click'), true, `Knopf "${name}" hat keinen Klick-Handler`);
  }
});

test('Je Schwierigkeitsstufe lässt sich eine Anzahl eintragen', async () => {
  const { document, window } = await mount();

  const picker = document.getElementById('levelCounts');
  const inputs = picker.querySelectorAll('input[data-level]');
  assert.deepEqual(
    inputs.map((input) => input.dataset.level),
    ['easy', 'medium', 'hard', 'expert'],
  );

  setCount(document, 'easy', 12);
  setCount(document, 'medium', 8);
  setCount(document, 'hard', 5);

  assert.equal(document.getElementById('countTotal').textContent, 'Gesamt: 25 Rätsel');
  assert.match(window.location.hash, /(^#|&)e=12(&|$)/);
  assert.match(window.location.hash, /(^#|&)m=8(&|$)/);
  assert.match(window.location.hash, /(^#|&)h=5(&|$)/);

  // Nur Einstellungen: es wird bewusst noch kein Heft erzeugt.
  assert.equal(document.getElementById('sheets').querySelectorAll('.bogen').length, 0);
  assert.equal(document.getElementById('generateBtn').disabled, false);
});

test('Die Anzahl wird begrenzt und die Gesamtzahl bleibt bei höchstens 100', async () => {
  const { document, window } = await mount('#');

  // Standard: 8 mittlere Rätsel.
  assert.equal(
    document.querySelector('#levelCounts input[data-level="medium"]').value,
    '8',
  );

  setCount(document, 'medium', 0);
  const easy = setCount(document, 'easy', 5000);
  assert.equal(easy.value, '100', 'die Obergrenze wird nicht eingehalten');
  assert.equal(document.getElementById('countTotal').textContent, 'Gesamt: 100 Rätsel');

  // Mehr geht nicht mehr – die übrigen Stufen bleiben bei 0.
  const medium = setCount(document, 'medium', 5);
  assert.equal(medium.value, '0', 'die Gesamtzahl überschreitet 100');

  setCount(document, 'easy', 0);
  const negative = setCount(document, 'medium', -7);
  assert.equal(negative.value, '0', 'negative Werte werden nicht abgefangen');
  assert.match(window.location.hash, /(^#|&)e=0(&|$)/, 'der leere Zustand geht in der Adresse verloren');
});

test('Ein Link mit Heft-Code wird übernommen', async () => {
  const { document, window } = await mount('#seed=ABCD-EFGH&d=easy&n=1&sol=1');
  const expected = code('ABCD-EFGH', counts(1), true, true);

  assert.equal(codeValue(document), expected, 'der Code aus dem Link wird nicht angezeigt');
  assert.match(info(document).textContent, /Heft-Code aus dem Link übernommen/);
  assert.equal(document.getElementById('sheets').querySelectorAll('.bogen').length, 0);

  document.getElementById('generateBtn').click();
  await waitFor(() => !document.getElementById('generateBtn').disabled);

  assert.equal(codeValue(document), expected);
  assert.match(window.location.hash, /seed=ABCD-EFGH/);
});

test('Alte Links mit beliebigem Seed funktionieren weiter', async () => {
  const { document } = await mount('#seed=TEST&d=easy&n=1');
  const expected = code('TEST', counts(1), true, true);

  // Nicht standardisierte Seeds werden im Code kodiert, bleiben aber erhalten.
  assert.match(expected, /^~/);
  assert.equal(codeValue(document), expected);

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  assert.equal(codeValue(document), expected, 'der alte Seed ging beim Erzeugen verloren');
});

test('Ein Heft-Code lädt dasselbe Heft – inklusive gemischter Stufen', async () => {
  const { document, window } = await mount();
  const mixed = code('ABCD-EFGH', counts(2, 1, 0, 0), false, false);

  const input = document.getElementById('loadCodeInput');
  input.value = mixed;
  document.getElementById('loadBtn').click();

  const generateBtn = document.getElementById('generateBtn');
  await waitFor(() => !generateBtn.disabled);

  assert.equal(codeValue(document), mixed);
  assert.equal(document.querySelector('#levelCounts input[data-level="easy"]').value, '2');
  assert.equal(document.querySelector('#levelCounts input[data-level="medium"]').value, '1');
  assert.equal(document.getElementById('withSolutions').checked, false);
  assert.equal(document.getElementById('withRules').checked, false);
  assert.match(window.location.hash, /seed=ABCD-EFGH/);
  assert.match(info(document).textContent, /Code ABCD-EFGH\.02010000NK/);
});

test('Ein ungültiger Heft-Code wird abgelehnt', async () => {
  const { document } = await mount();

  const input = document.getElementById('loadCodeInput');
  input.value = 'KEIN-CODE';
  document.getElementById('loadBtn').click();

  assert.match(document.getElementById('loadInfo').textContent, /Ungültiger Heft-Code/);
  assert.equal(document.getElementById('sheets').querySelectorAll('.bogen').length, 0);
  assert.equal(document.getElementById('generateBtn').disabled, false);
});

test('«Heft erzeugen» baut A4-Bögen mit Titel, Faltmarke und Code', async () => {
  const { document, window } = await mount('#seed=ABCD-EFGH&d=easy&n=1&rules=0');

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();

  await waitFor(() => !generateBtn.disabled);

  const sheets = document.getElementById('sheets');
  const boegen = sheets.querySelectorAll('.bogen');
  assert.equal(boegen.length, 2, 'ein Bogen besteht aus Vorder- und Rückseite');
  assert.equal(boegen[0].dataset.side, 'front');
  assert.equal(boegen[1].dataset.side, 'back');

  // Zwei A5-Seiten pro Blattseite, also vier pro Bogen.
  assert.equal(boegen[0].querySelectorAll('.seite').length, 2);
  assert.equal(sheets.querySelectorAll('.seite').length, 4);

  // Die Faltlinie liegt als SVG im Bogen – geschnitten wird nicht mehr.
  assert.equal(sheets.querySelectorAll('.marken').length, 2);
  assert.equal(sheets.querySelectorAll('.marke--falt').length, 2);
  assert.equal(sheets.querySelectorAll('.marke--schnitt').length, 0, 'es gibt noch Schnittmarken');

  // Titelblatt und (hier abgeschaltete) Regelseite.
  assert.equal(sheets.querySelectorAll('.cover').length, 1);
  assert.equal(sheets.querySelector('.cover__title').textContent, 'Brücken-Rätsel');
  assert.equal(sheets.querySelectorAll('.regeln').length, 0);

  // Die Vorschau zeigt das Rätsel und seine Lösung.
  assert.equal(sheets.querySelectorAll('.mini').length, 2);

  const expected = code('ABCD-EFGH', counts(1), true, false);
  assert.equal(codeValue(document), expected);
  assert.equal(document.getElementById('copyCodeBtn').disabled, false);
  assert.equal(document.getElementById('copyBtn').disabled, false);
  assert.equal(document.getElementById('printBtn').disabled, false);

  const summary = info(document);
  assert.match(summary.textContent, /^1 Rätsel \(1 Leicht\)/);
  assert.match(summary.textContent, /gemessen Ø \d+\.\d{2} \([01]\/1 im Zielband\)/);
  assert.match(summary.textContent, /4 Seiten A5/);
  assert.match(summary.textContent, /1 A4-Bogen beidseitig/);
  assert.match(summary.textContent, new RegExp(`Code ${expected}`));

  assert.match(window.location.hash, /(^#|&)e=1(&|$)/);
  assert.equal(window.location.hash.includes('per='), false, 'die Adresse enthält noch «per»');
  assert.equal(generateBtn.textContent.includes('Heft erzeugen'), true);
});

test('Jedes neu erzeugte Heft erhält einen neuen Code', async () => {
  const { document } = await mount();

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);
  const first = codeValue(document);

  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);
  const second = codeValue(document);

  const pattern = /^[A-Z2-9]{4}-[A-Z2-9]{4}\.[0-9A-Z]{8}[SN][RK]$/;
  assert.match(first, pattern);
  assert.match(second, pattern);
  assert.notEqual(second, first, 'beim zweiten Erzeugen wurde derselbe Code vergeben');
});

test('«Drucken», «Code» und «Link» arbeiten nach der Erzeugung', async () => {
  const { document, window } = await mount('#seed=ABCD-EFGH&d=easy&n=1');

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  document.getElementById('printBtn').click();
  assert.equal(window.printCalls, 1, 'window.print wurde nicht aufgerufen');

  document.getElementById('copyCodeBtn').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(info(document).textContent, /Heft-Code .* kopiert/);

  document.getElementById('copyBtn').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(info(document).textContent, 'Link in die Zwischenablage kopiert.');
});

test('Die Bögen stehen in Heft-Reihenfolge – Titel zuerst', async () => {
  const { document } = await mount('#seed=ABCD-EFGH&d=easy&n=2&rules=1');

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  // Titel + Regeln + zwei Rätsel + zwei Lösungen = sechs Seiten auf zwei Bögen.
  const boegen = document.getElementById('sheets').querySelectorAll('.bogen');
  assert.equal(boegen.length, 4, 'zwei Bögen mit je Vorder- und Rückseite');

  const seiten = (bogen) =>
    bogen
      .querySelectorAll('.seite')
      .map((seite) => seite.querySelector('.seite__nr')?.textContent ?? null);
  assert.deepEqual(seiten(boegen[0]), [null, 'S. 1'], 'Vorderseite: leere Seite links, Titel rechts');
  assert.deepEqual(seiten(boegen[1]), ['S. 2', null], 'Rückseite: Regeln und leere Seite');
  assert.deepEqual(seiten(boegen[2]), ['S. 6', 'S. 3'], 'zweiter Bogen aussen');
  assert.deepEqual(seiten(boegen[3]), ['S. 4', 'S. 5'], 'zweiter Bogen innen');

  // Auf der Titelseite steht der Titel, auf Seite 2 die Regeln.
  assert.equal(boegen[0].querySelector('.cover__title')?.textContent, 'Brücken-Rätsel');
  assert.equal(boegen[1].querySelectorAll('.regeln').length, 1);
});

test('Gemischte Schwierigkeiten werden in der richtigen Reihenfolge erzeugt', async () => {
  const { document } = await mount('#seed=ABCD-EFGH&e=2&m=1&sol=0&rules=0');

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  // Die Reihenfolge zählt in Leserichtung, nicht in DOM-Reihenfolge der
  // Druckbögen: Seite 2 und 3 sind leicht, Seite 4 ist mittel.
  const seiten = document.getElementById('sheets').querySelectorAll('.seite');
  const eintraege = seiten
    .map((seite) => {
      const level = seite.querySelector('.mini')?.dataset.level;
      if (!level) return null;
      const text = seite.querySelector('.mini__level')?.textContent ?? '';
      return {
        no: Number(seite.querySelector('.seite__nr')?.textContent.replace(/\D/g, '') ?? 0),
        level,
        score: Number(text.match(/\(([\d.]+)\)/)?.[1] ?? 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.no - b.no);

  assert.equal(eintraege.length, 3);
  assert.deepEqual(eintraege.map((entry) => entry.level), ['easy', 'easy', 'medium']);

  // Im Heft steigt die gemessene Schwierigkeit von Seite zu Seite an.
  const scores = eintraege.map((entry) => entry.score);
  assert.deepEqual(
    scores,
    [...scores].sort((a, b) => a - b),
    'die Rätsel sind nicht aufsteigend nach Schwierigkeit sortiert',
  );
  assert.match(info(document).textContent, /2 Leicht · 1 Mittel/);
  assert.equal(codeValue(document), code('ABCD-EFGH', counts(2, 1, 0, 0), false, false));
});

test('Die Rätsel stehen aufsteigend nach gemessener Schwierigkeit', async () => {
  const { document } = await mount('#seed=K4F9-2QXZ&e=4&m=3&h=1&sol=0&rules=0');

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  const eintraege = [...document.querySelectorAll('.seite')]
    .map((seite) => {
      const label = seite.querySelector('.mini__level')?.textContent;
      if (!label) return null;
      return {
        no: Number(seite.querySelector('.seite__nr')?.textContent.replace(/\D/g, '') ?? 0),
        stufe: label.replace(/^\d+\s*·\s*/, '').replace(/\s*\(.*$/, ''),
        score: Number(label.match(/\(([\d.]+)\)/)?.[1] ?? 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.no - b.no);

  assert.equal(eintraege.length, 8);
  const scores = eintraege.map((entry) => entry.score);
  assert.deepEqual(
    scores,
    [...scores].sort((a, b) => a - b),
    'die gemessene Schwierigkeit steigt nicht durchgehend an',
  );

  const rang = { 'sehr leicht': 0, leicht: 1, mittel: 2, schwer: 3, 'sehr schwer': 4 };
  const raenge = eintraege.map((entry) => rang[entry.stufe]);
  assert.deepEqual(
    raenge,
    [...raenge].sort((a, b) => a - b),
    'die angezeigten Stufen laufen nicht aufsteigend',
  );
});

test('Ein Link ohne Lösungen reproduziert das Heft ohne Lösungsseiten', async () => {
  const { document, window } = await mount('#seed=ABCD-EFGH&d=easy&n=1&sol=0&rules=0');
  const expected = code('ABCD-EFGH', counts(1), false, false);

  assert.equal(document.getElementById('withSolutions').checked, false);
  assert.equal(codeValue(document), expected);

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  assert.equal(document.getElementById('sheets').querySelectorAll('.mini').length, 1);
  assert.match(window.location.hash, /sol=0/);
});

test('Der Heft-Code steht auch auf einer leeren letzten Seite', async () => {
  const { document } = await mount('#seed=ABCD-EFGH&d=easy&n=1&sol=0&rules=0');
  const expected = code('ABCD-EFGH', counts(1), false, false);

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  // Titel + Rätsel = zwei Seiten, aufgefüllt auf vier: Seite 4 ist leer.
  const footers = document.getElementById('sheets').querySelectorAll('.seite__code');
  assert.equal(footers.length, 1);
  assert.equal(footers[0].textContent, `Heft-Code: ${expected}`);

  const seite = footers[0].closest('.seite');
  assert.equal(seite.classList.contains('seite--leer'), true);
  assert.equal(footers[0].parentNode.className, 'seite__blank');

  // Die Rückseite liegt links auf der Vorderseite des ersten Bogens.
  const bogen = footers[0].closest('.bogen');
  assert.equal(bogen, document.querySelector('.bogen'));
  assert.equal(bogen.dataset.side, 'front');
  assert.equal(bogen.querySelectorAll('.seite')[0], seite);
});

test('Der Heft-Code steht als Fusszeile auf der letzten Inhaltsseite', async () => {
  const { document } = await mount('#seed=ABCD-EFGH&d=easy&n=2&sol=0&rules=1');
  const expected = code('ABCD-EFGH', counts(2), false, true);

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  // Titel + Regeln + zwei Rätsel ergeben genau vier Seiten.
  const footers = document.getElementById('sheets').querySelectorAll('.seite__code');
  assert.equal(footers.length, 1);
  assert.equal(footers[0].textContent, `Heft-Code: ${expected}`);

  const letzte = footers[0].closest('.seite');
  assert.equal(letzte.querySelector('.seite__nr').textContent, 'S. 4');
  assert.equal(letzte.querySelectorAll('.mini').length, 1);
  assert.equal(letzte.classList.contains('seite--leer'), false);

  const bogen = footers[0].closest('.bogen');
  assert.equal(bogen, document.querySelector('.bogen'));
  assert.equal(bogen.querySelectorAll('.seite')[0], letzte);
});

test('Lösungen und Regeln lassen sich abwählen und wieder anhängen', async () => {
  const { document } = await mount('#seed=ABCD-EFGH&d=easy&n=1');

  const generateBtn = document.getElementById('generateBtn');
  generateBtn.click();
  await waitFor(() => !generateBtn.disabled);

  const count = (selector) => document.getElementById('sheets').querySelectorAll(selector).length;
  const solutionsBox = document.getElementById('withSolutions');
  const rulesBox = document.getElementById('withRules');

  assert.equal(solutionsBox.checked, true, 'die Lösungen sind standardmässig angehängt');
  assert.equal(rulesBox.checked, true, 'die Regeln sind standardmässig dabei');
  assert.equal(count('.mini'), 2, 'Rätsel und Lösung sollten gesetzt sein');
  assert.equal(count('.cover'), 1);
  assert.equal(count('.regeln'), 1);
  assert.equal(info(document).textContent.includes('Lösungsseite'), true);
  assert.match(codeValue(document), /SR$/);

  solutionsBox.checked = false;
  solutionsBox.dispatchEvent(makeEvent('change', solutionsBox));
  assert.equal(count('.mini'), 1, 'die Lösungsseite wurde nicht entfernt');
  assert.equal(info(document).textContent.includes('Lösungsseite'), false);
  assert.match(codeValue(document), /NR$/);

  rulesBox.checked = false;
  rulesBox.dispatchEvent(makeEvent('change', rulesBox));
  assert.equal(count('.regeln'), 0, 'die Regelseite wurde nicht entfernt');
  assert.equal(count('.cover'), 1, 'der Titel muss bleiben');
  assert.match(codeValue(document), /NK$/);

  solutionsBox.checked = true;
  solutionsBox.dispatchEvent(makeEvent('change', solutionsBox));
  rulesBox.checked = true;
  rulesBox.dispatchEvent(makeEvent('change', rulesBox));
  assert.equal(count('.mini'), 2, 'die Lösungsseite kam nicht zurück');
  assert.equal(count('.regeln'), 1, 'die Regelseite kam nicht zurück');
  assert.match(codeValue(document), /SR$/);
});
