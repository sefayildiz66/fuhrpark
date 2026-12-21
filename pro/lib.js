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
