# 8 Ball Pool Simulator

A browser-based, physics-driven 3D 8-ball pool simulator for practising real-life shot making:
aiming, cue-ball control, spin, cushion rebounds and speed control on a 9-ft table.

No build step and no install: plain ES modules + [Three.js](https://threejs.org) loaded from a CDN.

## Play

- **Web (any browser):** https://ahmediftikhar02.github.io/8BallPool-Simulator/ — on phones use the browser menu's *Install app / Add to Home Screen* for a full-screen app that also works offline.
- **Android app (APK):** [download the latest build](https://github.com/AhmedIftikhar02/8BallPool-Simulator/releases/latest/download/8BallPool-Simulator.apk). Android asks to allow installs from this source because the app is not from the Play Store.

Both are rebuilt automatically on every push to `main` by GitHub Actions (`.github/workflows/`): `pages.yml` publishes the site, `android.yml` builds the full-screen APK with Capacitor and attaches it to a new release (keeping the newest 3). See `ci/README.md` for the optional TURN relay that makes online play work on every network.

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

## Graphics

Built to stay smooth on phones: every effect below either runs once at load or
costs a few shader instructions, and an idle table is not redrawn at all.

- **HDRI lighting** — a high-dynamic-range image of the hall (lamp, sconces, walls)
  is generated on the device and prefiltered (PMREM) into the image-based lighting
  of every PBR material (`js/render/environment.js`). Balls reflect a probe baked
  on the table itself.
- **PBR materials** — lacquered walnut rails with clear coat, wool cloth with sheen,
  phenolic balls with clear coat, satin bronze pocket castings, leather liners;
  procedural albedo / roughness / normal maps (`js/render/pbr.js`).
- **Soft shadows** — soft PCF shadow maps on desktop; on phones soft contact
  shadows under the balls and baked cloth lighting.
- **Planar reflections** — the varnished floor reflects the table and the room,
  re-rendered at low resolution only when the camera moves (`js/render/reflector.js`).
- **Particles** — chalk puffs off the cue tip, chalk flecks on hard contacts, dust
  from pockets and cushions, dust motes in the lamp light, all in one draw call
  (`js/render/particles.js`).
- **Colour grading** — filmic curve, contrast, saturation and split toning inside the
  tone-mapping step: no post-processing pass (`js/render/grading.js`).
- Recovers by itself when a phone drops the WebGL context (app sent to the background).

## Physics model

- Sliding / rolling / spinning ball states solved exactly between collisions (cloth friction, rolling resistance, spin decay).
- Ball–ball collisions with restitution and speed-dependent friction (throw, spin transfer) — Alciatore's throw model.
- Ball–cushion collisions with the Han (2005) model, contact at the cushion nose height.
- Cue strike as an impulse at the tip contact point, with squirt from the shaft end mass and cue elevation.
- Fixed 1 ms timestep; collisions found by time of impact inside each step.

All parameters are documented starting estimates in `js/physics/constants.js` and can be calibrated in Settings → Physics.

## Modes

- **Play Game** — local two-player 8-ball (WPA rules): only the 8-ball is called, ball in hand anywhere after a foul, full break rules, turn handover screen.
- **Practice Mode** — free table, repeat last shot, move/arrange balls, 23 drills (straight, cut, bank, follow, draw, stun, side spin, positioning, speed) with per-drill stats, and saved table setups. Drill target rings are placed by simulating a reference shot, so each one is reachable.

## Calibrating to your table

Settings → Physics has two guided tests that need only a stopwatch and a tape measure:

1. **Roll test** — roll the ball by hand, time it until it stops and measure the distance → rolling resistance (`μr = 2d / g t²`).
2. **Cushion test** — roll it the length of the table from the head cushion; time it to the foot cushion and measure how far it comes back → cushion restitution (fitted by simulation).

`tests.html` includes round-trip checks proving both fitters recover known values.

## Controls

- **Mouse:** drag the table to aim, scroll to zoom, double-click a spot to aim at it, drag the power bar down and release to shoot.
- **Keys:** ← → aim (Shift = fine), W / S power, Space shoot, C table view, U repeat shot, R re-rack, Esc pause.
- **Touch:** drag to aim, pinch to zoom, double-tap a spot to aim, pull the power bar down and release.
