/**
 * Practice data kept in this browser only: drill attempt counts and the
 * player's saved table setups. Storage can be unavailable (private mode),
 * so every access falls back to in-memory data for the session.
 */

const STATS_KEY = 'pool-sim-drill-stats-v1';
const SETUPS_KEY = 'pool-sim-setups-v1';
const memory = {};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {
    /* fall through */
  }
  return memory[key] ?? fallback;
}

function write(key, value) {
  memory[key] = value;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* session only */
  }
}

// ---- drill stats: { [drillKey]: { attempts, made, streak, best } }
export function getStats() {
  return read(STATS_KEY, {});
}

export function statFor(key) {
  return getStats()[key] || { attempts: 0, made: 0, streak: 0, best: 0 };
}

export function recordAttempt(key, success) {
  const all = getStats();
  const s = all[key] || { attempts: 0, made: 0, streak: 0, best: 0 };
  s.attempts += 1;
  if (success) {
    s.made += 1;
    s.streak += 1;
    s.best = Math.max(s.best, s.streak);
  } else {
    s.streak = 0;
  }
  all[key] = s;
  write(STATS_KEY, all);
  return s;
}

export function resetStats(key = null) {
  if (!key) return write(STATS_KEY, {});
  const all = getStats();
  delete all[key];
  write(STATS_KEY, all);
}

// ---- saved setups: [{ id, name, created, cue:[x,y], balls:[{id,x,y}] }]
export function getSetups() {
  return read(SETUPS_KEY, []);
}

export function saveSetup(name, cue, balls) {
  const list = getSetups();
  const item = { id: `s${Date.now().toString(36)}`, name, created: new Date().toISOString(), cue, balls };
  list.unshift(item);
  write(SETUPS_KEY, list.slice(0, 50));
  return item;
}

export function deleteSetup(id) {
  write(
    SETUPS_KEY,
    getSetups().filter((s) => s.id !== id)
  );
}
