/* 次の一手エンジン（SPEC §3）。重み W は調整可。理由文は採点の内訳から作る */
'use strict';
const W = {
  base: 50, perWaitMin: .6, dipBonus: 15, perWalkMin: 1.2, backtrack: 8, mustIP: 20,
  rainIndoor: 18, rainOutdoor: 15, rainWet: 25, coldIndoor: 8, coldWet: 20, showSoon: 25, lastHourShort: 10
};
const REST_AFTER_MIN = 90, HUNGRY_AFTER_MIN = 240, DEFAULT_DUR = 8;
const prefs = () => Object.assign({ maxThrill: 5, mustIP: [], express: false, early: false }, store.get('settings', {}));
const openOf = (real, seed) => (prefs().early && real && real.early) ? real.early : ((real && real.open) || seed.open || '09:00'); // 早期入園ONなら早期の時刻から
const simNow = () => { const s = store.get('simNow', null); return s ? new Date(s) : new Date(); }; // テスト用（通常は未設定）
const toMin = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;

/* 本日の待ち時間の記録（「通常より短い」の基準。捏造を避けるため、実際に見た値の平均だけを使う） */
function logWaits(park) {
  const L = Live.live[park]; if (!L || Date.now() - L.at > 20 * 60000) return;
  const today = nowParts().date, log = store.get('waitLog', {});
  if (log.date !== today) { log.date = today; log.r = {}; }
  const slot = Math.floor(L.at / (10 * 60000)); // 10分ごとに1点
  for (const x of L.list) {
    const w = waitOf(x); if (x.status !== 'OPERATING' || w == null) continue;
    const r = log.r[x.id] || (log.r[x.id] = { s: [], v: [] });
    if (r.s[r.s.length - 1] !== slot) { r.s.push(slot); r.v.push(w); if (r.v.length > 80) { r.s.shift(); r.v.shift(); } }
  }
  store.set('waitLog', log);
}
function todayAvg(liveId) {
  const log = store.get('waitLog', {}); if (log.date !== nowParts().date) return null;
  const r = log.r && log.r[liveId]; if (!r || r.v.length < 3) return null;
  return Math.round(r.v.reduce((a, b) => a + b, 0) / r.v.length);
}

/* 休憩・食事の記録 */
function bodyClock(openM, nowM) {
  const b = store.get('body', {}), today = nowParts().date;
  const tm = ts => { if (!ts) return null; const p = nowParts(new Date(ts)); return p.date === today ? toMin(p.time) : null; };
  const rest = tm(b.rest), meal = tm(b.meal);
  return {
    restAt: rest ?? openM, restGuess: rest == null,
    mealAt: meal ?? (openM - 60), mealGuess: meal == null, // 朝食は開園1時間前と仮定
    sinceRest: nowM - (rest ?? openM), sinceMeal: nowM - (meal ?? (openM - 60))
  };
}

function nextMoves() {
  const day = activeDay(), park = day.park, nowD = simNow(), now = nowParts(nowD), nowM = toMin(now.time);
  const real = Live.hours(park, day.date), seed = day.hoursSeed || {};
  const openM = toMin(openOf(real, seed)), closeM = toMin((real && real.close) || seed.close || '21:00');
  const isToday = now.date === day.date;
  const st = { isToday, openM, closeM, nowM, phase: !isToday ? 'other' : nowM < openM ? 'before' : nowM >= closeM ? 'after' : 'open' };
  if (st.phase !== 'open') return { st, list: [] };
  logWaits(park);
  const P = prefs(), pos = Pos.fresh(), map = liveById(park), L = Live.live[park];
  const liveFresh = L && Date.now() - L.at < 20 * 60000;
  const dn = done(), skip = (store.get('skip', {})[now.date]) || {};
  const lastHour = closeM - nowM <= 60;
  // 天気: 次の60分
  const hrs = Wx.hours(park, day.date), hNow = Math.floor(nowM / 60);
  const next = hrs.filter(h => h.hour === hNow || h.hour === hNow + 1);
  const rainSoon = next.some(isWet), cold = next.length && Math.min(...next.map(h => h.feel)) < 12;
  // 直前に体験した場所（逆行判定）
  const lastDone = Object.entries(dn).filter(([, t]) => nowParts(new Date(t)).date === now.date).sort((a, b) => b[1] - a[1])[0];
  const prevPt = lastDone && (App.attr || []).find(i => i.id === lastDone[0]);
  const out = [];
  for (const i of App.attr || []) {
    if (i.park !== park || !i.lat || dn[i.id] || skip[i.id]) continue;
    const lv = liveFor(i, map), why = [], minus = [];
    let s = W.base;
    const walk = pos ? walkMin(pos, i) : null;
    const isShow = i.kind === 'show' || i.kind === 'meet';
    let wait = null, showAt = null;
    if (isShow) {
      const t = ((lv && lv.showtimes) || []).map(x => x.startTime && new Date(x.startTime)).filter(Boolean)
        .map(d => toMin(nowParts(d).time)).filter(m => m - nowM >= (walk || 0) && m - nowM <= 30)[0];
      if (t == null) continue; // ショーは開始30分前以内だけ候補にする
      showAt = t; s += W.showSoon; why.push(`${hm(t)}開始のショー（あと${t - nowM}分）・見逃し防止`);
    } else {
      if (liveFresh) {
        if (!lv || lv.status !== 'OPERATING') continue;
        wait = waitOf(lv);
      }
      if (i.thrill > P.maxThrill || (i.p2p && !P.p2p)) continue; // ホグワーツ特急はパーク・トゥ・パーク券が必要
      const f = store.get('rideFilter', {}); if (f.cm && i.heightCm && i.heightCm > f.cm) continue;
      if (wait != null) {
        s -= W.perWaitMin * wait * (P.express && i.express ? .3 : 1);
        if (P.express && i.express) why.push('Express対象（実際の待ちは不明・短め）');
        const avg = todayAvg(lv.id);
        if (avg != null && wait <= avg * .7 && avg - wait >= 10) { s += W.dipBonus; why.push(`待ち${wait}分（本日の平均${avg}分）・今が狙い目`); }
        else why.push(`待ち${wait}分`);
      } else why.push(liveFresh ? '待ち時間の発表なし' : '待ち時間が古い／不明');
    }
    if (walk != null) {
      s -= W.perWalkMin * walk; why.unshift(`徒歩${walk}分`);
      if (prevPt && pos && distM(prevPt, i) < distM(prevPt, pos) - 80 && walk > 5) { s -= W.backtrack; minus.push('来た方向へ戻る'); }
    }
    // 閉園に収まるか
    const need = (walk || 0) + (wait || 0) + (i.dur ? Math.ceil(i.dur) : DEFAULT_DUR);
    if (!isShow && nowM + (walk || 0) + (wait || 0) > closeM) continue; // 列に並べる最終時刻を過ぎる
    if (lastHour && !isShow && need <= 30) { s += W.lastHourShort; why.push('閉園前でも回れる'); }
    if (P.mustIP.includes(i.ip)) { s += W.mustIP; why.push('必見'); }
    if (rainSoon) {
      if (i.io === 'in') { s += W.rainIndoor; why.push('雨が来る前に屋内へ'); }
      else if (i.io === 'out') { s -= W.rainOutdoor; minus.push('雨が近い屋外'); }
      if (i.wet) { s -= W.rainWet; minus.push('濡れる'); }
    } else if (cold) {
      if (i.io === 'in') { s += W.coldIndoor; why.push('寒いので屋内'); }
      if (i.wet) { s -= W.coldWet * i.wet; minus.push('寒い日に濡れる'); }
    }
    out.push({ type: isShow ? 'show' : 'ride', i, s: Math.round(s), why, minus, wait, walk, showAt });
  }
  out.sort((a, b) => b.s - a.s);
  const list = []; let shows = 0; // ショーは上位に1件まで（乗り物が押し出されないように）
  for (const c of out) { if (c.type === 'show' && shows++) continue; list.push(c); if (list.length === 3) break; }
  // 疲労・食事モデル（上位に差し込む）
  const bc = bodyClock(openM, nowM);
  const nearest = pred => {
    const c = allPlaces().filter(f => f.park === park && f.lat && pred(f));
    if (!pos) return c[0] || null;
    return c.map(f => ({ f, d: distM(pos, f) })).sort((a, b) => a.d - b.d)[0]?.f || null;
  };
  const inMealWindow = (nowM >= 10 * 60 + 30 && nowM < 11 * 60 + 30) || (nowM >= 14 * 60 && nowM < 16 * 60 + 30) || nowM >= 19 * 60 + 15;
  if (bc.sinceMeal >= HUNGRY_AFTER_MIN || (inMealWindow && bc.sinceMeal >= 180)) {
    const f = nearest(x => x.dining && (x.kind === 'meal' || x.kind === 'table'));
    if (f) list.splice(1, 0, { type: 'meal', f, walk: pos ? walkMin(pos, f) : null,
      why: [pos ? `徒歩${walkMin(pos, f)}分` : null, `前の食事から約${Math.floor(bc.sinceMeal / 60)}時間${bc.mealGuess ? '（朝食を開園1時間前と仮定）' : ''}`,
        inMealWindow ? '混む時間の前後で空きやすい' : null, cold ? '温かい食事で体を温める' : null, f.mobileOrder ? 'モバイルオーダー可' : null].filter(Boolean), minus: [] });
  }
  if (bc.sinceRest >= REST_AFTER_MIN) {
    const f = nearest(x => x.cat === 'toilet') ;
    list.splice(0, 0, { type: 'rest', f, walk: pos && f ? walkMin(pos, f) : null,
      why: [f && pos ? `トイレまで徒歩${walkMin(pos, f)}分` : null, `前の休憩から${Math.floor(bc.sinceRest / 60)}時間${bc.sinceRest % 60}分${bc.restGuess ? '（開園から数えて）' : ''}`, '座って水分補給を'].filter(Boolean), minus: [] });
  }
  st.lastHour = lastHour; st.rainSoon = rainSoon; st.cold = cold; st.pos = !!pos; st.liveFresh = liveFresh;
  return { st, list: list.slice(0, 3) };
}

function nextHTML() {
  const { st, list } = nextMoves();
  const head = `<section class="sec next"><h2>${st.lastHour ? '最後の一手' : '今やること'} <small>${st.pos ? '' : '現在地なし'}</small></h2>`;
  if (st.phase === 'other') return head + `<div class="card small">この日のパークは当日になると、現在地・待ち時間・天気から次に行く所を3件出します。</div></section>`;
  if (st.phase === 'before') return head + `<div class="card small">開園 ${hm(st.openM)} から提案します。開園直後は待ちが短いので、乗りたい人気アトラクションから。</div></section>`;
  if (st.phase === 'after') return head + `<div class="card small">本日は閉園しました（${hm(st.closeM)}）。おつかれさまでした。</div></section>`;
  if (!list.length) return head + `<div class="card small">候補がありません（全て体験済み・休止中、または待ち時間を取得できていません）。</div></section>`;
  const card = (c, n) => {
    const reasons = c.why.join('・') + (c.minus.length ? `<span class="minus">（注意: ${c.minus.join('・')}）</span>` : '');
    if (c.type === 'rest') return `<li class="nm nm-rest"><span class="nn">${n}</span><div><b>休憩・トイレ</b><span class="ja">${esc(c.f ? c.f.name || 'トイレ' : '近くのベンチ')}</span><p>${reasons}</p>
      <div class="nb"><button class="btn" data-body="rest">休憩した</button>${c.f ? `<button class="btn" data-go="${c.f.lat},${c.f.lng}">地図</button>` : ''}</div></div></li>`;
    if (c.type === 'meal') return `<li class="nm nm-meal"><span class="nn">${n}</span><div><b>${esc(c.f.en)}</b><span class="ja">食事 · ${esc(c.f.ja)}</span><p>${reasons}</p>
      <div class="nb"><button class="btn" data-body="meal">食べた</button><button class="btn" data-go="${c.f.lat},${c.f.lng}">地図</button></div></div></li>`;
    return `<li class="nm"><span class="nn">${n}</span><div><button class="nm-t" data-item="${c.i.id}"><b>${esc(c.i.en)}</b><span class="ja">${esc(c.i.ja)}</span></button>
      ${c.wait != null ? `<span class="wait ${waitClass(c.wait)}">${c.wait}<small>分</small></span>` : ''}<p>${reasons}</p>
      <div class="nb">${c.type === 'ride' ? `<button class="btn" data-done="${c.i.id}">体験済み</button>` : ''}<button class="btn" data-skip="${c.i.id}">今日はパス</button></div></div></li>`;
  };
  const notes = [st.rainSoon ? '1時間以内に雨の予報' : '', st.cold ? '体感12°C未満' : '', st.liveFresh ? '' : '待ち時間が20分以上古い'].filter(Boolean);
  const top = card(list[0], 1).replace('<li class="nm', '<div class="nm nm-top').replace(/<\/li>$/, '</div>');
  const rest = list.slice(1);
  return head + top + (rest.length ? `<h3 class="nm-sub">その次の候補</h3><ol class="nexts" start="2">${rest.map((c, k) => card(c, k + 2)).join('')}</ol>` : '')
    + `<div class="src">点数＝待ち時間・徒歩分数（推定）・天気・ショー時刻・必見・休憩/食事の間隔から計算。${notes.length ? notes.join('・') + '。' : ''}「本日の平均」はこの端末が今日見た待ち時間の平均。</div></section>`;
}
document.addEventListener('click', e => {
  const sk = e.target.closest('[data-skip]');
  if (sk) { const s = store.get('skip', {}), d = nowParts().date; (s[d] = s[d] || {})[sk.dataset.skip] = Date.now(); store.set('skip', s); render(true); return; }
  const bd = e.target.closest('[data-body]');
  if (bd) { const b = store.get('body', {}); b[bd.dataset.body] = Date.now(); if (bd.dataset.body === 'meal') b.rest = Date.now(); store.set('body', b); render(true); return; }
  const go = e.target.closest('[data-go]');
  if (go) { const [a, b] = go.dataset.go.split(',').map(Number); location.hash = '#map'; setTimeout(() => MapView.map && MapView.map.setView([a, b], 18), 300); }
});
