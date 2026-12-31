import * as THREE from 'three';

/**
 * Pointer, touch and keyboard input on the 3D view.
 *  - one finger / mouse drag: aim (or move a ball in placement modes)
 *  - two-finger pinch or mouse wheel: zoom
 *  - double-click / double-tap: aim at that spot (leaves the 360° view there)
 *  - 360° view (or right / middle mouse drag): drag turns the camera
 * Emits intents through callbacks; owns no game state.
 */
export class TableInput {
  constructor(canvas, camera, cb) {
    this.canvas = canvas;
    this.camera = camera;
    this.cb = cb;
    this.pointers = new Map();
    this.drag = null; // {kind:'aim'|'ball', id, lastX}
    this.pinch = null;
    this.lastTap = null;
    this.raycaster = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._v = new THREE.Vector3();
    this._ndc = new THREE.Vector2();

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.cb.onZoom(e.deltaY * 0.0009);
    }, { passive: false });
    canvas.addEventListener('dblclick', (e) => {
      if (this.cb.orbitActive()) return this.cb.onOrbitExit();
      const p = this.tablePoint(e.clientX, e.clientY);
      if (p) this.cb.onAimAt(p);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.key(e));
  }

  /** Physics-frame point on the table plane under the screen position (at ball-centre height). */
  tablePoint(clientX, clientY, height = 0.028575) {
    const r = this.canvas.getBoundingClientRect();
    this._ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    this.plane.constant = -height;
    const hit = this.raycaster.ray.intersectPlane(this.plane, this._v);
    if (!hit) return null;
    return [hit.x, -hit.z];
  }

  down(e) {
    this.cb.onAnyInput();
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // switch to pinch; abandon any aim drag
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
      if (this.drag && this.drag.kind === 'ball') this.cb.onBallDragEnd(this.drag.id);
      this.drag = null;
      return;
    }
    if (this.pointers.size > 2) return;

    // right / middle mouse drag: look around in the 360° view from any view
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      if (!this.cb.orbitActive()) this.cb.onOrbitStart();
      this.drag = { kind: 'orbit', lastX: e.clientX, lastY: e.clientY };
      return;
    }

    // double tap (touch)
    if (e.pointerType !== 'mouse') {
      const now = performance.now();
      if (this.lastTap && now - this.lastTap.t < 320 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30) {
        this.lastTap = null;
        if (this.cb.orbitActive()) return this.cb.onOrbitExit();
        const p = this.tablePoint(e.clientX, e.clientY);
        if (p) this.cb.onAimAt(p);
        return;
      }
      this.lastTap = { t: now, x: e.clientX, y: e.clientY };
    }

    // 360° view: one finger / left drag turns the camera instead of aiming
    if (this.cb.orbitActive()) {
      this.drag = { kind: 'orbit', lastX: e.clientX, lastY: e.clientY };
      return;
    }

    const p = this.tablePoint(e.clientX, e.clientY);
    const pick = p ? this.cb.pickBall(p) : null;
    if (pick !== null && pick !== undefined) {
      this.drag = { kind: 'ball', id: pick, lastX: e.clientX };
      this.cb.onBallDragStart(pick);
    } else if (this.cb.canAim()) {
      this.drag = { kind: 'aim', lastX: e.clientX, lastY: e.clientY };
    }
  }

  move(e) {
    const ptr = this.pointers.get(e.pointerId);
    if (!ptr) return;
    ptr.x = e.clientX;
    ptr.y = e.clientY;
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinch.d > 0) this.cb.onZoom((this.pinch.d - d) * 0.004);
      this.pinch.d = d;
      return;
    }
    if (!this.drag) return;
    if (this.drag.kind === 'orbit') {
      this.cb.onOrbitDrag(e.clientX - this.drag.lastX, e.clientY - this.drag.lastY);
      this.drag.lastX = e.clientX;
      this.drag.lastY = e.clientY;
      return;
    }
    if (this.drag.kind === 'aim') {
      const dx = e.clientX - this.drag.lastX;
      this.drag.lastX = e.clientX;
      this.cb.onAimDrag(dx, e.shiftKey, e.pointerType);
    } else if (this.drag.kind === 'ball') {
      const p = this.tablePoint(e.clientX, e.clientY);
      if (p) this.cb.onBallDrag(this.drag.id, p);
    }
  }

  up(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.drag && this.drag.kind === 'ball') this.cb.onBallDragEnd(this.drag.id);
    if (this.pointers.size === 0) this.drag = null;
  }

  key(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (this.cb.onKey(e)) e.preventDefault();
  }
}
