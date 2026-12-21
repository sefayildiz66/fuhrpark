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
// Logo: Z wie Ziel, der obere Balken ist die Dachlampe, das Ende ist das Ziel
const LOGO = `<svg class="logo" viewBox="80 78 352 360" aria-hidden="true"><path d="M352 186L158 390H378" fill="none" stroke="currentColor" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/><path d="M122 90h268q17 0 21 17l13 65q5 26-22 26H110q-27 0-22-26l13-65q4-17 21-17z" fill="currentColor"/><path d="M198.9 118.2V126.4Q198.9 126.9 198.6 127.2Q198.3 127.4 197.9 127.4H182.9Q182.4 127.4 182.4 127.9V175Q182.4 175.4 182.1 175.7Q181.9 176 181.4 176H171.6Q171.2 176 170.9 175.7Q170.6 175.4 170.6 175V127.9Q170.6 127.4 170.2 127.4H155.6Q155.1 127.4 154.8 127.2Q154.6 126.9 154.6 126.4V118.2Q154.6 117.8 154.8 117.5Q155.1 117.2 155.6 117.2H197.9Q198.3 117.2 198.6 117.5Q198.9 117.8 198.9 118.2ZM251.8 175.2 249.2 166.9Q249.1 166.6 248.8 166.6H228.1Q227.9 166.6 227.7 166.9L225.3 175.2Q225 176 224.2 176H213.5Q213 176 212.8 175.7Q212.5 175.4 212.7 174.8L230.8 118Q231.1 117.2 231.9 117.2H245.1Q246 117.2 246.2 118L264.4 174.8Q264.4 175 264.4 175.2Q264.4 176 263.5 176H252.8Q252 176 251.8 175.2ZM231.1 157.4H245.9Q246.4 157.4 246.2 156.9L238.6 132Q238.6 131.6 238.4 131.7Q238.2 131.7 238.1 132L230.8 156.9Q230.7 157.4 231.1 157.4ZM278.4 174.8 294.7 146.9Q294.9 146.6 294.7 146.3L278.4 118.4L278.2 117.9Q278.2 117.2 279.1 117.2H289.8Q290.7 117.2 291.1 117.9L302 137.1Q302.2 137.6 302.5 137.1L313.4 117.9Q313.8 117.2 314.7 117.2H325.3Q325.9 117.2 326.1 117.5Q326.4 117.9 326 118.4L309.7 146.3Q309.6 146.6 309.7 146.9L326 174.8L326.2 175.3Q326.2 176 325.3 176H314.7Q313.8 176 313.4 175.3L302.5 156.2Q302.2 155.7 302 156.2L291 175.3Q290.6 176 289.7 176H279.1Q278.6 176 278.3 175.7Q278.1 175.3 278.4 174.8ZM342.8 175V118.2Q342.8 117.8 343.1 117.5Q343.4 117.2 343.8 117.2H353.7Q354.1 117.2 354.4 117.5Q354.7 117.8 354.7 118.2V175Q354.7 175.4 354.4 175.7Q354.1 176 353.7 176H343.8Q343.4 176 343.1 175.7Q342.8 175.4 342.8 175Z" fill="var(--cut,#232b5c)"/><circle cx="378" cy="390" r="17" fill="var(--cut,#232b5c)"/></svg>`;
// Taxi von der Seite; Farbe je Firma, Dachlampe über die CSS-Klasse (on, setup, off)
const PAINT = ['#eef0f8', '#cfd4e6', '#e0cfa9', '#97a3d6', '#b7c7c4'];
function taxiSvg(c = PAINT[0]) {
  return `<svg viewBox="0 0 120 62" aria-hidden="true"><defs><radialGradient id="lg"><stop offset="0" stop-color="#ffc72c" stop-opacity=".55"/><stop offset="1" stop-color="#ffc72c" stop-opacity="0"/></radialGradient></defs>
    <ellipse class="glow" cx="61" cy="10" rx="36" ry="24" fill="url(#lg)"/><rect class="sign" x="48" y="4" width="26" height="11" rx="2.5"/><text class="signt" x="61" y="12.4" text-anchor="middle" font-size="8.6" font-weight="700" font-family="Barlow,sans-serif">TAXI</text>
    <path d="M4 49V40q0-7 8-9l17-3q11-13 26-13h14q15 0 25 13l14 3q8 2 8 10v8z" fill="${c}"/><path d="M35 28q8-9 20-9h3v9zM62 19h7q10 0 18 9H62z" fill="#28316a"/><path d="M60 30v17M66 34h6M38 34h6" stroke="#28316a" stroke-opacity=".35" stroke-width="1.6" stroke-linecap="round"/><path d="M112 36h4v5h-5z" fill="#ffe9a8"/><path d="M4 37h4v5H4z" fill="#d6453a"/>
    <g fill="#0d1130"><circle cx="28" cy="49" r="10"/><circle cx="92" cy="49" r="10"/></g><g fill="#8a92c0"><circle cx="28" cy="49" r="4.5"/><circle cx="92" cy="49" r="4.5"/></g></svg>`;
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
