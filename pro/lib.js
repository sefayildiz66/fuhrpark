// Gemeinsame Helfer für Chef-App (pro/) und Firmenverwaltung (pro/betreiber/)
const SB_URL = 'https://kckxddllyfuhzchdqxyx.supabase.co';
const SB_KEY = 'sb_publishable_BQMlmkgUgvmkP1gQcDaoEQ_6C-dEgP7';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ERR = {
  not_admin: 'Keine Berechtigung', not_platform_admin: 'Keine Berechtigung', pin_format: 'Die PIN muss 4 bis 6 Ziffern haben',
  pin_taken: 'Diese PIN hat schon ein anderer Fahrer', 'Invalid login credentials': 'E-Mail oder Passwort ist falsch',
  drivers_bolt_driver_uuid_uq: 'Dieses Bolt-Konto ist schon mit einem anderen Fahrer verknüpft', firms_name_check: 'Bitte einen Firmennamen eingeben',
  uber_org: 'In der Uber-Adresse fehlt die Firmennummer. Bitte die ganze Adresse kopieren', uber_cookie: 'Bitte den ganzen Cookie-Wert einfügen', uber_consent: 'Bitte den Hinweis bestätigen',
  main_firm: 'Die eigene Firma kann nicht gesperrt werden', 'Failed to fetch': 'Keine Verbindung zum Server',
};
const errMsg = e => { const m = e?.message || String(e); for (const k in ERR) if (m.includes(k)) return ERR[k]; return m; };
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 2800); }
function closeModal() { $('#modal-root').innerHTML = ''; }
function openModal(title, html) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="row between" style="margin-bottom:12px;flex-wrap:nowrap"><h2 style="margin:0">${esc(title)}</h2><button class="x" type="button" aria-label="Schließen">×</button></div><div class="mbody">${html}</div></div></div>`;
  $('.x', root).onclick = closeModal;
  return $('.mbody', root);
}
async function copy(t) { try { await navigator.clipboard.writeText(t); toast('Kopiert'); } catch { prompt('Bitte kopieren:', t); } }
const waLink = (text, phone) => `https://wa.me/${String(phone || '').replace(/\D/g, '').replace(/^0(?=[1-9])/, '43')}?text=${encodeURIComponent(text)}`;
const fmtDT = t => t ? new Date(t).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
// Logo: die Straße führt in Kurven zum Ziel
const LOGO = `<svg class="logo" viewBox="0 0 512 512" aria-hidden="true"><defs><linearGradient id="lz" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a3d"/><stop offset="1" stop-color="#ff3d77"/></linearGradient></defs><rect width="512" height="512" fill="url(#lz)"/><g transform="translate(0 24)"><path d="M60 512C80 410 330 424 330 356 330 306 168 322 168 246 168 206 214 188 250 184L262 184C240 200 220 214 220 238 220 282 420 270 420 366 420 440 300 440 282 512V560H50z" fill="#2b1038"/><path d="M172 505C206 424 376 432 376 362 376 298 194 304 194 242" fill="none" stroke="#fff" stroke-width="10" stroke-dasharray="30 24" stroke-linecap="round"/><path d="M256 194C238 166 194 138 194 94a62 62 0 0 1 124 0C318 138 274 166 256 194z" fill="#fff"/><circle cx="256" cy="94" r="25" fill="#ff5a5a"/></g></svg>`;
// Taxi von der Seite; Farbe je Firma, Dachlampe über die CSS-Klasse (on, setup, off)
const PAINT = ['#eef0f8', '#cfd4e6', '#e0cfa9', '#d9a3bd', '#b7c7c4'];
function taxiSvg(c = PAINT[0]) {
  return `<svg viewBox="0 0 120 62" aria-hidden="true"><defs><radialGradient id="lg"><stop offset="0" stop-color="#ffc72c" stop-opacity=".55"/><stop offset="1" stop-color="#ffc72c" stop-opacity="0"/></radialGradient></defs>
    <ellipse class="glow" cx="61" cy="10" rx="36" ry="24" fill="url(#lg)"/><rect class="sign" x="48" y="4" width="26" height="11" rx="2.5"/><text class="signt" x="61" y="12.4" text-anchor="middle" font-size="8.6" font-weight="700" font-family="Barlow,sans-serif">TAXI</text>
    <path d="M4 49V40q0-7 8-9l17-3q11-13 26-13h14q15 0 25 13l14 3q8 2 8 10v8z" fill="${c}"/><path d="M35 28q8-9 20-9h3v9zM62 19h7q10 0 18 9H62z" fill="#3d1c4b"/><path d="M60 30v17M66 34h6M38 34h6" stroke="#3d1c4b" stroke-opacity=".35" stroke-width="1.6" stroke-linecap="round"/><path d="M112 36h4v5h-5z" fill="#ffe9a8"/><path d="M4 37h4v5H4z" fill="#d6453a"/>
    <g fill="#120519"><circle cx="28" cy="49" r="10"/><circle cx="92" cy="49" r="10"/></g><g fill="#a88cad"><circle cx="28" cy="49" r="4.5"/><circle cx="92" cy="49" r="4.5"/></g></svg>`;
}
const plate = code => `<button type="button" class="plate" data-copy="${esc(code)}" aria-label="Firmencode ${esc(code)} kopieren"><span>${esc(code.slice(0, 3))}</span><span>${esc(code.slice(3))}</span></button>`;
document.addEventListener('click', e => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy); });
// „heute, 00:30“ statt vollem Datum
function fmtRel(t) {
  const d = new Date(t), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()), n = Math.round((day(new Date()) - day(d)) / 864e5);
  return (n === 0 ? 'heute' : n === 1 ? 'gestern' : 'am ' + d.toLocaleDateString('de-AT', { day: 'numeric', month: 'long' })) + ', ' + d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
}
const tripHtml = (from, to, price) => `<div class="trip">${from ? `<i></i><div class="s">${esc(from)}</div>` : ''}<i class="to"></i><div><b>${esc(to || 'Ziel noch unbekannt')}</b>${price != null ? ` <b class="ok" style="white-space:nowrap">${Number(price).toLocaleString('de-AT', { style: 'currency', currency: 'EUR' })}</b>` : ''}</div></div>`;
// Datenbankaufruf: Fehler werden geworfen
async function rpc(sb, fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; }
// Formular absenden: Knopf sperren, Fehler unter dem Formular zeigen
function onSubmit(form, busy, fn) {
  form.onsubmit = async e => {
    e.preventDefault();
    const b = form.querySelector('[type=submit]'), t = b.textContent, er = $('.err', form);
    b.disabled = true; b.textContent = busy; if (er) er.textContent = '';
    try { await fn(form); } catch (err) { if (er) er.textContent = errMsg(err); else toast(errMsg(err)); }
    if (b.isConnected) { b.disabled = false; b.textContent = t; }
  };
}

// Neue Version? Beim Öffnen und Zurückkehren am Server nachsehen (am Zwischenspeicher vorbei) und dann neu laden.
// Nicht, während ein Fenster offen ist oder gerade etwas eingetippt wird.
const pageVersion = html => (String(html).match(/<meta name="version" content="([^"]+)"/) || [])[1];
let updAt = 0;
async function checkUpdate() {
  if (document.visibilityState !== 'visible' || Date.now() - updAt < 30000) return;
  updAt = Date.now();
  try {
    const neu = pageVersion(await (await fetch(location.pathname, { cache: 'reload' })).text()), alt = $('meta[name=version]')?.content;
    if (!neu || neu === alt || sessionStorage.getItem('upd') === neu) return;
    if ($('#modal-root')?.innerHTML || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { updAt = 0; return; }
    sessionStorage.setItem('upd', neu); location.reload();
  } catch {}
}
document.addEventListener('visibilitychange', checkUpdate);
setInterval(checkUpdate, 60000);
checkUpdate();
