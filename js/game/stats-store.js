/**
 * Player statistics, kept on this device (localStorage).
 * Shots and games are counted for the local player only, i.e. in matches
 * against the AI and online. A same-device 2-player match only counts as a
 * game played (there is no way to tell which player is "you").
 */
const KEY = 'pool-sim-stats-v1';

function blank() {
  const wl = () => ({ played: 0, won: 0 });
  return {
    ai: { easy: wl(), medium: wl(), hard: wl() },
    online: wl(),
    local: { played: 0 },
    byGame: { eight: wl(), nine: wl() },
    shots: 0,
    pots: 0,
    fouls: 0,
    bestRun: 0,
    breaks: 0,
    breakPots: 0,
    streak: 0,
    bestStreak: 0,
    since: Date.now(),
  };
}

/** Deep-merge saved data over a blank record, so old or damaged data never breaks the page. */
function merge(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  for (const k of Object.keys(base)) {
    const v = saved[k];
    if (base[k] && typeof base[k] === 'object') base[k] = merge(base[k], v);
    else if (typeof v === 'number' && isFinite(v) && v >= 0) base[k] = v;
  }
  return base;
}

let cache = null;

export function getStats() {
  if (cache) return cache;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    saved = null;
  }
  cache = merge(blank(), saved);
  return cache;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full or blocked: keep the numbers for this session */
  }
}

/** One judged shot by the local player. */
export function recordShot({ pots, foul, isBreak }) {
  const s = getStats();
  s.shots++;
  s.pots += pots;
  if (foul) s.fouls++;
  if (isBreak) {
    s.breaks++;
    s.breakPots += pots;
  }
  save();
}

/** A turn of the local player ended after `run` balls pocketed in a row. */
export function recordRun(run) {
  const s = getStats();
  if (run > s.bestRun) {
    s.bestRun = run;
    save();
  }
}

/**
 * A finished game. kind: 'ai' | 'online' | 'local'; won: whether the local
 * player won (ignored for 'local'); level: AI level; game: 'eight' | 'nine'.
 */
export function recordGame({ kind, won, level, game }) {
  const s = getStats();
  if (kind === 'local') {
    s.local.played++;
    save();
    return;
  }
  const bucket = kind === 'ai' ? s.ai[level] || s.ai.medium : s.online;
  bucket.played++;
  const g = s.byGame[game] || s.byGame.eight;
  g.played++;
  if (won) {
    bucket.won++;
    g.won++;
    s.streak++;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
  } else s.streak = 0;
  save();
}

export function resetStats() {
  cache = blank();
  save();
}
