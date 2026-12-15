/**
 * Rätselheft-Generator: erzeugt mehrere Hashi-Rätsel, setzt sie je auf eine
 * DIN-A5-Seite und ordnet diese als Heft auf DIN-A4-Bögen an (Vorder- und
 * Rückseite, einmal falten).
 */

import { generatePuzzle, DIFFICULTIES, DIFFICULTY_IDS, BOOKLET_FORMAT } from './generator.js';
import { buildBoard } from './board.js';
import { randomSeed } from './rng.js';
import { boardToSvgElement, boardToSvgElementWithSolution, SVG_VIEW_PAD } from './svg.js';
import { cellSizeMm, pagesOf } from './layout.js';
import { impose } from './impose.js';
import { LEVEL_BANDS, achievableRange, bucketFor, maxIslandsFor, CELLS_PER_ISLAND } from './difficulty.js';
import { CALIBRATION } from './data/difficulty.js';
import { makeBookletCode, parseBookletCode } from './booklet-code.js';

const $ = (id) => document.getElementById(id);

const ui = {
  levelCounts: $('levelCounts'),
  countTotal: $('countTotal'),
  codeInput: $('codeInput'),
  copyCodeBtn: $('copyCodeBtn'),
  copyBtn: $('copyBtn'),
  codeNote: $('codeNote'),
  loadCodeInput: $('loadCodeInput'),
  loadBtn: $('loadBtn'),
  loadInfo: $('loadInfo'),
  withSolutions: $('withSolutions'),
  withRules: $('withRules'),
  generateBtn: $('generateBtn'),
  printBtn: $('printBtn'),
  sheets: $('sheets'),
  info: $('bookletInfo'),
};

/** Höchstzahl an Rätseln pro Heft. */
const MAX_PUZZLES = 100;

/**
 * Maximale Rasterweite auf einer A5-Seite.
 *
 * Auf einer A5-Seite stehen 136 mm Breite zur Verfügung. Damit wird die
 * Rasterzelle selbst beim breitesten Heft-Raster (23 Spalten) rund 5,9 mm
 * breit – die Zahlen bleiben deutlich besser lesbar als im früheren
 * A6-Heft (dort rund 4,2 mm). Die Proberätsel beim Aushandeln der Inselzahl
 * bleiben auf 22 Spalten begrenzt.
 */
const MAX_COLS = 22;

/** Höchstzahl an Inseln je Rätsel im Heft. */
const MAX_ISLANDS = 100;

/** Untergrenze: weniger Inseln als das wäre kein Hashi-Rätsel mehr. */
const MIN_ISLANDS = 12;

/** Deutsche Bezeichnungen -> interne Kennungen (für Links). */
const LABEL_TO_ID = Object.fromEntries(
  Object.values(DIFFICULTIES).map((d) => [d.label.toLowerCase(), d.id]),
);

/** Kurze Schlüssel für die Rätselzahlen in der Adresse. */
const HASH_KEY = { easy: 'e', medium: 'm', hard: 'h', expert: 'x' };

const state = {
  // Gewünschte Anzahl Rätsel je Schwierigkeitsstufe. Ein Heft darf mehrere
  // Stufen mischen – die Reihenfolge im Heft ist leicht → mittel → schwer →
  // experte.
  counts: { easy: 0, medium: 8, hard: 0, expert: 0 },
  // Seed für die nächste Erzeugung. Er kommt aus einem Link oder einem
  // geladenen Heft-Code; null bedeutet: beim Erzeugen neu würfeln.
  seed: null,
  // Daten des zuletzt erzeugten (angezeigten) Hefts. Daraus entsteht der
  // Heft-Code, und damit bleibt der Code auch nach Einstellungsänderungen
  // eindeutig dem sichtbaren Heft zugeordnet.
  booklet: null,
  withSolutions: true,
  withRules: true,
  // Raster, nach dem die Zellgrösse im ganzen Heft berechnet wird. Es ist so
  // gross wie das grösste erzeugte Rätsel – dadurch sind alle Inseln im Heft
  // exakt gleich gross und jedes Rätsel passt auf eine A5-Seite.
  displayFormat: null,
  // Ausgehandelte Inselzahl je Stufe (die Stufen brauchen unterschiedliche
  // Dichten, deshalb wird pro Stufe neu verhandelt).
  islandsByLevel: Object.create(null),
  puzzles: [],
};

/* ------------------------------------------------------------------ *
 * Erzeugung
 * ------------------------------------------------------------------ */

/**
 * Obergrenze für die Inselzahl je Rätsel.
 *
 * Sie ergibt sich aus der Schwierigkeitsstufe: die Kalibrierung kennt je
 * Inselzahl den tatsächlich erreichbaren Schwierigkeitsbereich.
 */
function islandCount(level) {
  const max = maxIslandsFor(level, CALIBRATION) || 40;
  return Math.max(MIN_ISLANDS, Math.min(max, MAX_ISLANDS));
}

/**
 * Startwert für die Inselzahl: die stufentypische Dichte auf einer
 * A5-Seite. Dieser Wert trifft das Band erfahrungsgemäss zuverlässig.
 */
function densityIslands(level) {
  const cap = Math.floor(
    (MAX_COLS * MAX_COLS) / (CELLS_PER_ISLAND[level] || 10),
  );
  return Math.max(MIN_ISLANDS, Math.min(islandCount(level), cap));
}

/**
 * Handelt die Inselzahl für das ganze Heft aus.
 *
 * Gesucht ist die grösste Inselzahl, deren Rätsel auf einer A5-Seite
 * (höchstens `MAX_COLS` Spalten) das Band der Stufe noch zuverlässig
 * treffen. Ausgegangen wird von der Dichte-Schätzung; danach wird die
 * Zahl erhöht, solange der Median mehrerer Proberätsel im Band bleibt.
 *
 * Der Median ist nötig, weil die Messung je Rätsel streut: ein einzelner
 * Glückstreffer würde die Zahl nach oben ziehen und die übrigen Rätsel
 * des Hefts zu schwer machen. Zusätzlich bleibt ein Sicherheitsabstand
 * zum oberen Bandrand.
 *
 * @returns {number} Inselzahl je Rätsel
 */
function negotiateIslands(level) {
  const band = LEVEL_BANDS[level];
  // 20 % des Bandes bleiben als Puffer zum oberen Rand.
  const limit = band[1] - 0.2 * (band[1] - band[0]);

  const medianScore = (islands) => {
    const scores = [0, 1, 2]
      .map(
        (probe) =>
          generatePuzzle({
            difficulty: level,
            seed: `${state.seed}-probe-${probe}`,
            islands,
            format: BOOKLET_FORMAT,
            keep: 1,
            target: level,
            maxGridFactor: (MAX_COLS * MAX_COLS) / Math.max(1, islands),
          }).difficultyScore,
      )
      .sort((a, b) => a - b);
    return scores[1];
  };
  const passt = (islands) => {
    const score = medianScore(islands);
    return score >= band[0] && score <= limit;
  };

  let islands = densityIslands(level);

  // Zu hart für die Seite: so weit senken, bis es passt.
  for (let round = 0; round < 6; round++) {
    if (passt(islands)) break;
    const next = Math.max(MIN_ISLANDS, Math.round(islands * 0.92));
    if (next === islands) break;
    islands = next;
  }

  // Nach oben tasten: so viele Inseln wie möglich.
  const max = islandCount(level);
  for (let round = 0; round < 4; round++) {
    const next = Math.min(max, Math.round(islands * 1.1));
    if (next === islands) break;
    if (!passt(next)) break;
    islands = next;
  }

  return islands;
}

/**
 * Erzeugt ein einzelnes Rätsel.
 *
 * `level` ist die gewünschte Schwierigkeitsstufe. Der Generator
 * sucht dafür ein Raster, auf dem das Rätsel *gemessen* in das Band der
 * Stufe fällt. Die Inselzahl allein legt die Schwierigkeit nämlich nicht
 * fest – entscheidend ist die Dichte des Brettes.
 *
 * Das Raster des ersten Rätsels gilt danach für das ganze Heft: so
 * behalten alle Knoten exakt dieselbe Grösse.
 */
function makePuzzle(index, level) {
  const seed = `${state.seed}-${index + 1}`;
  // Die Inselzahl wird pro Stufe einmal ausgehandelt: jede Stufe braucht eine
  // andere Dichte, um ihr Zielband zu treffen.
  if (state.islandsByLevel[level] == null) {
    state.islandsByLevel[level] = negotiateIslands(level);
  }
  const islands = state.islandsByLevel[level];
  const options = {
    difficulty: level,
    seed,
    islands,
    format: BOOKLET_FORMAT,
    keep: 1,
    target: level,
    // Das Raster darf nicht so weit werden, dass die Seite unlesbar wird.
    maxGridFactor: (MAX_COLS * MAX_COLS) / Math.max(1, islands),
  };
  const puzzle = generatePuzzle(options);
  const board = buildBoard(
    puzzle.islands.map((isl) => ({ id: isl.id, r: isl.r, c: isl.c, num: isl.num })),
    puzzle.cols,
    puzzle.rows,
  );
  return { ...puzzle, board, seed };
}

/* ------------------------------------------------------------------ *
 * Darstellung
 * ------------------------------------------------------------------ */

/**
 * Erzeugt ein einzelnes Rätsel-Element (Mini-Version).
 *
 * Das Brett wird in echten Millimetern gezeichnet: dadurch bleiben
 * Inseln, Zahlen und Brücken auf der Seite immer gleich gross.
 */
function miniPuzzle(puzzle, index, { solution = false } = {}) {
  const article = document.createElement('article');
  article.className = 'mini';
  article.dataset.level = puzzle.difficulty;

  // Massgeblich ist das Heft-Raster (das grösste erzeugte Rätsel), nicht das
  // einzelne – dadurch haben alle Knoten im Heft exakt dieselbe Grösse.
  const cellMm = cellSizeMm(state.displayFormat ?? puzzle);
  const widthMm = (puzzle.cols + 2 * SVG_VIEW_PAD) * cellMm;
  const heightMm = (puzzle.rows + 2 * SVG_VIEW_PAD) * cellMm;

  const board = document.createElement('div');
  board.className = 'mini__board';
  // Die Knotengrösse richtet sich nach der Rasterzelle – so bleibt das
  // Heft bei jeder Rasterweite druckbar und einheitlich. Die Inseln sind
  // bewusst gross und die Ränder dünn: gedruckt zählt die Lesbarkeit der
  // Zahlen mehr als eine kräftige Kontur.
  const options = {
    cellMm,
    islandRadius: cellMm * 0.45,
    fontSize: cellMm * 0.52,
    bridgeWidth: cellMm * 0.08,
    bridgeOffset: cellMm * 0.09,
    islandStrokeWidth: cellMm * 0.03,
    // Hilfsraster: im Druck deutlich kräftiger als am Bildschirm, sonst
    // verschwindet die dünne Punktlinie im Papierweiß.
    gridColor: '#6b7280',
    gridOpacity: 0.7,
    gridWidth: cellMm * 0.035,
    gridDash: `${(cellMm * 0.09).toFixed(3)} ${(cellMm * 0.13).toFixed(3)}`,
    frameColor: '#374151',
    frameOpacity: 0.85,
    frameWidth: cellMm * 0.06,
  };
  const svg = solution
    ? // Bei Lösungsseiten werden die Inseln nicht durchgestrichen –
      // sonst wäre das Blatt überladen.
      boardToSvgElementWithSolution(puzzle.board, puzzle.solution, {
        ...options,
        markComplete: false,
      })
    : boardToSvgElement(puzzle.board, options);
  // Feste Grösse in Millimetern: der Browser skaliert das SVG nicht
  // mehr, dadurch bleibt 1 Benutzereinheit genau 1 mm.
  svg.style.width = `${widthMm.toFixed(2)}mm`;
  svg.style.height = `${heightMm.toFixed(2)}mm`;
  board.appendChild(svg);

  // Unter dem Rätsel stehen Nummer und gemessene Schwierigkeit. Der
  // Heft-Code steht einmal im Bedienfeld – nicht unter jedem Rätsel.
  // Bewusst keine Kopfzeile: dort stünde eine Seitenzahl, die irritiert.
  const foot = document.createElement('footer');
  foot.className = 'mini__foot';
  const label = document.createElement('span');
  label.className = 'mini__level';
  // Die angezeigte Stufe ist die *gemessene* – nicht die gewünschte.
  label.textContent = solution
    ? `${index + 1} · Lösung`
    : `${index + 1} · ${puzzle.difficultyText} (${puzzle.difficultyScore.toFixed(2)})`;
  foot.append(label);

  article.append(board, foot);
  return article;
}

/**
 * Baut die Titelseite.
 *
 * Der Titel ist bewusst exakt „Brücken-Rätsel". Darunter bleibt eine grosse
 * freie Fläche, die nach dem Druck von Hand ausgemalt werden kann.
 */
function buildCoverPage() {
  const wrap = document.createElement('div');
  wrap.className = 'cover';

  const kicker = document.createElement('p');
  kicker.className = 'cover__kicker';
  kicker.textContent = 'Hashi';

  const title = document.createElement('h1');
  title.className = 'cover__title';
  title.textContent = 'Brücken-Rätsel';

  const sub = document.createElement('p');
  sub.className = 'cover__sub';
  sub.textContent = 'Verbinde die Inseln – mit höchstens zwei Brücken.';

  const drawing = document.createElement('div');
  drawing.className = 'cover__drawing';

  wrap.append(kicker, title, sub, drawing);
  return wrap;
}

/** Baut die optionale Spielregel-Seite. */
function buildRulesPage() {
  const wrap = document.createElement('div');
  wrap.className = 'regeln';

  const title = document.createElement('h2');
  title.className = 'regeln__title';
  title.textContent = 'Spielregeln';

  const list = document.createElement('ol');
  list.className = 'regeln__list';
  const rules = [
    'Verbinde alle Inseln mit geraden Brücken – waagerecht oder senkrecht.',
    'Die Zahl in einer Insel sagt, wie viele Brücken dort ankommen.',
    'Zwischen zwei Inseln sind höchstens zwei Brücken erlaubt.',
    'Brücken dürfen sich nicht kreuzen und nicht über Inseln führen.',
    'Am Ende müssen alle Inseln über Brücken miteinander verbunden sein.',
  ];
  for (const text of rules) {
    const item = document.createElement('li');
    item.textContent = text;
    list.appendChild(item);
  }

  const tip = document.createElement('p');
  tip.className = 'regeln__tip';
  tip.textContent =
    'Tipp: Beginne bei Inseln mit 1 oder 8 – dort ist die Zahl der Brücken eindeutig.';

  wrap.append(title, list, tip);
  return wrap;
}

/**
 * Erzeugt eine A5-Seite mit dem übergebenen Rätsel.
 *
 * `page` ist ein Eintrag der Seitenliste (`{ no, kind, puzzles, solution,
 * firstIndex }`) oder `null` für eine leere Seite. `backCover` markiert die
 * Rückseite des Hefts (linke Hälfte des ersten Druckbogens). Dort steht der
 * Heft-Code als Fusszeile – weit genug vom Papierrand entfernt, damit ihn
 * auch Drucker mit größerem Rand zuverlässig mitdrucken.
 */
function buildPage(page, { backCover = false, code = '' } = {}) {
  const seite = document.createElement('div');
  seite.className = 'seite';

  /** Liefert den Heft-Code als Fusszeile – nur für die Rückseite. */
  const footer = () => {
    if (!backCover || !code) return null;
    const el = document.createElement('span');
    el.className = 'seite__code';
    el.textContent = `Heft-Code: ${code}`;
    return el;
  };

  if (!page) {
    seite.classList.add('seite--leer');
    // Eigener Innenbereich: Der Code steht hier im normalen Textfluss am
    // unteren Rand. Positionierte Elemente können je nach Drucker im nicht
    // bedruckbaren Rand verschwinden; Textfluss druckt zuverlässig.
    const inner = document.createElement('div');
    inner.className = 'seite__blank';
    const hint = document.createElement('span');
    hint.className = 'seite__leer';
    hint.textContent = 'leer';
    inner.appendChild(hint);
    const foot = footer();
    if (foot) inner.appendChild(foot);
    seite.appendChild(inner);
    return seite;
  }

  // Seitenzahl nur in der Bildschirmvorschau – im Druck stört sie.
  const nr = document.createElement('span');
  nr.className = 'seite__nr';
  nr.textContent = `S. ${page.no}`;
  seite.appendChild(nr);

  if (page.kind === 'cover') {
    seite.classList.add('seite--cover');
    seite.appendChild(buildCoverPage());
    return seite;
  }

  if (page.kind === 'rules') {
    seite.classList.add('seite--regeln');
    seite.appendChild(buildRulesPage());
    return seite;
  }

  const grid = document.createElement('div');
  grid.className = 'seite__grid';

  page.puzzles.forEach((puzzle, i) => {
    grid.appendChild(
      miniPuzzle(puzzle, page.firstIndex + i, { solution: page.solution }),
    );
  });

  seite.appendChild(grid);

  // Hat die Rückseite ausnahmsweise Inhalt, liegt der Code als Overlay im
  // geschützten unteren Randbereich darüber.
  const foot = footer();
  if (foot) seite.appendChild(foot);
  return seite;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Faltkante eines Bogens.
 *
 * Gestrichelt = falten. Gezeichnet wird in Bogenkoordinaten
 * (1 Einheit = 1 mm), damit die Linie unabhängig von der Papiergrösse exakt
 * in der Mitte liegt. Die Beschriftung liegt im Randbereich der Seiten,
 * damit sie kein Rätsel überdeckt.
 */
function foldMark() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'marken');
  svg.setAttribute('viewBox', '0 0 297 210');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');

  // Falte in der Bogenmitte: teilt den Bogen in zwei A5-Seiten.
  const fold = document.createElementNS(SVG_NS, 'line');
  fold.setAttribute('class', 'marke marke--falt');
  fold.setAttribute('x1', '148.5');
  fold.setAttribute('y1', '0');
  fold.setAttribute('x2', '148.5');
  fold.setAttribute('y2', '210');

  svg.append(fold);

  const foldText = document.createElement('span');
  foldText.className = 'marke__text marke__text--falt';
  foldText.textContent = 'falten';

  return [svg, foldText];
}

/**
 * Baut eine Bogenhälfte (Vorder- oder Rückseite) als A4-Querformat mit zwei
 * A5-Seiten in Heft-Reihenfolge.
 *
 * Die Rückseite des Hefts ist die linke Seite auf der Vorderseite des ersten
 * Bogens. Nur dort wird der Heft-Code als Fusszeile eingetragen.
 */
function buildSheetElement(sheet, side, { code } = {}) {
  const section = document.createElement('section');
  section.className = 'bogen';
  section.dataset.side = side;

  const label = document.createElement('p');
  label.className = 'bogen__label';
  label.textContent = `Bogen ${sheet.index + 1} · ${
    side === 'front' ? 'Vorderseite' : 'Rückseite'
  }`;

  const paper = document.createElement('div');
  paper.className = 'bogen__paper';
  paper.dataset.side = side;
  // Reihenfolge: links, rechts.
  const pages = sheet[side];
  for (let i = 0; i < pages.length; i++) {
    const backCover = sheet.index === 0 && side === 'front' && i === 0;
    paper.append(buildPage(pages[i], { backCover, code }));
  }
  paper.append(...foldMark());

  section.append(label, paper);
  return section;
}

/**
 * Seitenliste des Hefts in Leserichtung: Titel, optionale Regeln, die
 * Rätsel, danach die Lösungen. Jede Seite kennt ihre Nummer und den
 * Startindex der Rätsel.
 */
function bookletPages(pages) {
  const withSolutions = state.booklet?.withSolutions ?? state.withSolutions;
  const withRules = state.booklet?.withRules ?? state.withRules;
  const out = [];
  const add = (page) => out.push({ no: out.length + 1, ...page });

  add({ kind: 'cover' });
  if (withRules) add({ kind: 'rules' });

  let puzzleIndex = 0;
  for (const page of pages) {
    add({ kind: 'puzzle', puzzles: page, solution: false, firstIndex: puzzleIndex });
    puzzleIndex += page.length;
  }
  if (withSolutions) {
    puzzleIndex = 0;
    for (const page of pages) {
      add({ kind: 'solution', puzzles: page, solution: true, firstIndex: puzzleIndex });
      puzzleIndex += page.length;
    }
  }
  return out;
}

/** Daten, die der aktuell angezeigte bzw. als Nächstes geladene Code beschreibt. */
function pendingBooklet() {
  if (state.seed != null) {
    return {
      seed: state.seed,
      counts: { ...state.counts },
      withSolutions: state.withSolutions,
      withRules: state.withRules,
    };
  }
  return state.booklet;
}

/** Baut einen Code und fängt ungültige Altdaten ab. */
function codeFor(booklet) {
  if (!booklet) return '';
  try {
    return makeBookletCode(booklet);
  } catch {
    return '';
  }
}

function currentCode() {
  return codeFor(pendingBooklet());
}

/**
 * Zeigt den Code des angezeigten Hefts (oder des als Nächstes geladenen
 * Hefts) an und schaltet die Kopierknöpfe passend.
 */
function updateCodeDisplay() {
  const code = currentCode();
  ui.codeInput.value = code;
  const hasCode = Boolean(code);
  ui.copyCodeBtn.disabled = !hasCode;
  ui.copyBtn.disabled = !hasCode;

  if (state.seed != null) {
    ui.codeNote.textContent =
      'Aus Link oder Code übernommen – „Heft erzeugen“ lädt dieses Heft.';
  } else if (state.booklet) {
    ui.codeNote.textContent =
      'Gehört zum angezeigten Heft. Mit Code oder Link lässt es sich später wiederherstellen.';
  } else {
    ui.codeNote.textContent = 'Wird beim Erzeugen automatisch vergeben.';
  }
}

function render() {
  const puzzles = state.puzzles;
  const pages = pagesOf(puzzles);
  const list = bookletPages(pages);
  const { sheets, pageCount } = impose(list);
  const code = codeFor(state.booklet);

  // Immer Vorder- und Rückseite eines Bogens hintereinander: so kann der
  // Bogen im Duplexdruck direkt gewendet werden.
  const druckbogen = [];
  for (const sheet of sheets) {
    druckbogen.push(buildSheetElement(sheet, 'front', { code }));
    druckbogen.push(buildSheetElement(sheet, 'back', { code }));
  }

  ui.sheets.replaceChildren(...druckbogen);

  const blank = pageCount - list.length;

  ui.info.dataset.dirty = '';
  const avgDifficulty =
    puzzles.length > 0
      ? puzzles.reduce((sum, p) => sum + (p.difficultyScore ?? 0), 0) / puzzles.length
      : 0;
  // Für die Zusammenfassung zählt das angezeigte Heft – nicht eine
  // eventuell schon geänderte Einstellung.
  const shown = state.booklet;
  const shownCounts = shown?.counts ?? state.counts;
  const withSolutions = shown?.withSolutions ?? state.withSolutions;
  const withRules = shown?.withRules ?? state.withRules;
  const imBand = puzzles.filter((p) => {
    const band = LEVEL_BANDS[p.difficulty] ?? [0, 1];
    return p.difficultyScore >= band[0] && p.difficultyScore <= band[1];
  }).length;

  const islands = puzzles.map((p) => p.islands.length);
  const minIslands = islands.length ? Math.min(...islands) : 0;
  const maxIslands = islands.length ? Math.max(...islands) : 0;
  const inselText =
    minIslands === maxIslands ? `${minIslands} Inseln` : `${minIslands}–${maxIslands} Inseln`;

  // Ist eines der Ziele mit der ausgehandelten Inselzahl überhaupt
  // erreichbar? Entscheidend ist, ob sich die Bänder überschneiden.
  const shownIslands = shown?.islands ?? state.islandsByLevel;
  const hinweise = [];
  for (const id of DIFFICULTY_IDS) {
    if (!(shownCounts[id] > 0)) continue;
    const count = shownIslands[id];
    if (!count) continue;
    const range = achievableRange(CALIBRATION.buckets[bucketFor(count)]);
    const band = LEVEL_BANDS[id] ?? [0, 1];
    if (band[0] > range[1] || band[1] < range[0]) {
      hinweise.push(
        `„${DIFFICULTIES[id].label}" ist bei ${count} Inseln nicht erreichbar ` +
          `(möglich ist ${range[0].toFixed(2)}–${range[1].toFixed(2)})`,
      );
    }
  }
  const hinweis = hinweise.length ? ` · ${hinweise.join(' · ')}` : '';

  const teile = [
    `${puzzles.length} Rätsel (${breakdown(shownCounts)})`,
    inselText,
    `gemessen Ø ${avgDifficulty.toFixed(2)} (${imBand}/${puzzles.length} im Zielband)`,
    `${pages.length} ${pages.length === 1 ? 'Rätselseite' : 'Rätselseiten'}` +
      (withSolutions
        ? ` + ${pages.length} ${pages.length === 1 ? 'Lösungsseite' : 'Lösungsseiten'}`
        : '') +
      (withRules ? ' + Regeln' : '') +
      ' + Titel',
  ];
  if (blank) teile.push(`${blank} ${blank === 1 ? 'leere Seite' : 'leere Seiten'}`);
  teile.push(
    `${pageCount} Seiten A5`,
    `${sheets.length} ${sheets.length === 1 ? 'A4-Bogen' : 'A4-Bögen'} beidseitig`,
  );

  if (code) teile.push(`Code ${code}`);

  ui.info.textContent = teile.join(' · ') + hinweis;

  fitPreview();
}

/** Summe der Rätsel über alle Stufen. */
function totalOf(counts) {
  return DIFFICULTY_IDS.reduce((sum, id) => sum + (counts[id] ?? 0), 0);
}

/** Lesbare Aufschlüsselung, z. B. „10 Leicht · 12 Mittel". */
function breakdown(counts) {
  const parts = DIFFICULTY_IDS.filter((id) => (counts[id] ?? 0) > 0).map(
    (id) => `${counts[id]} ${DIFFICULTIES[id].label}`,
  );
  return parts.length ? parts.join(' · ') : 'keine';
}

/**
 * Skaliert die Vorschau so, dass ein A4-Bogen in die Spalte passt.
 *
 * Gedruckt wird immer in Originalgrösse – die Skalierung betrifft nur die
 * Bildschirmvorschau (sonst müsste man seitwärts scrollen).
 */
function fitPreview() {
  const width = ui.sheets.clientWidth;
  if (!width) return;
  // 297 mm (A4 quer) bei 96 dpi
  const paper = (297 * 96) / 25.4;
  const zoom = Math.min(1, (width - 4) / paper);
  ui.sheets.style.setProperty('--bogen-zoom', zoom.toFixed(3));
}

/* ------------------------------------------------------------------ *
 * Bedienung
 * ------------------------------------------------------------------ */

/** Schreibt die Zählwerte in die Eingabefelder und aktualisiert die Summe. */
function syncGroups() {
  for (const input of ui.levelCounts.querySelectorAll('input[data-level]')) {
    input.value = String(state.counts[input.dataset.level] ?? 0);
  }
  ui.countTotal.textContent = `Gesamt: ${totalOf(state.counts)} Rätsel`;
}

/** Sperrt die Einstellungen, solange ein Heft erzeugt wird. */
function setSettingsDisabled(disabled) {
  for (const input of ui.levelCounts.querySelectorAll('input[data-level]')) {
    input.disabled = disabled;
  }
  ui.withSolutions.disabled = disabled;
  ui.withRules.disabled = disabled;
}

function updateHash() {
  const data = pendingBooklet() ?? {
    seed: null,
    counts: state.counts,
    withSolutions: state.withSolutions,
    withRules: state.withRules,
  };
  const params = new URLSearchParams();
  if (data.seed) params.set('seed', data.seed);
  let wroteCount = false;
  for (const id of DIFFICULTY_IDS) {
    const n = data.counts?.[id] ?? 0;
    if (n > 0) {
      params.set(HASH_KEY[id], String(n));
      wroteCount = true;
    }
  }
  // Auch ein (vorübergehend) leeres Heft bleibt so in der Adresse erhalten.
  if (!wroteCount) params.set('e', '0');
  params.set('sol', data.withSolutions ? '1' : '0');
  params.set('rules', data.withRules ? '1' : '0');
  const hash = `#${params.toString()}`;
  if (window.location.hash !== hash) history.replaceState(null, '', hash);
}

function readHash() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const out = {};
  const seed = params.get('seed');
  if (seed) out.seed = seed;

  // Neues Format: eine Zahl je Stufe (e/m/h/x).
  const counts = { easy: 0, medium: 0, hard: 0, expert: 0 };
  let hasCounts = false;
  for (const id of DIFFICULTY_IDS) {
    const raw = params.get(HASH_KEY[id]);
    if (raw == null) continue;
    hasCounts = true;
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < 0) continue;
    counts[id] = Math.min(MAX_PUZZLES, n);
  }
  if (hasCounts) {
    out.counts = counts;
  } else {
    // Altes Format: eine einzelne Stufe plus Gesamtzahl.
    const n = Number(params.get('n'));
    const d = (params.get('d') || '').trim().toLowerCase();
    const level = DIFFICULTIES[d] ? d : LABEL_TO_ID[d];
    if (level && Number.isFinite(n) && n >= 1 && n <= MAX_PUZZLES) {
      out.counts = { ...counts, [level]: Math.round(n) };
    }
  }

  if (params.has('sol')) out.withSolutions = params.get('sol') === '1';
  if (params.has('rules')) out.withRules = params.get('rules') === '1';
  return out;
}

async function copyLink() {
  updateHash();
  try {
    await navigator.clipboard.writeText(window.location.href);
    ui.info.textContent = 'Link in die Zwischenablage kopiert.';
  } catch {
    ui.codeInput.select();
  }
}

async function copyCode() {
  const code = currentCode();
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    ui.info.textContent = `Heft-Code ${code} kopiert.`;
  } catch {
    ui.codeInput.select();
  }
}

/**
 * Lädt ein Heft aus einem Code. Der Code legt Seed, Rätselzahlen je Stufe,
 * Lösungsseiten und Spielregeln fest; danach wird das Heft direkt erzeugt.
 */
function loadCode() {
  if (ui.generateBtn.disabled) return;
  const parsed = parseBookletCode(ui.loadCodeInput.value);
  if (!parsed) {
    ui.loadInfo.textContent =
      'Ungültiger Heft-Code. Bitte den Code vollständig eingeben, z. B. K4F9-2QXZ.0A0C0500SR.';
    ui.loadInfo.dataset.tone = 'bad';
    return;
  }

  state.seed = parsed.seed;
  state.counts = { ...parsed.counts };
  state.withSolutions = parsed.withSolutions;
  state.withRules = parsed.withRules;

  ui.withSolutions.checked = state.withSolutions;
  ui.withRules.checked = state.withRules;
  syncGroups();
  updateCodeDisplay();
  updateHash();

  ui.loadInfo.textContent = 'Heft-Code erkannt – das Heft wird erzeugt.';
  ui.loadInfo.dataset.tone = 'ok';
  generate();
}

/**
 * Erzeugt das Heft. Die Arbeit wird auf mehrere Zeitschritte verteilt,
 * damit die Oberfläche bei 100 Rätseln nicht einfriert.
 */
function generate() {
  if (ui.generateBtn.disabled) return;

  // Ein vorhandener Seed (aus Link oder Code) wird übernommen. Sonst
  // entsteht hier der neue Seed für dieses Heft – der Code wird also erst
  // beim Erzeugen vergeben, nicht vorher verlangt.
  const seed = state.seed ?? randomSeed();
  // Die Einstellungen für dieses Heft werden beim Start festgehalten. So
  // beschreibt der erzeugte Code auch dann exakt das Heft, wenn während
  // der Erzeugung ein Schalter betätigt wird.
  const counts = { ...state.counts };
  const total = totalOf(counts);
  if (total < 1) {
    ui.info.textContent =
      'Bitte mindestens ein Rätsel wählen – die Summe aller Stufen ist 0.';
    ui.info.dataset.dirty = 'true';
    return;
  }

  state.seed = seed;
  state.displayFormat = null;
  state.islandsByLevel = Object.create(null);

  // Die Rätsel werden nach Stufe gruppiert erzeugt: leicht → mittel →
  // schwer → experte. Innerhalb einer Stufe bleibt die Reihenfolge stabil.
  const plan = [];
  for (const id of DIFFICULTY_IDS) {
    for (let i = 0; i < counts[id]; i++) plan.push(id);
  }

  const puzzles = [];
  let index = 0;

  ui.generateBtn.disabled = true;
  ui.loadBtn.disabled = true;
  setSettingsDisabled(true);
  ui.generateBtn.textContent = 'Wird erzeugt …';

  const step = () => {
    const end = Math.min(index + 8, total);
    try {
      for (; index < end; index++) puzzles.push(makePuzzle(index, plan[index]));
    } catch (error) {
      finish();
      ui.info.textContent = `Fehler bei der Erzeugung: ${error.message}`;
      return;
    }
    ui.generateBtn.textContent = `Wird erzeugt … ${index}/${total}`;
    if (index < total) {
      setTimeout(step, 0);
      return;
    }

    // Im Heft stehen die Rätsel aufsteigend nach ihrer gemessenen
    // Schwierigkeit. Die Stufenbänder sind zusammenhängend, dadurch ergibt
    // sich automatisch die Reihenfolge leicht → mittel → schwer → experte.
    puzzles.sort((a, b) => (a.difficultyScore ?? 0) - (b.difficultyScore ?? 0));

    // Zellgrösse nach dem grössten Rätsel: so bleiben alle Inseln gleich
    // gross und jedes Rätsel passt sicher auf die Seite.
    state.displayFormat = {
      cols: Math.max(...puzzles.map((p) => p.cols)),
      rows: Math.max(...puzzles.map((p) => p.rows)),
    };

    state.puzzles = puzzles;
    state.booklet = {
      seed,
      counts,
      withSolutions: state.withSolutions,
      withRules: state.withRules,
      islands: { ...state.islandsByLevel },
    };
    // Ab jetzt ist der Seed Teil des angezeigten Hefts; der nächste Klick
    // auf «Heft erzeugen» würfelt wieder einen neuen Code.
    state.seed = null;
    updateHash();
    updateCodeDisplay();
    ui.printBtn.disabled = false;
    render();
    finish();
  };

  const finish = () => {
    ui.generateBtn.disabled = false;
    ui.loadBtn.disabled = false;
    setSettingsDisabled(false);
    ui.generateBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg> Heft erzeugen';
  };

  step();
}

/* ------------------------------------------------------------------ *
 * Start
 * ------------------------------------------------------------------ */

function buildCountInputs() {
  for (const id of DIFFICULTY_IDS) {
    const cfg = DIFFICULTIES[id];
    const row = document.createElement('label');
    row.className = 'level-count';

    const name = document.createElement('span');
    name.className = 'level-count__label';
    name.textContent = cfg.label;

    const input = document.createElement('input');
    input.className = 'input level-count__input';
    input.type = 'number';
    input.min = '0';
    input.max = String(MAX_PUZZLES);
    input.step = '1';
    input.value = String(state.counts[id] ?? 0);
    input.dataset.level = id;
    input.setAttribute('aria-label', `Anzahl Rätsel ${cfg.label}`);
    input.title = `Gewünschte Anzahl Rätsel der Stufe ${cfg.label}`;
    input.addEventListener('change', () => setLevelCount(id, input.value));

    row.append(name, input);
    ui.levelCounts.appendChild(row);
  }
}

/**
 * Übernimmt eine eingegebene Anzahl und hält die Gesamtzahl im Rahmen.
 * Negative Werte werden zu 0, zu grosse Werte auf den freien Rest gekürzt.
 */
function setLevelCount(id, raw) {
  const others = totalOf(state.counts) - (state.counts[id] ?? 0);
  const value = Math.round(Number(raw));
  const max = Math.max(0, MAX_PUZZLES - others);
  const n = Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
  state.counts[id] = n;
  syncGroups();
  markDirty();
}

/** Merkt vor, dass die aktuelle Vorschau zu den Einstellungen veraltet ist. */
function markDirty() {
  // Solange noch kein Heft erzeugt wurde, zeigt die Adresse die gewählten
  // Einstellungen. Nach dem Erzeugen gehört sie zum angezeigten Heft.
  updateHash();
  updateCodeDisplay();
  if (!state.puzzles.length) return;
  ui.info.textContent =
    'Einstellungen geändert – bitte "Heft erzeugen" klicken. Dabei entsteht ein neuer Heft-Code.';
  ui.info.dataset.dirty = 'true';
}

function setupEvents() {
  ui.withSolutions.addEventListener('change', () => {
    state.withSolutions = ui.withSolutions.checked;
    // Lösungsseiten gehören zum angezeigten Heft: Der Code ändert sich
    // dadurch, der Seed bleibt gleich.
    if (state.booklet) state.booklet.withSolutions = state.withSolutions;
    if (state.puzzles.length) render();
    updateCodeDisplay();
    updateHash();
  });

  ui.withRules.addEventListener('change', () => {
    state.withRules = ui.withRules.checked;
    if (state.booklet) state.booklet.withRules = state.withRules;
    if (state.puzzles.length) render();
    updateCodeDisplay();
    updateHash();
  });

  ui.generateBtn.addEventListener('click', generate);
  ui.copyCodeBtn.addEventListener('click', copyCode);
  ui.copyBtn.addEventListener('click', copyLink);
  ui.loadBtn.addEventListener('click', loadCode);
  ui.loadCodeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      loadCode();
    }
  });
  ui.printBtn.addEventListener('click', () => window.print());
  window.addEventListener('resize', fitPreview);

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement) return;
    if (event.key.toLowerCase() === 'n' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      // «N» heißt: ein neues Heft, nicht das angezeigte erneut erzeugen.
      state.seed = null;
      generate();
    }
  });
}

function boot() {
  buildCountInputs();

  const fromHash = readHash();
  Object.assign(state, fromHash);
  ui.withSolutions.checked = state.withSolutions;
  ui.withRules.checked = state.withRules;

  setupEvents();
  syncGroups();
  updateCodeDisplay();
  updateHash();

  // Es wird bewusst nichts erzeugt: das Heft entsteht erst auf Klick
  // auf "Heft erzeugen".
  showEmptyState();
  if (fromHash.seed) {
    ui.info.textContent =
      'Heft-Code aus dem Link übernommen – bitte „Heft erzeugen" klicken.';
  }
}

/** Platzhalter, solange noch kein Heft erzeugt wurde. */
function showEmptyState() {
  const box = document.createElement('div');
  box.className = 'empty';
  box.innerHTML =
    '<p class="empty__title">Noch kein Heft erzeugt</p>' +
    '<p class="empty__text">Einstellungen wählen und auf <strong>„Heft erzeugen"</strong> klicken. ' +
    'Das Heft erhält automatisch einen Code, mit dem es sich später wiederherstellen lässt. ' +
    'Je nach Umfang dauert die Erzeugung einige Minuten.</p>';
  ui.sheets.replaceChildren(box);
  ui.info.textContent = 'Bereit – bitte „Heft erzeugen" klicken.';
  ui.info.dataset.dirty = '';
}

boot();
