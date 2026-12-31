/**
 * 8-ball rules (WPA World Standardized Rules), as agreed for this project:
 *  - Only the 8-ball is called (its pocket must be nominated).
 *  - Fouls give the opponent cue ball in hand anywhere on the table.
 *  - Break: legal break = pocket a ball or drive 4+ object balls to a rail.
 *    Illegal break → incoming player chooses: accept the table, re-rack and
 *    break, or have the breaker re-break.
 *    Scratch on a legal break → foul, ball in hand behind the head string.
 *    8 pocketed on the break → breaker chooses: re-spot the 8 and continue,
 *    or re-rack and break. With a scratch, the incoming player chooses:
 *    re-spot the 8 with ball in hand behind the head string, or re-rack and break.
 *  - The table is always open after the break. A group is taken by the
 *    first object ball legally pocketed on an open table.
 *  - Losing: pocketing the 8 before clearing your group, in an uncalled
 *    pocket, on a foul, or driving it off the table.
 *
 * This module is pure logic: it takes a shot record and returns what happens.
 */

export const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
export const STRIPES = [9, 10, 11, 12, 13, 14, 15];

export function groupOf(id) {
  if (id >= 1 && id <= 7) return 'solids';
  if (id >= 9 && id <= 15) return 'stripes';
  return null;
}

export class EightBallRules {
  constructor(names = ['Player 1', 'Player 2'], breaker = 0) {
    this.type = 'eight';
    this.players = names.map((name) => ({ name, group: null }));
    this.current = breaker;
    this.breaker = breaker;
    this.isBreak = true;
    this.tableOpen = true;
    this.ballInHand = 'kitchen'; // 'kitchen' | 'anywhere' | null
    this.calledPocket = null;
    this.winner = null;
  }

  get player() {
    return this.players[this.current];
  }

  get opponent() {
    return 1 - this.current;
  }

  /** Object balls of a group still on the table. */
  remaining(group, onTable) {
    const ids = group === 'solids' ? SOLIDS : STRIPES;
    return ids.filter((id) => onTable.has(id));
  }

  /** Whether player `idx` is shooting at the 8. */
  isOnEight(idx, onTable) {
    const g = this.players[idx].group;
    return !!g && this.remaining(g, onTable).length === 0;
  }

  /** Before a shot: does the shooter have to nominate a pocket for the 8? */
  needsCall(onTable) {
    return !this.isBreak && this.isOnEight(this.current, onTable);
  }

  /**
   * Judge a finished shot.
   * @param {object} shot
   * @param {number|null} shot.firstHit  first object ball touched by the cue ball
   * @param {boolean} shot.railAfterHit  any ball reached a cushion after first contact
   * @param {{id:number,pocket:number}[]} shot.pocketed  in the order they dropped
   * @param {number[]} shot.offTable     balls driven off the table
   * @param {number} shot.breakRailBalls distinct object balls that touched a cushion
   * @param {Set<number>} onTableBefore  object balls on the table before the shot
   * @returns {object} outcome (see fields below)
   */
  judge(shot, onTableBefore) {
    const me = this.current;
    this.ballInHand = null;
    const out = {
      shooter: me,
      foul: false,
      reasons: [],
      continueTurn: false,
      ballInHand: null,
      decision: null, // {kind, chooser, options}
      respotEight: false,
      gameOver: false,
      winner: null,
      assigned: null,
    };
    const pocketIds = shot.pocketed.map((p) => p.id);
    const scratch = pocketIds.includes(0) || shot.offTable.includes(0);
    const objectsIn = pocketIds.filter((id) => id !== 0);
    const eight = shot.pocketed.find((p) => p.id === 8);
    const eightOff = shot.offTable.includes(8);

    // ------------------------------------------------------------ break
    if (this.isBreak) {
      const legal = objectsIn.length > 0 || shot.breakRailBalls >= 4;
      this.isBreak = false;
      if (eight || eightOff) {
        if (scratch) {
          out.foul = true;
          out.reasons.push('8-ball pocketed on the break with a scratch');
          out.decision = { kind: 'eightBreakScratch', chooser: this.opponent };
        } else {
          out.reasons.push('8-ball pocketed on the break');
          out.decision = { kind: 'eightBreak', chooser: me };
        }
        return out;
      }
      if (!legal) {
        out.reasons.push(`Illegal break — needs a pocketed ball or four balls to a rail (${shot.breakRailBalls} reached a rail)`);
        if (scratch) out.foul = true;
        out.decision = { kind: 'illegalBreak', chooser: this.opponent, scratch };
        return out;
      }
      if (scratch) {
        out.foul = true;
        out.reasons.push('Scratch on the break');
        out.ballInHand = 'kitchen';
        return this.passTurn(out);
      }
      if (objectsIn.length > 0) {
        out.continueTurn = true;
        out.reasons.push('Legal break — table is open');
        return out;
      }
      out.reasons.push('Legal break — no ball pocketed');
      return this.passTurn(out);
    }

    // ------------------------------------------------------- normal shot
    const onEight = this.isOnEight(me, onTableBefore);
    const myGroup = this.players[me].group;
    if (shot.firstHit === null || shot.firstHit === undefined) {
      out.foul = true;
      out.reasons.push('Cue ball did not hit a ball');
    } else if (this.tableOpen) {
      if (shot.firstHit === 8) {
        out.foul = true;
        out.reasons.push('The 8-ball cannot be hit first on an open table');
      }
    } else if (onEight) {
      if (shot.firstHit !== 8) {
        out.foul = true;
        out.reasons.push('You must hit the 8-ball first');
      }
    } else if (groupOf(shot.firstHit) !== myGroup) {
      out.foul = true;
      out.reasons.push(`Wrong ball first — you are on ${myGroup}`);
    }
    if (!out.foul && objectsIn.length === 0 && !shot.railAfterHit) {
      out.foul = true;
      out.reasons.push('No ball reached a rail after contact');
    }
    if (scratch) {
      out.foul = true;
      out.reasons.push(shot.offTable.includes(0) ? 'Cue ball left the table' : 'Scratch');
    }
    const otherFoulBall = shot.offTable.find((id) => id !== 0 && id !== 8);
    if (otherFoulBall) {
      out.foul = true;
      out.reasons.push(`Ball ${otherFoulBall} left the table`);
    }

    // The 8-ball decides the game.
    if (eight || eightOff) {
      out.gameOver = true;
      let lose = null;
      if (eightOff) lose = '8-ball driven off the table';
      else if (!onEight) lose = '8-ball pocketed before clearing the group';
      else if (out.foul) lose = `Foul while pocketing the 8 (${out.reasons[0].toLowerCase()})`;
      else if (eight.pocket !== this.calledPocket) lose = '8-ball went into an uncalled pocket';
      if (lose) {
        out.winner = this.opponent;
        out.reasons = [lose];
      } else {
        out.winner = me;
        out.reasons = ['8-ball pocketed in the called pocket'];
      }
      this.winner = out.winner;
      return out;
    }

    if (out.foul) {
      out.ballInHand = 'anywhere';
      return this.passTurn(out);
    }

    // Group assignment on an open table: first object ball legally pocketed.
    if (this.tableOpen && objectsIn.length > 0) {
      const g = groupOf(objectsIn[0]);
      this.players[me].group = g;
      this.players[this.opponent].group = g === 'solids' ? 'stripes' : 'solids';
      this.tableOpen = false;
      out.assigned = g;
    }
    const mine = this.players[me].group;
    const ownIn = objectsIn.filter((id) => groupOf(id) === mine);
    if (ownIn.length > 0) {
      out.continueTurn = true;
      out.reasons.push(out.assigned ? `${cap(out.assigned)} for ${this.players[me].name}` : `${ownIn.length} pocketed`);
      return out;
    }
    out.reasons.push(objectsIn.length ? 'No ball of your group pocketed' : 'No ball pocketed');
    return this.passTurn(out);
  }

  passTurn(out) {
    this.current = this.opponent;
    this.calledPocket = null;
    this.ballInHand = out.ballInHand;
    return out;
  }

  /** Apply a decision option chosen by the incoming / breaking player. */
  resolveDecision(decision, option) {
    // returns {rerack:boolean, breaker:number|null, respotEight:boolean, ballInHand, shooter}
    const r = { rerack: false, breaker: null, respotEight: false, ballInHand: null, shooter: this.current };
    if (decision.kind === 'illegalBreak') {
      if (option === 'accept') {
        r.shooter = decision.chooser;
        r.ballInHand = decision.scratch ? 'kitchen' : null;
      } else if (option === 'rerackSelf') {
        r.rerack = true;
        r.breaker = decision.chooser;
      } else {
        r.rerack = true;
        r.breaker = 1 - decision.chooser;
      }
    } else if (decision.kind === 'eightBreak') {
      if (option === 'respot') {
        r.respotEight = true;
        r.shooter = decision.chooser;
      } else {
        r.rerack = true;
        r.breaker = decision.chooser;
      }
    } else if (decision.kind === 'eightBreakScratch') {
      if (option === 'respot') {
        r.respotEight = true;
        r.shooter = decision.chooser;
        r.ballInHand = 'kitchen';
      } else {
        r.rerack = true;
        r.breaker = decision.chooser;
      }
    }
    if (r.rerack) {
      this.isBreak = true;
      this.tableOpen = true;
      this.current = r.breaker;
      this.ballInHand = 'kitchen';
      for (const p of this.players) p.group = null;
    } else {
      this.isBreak = false;
      this.current = r.shooter;
      this.ballInHand = r.ballInHand;
    }
    this.calledPocket = null;
    return r;
  }
}

export const DECISION_OPTIONS = {
  illegalBreak: [
    ['accept', 'Accept the table and shoot'],
    ['rerackSelf', 'Re-rack and break yourself'],
    ['rerackOther', 'Re-rack — opponent breaks again'],
  ],
  eightBreak: [
    ['respot', 'Re-spot the 8 and keep shooting'],
    ['rerack', 'Re-rack and break again'],
  ],
  eightBreakScratch: [
    ['respot', 'Re-spot the 8, ball in hand behind the head string'],
    ['rerack', 'Re-rack and break'],
  ],
};

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Build a rules shot record from the physics event log of one shot. */
export function shotRecordFromEvents(events) {
  let firstHit = null;
  let firstHitIdx = -1;
  const pocketed = [];
  const offTable = [];
  const railBalls = new Set();
  let railAfterHit = false;
  events.forEach((e, i) => {
    if (e.type === 'ball' && firstHit === null && (e.a === 0 || e.b === 0)) {
      firstHit = e.a === 0 ? e.b : e.a;
      firstHitIdx = i;
    } else if (e.type === 'cushion') {
      if (e.a !== 0) railBalls.add(e.a);
      if (firstHitIdx >= 0) railAfterHit = true;
    } else if (e.type === 'pocket') {
      if (!pocketed.some((p) => p.id === e.a)) pocketed.push({ id: e.a, pocket: e.pocket });
    } else if (e.type === 'pocketed' && e.offTable) {
      offTable.push(e.a);
    }
  });
  return { firstHit, railAfterHit, pocketed, offTable, breakRailBalls: railBalls.size };
}
