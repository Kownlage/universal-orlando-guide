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
  await Promise.all([Live.loadSchedule(park, force), Live.loadLive(park, force), Wx.load(park, force)]);
  if (App.route === 'home' || App.route === 'rides') render(true);
}


/* ---------- crowd gauge (予想) ---------- */
// 時間帯カーブ: 開園からの経過時間ごとの相対混雑（一般的なテーマパークの傾向をもとにした仮定。公式値ではない）
const CROWD_CURVE = h => h < 0 ? 0 : h < 1 ? .55 : h < 2 ? .75 : h < 3 ? .9 : h < 7 ? 1 : h < 9 ? .92 : .8;
const CROWD_PEAK = 60;   // クリスマス週ピーク時の平均待ち（分）の仮定値。当日の実測で補正する
const CROWD_LV = [[20, '空いている'], [35, 'ふつう'], [50, 'やや混雑'], [70, 'かなり混雑'], [Infinity, '非常に混雑']];
const lvOf = avg => CROWD_LV.findIndex(([m]) => avg < m) + 1;
function crowdNow() {
  const day = activeDay(), park = day.park, now = nowParts();
  const real = Live.hours(park, day.date), seed = day.hoursSeed || {};
  const toMin = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const openM = toMin((real && real.open) || seed.open || '09:00'), closeM = toMin((real && real.close) || seed.close || '21:00');
  const isToday = now.date === day.date, nowM = toMin(now.time);
  const L = Live.live[park];
  const fresh = L && Date.now() - L.at < 20 * 60000;
  const waits = fresh ? L.list.filter(x => x.entityType === 'ATTRACTION' && x.status === 'OPERATING').map(waitOf).filter(w => w != null) : [];
  const actual = waits.length >= 3 ? waits.reduce((a, b) => a + b, 0) / waits.length : null;
  const open = isToday && nowM >= openM && nowM < closeM;
  const hNow = (nowM - openM) / 60;
  const expectedNow = CROWD_CURVE(hNow) * CROWD_PEAK;
  const ratio = actual != null && open && expectedNow > 0 ? Math.min(2, Math.max(.4, actual / expectedNow)) : 1;
  const est = open ? (actual != null ? actual : expectedNow) : null;
  const future = [];
  for (let m = Math.ceil(Math.max(open ? nowM : openM, openM) / 60) * 60; m < closeM; m += 60) {
    future.push({ hour: m / 60, avg: Math.round(CROWD_CURVE((m - openM) / 60) * CROWD_PEAK * ratio) });
  }
  return { open, isToday, actual, n: waits.length, level: est != null ? lvOf(est) : null, est, ratio, future, at: fresh ? L.at : null };
}
function crowdHTML() {
  const c = crowdNow();
  const peak = c.future.length ? Math.max(...c.future.map(f => f.avg)) : null;
  const lv = c.level || (peak != null ? lvOf(peak) : null);
  const segs = [1, 2, 3, 4, 5].map(i => `<i class="${lv && i <= lv ? 'on l' + lv : ''}"></i>`).join('');
  const label = !lv ? '営業時間外' : `${c.level ? '' : 'ピーク '}${lv}/5 ${CROWD_LV[lv - 1][1]}`;
  const basis = c.actual != null ? `実際の待ち平均 ${Math.round(c.actual)}分（運営中${c.n}件）で補正`
    : c.open ? '実データなし・時間帯の傾向だけの推定' : 'クリスマス週は年間最混雑期。開園直後と夕方以降が比較的ねらい目';
  const fut = c.future.length ? `<div class="cbars" aria-label="時間帯別の混雑予想">${c.future.map(f => `<span title="${f.hour}時 平均待ち予想${f.avg}分"><b class="l${lvOf(f.avg)}" style="height:${Math.min(100, 20 + f.avg)}%"></b><small>${f.hour}</small></span>`).join('')}</div>` : '';
  return `<div class="crowd"><div class="crow"><span class="clab">混雑<em>予想</em></span><span class="gauge" role="img" aria-label="混雑 ${esc(label)}">${segs}</span><b class="cval">${esc(label)}</b></div>
    ${fut}<div class="src">${esc(basis)}。公式の値ではありません</div></div>`;
}

/* ---------- 位置と距離 ---------- */
const WALK_M_PER_MIN = 70; // 両親のペースに合わせた歩行速度の仮定（約4.2km/h）
const DETOUR = 1.35;       // 直線距離→園内の道のりの迂回係数（推定）
function distM(a, b) {
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const walkMin = (a, b) => Math.max(1, Math.round(distM(a, b) * DETOUR / WALK_M_PER_MIN));
const Pos = {
  cur: store.get('pos', null), // {lat,lng,acc,at,manual}
  set(p) { this.cur = p; store.set('pos', p); },
  fresh() { return this.cur && (this.cur.manual || Date.now() - this.cur.at < 10 * 60000) ? this.cur : null; },
  once() {
    return new Promise(res => {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(p => { this.set({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now(), manual: false }); res(this.cur); },
        () => res(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    });
  }
};
function posLabel() {
  const p = Pos.fresh();
  if (!p) return '現在地: 未取得';
  return p.manual ? '現在地: 地図で指定した場所' : `現在地: GPS（誤差 約${Math.round(p.acc)}m・${ago(p.at)}）`;
}

/* ---------- 施設（トイレ等） ---------- */
const FAC_CAT = [['toilet', 'トイレ'], ['food', '食事'], ['snack', '軽食・ドリンク'], ['water', '給水'], ['rest', '休憩（ベンチ・屋根）'], ['firstaid', '救護'], ['info', '案内・ゲストサービス'], ['locker', 'ロッカー'], ['atm', 'ATM']];
const DIN_KIND = { table: 'テーブルサービス', meal: 'クイックサービス', snack: '軽食', bar: 'バー・ドリンク', holiday: 'クリスマス限定の屋台' };
function allPlaces() {
  return (App.fac || []).concat((App.dining || []).map(d => ({ ...d, cat: d.kind === 'table' || d.kind === 'meal' ? 'food' : 'snack', name: d.en, dining: true })));
}
function facilitiesHTML() {
  const park = activeDay().park, cat = store.get('facCat', 'toilet'), p = Pos.fresh();
  let list = allPlaces().filter(f => f.park === park && f.cat === cat);
  if (p) list = list.map(f => ({ ...f, m: walkMin(p, f), d: distM(p, f) })).sort((a, b) => a.d - b.d);
  const tabs = FAC_CAT.map(([k, l]) => { const n = allPlaces().filter(f => f.park === park && f.cat === k).length; return `<button class="fchip" data-fac="${k}" aria-pressed="${k === cat}">${l} ${n}</button>`; }).join('');
  const label = FAC_CAT.find(c => c[0] === cat)[1];
  const near = f => { let best = null, bd = 1e9; for (const a of App.attr || []) if (a.park === park && a.lat && !a.p2p) { const d = distM(f, a); if (d < bd) { bd = d; best = a; } } return best ? `${best.en} の近く（${Math.round(bd)}m）` : ''; };
  const rows = list.map((f, i) => `<li class="fac"><span class="fac-n">${i + 1}</span><span class="fac-b"><b>${esc(f.name || label)}</b><span class="small">${esc(near(f))}</span>${f.note ? `<span class="small muted">${esc(f.note)}</span>` : ''}${f.dining ? `<span class="small">${esc(f.ja)} ・ ${esc(DIN_KIND[f.kind] || '')}${f.mobileOrder ? ' ・ <b class="mo">モバイルオーダー可</b>' : ''}</span>` : ''}${f.changing === 'yes' ? '<span class="small">おむつ替え台あり</span>' : ''}${f.wheelchair === 'yes' ? '<span class="small">車いす可</span>' : ''}</span>${p ? `<span class="fac-d"><b>${f.m}</b>分<small>${Math.round(f.d)}m</small></span>` : ''}</li>`).join('');
  const none = cat === 'firstaid' && !list.length ? '救護室の位置データがありません。スタッフ（チームメンバー）かゲストサービスに聞いてください。' : '地図データ（OpenStreetMap）に登録がありません。';
  return `<section class="sec"><h2>近くの施設 <small>${esc(parkById(park).nameEn.replace(/^Universal /, ''))}</small></h2>
    <div class="posrow"><span class="small">${esc(posLabel())}</span><button class="btn" data-locate>現在地を取得</button></div>
    <div class="filters">${tabs}</div>
    ${cat === 'food' || cat === 'snack' ? `<div class="card small">混みやすい時間: <b>11:30〜13:30</b>・<b>17:30〜19:00</b>（一般的な傾向）。11時前か14時以降が狙い目。モバイルオーダーは公式アプリで注文→受け取り口へ。「可」表示はデータで受け取り口を確認できた店だけで、他の店も対応している場合があります。</div>` : ''}
    ${list.length ? `<ol class="facs">${rows}</ol>` : `<div class="card small">${none}</div>`}
    <div class="src">${p ? '近い順。徒歩分数は直線距離×1.35÷分速70mの<b>推定</b>。' : '現在地を取得すると近い順に並びます。'} ${cat === 'food' || cat === 'snack' ? 'お店: ThemeParks.wiki（料理の種類は目安。クリスマス限定の屋台の営業は公式アプリで確認）' : '施設データ: © OpenStreetMap contributors（実際の場所と違うことがあります）'}</div></section>`;
}

/* ---------- ジオフェンス豆知識 ---------- */
const FENCE_M = 60; // 名所の半径（m）
function factsLog() { return store.get('factsLog', {}); } // { 'YYYY-MM-DD': { id: ts } }
function checkFences() {
  const p = Pos.fresh(); if (!p || !App.attr) return;
  const today = nowParts().date, log = factsLog(), seenToday = log[today] || {};
  const park = activeDay().park;
  let best = null, bd = 1e9;
  for (const i of App.attr) {
    if (i.park !== park || !i.lat || !i.facts || !i.facts.length || seenToday[i.id]) continue;
    const d = distM(p, i);
    if (d <= FENCE_M + Math.min(40, (p.acc || 0) / 2) && d < bd) { bd = d; best = i; }
  }
  if (!best) return;
  seenToday[best.id] = Date.now(); log[today] = seenToday; store.set('factsLog', log);
  showFactCard(best);
}
function showFactCard(i) {
  let el = $('#factcard');
  if (!el) { el = document.createElement('div'); el.id = 'factcard'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  const f = i.facts[0];
  el.innerHTML = `<div class="fc-eye">豆知識を見つけた · ${esc(i.ja)}</div><b>${esc(i.en)}</b><p>${esc(f.t)}</p>
    <div class="fc-btns"><button class="btn" data-item="${i.id}">詳しく</button><button class="btn" data-fc-close>閉じる</button></div>`;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  if (navigator.vibrate) try { navigator.vibrate(20); } catch {}
  clearTimeout(showFactCard.t); showFactCard.t = setTimeout(() => el.classList.remove('show'), 20000);
}
function collectedHTML() {
  const log = factsLog(), days = Object.keys(log).sort().reverse();
  const byId = Object.fromEntries((App.attr || []).map(i => [i.id, i]));
  const total = days.reduce((n, d) => n + Object.keys(log[d]).length, 0);
  const rows = days.map(d => `<h3 class="subh">${esc(d.slice(5).replace('-', '/'))}</h3><ul class="facts">${Object.entries(log[d]).sort((a, b) => a[1] - b[1]).map(([id]) => {
    const i = byId[id]; if (!i) return ''; return `<li><button class="linkbtn" data-item="${id}">${esc(i.en)}</button> — ${esc(i.facts[0].t)}</li>`; }).join('')}</ul>`).join('');
  return `<section class="sec"><h2>集めた豆知識 <small>${total}件</small></h2>
    ${total ? rows : '<div class="card small">アトラクションの近く（約60m）を通ると豆知識カードが開き、ここに集まります。同じ場所は1日1回。GPSが使えない時はマップで現在地を置いても集まります。</div>'}</section>`;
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
    </div>${src}${crowdHTML()}
  </section>`;
}

/* ---------- weather: Open-Meteo (+ NWS alerts) ---------- */
const WX_MS = 30 * 60 * 1000;
const WMO = c => c === 0 ? ['快晴', 'sun'] : c === 1 ? ['晴れ', 'sun'] : c === 2 ? ['晴れ時々曇り', 'partly'] : c === 3 ? ['曇り', 'cloud']
  : c === 45 || c === 48 ? ['霧', 'fog'] : c >= 51 && c <= 57 ? ['霧雨', 'rain'] : c === 61 || c === 80 ? ['小雨', 'rain'] : c === 63 || c === 81 ? ['雨', 'rain']
  : c === 65 || c === 82 || c === 66 || c === 67 ? ['強い雨', 'rain'] : c >= 71 && c <= 77 ? ['雪', 'cloud'] : c >= 95 ? ['雷雨', 'storm'] : ['不明', 'cloud'];
const cToF = c => Math.round(c * 9 / 5 + 32);
const tC = c => c == null ? '—' : `${Math.round(c)}°`;
const Wx = {
  data: store.get('wx', {}), alerts: store.get('wxAlerts', {}), err: null,
  async load(park, force) {
    const cur = this.data[park];
    if (!force && cur && Date.now() - cur.at < WX_MS) return;
    const c = parkById(park).center;
    const q = `latitude=${c.lat}&longitude=${c.lng}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m`
      + `&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,wind_speed_10m,weather_code`
      + `&daily=temperature_2m_max,temperature_2m_min,apparent_temperature_min,precipitation_probability_max,weather_code,sunset`
      + `&timezone=America%2FNew_York&start_date=2026-12-23&end_date=2026-12-27`;
    try {
      const d = await getJSON('https://api.open-meteo.com/v1/forecast?' + q);
      this.data[park] = { at: Date.now(), d }; store.set('wx', this.data); this.err = null;
    } catch (e) { this.err = String(e.message || e); }
    try {
      const a = await getJSON(`https://api.weather.gov/alerts/active?point=${c.lat.toFixed(3)},${c.lng.toFixed(3)}`);
      this.alerts = { at: Date.now(), list: (a.features || []).map(f => ({ event: f.properties.event, headline: f.properties.headline, ends: f.properties.ends || f.properties.expires, severity: f.properties.severity })) };
      store.set('wxAlerts', this.alerts);
    } catch (e) { /* 警報は任意。取れなければ表示しない */ }
  },
  hours(park, date) { // その日の時間別
    const w = this.data[park]; if (!w) return [];
    const h = w.d.hourly;
    return h.time.map((t, i) => ({ t, hour: +t.slice(11, 13), temp: h.temperature_2m[i], feel: h.apparent_temperature[i], pop: h.precipitation_probability[i], mm: h.precipitation[i], wind: h.wind_speed_10m[i], code: h.weather_code[i] }))
      .filter(x => x.t.startsWith(date));
  },
  daily(park, date) {
    const w = this.data[park]; if (!w) return null;
    const d = w.d.daily, i = d.time.indexOf(date); if (i < 0) return null;
    return { max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], feelMin: d.apparent_temperature_min[i], pop: d.precipitation_probability_max[i], code: d.weather_code[i], sunset: d.sunset[i] };
  }
};
const isWet = h => h.pop >= 50 || h.mm >= 0.3;
function rainWindows(hrs, fromHour) { // 雨の時間帯（連続する雨の時間をまとめる）
  const list = hrs.filter(h => h.hour >= fromHour);
  if (!list.length) return null;
  const wins = []; let cur = null;
  for (const h of list) {
    if (isWet(h)) { if (!cur) { cur = { start: h.hour, end: h.hour, max: h.pop }; wins.push(cur); } else { cur.end = h.hour; cur.max = Math.max(cur.max, h.pop); } }
    else cur = null;
  }
  for (let i = wins.length - 1; i > 0; i--) if (wins[i].start - wins[i - 1].end <= 2) { // 1時間だけの晴れ間はつなげる
    wins[i - 1].end = wins[i].end; wins[i - 1].max = Math.max(wins[i - 1].max, wins[i].max); wins.splice(i, 1);
  }
  return { wins, nowWet: isWet(list[0]), max: Math.max(...list.map(h => h.pop)) };
}
function clothingAdvice(hrs, openH, closeH) {
  const park = hrs.filter(h => h.hour >= openH && h.hour <= closeH); if (!park.length) return [];
  const fMin = Math.min(...park.map(h => h.feel)), fMax = Math.max(...park.map(h => h.feel));
  const pop = Math.max(...park.map(h => h.pop)), wind = Math.max(...park.map(h => h.wind));
  const coldest = park.find(h => h.feel === fMin), warmest = park.find(h => h.feel === fMax);
  const out = [];
  const base = fMin < 5 ? 'ダウン・手袋・ニット帽・カイロ。真冬の装備で' : fMin < 10 ? '厚手のコート＋重ね着。首元を温める（マフラー）' : fMin < 15 ? 'フリースや薄手ダウン＋長袖' : fMin < 20 ? '長袖＋軽い上着' : fMin < 25 ? '長袖か半袖＋薄い羽織' : '半袖でOK。帽子・日焼け止め・水分';
  out.push(['服装', `${base}（いちばん寒いのは ${coldest.hour}時ごろ 体感${tC(fMin)}C）`]);
  if (fMax - fMin >= 8) out.push(['寒暖差', `体感 ${warmest.hour}時 ${tC(fMax)}C → ${coldest.hour}時 ${tC(fMin)}C。脱ぎ着しやすい重ね着に。脱いだ上着を入れるバッグも`]);
  if (pop >= 50) out.push(['雨', 'ポンチョ（傘より両手が空く）・防水の靴か替えの靴下・スマホの防水ケース']);
  else if (pop >= 30) out.push(['雨', '念のため折りたたみのポンチョ']);
  if (wind >= 25) out.push(['風', `最大風速 ${Math.round(wind)}km/h。風を通さない上着を`]);
  if (fMin < 12) out.push(['水濡れ', '寒い日なので、水に濡れるアトラクションは避けるか、乗るならポンチョ必須']);
  return out;
}
function weatherHTML() {
  const day = activeDay(), park = day.park, w = Wx.data[park];
  if (!w) return `<section class="sec"><h2>天気</h2><div class="card warn-card">天気を取得できていません${Wx.err ? `（${esc(Wx.err)}）` : ''}。通信のある所で開くと自動で取得します。</div></section>`;
  const today = nowParts(), isToday = today.date === day.date, nowH = isToday ? +today.time.slice(0, 2) : 8;
  const hrs = Wx.hours(park, day.date), dl = Wx.daily(park, day.date);
  const real = Live.hours(park, day.date), seed = day.hoursSeed || {};
  const openH = +((real && real.open) || seed.open || '09:00').slice(0, 2), closeH = +((real && real.close) || seed.close || '21:00').slice(0, 2);
  const c = w.d.current, [cLabel, cIcon] = WMO(isToday ? c.weather_code : dl ? dl.code : 3);
  const head = isToday
    ? `<div class="wx-now"><svg class="wx-ico"><use href="#w-${cIcon}"/></svg><div><div class="wx-temp">${tC(c.temperature_2m)}<small>C</small> <span class="f">${cToF(c.temperature_2m)}°F</span></div><div class="small">${esc(cLabel)} ・ 体感 <b>${tC(c.apparent_temperature)}C</b>（${cToF(c.apparent_temperature)}°F）・ 風 ${Math.round(c.wind_speed_10m)}km/h</div></div></div>`
    : !dl ? "<div class=\"small\">この日の予報はまだありません</div>" : `<div class="wx-now"><svg class="wx-ico"><use href="#w-${cIcon}"/></svg><div><div class="wx-temp">${tC(dl.max)}<small>C</small> <span class="f">/ ${tC(dl && dl.min)}C</span></div><div class="small">${esc(cLabel)} ・ 最高${cToF(dl.max)}°F 最低${cToF(dl.min)}°F ・ 体感最低 <b>${tC(dl.feelMin)}C</b> ・ 降水 ${dl.pop}%</div></div></div>`;
  const rw = rainWindows(hrs, Math.max(nowH, isToday ? nowH : openH));
  const fmtWin = w => w.start === w.end ? `<b>${w.start}時ごろ</b>（${w.max}%）` : `<b>${w.start}時〜${w.end + 1}時</b>（最大${w.max}%）`;
  const rainLine = !rw ? '' : !rw.wins.length ? `<div class="rain ok">この先、雨の心配は小さい（最大 ${rw.max}%）</div>`
    : `<div class="rain wet">${rw.nowWet ? `いま雨の時間帯。${rw.wins[0].end + 1 <= 23 ? `<b>${rw.wins[0].end + 1}時ごろ</b>に止む見込み` : '夜まで続く見込み'}${rw.wins.length > 1 ? '<br>このあとも: ' + rw.wins.slice(1, 3).map(fmtWin).join('、') : ''}`
      : `雨の降り始め ${fmtWin(rw.wins[0])}${rw.wins.length > 1 ? '<br>そのあと: ' + rw.wins.slice(1, 3).map(fmtWin).join('、') : ''}`}</div>`;
  const strip = hrs.filter(h => h.hour >= Math.min(nowH, openH) && h.hour <= Math.max(closeH, 22)).filter(h => !isToday || h.hour >= nowH).map(h => {
    const [lab, ico] = WMO(h.code);
    return `<div class="hr ${isWet(h) ? 'wet' : ''}"><span class="h">${h.hour}時</span><svg><use href="#w-${ico}"/></svg><b>${tC(h.temp)}</b><span class="fl">体感${tC(h.feel)}</span><span class="pop">${h.pop}%</span></div>`;
  }).join('');
  const adv = clothingAdvice(hrs, openH, closeH).map(([k, v]) => `<li><b>${esc(k)}</b>${esc(v)}</li>`).join('');
  const al = (Wx.alerts.list || []);
  const alerts = al.length ? `<div class="card alert"><b>気象警報・注意報（米国気象局）</b>${al.map(a => `<div class="small">${esc(a.event)} — ${esc(a.headline || '')}</div>`).join('')}</div>` : '';
  return `<section class="sec"><h2>天気 <small>${esc(day.date.slice(5).replace('-', '/'))}</small></h2>${alerts}
    <div class="card">${head}${rainLine}<div class="hours" role="list">${strip}</div>
    ${adv ? `<ul class="advice">${adv}</ul>` : ''}
    <div class="src">天気: Open-Meteo 取得 ${esc(fmtTime(new Date(w.at).toISOString()))}（${esc(ago(w.at))}）・30分ごとに更新・パーク付近の予報${Wx.err ? ' ・最新の取得に失敗' : ''}</div></div></section>`;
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
        <span class="n"><b>DAY ${i + 1} · ${esc(p.nameEn.replace(/^Universal /, ''))}</b><span class="small muted">${esc(p.nameJa)}${tag}<br>${esc(d.reason || '')}${(() => { const w = Wx.daily(d.park, d.date); if (!w) return ''; const [lab] = WMO(w.code); return `<span class="dwx">${esc(lab)} ${tC(w.max)}/${tC(w.min)}C 体感最低${tC(w.feelMin)}C 雨${w.pop}%</span>`; })()}</span></span>
      </button>`;
    }).join('') + `</div>${auto ? '' : '<p class="small"><button class="btn" data-day-auto>日付どおりに戻す</button></p>'}
    <p class="small muted">1日1パーク（パーク間移動なし）。順番は設定で入れ替えできます。</p></section>`;
}

/* ---------- rides (live list) ---------- */
function waitClass(w) { return w == null ? 'w-none' : w <= 20 ? 'w-green' : w <= 45 ? 'w-yellow' : w <= 75 ? 'w-orange' : 'w-red'; }
const STATUS_JA = { OPERATING: '運営中', DOWN: '一時休止', CLOSED: '休止中', REFURBISHMENT: '改修中' };
function waitOf(x) { return x.queue && x.queue.STANDBY ? x.queue.STANDBY.waitTime : null; }
/* ---------- attractions: 静的データ＋ライブ ---------- */
const liveById = park => { const L = Live.live[park]; const m = {}; if (L) for (const x of L.list) { m[x.id] = x; m['n:' + cleanName(x.name).toLowerCase()] = x; } return m; };
function liveFor(item, map) { return map[item.id] || map['n:' + cleanName(item.en).toLowerCase()] || null; }
const done = () => store.get('done', {});
const THRILL_JA = ['なし', 'おだやか', 'ややスリル', 'スリルあり', 'かなり怖い', '絶叫'];
const WET_JA = ['濡れない', '少し濡れる', 'ずぶ濡れ'];
const IO_JA = { in: '屋内', out: '屋外', mix: '一部屋外' };
function thrillDots(n) { return `<span class="dots" aria-label="絶叫度 ${n}/5">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`; }
function heightText(it) { return it.heightIn ? `${it.heightCm}cm（${it.heightIn}in）以上` : (it.kind === 'ride' ? '不明（公式アプリで確認）' : 'なし'); }
function waitBadge(lv) {
  if (!lv) return `<span class="wait w-none"><small>—</small></span>`;
  const w = waitOf(lv);
  return lv.status === 'OPERATING' && w != null ? `<span class="wait ${waitClass(w)}"><b>${w}</b><small>分</small></span>`
    : `<span class="wait w-none"><small>${esc(STATUS_JA[lv.status] || lv.status || '—')}</small></span>`;
}
function ridesHTML() {
  const park = activeDay().park, L = Live.live[park], map = liveById(park), d = done();
  const f = store.get('rideFilter', {}), sort = store.get('rideSort', 'wait');
  let items = (App.attr || []).filter(i => i.park === park && (i.kind === 'ride' || i.kind === 'play'));
  const total = items.length;
  if (f.indoor) items = items.filter(i => i.io === 'in');
  if (f.dry) items = items.filter(i => !i.wet);
  if (f.maxThrill) items = items.filter(i => i.thrill <= f.maxThrill);
  if (f.cm) items = items.filter(i => !i.heightCm || i.heightCm <= f.cm);
  if (f.hideDone) items = items.filter(i => !d[i.id]);
  if (!f.play) items = items.filter(i => i.kind === 'ride');
  const rows = items.map(i => ({ i, lv: liveFor(i, map) })).map(r => ({ ...r, w: r.lv && r.lv.status === 'OPERATING' ? waitOf(r.lv) : null }));
  rows.sort(sort === 'name' ? (a, b) => a.i.en.localeCompare(b.i.en)
    : sort === 'thrill' ? (a, b) => b.i.thrill - a.i.thrill || a.i.en.localeCompare(b.i.en)
    : (a, b) => (a.w == null) - (b.w == null) || (a.w ?? 0) - (b.w ?? 0) || a.i.en.localeCompare(b.i.en));
  const err = Live.err['l' + park];
  const head = L ? `<div class="src ${Date.now() - L.at > LIVE_MS * 2 ? 'stale' : ''}">待ち時間: ${esc(L.src)} 取得 ${esc(fmtTime(new Date(L.at).toISOString()))}（${esc(ago(L.at))}）・5分ごとに自動更新${err ? ' ・最新の取得に失敗' : ''}</div>`
    : `<div class="src stale">待ち時間を取得できていません${err ? `（${esc(err)}）` : ''}。下のリストは見られます。</div>`;
  const credit = L && L.src.startsWith('queue-times') ? '<p class="small muted">Powered by <a href="https://queue-times.com/" target="_blank" rel="noopener">Queue-Times.com</a></p>' : '';
  const chip = (k, label, on) => `<button class="fchip" data-filter="${k}" aria-pressed="${!!on}">${label}</button>`;
  const filters = `<div class="filters">
    ${chip('indoor', '屋内だけ', f.indoor)}${chip('dry', '濡れない', f.dry)}${chip('thrill3', '絶叫度3以下', f.maxThrill === 3)}${chip('hideDone', '体験済みを隠す', f.hideDone)}${chip('play', '遊び場も表示', f.play)}
    <label class="fcm">身長 <input type="number" inputmode="numeric" min="80" max="200" step="1" placeholder="cm" value="${f.cm || ''}" data-cm> cm の子が乗れる</label></div>
    <div class="seg" role="group" aria-label="並び替え"><button data-sort="wait" aria-pressed="${sort === 'wait'}">待ち時間順</button><button data-sort="name" aria-pressed="${sort === 'name'}">名前順</button><button data-sort="thrill" aria-pressed="${sort === 'thrill'}">絶叫順</button><button data-refresh>更新</button></div>`;
  const list = rows.map(({ i, lv }) => `<li><button class="ride" data-item="${i.id}">${waitBadge(lv)}<span class="rn"><b>${esc(i.en)}</b><span class="ja">${esc(i.ja)}</span>
      <span class="meta">${thrillDots(i.thrill)}<span>${esc(IO_JA[i.io] || '')}</span>${i.wet ? `<span class="wet">${esc(WET_JA[i.wet])}</span>` : ''}<span>${i.heightIn ? i.heightCm + 'cm〜' : ''}</span>${i.p2p ? '<span class="warn">2パーク券のみ</span>' : ''}${d[i.id] ? '<span class="donemark">体験済み</span>' : ''}</span></span></button></li>`).join('');
  return head + credit + filters + `<p class="small muted">${rows.length} / ${total}件</p><ul class="rides">${list || '<li class="small muted">条件に合うものがありません</li>'}</ul>` + showsHTML(park, map);
}
function showsHTML(park, map) {
  const items = (App.attr || []).filter(i => i.park === park && (i.kind === 'show' || i.kind === 'meet'));
  const rows = items.map(i => { const lv = liveFor(i, map); const times = ((lv && lv.showtimes) || []).filter(t => t.startTime).map(t => ({ t: fmtTime(t.startTime), past: new Date(t.startTime) < new Date() })); return { i, lv, times }; })
    .sort((a, b) => (b.times.length > 0) - (a.times.length > 0) || (b.i.holiday === true) - (a.i.holiday === true) || a.i.en.localeCompare(b.i.en));
  return `<h3 class="subh">ショー・グリーティング</h3><ul class="shows">${rows.map(({ i, lv, times }) => `<li><button class="show" data-item="${i.id}"><b>${esc(i.en)}</b><span class="ja">${esc(i.ja)}${i.holiday ? '<span class="xmas">クリスマス限定</span>' : ''}</span>
    <span class="times">${times.length ? times.map(t => `<span class="${t.past ? 'past' : ''}">${esc(t.t)}</span>`).join('') : `<span class="small muted">${lv && lv.status === 'OPERATING' ? '時刻の発表なし（常時）' : '本日の時刻は未発表／公式アプリで確認'}</span>`}</span></button></li>`).join('')}</ul>`;
}
/* bottom sheet */
function openSheet(html) {
  let sh = $('#sheet');
  if (!sh) { sh = document.createElement('div'); sh.id = 'sheet'; sh.innerHTML = '<div class="sheet-bg" data-close></div><div class="sheet" role="dialog" aria-modal="true"><button class="sheet-x" data-close aria-label="閉じる">×</button><div class="sheet-body"></div></div>'; document.body.appendChild(sh); }
  sh.querySelector('.sheet-body').innerHTML = html; sh.classList.add('open'); sh.querySelector('.sheet').scrollTop = 0;
}
function closeSheet() { const sh = $('#sheet'); if (sh) sh.classList.remove('open'); }
function itemSheetHTML(id) {
  const i = (App.attr || []).find(x => x.id === id); if (!i) return '';
  const lv = liveFor(i, liveById(i.park)), d = done();
  const rows = i.kind === 'ride' || i.kind === 'play' ? [
    ['種類', i.type], ['絶叫度（目安）', `${thrillDots(i.thrill)} ${THRILL_JA[i.thrill]}`], ['身長制限', heightText(i)], ['水濡れ', WET_JA[i.wet || 0]], ['屋内/屋外', IO_JA[i.io] || '不明'],
    ['乗っている時間', i.dur ? `約${i.dur}分` : '不明'], ['Express', i.express ? '使える' : '不明'], ['シングルライダー', i.single ? 'あり' : '不明']
  ] : [['種類', i.type], ['屋内/屋外', IO_JA[i.io] || '不明']];
  const times = ((lv && lv.showtimes) || []).filter(t => t.startTime).map(t => fmtTime(t.startTime));
  return `<div class="eyebrow">${esc(parkById(i.park).nameEn)}${i.ip ? ' · ' + esc(i.ip) : ''}</div>
    <h2 class="sheet-title">${esc(i.en)}</h2><div class="ja">${esc(i.ja)}</div>
    ${i.kind === 'ride' || i.kind === 'play' ? `<div class="sheet-wait">${waitBadge(lv)}<span class="small muted">${lv ? '現在の状況（' + esc(ago(Live.live[i.park].at)) + '）' : 'ライブ情報なし'}</span></div>` : times.length ? `<div class="times">${times.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    ${i.p2p ? '<div class="card warn-card small">2パーク券（パーク・トゥ・パーク）専用。今回の1日1パーク券では乗れない前提です。</div>' : ''}
    <p>${esc(i.desc)}</p>
    <dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${k === '絶叫度（目安）' ? v : esc(v)}</dd>`).join('')}</dl>
    ${i.facts && i.facts.length ? `<h3 class="subh">豆知識</h3><ul class="facts">${i.facts.map(f => `<li>${esc(f.t)}${f.src ? ` <a href="${esc(f.src)}" target="_blank" rel="noopener">出典</a>` : ''}</li>`).join('')}</ul>` : ''}
    ${i.kind === 'ride' || i.kind === 'play' ? `<button class="btn ${d[i.id] ? '' : 'primary'} wide" data-done="${i.id}">${d[i.id] ? '体験済みを取り消す' : '体験済みにする'}</button>` : ''}
    <div class="src">出典: ${(i.src || []).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https:\/\/(en\.)?/, '').slice(0, 48))}</a>`).join(' ／ ') || 'なし'}・位置: ThemeParks.wiki。絶叫度・濡れ・屋内外はガイド作成者の目安です。</div>`;
}
function xmasHTML() {
  const day = activeDay(), park = day.park, map = liveById(park), isToday = nowParts().date === day.date;
  const items = (App.attr || []).filter(i => i.park === park && i.holiday);
  if (!items.length) return '';
  const rows = items.map(i => {
    const lv = liveFor(i, map);
    const t = isToday ? ((lv && lv.showtimes) || []).filter(x => x.startTime).map(x => ({ t: fmtTime(x.startTime), past: new Date(x.startTime) < new Date() })) : [];
    const timeHTML = t.length ? t.map(x => `<span class="${x.past ? 'past' : ''}">${esc(x.t)}</span>`).join('')
      : `<span class="small muted">${isToday && lv && lv.status === 'OPERATING' ? '開催中（時刻の発表なし）' : isToday ? '時刻は発表され次第ここに表示／要公式アプリ確認' : '当日にここへ時刻を表示（要公式アプリ確認）'}</span>`;
    return `<li><button class="show" data-item="${i.id}"><b>${esc(i.en)}</b><span class="ja">${esc(i.ja)}</span><span class="times">${timeHTML}</span></button></li>`;
  }).join('');
  return `<section class="sec"><h2>クリスマス限定 <small>${esc(parkById(park).nameEn.replace(/^Universal /, ''))}</small></h2><ul class="shows xmas-list">${rows}</ul>
    <div class="src">開催期間: 11月〜1月上旬（<a href="https://en.wikipedia.org/wiki/Universal_Orlando" target="_blank" rel="noopener">Wikipedia</a>）。時刻: ThemeParks.wiki のライブ情報。</div></section>`;
}
const soon = (title, what) => `<section class="sec"><h2>${title}</h2><div class="card placeholder">${what}<br><span class="small">準備中（順次追加）</span></div></section>`;

const Views = {
  home() {
    return heroHTML()
      + nextHTML()
      + weatherHTML()
      + xmasHTML()
      + daysHTML();
  },
  map() { return ''; },
  rides() { return `<section class="sec"><h2>アトラクション <small>${esc(parkById(activeDay().park).nameEn)}</small></h2>${ridesHTML()}</section>`; },
  plan() { return planHTML(); },
  guide() {
    return facilitiesHTML() + collectedHTML() + settingsHTML()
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
  document.body.classList.toggle('on-map', App.route === 'map');
  if (typeof MapView !== 'undefined') { if (App.route === 'map') { if (keepScroll && MapView.map) MapView.draw(); else MapView.show(); } else MapView.hide(); }
}
function onPositionChanged() { checkFences(); if (App.route === 'home' || App.route === 'guide') render(true); }

document.addEventListener('click', e => {
  const day = e.target.closest('.day[data-date]');
  if (day) {
    const today = nowParts().date;
    store.set('dayOverride', day.dataset.date === today ? null : day.dataset.date);
    applyTheme(); render(); refreshLive(); return;
  }
  if (e.target.closest('[data-day-auto]')) { store.set('dayOverride', null); applyTheme(); render(); refreshLive(); return; }
  const so = e.target.closest('[data-sort]'); if (so) { store.set('rideSort', so.dataset.sort); render(true); return; }
  if (e.target.closest('[data-refresh]')) { refreshLive(true); return; }
  const fc = e.target.closest('[data-filter]');
  if (fc) {
    const f = store.get('rideFilter', {}), k = fc.dataset.filter;
    if (k === 'thrill3') f.maxThrill = f.maxThrill === 3 ? null : 3; else f[k] = !f[k];
    store.set('rideFilter', f); render(true); return;
  }
  const fb = e.target.closest('[data-fac]'); if (fb) { store.set('facCat', fb.dataset.fac); render(true); return; }
  if (e.target.closest('[data-locate]')) { e.target.closest('[data-locate]').textContent = '取得中…'; Pos.once().then(p => { if (p) checkFences(); if (!p) alert('現在地を取得できませんでした。位置情報の許可を確認するか、マップで場所を指定してください。'); render(true); }); return; }
  const it = e.target.closest('[data-item]'); if (it) { const fc = $('#factcard'); if (fc && fc.contains(it)) fc.classList.remove('show'); openSheet(itemSheetHTML(it.dataset.item)); return; }
  if (e.target.closest('[data-close]')) { closeSheet(); return; }
  if (e.target.closest('[data-fc-close]')) { $('#factcard').classList.remove('show'); return; }
  const dn = e.target.closest('[data-done]');
  if (dn) { const d = done(); if (d[dn.dataset.done]) delete d[dn.dataset.done]; else d[dn.dataset.done] = Date.now(); store.set('done', d); openSheet(itemSheetHTML(dn.dataset.done)); render(true); }
});

document.addEventListener('change', e => {
  if (e.target.matches('[data-cm]')) { const f = store.get('rideFilter', {}); const v = parseInt(e.target.value, 10); f.cm = v >= 80 && v <= 200 ? v : null; store.set('rideFilter', f); render(true); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

function tickClock() { $('#clock').textContent = nowParts().time; }

async function loadData(name) { // ネット(4秒) → SWキャッシュ → 端末保存のコピー の順。圏外・弱い電波でも開けるように
  const url = 'data/' + name + '.json';
  try {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 4000);
    const r = await fetch(url, { cache: 'no-cache', signal: c.signal }); clearTimeout(t);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json(); try { localStorage.setItem('uog:data:' + name, JSON.stringify(j)); } catch (e) { /* 容量不足は無視 */ }
    return j;
  } catch (e) {
    try { if (window.caches) { const hit = await caches.match(url, { ignoreSearch: true }); if (hit) return await hit.json(); } } catch (e2) { /* 次へ */ }
    const saved = localStorage.getItem('uog:data:' + name);
    if (saved) return JSON.parse(saved);
    throw e;
  }
}
async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  tickClock(); setInterval(tickClock, 15000);
  try {
    const [seed, attr, fac, din] = await Promise.all(['seed', 'attractions', 'facilities', 'dining'].map(loadData));
    App.seed = seed; App.attr = attr.items; App.fac = fac.items; App.dining = din.items;
  } catch (e) {
    $('#view').innerHTML = '<div class="sec"><div class="card">データを読み込めませんでした。通信のある所で一度開いてください。<br><button class="btn gold" onclick="location.reload()">もう一度</button></div></div>';
    return;
  }
  const s = store.get('settings', {});
  if (s.sun) document.body.classList.add('sun');
  if (s.fs) document.body.classList.add('fs-' + s.fs);
  applyTheme();
  window.addEventListener('hashchange', render);
  render();
  setTimeout(checkFences, 1500);
  refreshLive();
  setInterval(() => { if (!document.hidden) refreshLive(); }, 60 * 1000); // 5分経過したものだけ再取得
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLive(); });
}
boot();
