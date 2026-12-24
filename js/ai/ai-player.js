/**
 * Main-thread side of the computer opponent: sends the position to the
 * planner in a Web Worker and returns the chosen shot. Falls back to running
 * the planner on the main thread if workers are unavailable.
 */
export class AiClient {
  constructor() {
    this.pending = new Map();
    this.nextId = 1;
    this.worker = null;
    try {
      this.worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        this.pending.delete(e.data.id);
        if (e.data.error || !e.data.shot) p.reject(new Error(e.data.error || 'no shot'));
        else p.resolve(e.data.shot);
      };
      this.worker.onerror = () => {
        // e.g. module workers unsupported: finish pending requests locally
        this.worker = null;
        const waiting = [...this.pending.values()];
        this.pending.clear();
        for (const p of waiting) this.local(p.state, p.level).then(p.resolve, p.reject);
      };
    } catch {
      this.worker = null;
    }
  }

  async local(state, level) {
    const { planShot } = await import('./planner.js');
    await new Promise((r) => setTimeout(r, 0));
    return planShot(state, level);
  }

  plan(state, level) {
    if (!this.worker) return this.local(state, level);
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, state, level });
      this.worker.postMessage({ id, state, level });
    });
  }
}
