import { planShot } from './planner.js';

// Runs the computer opponent's search off the main thread, so the game keeps
// drawing smoothly while it "thinks".
self.onmessage = (e) => {
  const { id, state, level } = e.data;
  let shot = null;
  let error = null;
  try {
    shot = planShot(state, level);
  } catch (err) {
    error = String((err && err.message) || err);
  }
  self.postMessage({ id, shot, error });
};
