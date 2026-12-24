/* マップ: Leaflet + OpenStreetMap。ピンは自作SVG/HTML（標準ピンは使わない） */
'use strict';
const MapView = {
  map: null, layers: {}, me: null, meAcc: null, watchId: null, manual: false, parkShown: null,
  CATS: [['ride', 'アトラクション'], ['show', 'ショー'], ['food', '食事'], ['toilet', 'トイレ'], ['rest', '水・休憩'], ['help', '救護・案内']],
  enabled() { return store.get('mapCats', { ride: 1, show: 0, food: 0, toilet: 1, rest: 0, help: 1 }); },
  init() {
    if (this.map) return;
    this.map = L.map('map', { zoomControl: false, attributionControl: true, minZoom: 15, maxZoom: 19, tap: true });
    L.control.zoom({ position: 'topright' }).addTo(this.map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(this.map);
    this.group = L.layerGroup().addTo(this.map);
    this.map.on('click', e => {
      if (!this.manual) return;
      Pos.set({ lat: e.latlng.lat, lng: e.latlng.lng, acc: 10, at: Date.now(), manual: true });
      this.manual = false; $('#btnManual').setAttribute('aria-pressed', 'false'); $('#map').classList.remove('picking');
      this.drawMe(); this.status(); if (typeof onPositionChanged === 'function') onPositionChanged();
    });
    $('#btnLocate').onclick = () => this.locate(true);
    $('#btnManual').onclick = () => {
      this.manual = !this.manual; $('#btnManual').setAttribute('aria-pressed', String(this.manual));
      $('#map').classList.toggle('picking', this.manual); this.status();
    };
    $('#mapChips').addEventListener('click', e => {
      const b = e.target.closest('[data-cat]'); if (!b) return;
      const en = this.enabled(); en[b.dataset.cat] = en[b.dataset.cat] ? 0 : 1; store.set('mapCats', en); this.draw();
    });
  },
  show() {
    $('#mapwrap').hidden = false; $('#mapwrap').style.top = $('.top').getBoundingClientRect().bottom + 'px'; this.init();
    setTimeout(() => this.map.invalidateSize(), 50);
    this.draw(); this.drawMe(); this.status();
    if (!Pos.fresh() || !Pos.cur.manual) this.startWatch();
  },
  hide() { $('#mapwrap').hidden = true; this.stopWatch(); },
  startWatch() {
    if (!navigator.geolocation || this.watchId != null) return;
    this.watchId = navigator.geolocation.watchPosition(p => {
      if (Pos.cur && Pos.cur.manual && Date.now() - Pos.cur.at < 30 * 60000) return; // 手動指定を30分は優先
      Pos.set({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now(), manual: false });
      this.drawMe(); this.status(); if (typeof onPositionChanged === 'function') onPositionChanged();
    }, () => this.status('位置情報が使えません。「地図タップで現在地」で場所を指定できます。'), { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
  },
  stopWatch() { if (this.watchId != null) { navigator.geolocation.clearWatch(this.watchId); this.watchId = null; } },
  locate(pan) {
    const p = Pos.fresh();
    if (p) { this.map.setView([p.lat, p.lng], Math.max(this.map.getZoom(), 17)); return; }
    Pos.once().then(q => { if (q) { this.drawMe(); this.map.setView([q.lat, q.lng], 17); this.status(); } else this.status('現在地を取得できませんでした。「地図タップで現在地」を使ってください。'); });
  },
  status(msg) {
    const p = Pos.fresh();
    $('#mapStatus').textContent = msg || (this.manual ? '地図をタップして現在地を置いてください' : p ? (p.manual ? '現在地: 手動で指定（GPSなし）' : `現在地: GPS 誤差 約${Math.round(p.acc)}m`) : '現在地: 未取得');
  },
  icon(html, cls, size = [36, 36]) { return L.divIcon({ html, className: 'pin ' + cls, iconSize: size, iconAnchor: [size[0] / 2, size[1] / 2] }); },
  draw() {
    const park = activeDay().park, en = this.enabled(), map = liveById(park);
    $('#mapChips').innerHTML = this.CATS.map(([k, l]) => `<button class="mchip mc-${k}" data-cat="${k}" aria-pressed="${!!en[k]}">${l}</button>`).join('');
    this.group.clearLayers();
    const pts = [];
    for (const i of App.attr || []) {
      if (i.park !== park || !i.lat || i.p2p) continue;
      const isRide = i.kind === 'ride' || i.kind === 'play';
      if (isRide ? !en.ride : !en.show) continue;
      if (!isRide && i.kind === 'meet' && !en.show) continue;
      let html, cls;
      if (isRide) {
        const lv = liveFor(i, map), w = lv && lv.status === 'OPERATING' ? waitOf(lv) : null;
        cls = 'pin-ride ' + (w != null ? waitClass(w) : lv && lv.status === 'OPERATING' ? 'w-open' : 'w-none') + (done()[i.id] ? ' is-done' : '');
        html = `<span>${w != null ? w : lv && lv.status === 'OPERATING' ? '◯' : '—'}</span>`;
      } else { cls = 'pin-show' + (i.holiday ? ' xm' : ''); html = '<i></i>'; }
      const m = L.marker([i.lat, i.lng], { icon: this.icon(html, cls, isRide ? [38, 38] : [26, 26]), title: i.en, keyboard: true })
        .on('click', () => openSheet(itemSheetHTML(i.id) + walkLine(i)));
      if (isRide) m.bindTooltip(i.en, { direction: 'top', offset: [0, -18], className: 'ptip' });
      this.group.addLayer(m); pts.push([i.lat, i.lng]);
    }
    const facCat = { toilet: 'toilet', water: 'rest', rest: 'rest', firstaid: 'help', info: 'help', locker: 'help', atm: 'help', food: 'food' };
    for (const f of allPlaces()) {
      if (f.park !== park || !f.lat) continue;
      const c = f.dining ? (f.cat === 'food' ? 'food' : null) : facCat[f.cat];
      if (!c || !en[c]) continue;
      const glyph = { toilet: 'WC', water: '水', rest: '休', firstaid: '+', info: 'i', locker: '鍵', atm: '$' }[f.cat] || '';
      const html = f.dining ? '<svg viewBox="0 0 24 24"><path d="M7 2v8a2 2 0 002 2v10h2V12a2 2 0 002-2V2h-1.5v6h-1V2h-1.5v6h-1V2zM17 2c-1.7 0-3 2-3 5v6h2v9h2V2z" fill="currentColor"/></svg>' : `<b>${glyph}</b>`;
      const m = L.marker([f.lat, f.lng], { icon: this.icon(html, 'pin-fac pf-' + (f.dining ? 'food' : f.cat), [26, 26]), title: f.name || '' })
        .on('click', () => openSheet(placeSheetHTML(f)));
      this.group.addLayer(m); pts.push([f.lat, f.lng]);
    }
    if (this.parkShown !== park && pts.length) { this.map.fitBounds(pts, { padding: [30, 30] }); this.parkShown = park; }
  },
  drawMe() {
    const p = Pos.fresh(); if (!this.map) return;
    if (!p) { if (this.me) { this.me.remove(); this.meAcc.remove(); this.me = this.meAcc = null; } return; }
    const ll = [p.lat, p.lng];
    if (!this.me) {
      this.meAcc = L.circle(ll, { radius: p.acc || 10, color: '#3b8cff', weight: 1, fillColor: '#3b8cff', fillOpacity: .12, interactive: false }).addTo(this.map);
      this.me = L.marker(ll, { icon: this.icon('<i></i>', 'pin-me' + (p.manual ? ' manual' : ''), [22, 22]), interactive: false, zIndexOffset: 1000 }).addTo(this.map);
    } else { this.me.setLatLng(ll); this.meAcc.setLatLng(ll).setRadius(p.acc || 10); this.me.setIcon(this.icon('<i></i>', 'pin-me' + (p.manual ? ' manual' : ''), [22, 22])); }
  }
};
function walkLine(i) {
  const p = Pos.fresh(); if (!p || !i.lat) return '';
  return `<div class="walk">現在地から徒歩 約<b>${walkMin(p, i)}</b>分（${Math.round(distM(p, i))}m・推定）</div>`;
}
function placeSheetHTML(f) {
  const label = (FAC_CAT.find(c => c[0] === f.cat) || [, ''])[1];
  return `<div class="eyebrow">${esc(label)}</div><h2 class="sheet-title">${esc(f.name || label)}</h2>
    ${f.dining ? `<div class="ja">${esc(f.ja)} ・ ${esc(DIN_KIND[f.kind] || '')}${f.mobileOrder ? ' ・ モバイルオーダー可' : ''}</div>` : ''}
    ${walkLine(f)}${f.note ? `<p>${esc(f.note)}</p>` : ''}
    <div class="src">${f.dining ? '出典: ThemeParks.wiki' : '出典: <a href="' + esc(f.src) + '" target="_blank" rel="noopener">OpenStreetMap</a>（© OpenStreetMap contributors）'}</div>`;
}
