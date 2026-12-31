// Ziel-App für Fahrer – gemeinsam für YILDIZ (ziel/) und Kundenfirmen (pro/fahrer/)
// Die Seite setzt vorher window.ZIEL = { brand, uber, base, prefix, firm }
//   firm: true -> Kundenfirma, Anmeldung mit Firmencode (?f=CODE) + PIN; ob Uber dabei ist, sagt der Server (ziel_poll.uber)
const CFG = { brand: 'YILDIZ <span>ZIEL</span>', uber: true, base: '', prefix: 'ziel', firm: false, ...(window.ZIEL || {}) };
const FN = 'https://kckxddllyfuhzchdqxyx.supabase.co/functions/v1/bolt-ziel';
const UBER_FN = 'https://kckxddllyfuhzchdqxyx.supabase.co/functions/v1/Uber-Ziel';
const RPC = 'https://kckxddllyfuhzchdqxyx.supabase.co/rest/v1/rpc/ziel_poll';
const KEY = 'sb_publishable_BQMlmkgUgvmkP1gQcDaoEQ_6C-dEgP7';
const POLL_MS = 3000;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normName = s => String(s || '')
  .replace(/ı/g, 'i').replace(/İ/g, 'I')
  .replace(/ş/g, 's').replace(/Ş/g, 'S')
  .replace(/ğ/g, 'g').replace(/Ğ/g, 'G')
  .replace(/ü/g, 'u').replace(/Ü/g, 'U')
  .replace(/ö/g, 'o').replace(/Ö/g, 'O')
  .replace(/ç/g, 'c').replace(/Ç/g, 'C')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
};
let TOKEN = store.get(CFG.prefix + '_token'), NAME = store.get(CFG.prefix + '_name') || '';
let timer = null, lastRef = null, lastUberRef = null, lastData = null, lastUber = null, failCount = 0, wake = null, actx = null;
let uberAt = 0, uberBusy = false, uberFails = 0, uberErr = null;
const UBER_TIMEOUT_MS = 5000;

async function call(action, body = {}) {
  const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + KEY }, body: JSON.stringify({ action, ...body }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function pollRpc() {
  const r = await fetch(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify({ p_token: TOKEN }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// Uber: höchstens 5 s warten; Fehler kommen als { status: 'error', error } zurück
async function pollUber() {
  if (!TOKEN) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), UBER_TIMEOUT_MS);
  try {
    const r = await fetch(UBER_FN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + KEY },
      body: JSON.stringify({ token: TOKEN }),
      signal: ctl.signal
    });
    const j = await r.json().catch(() => null);
    if (!j) throw new Error('HTTP ' + r.status);
    return j;
  } finally { clearTimeout(t); }
}

// Läuft unabhängig von Bolt: Bolt wartet nie auf Uber
function uberTick() {
  if (!CFG.uber || uberBusy || !TOKEN || document.visibilityState !== 'visible') return;
  // Kundenfirmen: Uber höchstens alle 6 Sekunden abfragen
  if (CFG.firm && Date.now() - uberAt < 5500) return;
  uberAt = Date.now(); uberBusy = true;
  pollUber().then(res => {
    if (!res) return;
    if (res.status === 'success') {
      uberFails = 0; uberErr = null;
      const trip = res.trips?.[0] || null;
      const uRef = trip ? `${trip.dropoff?.lat},${trip.dropoff?.lon}` : null;
      if (uRef && uRef !== lastUberRef) beep();
      lastUberRef = uRef; lastUber = trip;
    } else {
      uberFails = 0; uberErr = res.error === 'not_configured' ? null : res.error === 'uber_auth' ? 'auth' : 'down';
      lastUber = null; lastUberRef = null;
    }
  }).catch(() => {
    // Zeitüberschreitung / keine Verbindung: letzten Uber-Stand kurz behalten
    if (++uberFails >= 3) { uberErr = 'down'; lastUber = null; lastUberRef = null; }
  }).finally(() => { uberBusy = false; renderAll(); });
}

// ---------- Ton & Bildschirm ----------
function unlockAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const o = actx.createOscillator(), g = actx.createGain(); g.gain.value = 0.0001; o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.02);
  } catch {}
  const s = $('#sound'); if (s) s.style.display = 'none';
}
function beep() {
  try {
    if (!actx) return;
    if (actx.state === 'suspended') { actx.resume(); const s = $('#sound'); if (s) s.style.display = 'block'; }
    [0, 0.22, 0.44].forEach(t => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = 1046; g.gain.setValueAtTime(0.0001, actx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.5, actx.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.18);
      o.connect(g).connect(actx.destination); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.2);
    });
  } catch {}
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
}
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => wake = null); } } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && TOKEN) { keepAwake(); poll(); } else stop();
});
document.addEventListener('touchend', unlockAudio, { passive: true });
document.addEventListener('click', unlockAudio);

// ---------- Firmencode (nur Kundenfirmen) ----------
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
let CODE = CFG.firm ? cleanCode(new URLSearchParams(location.search).get('f') || store.get(CFG.prefix + '_code')) : '';
function setCode(c) {
  CODE = c; store.set(CFG.prefix + '_code', c || null);
  // Code im Link lassen: am iPhone übernimmt das Home-Bildschirm-Symbol genau diese Adresse
  try { history.replaceState(null, '', c ? '?f=' + c : location.pathname); } catch {}
}
function viewCode(msg) {
  stop();
  $('#app').innerHTML = `<div class="top"><div class="brand">${CFG.brand}</div></div>
    <form class="pin" id="cf"><h1>Firmencode eingeben</h1><p>${esc(msg || 'Den Code bekommst du von deinem Chef')}</p>
      <input class="code" id="ci" maxlength="6" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Firmencode">
      <button class="btn pri" style="flex:none;width:260px">Weiter</button></form>`;
  $('#cf').onsubmit = e => { e.preventDefault(); const c = cleanCode($('#ci').value); if (c.length !== 6) return viewCode('Der Code hat 6 Zeichen'); setCode(c); viewPin(); };
}

// ---------- PIN ----------
function viewPin(msg) {
  stop();
  if (CFG.firm && CODE.length !== 6) return viewCode();
  let pin = '';
  $('#app').innerHTML = `<div class="top"><div class="brand">${CFG.brand}</div></div>
    <div class="pin"><h1>PIN eingeben</h1><p>${esc(msg || 'Deine Fahrer-PIN')}</p>
      <div class="dots" id="dots"></div>
      <div class="keys" id="keys">${[1,2,3,4,5,6,7,8,9].map(n => `<button data-k="${n}">${n}</button>`).join('')}
        <button class="ghost" data-k="c">Löschen</button><button data-k="0">0</button><button class="ghost" data-k="ok">OK</button></div>${CFG.firm ? '<button class="link" id="chg">Andere Firma</button>' : ''}</div>`;
  if (CFG.firm) $('#chg').onclick = () => { setCode(''); viewCode(); };
  const draw = () => $('#dots').innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('');
  draw();
  const submit = async () => {
    if (pin.length < 4) return;
    const p = pin; pin = ''; draw();
    try {
      const r = await call('login', { pin: p, ...(CFG.firm ? { code: CODE } : {}) });
      if (r.error === 'firm') { setCode(''); return viewCode('Diesen Firmencode gibt es nicht'); }
      if (r.error) {
        $('#dots').classList.remove('shake'); void $('#dots').offsetWidth; $('#dots').classList.add('shake');
        $('.pin p').textContent = r.error === 'locked' ? 'Zu viele Versuche, bitte 1 Stunde warten' : r.error === 'inactive' ? 'Der Zugang deiner Firma ist pausiert' : 'PIN falsch';
        return;
      }
      TOKEN = r.token; NAME = r.name; store.set(CFG.prefix + '_token', TOKEN); store.set(CFG.prefix + '_name', NAME);
      unlockAudio(); keepAwake(); viewMain(); poll();
    } catch { $('.pin p').textContent = 'Keine Verbindung, nochmal versuchen'; }
  };
  $('#keys').onclick = e => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'c') pin = pin.slice(0, -1);
    else if (k === 'ok') return submit();
    else if (pin.length < 6) pin += k;
    draw();
    if (pin.length === 6) submit();
  };
}

// ---------- Hauptansicht ----------
function viewMain() {
  if (window.ZielNeu) return ZielNeu.main();
  $('#app').innerHTML = `<div class="top"><div class="brand">${CFG.brand}</div><div class="who">${esc(NAME)}</div></div>
    <div id="sound">🔈 Tippe einmal auf den Bildschirm, damit der Ton funktioniert</div>
    <div class="state"><span class="pill" id="pill"><span class="dot"></span><img id="plogo" class="logo xs" alt="" hidden><span id="ptx">Verbinde…</span></span><span class="who" id="upd"></span></div>
    <div id="body"><div class="idle"><div class="big">⏳</div>Lade…</div></div>
    <div class="foot"><span>Bildschirm bleibt an, solange die App offen ist</span><button id="lo">Abmelden</button></div>`;
  $('#lo').onclick = async () => { if (!confirm('Abmelden?')) return; try { await call('logout', { token: TOKEN }); } catch {} TOKEN = null; store.set(CFG.prefix + '_token', null); viewPin(); };
}

const STATE = {
  driver_booking: ['Neue Anfrage', 'req'], waiting_driver_confirmation: ['Neue Anfrage', 'req'],
  driver_accepted: ['Fahrt zur Abholung', 'go'], driver_arrived_to_client: ['Beim Kunden', 'go'],
  driving_with_client: ['Fahrt läuft', 'ride'], arrived_to_destination: ['Am Ziel', 'ride'], finished: ['Fahrt beendet', 'end'],
  v1_has_order: ['Auftrag', 'go'], v1_busy: ['Im Auftrag', 'ride']
};
const UBER_STATE = {
  SUPPLY_ACTIVITY_STATE_EN_ROUTE_TO_PICKUP: 'Fahrt zur Abholung',
  SUPPLY_ACTIVITY_STATE_AT_PICKUP: 'Beim Kunden',
  SUPPLY_ACTIVITY_STATE_EN_ROUTE_TO_DROPOFF: 'Fahrt zum Ziel',
  SUPPLY_ACTIVITY_STATE_AT_DROPOFF: 'Am Ziel'
};
const LOGO = { uber: `<img class="logo" src="${CFG.base}logo-uber.png" alt="Uber">`, bolt: `<img class="logo" src="${CFG.base}logo-bolt.png" alt="Bolt">` };
const LOGO_SM = { uber: `<img class="logo sm" src="${CFG.base}logo-uber.png" alt="Uber">`, bolt: `<img class="logo sm" src="${CFG.base}logo-bolt.png" alt="Bolt">` };
const DRV = { waiting: ['Online, wartet', 'ok'], on_ride: ['Im Auftrag', 'ride'], on_break: ['Pause', ''] };

function km(a, b) {
  if (a?.lat == null || b?.lat == null) return null;
  const R = 6371, t = x => x * Math.PI / 180, dLa = t(b.lat - a.lat), dLo = t(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const routeCache = {};
function routeKm(o, pts) {
  const key = (o.ref || '') + '|' + pts.map(p => p.lat + ',' + p.lng).join(';');
  const c = routeCache[key];
  if (c) return c.km;
  routeCache[key] = { km: null };
  const coords = pts.map(p => p.lng + ',' + p.lat).join(';');
  fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`)
    .then(r => r.json())
    .then(j => { if (j.code === 'Ok' && j.routes?.[0]) { routeCache[key].km = j.routes[0].distance / 1000; renderAll(); } })
    .catch(() => {});
  return null;
}
const fixCity = a => String(a ?? '').replace(/(^|[\s,])(Bécs|Beč|Viena|Vienne|Vienna|Wiedeń|Vídeň|Вена|Viyana)(?=$|[\s,])/gu, '$1Wien');
function splitAddr(a) {
  if (!a) return ['', ''];
  a = fixCity(a);
  const parts = String(a).split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return [a, ''];
  const plz = parts.find(p => /\b\d{4}\b/.test(p)) || '';
  const main = parts[0] + (/^\d/.test(parts[1] || '') ? ' ' + parts[1] : '');
  return [main, plz && !main.includes(plz) ? plz : parts.slice(1).filter(p => !main.includes(p)).join(', ')];
}
function money(p) {
  if (!p || p.amount == null) return '';
  const n = Number(p.amount); if (isNaN(n)) return '';
  try { return new Intl.NumberFormat('de-AT', { style: 'currency', currency: p.currency || 'EUR' }).format(n); } catch { return n.toFixed(2) + ' ' + (p.currency || ''); }
}
const mapUrl = s => s.lat != null ? `https://maps.apple.com/?daddr=${s.lat},${s.lng ?? s.lon}&dirflg=d` : `https://maps.apple.com/?daddr=${encodeURIComponent(s.address || '')}`;
const gmapUrl = s => s.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng ?? s.lon}` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.address || '')}`;

function renderUberCard(u) {
  const drop = u.dropoff;
  const pick = u.pickup;
  const [dMain, dSub] = splitAddr(drop?.address);
  return `
    <div class="card">
      ${LOGO.uber}
      <div class="lbl">🏁 Ziel</div>
      <div class="dest">${drop ? (dMain ? esc(dMain) : 'Adresse unbekannt') + (dSub ? `<small>${esc(dSub)}</small>` : '') : 'Kein Ziel angegeben'}</div>
      <div class="meta">
        ${drop?.distanceKm != null ? `<div>Strecke<b>${String(drop.distanceKm).replace('.', ',')} km</b></div>` : ''}
        ${pick?.distanceKm != null && u.status === 'SUPPLY_ACTIVITY_STATE_EN_ROUTE_TO_PICKUP' ? `<div>Abholung<b>${String(pick.distanceKm).replace('.', ',')} km</b></div>` : ''}
      </div>
      ${drop ? `<div class="btns"><a class="btn pri" href="${mapUrl(drop)}">Apple Karten</a><a class="btn" href="${gmapUrl(drop)}">Google Maps</a></div>` : ''}
    </div>
    ${pick ? `<div class="card"><div class="lbl">${LOGO_SM.uber}Abholung</div><div class="pick">${esc(fixCity(pick.address) || 'Adresse unbekannt')}</div></div>` : ''}`;
}

function renderBoltCard(o) {
  const stops = o.stops || [];
  const pick = stops.find(s => s.type === 'pickup');
  const drops = stops.filter(s => s.type === 'dropoff');
  const drop = drops[drops.length - 1];
  const ways = stops.filter(s => s.type === 'waypoint');
  const pts = [pick, ...ways, drop].filter(s => s?.lat != null);
  const road = pick?.lat != null && drop?.lat != null ? routeKm(o, pts) : null;
  const dist = road ?? km(pick, drop);
  const distLbl = road != null ? 'Strecke' : 'Luftlinie';
  const [dMain, dSub] = splitAddr(drop?.address);
  const isReq = STATE[o.state]?.[1] === 'req';
  return `${isReq ? `<div class="banner">${LOGO_SM.bolt}NEUE ANFRAGE</div>` : ''}
    <div class="card ${isReq ? 'req' : ''}">
      ${LOGO.bolt}
      <div class="lbl">🏁 Ziel</div>
      <div class="dest">${drop ? (dMain ? esc(dMain) : 'Adresse unbekannt') + (dSub ? `<small>${esc(dSub)}</small>` : '') : 'Kunde hat kein Ziel angegeben'}</div>
      <div class="meta">
        ${dist != null ? `<div>${distLbl}<b>ca. ${dist < 10 ? dist.toFixed(1).replace('.', ',') : Math.round(dist)} km</b></div>` : ''}
        ${money(o.price) ? `<div>Preis<b>${esc(money(o.price))}</b></div>` : ''}
        ${o.category ? `<div>Kategorie<b>${esc(o.category)}</b></div>` : ''}
      </div>
      ${ways.length ? `<div style="margin-top:12px">${ways.map(w => `<div class="stop">➕ Zwischenstopp: ${esc(w.address || 'ohne Adresse')}</div>`).join('')}</div>` : ''}
      ${drop && !isReq ? `<div class="btns"><a class="btn pri" href="${mapUrl(drop)}">Apple Karten</a><a class="btn" href="${gmapUrl(drop)}">Google Maps</a></div>` : ''}
    </div>
    ${pick ? `<div class="card"><div class="lbl">${LOGO_SM.bolt}Abholung</div><div class="pick">${esc(fixCity(pick.address) || 'Adresse unbekannt')}</div></div>` : ''}`;
}

function renderAll() {
  if (window.ZielNeu) return ZielNeu.render();
  const pill = $('#pill'); if (!pill) return;
  const d = lastData || {};
  const u = lastUber;
  const o = d.order;
  const boltActive = o && !['finished', 'client_cancelled', 'driver_rejected', 'driver_did_not_respond', 'client_did_not_show', 'no_taxi_provided', 'payment_booking_failed'].includes(o.state);

  let pillTx = 'Online', cls = 'ok', src = null;
  if (u) {
    pillTx = UBER_STATE[u.status] || 'Im Auftrag';
    cls = 'ride'; src = 'uber';
  } else if (boltActive && STATE[o.state]) {
    [pillTx, cls] = STATE[o.state]; src = 'bolt';
  } else if (d.online) {
    [pillTx, cls] = DRV[d.state] || ['Online', 'ok'];
  } else if (d.error === 'inactive') {
    pillTx = 'Zugang pausiert'; cls = 'off';
  } else if (d.error === 'not_linked') {
    pillTx = CFG.uber ? 'Uber bereit' : 'Nicht verknüpft';
    cls = CFG.uber ? 'ok' : 'off';
  } else {
    pillTx = CFG.uber ? 'Wartet (Uber & Bolt)' : 'Bei Bolt offline';
    cls = CFG.uber ? 'ok' : '';
  }

  pill.className = 'pill ' + (cls === 'req' || cls === 'go' ? 'ok' : cls);
  $('#ptx').textContent = pillTx;
  const pl = $('#plogo');
  if (pl) { if (src) { pl.src = CFG.base + 'logo-' + src + '.png'; pl.alt = src === 'uber' ? 'Uber' : 'Bolt'; pl.hidden = false; } else pl.hidden = true; }
  $('#upd').textContent = 'Stand ' + new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const body = $('#body');
  let html = '';
  if (u) html += renderUberCard(u);
  if (boltActive) html += renderBoltCard(o);

  const uberMsg = uberErr === 'auth'
    ? '<div class="msg">⚠️ Uber-Verbindung abgelaufen – Uber-Ziele werden nicht angezeigt. Bitte dem Chef Bescheid geben.</div>'
    : uberErr === 'down' ? '<div class="msg">⚠️ Uber antwortet gerade nicht – Uber-Ziele kommen gleich wieder.</div>' : '';

  const idle = d.error === 'inactive' ? 'Der Zugang deiner Firma ist pausiert. Bitte dem Chef Bescheid geben.'
    : !CFG.uber && d.error === 'not_linked' ? 'Dein Bolt-Konto ist noch nicht verknüpft. Bitte dem Chef Bescheid geben.'
    : !CFG.uber && d.error === 'not_configured' ? 'Der Zugang deiner Firma ist noch nicht eingerichtet.'
    : CFG.uber ? 'Kein aktiver Auftrag (Uber & Bolt).' : 'Kein aktiver Bolt-Auftrag.';
  if (html) {
    body.innerHTML = html + uberMsg;
  } else {
    const why = o && o.state !== 'finished' ? '<div class="msg">Letzter Bolt-Auftrag wurde storniert / nicht angenommen.</div>' : '';
    body.innerHTML = `<div class="idle"><div class="big">🚕</div>${idle}${d.error && !CFG.uber ? '' : '<br>Sobald eine Fahrt startet, siehst du hier sofort das Ziel.'}${why}${uberMsg}</div>`;
  }
}

async function poll() {
  stop();
  if (!TOKEN || document.visibilityState !== 'visible') return;
  uberTick();
  try {
    const d = await pollRpc();
    failCount = 0;
    if (d.error === 'session') { TOKEN = null; store.set(CFG.prefix + '_token', null); return viewPin('Bitte neu anmelden'); }
    lastData = d;
    if (CFG.firm) { CFG.uber = !!d.uber; if (!CFG.uber) { lastUber = null; uberErr = null; } }
    const ref = d.order && STATE[d.order.state]?.[1] !== 'end' ? d.order.ref : null;
    if (ref && ref !== lastRef) beep();
    lastRef = ref;

    if (!$('#pill')) viewMain();
    renderAll();
  } catch {
    failCount++;
    if ($('#ptx')) $('#ptx').textContent = 'Keine Verbindung…';
  }
  timer = setTimeout(poll, failCount ? Math.min(15000, POLL_MS * (failCount + 1)) : POLL_MS);
}
function stop() { clearTimeout(timer); timer = null; }

if (TOKEN) { viewMain(); keepAwake(); poll(); } else viewPin();
