/**
 * 9-ball rules (WPA World Standardized Rules, simplified as agreed for this
 * project: no push-out after the break).
 *  - Balls 1-9. The cue ball must hit the lowest-numbered ball on the table
 *    first; any ball may then be pocketed (combinations count).
 *  - Pocketing the 9 on a legal shot wins, including on the break.
 *  - Legal break: the 1-ball is hit first and a ball is pocketed or at least
 *    four object balls reach a cushion. Otherwise it is a foul.
 *  - Fouls (wrong ball first, no ball hit, no cushion after contact, scratch,
 *    ball off the table) give the opponent ball in hand anywhere. A 9 pocketed
 *    or driven off the table on a foul is re-spotted.
 *  - Three fouls in a row by the same player lose the game.
 *
 * Same interface as EightBallRules so the controller, the HUD, the AI and the
 * online sync can use either. Pure logic: takes a shot record, returns what
 * happens.
 */

export const NINE_BALLS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export class NineBallRules {
  constructor(names = ['Player 1', 'Player 2'], breaker = 0) {
    this.type = 'nine';
    this.players = names.map((name) => ({ name, group: null }));
    this.current = breaker;
    this.breaker = breaker;
    this.isBreak = true;
    this.tableOpen = false; // 9-ball has no groups
    this.ballInHand = 'kitchen';
    this.calledPocket = null;
    this.winner = null;
    this.fouls = [0, 0]; // consecutive fouls per player
  }

  get player() {
    return this.players[this.current];
  }

  get opponent() {
    return 1 - this.current;
  }

  /** Lowest-numbered object ball on the table (the one to hit first). */
  lowest(onTable) {
    let low = null;
    for (const id of onTable) if (id >= 1 && id <= 9 && (low === null || id < low)) low = id;
    return low;
  }

  /** Short line for the HUD: which ball is next. */
  targetText(onTable) {
    const low = this.lowest(onTable);
    return low === null ? '' : `next: the ${low}-ball`;
  }

  needsCall() {
    return false;
  }

  isOnEight() {
    return false;
  }

  judge(shot, onTableBefore) {
    const me = this.current;
    this.ballInHand = null;
    const out = {
      shooter: me,
      foul: false,
      reasons: [],
      continueTurn: false,
      ballInHand: null,
      decision: null,
      respot: null, // ball to put back on the foot spot
      respotEight: false,
      gameOver: false,
      winner: null,
      assigned: null,
    };
    const pocketIds = shot.pocketed.map((p) => p.id);
    const scratch = pocketIds.includes(0) || shot.offTable.includes(0);
    const objectsIn = pocketIds.filter((id) => id !== 0);
    const nineIn = objectsIn.includes(9);
    const nineOff = shot.offTable.includes(9);
    const low = this.lowest(onTableBefore);
    const breaking = this.isBreak;
    this.isBreak = false;

    if (shot.firstHit === null || shot.firstHit === undefined) {
      out.foul = true;
      out.reasons.push('Cue ball did not hit a ball');
    } else if (low !== null && shot.firstHit !== low) {
      out.foul = true;
      out.reasons.push(`Wrong ball first — the ${low}-ball had to be hit first`);
    }
    if (breaking) {
      if (!out.foul && objectsIn.length === 0 && shot.breakRailBalls < 4) {
        out.foul = true;
        out.reasons.push(`Illegal break — needs a pocketed ball or four balls to a rail (${shot.breakRailBalls} reached a rail)`);
      }
    } else if (!out.foul && objectsIn.length === 0 && !shot.railAfterHit) {
      out.foul = true;
      out.reasons.push('No ball reached a rail after contact');
    }
    if (scratch) {
      out.foul = true;
      out.reasons.push(shot.offTable.includes(0) ? 'Cue ball left the table' : 'Scratch');
    }
    const offBall = shot.offTable.find((id) => id !== 0 && id !== 9);
    if (offBall) {
      out.foul = true;
      out.reasons.push(`Ball ${offBall} left the table`);
    }

    // The 9-ball: a legal pot wins; on a foul (or off the table) it comes back.
    if ((nineIn && out.foul) || nineOff) {
      out.respot = 9;
      out.foul = true;
      if (nineOff && !out.reasons.length) out.reasons.push('9-ball left the table');
      out.reasons.push('9-ball re-spotted');
    } else if (nineIn) {
      out.gameOver = true;
      out.winner = me;
      out.reasons = [breaking ? '9-ball on the break!' : shot.firstHit !== 9 ? 'Combination on the 9!' : '9-ball pocketed'];
      this.winner = me;
      this.fouls[me] = 0;
      return out;
    }

    if (out.foul) {
      this.fouls[me]++;
      if (this.fouls[me] >= 3) {
        out.gameOver = true;
        out.winner = this.opponent;
        out.reasons = ['Three fouls in a row'];
        this.winner = out.winner;
        return out;
      }
      if (this.fouls[me] === 2) out.reasons.push('2nd foul in a row — one more loses the game');
      out.ballInHand = 'anywhere';
      return this.passTurn(out);
    }
    this.fouls[me] = 0;

    if (objectsIn.length > 0) {
      out.continueTurn = true;
      out.reasons.push(breaking ? 'Legal break' : objectsIn.length === 1 ? `${objectsIn[0]}-ball pocketed` : `${objectsIn.length} balls pocketed`);
      return out;
    }
    out.reasons.push(breaking ? 'Legal break — no ball pocketed' : 'No ball pocketed');
    return this.passTurn(out);
  }

  passTurn(out) {
    this.current = this.opponent;
    this.calledPocket = null;
    this.ballInHand = out.ballInHand;
    return out;
  }

  /** 9-ball (as played here) has no decisions; kept for the shared interface. */
  resolveDecision() {
    return { rerack: false, breaker: null, respotEight: false, ballInHand: this.ballInHand, shooter: this.current };
  }
}
