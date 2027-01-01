/**
 * Backup code: everything the game keeps on this device (progress, stats,
 * drill records, saved setups, settings) packed into one text code the
 * player can copy, share to themselves and paste on a new phone.
 *
 *   PB1-<base64url of deflate-raw JSON>-<checksum>
 *   PB0-<base64url of JSON>-<checksum>        (browsers without compression)
 *
 * Nothing leaves the device unless the player shares the code.
 */
const KEYS = ['pool-sim-profile-v1', 'pool-sim-stats-v1', 'pool-sim-drill-stats-v1', 'pool-sim-setups-v1', 'pool-sim-settings-v1'];
const APP = '8bp';

function toB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(str) {
  const b = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '==='.slice((b.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Short checksum (FNV-1a, base 36) so a mistyped or cut-off code is caught. */
function checksum(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, '0').slice(-7);
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

const canCompress = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

function readAll() {
  const data = {};
  for (const k of KEYS) {
    try {
      const v = localStorage.getItem(k);
      if (v !== null) data[k] = JSON.parse(v);
    } catch {
      /* unreadable entry: skip it */
    }
  }
  return data;
}

/** The backup code for everything saved on this device. */
export async function makeBackupCode() {
  const json = JSON.stringify({ app: APP, v: 1, at: new Date().toISOString(), data: readAll() });
  let body;
  let tag;
  const raw = new TextEncoder().encode(json);
  if (canCompress()) {
    body = toB64url(await pipe(raw, new CompressionStream('deflate-raw')));
    tag = 'PB1';
  } else {
    body = toB64url(raw);
    tag = 'PB0';
  }
  return `${tag}-${body}-${checksum(body)}`;
}

/**
 * Check a pasted code. Returns {ok:true, backup, summary} or {ok:false, error}.
 * summary: {level info source: the profile inside}, used for the confirmation.
 */
export async function readBackupCode(code) {
  const clean = String(code || '').replace(/\s+/g, '');
  const m = /^(PB[01])-([A-Za-z0-9_-]+)-([0-9a-z]{7})$/.exec(clean);
  if (!m) return { ok: false, error: 'This is not a backup code. It starts with PB1- or PB0-.' };
  const [, tag, body, sum] = m;
  if (checksum(body) !== sum) return { ok: false, error: 'The code is incomplete or has a typo. Copy it again, all of it.' };
  let json;
  try {
    let bytes = fromB64url(body);
    if (tag === 'PB1') {
      if (!canCompress()) return { ok: false, error: 'This browser cannot open compressed codes. Update it and try again.' };
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    }
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, error: 'The code could not be read. Copy it again, all of it.' };
  }
  if (!json || json.app !== APP || typeof json.data !== 'object') return { ok: false, error: 'This code is not from this game.' };
  return { ok: true, backup: json };
}

/** Replace what is saved on this device with the backup (the page reloads after). */
export function applyBackup(backup) {
  for (const k of KEYS) {
    try {
      if (k in backup.data) localStorage.setItem(k, JSON.stringify(backup.data[k]));
      else localStorage.removeItem(k);
    } catch {
      /* storage blocked */
    }
  }
}

/** Level / coins / stars in a saved profile object (for the confirmation text). */
export function profileSummary(profile, levelFromXp) {
  if (!profile) return { level: 1, coins: 0, stars: 0 };
  const stars = Object.values(profile.tricks || {}).reduce((n, t) => n + (t.stars || 0), 0);
  return { level: levelFromXp(profile.xp || 0).level, coins: profile.coins || 0, stars };
}
