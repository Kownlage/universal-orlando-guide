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
function activeDay() {
  const days = App.seed.days;
  const picked = store.get('dayOverride', null);
  if (picked) { const d = days.find(x => x.date === picked); if (d) return d; }
  const today = nowParts().date;
  return days.find(d => d.date === today) || (today < days[0].date ? days[0] : days[days.length - 1]);
}
function applyTheme() {
  const day = activeDay();
  document.body.dataset.park = day.park;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = '#0B1026';
}

/* ---------- views ---------- */
function heroHTML() {
  const day = activeDay(), park = parkById(day.park);
  const h = day.hoursSeed || {};
  const md = day.date.slice(5).replace('-', '/');
  return `<section class="hero">
    <div class="eyebrow">${esc(md)} · TODAY'S PARK</div>
    <h1 class="park-name">${esc(park.nameEn)}</h1>
    <div class="park-ja">${esc(park.nameJa)}</div>
    <div class="hero-row">
      <span class="chip ${h.needsVerification ? 'warn' : ''}">開園 <b>${esc(h.open || '不明')}</b>–<b>${esc(h.close || '不明')}</b>${h.needsVerification ? ' 要確認' : ''}</span>
    </div>
  </section>`;
}
const soon = (title, what) => `<section class="sec"><h2>${title}</h2><div class="card placeholder">${what}<br><span class="small">準備中（順次追加）</span></div></section>`;

const Views = {
  home() {
    return heroHTML()
      + soon('次の一手', '現在地・時刻・待ち時間・天気から、次に行くべき場所を3件、理由付きで出します。')
      + soon('天気', 'Open-Meteoの時間別予報（気温・体感・雨の降り始め）と服装提案。');
  },
  map() { return soon('マップ', '現在地と、アトラクション・トイレ・食事・休憩のピン。GPSが使えない時は地図タップで現在地を置けます。'); },
  rides() { return soon('アトラクション', '全アトラクション・ショーの待ち時間・概要・絶叫度・身長制限・豆知識。'); },
  plan() { return soon('今日の計画', '残り時間で回れる順路のタイムライン。体験済み・スキップ・再計画。'); },
  guide() {
    return soon('ガイド', '豆知識集・トイレ/水/休憩・持ち物・困ったとき・設定。')
      + `<div class="foot">非公式のファン製ガイドです。Universal社とは関係ありません。公式アプリ・園内表示を優先してください。<br>地図 © OpenStreetMap contributors ／ 天気 Open-Meteo ／ 待ち時間 ThemeParks.wiki（各画面に取得時刻を表示）</div>`;
  }
};

function render() {
  const r = (location.hash || '#home').slice(1);
  App.route = Views[r] ? r : 'home';
  const v = $('#view');
  v.innerHTML = Views[App.route]();
  v.classList.remove('view-enter'); void v.offsetWidth; v.classList.add('view-enter');
  document.querySelectorAll('.tabs a').forEach(a => { if (a.dataset.tab === App.route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  window.scrollTo(0, 0);
}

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
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
