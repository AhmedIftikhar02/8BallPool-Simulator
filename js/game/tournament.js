/**
 * Knockout tournament: eight players, three rounds. The player only ever
 * plays three single-frame matches (quarter-final, semi-final, final); the
 * other matches are decided instantly from the players' skill, so the
 * bracket fills in as the player goes.
 *
 * Pure data: the state is a plain object kept in the profile, so a
 * tournament survives a restart and is part of the backup code.
 */

export const ROUNDS = ['Quarter-final', 'Semi-final', 'Final'];
export const ROUND_SHORT = ['QF', 'SF', 'Final'];

// levels: AI level of the player's opponent in each round.
// prize / xp: knocked out in QF, SF, the final, or champion.
export const CUPS = [
  { id: 'club', name: 'Club Cup', blurb: 'Friday night at the club. A friendly start.', levels: ['easy', 'easy', 'medium'], skill: [0.3, 0.55], prize: [20, 60, 150, 400], xp: [20, 50, 100, 220], unlock: null, color: '#1c6b47' },
  { id: 'city', name: 'City Open', blurb: 'The best of the city halls. Pro players only.', levels: ['medium', 'medium', 'hard'], skill: [0.5, 0.78], prize: [30, 90, 220, 700], xp: [30, 70, 140, 320], unlock: 'club', color: '#1d4f8f' },
  { id: 'masters', name: 'Masters', blurb: 'Eight legends, one trophy.', levels: ['hard', 'hard', 'hard'], skill: [0.72, 0.95], prize: [50, 150, 350, 1200], xp: [40, 100, 200, 480], unlock: 'city', color: '#b8862f' },
];

const POOL = [
  ['Bilal', 'The Rookie'], ['Sana', 'Steady'], ['Kami', 'Quick Kami'], ['Rafi', 'The Hustler'], ['Zoya', 'Ice Queen'],
  ['Hamza', 'Long Pot'], ['Ayesha', 'The Surgeon'], ['Danish', 'Safety First'], ['Omar', 'Big Break'], ['Hina', 'Smooth'],
  ['Faraz', 'The Wall'], ['Mehak', 'Spin Doctor'], ['Usman', 'No Mercy'], ['Iqra', 'Cool Hand'], ['Saad', 'Bank Shot'],
  ['Noor', 'The Natural'], ['Taha', 'Cannon'], ['Laiba', 'Precision'], ['Zain', 'The Shark'], ['Maria', 'Dead Stroke'],
];
const COLORS = ['#3d6f4f', '#2f6f6a', '#3d4f8f', '#8a4b2a', '#5a3b8a', '#6b2a2a', '#7a1f2b', '#1d4f8f', '#4b5458', '#9c7444'];

export function cupById(id) {
  return CUPS.find((c) => c.id === id) || null;
}

/** A new bracket for `cupId`; seat 0 is the player. rnd is injectable for tests. */
export function newTournament(cupId, playerName, rnd = Math.random) {
  const cup = cupById(cupId);
  const names = POOL.slice();
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  const players = [{ name: playerName || 'You', nick: 'You', you: true, skill: 0.6, color: '#b48d45' }];
  for (let i = 0; i < 7; i++) {
    const [name, nick] = names[i];
    const skill = cup.skill[0] + (cup.skill[1] - cup.skill[0]) * rnd();
    players.push({ name, nick, skill: Math.round(skill * 100) / 100, color: COLORS[i % COLORS.length] });
  }
  return { cup: cupId, players, round: 0, winners: [[], [], []], out: false, done: false, started: Date.now() };
}

/** Seat pairs of round r ([[a, b], ...]) from the earlier winners. */
export function pairs(state, r) {
  if (r === 0) return [[0, 1], [2, 3], [4, 5], [6, 7]];
  const prev = state.winners[r - 1];
  const out = [];
  for (let i = 0; i < prev.length; i += 2) out.push([prev[i], prev[i + 1]]);
  return out;
}

/** The player's opponent this round (null when out or finished). */
export function opponentSeat(state) {
  if (state.out || state.done) return null;
  const p = pairs(state, state.round).find((x) => x.includes(0));
  return p ? (p[0] === 0 ? p[1] : p[0]) : null;
}

function decide(state, a, b, rnd) {
  const sa = state.players[a].skill;
  const sb = state.players[b].skill;
  // stronger player wins more often, never always
  const pa = 0.5 + (sa - sb) * 0.9;
  return rnd() < Math.min(0.9, Math.max(0.1, pa)) ? a : b;
}

/**
 * The player's match of this round is over. Fills in the round (the other
 * matches decided by skill), moves on, and when the player is out plays the
 * rest of the bracket so the champion is known.
 * Returns {state, won, round, finished, champion, place}
 *   place: 'qf' | 'sf' | 'runner-up' | 'champion' when finished.
 */
export function playRound(state, youWon, rnd = Math.random) {
  const r = state.round;
  const winners = pairs(state, r).map(([a, b]) => (a === 0 || b === 0 ? (youWon ? 0 : a === 0 ? b : a) : decide(state, a, b, rnd)));
  state.winners[r] = winners;
  let finished = false;
  let place = null;
  if (!youWon) {
    state.out = true;
    place = ['qf', 'sf', 'runner-up'][r];
    for (let k = r + 1; k < 3; k++) state.winners[k] = pairs(state, k).map(([a, b]) => decide(state, a, b, rnd));
    finished = true;
  } else if (r === 2) {
    place = 'champion';
    finished = true;
  }
  if (finished) {
    state.done = true;
    state.round = 3;
  } else state.round = r + 1;
  const champion = state.done ? state.winners[2][0] : null;
  return { state, won: youWon, round: r, finished, champion, place };
}

/** Reward index for a final place: knocked out in QF / SF / final, or champion. */
export function placeIndex(place) {
  return { qf: 0, sf: 1, 'runner-up': 2, champion: 3 }[place];
}
