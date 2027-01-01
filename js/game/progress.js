/**
 * Player progression, kept on this device (localStorage): XP and levels,
 * coins, the Locker (cosmetic cloth / cue / table wood, looks only),
 * achievements, the daily challenge and the career.
 *
 * Pure data and bookkeeping: the controller reports what happened (a match
 * ended, a shot was potted, a daily try finished) and gets back what was
 * earned, so the HUD can show it.
 */
import { DRILLS } from './drills.js';
import { TRICKS, trickStars } from './tricks.js';
import { CUPS, cupById, newTournament, playRound, placeIndex } from './tournament.js';

const KEY = 'pool-sim-profile-v1';

// ------------------------------------------------------------------ levels
/** XP needed to go from level `l` to `l + 1`. */
export function xpForLevel(l) {
  return 200 + 150 * l;
}

/** {level, into, need} for a total amount of XP. */
export function levelFromXp(xp) {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (rest >= xpForLevel(level)) {
    rest -= xpForLevel(level);
    level++;
  }
  return { level, into: rest, need: xpForLevel(level) };
}

// ------------------------------------------------------------------ locker
// unlock: {type:'free'} | {type:'level', n} | {type:'coins', n} | {type:'streak', n} | {type:'career', n}
export const LOCKER = {
  cloth: [
    { id: 'green', name: 'Tournament green', color: '#093c25', sheen: '#2c7a52', swatch: '#1c6b47', unlock: { type: 'free' } },
    { id: 'blue', name: 'Electric blue', color: '#0a2a52', sheen: '#2c5a9a', swatch: '#1d4f8f', unlock: { type: 'level', n: 3 } },
    { id: 'burgundy', name: 'Burgundy', color: '#2c0a12', sheen: '#8a2c3a', swatch: '#7a1f2b', unlock: { type: 'coins', n: 800 } },
    { id: 'teal', name: 'Teal', color: '#0c3634', sheen: '#2f6f6a', swatch: '#2f6f6a', unlock: { type: 'streak', n: 7 } },
    { id: 'midnight', name: 'Midnight', color: '#111316', sheen: '#3a3f45', swatch: '#1b1b1d', unlock: { type: 'level', n: 10 } },
    { id: 'purple', name: 'Royal purple', color: '#28163f', sheen: '#5a3b8a', swatch: '#5a3b8a', unlock: { type: 'level', n: 14 } },
    { id: 'gold', name: 'Gold leaf', color: '#4a370f', sheen: '#b8862f', swatch: '#b8862f', unlock: { type: 'career', n: 3 } },
    { id: 'grey', name: 'Slate grey', color: '#23282b', sheen: '#5c666b', swatch: '#4b5458', unlock: { type: 'coins', n: 1500 } },
  ],
  cue: [
    { id: 'classic', name: 'Classic maple', forearm: [[14, 9, 7], [46, 28, 18]], swatch: 'linear-gradient(90deg,#2a160c 0 30%,#c9a45c 30% 33%,#d9bf8f 33%)', unlock: { type: 'free' } },
    { id: 'oak', name: 'Royal oak', forearm: [[52, 16, 9], [118, 44, 24]], swatch: 'linear-gradient(90deg,#5a1d0e 0 30%,#c9a45c 30% 33%,#d9bf8f 33%)', unlock: { type: 'level', n: 8 } },
    { id: 'ice', name: 'Ice', forearm: [[170, 182, 196], [232, 238, 244]], swatch: 'linear-gradient(90deg,#c9d4de 0 30%,#7aa7d8 30% 33%,#e6dcc6 33%)', unlock: { type: 'career', n: 2 } },
    { id: 'ruby', name: 'Ruby', forearm: [[64, 4, 14], [150, 18, 40]], swatch: 'linear-gradient(90deg,#7a0c22 0 30%,#c9a45c 30% 33%,#d9bf8f 33%)', unlock: { type: 'career', n: 1 } },
    { id: 'carbon', name: 'Carbon', forearm: [[6, 6, 8], [24, 24, 28]], swatch: 'linear-gradient(90deg,#0b0b0d 0 30%,#d4b06a 30% 33%,#d9bf8f 33%)', unlock: { type: 'level', n: 12 } },
  ],
  wood: [
    { id: 'walnut', name: 'Walnut', dark: [38, 22, 14], light: [84, 52, 32], swatch: '#5a3a22', unlock: { type: 'free' } },
    { id: 'oak', name: 'Light oak', dark: [88, 58, 30], light: [158, 118, 70], swatch: '#9c7444', unlock: { type: 'level', n: 5 } },
    { id: 'ebony', name: 'Ebony', dark: [12, 10, 9], light: [40, 32, 26], swatch: '#221a15', unlock: { type: 'coins', n: 1200 } },
    { id: 'cherry', name: 'Cherry', dark: [66, 22, 13], light: [138, 58, 34], swatch: '#7c3420', unlock: { type: 'career', n: 4 } },
  ],
};

// ------------------------------------------------------------------ career
// AI level: easy (Rookie) | medium (Pro) | hard (Legend)
export const CAREER = [
  {
    id: 'karachi',
    city: 'Karachi',
    venue: 'Saddar pool hall',
    reward: 'Ruby cue',
    opponents: [
      { id: 'k1', name: 'Bilal', nick: 'The Rookie', color: '#3d6f4f', game: 'eight', level: 'easy', raceTo: 1, prize: 60, xp: 60, tags: ['8-ball', 'learning'], blurb: 'Still learning the game. Misses the long ones.' },
      { id: 'k2', name: 'Sana', nick: 'Steady', color: '#2f6f6a', game: 'eight', level: 'easy', raceTo: 1, prize: 80, xp: 70, tags: ['8-ball', 'safe player'], blurb: 'Rarely takes a risk. Will leave you long.' },
      { id: 'k3', name: 'Kami', nick: 'Quick Kami', color: '#3d4f8f', game: 'nine', level: 'easy', raceTo: 1, prize: 90, xp: 80, tags: ['9-ball', 'fast'], blurb: 'Loves 9-ball and plays fast.' },
      { id: 'k4', name: 'Ustad Jamil', nick: 'Hall boss', color: '#6b2a2a', game: 'eight', level: 'medium', raceTo: 2, prize: 150, xp: 130, tags: ['8-ball', 'race to 2'], blurb: 'Runs this hall. Beat him to move on.', boss: true },
    ],
  },
  {
    id: 'lahore',
    city: 'Lahore',
    venue: 'Lahore club',
    reward: 'Ice cue',
    opponents: [
      { id: 'l1', name: 'Rafi', nick: 'The Hustler', color: '#8a4b2a', game: 'eight', level: 'medium', raceTo: 2, prize: 150, xp: 120, tags: ['8-ball', 'banks'], blurb: 'Loves bank shots and leaves you nothing easy.' },
      { id: 'l2', name: 'Zara', nick: 'Nine Queen', color: '#5a3b8a', game: 'nine', level: 'medium', raceTo: 2, prize: 160, xp: 130, tags: ['9-ball', 'combos'], blurb: 'Sees combinations nobody else does.' },
      { id: 'l3', name: 'Hamza', nick: 'Iron wrist', color: '#4b5458', game: 'eight', level: 'medium', raceTo: 2, prize: 170, xp: 140, tags: ['8-ball', 'power'], blurb: 'Breaks hard. Very hard.' },
      { id: 'l4', name: 'Ustad Kamal', nick: 'The Boss', color: '#6b2a6b', game: 'eight', level: 'medium', raceTo: 3, prize: 250, xp: 200, tags: ['8-ball', 'race to 3'], blurb: 'Thirty years at the table. Patient and precise.', boss: true },
    ],
  },
  {
    id: 'dubai',
    city: 'Dubai',
    venue: 'Marina lounge',
    reward: 'Gold leaf cloth',
    opponents: [
      { id: 'd1', name: 'Omar', nick: 'Silk', color: '#2c5a9a', game: 'eight', level: 'medium', raceTo: 2, prize: 200, xp: 160, tags: ['8-ball', 'position'], blurb: 'Always one shot ahead with the cue ball.' },
      { id: 'd2', name: 'Layla', nick: 'Diamond', color: '#9a2c6b', game: 'nine', level: 'hard', raceTo: 2, prize: 230, xp: 180, tags: ['9-ball', 'clean'], blurb: 'Clean, fast and accurate.' },
      { id: 'd3', name: 'Yusuf', nick: 'The Wall', color: '#5c4312', game: 'eight', level: 'hard', raceTo: 2, prize: 250, xp: 190, tags: ['8-ball', 'safeties'], blurb: 'Plays safe until you crack.' },
      { id: 'd4', name: 'Sheikh Rami', nick: 'Marina king', color: '#b8862f', game: 'nine', level: 'hard', raceTo: 3, prize: 350, xp: 260, tags: ['9-ball', 'race to 3'], blurb: 'Owns the lounge and most of the trophies.', boss: true },
    ],
  },
  {
    id: 'london',
    city: 'London',
    venue: 'Soho snooker club',
    reward: 'Cherry table',
    opponents: [
      { id: 'n1', name: 'Harry', nick: 'Pint', color: '#7c4a26', game: 'eight', level: 'hard', raceTo: 2, prize: 260, xp: 200, tags: ['8-ball', 'relaxed'], blurb: 'Plays like he has nowhere to be.' },
      { id: 'n2', name: 'Grace', nick: 'Ice', color: '#7aa7d8', game: 'nine', level: 'hard', raceTo: 2, prize: 280, xp: 210, tags: ['9-ball', 'cold'], blurb: 'Never shows a nerve.' },
      { id: 'n3', name: 'Ollie', nick: 'Rocket', color: '#d0141f', game: 'eight', level: 'hard', raceTo: 3, prize: 300, xp: 230, tags: ['8-ball', 'fast'], blurb: 'The fastest cue in Soho.' },
      { id: 'n4', name: 'Sir Edward', nick: 'The Professor', color: '#23282b', game: 'eight', level: 'hard', raceTo: 3, prize: 420, xp: 300, tags: ['8-ball', 'race to 3'], blurb: 'Knows every angle on the table.', boss: true },
    ],
  },
  {
    id: 'vegas',
    city: 'Las Vegas',
    venue: 'World final',
    reward: 'Champion',
    opponents: [
      { id: 'v1', name: 'Diego', nick: 'Showtime', color: '#ff6400', game: 'nine', level: 'hard', raceTo: 3, prize: 400, xp: 300, tags: ['9-ball', 'flashy'], blurb: 'Every shot is a show.' },
      { id: 'v2', name: 'Mei', nick: 'Precision', color: '#0b7a43', game: 'eight', level: 'hard', raceTo: 3, prize: 420, xp: 320, tags: ['8-ball', 'exact'], blurb: 'Misses about once a year.' },
      { id: 'v3', name: 'Jack', nick: 'All-in', color: '#1747c9', game: 'nine', level: 'hard', raceTo: 3, prize: 450, xp: 340, tags: ['9-ball', 'risky'], blurb: 'Goes for everything.' },
      { id: 'v4', name: 'The Champion', nick: 'World No. 1', color: '#c9a45c', game: 'eight', level: 'hard', raceTo: 4, prize: 800, xp: 500, tags: ['8-ball', 'race to 4'], blurb: 'Beat the best in the world.', boss: true },
    ],
  },
];

export function findOpponent(id) {
  for (let s = 0; s < CAREER.length; s++) {
    const i = CAREER[s].opponents.findIndex((o) => o.id === id);
    if (i >= 0) return { stage: CAREER[s], stageIndex: s, opp: CAREER[s].opponents[i], index: i };
  }
  return null;
}

// ------------------------------------------------------------- achievements
// coins: reward when unlocked
export const ACHIEVEMENTS = [
  { id: 'first_win', group: 'matches', name: 'First win', desc: 'Beat the AI once', coins: 50 },
  { id: 'beat_easy', group: 'matches', name: 'Rookie no more', desc: 'Beat AI · Rookie', coins: 50 },
  { id: 'beat_medium', group: 'matches', name: 'Pro killer', desc: 'Beat AI · Pro', coins: 100 },
  { id: 'beat_hard', group: 'matches', name: 'Legend slayer', desc: 'Beat AI · Legend', coins: 200 },
  { id: 'online_win', group: 'matches', name: 'Friendly fire', desc: 'Win an online match', coins: 100 },
  { id: 'no_foul_win', group: 'matches', name: 'Clean sheet', desc: 'Win a match without a foul', coins: 80 },
  { id: 'matches_10', group: 'matches', name: 'Regular', desc: 'Play 10 matches', goal: 10, counter: 'matches', coins: 60 },
  { id: 'matches_50', group: 'matches', name: 'Club member', desc: 'Play 50 matches', goal: 50, counter: 'matches', coins: 150 },
  { id: 'matches_100', group: 'matches', name: 'Centurion', desc: 'Play 100 matches', goal: 100, counter: 'matches', coins: 300 },
  { id: 'streak_3', group: 'matches', name: 'Hat-trick', desc: 'Win 3 matches in a row', goal: 3, counter: 'winStreak', coins: 80 },
  { id: 'streak_5', group: 'matches', name: 'Unstoppable', desc: 'Win 5 matches in a row', goal: 5, counter: 'winStreak', coins: 150 },
  { id: 'streak_10', group: 'matches', name: 'Untouchable', desc: 'Win 10 matches in a row', goal: 10, counter: 'winStreak', coins: 400 },
  { id: 'run_4', group: 'shots', name: 'On a roll', desc: 'Pot 4 balls in one turn', goal: 4, counter: 'bestRun', coins: 50 },
  { id: 'run_6', group: 'shots', name: 'Table runner', desc: 'Pot 6 balls in one turn', goal: 6, counter: 'bestRun', coins: 120 },
  { id: 'run_8', group: 'shots', name: 'Break and run', desc: 'Pot 8 balls in one turn', goal: 8, counter: 'bestRun', coins: 300 },
  { id: 'bank_10', group: 'shots', name: 'Bank teller', desc: 'Pot 10 bank shots', goal: 10, counter: 'banks', coins: 80 },
  { id: 'bank_25', group: 'shots', name: 'Bank master', desc: 'Pot 25 bank shots', goal: 25, counter: 'banks', coins: 200 },
  { id: 'combo_5', group: 'shots', name: 'Chain reaction', desc: 'Pot 5 combination shots', goal: 5, counter: 'combos', coins: 100 },
  { id: 'pots_100', group: 'shots', name: 'Pocket filler', desc: 'Pot 100 balls', goal: 100, counter: 'pots', coins: 80 },
  { id: 'pots_500', group: 'shots', name: 'Pocket master', desc: 'Pot 500 balls', goal: 500, counter: 'pots', coins: 250 },
  { id: 'golden_break', group: 'shots', name: 'Golden break', desc: 'Win 9-ball with the 9 on the break', coins: 300 },
  { id: 'nine_combo', group: 'shots', name: 'Combo king', desc: 'Win 9-ball with a combination on the 9', coins: 200 },
  { id: 'daily_first', group: 'daily', name: 'Daily player', desc: 'Finish a daily challenge', coins: 30 },
  { id: 'daily_perfect', group: 'daily', name: 'Perfect day', desc: 'Get 3 stars in a daily challenge', coins: 60 },
  { id: 'daily_3', group: 'daily', name: 'Warming up', desc: '3-day daily streak', goal: 3, counter: 'dailyStreak', coins: 60 },
  { id: 'daily_7', group: 'daily', name: 'On fire', desc: '7-day daily streak', goal: 7, counter: 'dailyStreak', coins: 150 },
  { id: 'daily_14', group: 'daily', name: 'Habit', desc: '14-day daily streak', goal: 14, counter: 'dailyStreak', coins: 300 },
  { id: 'daily_30', group: 'daily', name: 'Devoted', desc: '30-day daily streak', goal: 30, counter: 'dailyStreak', coins: 600 },
  { id: 'career_karachi', group: 'career', name: 'Karachi champion', desc: 'Clear Karachi', coins: 100 },
  { id: 'career_lahore', group: 'career', name: 'Lahore champion', desc: 'Clear Lahore', coins: 200 },
  { id: 'career_dubai', group: 'career', name: 'Dubai champion', desc: 'Clear Dubai', coins: 300 },
  { id: 'career_london', group: 'career', name: 'London champion', desc: 'Clear London', coins: 400 },
  { id: 'career_vegas', group: 'career', name: 'World champion', desc: 'Win the world final in Las Vegas', coins: 1000 },
  { id: 'level_5', group: 'career', name: 'Getting good', desc: 'Reach level 5', goal: 5, counter: 'level', coins: 80 },
  { id: 'level_10', group: 'career', name: 'Seasoned', desc: 'Reach level 10', goal: 10, counter: 'level', coins: 200 },
  { id: 'level_20', group: 'career', name: 'Veteran', desc: 'Reach level 20', goal: 20, counter: 'level', coins: 500 },
  { id: 'trick_1', group: 'arcade', name: 'Trickster', desc: 'Clear a trick shot', goal: 1, counter: 'tricksCleared', coins: 30 },
  { id: 'trick_10', group: 'arcade', name: 'Showman', desc: 'Clear 10 trick shots', goal: 10, counter: 'tricksCleared', coins: 150 },
  { id: 'trick_all', group: 'arcade', name: 'Magician', desc: 'Clear all 20 trick shots', goal: 20, counter: 'tricksCleared', coins: 400 },
  { id: 'trick_stars', group: 'arcade', name: 'Star collector', desc: 'Collect 45 trick-shot stars', goal: 45, counter: 'trickStars', coins: 300 },
  { id: 'speed_10', group: 'arcade', name: 'Quick hands', desc: 'Pot 10 balls in Speed Pool', goal: 10, counter: 'speedBest', coins: 60 },
  { id: 'speed_20', group: 'arcade', name: 'Speed demon', desc: 'Pot 20 balls in Speed Pool', goal: 20, counter: 'speedBest', coins: 200 },
  { id: 'fire_3', group: 'arcade', name: 'On fire', desc: 'Pot on 3 shots in a row in a match', goal: 3, counter: 'bestStreak', coins: 50 },
  { id: 'fire_5', group: 'arcade', name: 'Blazing', desc: 'Pot on 5 shots in a row in a match', goal: 5, counter: 'bestStreak', coins: 150 },
  { id: 'kick_pot', group: 'arcade', name: 'Kick it', desc: 'Pot a ball with a kick shot in a match', coins: 80 },
  { id: 'tourney_final', group: 'arcade', name: 'Finalist', desc: 'Reach a tournament final', coins: 60 },
  { id: 'tourney_win', group: 'arcade', name: 'Champion', desc: 'Win a tournament', coins: 150 },
  { id: 'tourney_masters', group: 'arcade', name: 'Master', desc: 'Win the Masters', coins: 500 },
  { id: 'tourney_5', group: 'arcade', name: 'Trophy cabinet', desc: 'Win 5 tournaments', goal: 5, counter: 'tourneyWins', coins: 300 },
  { id: 'spin_7', group: 'arcade', name: 'Lucky seven', desc: 'Spin the wheel on 7 days', goal: 7, counter: 'spins', coins: 100 },
];

// ------------------------------------------------------------------- daily
/** Every drill variation, in a fixed order: the daily shots cycle through these. */
function dailyPool() {
  const list = [];
  for (const d of DRILLS) {
    if (d.id === 'speed') continue; // pure pace drills make a dull daily
    d.variations.forEach((v, i) => list.push({ drillId: d.id, vIndex: i, name: d.name, variant: v.label || `#${i + 1}` }));
  }
  return list;
}

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dayNumber(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

/** Today's shot: the same for everyone on the same date. */
export function dailyFor(key = todayKey()) {
  const pool = dailyPool();
  // a fixed shuffle stride keeps neighbouring days from being the same drill
  const n = dayNumber(key);
  return { key, ...pool[(n * 7) % pool.length] };
}

export const DAILY_TRIES = 3;

// ------------------------------------------------------------------- store
function blank() {
  return {
    xp: 0,
    coins: 100,
    owned: { cloth: ['green'], cue: ['classic'], wood: ['walnut'] },
    equipped: { cloth: 'green', cue: 'classic', wood: 'walnut' },
    seen: { cloth: ['green'], cue: ['classic'], wood: ['walnut'] }, // to badge new items
    ach: {},
    counters: { matches: 0, wins: 0, winStreak: 0, bestRun: 0, banks: 0, combos: 0, pots: 0, bestStreak: 0, speedBest: 0, spins: 0 },
    tricks: {}, // level id → {stars, tries (attempts so far), best}
    speed: { best: 0, plays: 0 },
    spin: { last: null },
    backup: { last: null, snooze: null },
    tutorial: { done: false, offered: false },
    tourney: { current: null, trophies: {} }, // current bracket (or null) and cups won per cup id
    daily: { streak: 0, bestStreak: 0, last: null, days: {} },
    career: { beaten: {} },
  };
}

function merge(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  for (const k of Object.keys(base)) {
    const v = saved[k];
    if (v === undefined || v === null) continue;
    if (Array.isArray(base[k])) base[k] = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : base[k];
    else if (base[k] && typeof base[k] === 'object') {
      if (typeof v === 'object' && !Array.isArray(v)) {
        // free-form maps (ach, days, beaten) are copied as they are
        if (Object.keys(base[k]).length === 0) base[k] = { ...v };
        else base[k] = merge(base[k], v);
      }
    } else if (base[k] === null) {
      // nullable fields (daily.last, spin.last, tourney.current): keep a saved value
      if (typeof v === 'string' || typeof v === 'number' || (typeof v === 'object' && !Array.isArray(v))) base[k] = v;
    } else if (typeof v === typeof base[k]) base[k] = v;
  }
  return base;
}

let P = null;

export function profile() {
  if (P) return P;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    saved = null;
  }
  P = merge(blank(), saved);
  return P;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(P));
  } catch {
    /* storage full or blocked: keep progress for this session */
  }
}

// ----------------------------------------------------------- unlock checks
export function careerStagesCleared() {
  const p = profile();
  let n = 0;
  for (const s of CAREER) {
    if (s.opponents.every((o) => p.career.beaten[o.id])) n++;
    else break;
  }
  return n;
}

/** Is a Locker item available (owned, or its condition met)? Coins items must be bought. */
export function itemState(kind, item) {
  const p = profile();
  if (p.owned[kind].includes(item.id)) return { owned: true };
  const u = item.unlock;
  const lv = levelFromXp(p.xp).level;
  if (u.type === 'free') return { owned: true };
  if (u.type === 'level') return lv >= u.n ? { owned: true } : { locked: `Level ${u.n}` };
  if (u.type === 'streak') return p.daily.bestStreak >= u.n ? { owned: true } : { locked: `Daily streak ${u.n}` };
  if (u.type === 'career') return careerStagesCleared() >= u.n ? { owned: true } : { locked: `Career: ${CAREER[u.n - 1].city}` };
  if (u.type === 'coins') return { price: u.n, canBuy: p.coins >= u.n };
  return { locked: '?' };
}

/** Add items whose conditions are now met to `owned`; returns the newly unlocked items. */
function grantUnlocks() {
  const p = profile();
  const fresh = [];
  for (const kind of Object.keys(LOCKER)) {
    for (const item of LOCKER[kind]) {
      if (p.owned[kind].includes(item.id) || item.unlock.type === 'coins') continue;
      if (itemState(kind, item).owned) {
        p.owned[kind].push(item.id);
        fresh.push({ kind, item });
      }
    }
  }
  return fresh;
}

export function buyItem(kind, id) {
  const p = profile();
  const item = LOCKER[kind].find((i) => i.id === id);
  if (!item || p.owned[kind].includes(id) || item.unlock.type !== 'coins' || p.coins < item.unlock.n) return false;
  p.coins -= item.unlock.n;
  p.owned[kind].push(id);
  save();
  return true;
}

export function equipItem(kind, id) {
  const p = profile();
  if (!p.owned[kind].includes(id)) return false;
  p.equipped[kind] = id;
  markSeen(kind);
  save();
  return true;
}

export function equippedLook() {
  const p = profile();
  const pick = (kind) => LOCKER[kind].find((i) => i.id === p.equipped[kind]) || LOCKER[kind][0];
  return { cloth: pick('cloth'), cue: pick('cue'), wood: pick('wood') };
}

/** Owned items the player has not looked at yet (for the Locker badge). */
export function newItemCount() {
  const p = profile();
  let n = 0;
  for (const kind of Object.keys(LOCKER)) for (const id of p.owned[kind]) if (!p.seen[kind].includes(id)) n++;
  return n;
}

export function markSeen(kind) {
  const p = profile();
  p.seen[kind] = [...new Set([...p.seen[kind], ...p.owned[kind]])];
  save();
}

// ------------------------------------------------------------ achievements
function counterValue(c) {
  const p = profile();
  if (c === 'level') return levelFromXp(p.xp).level;
  if (c === 'dailyStreak') return p.daily.bestStreak;
  if (c === 'tricksCleared') return Object.values(p.tricks).filter((t) => t.stars > 0).length;
  if (c === 'tourneyWins') return Object.values(p.tourney.trophies).reduce((n, v) => n + v, 0);
  if (c === 'trickStars') return Object.values(p.tricks).reduce((n, t) => n + (t.stars || 0), 0);
  return p.counters[c] || 0;
}

export function achievementProgress(a) {
  const p = profile();
  if (p.ach[a.id]) return { done: true };
  if (a.goal) return { done: false, value: Math.min(a.goal, counterValue(a.counter)), goal: a.goal };
  return { done: false };
}

/** Unlock achievements whose goal is reached, plus any named in `extra`. Returns the new ones. */
function checkAchievements(extra = []) {
  const p = profile();
  const fresh = [];
  for (const a of ACHIEVEMENTS) {
    if (p.ach[a.id]) continue;
    const hit = extra.includes(a.id) || (a.goal && counterValue(a.counter) >= a.goal);
    if (hit) {
      p.ach[a.id] = Date.now();
      p.coins += a.coins;
      fresh.push(a);
    }
  }
  return fresh;
}

// ----------------------------------------------------------- earning XP
/** Add XP and coins; returns level-up info and anything that unlocked. */
function earn(xp, coins, extraAch = []) {
  const p = profile();
  const before = levelFromXp(p.xp).level;
  p.xp += Math.max(0, Math.round(xp));
  p.coins += Math.max(0, Math.round(coins));
  const after = levelFromXp(p.xp);
  const achievements = checkAchievements(extraAch);
  const unlocks = grantUnlocks();
  save();
  return { xp: Math.round(xp), coins: Math.round(coins), level: after, levelUp: after.level > before ? after.level : 0, unlocks, achievements };
}

/** A shot by the local player in a match: counts toward shot achievements. */
export function recordShotProgress({ pots, banks, combos }) {
  const p = profile();
  p.counters.pots += pots;
  p.counters.banks += banks;
  p.counters.combos += combos;
  const achievements = checkAchievements();
  if (achievements.length) save();
  return achievements;
}

export function recordRunProgress(run) {
  const p = profile();
  if (run > p.counters.bestRun) p.counters.bestRun = run;
  const achievements = checkAchievements();
  save();
  return achievements;
}

const LEVEL_MULT = { easy: 0.6, medium: 1, hard: 1.5 };

/**
 * A finished match (or career match) for the local player.
 * t: {kind:'ai'|'online'|'career', won, level, tally:{pots, bestRun, fouls, banks, combos}, game, reason, opp}
 * Returns {rows:[[label, xp]], ...earn result}.
 */
export function recordMatch(t) {
  const p = profile();
  p.counters.matches++;
  if (t.won) {
    p.counters.wins++;
    p.counters.winStreak++;
  } else p.counters.winStreak = 0;
  const mult = t.kind === 'online' ? 1.2 : t.kind === 'career' ? 1 : LEVEL_MULT[t.level] || 1;
  const rows = [];
  let xp = 0;
  let coins = 0;
  if (t.kind === 'career') {
    if (t.won) {
      rows.push([`Beat ${t.opp.name}`, t.opp.xp]);
      xp += t.opp.xp;
      coins += t.opp.prize;
    } else {
      rows.push(['Match played', 20]);
      xp += 20;
      coins += 10;
    }
  } else if (t.won) {
    const base = Math.round(50 * mult);
    rows.push(['Match won', base]);
    xp += base;
    coins += Math.round(40 * mult);
  } else {
    rows.push(['Match played', 15]);
    xp += 15;
    coins += 10;
  }
  const tally = t.tally || {};
  if (tally.pots) {
    rows.push([`${tally.pots} ball${tally.pots > 1 ? 's' : ''} potted`, tally.pots * 2]);
    xp += tally.pots * 2;
  }
  if (tally.bestRun >= 3) {
    rows.push([`Best run: ${tally.bestRun} balls`, tally.bestRun * 3]);
    xp += tally.bestRun * 3;
  }
  if (tally.banks) {
    rows.push([`${tally.banks} bank shot${tally.banks > 1 ? 's' : ''}`, tally.banks * 5]);
    xp += tally.banks * 5;
  }
  if (tally.combos) {
    rows.push([`${tally.combos} combination${tally.combos > 1 ? 's' : ''}`, tally.combos * 5]);
    xp += tally.combos * 5;
  }
  if (t.won && !tally.fouls) {
    rows.push(['No fouls', 15]);
    xp += 15;
  }
  const extra = [];
  if (t.won) {
    if (t.kind === 'ai' || t.kind === 'career') extra.push('first_win');
    if (t.kind === 'ai' && t.level) extra.push(`beat_${t.level}`);
    if (t.kind === 'online') extra.push('online_win');
    if (!tally.fouls) extra.push('no_foul_win');
    if (t.reason === '9-ball on the break!') extra.push('golden_break');
    if (t.reason === 'Combination on the 9!') extra.push('nine_combo');
  }
  if (t.kind === 'career' && t.won) {
    p.career.beaten[t.opp.id] = true;
    const f = findOpponent(t.opp.id);
    if (f && f.stage.opponents.every((o) => p.career.beaten[o.id])) extra.push(`career_${f.stage.id}`);
  }
  const res = earn(xp, coins, extra);
  return { rows, ...res };
}

// ------------------------------------------------------------- daily state
export function dailyState(key = todayKey()) {
  const p = profile();
  const day = p.daily.days[key] || { tries: 0, stars: 0, done: false };
  // a streak survives only if yesterday (or today) was completed
  let streak = p.daily.streak;
  if (p.daily.last && p.daily.last !== key && dayNumber(key) - dayNumber(p.daily.last) > 1) streak = 0;
  return { ...dailyFor(key), ...day, streak, bestStreak: p.daily.bestStreak, triesLeft: Math.max(0, DAILY_TRIES - day.tries) };
}

/** Last 7 days (oldest first) for the streak row: {key, label, done, stars, today}. */
export function dailyWeek(key = todayKey()) {
  const p = profile();
  const [y, m, d] = key.split('-').map(Number);
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date(y, m - 1, d - i);
    const k = todayKey(date);
    const day = p.daily.days[k];
    out.push({ key: k, label: 'SMTWTFS'[date.getDay()], done: !!(day && day.done), stars: day ? day.stars : 0, today: i === 0 });
  }
  return out;
}

/**
 * One daily try finished. success: the shot was made.
 * Stars: 3 on the first try, 2 on the second, 1 on the third.
 * Returns null while tries remain after a miss; otherwise the final result with rewards.
 */
export function recordDailyTry(success, key = todayKey()) {
  const p = profile();
  const day = p.daily.days[key] || { tries: 0, stars: 0, done: false };
  if (day.done) return { already: true, ...day };
  day.tries++;
  if (success) day.stars = Math.max(0, DAILY_TRIES + 1 - day.tries);
  const finished = success || day.tries >= DAILY_TRIES;
  p.daily.days[key] = day;
  if (!finished) {
    save();
    return null;
  }
  day.done = true;
  // streak: consecutive days with the daily finished
  const n = dayNumber(key);
  const prev = p.daily.last ? dayNumber(p.daily.last) : null;
  p.daily.streak = prev === n - 1 ? p.daily.streak + 1 : prev === n ? p.daily.streak : 1;
  p.daily.last = key;
  p.daily.bestStreak = Math.max(p.daily.bestStreak, p.daily.streak);
  // keep the log small
  const keys = Object.keys(p.daily.days).sort();
  while (keys.length > 60) delete p.daily.days[keys.shift()];
  const stars = day.stars;
  const xp = [10, 20, 40, 60][stars];
  const coins = [5, 10, 20, 30][stars] + 5 * Math.min(p.daily.streak, 10);
  const extra = ['daily_first'];
  if (stars === 3) extra.push('daily_perfect');
  const res = earn(xp, coins, extra);
  return { stars, tries: day.tries, streak: p.daily.streak, ...res };
}

// ------------------------------------------------------------ streaks
/**
 * A potting shot in a match kept the streak alive. streak: potting shots in
 * a row this turn (1 = first). Returns the bonus (coins only when counted:
 * against the AI, online or in the career) and anything that unlocked.
 * kinds: {banks, combos, kicks} of this shot.
 */
export function streakMultiplier(streak) {
  return streak >= 3 ? 3 : streak === 2 ? 2 : 1;
}

export function recordStreakShot({ streak, pots, banks = 0, combos = 0, kicks = 0, counted }) {
  const p = profile();
  if (streak > p.counters.bestStreak) p.counters.bestStreak = streak;
  const mult = streakMultiplier(streak);
  const base = pots * 2 + banks * 5 + combos * 5 + kicks * 8;
  const coins = counted ? base * mult : 0;
  const xp = counted ? Math.round(base * mult * 0.5) : 0;
  const extra = kicks ? ['kick_pot'] : [];
  const res = earn(xp, coins, extra);
  return { mult, ...res };
}

// ------------------------------------------------------------- tricks
export function trickState(id) {
  const p = profile();
  return p.tricks[id] || { stars: 0, tries: 0 };
}

/** Level index is open when it is the first or the one before has a star. */
export function trickOpen(index) {
  if (index <= 0) return true;
  return trickState(TRICKS[index - 1].id).stars > 0;
}

/**
 * One trick attempt. Stars come from the tries of the current run (reset
 * when the level is opened again): 1 try ★★★, 2–3 ★★, more ★.
 * New stars earn coins and XP; returns {stars, newStars, ...earn} on success, null on a miss.
 */
export function recordTrickTry(id, success, runTries) {
  const p = profile();
  const t = p.tricks[id] || { stars: 0, tries: 0 };
  t.tries++;
  p.tricks[id] = t;
  if (!success) {
    save();
    return null;
  }
  const stars = trickStars(runTries);
  const newStars = Math.max(0, stars - t.stars);
  const first = t.stars === 0;
  t.stars = Math.max(t.stars, stars);
  const coins = newStars * 15 + (first ? 10 : 0);
  const xp = newStars * 12 + (first ? 10 : 0);
  const res = earn(xp, coins);
  return { stars, newStars, first, ...res };
}

// -------------------------------------------------------------- speed
export const SPEED_SECONDS = 120;

/** A finished Speed Pool run: score = balls potted. */
export function recordSpeedRun(score) {
  const p = profile();
  const best = p.speed.best;
  p.speed.plays++;
  if (score > best) p.speed.best = score;
  p.counters.speedBest = p.speed.best;
  const res = earn(score * 4, score * 3);
  return { score, best: p.speed.best, newBest: score > best && score > 0, ...res };
}

// --------------------------------------------------------- spin wheel
// weight: relative chance. kind: coins | xp | item
export const WHEEL = [
  { label: '25', kind: 'coins', n: 25, weight: 24, color: '#1c6b47' },
  { label: '50', kind: 'coins', n: 50, weight: 20, color: '#7a1f2b' },
  { label: '+80 XP', kind: 'xp', n: 80, weight: 16, color: '#1d4f8f' },
  { label: '100', kind: 'coins', n: 100, weight: 14, color: '#5a3b8a' },
  { label: '75', kind: 'coins', n: 75, weight: 12, color: '#2f6f6a' },
  { label: '250', kind: 'coins', n: 250, weight: 6, color: '#b8862f' },
  { label: 'Mystery', kind: 'item', n: 0, weight: 5, color: '#1b1b1d' },
  { label: '500', kind: 'coins', n: 500, weight: 3, color: '#8a2c3a' },
];

export function spinState(key = todayKey()) {
  const p = profile();
  return { ready: p.spin.last !== key };
}

/**
 * Today's free spin. rnd: 0..1 (injectable for tests). Returns the segment
 * index and the reward; a Mystery prize is a Locker item you do not own yet
 * (coins if you own them all).
 */
export function doSpin(rnd = Math.random(), key = todayKey()) {
  const p = profile();
  if (p.spin.last === key) return null;
  const total = WHEEL.reduce((n, w) => n + w.weight, 0);
  let x = rnd * total;
  let index = 0;
  while (index < WHEEL.length - 1 && x >= WHEEL[index].weight) x -= WHEEL[index++].weight;
  const seg = WHEEL[index];
  p.spin.last = key;
  p.counters.spins++;
  let item = null;
  let coins = 0;
  let xp = 0;
  if (seg.kind === 'coins') coins = seg.n;
  else if (seg.kind === 'xp') xp = seg.n;
  else {
    const pool = [];
    for (const kind of Object.keys(LOCKER)) for (const it of LOCKER[kind]) if (!p.owned[kind].includes(it.id)) pool.push({ kind, item: it });
    if (pool.length) {
      item = pool[Math.floor(Math.random() * pool.length)];
      p.owned[item.kind].push(item.item.id);
    } else coins = 300;
  }
  const res = earn(xp, coins);
  return { index, seg, item, ...res };
}

// -------------------------------------------------------------- backup
export function markBackedUp() {
  const p = profile();
  p.backup.last = Date.now();
  p.backup.snooze = null;
  save();
}

const DAY = 86400000;

/** Progress worth keeping: past the first few games. */
export function progressWorthSaving() {
  const p = profile();
  const stars = Object.values(p.tricks).reduce((n, t) => n + (t.stars || 0), 0);
  return levelFromXp(p.xp).level >= 3 || p.coins >= 500 || stars >= 10 || p.counters.matches >= 5;
}

/**
 * Backup state for the reminder. stale: progress worth saving and no backup
 * in the last 3 weeks (the Profile button shows a dot). remind: stale and not
 * snoozed (the menu shows the reminder card).
 */
export function backupStatus(now = Date.now()) {
  const p = profile();
  const stale = progressWorthSaving() && (!p.backup.last || now - p.backup.last > 21 * DAY);
  const remind = stale && (!p.backup.snooze || now > p.backup.snooze);
  return { stale, remind, last: p.backup.last };
}

/** "Later" on the reminder: ask again in a week. */
export function snoozeBackupReminder(days = 7) {
  profile().backup.snooze = Date.now() + days * DAY;
  save();
}

// ------------------------------------------------------------ tutorial
export function tutorialState() {
  return profile().tutorial;
}

export function markTutorialOffered() {
  profile().tutorial.offered = true;
  save();
}

/** Tutorial finished: a one-time welcome reward. */
export function recordTutorialDone() {
  const p = profile();
  const first = !p.tutorial.done;
  p.tutorial.done = true;
  p.tutorial.offered = true;
  const res = earn(first ? 50 : 0, first ? 100 : 0);
  return { first, ...res };
}

// ----------------------------------------------------------- tournaments
/** A cup is open when it has no requirement or its required cup was won once. */
export function cupOpen(cupId) {
  const cup = cupById(cupId);
  if (!cup) return false;
  return !cup.unlock || (profile().tourney.trophies[cup.unlock] || 0) > 0;
}

export function tourneyState() {
  return profile().tourney.current;
}

export function trophies(cupId) {
  return profile().tourney.trophies[cupId] || 0;
}

/** Start a new bracket (replaces a finished one; an unfinished one must be left first). */
export function startTourney(cupId, playerName) {
  const p = profile();
  if (!cupOpen(cupId)) return null;
  const cur = p.tourney.current;
  if (cur && !cur.done) return cur;
  p.tourney.current = newTournament(cupId, playerName);
  save();
  return p.tourney.current;
}

/**
 * The player's tournament match ended. Fills in the bracket; at the end
 * pays the prize for the place reached. Returns playRound's result plus
 * {prize:{coins,xp}, ...earn} when the tournament finished.
 */
export function recordTourneyMatch(won) {
  const p = profile();
  const st = p.tourney.current;
  if (!st || st.done) return null;
  const res = playRound(st, won);
  if (!res.finished) {
    const extra = res.round === 1 && won ? ['tourney_final'] : [];
    const ach = extra.length ? checkAchievements(extra) : [];
    save();
    return { ...res, achievements: ach };
  }
  const cup = cupById(st.cup);
  const i = placeIndex(res.place);
  const extra = [];
  if (i >= 2) extra.push('tourney_final');
  if (res.place === 'champion') {
    p.tourney.trophies[cup.id] = (p.tourney.trophies[cup.id] || 0) + 1;
    extra.push('tourney_win');
    if (cup.id === 'masters') extra.push('tourney_masters');
  }
  const earned = earn(cup.xp[i], cup.prize[i], extra);
  return { ...res, prize: { coins: cup.prize[i], xp: cup.xp[i] }, ...earned };
}

/** Leave an unfinished tournament: counts as knocked out in the current round. */
export function abandonTourney() {
  const p = profile();
  const st = p.tourney.current;
  if (!st || st.done) return null;
  return recordTourneyMatch(false);
}

export { CUPS };

export function resetProgress() {
  P = blank();
  save();
}
