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
const soon = (title, what) => `<section class="sec"><h2>${title}</h2><div class="card placeholder">${what}<br><span class="small">準備中（順次追加）</span></div></section>`;

const Views = {
  home() {
    return heroHTML()
      + soon('次の一手', '現在地・時刻・待ち時間・天気から、次に行くべき場所を3件、理由付きで出します。')
      + soon('天気', 'Open-Meteoの時間別予報（気温・体感・雨の降り始め）と服装提案。')
      + daysHTML();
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

document.addEventListener('click', e => {
  const day = e.target.closest('.day[data-date]');
  if (day) {
    const today = nowParts().date;
    store.set('dayOverride', day.dataset.date === today ? null : day.dataset.date);
    applyTheme(); render(); return;
  }
  if (e.target.closest('[data-day-auto]')) { store.set('dayOverride', null); applyTheme(); render(); }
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
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
