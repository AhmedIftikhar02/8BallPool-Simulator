import { OnlineLink, PROTOCOL, cleanCode } from '../net/online.js';

const SITE = 'https://ahmediftikhar02.github.io/8BallPool-Simulator/';
const $ = (id) => document.getElementById(id);

/**
 * The "Play Online" screens: create / join a room, share the invite, and the
 * connection-lost dialog. Connects the network link to the game controller.
 */
export class OnlineUI {
  /**
   * @param {object} o { game, hud, settings, saveSettings, sound, enterGame(), goMenu() }
   */
  constructor(o) {
    Object.assign(this, o);
    this.link = null;
    this.peerName = 'Friend';
    $('menu-online').addEventListener('click', () => this.open());
    $('online-close').addEventListener('click', () => this.cancel());
    $('online-cancel').addEventListener('click', () => this.cancel());
    $('online-create').addEventListener('click', () => this.create());
    $('online-join').addEventListener('click', () => this.join());
    $('online-code').addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this.join();
    });
    $('online-name').addEventListener('keydown', (e) => e.stopPropagation());
    $('online-code').addEventListener('input', (e) => (e.target.value = cleanCode(e.target.value)));
    $('online-share').addEventListener('click', () => this.share());
    $('online-copy').addEventListener('click', () => this.copy());
    $('nl-retry').addEventListener('click', () => this.reconnect());
    $('nl-menu').addEventListener('click', () => {
      $('netlost').hidden = true;
      this.goMenu();
    });
    // Invite links: ...?join=CODE opens the join screen with the code filled in.
    const code = cleanCode(new URLSearchParams(location.search).get('join'));
    if (code) {
      setTimeout(() => {
        this.open();
        $('online-code').value = code;
      }, 300);
      history.replaceState(null, '', location.pathname);
    }
  }

  get myName() {
    return ($('online-name').value.trim() || 'Player').slice(0, 16);
  }

  open() {
    $('online-name').value = this.settings.playerName || 'Player 1';
    this.hud.showGame(this.settings.gameType || 'eight');
    this.view('home');
    this.error('');
    $('online').hidden = false;
  }

  view(which) {
    $('online-home').hidden = which !== 'home';
    $('online-wait').hidden = which !== 'wait';
  }

  error(t) {
    $('online-error').textContent = t || '';
  }

  status(t) {
    $('online-status').textContent = t || '';
  }

  saveName() {
    this.saveSettings({ playerName: this.myName });
  }

  busy(on) {
    $('online-create').disabled = on;
    $('online-join').disabled = on;
  }

  makeLink() {
    if (this.link) this.link.close();
    this.link = new OnlineLink({
      onOpen: () => this.onOpen(),
      onMessage: (m) => this.onMessage(m),
      onClose: (reason) => this.onClose(reason),
      onStatus: (t) => this.status(t),
    });
    return this.link;
  }

  async create() {
    this.game.gameType = this.hud.selectedGame(); // the host picks the game; the guest gets it in 'start'
    this.sound.unlock();
    this.saveName();
    this.error('');
    this.busy(true);
    const link = this.makeLink();
    try {
      const code = await link.host();
      $('online-room-code').textContent = code;
      this.status('Waiting for your friend to join…');
      this.view('wait');
    } catch (err) {
      this.error(err.message || String(err));
    }
    this.busy(false);
  }

  async join() {
    const code = cleanCode($('online-code').value);
    if (code.length < 4) {
      this.error('Enter the 4-letter room code');
      $('online-code').focus();
      return;
    }
    this.sound.unlock();
    this.saveName();
    this.error('');
    this.busy(true);
    $('online-room-code').textContent = code;
    $('online-share').parentElement.hidden = true;
    this.status('Connecting…');
    this.view('wait');
    const link = this.makeLink();
    try {
      await link.join(code);
    } catch (err) {
      this.view('home');
      this.error(err.message || String(err));
    }
    $('online-share').parentElement.hidden = false;
    this.busy(false);
  }

  inviteUrl() {
    const base = /^https?:$/.test(location.protocol) && !/^(localhost|127\.|\[::1\])/.test(location.hostname) ? location.origin + location.pathname : SITE;
    return `${base}?join=${this.link.code}`;
  }

  async share() {
    const code = this.link && this.link.code;
    if (!code) return;
    const url = this.inviteUrl();
    const text = `Play 8-ball pool with me! Room code: ${code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: '8 Ball Pool', text, url });
        return;
      }
    } catch {
      /* cancelled or not allowed: fall back to WhatsApp */
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, '_blank');
  }

  async copy() {
    const code = this.link && this.link.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      this.hud.toast('Code copied');
    } catch {
      this.hud.toast(`Room code: ${code}`, 3000);
    }
  }

  cancel() {
    if (this.link && !this.game.net) {
      this.link.close();
      this.link = null;
    }
    $('online').hidden = true;
  }

  // ------------------------------------------------------------ link events
  onOpen() {
    this.peerLeft = false;
    if (this.game.net) {
      // back after a drop: newest table wins on both phones
      $('netlost').hidden = true;
      this.hud.toast('Reconnected');
      this.game.netSendState('sync');
      return;
    }
    this.status('Connected — starting the match…');
    this.link.send({ t: 'hello', v: PROTOCOL, name: this.myName });
  }

  onMessage(m) {
    if (m.t === 'hello') {
      if (m.v !== PROTOCOL) {
        this.view('home');
        this.error('Your friend has a different version of the game. Update both and try again.');
        this.link.close();
        return;
      }
      this.peerName = String(m.name || 'Friend').slice(0, 16);
      if (this.link.isHost && !this.game.net) {
        $('online').hidden = true;
        this.enterGame();
        this.game.netHostStart(this.link, [this.myName, this.peerName], 0);
      } else if (this.link.isHost) {
        // A friend with no game on their phone (page reloaded, app restarted)
        // joined our running match: send them the table as it stands.
        $('netlost').hidden = true;
        this.game.netResume();
      }
      return;
    }
    if (m.t === 'start') {
      if (this.link.isHost) return;
      $('online').hidden = true;
      if (!this.game.net) this.enterGame();
      this.game.netStart(this.link, m);
      return;
    }
    if (m.t === 'bye') {
      this.peerLeft = true; // the channel closes right after: keep this message
      this.showLost(`${this.peerName} left the game.`, false);
      return;
    }
    this.game.netMessage(m);
  }

  onClose(reason) {
    if (this.peerLeft) return;
    if (this.game.net) this.showLost(`${reason}.`, true);
    else if (!$('online').hidden) {
      this.view('home');
      this.error(reason);
    }
  }

  showLost(text, canRetry) {
    $('nl-title').textContent = canRetry ? 'Connection lost' : 'Match ended';
    $('nl-text').textContent =
      text + (canRetry ? (this.link.isHost ? ` Your friend can rejoin with code ${this.link.code}.` : ' Tap Reconnect to rejoin.') : '');
    $('nl-retry').hidden = !canRetry;
    $('netlost').hidden = false;
  }

  async reconnect() {
    $('nl-text').textContent = 'Reconnecting…';
    try {
      await this.link.reconnect();
      if (this.link.isHost) $('nl-text').textContent = `Waiting for ${this.peerName} to rejoin (room ${this.link.code})…`;
    } catch (err) {
      $('nl-text').textContent = `${err.message || err}`;
    }
  }
}
