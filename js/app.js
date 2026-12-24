/* Orlando 3日間ガイド — app shell */
'use strict';
const TZ = 'America/New_York';
const App = { seed: null, state: {}, route: 'home' };

/* ---------- utils ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function nowParts(d = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}
const store = {
  get(k, d) { try { const v = localStorage.getItem('uog:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('uog:' + k, JSON.stringify(v)); } catch {} }
};

/* ---------- day / park ---------- */
function parkById(id) { return App.seed.parks.find(p => p.id === id); }
/* 3日分（設定でパーク順を入れ替えた場合はそれを反映） */
function days() {
  const order = store.get('parkOrder', null); // 例: ["islands-of-adventure", ...]
  return App.seed.days.map((d, i) => {
    if (!order || !order[i] || order[i] === d.park) return d;
    const orig = App.seed.days.find(x => x.park === order[i]);
    return { ...d, park: order[i], reason: '設定で入れ替え済み', hoursSeed: orig ? { ...orig.hoursSeed, needsVerification: true } : d.hoursSeed };
  });
}
function activeDay() {
  const list = days();
  const picked = store.get('dayOverride', null);
  if (picked) { const d = list.find(x => x.date === picked); if (d) return d; }
  const today = nowParts().date;
  return list.find(d => d.date === today) || (today < list[0].date ? list[0] : list[list.length - 1]);
}
function applyTheme() {
  const day = activeDay();
  document.body.dataset.park = day.park;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = '#0B1026';
}

/* ---------- live data: ThemeParks.wiki ---------- */
// entity ID は https://api.themeparks.wiki/v1/destinations を 2026-12-23 に実取得して確定
const TPW = 'https://api.themeparks.wiki/v1/entity/';
const TPW_IDS = {
  'universal-studios-florida': 'eb3f4560-2383-4a36-9152-6b3e5ed6bc57',
  'islands-of-adventure': '267615cc-8943-4c2a-ae2c-5da728ca591f',
  'epic-universe': '12dbb85b-265f-44e6-bccf-f1faa17211fc'
};
// queue-times.com の park ID は https://queue-times.com/parks.json を 2026-12-23 に実取得して確定
const QT_IDS = { 'universal-studios-florida': 'qt-65', 'islands-of-adventure': 'qt-64', 'epic-universe': 'qt-334' };
const QT_RAW = 'https://raw.githubusercontent.com/Kownlage/universal-orlando-guide/live-data/';
const LIVE_MS = 5 * 60 * 1000, SCHED_MS = 30 * 60 * 1000;
const cleanName = n => String(n || '').replace(/Â/g, '').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
function fmtTime(iso) { // ISO(オフセット付) → オーランド時刻 HH:MM
  if (!iso) return null;
  return new Intl.DateTimeFormat('ja-JP', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}
function ago(ts) {
  if (!ts) return '';
  const m = Math.round((Date.now() - ts) / 60000);
  return m < 1 ? 'たった今' : m < 60 ? `${m}分前` : `${Math.floor(m / 60)}時間${m % 60}分前`;
}
async function getJSON(url, ms = 10000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const Live = {
  sched: store.get('sched', {}),   // parkId -> {at, list:[{date,type,openingTime,closingTime}]}
  live: store.get('live', {}),     // parkId -> {at, list:[...liveData]}
  err: {},
  async loadSchedule(park, force) {
    const cur = this.sched[park];
    if (!force && cur && Date.now() - cur.at < SCHED_MS) return;
    try {
      const d = await getJSON(TPW + TPW_IDS[park] + '/schedule');
      this.sched[park] = { at: Date.now(), list: d.schedule.filter(x => x.date >= '2026-12-20' && x.date <= '2026-12-31') };
      store.set('sched', this.sched); delete this.err['s' + park];
    } catch (e) { this.err['s' + park] = String(e.message || e); }
  },
  async loadLive(park, force) {
    const cur = this.live[park];
    if (!force && cur && Date.now() - cur.at < LIVE_MS - 5000) return;
    try {
      const d = await getJSON(TPW + TPW_IDS[park] + '/live');
      this.live[park] = { at: Date.now(), src: 'ThemeParks.wiki', list: d.liveData.filter(x => x.entityType === 'ATTRACTION' || x.entityType === 'SHOW') };
      store.set('live', this.live); delete this.err['l' + park];
    } catch (e) {
      this.err['l' + park] = 'ThemeParks.wiki: ' + String(e.message || e);
      await this.loadQueueTimes(park);
    }
  },
  // 予備: queue-times.com（GitHub Actions が live-data ブランチに置いたもの。CORSのため直接は取れない）
  async loadQueueTimes(park) {
    try {
      const d = await getJSON(QT_RAW + QT_IDS[park] + '.json?t=' + Math.floor(Date.now() / 60000));
      const at = Date.parse(d.fetchedAt);
      const rides = [...(d.data.rides || []), ...(d.data.lands || []).flatMap(l => l.rides.map(r => ({ ...r, land: l.name })))];
      const prev = this.live[park];
      if (prev && prev.src === 'ThemeParks.wiki' && prev.at > at) return; // 手元の方が新しい
      this.live[park] = { at, src: 'queue-times.com（予備・最大10分遅れ）', list: rides.map(r => ({
        id: 'qt' + r.id, name: r.name, entityType: 'ATTRACTION', land: r.land,
        status: r.is_open ? 'OPERATING' : 'CLOSED', queue: { STANDBY: { waitTime: r.is_open ? r.wait_time : null } }
      })) };
      store.set('live', this.live);
    } catch (e) { this.err['l' + park] += ' ／ queue-times: ' + String(e.message || e); }
  },
  hours(park, date) { // 実データの開園/閉園。無ければ null
    const s = this.sched[park]; if (!s) return null;
    const op = s.list.filter(x => x.date === date && x.type === 'OPERATING');
    if (!op.length) return null;
    const ex = s.list.find(x => x.date === date && x.type === 'EXTRA_HOURS');
    return { open: fmtTime(op[0].openingTime), close: fmtTime(op[op.length - 1].closingTime), early: ex ? fmtTime(ex.openingTime) : null, at: s.at };
  }
};
async function refreshLive(force) {
  const park = activeDay().park;
  await Promise.all([Live.loadSchedule(park, force), Live.loadLive(park, force)]);
  if (App.route === 'home' || App.route === 'rides') render(true);
}

/* ---------- views ---------- */
function heroHTML() {
  const day = activeDay(), park = parkById(day.park);
  const real = Live.hours(day.park, day.date), seed = day.hoursSeed || {};
  const md = day.date.slice(5).replace('-', '/');
  const early = store.get('settings', {}).early;
  const hoursChip = real
    ? `<span class="chip">開園 <b>${esc(real.open)}</b>–<b>${esc(real.close)}</b></span>`
      + (real.early ? `<span class="chip ${early ? '' : 'dim'}">早期入園 <b>${esc(real.early)}</b>〜 ${early ? '' : '対象ホテルのみ'}</span>` : '')
    : `<span class="chip warn">開園 <b>${esc(seed.open || '不明')}</b>–<b>${esc(seed.close || '不明')}</b> 要確認（取得できず）</span>`;
  const src = real ? `<div class="src">営業時間: ThemeParks.wiki 取得 ${esc(fmtTime(new Date(real.at).toISOString()))}（${esc(ago(real.at))}）</div>` : '';
  return `<section class="hero">
    <div class="eyebrow">${esc(md)} · TODAY'S PARK</div>
    <h1 class="park-name">${esc(park.nameEn)}</h1>
    <div class="park-ja">${esc(park.nameJa)}</div>
    <div class="hero-row">
      ${hoursChip}
    </div>${src}
  </section>`;
}
const WD = ['日', '月', '火', '水', '木', '金', '土'];
function daysHTML() {
  const cur = activeDay(), today = nowParts().date, auto = !store.get('dayOverride', null);
  return `<section class="sec"><h2>3日間の予定 <small>タップで切替</small></h2><div class="days">` +
    days().map((d, i) => {
      const p = parkById(d.park), wd = WD[new Date(d.date + 'T12:00:00Z').getUTCDay()];
      const tag = d.date === today ? '<span class="tag">今日</span>' : '';
      return `<button class="day" data-date="${d.date}" aria-current="${d.date === cur.date}">
        <span class="swatch" style="background:linear-gradient(${p.accent.primary},${p.accent.secondary})"></span>
        <span class="d">${+d.date.slice(8)}<small>12月・${wd}</small></span>
        <span class="n"><b>DAY ${i + 1} · ${esc(p.nameEn.replace(/^Universal /, ''))}</b><span class="small muted">${esc(p.nameJa)}${tag}<br>${esc(d.reason || '')}</span></span>
      </button>`;
    }).join('') + `</div>${auto ? '' : '<p class="small"><button class="btn" data-day-auto>日付どおりに戻す</button></p>'}
    <p class="small muted">1日1パーク（パーク間移動なし）。順番は設定で入れ替えできます。</p></section>`;
}

/* ---------- rides (live list) ---------- */
function waitClass(w) { return w == null ? 'w-none' : w <= 20 ? 'w-green' : w <= 45 ? 'w-yellow' : w <= 75 ? 'w-orange' : 'w-red'; }
const STATUS_JA = { OPERATING: '運営中', DOWN: '一時休止', CLOSED: '休止中', REFURBISHMENT: '改修中' };
function waitOf(x) { return x.queue && x.queue.STANDBY ? x.queue.STANDBY.waitTime : null; }
function liveListHTML() {
  const park = activeDay().park, L = Live.live[park];
  const err = Live.err['l' + park];
  if (!L) return `<div class="card warn-card">待ち時間を取得できていません${err ? `（${esc(err)}）` : ''}。通信のある所で開くと自動で取得します。</div>`;
  const stale = Date.now() - L.at > LIVE_MS * 2;
  const sort = store.get('rideSort', 'wait');
  const rides = L.list.filter(x => x.entityType === 'ATTRACTION').map(x => ({ ...x, n: cleanName(x.name), w: waitOf(x) }));
  rides.sort(sort === 'name' ? (a, b) => a.n.localeCompare(b.n)
    : (a, b) => (a.status === 'OPERATING' ? 0 : 1) - (b.status === 'OPERATING' ? 0 : 1) || (a.w ?? 999) - (b.w ?? 999) || a.n.localeCompare(b.n));
  const open = rides.filter(r => r.status === 'OPERATING').length;
  const head = `<div class="src ${stale ? 'stale' : ''}">待ち時間: ${esc(L.src)} 取得 ${esc(fmtTime(new Date(L.at).toISOString()))}（${esc(ago(L.at))}）${stale ? ' ・古い情報です' : ''}・5分ごとに自動更新${err ? ` ・最新の取得に失敗（${esc(err)}）` : ''}</div>
    <div class="seg" role="group" aria-label="並び替え"><button data-sort="wait" aria-pressed="${sort === 'wait'}">待ち時間順</button><button data-sort="name" aria-pressed="${sort === 'name'}">名前順</button><button data-refresh>今すぐ更新</button></div>
    ${open ? '' : '<div class="card small">いまは運営中のアトラクションがありません（閉園時間中など）。開園後に待ち時間が表示されます。</div>'}`;
  const rows = rides.map(r => {
    const q = r.queue || {}, sr = q.SINGLE_RIDER && q.SINGLE_RIDER.waitTime, ex = q.PAID_STANDBY && q.PAID_STANDBY.waitTime;
    const badge = r.status === 'OPERATING' && r.w != null
      ? `<span class="wait ${waitClass(r.w)}"><b>${r.w}</b><small>分</small></span>`
      : `<span class="wait w-none"><small>${esc(STATUS_JA[r.status] || r.status || '不明')}</small></span>`;
    const extra = [sr != null ? `シングルライダー ${sr}分` : '', ex != null ? `Express ${ex}分` : '', r.status === 'OPERATING' && r.w == null ? '待ち時間の発表なし' : ''].filter(Boolean).join(' ・ ');
    return `<li class="ride">${badge}<span class="rn"><b>${esc(r.n)}</b>${extra ? `<span class="small muted">${esc(extra)}</span>` : ''}</span></li>`;
  }).join('');
  const shows = L.list.filter(x => x.entityType === 'SHOW').map(x => {
    const times = (x.showtimes || []).filter(t => t.startTime).map(t => ({ t: fmtTime(t.startTime), past: new Date(t.startTime) < new Date() }));
    return { n: cleanName(x.name), times, status: x.status };
  }).sort((a, b) => (b.times.length ? 1 : 0) - (a.times.length ? 1 : 0) || a.n.localeCompare(b.n));
  const showRows = shows.map(s => `<li class="show"><b>${esc(s.n)}</b><span class="times">${s.times.length ? s.times.map(t => `<span class="${t.past ? 'past' : ''}">${esc(t.t)}</span>`).join('') : `<span class="small muted">${s.status === 'OPERATING' ? '時刻の発表なし' : '本日の時刻 未発表/閉園中'}</span>`}</span></li>`).join('');
  const credit = L.src.startsWith('queue-times') ? '<p class="small muted">Powered by <a href="https://queue-times.com/" target="_blank" rel="noopener">Queue-Times.com</a></p>' : '';
  return head + credit + `<ul class="rides">${rows}</ul><h3 class="subh">ショー・グリーティング</h3><ul class="shows">${showRows}</ul>`;
}
const soon = (title, what) => `<section class="sec"><h2>${title}</h2><div class="card placeholder">${what}<br><span class="small">準備中（順次追加）</span></div></section>`;

const Views = {
  home() {
    return heroHTML()
      + soon('次の一手', '現在地・時刻・待ち時間・天気から、次に行くべき場所を3件、理由付きで出します。')
      + soon('天気', 'Open-Meteoの時間別予報（気温・体感・雨の降り始め）と服装提案。')
      + daysHTML();
  },
  map() { return soon('マップ', '現在地と、アトラクション・トイレ・食事・休憩のピン。GPSが使えない時は地図タップで現在地を置けます。'); },
  rides() { return `<section class="sec"><h2>待ち時間 <small>${esc(parkById(activeDay().park).nameEn)}</small></h2>${liveListHTML()}<p class="small muted">概要・絶叫度・身長制限・豆知識は準備中（順次追加）。</p></section>`; },
  plan() { return soon('今日の計画', '残り時間で回れる順路のタイムライン。体験済み・スキップ・再計画。'); },
  guide() {
    return soon('ガイド', '豆知識集・トイレ/水/休憩・持ち物・困ったとき・設定。')
      + `<div class="foot">非公式のファン製ガイドです。Universal社とは関係ありません。公式アプリ・園内表示を優先してください。<br>地図 © OpenStreetMap contributors ／ 天気 Open-Meteo ／ 待ち時間 ThemeParks.wiki（予備: Powered by Queue-Times.com）（各画面に取得時刻を表示）</div>`;
  }
};

function render(keepScroll) {
  const r = (location.hash || '#home').slice(1);
  App.route = Views[r] ? r : 'home';
  const v = $('#view');
  v.innerHTML = Views[App.route]();
  if (!keepScroll) { v.classList.remove('view-enter'); void v.offsetWidth; v.classList.add('view-enter'); }
  document.querySelectorAll('.tabs a').forEach(a => { if (a.dataset.tab === App.route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (!keepScroll) window.scrollTo(0, 0);
}

document.addEventListener('click', e => {
  const day = e.target.closest('.day[data-date]');
  if (day) {
    const today = nowParts().date;
    store.set('dayOverride', day.dataset.date === today ? null : day.dataset.date);
    applyTheme(); render(); refreshLive(); return;
  }
  if (e.target.closest('[data-day-auto]')) { store.set('dayOverride', null); applyTheme(); render(); refreshLive(); return; }
  const so = e.target.closest('[data-sort]'); if (so) { store.set('rideSort', so.dataset.sort); render(true); return; }
  if (e.target.closest('[data-refresh]')) { refreshLive(true); }
});

function tickClock() { $('#clock').textContent = nowParts().time; }

async function boot() {
  try {
    const res = await fetch('data/seed.json', { cache: 'no-cache' });
    App.seed = await res.json();
  } catch (e) {
    $('#view').innerHTML = '<div class="sec"><div class="card">データを読み込めませんでした。通信のある所で一度開いてください。</div></div>';
    return;
  }
  const s = store.get('settings', {});
  if (s.sun) document.body.classList.add('sun');
  if (s.fs) document.body.classList.add('fs-' + s.fs);
  applyTheme();
  tickClock(); setInterval(tickClock, 15000);
  window.addEventListener('hashchange', render);
  render();
  refreshLive();
  setInterval(() => { if (!document.hidden) refreshLive(); }, 60 * 1000); // 5分経過したものだけ再取得
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLive(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
