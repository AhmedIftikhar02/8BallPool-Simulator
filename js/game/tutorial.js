/**
 * Interactive tutorial: five short steps on set layouts, each teaching one
 * control by doing it. The controller checks each step's goal (aim on the
 * line, a potted ball, backspin set) and moves on by itself; the control the
 * step is about gets a pulsing ring.
 *
 *   aim   → turn the cue onto the ghost-ball line
 *   shoot → pull the power bar and pot the ball
 *   spin  → set backspin on the spin ball
 *   draw  → pot with backspin
 *   cut   → use the aim line for a cut shot
 */
const DEG = Math.PI / 180;

function fromPocket(g, i, deg, d) {
  const P = g.pockets[i];
  return [P.x + Math.cos(deg * DEG) * d, P.y + Math.sin(deg * DEG) * d];
}

/** Object ball, cue ball and the heading that pots it (ghost-ball line). */
function shot(g, pocket, approach, dist, cut, cueDist, id) {
  const P = g.pockets[pocket];
  const O = fromPocket(g, pocket, approach, dist);
  const ux = (P.x - O[0]) / Math.hypot(P.x - O[0], P.y - O[1]);
  const uy = (P.y - O[1]) / Math.hypot(P.x - O[0], P.y - O[1]);
  const G = [O[0] - 2 * g.ballRadius * ux, O[1] - 2 * g.ballRadius * uy];
  const t = cut * DEG;
  const dx = ux * Math.cos(t) - uy * Math.sin(t);
  const dy = ux * Math.sin(t) + uy * Math.cos(t);
  const C = [G[0] - dx * cueDist, G[1] - dy * cueDist];
  return { cue: C, balls: [{ id, x: O[0], y: O[1] }], heading: Math.atan2(G[1] - C[1], G[0] - C[0]) };
}

export const TUTORIAL = [
  {
    id: 'aim',
    title: 'Aim',
    text: 'Drag on the table to turn the cue until the line points straight at the 1.',
    layout: (g) => shot(g, 0, 215, 0.38, 0, 0.55, 1),
    startOffset: 14 * DEG, // start turned away, so the player has to aim
    highlight: null,
  },
  {
    id: 'shoot',
    title: 'Shoot',
    text: 'Pull the power bar down about halfway, then let go to shoot.',
    sameLayout: true,
    highlight: '.power',
  },
  {
    id: 'spin',
    title: 'Spin',
    text: 'Tap the white ball in the corner and drag the dot down: that is backspin.',
    layout: (g) => shot(g, 3, 145, 0.36, 0, 0.42, 2),
    highlight: '.spin',
  },
  {
    id: 'draw',
    title: 'Draw shot',
    text: 'Now shoot. With backspin the cue ball rolls back after it hits.',
    sameLayout: true,
    highlight: '.power',
  },
  {
    id: 'cut',
    title: 'Cut shot',
    text: 'Last one: hit the 3 on its side to cut it into the corner. Follow the aim line.',
    layout: (g) => shot(g, 1, -38, 0.42, 28, 0.55, 3),
    startOffset: -10 * DEG,
    highlight: null,
  },
];

/** How close the aim must be to count as "on the line" in the aim step. */
export const AIM_TOLERANCE = 1.2 * DEG;
/** How low the tip must be to count as backspin. */
export const BACKSPIN_TIP = -0.25;
