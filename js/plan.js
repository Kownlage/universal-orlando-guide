/* 今日の計画: 残り時間で回れる順路を貪欲法で組む。ショーは固定点、食事は混雑ピーク(12:00–13:30)を外す、90分ごとに休憩 */
'use strict';
const MEAL_MIN = 45, REST_MIN = 15, SHOW_EARLY = 15;
function waitEstimator(park, day, openM, nowM, isToday) {
  const map = liveById(park), L = Live.live[park], fresh = isToday && nowM >= openM && nowM < closeM && L && Date.now() - L.at < 20 * 60000; // 開園中だけ実測値を使う（開園前は全てCLOSEDのため）
  const xp = (i, r) => prefs().express && i.express ? { w: Math.min(r.w, 15), est: true, xp: true } : r; // Express: 実待ちのデータが無いので15分を上限の仮定
  const curve = m => Math.max(.3, CROWD_CURVE((m - openM) / 60));
  return (i, t) => {
    if (fresh) {
      const lv = liveFor(i, map);
      if (!lv || lv.status !== 'OPERATING') return { skip: true };
      const w = waitOf(lv);
      if (w != null) return xp(i, { w: Math.round(w * curve(t) / curve(nowM) / 5) * 5, est: t > nowM + 20 });
    }
    // 実データなし: 時間帯カーブ×仮定の平均（推定と明示）
    return xp(i, { w: Math.round(CROWD_PEAK * curve(t) * (i.thrill >= 3 ? 1.3 : .7) / 5) * 5, est: true });
  };
}
function buildPlan(fromNow) {
  const day = activeDay(), park = day.park, nowD = simNow(), now = nowParts(nowD), nowMin = toMin(now.time);
  const real = Live.hours(park, day.date), seed = day.hoursSeed || {};
  const openM = toMin(openOf(real, seed)), closeM = toMin((real && real.close) || seed.close || '21:00');
  const isToday = now.date === day.date;
  let t = isToday ? Math.max(openM, nowMin) : openM;
  const P = prefs(), dn = done(), skip = (store.get('skip', {})[day.date]) || {}, f = store.get('rideFilter', {});
  const est = waitEstimator(park, day, openM, nowMin, isToday);
  const c = parkById(park).center;
  let at = (isToday && Pos.fresh()) || { lat: c.lat, lng: c.lng };
  const hrs = Wx.hours(park, day.date), wxAt = m => hrs.find(h => h.hour === Math.floor(m / 60));
  // 固定点: 時刻が出ているショー（クリスマス限定と必見を優先、各1回）
  const map = liveById(park), fixed = [];
  for (const i of App.attr || []) {
    if (i.park !== park || !(i.kind === 'show' || i.kind === 'meet') || dn[i.id] || skip[i.id]) continue;
    if (!i.holiday && !P.mustIP.includes(i.ip)) continue;
    const lv = liveFor(i, map);
    const times = ((lv && lv.showtimes) || []).map(x => x.startTime && toMin(nowParts(new Date(x.startTime)).time)).filter(m => m != null && m >= t + 10 && m < closeM);
    if (times.length) fixed.push({ type: 'show', i, t: times[0], dur: Math.ceil(i.dur || 20) });
  }
  fixed.sort((a, b) => a.t - b.t);
  // 食事枠: 昼は11:00（12時前に入れる）か13:30以降、夜は17:00
  const meals = [];
  if (t <= 11 * 60) meals.push(11 * 60); else if (t < 13 * 60 + 30) meals.push(13 * 60 + 30); else if (t < 15 * 60) meals.push(t);
  if (closeM - 17 * 60 >= 90 && t < 17 * 60 + 30) meals.push(Math.max(t, 17 * 60));
  const items = [], used = new Set();
  let lastRest = t, guard = 0;
  const near = pred => allPlaces().filter(x => x.park === park && x.lat && pred(x)).map(x => ({ x, d: distM(at, x) })).sort((a, b) => a.d - b.d)[0]?.x;
  while (t < closeM - 10 && guard++ < 80) {
    // 次の固定点
    const fx = fixed.find(x => !x.done);
    if (fx && fx.t - SHOW_EARLY - walkMin(at, fx.i) <= t + 5) {
      const w = walkMin(at, fx.i); items.push({ type: 'show', i: fx.i, t: Math.max(t + w, fx.t - SHOW_EARLY), start: fx.t, walk: w, dur: fx.dur });
      t = fx.t + fx.dur; at = fx.i; fx.done = true; continue;
    }
    if (meals.length && t >= meals[0] - 10) {
      meals.shift();
      const r = near(x => x.dining && (x.kind === 'meal' || x.kind === 'table'));
      if (r) { const w = walkMin(at, r); items.push({ type: 'meal', f: r, t: t + w, walk: w, dur: MEAL_MIN }); t += w + MEAL_MIN; at = r; lastRest = t; continue; }
    }
    if (t - lastRest >= 90) {
      const r = near(x => x.cat === 'toilet');
      const w = r ? walkMin(at, r) : 0; items.push({ type: 'rest', f: r, t: t + w, walk: w, dur: REST_MIN }); t += w + REST_MIN; if (r) at = r; lastRest = t; continue;
    }
    const limit = Math.min(closeM, fx ? fx.t - SHOW_EARLY : closeM, meals.length ? meals[0] + 20 : closeM);
    let best = null;
    for (const i of App.attr || []) {
      if (i.park !== park || i.kind !== 'ride' || !i.lat || dn[i.id] || skip[i.id] || used.has(i.id) || i.p2p && used.has('p2p')) continue;
      if (i.thrill > P.maxThrill || (i.p2p && !P.p2p) || (f.cm && i.heightCm && i.heightCm > f.cm)) continue;
      const w = walkMin(at, i), e = est(i, t + w); if (e.skip) continue;
      const dur = Math.ceil(i.dur || DEFAULT_DUR), end = t + w + e.w + dur;
      if (t + w + e.w > closeM || (end > limit && limit < closeM)) continue;
      let cost = w + e.w + dur - 3 * Math.min(i.thrill, P.maxThrill) - (P.mustIP.includes(i.ip) ? 70 : 0);
      const h = wxAt(t + w);
      if (h && isWet(h)) cost += (i.io === 'out' ? 20 : 0) + (i.wet ? 30 : 0) - (i.io === 'in' ? 10 : 0);
      else if (h && h.feel < 12 && i.wet) cost += 25 * i.wet;
      if (!best || cost < best.cost) best = { i, w, e, dur, cost };
    }
    if (!best) { // 何も収まらない: 次の固定点/食事まで待つ、なければ終了
      const nx = Math.min(fx ? fx.t - SHOW_EARLY - 5 : Infinity, meals.length ? meals[0] : Infinity);
      if (nx === Infinity || nx <= t) { if (meals.length) { meals[0] = t; continue; } break; }
      items.push({ type: 'free', t, dur: nx - t }); t = nx; continue;
    }
    items.push({ type: 'ride', i: best.i, t: t + best.w, walk: best.w, wait: best.e.w, est: best.e.est, xp: best.e.xp, dur: best.dur });
    used.add(best.i.id); if (best.i.p2p) used.add('p2p');
    t += best.w + best.e.w + best.dur; at = best.i;
  }
  const plan = { date: day.date, park, at: Date.now(), from: isToday ? Math.max(openM, nowMin) : openM, openM, closeM, live: isToday && nowMin >= openM && nowMin < closeM && !!Live.live[park], items: items.map(x => ({ ...x, i: x.i && x.i.id, f: x.f && { en: x.f.en || x.f.name, ja: x.f.ja, lat: x.f.lat, lng: x.f.lng, mo: x.f.mobileOrder } })) };
  const all = store.get('plans', {}); all[day.date] = plan; store.set('plans', all);
  return plan;
}
function getPlan() {
  const day = activeDay(), p = (store.get('plans', {}))[day.date];
  if (!p || p.park !== day.park || !App.attr) return App.attr ? buildPlan() : null;
  return p;
}
function planHTML() {
  const day = activeDay(), p = getPlan(); if (!p) return '';
  const byId = Object.fromEntries((App.attr || []).map(i => [i.id, i])), dn = done(), skip = (store.get('skip', {})[day.date]) || {};
  const now = toMin(nowParts(simNow()).time), isToday = nowParts(simNow()).date === day.date;
  const rows = p.items.map(x => {
    const i = x.i && byId[x.i];
    if (i && skip[i.id]) return '';
    const past = isToday && x.t + (x.dur || 0) + (x.wait || 0) < now, isDone = i && dn[i.id];
    let body;
    if (x.type === 'ride') body = `<button class="nm-t" data-item="${i.id}"><b>${esc(i.en)}</b><span class="ja">${esc(i.ja)}</span></button>
      <p>徒歩${x.walk}分・${x.xp ? 'Express ' : ''}待ち${x.est ? '推定' : ''}${x.wait}分・所要${x.dur}分</p>
      <div class="nb"><button class="btn" data-done="${i.id}">${isDone ? '✓ 体験済み' : '体験済み'}</button><button class="btn" data-pskip="${i.id}">パス</button></div>`;
    else if (x.type === 'show') body = `<button class="nm-t" data-item="${i.id}"><b>${esc(i.en)}</b><span class="ja">${esc(i.ja)} ・ ${hm(x.start)}開始（固定）</span></button>
      <p>徒歩${x.walk}分・${SHOW_EARLY}分前に到着</p><div class="nb"><button class="btn" data-pskip="${i.id}">パス</button></div>`;
    else if (x.type === 'meal') body = `<b>食事: ${esc(x.f.en)}</b><span class="ja">${esc(x.f.ja || '')}${x.f.mo ? ' ・ モバイルオーダー可' : ''}</span><p>徒歩${x.walk}分・${x.dur}分（混雑ピーク12:00–13:30を外す）</p>
      <div class="nb"><button class="btn" data-body="meal">食べた</button><button class="btn" data-go="${x.f.lat},${x.f.lng}">地図</button></div>`;
    else if (x.type === 'rest') body = `<b>休憩・トイレ</b><span class="ja">${esc(x.f ? x.f.en || 'トイレ' : '近くのベンチ')}</span><p>${x.walk ? `徒歩${x.walk}分・` : ''}${x.dur}分（前の休憩から90分）</p>
      <div class="nb"><button class="btn" data-body="rest">休憩した</button>${x.f ? `<button class="btn" data-go="${x.f.lat},${x.f.lng}">地図</button>` : ''}</div>`;
    else body = `<b>自由時間</b><p>${x.dur}分（次の予定まで。買い物・写真・クリスマスの飾り）</p>`;
    return `<li class="tl tl-${x.type}${past ? ' past' : ''}${isDone ? ' done' : ''}"><time>${hm(x.t)}</time><div>${body}</div></li>`;
  }).join('');
  const last = p.items.filter(x => x.type === 'ride').slice(-1)[0];
  return `<section class="sec"><h2>${isToday ? '今日の計画' : '計画の下書き'} <small>${esc(parkById(p.park).nameEn.replace(/^Universal /, ''))} ${hm(p.openM)}–${hm(p.closeM)}</small></h2>
    <div class="plan-bar"><span class="small">${hm(p.from)}から作成 · ${ago(p.at)}</span><button class="btn gold" data-replan>再計画</button></div>
    <ol class="timeline">${rows || '<li class="small">組める予定がありません。</li>'}</ol>
    <div class="card small">閉園間際: ${hm(p.closeM)}の閉園時刻までに列に並べば乗れるのが一般的です（要現地確認）。最後は人気の乗り物に並ぶのも手。${last ? '' : ''}</div>
    <div class="src">待ち時間: ${p.live ? '今の実測値を時間帯カーブで延長した推定' : '実データなし。時間帯カーブと仮定の平均による推定'}。徒歩は推定（1分70m・迂回1.35倍）。ショーは時刻が発表されたクリスマス限定・必見のみ固定点にします。体験済み・パスの後は「再計画」を押してください。</div></section>`;
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-replan]')) { buildPlan(); render(true); return; }
  const ps = e.target.closest('[data-pskip]');
  if (ps) { const s = store.get('skip', {}), d = activeDay().date; (s[d] = s[d] || {})[ps.dataset.pskip] = Date.now(); store.set('skip', s); buildPlan(); render(true); }
});
