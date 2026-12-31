/**
 * Online 1v1 transport: a direct phone-to-phone WebRTC data channel set up
 * with PeerJS. The PeerJS cloud server is only used for the first handshake
 * (it tells the two devices how to reach each other); every game message
 * then goes straight between the two players.
 *
 * Room code = the host's peer id (with a prefix so it never clashes with
 * other PeerJS apps). The host is player 1 and breaks first.
 *
 * This class only moves JSON messages and reports the connection state; the
 * game protocol lives in GameController (see "online match" there).
 */

// The Android build swaps this for a bundled copy (tools/build-web.sh).
const PEERJS_SRC = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const ID_PREFIX = 'bps8-';
export const PROTOCOL = 2; // 2: start carries the game type (8-ball / 9-ball)
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const PEER_OPTIONS = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  },
};
// TURN relay for networks that block direct phone-to-phone connections
// (many mobile-data carriers and strict office / campus Wi-Fi). Filled in at
// build time from the repository secrets TURN_URLS, TURN_USERNAME and
// TURN_CREDENTIAL (see tools/build-web.sh); without them only STUN is used.
const TURN_SERVERS = /*__TURN__*/ null;
if (Array.isArray(TURN_SERVERS)) PEER_OPTIONS.config.iceServers.push(...TURN_SERVERS);
export const HAS_RELAY = Array.isArray(TURN_SERVERS) && TURN_SERVERS.length > 0;
const HEARTBEAT_MS = 2000;
const TIMEOUT_MS = 7000;

let loading = null;
function loadPeerJs() {
  if (window.Peer) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PEERJS_SRC;
      s.async = true;
      s.onload = () => (window.Peer ? resolve() : reject(new Error('PeerJS did not load')));
      s.onerror = () => {
        loading = null;
        reject(new Error('Could not load the online library — check the internet connection'));
      };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export function makeRoomCode() {
  let c = '';
  const r = crypto.getRandomValues(new Uint32Array(4));
  for (let i = 0; i < 4; i++) c += CODE_CHARS[r[i] % CODE_CHARS.length];
  return c;
}

export function cleanCode(s) {
  return String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export class OnlineLink {
  /**
   * @param {object} cb { onOpen(), onMessage(msg), onClose(reason), onStatus(text) }
   */
  constructor(cb) {
    this.cb = cb;
    this.peer = null;
    this.conn = null;
    this.isHost = false;
    this.code = null;
    this.closed = false;
    this.lastHeard = 0;
    this._hb = null;
  }

  get connected() {
    return !!(this.conn && this.conn.open);
  }

  status(t) {
    this.cb.onStatus && this.cb.onStatus(t);
  }

  /** Host: register a room code and wait for the friend. Resolves with the code. */
  async host() {
    await loadPeerJs();
    this.isHost = true;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeRoomCode();
      try {
        await this.openPeer(ID_PREFIX + code);
        this.code = code;
        this.peer.on('connection', (c) => this.accept(c));
        return code;
      } catch (err) {
        if (err && err.type === 'unavailable-id') continue; // code taken: try another
        throw err;
      }
    }
    throw new Error('Could not create a room, please try again');
  }

  /** Guest: connect to a friend's room. Resolves when the channel is open. */
  async join(code) {
    await loadPeerJs();
    this.isHost = false;
    this.code = cleanCode(code);
    if (!this.peer || this.peer.destroyed) await this.openPeer(undefined);
    else if (this.peer.disconnected) this.peer.reconnect();
    return this.dial();
  }

  openPeer(id) {
    return new Promise((resolve, reject) => {
      const peer = id ? new window.Peer(id, PEER_OPTIONS) : new window.Peer(PEER_OPTIONS);
      let settled = false;
      peer.on('open', () => {
        settled = true;
        this.peer = peer;
        resolve();
      });
      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          peer.destroy();
          reject(this.explain(err));
          return;
        }
      });
      peer.on('disconnected', () => {
        // lost the handshake server only; the game channel may still be fine
        if (!this.closed && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.disconnected && peer.reconnect(), 1500);
      });
    });
  }

  dial() {
    return new Promise((resolve, reject) => {
      const conn = this.peer.connect(ID_PREFIX + this.code, { reliable: true, serialization: 'json' });
      let done = false;
      const fail = (msg) => {
        if (done) return;
        done = true;
        try {
          conn.close();
        } catch {
          /* already closed */
        }
        reject(new Error(msg));
      };
      const tip = HAS_RELAY ? 'Try again' : 'Try again, or put one of the phones on Wi-Fi';
      const timer = setTimeout(() => fail(`Could not connect. ${tip}`), HAS_RELAY ? 20000 : 15000);
      this.peer.once('error', (err) => {
        if (err.type === 'peer-unavailable') {
          clearTimeout(timer);
          fail('Room not found — check the code');
        }
      });
      conn.on('open', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.bind(conn);
        resolve();
      });
      conn.on('error', () => {
        clearTimeout(timer);
        fail(`Connection failed. ${tip}`);
      });
    });
  }

  /** Host side: a friend dialled in. One opponent at a time. */
  accept(conn) {
    if (this.connected) {
      conn.on('open', () => {
        conn.send({ t: 'full' });
        setTimeout(() => conn.close(), 300);
      });
      return;
    }
    conn.on('open', () => this.bind(conn));
  }

  bind(conn) {
    this.conn = conn;
    this.closed = false;
    this.lastHeard = performance.now();
    conn.on('data', (msg) => {
      this.lastHeard = performance.now();
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'ping') return;
      if (msg.t === 'full') {
        this.drop('That room already has two players');
        return;
      }
      this.cb.onMessage && this.cb.onMessage(msg);
    });
    conn.on('close', () => this.lost('Opponent disconnected'));
    conn.on('error', () => this.lost('Connection lost'));
    clearInterval(this._hb);
    this._hb = setInterval(() => {
      if (!this.connected) return;
      this.send({ t: 'ping' });
      // mobile networks often drop without a close event
      if (performance.now() - this.lastHeard > TIMEOUT_MS) this.lost('Connection lost');
    }, HEARTBEAT_MS);
    this.cb.onOpen && this.cb.onOpen();
  }

  lost(reason) {
    if (!this.conn) return;
    const c = this.conn;
    this.conn = null;
    clearInterval(this._hb);
    try {
      c.close();
    } catch {
      /* already closed */
    }
    if (!this.closed) this.cb.onClose && this.cb.onClose(reason);
  }

  drop(reason) {
    this.lost(reason);
  }

  send(msg) {
    if (!this.connected) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  /** Try to restore a dropped game. Host waits for the friend; guest re-dials. */
  async reconnect() {
    if (this.isHost) {
      if (this.peer && this.peer.disconnected && !this.peer.destroyed) this.peer.reconnect();
      if (!this.peer || this.peer.destroyed) {
        await this.openPeer(ID_PREFIX + this.code);
        this.peer.on('connection', (c) => this.accept(c));
      }
      this.status('Waiting for your friend to reconnect…');
      return;
    }
    if (!this.peer || this.peer.destroyed) await this.openPeer(undefined);
    else if (this.peer.disconnected) this.peer.reconnect();
    await this.dial();
  }

  /** Leave the room for good. */
  close() {
    this.closed = true;
    clearInterval(this._hb);
    try {
      if (this.conn && this.conn.open) this.conn.send({ t: 'bye' });
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      try {
        if (this.conn) this.conn.close();
        if (this.peer) this.peer.destroy();
      } catch {
        /* ignore */
      }
      this.conn = null;
      this.peer = null;
    }, 150);
  }
}
