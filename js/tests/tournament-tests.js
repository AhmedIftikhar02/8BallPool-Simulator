import { CUPS, newTournament, playRound, opponentSeat, pairs } from '../game/tournament.js';

/** Knockout bracket: the player plays at most three matches and the bracket always completes. */

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function check(name, fn) {
  return {
    name,
    run() {
      const msg = fn();
      return msg ? { pass: false, detail: msg } : { pass: true, detail: 'ok' };
    },
  };
}

export const tournamentTests = [
  check('8 players, player in seat 0, opponents distinct', () => {
    const st = newTournament('club', 'Tester', seeded(1));
    if (st.players.length !== 8) return `${st.players.length} players`;
    if (!st.players[0].you || st.players[0].name !== 'Tester') return 'seat 0 is not the player';
    const names = new Set(st.players.map((p) => p.name));
    if (names.size !== 8) return 'duplicate names';
    return null;
  }),
  check('Winning every match = exactly 3 matches and the trophy', () => {
    for (const cup of CUPS) {
      const st = newTournament(cup.id, 'Tester', seeded(7));
      let played = 0;
      let res = null;
      while (opponentSeat(st) !== null) {
        played++;
        res = playRound(st, true, seeded(played));
      }
      if (played !== 3) return `${cup.id}: played ${played}`;
      if (!res.finished || res.place !== 'champion' || res.champion !== 0) return `${cup.id}: not champion`;
    }
    return null;
  }),
  check('Losing in any round ends it and the bracket still crowns a champion', () => {
    for (let lose = 0; lose < 3; lose++) {
      const st = newTournament('city', 'Tester', seeded(11 + lose));
      let res = null;
      for (let r = 0; r <= lose; r++) res = playRound(st, r < lose, seeded(100 + r));
      if (!res.finished || !st.done) return `lost in round ${lose}: not finished`;
      if (res.place !== ['qf', 'sf', 'runner-up'][lose]) return `lost in round ${lose}: place ${res.place}`;
      if (st.winners[0].length !== 4 || st.winners[1].length !== 2 || st.winners[2].length !== 1) return 'bracket incomplete';
      if (res.champion === 0) return 'player crowned after losing';
      if (opponentSeat(st) !== null) return 'still has a next match';
    }
    return null;
  }),
  check('Each round pairs only the previous winners', () => {
    const st = newTournament('masters', 'Tester', seeded(3));
    playRound(st, true, seeded(4));
    const sf = pairs(st, 1).flat();
    if (sf.length !== 4 || !sf.every((s) => st.winners[0].includes(s))) return 'semi-final seats wrong';
    playRound(st, true, seeded(5));
    const f = pairs(st, 2).flat();
    if (f.length !== 2 || !f.includes(0)) return 'final seats wrong';
    return null;
  }),
];

export function runTournament() {
  return tournamentTests.map((t) => {
    const t0 = performance.now();
    try {
      return { name: t.name, ...t.run(), ms: performance.now() - t0 };
    } catch (e) {
      return { name: t.name, pass: false, detail: String(e.stack || e), ms: performance.now() - t0 };
    }
  });
}
