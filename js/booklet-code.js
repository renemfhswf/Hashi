/**
 * Heft-Code für das Rätselheft.
 *
 * Der Code beschreibt ein vollständiges Heft – Seed, Anzahl der Rätsel je
 * Schwierigkeitsstufe, Lösungsseiten und Spielregeln. Dadurch lässt sich ein
 * Heft allein über seinen Code wiederherstellen.
 *
 * Format: <seed>.<leicht><mittel><schwer><experte><Lösungen><Regeln>
 *
 *   K4F9-2QXZ.0A0C0500SR
 *   │        │││││││││││└─ R = mit Spielregeln, K = ohne
 *   │        ││││││││││└── S = mit Lösungen, N = ohne
 *   │        │││││││││└─── Experte (Basis 36, zweistellig)
 *   │        │││││││└──── Schwer
 *   │        │││││└───── Mittel
 *   │        │││└────── Leicht
 *   │        └────────── Trenner
 *   └─────────────────── Seed (8 Zeichen, z. B. K4F9-2QXZ)
 *
 * Alte Codes mit nur einer Stufe (`<seed>.<stufe><anzahl><S|N>`) werden
 * weiterhin gelesen. Seeds, die nicht dem Standardformat entsprechen (z. B.
 * aus alten Links), werden base64url-kodiert und mit «~» eingeleitet.
 */

const LEVELS = ['easy', 'medium', 'hard', 'expert'];
const CODE_TO_LEVEL = { E: 'easy', M: 'medium', H: 'hard', X: 'expert' };

const MAX_COUNT = 100;

const STANDARD_SEED = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;
const CODE_PATTERN = /^(.*)\.([0-9A-Z]{8})([SN])([RK])$/i;
const OLD_CODE_PATTERN = /^(.*)\.([EMHX])([0-9A-Z]{2})([SN])$/i;

/** Alle Stufen in der Reihenfolge, in der sie ins Heft kommen. */
export const BOOKLET_LEVELS = LEVELS;

/** Leeres Zählobjekt für alle Stufen. */
function emptyCounts() {
  return Object.fromEntries(LEVELS.map((level) => [level, 0]));
}

/** Kodiert den Seed für den Code (Standardformat bleibt lesbar). */
function encodeSeed(seed) {
  const text = String(seed ?? '');
  // Nur exakt grossgeschriebene Standard-Seeds bleiben lesbar. Bei allem
  // anderen – auch bei alten Kleinschreibungen – würde die Schreibweise
  // verloren gehen, deshalb wird es kodiert.
  if (STANDARD_SEED.test(text)) return text;

  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `~${base64}`;
}

/** Liest den Seed aus einem Code zurück. */
function decodeSeed(part) {
  if (!part.startsWith('~')) {
    const upper = part.toUpperCase();
    return STANDARD_SEED.test(upper) ? upper : null;
  }

  try {
    const base64 = part.slice(1).replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Nimmt die neue Zählweise oder die alte Einzelstufe entgegen.
 * @returns {Record<string, number>}
 */
function normalizeCounts({ counts, level, count }) {
  const out = emptyCounts();

  if (counts && typeof counts === 'object') {
    for (const id of LEVELS) {
      const n = Math.round(Number(counts[id] ?? 0));
      if (!Number.isFinite(n) || n < 0 || n > MAX_COUNT) {
        throw new Error(`Ungültige Anzahl für ${id}: ${counts[id]}`);
      }
      out[id] = n;
    }
  } else {
    if (!LEVELS.includes(level)) throw new Error(`Unbekannte Schwierigkeit: ${level}`);
    const n = Math.round(Number(count));
    if (!Number.isFinite(n) || n < 1 || n > MAX_COUNT) {
      throw new Error(`Ungültige Anzahl Rätsel: ${count}`);
    }
    out[level] = n;
  }

  const total = LEVELS.reduce((sum, id) => sum + out[id], 0);
  if (total < 1 || total > MAX_COUNT) {
    throw new Error(`Ungültige Gesamtzahl Rätsel: ${total}`);
  }
  return out;
}

/**
 * Baut den Heft-Code.
 *
 * @param {{seed:string, counts?:Record<string, number>, level?:string,
 *   count?:number, withSolutions?:boolean, withRules?:boolean}} booklet
 * @returns {string}
 */
export function makeBookletCode({
  seed,
  counts,
  level,
  count,
  withSolutions = true,
  withRules = false,
}) {
  if (seed == null || String(seed).length === 0) throw new Error('Ungültiger Seed');
  const normalized = normalizeCounts({ counts, level, count });

  const levelPart = LEVELS.map((id) =>
    normalized[id].toString(36).toUpperCase().padStart(2, '0'),
  ).join('');
  const flags = `${withSolutions ? 'S' : 'N'}${withRules ? 'R' : 'K'}`;
  return `${encodeSeed(seed)}.${levelPart}${flags}`;
}

/**
 * Liest einen Heft-Code.
 *
 * @param {string} input
 * @returns {{seed:string, counts:Record<string, number>,
 *   withSolutions:boolean, withRules:boolean}|null}
 */
export function parseBookletCode(input) {
  const text = String(input ?? '').trim();

  // Neues Format: vier Stufen + zwei Kennzeichen.
  const modern = CODE_PATTERN.exec(text);
  if (modern) {
    const seed = decodeSeed(modern[1]);
    if (!seed) return null;

    const raw = modern[2].toUpperCase();
    const counts = emptyCounts();
    for (let i = 0; i < LEVELS.length; i++) {
      const n = parseInt(raw.slice(i * 2, i * 2 + 2), 36);
      if (!Number.isFinite(n) || n < 0 || n > MAX_COUNT) return null;
      counts[LEVELS[i]] = n;
    }

    const total = LEVELS.reduce((sum, id) => sum + counts[id], 0);
    if (total < 1 || total > MAX_COUNT) return null;

    return {
      seed,
      counts,
      withSolutions: modern[3].toUpperCase() === 'S',
      withRules: modern[4].toUpperCase() === 'R',
    };
  }

  // Altes Format: genau eine Stufe. Regeln waren damals nicht vorgesehen.
  const old = OLD_CODE_PATTERN.exec(text);
  if (!old) return null;

  const seed = decodeSeed(old[1]);
  if (!seed) return null;

  const level = CODE_TO_LEVEL[old[2].toUpperCase()];
  if (!level) return null;

  const count = parseInt(old[3], 36);
  if (!Number.isFinite(count) || count < 1 || count > MAX_COUNT) return null;

  const counts = emptyCounts();
  counts[level] = count;
  return {
    seed,
    counts,
    withSolutions: old[4].toUpperCase() === 'S',
    withRules: false,
  };
}
