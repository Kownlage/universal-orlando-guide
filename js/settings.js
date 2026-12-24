/* 設定: 端末に保存（uog:settings / uog:parkOrder）。提案・計画・表示にすぐ反映 */
'use strict';
const IP_LIST = ['ハリー・ポッター', 'スーパーマリオ', 'ヒックとドラゴン', 'ジュラシック・パーク', 'マーベル', 'ミニオンズ', 'ドクター・スース', 'ユニバーサル・モンスターズ', 'ザ・シンプソンズ', 'トランスフォーマー', 'シュレック', 'ドンキーコング', 'キングコング', 'グリンチ'];
const THRILL_OPT = [[2, 'おだやかまで'], [3, 'ややスリルまで'], [4, 'スリルまで'], [5, '絶叫もOK']];
function settingsHTML() {
  const s = prefs(), order = days().map(d => d.park);
  const parks = App.seed.parks;
  const sel = (i) => `<select data-porder="${i}">${parks.map(p => `<option value="${p.id}"${p.id === order[i] ? ' selected' : ''}>${esc(p.nameEn.replace(/^Universal('s)? /, ''))}</option>`).join('')}</select>`;
  const tg = (k, label, note) => `<label class="set-row"><span><b>${label}</b>${note ? `<small>${note}</small>` : ''}</span><input type="checkbox" class="sw" data-set="${k}"${s[k] ? ' checked' : ''}></label>`;
  return `<section class="sec settings"><h2>設定 <small>この端末に保存</small></h2>
    <div class="card">
      <h3 class="subh">パークの順番 <small>1日1パーク</small></h3>
      ${App.seed.days.map((d, i) => `<div class="set-row"><span><b>${esc(d.date.slice(5).replace('-', '/'))}</b></span>${sel(i)}</div>`).join('')}
      <div class="small muted">入れ替えると、営業時間は実データ（ThemeParks.wiki）で表示し直します。${store.get('parkOrder') ? ' <button class="linkbtn" data-porder-reset>元に戻す</button>' : ''}</div>
    </div>
    <div class="card">
      ${tg('express', 'Universal Express あり', 'Express対象の乗り物の待ちを軽く見ます（実際の待ちは不明）')}
      ${tg('p2p', 'パーク・トゥ・パーク券あり', 'ONでホグワーツ特急（2パーク間の列車）も提案・計画に入れる')}
      ${tg('early', '早期入園（Early Park Admission）あり', '対象ホテル宿泊者のみ。ONで早期入園の時刻から提案・計画')}
    </div>
    <div class="card">
      <h3 class="subh">絶叫の許容度</h3>
      <div class="filters">${THRILL_OPT.map(([v, l]) => `<button class="fchip" data-thrill="${v}" aria-pressed="${s.maxThrill === v}">${l}</button>`).join('')}</div>
      <h3 class="subh">必見のシリーズ <small>提案・計画で優先</small></h3>
      <div class="filters">${IP_LIST.map(ip => `<button class="fchip" data-mustip="${esc(ip)}" aria-pressed="${s.mustIP.includes(ip)}">${esc(ip)}</button>`).join('')}</div>
    </div>
    <div class="card">
      <h3 class="subh">文字サイズ</h3>
      <div class="filters">${[['', '標準'], ['l', '大'], ['xl', '特大']].map(([v, l]) => `<button class="fchip" data-fs="${v}" aria-pressed="${(s.fs || '') === v}">${l}</button>`).join('')}</div>
      ${tg('sun', '日差しモード', '白地・黒文字の高コントラスト。屋外の直射日光で読みやすく')}
    </div>
    <div class="small muted">体験済み・パス・集めた豆知識も端末に保存されます。<button class="linkbtn" data-reset-day>今日の体験済み・パスを消す</button></div>
  </section>`;
}
function saveSettings(patch) {
  const s = Object.assign(store.get('settings', {}), patch); store.set('settings', s);
  document.body.classList.toggle('sun', !!s.sun);
  document.body.classList.remove('fs-l', 'fs-xl'); if (s.fs) document.body.classList.add('fs-' + s.fs);
  const plans = store.get('plans', {}); delete plans[activeDay().date]; store.set('plans', plans); // 計画は新しい設定で作り直す
  render(true);
}
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('[data-set]')) { saveSettings({ [t.dataset.set]: t.checked }); return; }
  if (t.matches('[data-porder]')) {
    const order = days().map(d => d.park), i = +t.dataset.porder, j = order.indexOf(t.value);
    [order[i], order[j]] = [order[j], order[i]]; // 入れ替え（同じパークが2日にならない）
    const same = order.every((p, k) => p === App.seed.days[k].park);
    store.set('parkOrder', same ? null : order); store.set('plans', {}); applyTheme(); render(true); refreshLive();
  }
});
document.addEventListener('click', e => {
  const th = e.target.closest('[data-thrill]'); if (th) { saveSettings({ maxThrill: +th.dataset.thrill }); return; }
  const ip = e.target.closest('[data-mustip]');
  if (ip) { const m = prefs().mustIP.slice(), k = m.indexOf(ip.dataset.mustip); if (k < 0) m.push(ip.dataset.mustip); else m.splice(k, 1); saveSettings({ mustIP: m }); return; }
  const fs = e.target.closest('[data-fs]'); if (fs) { saveSettings({ fs: fs.dataset.fs || null }); return; }
  if (e.target.closest('[data-porder-reset]')) { store.set('parkOrder', null); store.set('plans', {}); applyTheme(); render(true); refreshLive(); return; }
  if (e.target.closest('[data-reset-day]')) {
    if (!confirm('今日の「体験済み」と「パス」を消しますか？')) return;
    const d = activeDay().date, sk = store.get('skip', {}); delete sk[d]; store.set('skip', sk);
    const dn = done(); for (const k in dn) if (nowParts(new Date(dn[k])).date === d) delete dn[k]; store.set('done', dn);
    store.set('plans', {}); render(true);
  }
});
