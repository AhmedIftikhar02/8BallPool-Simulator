# 8 Ball Pool Simulator

A browser-based, physics-driven 3D 8-ball pool simulator for practising real-life shot making:
aiming, cue-ball control, spin, cushion rebounds and speed control on a 9-ft table.

No build step and no install: plain ES modules + [Three.js](https://threejs.org) loaded from a CDN.

## Run locally

Serve the folder with any static server and open `index.html`, for example:

```bash
python3 -m http.server 8765
```

Physics validation checks: open `tests.html`.

## Project layout

| Folder | Responsibility |
|---|---|
| `js/physics/` | Billiards physics engine (pure JS, no rendering): ball motion, collisions, cue strike, table geometry |
| `js/render/` | Three.js scene, table / ball / cue models, camera rig, aim line |
| `js/input/` | Pointer, touch and keyboard input on the table |
| `js/ui/` | HUD, menus, settings |
| `js/game/` | Game flow, rack, settings storage, 8-ball rules |
| `js/audio/` | Synthesised sound effects |
| `js/tests/` | Browser-run physics and rules validation |

## Physics model

- Sliding / rolling / spinning ball states solved exactly between collisions (cloth friction, rolling resistance, spin decay).
- Ball–ball collisions with restitution and speed-dependent friction (throw, spin transfer) — Alciatore's throw model.
- Ball–cushion collisions with the Han (2005) model, contact at the cushion nose height.
- Cue strike as an impulse at the tip contact point, with squirt from the shaft end mass and cue elevation.
- Fixed 1 ms timestep; collisions found by time of impact inside each step.

All parameters are documented starting estimates in `js/physics/constants.js` and can be calibrated in Settings → Physics.

## Controls

- **Mouse:** drag the table to aim, scroll to zoom, double-click a spot to aim at it, drag the power bar down and release to shoot.
- **Keys:** ← → aim (Shift = fine), W / S power, Space shoot, C table view, U repeat shot, R re-rack, Esc pause.
- **Touch:** drag to aim, pinch to zoom, double-tap a spot to aim, pull the power bar down and release.
