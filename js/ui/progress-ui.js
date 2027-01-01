/**
 * Screens for player progression: the home (main menu) header and daily
 * card, career, VS intro, achievements, locker, daily result, match summary,
 * celebrations and achievement toasts. Data comes from game/progress.js;
 * actions go back through the callbacks given to the constructor.
 */
import {
  profile,
  levelFromXp,
  LOCKER,
  CAREER,
  ACHIEVEMENTS,
  achievementProgress,
  itemState,
  buyItem,
  equipItem,
  equippedLook,
  newItemCount,
  markSeen,
  dailyState,
  dailyWeek,
  DAILY_TRIES,
  careerStagesCleared,
  findOpponent,
  trickState,
  trickOpen,
  spinState,
  doSpin,
  WHEEL,
  SPEED_SECONDS,
  backupStatus,
  snoozeBackupReminder,
  cupOpen,
  tourneyState,
  trophies,
  startTourney,
  abandonTourney,
} from '../game/progress.js';
import { CUPS, cupById, pairs, opponentSeat, ROUNDS, ROUND_SHORT } from '../game/tournament.js';
import { TRICKS } from '../game/tricks.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICON = {
  star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.2 1.2-3.6 2.4-4.6.2 1.5 1 2.6 2.1 2.6C11 8.5 11.3 5.6 12 3z"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  trophy: '<svg viewBox="0 0 24 24"><path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/></svg>',
  cue: '<svg viewBox="0 0 24 24"><path d="M4 20 18 6M17 4l3 3M5.5 16.5l2 2"/></svg>',
  target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/></svg>',
  map: '<svg viewBox="0 0 24 24"><path d="M9 4 4 6v14l5-2 6 2 5-2V4l-5 2zM9 4v14M15 6v14"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '✓',
};

function stars(n, total = 3) {
  let h = '<span class="stars">';
  for (let i = 0; i < total; i++) h += ICON.star.replace('<svg', `<svg class="${i < n ? 'on' : ''}"`);
  return h + '</span>';
}

function timeToMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const m = Math.max(0, Math.round((next - now) / 60000));
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

const LEVEL_NAME = { easy: 'Rookie', medium: 'Pro', hard: 'Legend' };

export class ProgressUI {
  /**
   * cb: {playerName(), startDaily(practice), startCareer(oppId), applyLook(), toMenu(), rematch(), sound}
   */
  constructor(cb) {
    this.cb = cb;
    $('menu-career').addEventListener('click', () => this.openCareer());
    $('menu-achievements').addEventListener('click', () => this.openAchievements());
    $('menu-locker').addEventListener('click', () => this.openLocker('cloth'));
    $('menu-tricks').addEventListener('click', () => this.openTricks());
    $('menu-speed').addEventListener('click', () => this.openSpeedIntro());
    $('menu-spin').addEventListener('click', () => this.openSpin());
    $('menu-profile').addEventListener('click', () => this.openProfile());
    $('menu-tourney').addEventListener('click', () => this.openTournament());
    $('pg-screen').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) this.act(b.dataset.act, b.dataset);
    });
    $('pg-pop').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) this.act(b.dataset.act, b.dataset);
    });
  }

  act(a, d) {
    if (a === 'close') this.closeScreen();
    else if (a === 'locker-tab') this.openLocker(d.kind);
    else if (a === 'buy') {
      if (buyItem(d.kind, d.id)) this.openLocker(d.kind);
    } else if (a === 'equip') {
      if (equipItem(d.kind, d.id)) this.cb.applyLook();
    } else if (a === 'ach-tab') this.openAchievements(d.group);
    else if (a === 'opp') this.openVs(d.id);
    else if (a === 'start-career') {
      this.closePop();
      this.closeScreen();
      this.cb.startCareer(d.id);
    } else if (a === 'daily') {
      this.cb.startDaily(false);
    } else if (a === 'daily-practice') {
      this.closePop();
      this.cb.startDaily(true);
    } else if (a === 'pop-close') this.closePop();
    else if (a === 'to-menu') {
      this.closePop();
      this.cb.toMenu();
    } else if (a === 'rematch' || a === 'next-frame') {
      this.closePop();
      this.cb.rematch();
    } else if (a === 'trick') {
      this.closePop();
      this.closeScreen();
      this.cb.startTrick(Number(d.i));
    } else if (a === 'trick-retry') {
      this.closePop();
      this.cb.retryTrick();
    } else if (a === 'trick-next') {
      this.closePop();
      this.cb.startTrick(Number(d.i));
    } else if (a === 'trick-levels') {
      this.closePop();
      this.cb.toMenu();
      this.openTricks();
    } else if (a === 'speed-start') {
      this.closePop();
      this.cb.startSpeed();
    } else if (a === 'spin-go') this.spinWheel();
    else if (a === 'profile-stats') this.cb.openStats();
    else if (a === 'tourney-cup') {
      if (startTourney(d.id, this.cb.playerName())) this.openTournament();
    } else if (a === 'tourney-play') {
      this.closePop();
      this.closeScreen();
      this.cb.startTourneyMatch();
    } else if (a === 'tourney-open') {
      this.closePop();
      this.cb.toMenu();
      this.openTournament();
    } else if (a === 'tourney-new') this.openCups();
    else if (a === 'tourney-leave') {
      if (d.armed) {
        abandonTourney();
        this.openTournament();
      } else {
        const b = document.querySelector('[data-act=tourney-leave]');
        b.dataset.armed = '1';
        b.textContent = 'Tap again to leave';
      }
    }
    else if (a === 'backup-later') {
      snoozeBackupReminder(7);
      this.closePop();
    } else if (a === 'backup-now') {
      snoozeBackupReminder(3); // seen: do not ask again at every start (a backup clears it anyway)
      this.closePop();
      this.openProfile(true);
    } else if (a === 'tut-start') {
      this.closePop();
      this.closeScreen();
      this.cb.startTutorial();
    } else if (a === 'tut-skip') this.closePop();
    else if (a === 'tut-ai') {
      this.closePop();
      this.cb.toMenu();
      this.cb.openAiSetup();
    }
    else if (a === 'replay') {
      this.closePop();
      this.cb.replay && this.cb.replay();
    }
  }

  closeScreen() {
    $('pg-screen').hidden = true;
    $('menu').style.visibility = '';
    this.renderHome();
  }

  closePop() {
    $('pg-pop').hidden = true;
    $('pg-fx').innerHTML = '';
  }

  // --------------------------------------------------------------- home
  /** Level, XP, coins, the daily card and the menu sub-labels. */
  renderHome() {
    const p = profile();
    const lv = levelFromXp(p.xp);
    $('home-name').textContent = this.cb.playerName();
    $('home-lv').querySelector('span').textContent = lv.level;
    $('home-lv').style.setProperty('--p', Math.round((100 * lv.into) / lv.need));
    $('home-xp').style.width = `${(100 * lv.into) / lv.need}%`;
    $('home-xp-text').textContent = `Level ${lv.level} · ${lv.into.toLocaleString()} / ${lv.need.toLocaleString()} XP`;
    $('home-coins').textContent = p.coins.toLocaleString();
    const done = ACHIEVEMENTS.filter((a) => p.ach[a.id]).length;
    $('ach-sub').textContent = `${done} / ${ACHIEVEMENTS.length}`;
    const fresh = newItemCount();
    $('locker-badge').hidden = !fresh;
    $('locker-badge').textContent = fresh;
    $('locker-sub').textContent = fresh ? `${fresh} new` : 'cloth · cues · tables';
    $('career-sub').textContent = this.careerLabel();
    const cleared = TRICKS.filter((t) => trickState(t.id).stars > 0).length;
    const starsN = TRICKS.reduce((n, t) => n + trickState(t.id).stars, 0);
    $('tricks-sub').textContent = cleared ? `${cleared}/${TRICKS.length} · ${starsN}★` : `${TRICKS.length} levels`;
    $('speed-sub').textContent = p.speed.best ? `best ${p.speed.best} ball${p.speed.best === 1 ? '' : 's'}` : '2 minutes';
    const ts = tourneyState();
    const tOpp = ts && !ts.done ? opponentSeat(ts) : null;
    $('tourney-sub').textContent = tOpp !== null ? `${cupById(ts.cup).name} · ${ROUND_SHORT[ts.round]}` : 'knockout · 3 matches';
    const bk = backupStatus();
    $('profile-badge').hidden = !bk.stale;
    $('profile-sub').textContent = bk.stale ? 'back up' : 'name · stats · backup';
    const spin = spinState();
    $('spin-badge').hidden = !spin.ready;
    $('spin-sub').textContent = spin.ready ? 'free spin ready' : `next in ${timeToMidnight()}`;
    this.renderDaily();
  }

  careerLabel() {
    const p = profile();
    for (let s = 0; s < CAREER.length; s++) {
      const next = CAREER[s].opponents.find((o) => !p.career.beaten[o.id]);
      if (next) return `Stage ${s + 1} · ${CAREER[s].city} · next: ${next.name}`;
    }
    return 'World champion · replay any match';
  }

  renderDaily() {
    const d = dailyState();
    const week = dailyWeek();
    const title = `${d.name} · ${d.variant}`;
    const dayName = new Date().toLocaleDateString('en', { weekday: 'short' });
    let body;
    if (d.done) {
      body = `<div class="hd-eye">Daily challenge · ${dayName} · done</div>
        <div class="hd-title">${esc(title)}</div>
        <div style="display:flex;align-items:center;gap:8px">${stars(d.stars)}<span class="hd-sub">${d.stars ? `in ${d.tries} ${d.tries > 1 ? 'tries' : 'try'}` : 'no stars today'}</span></div>
        <div class="hd-sub">New shot in ${timeToMidnight()}</div>`;
    } else {
      body = `<div class="hd-eye">Daily challenge · ${dayName}</div>
        <div class="hd-title">${esc(title)}</div>
        <div class="hd-sub">One shot, ${DAILY_TRIES} tries: ★★★ first try, ★★ second, ★ third.</div>`;
    }
    const streak = d.streak
      ? `<div class="hd-streak">${ICON.flame}<span>${d.streak}-DAY STREAK</span><span class="hd-sub">· best ${d.bestStreak}</span></div>`
      : `<div class="hd-streak">${ICON.flame}<span>START A STREAK TODAY</span>${d.bestStreak ? `<span class="hd-sub">· best ${d.bestStreak}</span>` : ''}</div>`;
    const days = `<div class="hd-week">${week.map((w) => `<div class="hd-day ${w.done ? 'done' : ''} ${w.today ? 'today' : ''}"><i>${w.done ? ICON.check : w.today ? '!' : ''}</i>${w.label}</div>`).join('')}</div>`;
    const btn = d.done
      ? `<button class="btn" data-act="daily-practice-home">Practice this shot <small>no rewards</small></button>`
      : `<button class="btn primary" data-act="daily-home">Play today's shot <small>${d.triesLeft} ${d.triesLeft === 1 ? 'try' : 'tries'} left</small></button>`;
    const card = $('home-daily');
    card.innerHTML = body + streak + days + btn;
    card.querySelector('button').onclick = () => this.cb.startDaily(d.done);
  }

  // ------------------------------------------------------------- screens
  screen(title, inner) {
    const p = profile();
    const lv = levelFromXp(p.xp);
    $('pg-screen').innerHTML = `<div class="pg-wrap">
      <div class="pg-head"><div class="lv-badge" style="--p:${Math.round((100 * lv.into) / lv.need)}"><span>${lv.level}</span></div>
      <h2>${title}</h2><div class="coin-pill"><span class="coin"></span><b>${p.coins.toLocaleString()}</b></div>
      <button class="icon-btn" data-act="close" aria-label="Close">${ICON.close}</button></div>
      <div class="pg-body">${inner}</div></div>`;
    $('pg-screen').hidden = false;
    $('menu').style.visibility = 'hidden'; // full screen: nothing of the menu shows through
  }

  openCareer() {
    const p = profile();
    const cleared = careerStagesCleared();
    const cur = Math.min(cleared, CAREER.length - 1);
    this._stage = this._stage === undefined ? cur : this._stage;
    const path = CAREER.map((s, i) => {
      const state = i < cleared ? 'done' : i === cleared ? 'cur' : 'locked';
      return `<div class="pg-city ${state}"><div class="pg-node">${i < cleared ? ICON.check : i + 1}</div>${esc(s.city)}</div>${i < CAREER.length - 1 ? `<div class="pg-link ${i < cleared ? 'done' : ''}"></div>` : ''}`;
    }).join('');
    const stage = CAREER[cur];
    const nextIdx = stage.opponents.findIndex((o) => !p.career.beaten[o.id]);
    const cards = stage.opponents
      .map((o, i) => {
        const beaten = !!p.career.beaten[o.id];
        const open = beaten || i === nextIdx || nextIdx === -1;
        const cls = beaten ? 'beaten' : open ? 'next' : 'locked';
        const foot = beaten ? `${ICON.check} beaten · play again` : open ? `<span class="coin"></span>${o.prize} · race to ${o.raceTo}` : `${ICON.lock} ${o.boss ? 'stage boss' : 'locked'}`;
        return `<button class="pg-opp ${cls}" ${open ? `data-act="opp" data-id="${o.id}"` : 'disabled'}>
          <div class="pg-opp-top"><div class="pg-av" style="background:${o.color}">${esc(o.name[0])}</div><div><b>${esc(o.name)}</b><div class="pg-nick">"${esc(o.nick)}"</div></div></div>
          <div>${o.tags.map((t) => `<span class="pg-tag">${esc(t)}</span>`).join('')}<span class="pg-tag">${LEVEL_NAME[o.level]}</span></div>
          <div class="pg-foot">${foot}</div></button>`;
      })
      .join('');
    this.screen(
      'Career',
      `<div class="pg-path">${path}</div>
      <div class="pg-stagehead"><b>Stage ${cur + 1} · ${esc(stage.venue)}</b><span>Beat all four to move on · reward: ${esc(stage.reward)}</span></div>
      <div class="pg-opps">${cards}</div>`
    );
  }

  openVs(id) {
    const f = findOpponent(id);
    if (!f) return;
    const o = f.opp;
    const p = profile();
    const lv = levelFromXp(p.xp).level;
    $('pg-pop').innerHTML = `<div class="pg-vs">
      <div class="pg-side"><div class="pg-bigav you">${esc((this.cb.playerName() || 'Y')[0])}</div><b>${esc(this.cb.playerName())}</b><span>Level ${lv}</span></div>
      <div class="pg-mid"><div class="hd-eye">Career · ${esc(f.stage.city)} · match ${f.index + 1} of 4</div><div class="pg-vsword">VS</div>
        <div class="hd-sub">${o.game === 'nine' ? '9-ball' : '8-ball'} · race to ${o.raceTo} frame${o.raceTo > 1 ? 's' : ''} · AI ${LEVEL_NAME[o.level]}</div>
        <div class="coin-pill"><span class="coin"></span>${o.prize} coins · +${o.xp} XP</div>
        <div class="pg-actions"><button class="btn ghost" data-act="pop-close">Back</button><button class="btn primary" data-act="start-career" data-id="${o.id}">Start match</button></div></div>
      <div class="pg-side"><div class="pg-bigav" style="background:${o.color}">${esc(o.name[0])}</div><b>${esc(o.name)}</b><span class="pg-nick">"${esc(o.nick)}"</span><span class="pg-blurb">${esc(o.blurb)}</span></div>
    </div>`;
    $('pg-pop').hidden = false;
  }

  openAchievements(group = 'all') {
    const p = profile();
    const groups = [['all', 'All'], ['shots', 'Shots'], ['matches', 'Matches'], ['daily', 'Daily'], ['career', 'Career'], ['arcade', 'Arcade']];
    const list = ACHIEVEMENTS.filter((a) => group === 'all' || a.group === group);
    const done = ACHIEVEMENTS.filter((a) => p.ach[a.id]).length;
    const icon = { shots: ICON.target, matches: ICON.trophy, daily: ICON.flame, career: ICON.map, arcade: ICON.star };
    // finished first, then closest to done
    const order = list
      .map((a) => ({ a, pr: achievementProgress(a) }))
      .sort((x, y) => (y.pr.done ? 2 : y.pr.goal ? y.pr.value / y.pr.goal : 0) - (x.pr.done ? 2 : x.pr.goal ? x.pr.value / x.pr.goal : 0));
    const cards = order
      .map(({ a, pr }) => {
        const bar = !pr.done && pr.goal ? `<div class="pg-prog"><i style="width:${(100 * pr.value) / pr.goal}%"></i></div>` : '';
        const count = !pr.done && pr.goal ? ` · ${pr.value}/${pr.goal}` : '';
        return `<div class="pg-ach ${pr.done ? 'done' : ''}"><div class="pg-medal">${icon[a.group]}</div><div class="pg-ach-text"><b>${esc(a.name)}</b><span>${esc(a.desc)}${count}</span>${bar}</div><div class="pg-ach-coins"><span class="coin"></span>${a.coins}</div></div>`;
      })
      .join('');
    this.screen(
      'Achievements',
      `<div class="pg-tabs">${groups.map(([g, n]) => `<button class="pg-tab ${g === group ? 'on' : ''}" data-act="ach-tab" data-group="${g}">${n}${g === 'all' ? ` · ${done}/${ACHIEVEMENTS.length}` : ''}</button>`).join('')}</div>
      <div class="pg-achs">${cards}</div>`
    );
  }

  openLocker(kind = 'cloth') {
    const p = profile();
    markSeen(kind);
    const tabs = [['cloth', 'Cloth'], ['cue', 'Cues'], ['wood', 'Table wood']];
    const items = LOCKER[kind]
      .map((it) => {
        const st = itemState(kind, it);
        const eq = p.equipped[kind] === it.id;
        const sw = kind === 'cue' ? `<div class="pg-cueart" style="background:${it.swatch}"></div>` : `<div class="pg-swatch" style="background:${it.swatch}"></div>`;
        let foot;
        let act = '';
        if (eq) foot = '<span class="pg-eq">Equipped</span>';
        else if (st.owned) {
          foot = '<span>Tap to equip</span>';
          act = `data-act="equip" data-kind="${kind}" data-id="${it.id}"`;
        } else if (st.price) {
          foot = `<span class="coin"></span>${st.price}${st.canBuy ? ' · buy' : ''}`;
          if (st.canBuy) act = `data-act="buy" data-kind="${kind}" data-id="${it.id}"`;
        } else foot = `${ICON.lock}${esc(st.locked)}`;
        return `<button class="pg-item ${eq ? 'sel' : ''} ${!st.owned && !st.canBuy ? 'locked' : ''}" ${act} ${act ? '' : 'tabindex="-1"'}>${sw}<b>${esc(it.name)}</b><span class="pg-req">${foot}</span></button>`;
      })
      .join('');
    this.screen(
      'Locker',
      `<div class="pg-tabs">${tabs.map(([k, n]) => `<button class="pg-tab ${k === kind ? 'on' : ''}" data-act="locker-tab" data-kind="${k}">${n}</button>`).join('')}</div>
      <div class="pg-items">${items}</div>
      <p class="hd-sub" style="margin:10px 0 0">Looks only: nothing here changes how the balls play. The table reloads to show a new look.</p>`
    );
  }

  // ---------------------------------------------------------- trick shots
  openTricks() {
    const total = TRICKS.reduce((n, t) => n + trickState(t.id).stars, 0);
    const cur = TRICKS.findIndex((t, i) => trickOpen(i) && !trickState(t.id).stars);
    const cards = TRICKS.map((t, i) => {
      const st = trickState(t.id);
      const open = trickOpen(i);
      return `<button class="tr-card ${open ? '' : 'locked'} ${i === cur ? 'cur' : ''}" ${open ? `data-act="trick" data-i="${i}"` : 'disabled'}>
        <span class="tr-n">${open ? i + 1 : ICON.lock}</span><b>${esc(t.name)}</b>${stars(st.stars)}</button>`;
    }).join('');
    this.screen(
      'Trick Shots',
      `<div class="pg-stagehead"><b>${total} / ${TRICKS.length * 3} stars</b><span>Clear each trick in one shot · ★★★ first try, ★★ in three, ★ after · a star opens the next level</span></div>
      <div class="tr-grid">${cards}</div>`
    );
  }

  showTrickResult(res, level, index, hasNext) {
    const titles = ['', 'Made it', 'Nice trick', 'Perfect trick!'];
    const rewards = res.newStars || res.first
      ? `<div class="pg-rewards"><div><span class="coin"></span><b>+${res.coins}</b><span>coins</span></div><div><b class="gold">XP</b><b>+${res.xp}</b><span>experience</span></div><div>${ICON.star}<b>+${res.newStars}</b><span>new stars</span></div></div>`
      : `<p class="hd-sub">No new stars — you already have ${'★'.repeat(trickState(level.id).stars)} here.</p>`;
    $('pg-pop').innerHTML = `<div class="pg-card pg-result split">
      <div class="pr-l"><div class="hd-eye">Trick ${index + 1} · ${esc(level.name)}</div>
      <div class="pg-bigstars">${stars(res.stars)}</div>
      <h3>${titles[res.stars]}</h3></div>
      <div class="pr-r">${rewards}${this.unlockLines(res)}</div>
      <div class="pg-actions"><button class="btn ghost" data-act="trick-levels">Levels</button><button class="btn ghost" data-act="trick-retry">Retry</button>${hasNext ? `<button class="btn primary" data-act="trick-next" data-i="${index + 1}">Next trick</button>` : ''}</div></div>`;
    $('pg-pop').hidden = false;
    if (res.stars === 3) this.confetti();
    this.toastAchievements(res.achievements);
  }

  // ------------------------------------------------------------ speed pool
  speedBest() {
    return profile().speed.best;
  }

  openSpeedIntro() {
    const best = profile().speed.best;
    $('pg-pop').innerHTML = `<div class="pg-card pg-result ${best ? 'split' : ''}">
      <div class="pr-l"><div class="hd-eye">Speed Pool</div>
      <h3>${SPEED_SECONDS / 60} minutes on the clock</h3>
      <p class="hd-sub">Pot as many balls as you can. The clock starts with your break. Clear the table for +15 s; a scratch costs 5 s. Pot on shots in a row for a streak.</p></div>
      ${best ? `<div class="pr-r"><div class="speed-big">${best}</div><p class="hd-sub">your best</p></div>` : ''}
      <div class="pg-actions"><button class="btn ghost" data-act="pop-close">Back</button><button class="btn primary" data-act="speed-start">Start</button></div></div>`;
    $('pg-pop').hidden = false;
  }

  showSpeedResult(res) {
    $('pg-pop').innerHTML = `<div class="pg-card pg-result split">
      <div class="pr-l"><div class="hd-eye">Speed Pool · time!</div>
      <div class="speed-big">${res.score}</div>
      <h3>${res.newBest ? 'New best!' : `ball${res.score === 1 ? '' : 's'} potted`}</h3>
      <p class="hd-sub">${res.newBest ? `You beat your old record.` : `Best: ${res.best}`}</p></div>
      <div class="pr-r"><div class="pg-rewards"><div><span class="coin"></span><b>+${res.coins}</b><span>coins</span></div><div><b class="gold">XP</b><b>+${res.xp}</b><span>experience</span></div></div>
      ${this.unlockLines(res)}</div>
      <div class="pg-actions"><button class="btn ghost" data-act="to-menu">Menu</button><button class="btn primary" data-act="speed-start">Play again</button></div></div>`;
    $('pg-pop').hidden = false;
    if (res.newBest) this.confetti();
    this.toastAchievements(res.achievements);
  }

  // ----------------------------------------------------------- tournament
  /** The current bracket, or the cups to choose from. */
  openTournament() {
    const st = tourneyState();
    if (!st) return this.openCups();
    this.openBracket(st);
  }

  openCups() {
    const cards = CUPS.map((c) => {
      const open = cupOpen(c.id);
      const won = trophies(c.id);
      const path = c.levels.map((l) => LEVEL_NAME[l]).join(' → ');
      const need = c.unlock ? cupById(c.unlock).name : '';
      return `<button class="tc-card ${open ? '' : 'locked'}" ${open ? `data-act="tourney-cup" data-id="${c.id}"` : 'disabled'} style="--cup:${c.color}">
        <div class="tc-top"><span class="tc-cup">${ICON.trophy}</span><b>${esc(c.name)}</b>${won ? `<span class="tc-won">${won}×</span>` : ''}</div>
        <span class="tc-blurb">${esc(c.blurb)}</span>
        <span class="tc-path">AI: ${path}</span>
        <span class="tc-prize">${open ? `<span class="coin"></span>${c.prize[3].toLocaleString()} to the champion` : `${ICON.lock} Win the ${esc(need)} to unlock`}</span>
      </button>`;
    }).join('');
    this.screen(
      'Tournament',
      `<div class="pg-stagehead"><b>Knockout · 8 players</b><span>You play three matches: quarter-final, semi-final, final. One frame each.</span></div>
      <div class="tc-cups">${cards}</div>`
    );
  }

  /** Bracket: QF → SF → Final → champion, with the next match and its button. */
  openBracket(st) {
    const cup = cupById(st.cup);
    const P = st.players;
    const nameCell = (seat, r) => {
      if (seat === undefined || seat === null) return '<div class="tb-p tbd">—</div>';
      const w = st.winners[r];
      const decided = w && w.length;
      const cls = [P[seat].you ? 'you' : '', decided ? (w.includes(seat) ? 'win' : 'lose') : ''].join(' ');
      return `<div class="tb-p ${cls}"><i style="background:${P[seat].color}"></i>${esc(P[seat].name)}</div>`;
    };
    const col = (r) => {
      const known = r === 0 || (st.winners[r - 1] && st.winners[r - 1].length);
      const list = known ? pairs(st, r) : Array.from({ length: [4, 2, 1][r] }, () => [null, null]);
      return `<div class="tb-col"><div class="tb-h">${['Quarter-finals', 'Semi-finals', 'Final'][r]}</div><div class="tb-ms">${list.map(([a, b]) => `<div class="tb-m ${a === 0 || b === 0 ? 'mine' : ''}">${nameCell(a, r)}${nameCell(b, r)}</div>`).join('')}</div></div>`;
    };
    const champ = st.done ? P[st.winners[2][0]] : null;
    const champCol = `<div class="tb-col"><div class="tb-h">Champion</div><div class="tb-ms"><div class="tb-champ ${champ && champ.you ? 'you' : ''}">${ICON.trophy}<b>${champ ? esc(champ.name) : '?'}</b></div></div></div>`;
    const opp = opponentSeat(st);
    let status;
    if (opp !== null) {
      const o = P[opp];
      status = `<div class="tb-next"><div><div class="hd-eye">${esc(cup.name)} · next match</div><b>${ROUNDS[st.round]} vs ${esc(o.name)}</b><span class="hd-sub"> "${esc(o.nick)}" · AI ${LEVEL_NAME[cup.levels[st.round]]} · one frame</span></div>
        <div class="tb-btns"><button class="btn ghost" data-act="tourney-leave">Leave</button><button class="btn primary" data-act="tourney-play">Play ${ROUNDS[st.round].toLowerCase()}</button></div></div>`;
    } else {
      const youWon = champ && champ.you;
      status = `<div class="tb-next"><div><div class="hd-eye">${esc(cup.name)} · finished</div><b>${youWon ? 'You are the champion!' : `${esc(champ.name)} won the ${esc(cup.name)}`}</b></div>
        <div class="tb-btns"><button class="btn primary" data-act="tourney-new">New tournament</button></div></div>`;
    }
    this.screen('Tournament', `${status}<div class="tb">${col(0)}${col(1)}${col(2)}${champCol}</div>`);
  }

  // -------------------------------------------------------------- profile
  /** Name, level, a few headline numbers, detailed stats and the backup code. */
  openProfile(focusBackup = false) {
    const p = profile();
    const lv = levelFromXp(p.xp);
    const name = this.cb.playerName();
    const stars = TRICKS.reduce((n, t) => n + trickState(t.id).stars, 0);
    const achDone = ACHIEVEMENTS.filter((a) => p.ach[a.id]).length;
    const c = p.counters;
    const tiles = [
      [`${c.wins}/${c.matches}`, 'matches won'],
      [c.bestRun, 'best run'],
      [`${stars}/${TRICKS.length * 3}`, 'trick stars'],
      [p.speed.best, 'speed pool best'],
      [p.daily.bestStreak, 'best daily streak'],
      [`${achDone}/${ACHIEVEMENTS.length}`, 'achievements'],
    ]
      .map(([v, l]) => `<div class="pf-tile"><b>${esc(v)}</b><span>${l}</span></div>`)
      .join('');
    this.screen(
      'Profile',
      `<div class="pf">
        <div class="pf-main">
          <div class="pf-who">
            <div class="pg-bigav you pf-av" id="pf-av">${esc((name || 'P')[0].toUpperCase())}</div>
            <div class="pf-id">
              <label class="pf-label" for="pf-name">Your name</label>
              <div class="pf-name-row"><input id="pf-name" maxlength="16" value="${esc(name)}" autocomplete="off" spellcheck="false"><button class="btn primary" id="pf-save" type="button">Save</button></div>
              <span class="pf-saved" id="pf-saved"></span>
            </div>
          </div>
          <div class="pf-level"><span>Level ${lv.level}</span><div class="pg-lvbar"><i style="width:${(100 * lv.into) / lv.need}%"></i></div><span>${lv.into.toLocaleString()} / ${lv.need.toLocaleString()} XP</span></div>
          <div class="pf-tiles">${tiles}</div>
          <button class="btn" data-act="profile-stats" type="button">Detailed stats</button>
        </div>
        <div class="pf-backup" id="pf-backup"><h3 class="pf-h">Backup</h3></div>
      </div>`
    );
    this.cb.renderBackup($('pf-backup'));
    const input = $('pf-name');
    const saveName = () => {
      const v = input.value.trim().slice(0, 16) || 'Player 1';
      input.value = v;
      this.cb.setPlayerName(v);
      $('pf-av').textContent = v[0].toUpperCase();
      $('pf-saved').textContent = 'Saved';
      setTimeout(() => $('pf-saved') && ($('pf-saved').textContent = ''), 1800);
    };
    $('pf-save').addEventListener('click', saveName);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveName();
        input.blur();
      }
    });
    if (focusBackup) {
      const b = $('pf-backup');
      b.classList.add('pf-focus');
      b.scrollIntoView({ block: 'nearest' });
    }
  }

  /** Once per visit to the menu at most: a card asking to back up valuable, unsaved progress. */
  maybeRemindBackup() {
    if (this._reminded || !$('pg-pop').hidden || !$('pg-screen').hidden) return false;
    const st = backupStatus();
    if (!st.remind) return false;
    this._reminded = true;
    const p = profile();
    const lv = levelFromXp(p.xp).level;
    const stars = TRICKS.reduce((n, t) => n + trickState(t.id).stars, 0);
    $('pg-pop').innerHTML = `<div class="pg-card pg-result">
      <div class="hd-eye">Keep your progress safe</div>
      <h3>Back up in one tap</h3>
      <p class="hd-sub">Level ${lv} · ${p.coins.toLocaleString()} coins · ${stars}★ live only on this phone. If you change phones or delete the game, a backup code brings it all back.</p>
      <div class="pg-actions"><button class="btn ghost" data-act="backup-later">Later</button><button class="btn primary" data-act="backup-now">Back up now</button></div></div>`;
    $('pg-pop').hidden = false;
    return true;
  }

  // ------------------------------------------------------------- tutorial
  /** First visit: offer the one-minute tutorial. */
  offerTutorial() {
    $('pg-pop').innerHTML = `<div class="pg-card pg-result">
      <div class="hd-eye">Welcome</div>
      <h3>New to the table?</h3>
      <p class="hd-sub">Learn to aim, shoot and spin in one minute, with five real shots. You get 100 coins at the end.</p>
      <div class="pg-actions"><button class="btn ghost" data-act="tut-skip">Skip</button><button class="btn primary" data-act="tut-start">Start tutorial</button></div></div>`;
    $('pg-pop').hidden = false;
  }

  showTutorialDone(res) {
    const rewards = res.first
      ? `<div class="pg-rewards"><div><span class="coin"></span><b>+${res.coins}</b><span>coins</span></div><div><b class="gold">XP</b><b>+${res.xp}</b><span>experience</span></div></div>`
      : '';
    $('pg-pop').innerHTML = `<div class="pg-card pg-result">
      <div class="hd-eye">Tutorial complete</div>
      <h3>You're ready!</h3>
      <p class="hd-sub">Aim, power, spin and cut shots: that is the whole game. Try it against the AI, or take on today's daily shot.</p>
      ${rewards}${this.unlockLines(res)}
      <div class="pg-actions"><button class="btn ghost" data-act="to-menu">Menu</button><button class="btn primary" data-act="tut-ai">Play the AI</button></div></div>`;
    $('pg-pop').hidden = false;
    this.confetti();
    this.toastAchievements(res.achievements);
  }

  // --------------------------------------------------------------- streak
  /** "x2 streak +12 coins" chip; "On fire" from the third in a row. */
  streak(n, mult, coins) {
    document.querySelectorAll('.streak-chip').forEach((e) => e.remove());
    const el = document.createElement('div');
    el.className = `streak-chip ${n >= 3 ? 'fire' : ''}`;
    el.innerHTML = `<span class="mult">×${mult}</span><span>${n >= 3 ? `🔥 On fire · ${n} in a row` : `${n} in a row`}</span>${coins ? `<span class="coin"></span><b>+${coins}</b>` : ''}`;
    document.body.append(el);
    setTimeout(() => el.remove(), 2400);
  }

  // ----------------------------------------------------------- spin wheel
  wheelSvg() {
    const n = WHEEL.length;
    const a = 360 / n;
    let h = '<svg class="wheel" viewBox="-100 -100 200 200">';
    WHEEL.forEach((w, i) => {
      const a0 = ((i * a - 90 - a / 2) * Math.PI) / 180;
      const a1 = (((i + 1) * a - 90 - a / 2) * Math.PI) / 180;
      const x0 = 96 * Math.cos(a0), y0 = 96 * Math.sin(a0), x1 = 96 * Math.cos(a1), y1 = 96 * Math.sin(a1);
      h += `<path d="M0 0L${x0.toFixed(2)} ${y0.toFixed(2)}A96 96 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}Z" fill="${w.color}" stroke="#d4b06a" stroke-width="1.2"/>`;
      const label = w.kind === 'coins' ? `${w.label} ●` : w.label;
      h += `<text transform="rotate(${i * a}) translate(0 -62)" text-anchor="middle" dominant-baseline="middle" fill="#f3efe4" font-size="${label.length > 6 ? 10 : 13}" font-weight="700" font-family="sans-serif">${esc(label)}</text>`;
    });
    return h + '<circle r="97" fill="none" stroke="#b48d45" stroke-width="4"/></svg>';
  }

  openSpin() {
    const st = spinState();
    this._spinRot = 0;
    $('pg-pop').innerHTML = `<div class="pg-card pg-result split spin-pop">
      <div class="pr-l"><div class="wheel-wrap"><div class="pin"></div>${this.wheelSvg()}<div class="hub"></div></div></div>
      <div class="pr-r"><div class="hd-eye">Daily spin</div>
      <h3>${st.ready ? 'One free spin a day' : 'Come back tomorrow'}</h3>
      <div id="spin-out" class="hd-sub">${st.ready ? 'Coins, XP, or a Mystery item from the Locker.' : `Next spin in ${timeToMidnight()}`}</div></div>
      <div class="pg-actions"><button class="btn ghost" data-act="pop-close">Close</button>${st.ready ? '<button class="btn primary" id="spin-go" data-act="spin-go">Spin</button>' : ''}</div></div>`;
    $('pg-pop').hidden = false;
  }

  spinWheel() {
    const btn = $('spin-go');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const res = doSpin();
    if (!res) return;
    const a = 360 / WHEEL.length;
    const jitter = (Math.random() - 0.5) * a * 0.6;
    const rot = 360 * 6 - res.index * a + jitter;
    const wheel = document.querySelector('#pg-pop svg.wheel');
    wheel.style.transform = `rotate(${rot}deg)`;
    // clicks slowing down with the wheel
    const s = this.cb.sound;
    let t = 0;
    let step = 40;
    const tick = () => {
      if (t > 4300 || $('pg-pop').hidden) return;
      s && s.chime && s.chime('wheel');
      step *= 1.085;
      t += step;
      setTimeout(tick, step);
    };
    tick();
    setTimeout(() => {
      if (!$('spin-out')) return;
      let text;
      if (res.item) text = `Mystery item: <b>${esc(res.item.item.name)}</b> — equip it in the Locker`;
      else if (res.seg.kind === 'xp') text = `<b>+${res.xp} XP</b>`;
      else text = `<span class="coin"></span> <b>+${res.coins} coins</b>`;
      $('spin-out').innerHTML = `<div class="hd-title" style="margin-top:6px">You won</div><div style="font-size:16px;margin-top:4px">${text}</div>${this.unlockLines(res)}`;
      btn.remove();
      s && s.chime && s.chime('coin');
      if (res.item || res.seg.n >= 250) this.confetti();
      this.renderHome();
      this.toastAchievements(res.achievements);
    }, 4700);
  }

  // -------------------------------------------------------------- popups
  /** Daily challenge finished: stars and rewards. */
  showDailyResult(res, name) {
    const titles = ['Not today', 'Made it', 'Nice shot', 'Perfect shot!'];
    const subs = ['No stars this time. A new shot comes tomorrow, and the streak still counts.', 'Potted on the third try.', 'Potted on the second try.', 'Potted on the first try.'];
    $('pg-pop').innerHTML = `<div class="pg-card pg-result split">
      <div class="pr-l"><div class="hd-eye">Daily challenge · ${esc(name)}</div>
      <div class="pg-bigstars">${stars(res.stars)}</div>
      <h3>${titles[res.stars]}</h3><p class="hd-sub">${subs[res.stars]}</p></div>
      <div class="pr-r"><div class="pg-rewards"><div><span class="coin"></span><b>+${res.coins}</b><span>coins</span></div><div><b class="gold">XP</b><b>+${res.xp}</b><span>experience</span></div><div>${ICON.flame}<b>${res.streak} day${res.streak > 1 ? 's' : ''}</b><span>streak</span></div></div>
      ${this.unlockLines(res)}</div>
      <div class="pg-actions"><button class="btn ghost" data-act="daily-practice">Practice it</button><button class="btn primary" data-act="to-menu">Done</button></div>
      <p class="hd-sub pr-foot">New daily shot in ${timeToMidnight()}</p></div>`;
    $('pg-pop').hidden = false;
    if (res.stars === 3) this.confetti();
    this.toastAchievements(res.achievements);
  }

  unlockLines(res) {
    let h = '';
    if (res.levelUp) h += `<div class="pg-unlock"><div class="lv-badge" style="--p:100"><span>${res.levelUp}</span></div><div><div class="hd-eye">Level up!</div><b>Level ${res.levelUp}</b></div></div>`;
    for (const u of res.unlocks || []) {
      const sw = u.kind === 'cue' ? `<div class="pg-cueart" style="background:${u.item.swatch}"></div>` : `<div class="pg-swatch sm" style="background:${u.item.swatch}"></div>`;
      h += `<div class="pg-unlock">${sw}<div><div class="hd-eye">Unlocked</div><b>${esc(u.item.name)}</b><span class="hd-sub"> · equip it in the Locker</span></div></div>`;
    }
    return h;
  }

  /**
   * End of a match or frame.
   * info: {winnerName, reason, youWon (true/false/null for local 2P), frame:{score:[a,b], raceTo, over}, summary (recordMatch result) | null, opp}
   */
  showMatchEnd(info) {
    if (info.tourney) return this.showTourneyMatchEnd(info);
    const youWon = info.youWon;
    const frameOnly = info.frame && !info.frame.over;
    const title = frameOnly ? (youWon ? 'Frame won' : 'Frame lost') : youWon === null ? `${esc(info.winnerName)} wins` : youWon ? 'Victory' : 'Defeat';
    const eye = info.frame ? `Career · ${esc(info.opp.name)} · ${info.frame.score[0]}–${info.frame.score[1]} (race to ${info.frame.raceTo})` : 'Game over';
    let right = '';
    let rows = '';
    if (info.summary) {
      const s = info.summary;
      rows = s.rows.map(([l, x]) => `<div class="pg-row"><span>${esc(l)}</span><b>+${x} XP</b></div>`).join('');
      rows += `<div class="pg-row total"><span>Total</span><b>+${s.xp} XP · +${s.coins} coins</b></div>`;
      const lv = s.level;
      right = `<div class="pg-lvline"><div class="lv-badge" style="--p:${Math.round((100 * lv.into) / lv.need)}"><span>${lv.level}</span></div><div><div class="hd-eye">${s.levelUp ? 'Level up!' : 'Level'}</div><b>Level ${lv.level}</b></div></div>
        <div class="pg-lvbar"><i style="width:${(100 * lv.into) / lv.need}%"></i></div><div class="hd-sub">${lv.into.toLocaleString()} / ${lv.need.toLocaleString()} XP to level ${lv.level + 1}</div>
        ${this.unlockLines({ unlocks: s.unlocks })}`;
    }
    const primary = frameOnly ? `<button class="btn primary" data-act="next-frame">Next frame</button>` : `<button class="btn primary" data-act="rematch">${info.frame ? 'Play again' : 'Rematch'}</button>`;
    $('pg-pop').innerHTML = `<div class="pg-card pg-end ${info.summary ? 'wide' : ''}">
      <div class="pg-end-l"><div class="hd-eye">${eye}</div><h3 class="${youWon ? 'gold' : ''}">${title}</h3><p class="hd-sub">${esc(info.reason)}</p>${rows ? `<div class="pg-rows">${rows}</div>` : ''}</div>
      ${right ? `<div class="pg-end-r">${right}</div>` : ''}
      <div class="pg-actions"><button class="btn ghost" data-act="to-menu">Menu</button>${primary}</div></div>`;
    $('pg-pop').hidden = false;
    if (youWon && !frameOnly) this.confetti();
    if (info.summary) this.toastAchievements(info.summary.achievements);
  }

  /** After a tournament match: through to the next round, knocked out, or champion. */
  showTourneyMatchEnd(info) {
    const t = info.tourney;
    const st = t.state;
    const cup = cupById(st.cup);
    const s = info.summary;
    const opp = opponentSeat(st);
    let title;
    let sub;
    if (t.place === 'champion') {
      title = 'Champion!';
      sub = `You won the ${cup.name}.`;
    } else if (t.finished) {
      title = 'Knocked out';
      sub = `Out in the ${ROUNDS[t.round].toLowerCase()}. ${esc(st.players[st.winners[2][0]].name)} won the cup.`;
    } else {
      title = 'You win!';
      sub = `Through to the ${ROUNDS[st.round].toLowerCase()} vs ${esc(st.players[opp].name)}.`;
    }
    let rows = s ? s.rows.map(([l, x]) => `<div class="pg-row"><span>${esc(l)}</span><b>+${x} XP</b></div>`).join('') : '';
    let coins = s ? s.coins : 0;
    let xp = s ? s.xp : 0;
    if (t.prize) {
      rows += `<div class="pg-row"><span>Tournament prize</span><b>+${t.prize.xp} XP · +${t.prize.coins} coins</b></div>`;
      coins += t.prize.coins;
      xp += t.prize.xp;
    }
    rows += `<div class="pg-row total"><span>Total</span><b>+${xp} XP · +${coins} coins</b></div>`;
    const primary = t.finished
      ? `<button class="btn primary" data-act="tourney-open">See bracket</button>`
      : `<button class="btn ghost" data-act="tourney-open">Bracket</button><button class="btn primary" data-act="tourney-play">Play ${ROUNDS[st.round].toLowerCase()}</button>`;
    const right = this.unlockLines({ levelUp: t.levelUp || (s && s.levelUp) || 0, unlocks: [...((s && s.unlocks) || []), ...(t.unlocks || [])] });
    $('pg-pop').innerHTML = `<div class="pg-card pg-end ${right ? 'wide' : ''}">
      <div class="pg-end-l"><div class="hd-eye">${esc(cup.name)} · ${ROUNDS[t.round]}</div><h3 class="${info.youWon ? 'gold' : ''}">${title}</h3><p class="hd-sub">${sub}</p><div class="pg-rows">${rows}</div></div>
      ${right ? `<div class="pg-end-r">${right}</div>` : ''}
      <div class="pg-actions"><button class="btn ghost" data-act="to-menu">Menu</button>${primary}</div></div>`;
    $('pg-pop').hidden = false;
    if (t.place === 'champion') this.confetti();
    this.toastAchievements([...((s && s.achievements) || []), ...(t.achievements || [])]);
  }

  // ----------------------------------------------------------- effects
  confetti() {
    const fx = $('pg-fx');
    const cols = ['#ffcc00', '#1747c9', '#d0141f', '#5a2d91', '#ff6400', '#0b7a43', '#f3efe4', '#c9a45c'];
    let h = '';
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * 100;
      const d = 1.6 + Math.random() * 1.6;
      const delay = Math.random() * 0.6;
      const w = 4 + Math.random() * 6;
      h += `<i class="pg-conf" style="left:${x}%;width:${w}px;height:${w * 1.6}px;background:${cols[i % cols.length]};animation-duration:${d}s;animation-delay:${delay}s;--r:${Math.random() * 720 - 360}deg;--x:${Math.random() * 120 - 60}px"></i>`;
    }
    fx.innerHTML = h;
    clearTimeout(this._fxT);
    this._fxT = setTimeout(() => (fx.innerHTML = ''), 4200);
  }

  /** A special shot: big label over the table and a ring burst at the pocket (screen px). */
  celebrate(label, at, xp = 0) {
    const fx = $('pg-fx');
    const ring = at ? `<div class="pg-ring" style="left:${at.x}px;top:${at.y}px"></div><div class="pg-ring r2" style="left:${at.x}px;top:${at.y}px"></div>` : '';
    const lx = at ? Math.min(window.innerWidth - 110, Math.max(110, at.x)) : window.innerWidth / 2;
    const ly = at ? Math.max(70, at.y - 64) : window.innerHeight * 0.35;
    const el = document.createElement('div');
    el.className = 'pg-burst';
    el.innerHTML = `${ring}<div class="pg-label" style="left:${lx}px;top:${ly}px"><b>${esc(label)}</b>${xp ? `<span>+${xp} XP</span>` : ''}</div>`;
    fx.append(el);
    setTimeout(() => el.remove(), 1700);
  }

  toastAchievements(list) {
    if (!list || !list.length) return;
    const t = $('ach-toast');
    let i = 0;
    const next = () => {
      if (i >= list.length) {
        t.hidden = true;
        return;
      }
      const a = list[i++];
      t.innerHTML = `${ICON.trophy}<div><div class="hd-eye">Achievement unlocked</div><b>${esc(a.name)}</b></div><span class="coin"></span><b>+${a.coins}</b>`;
      t.hidden = false;
      setTimeout(next, 2600);
    };
    next();
  }
}

export { equippedLook };
