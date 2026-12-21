import { EightBallRules, shotRecordFromEvents, SOLIDS, STRIPES } from '../game/rules.js';

/** Rules checks: each builds a game state and a shot, then checks the ruling. */

const ALL = new Set([...SOLIDS, 8, ...STRIPES]);

function shot(over = {}) {
  return { firstHit: null, railAfterHit: false, pocketed: [], offTable: [], breakRailBalls: 0, ...over };
}

function afterBreak(groups = null) {
  const r = new EightBallRules();
  r.isBreak = false;
  r.ballInHand = null;
  if (groups) {
    r.players[0].group = groups[0];
    r.players[1].group = groups[1];
    r.tableOpen = false;
  }
  return r;
}

function check(cond, detail) {
  return { pass: !!cond, detail };
}

export const ruleTests = [
  {
    name: 'Break: pocketing a ball keeps the breaker at the table, table open',
    run() {
      const r = new EightBallRules();
      const o = r.judge(shot({ firstHit: 1, pocketed: [{ id: 3, pocket: 0 }], breakRailBalls: 2 }), ALL);
      return check(o.continueTurn && r.current === 0 && r.tableOpen && !o.foul, o.reasons.join('; '));
    },
  },
  {
    name: 'Break: fewer than four balls to a rail is illegal — opponent chooses',
    run() {
      const r = new EightBallRules();
      const o = r.judge(shot({ firstHit: 1, breakRailBalls: 3 }), ALL);
      return check(o.decision && o.decision.kind === 'illegalBreak' && o.decision.chooser === 1, o.reasons.join('; '));
    },
  },
  {
    name: 'Break: scratch on a legal break → foul, ball in hand behind the head string',
    run() {
      const r = new EightBallRules();
      const o = r.judge(shot({ firstHit: 1, breakRailBalls: 5, pocketed: [{ id: 0, pocket: 2 }] }), ALL);
      return check(o.foul && r.current === 1 && r.ballInHand === 'kitchen', o.reasons.join('; '));
    },
  },
  {
    name: 'Break: 8 on the break → breaker chooses re-spot or re-rack',
    run() {
      const r = new EightBallRules();
      const o = r.judge(shot({ firstHit: 1, pocketed: [{ id: 8, pocket: 1 }] }), ALL);
      const ok = o.decision && o.decision.kind === 'eightBreak' && o.decision.chooser === 0 && !o.gameOver;
      const res = r.resolveDecision(o.decision, 'respot');
      return check(ok && res.respotEight && r.current === 0, o.reasons.join('; '));
    },
  },
  {
    name: 'Open table: first legally pocketed ball assigns the groups',
    run() {
      const r = afterBreak();
      const o = r.judge(shot({ firstHit: 12, railAfterHit: true, pocketed: [{ id: 4, pocket: 3 }] }), ALL);
      return check(o.continueTurn && r.players[0].group === 'solids' && r.players[1].group === 'stripes' && !r.tableOpen, o.reasons.join('; '));
    },
  },
  {
    name: 'Open table: hitting the 8 first is a foul',
    run() {
      const r = afterBreak();
      const o = r.judge(shot({ firstHit: 8, railAfterHit: true }), ALL);
      return check(o.foul && r.ballInHand === 'anywhere' && r.current === 1, o.reasons.join('; '));
    },
  },
  {
    name: 'Wrong group first is a foul with ball in hand anywhere',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const o = r.judge(shot({ firstHit: 10, railAfterHit: true, pocketed: [{ id: 2, pocket: 0 }] }), ALL);
      return check(o.foul && r.current === 1 && r.ballInHand === 'anywhere', o.reasons.join('; '));
    },
  },
  {
    name: 'No rail after contact (and nothing pocketed) is a foul',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const o = r.judge(shot({ firstHit: 3, railAfterHit: false }), ALL);
      return check(o.foul, o.reasons.join('; '));
    },
  },
  {
    name: 'Pocketing only an opponent ball ends the turn without a foul',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const o = r.judge(shot({ firstHit: 3, railAfterHit: true, pocketed: [{ id: 11, pocket: 4 }] }), ALL);
      return check(!o.foul && !o.continueTurn && r.current === 1 && r.ballInHand === null, o.reasons.join('; '));
    },
  },
  {
    name: '8-ball in the called pocket after clearing the group wins',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const onTable = new Set([8, ...STRIPES]);
      r.calledPocket = 2;
      const o = r.judge(shot({ firstHit: 8, railAfterHit: true, pocketed: [{ id: 8, pocket: 2 }] }), onTable);
      return check(o.gameOver && o.winner === 0, o.reasons.join('; '));
    },
  },
  {
    name: '8-ball in an uncalled pocket loses',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const onTable = new Set([8, ...STRIPES]);
      r.calledPocket = 2;
      const o = r.judge(shot({ firstHit: 8, railAfterHit: true, pocketed: [{ id: 8, pocket: 5 }] }), onTable);
      return check(o.gameOver && o.winner === 1, o.reasons.join('; '));
    },
  },
  {
    name: '8-ball with a scratch loses',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const onTable = new Set([8, ...STRIPES]);
      r.calledPocket = 2;
      const o = r.judge(shot({ firstHit: 8, railAfterHit: true, pocketed: [{ id: 8, pocket: 2 }, { id: 0, pocket: 1 }] }), onTable);
      return check(o.gameOver && o.winner === 1, o.reasons.join('; '));
    },
  },
  {
    name: '8-ball pocketed before clearing the group loses',
    run() {
      const r = afterBreak(['solids', 'stripes']);
      const o = r.judge(shot({ firstHit: 2, railAfterHit: true, pocketed: [{ id: 8, pocket: 0 }] }), ALL);
      return check(o.gameOver && o.winner === 1, o.reasons.join('; '));
    },
  },
  {
    name: 'Shot record: first contact, rail after contact and pockets read from physics events',
    run() {
      const rec = shotRecordFromEvents([
        { type: 'strike', a: 0 },
        { type: 'cushion', a: 0 },
        { type: 'ball', a: 0, b: 5 },
        { type: 'ball', a: 5, b: 9 },
        { type: 'cushion', a: 9 },
        { type: 'pocket', a: 5, pocket: 3 },
      ]);
      const ok = rec.firstHit === 5 && rec.railAfterHit && rec.pocketed.length === 1 && rec.pocketed[0].pocket === 3 && rec.breakRailBalls === 1;
      return check(ok, JSON.stringify(rec));
    },
  },
];

export function runRules() {
  return ruleTests.map((t) => {
    try {
      return { name: t.name, ...t.run(), ms: 0 };
    } catch (e) {
      return { name: t.name, pass: false, detail: String(e.stack || e), ms: 0 };
    }
  });
}
