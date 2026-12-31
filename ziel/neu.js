// Neues Design der Ziel-App (YILDIZ und Zielradar): 3D-Nachtfahrt zum Ziel (stadt.js). Wird vor app.js geladen; app.js ruft ZielNeu.main() und ZielNeu.render() auf.
// Anmeldung, Abfragen, Ton und Bildschirm-an bleiben unverändert in app.js. Ohne diese Datei zeigt die App das alte Design.
{
const T = { // [Deutsch, Türkisch, Englisch]
  morning: ['Guten Morgen', 'Günaydın', 'Good morning'], day: ['Guten Tag', 'İyi günler', 'Good afternoon'], eve: ['Guten Abend', 'İyi akşamlar', 'Good evening'], night: ['Gute Nachtschicht', 'İyi nöbetler', 'Good night shift'],
  req: ['Neue Anfrage', 'Yeni istek', 'New request'], topick: ['Fahrt zur Abholung', 'Müşteriye gidiliyor', 'Driving to pickup'], atpick: ['Beim Kunden', 'Müşteride', 'At pickup'], ride: ['Fahrt läuft', 'Yolculuk sürüyor', 'Trip in progress'], end: ['Am Ziel', 'Varışta', 'Arrived'], job: ['Auftrag', 'İş', 'Job'],
  online: ['Online, wartet', 'Çevrimiçi, bekliyor', 'Online, waiting'], pause: ['Pause', 'Mola', 'Break'], wait: ['Wartet (Uber & Bolt)', 'Bekliyor (Uber ve Bolt)', 'Waiting (Uber & Bolt)'], boltoff: ['Bei Bolt offline', 'Bolt çevrimdışı', 'Offline on Bolt'], nolink: ['Bolt-Konto ist noch nicht verknüpft', 'Bolt hesabı henüz bağlı değil', 'Bolt account not linked yet'], nosetup: ['Zugang ist noch nicht eingerichtet', 'Erişim henüz kurulmadı', 'Access is not set up yet'],
  paused: ['Zugang pausiert', 'Erişim durduruldu', 'Access paused'], load: ['Verbinde…', 'Bağlanıyor…', 'Connecting…'],
  ready: ['Bereit für den nächsten Auftrag', 'Sıradaki işe hazır', 'Ready for the next ride'], none: ['Kein aktiver Auftrag', 'Aktif iş yok', 'No active ride'], soon: ['Das Ziel erscheint hier sofort', 'Varış adresi hemen burada çıkar', 'The destination appears here right away'], boss: ['Bitte dem Chef Bescheid geben', 'Lütfen patrona haber ver', 'Please tell your boss'],
  nodest: ['Kunde hat kein Ziel angegeben', 'Müşteri varış adresi girmedi', 'No destination given'], noaddr: ['Adresse unbekannt', 'Adres bilinmiyor', 'Address unknown'],
  price: ['Preis', 'Ücret', 'Fare'], dist: ['Strecke', 'Mesafe', 'Distance'], air: ['Luftlinie', 'Kuş uçuşu', 'Straight line'], pick: ['Abholung', 'Alış', 'Pickup'], via: ['Zwischenstopp', 'Ara durak', 'Stop'], cat: ['Kategorie', 'Kategori', 'Category'], apple: ['Apple Karten', 'Apple Harita', 'Apple Maps'],
  week: ['Diese Woche', 'Bu hafta', 'This week'], from: ['Woche ab', 'Hafta başı', 'Week of'], net: ['netto', 'net', 'net'], last: ['Letzte Wochen', 'Son haftalar', 'Recent weeks'], cash: ['Netto-Umsatz inklusive Bargeld', 'Nakit dahil net ciro', 'Net revenue including cash'], newer: ['wird gerade aktualisiert', 'güncelleniyor', 'updating'], nomon: ['Noch kein Umsatz gefunden. Stimmt das nicht, gib bitte dem Chef Bescheid.', 'Henüz ciro bulunamadı. Yanlışsa lütfen patrona haber ver.', 'No revenue found yet. If that is wrong, please tell your boss.'],
  cancel: ['Letzter Bolt-Auftrag wurde storniert oder nicht angenommen.', 'Son Bolt işi iptal edildi veya kabul edilmedi.', 'The last Bolt job was cancelled or not accepted.'],
  uauth: ['Uber-Verbindung abgelaufen, Uber-Ziele fehlen. Bitte dem Chef Bescheid geben.', 'Uber bağlantısı sona erdi, Uber adresleri görünmüyor. Lütfen patrona haber ver.', 'Uber connection expired. Please tell your boss.'], udown: ['Uber antwortet gerade nicht, Uber-Ziele kommen gleich wieder.', 'Uber şu an cevap vermiyor, birazdan döner.', 'Uber is not responding right now.'],
  sound: ['Tippe einmal auf den Bildschirm, damit der Ton funktioniert', 'Sesin çalışması için ekrana bir kez dokun', 'Tap the screen once to enable sound'], out: ['Abmelden', 'Çıkış', 'Log out'], stand: ['Stand', 'Güncel', 'Updated'], awake: ['Bildschirm bleibt an, solange die App offen ist', 'Uygulama açıkken ekran açık kalır', 'Screen stays on while the app is open']
};
let L = 0, plate = '', plateAt = 0, plateTok = null, shownKey = '', reqOn = false;
try { L = Math.min(2, Math.max(0, +localStorage.getItem('ziel_lang') || 0)); } catch {}
const t = k => T[k][L];

// ---------- Szene ----------
let city = null, goal = 0, speed = 3, lit = false, sized = null, plateTx = '';
const measure = () => { if ($('#txt')) city?.set({ goal, speed, free: lit, plate: plateTx, horizon: $('#txt').offsetHeight + 50 }); };

// ---------- Daten aufbereiten ----------
const BOLT = { driver_booking: ['req', .1, 3], waiting_driver_confirmation: ['req', .1, 3], driver_accepted: ['topick', .3, 9], driver_arrived_to_client: ['atpick', .35, .4], driving_with_client: ['ride', .72, 12], arrived_to_destination: ['end', 1, 0], v1_has_order: ['job', .3, 9], v1_busy: ['ride', .72, 12] };
const UBER = { SUPPLY_ACTIVITY_STATE_EN_ROUTE_TO_PICKUP: ['topick', .3, 9], SUPPLY_ACTIVITY_STATE_AT_PICKUP: ['atpick', .35, .4], SUPPLY_ACTIVITY_STATE_EN_ROUTE_TO_DROPOFF: ['ride', .72, 12], SUPPLY_ACTIVITY_STATE_AT_DROPOFF: ['end', 1, 0] };
const DONE = ['finished', 'client_cancelled', 'driver_rejected', 'driver_did_not_respond', 'client_did_not_show', 'no_taxi_provided', 'payment_booking_failed'];
// "Straße, 12, 1020 Wien" -> ["Straße 12", "1020 Wien"]
function addr(a) {
  const p = fixCity(a).split(',').map(s => s.trim()).filter(Boolean);
  if (!p.length) return ['', ''];
  let main = p.shift();
  if (/^\d{1,3}[a-z]?([\/-]\S*)?$/i.test(p[0] || '')) main += ' ' + p.shift();
  if (!p.length) { const m = main.match(/^(.+?)\s+(\d{4}\s+\D+)$/); if (m) return [m[1], m[2]]; }
  return [main, p.find(x => /^\d{4}\b/.test(x)) || p.filter(x => !/^(Austria|Österreich|Avusturya)$/i.test(x)).join(', ')];
}
const kmTxt = n => (n < 10 ? Number(n).toFixed(1).replace('.', ',') : Math.round(n)) + ' km';
function trips(d, u) {
  const list = [];
  if (u) {
    const s = UBER[u.status] || ['job', .4, 9], n = [];
    if (u.dropoff?.distanceKm != null) n.push([t('dist'), kmTxt(u.dropoff.distanceKm)]);
    list.push({ src: 'uber', s, drop: u.dropoff, pick: u.pickup, ways: [], nums: n });
  }
  const o = d.order;
  if (o && !DONE.includes(o.state)) {
    const st = o.stops || [], pick = st.find(x => x.type === 'pickup'), drop = st.filter(x => x.type === 'dropoff').pop(), ways = st.filter(x => x.type === 'waypoint'), n = [];
    const road = pick?.lat != null && drop?.lat != null ? routeKm(o, [pick, ...ways, drop].filter(x => x.lat != null)) : null, dist = road ?? km(pick, drop);
    if (money(o.price)) n.push([t('price'), money(o.price)]);
    if (dist != null) n.push([t(road != null ? 'dist' : 'air'), kmTxt(dist)]);
    if (o.category) n.push([t('cat'), o.category]);
    list.push({ src: 'bolt', s: BOLT[o.state] || ['job', .3, 9], drop, pick, ways, nums: n });
  }
  return list;
}
const NAMES = { uber: 'Uber', bolt: 'Bolt' };
const destOf = x => { if (!x.drop) return [t('nodest'), '']; const [a, b] = addr(x.drop.address); return [a || t('noaddr'), b]; };
const deck = x => `<div class="nums">${x.nums.map(([a, b]) => `<span>${esc(a)}<b>${esc(b)}</b></span>`).join('')}</div>
  ${x.ways.map(w => `<div class="way">${t('via')}: <b>${esc(fixCity(w.address) || t('noaddr'))}</b></div>`).join('')}
  ${x.pick ? `<div class="way">${t('pick')}: <b>${esc(fixCity(x.pick.address) || t('noaddr'))}</b></div>` : ''}
  ${x.drop && x.s[0] !== 'req' ? `<div class="go"><a href="${esc(mapUrl(x.drop))}">${t('apple')}</a><a href="${esc(gmapUrl(x.drop))}">Google Maps</a></div>` : ''}`;

// ---------- Kennzeichen ----------
// Reihenfolge: Auto der laufenden Uber-Fahrt, Bolt/Zuteilung (ziel_auto), sonst das letzte Uber-Auto dieser Schicht (12 Stunden)
const uKey = () => CFG.prefix + '_uberauto';
function uberPlate(p) { try { if (p) localStorage.setItem(uKey(), JSON.stringify([TOKEN, p, Date.now()])); else { const [a, b, c] = JSON.parse(localStorage.getItem(uKey()) || '[]'); return a === TOKEN && Date.now() - c < 432e5 ? b : ''; } } catch {} return ''; }
let live = '';
function paintPlate() {
  const plate0 = live || plate || uberPlate();
  const m = String(plate0).toUpperCase().replace(/[\s-]+/g, '').match(/^([A-ZÄÖÜ]{1,2})(\d.*?)(TX)?$/), p = m ? [m[1], m[2], m[3]].filter(Boolean).join(' ') : plate0;
  const e = $('#kz'); if (!e) return;
  e.hidden = !p; e.lastElementChild.textContent = p; plateTx = p; measure();
}
async function loadPlate() {
  if (plateTok !== TOKEN) { plate = ''; plateTok = TOKEN; plateAt = 0; paintPlate(); }
  if (Date.now() - plateAt < 120000) return;
  plateAt = Date.now(); const tok = TOKEN;
  try {
    const r = await fetch(RPC.replace(/ziel_poll$/, 'ziel_auto'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify({ p_token: tok }) });
    const j = r.ok ? await r.json() : null;
    if (j && !j.error && tok === TOKEN) { plate = j.kennzeichen || ''; paintPlate(); }
  } catch {}
}

// ---------- Wochenumsatz (nur YILDIZ) ----------
const N = 56, eur = (c, d = 2) => new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d }).format(c / 100);
const dm = w => w.slice(8, 10) + '.' + w.slice(5, 7) + '.', uhr = x => new Date(x).toLocaleString('de-AT', { ...(Date.now() - new Date(x) > 72e6 ? { day: '2-digit', month: '2-digit' } : {}), hour: '2-digit', minute: '2-digit' });
let U = null, uAt = 0, uTok = null, uSel = '', uShown = 0, uRaf = 0, uBusy = false;
const pt = (i, r) => { const a = (-210 + 240 * i / N) * Math.PI / 180; return [186 + r * Math.cos(a), 182 + r * Math.sin(a)]; };
async function loadUmsatz(force) {
  if (CFG.firm || !TOKEN) return;
  if (uTok !== TOKEN) { U = null; uTok = TOKEN; uAt = 0; uSel = ''; uShown = 0; }
  if (uBusy || (!force && Date.now() - uAt < 300000)) return;
  uAt = Date.now(); uBusy = true; const tok = TOKEN;
  try {
    const r = await fetch(RPC.replace(/ziel_poll$/, 'ziel_umsatz'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify({ p_token: tok }) });
    const j = r.ok ? await r.json() : null;
    if (j?.wochen?.length && tok === TOKEN) { U = j; paintUmsatz(); if (j.laedt) setTimeout(() => { if (tok === TOKEN && !document.hidden) loadUmsatz(true); }, 20000); }
  } catch {} finally { uBusy = false; }
}
function paintUmsatz() {
  const box = $('#umsatz'); if (!box || !U) return;
  const W = U.wochen, sum = w => w.uber + w.bolt, now = W[W.length - 1], w = W.find(x => x.week === uSel) || now, top = Math.max(...W.map(sum), 1), max = Math.max(1, Math.ceil(top / 150000)) * 150000;
  $('#hero').classList.add('mitumsatz'); box.hidden = false;
  if (!W.some(sum)) { box.innerHTML = `<div class="note glass">${t('nomon')}</div>`; return; }
  const st = [['Uber', U.uber_stand], ['Bolt', U.bolt_stand]].filter(x => x[1]).map(([a, b]) => `${a} ${uhr(b)}`).join(', ');
  box.innerHTML = `<div class="tacho"><svg viewBox="0 0 372 330" aria-hidden="true">${Array.from({ length: N + 1 }, (_, i) => { const [a, b] = pt(i, 148), [c, d] = pt(i, 172); return `<line x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}"/>`; }).join('')}${[0, 1, 2, 3].map(k => { const e = k % 3 === 0, [x, y] = pt(k / 3 * N, e ? 150 : 122); return `<text x="${(e ? x + (k ? -14 : 14) : x).toFixed(1)}" y="${(y + (e ? 26 : 4)).toFixed(1)}">${max / 300 * k}</text>`; }).join('')}</svg>
      <div class="tmid"><h2>${w === now ? t('week') : t('from') + ' ' + dm(w.week)}</h2><div class="tsum" id="usum"></div></div>
      <div class="chips"><span class="glass"><i></i>Uber ${eur(w.uber, 0)}</span><span class="glass b"><i></i>Bolt ${eur(w.bolt, 0)}</span></div>
      <p class="tnote">${t('cash')}${w === now && st ? `<br>${t('stand')}: ${st}${U.laedt ? ', ' + t('newer') : ''}` : ''}</p></div>
    ${W.length > 1 ? `<div class="deck glass"><h2>${t('last')}</h2><div class="wk">${W.map(x => `<button data-w="${x.week}" aria-pressed="${x === w}" aria-label="${t('from')} ${dm(x.week)}: ${eur(sum(x))}"><i style="height:${Math.max(3, sum(x) / top * 88).toFixed(0)}px"></i>${dm(x.week)}</button>`).join('')}</div></div>` : ''}`;
  box.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { uSel = b.dataset.w; paintUmsatz(); });
  const L = box.querySelectorAll('.tacho line'), el = $('#usum'), ziel = sum(w);
  const set = v => { el.textContent = eur(v); const an = Math.round(Math.max(0, v) / max * (N + 1)), ub = Math.round(Math.max(0, Math.min(v, w.uber)) / max * (N + 1)); L.forEach((l, i) => l.setAttribute('class', i >= an ? '' : i < ub ? 'u' : 'b')); };
  cancelAnimationFrame(uRaf);
  if (uShown === ziel || matchMedia('(prefers-reduced-motion:reduce)').matches) { uShown = ziel; return set(ziel); }
  const a = uShown, t0 = performance.now(); set(a);
  const f = n => { if (!el.isConnected) return; const x = Math.max(0, Math.min(1, (n - t0) / 1000)), e = 1 - (1 - x) ** 3; uShown = x < 1 ? Math.round(a + (ziel - a) * e) : ziel; set(uShown); if (x < 1) uRaf = requestAnimationFrame(f); };
  uRaf = requestAnimationFrame(f);
}

// ---------- Ansicht ----------
function main() {
  shownKey = '';
  const h = new Date().getHours(), hi = t(h < 5 || h >= 22 ? 'night' : h < 11 ? 'morning' : h < 17 ? 'day' : 'eve');
  $('#app').innerHTML = `<header class="nhead"><div class="nme"><span>${hi}</span><b>${esc(NAME)}</b><div class="kz" id="kz" hidden><i>A</i><span></span></div></div>
      <select id="lang" class="glass" aria-label="Sprache">${['DE', 'TR', 'EN'].map((x, i) => `<option ${i === L ? 'selected' : ''}>${x}</option>`).join('')}</select><button id="lo" class="glass">${t('out')}</button></header>
    <div class="hero" id="hero"><canvas id="cv" aria-hidden="true"></canvas>
      <div class="txt" id="txt"><div id="sound">${t('sound')}</div><div class="npill glass" id="pill"><span class="src" id="src" hidden></span><span id="ptx" aria-live="polite">${t('load')}</span></div><h1 id="dest"></h1><div class="town" id="town"></div></div></div>
    <div id="body"></div><section id="umsatz" hidden></section><div class="nfoot"><span id="upd"></span><span>${t('awake')}</span></div>`;
  $('#lang').onchange = e => { L = e.target.selectedIndex; try { localStorage.setItem('ziel_lang', L); } catch {} main(); renderAll(); };
  $('#lo').onclick = async () => { if (!confirm(t('out') + '?')) return; try { await call('logout', { token: TOKEN }); } catch {} TOKEN = null; store.set(CFG.prefix + '_token', null); viewPin(); };
  city = window.Stadt?.($('#cv')) || null; if (!city) $('#cv').hidden = true; // ohne 3D bleibt der ruhige Farbverlauf
  if (plateTok === TOKEN) paintPlate();
  if (uTok === TOKEN) paintUmsatz();
  sized?.disconnect(); sized = new ResizeObserver(measure); sized.observe($('#txt'));
}
function render() {
  if (!$('#hero')) return;
  loadPlate(); loadUmsatz();
  const up = String(lastUber?.plate || '').trim();
  if (up !== live) { live = up; if (up) uberPlate(up); paintPlate(); }
  $('#upd').textContent = t('stand') + ' ' + new Date().toLocaleTimeString('de-AT');
  const d = lastData || {}, list = trips(d, lastUber), x = list[0], o = d.order;
  let pill, dest, town, lamp = false;
  if (x) { pill = t(x.s[0]); [dest, town] = destOf(x); goal = x.s[1]; speed = x.s[2]; }
  else {
    goal = 0; speed = 3; town = t('soon');
    if (d.error === 'inactive') { pill = t('paused'); dest = t('paused'); town = t('boss'); speed = 0; }
    else if (!CFG.uber && (d.error === 'not_linked' || d.error === 'not_configured')) { pill = t('boltoff'); dest = t(d.error === 'not_linked' ? 'nolink' : 'nosetup'); town = t('boss'); speed = 0; }
    else if (d.online && d.state === 'on_break') { pill = t('pause'); dest = t('pause'); speed = .3; }
    else if (d.online) { pill = t('online'); dest = t('ready'); lamp = true; }
    else { pill = t(!lastData ? 'load' : CFG.uber ? 'wait' : 'boltoff'); dest = t('none'); }
  }
  const more = list.slice(1).map(m => { const [a, b] = destOf(m); return `<div class="deck glass more ${m.s[0] === 'req' ? 'alarm' : ''}"><div class="npill"><span class="src ${m.src}">${NAMES[m.src]}</span><span>${t(m.s[0])}</span></div><h2>${esc(a)}</h2><div class="town">${esc(b)}</div>${deck(m)}</div>`; }).join('');
  const note = (!x && o && o.state !== 'finished' ? `<div class="note glass">${t('cancel')}</div>` : '') + (uberErr ? `<div class="note glass">${t(uberErr === 'auth' ? 'uauth' : 'udown')}</div>` : '');
  const key = JSON.stringify([L, pill, dest, town, x?.src, x && deck(x), more, note, lamp]);
  if (key === shownKey && $('#ptx').textContent === pill) return;
  shownKey = key;
  const fresh = $('#dest').textContent !== dest;
  $('#ptx').textContent = pill; $('#dest').textContent = dest; $('#town').textContent = town;
  $('#src').hidden = !x; if (x) { $('#src').className = 'src ' + x.src; $('#src').textContent = NAMES[x.src]; }
  $('#hero').classList.toggle('wartet', !x);
  $('#hero').classList.toggle('new', !!x && x.s[0] === 'req');
  lit = lamp;
  $('#body').innerHTML = (x ? `<div class="deck glass">${deck(x)}</div>` : '') + more + note;
  if (fresh) for (const id of ['#dest', '#town']) { const e = $(id); e.classList.remove('in'); void e.offsetWidth; e.classList.add('in'); }
  measure();
}
window.ZielNeu = { main, render };
}
