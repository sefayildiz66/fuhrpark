// Fahrerabrechnung in der Chef-App: Uber und Bolt automatisch, myPOS und Privatfahrten von Hand.
// Nur sichtbar, wenn der Betreiber die Abrechnung für die Firma freigeschaltet hat (S.firm.abrechnung).
const eur = c => (c / 100).toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, '.') + ' €';
const plus = c => (c > 0 ? '+ ' : '') + eur(c);
const minus = c => (c > 0 ? '− ' : '') + eur(c);
const zahl = c => c ? eur(c).replace(' €', '') : '–';
const voll = c => c % 100 ? eur(c) : (c / 100).toLocaleString('de-AT').replace(/\s/g, '.') + ' €';
const komma = c => (c / 100).toFixed(2).replace('.', ',');
const proz = n => String(n).replace('.', ',') + ' %';
const cent = s => { const t = String(s).trim().replace(/[€\s]/g, ''); const n = t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t; return /^\d+(\.\d{1,2})?$/.test(n) ? Math.round(Number(n) * 100) : NaN; };
const tagPlus = (w, n) => { const d = new Date(w + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const kurz = d => new Date(d + 'T12:00:00Z').toLocaleDateString('de-AT', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const wocheText = w => `${kurz(w)} bis ${kurz(tagPlus(w, 6))}${tagPlus(w, 6).slice(0, 4)}`;
const dieseWoche = () => { const t = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date()); return tagPlus(t, -((new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7)); };

const QUELLE = { uber: 'Uber', bolt: 'Bolt', maut: 'Mautgebühren', mypos: 'myPOS', pauschal: 'Privatfahrten' };
const ART = { mypos: 'myPOS', pauschal: 'Privatfahrt' };
const REGEL = { auto: 0, grenze: 0, prozent: 0, quellen: ['uber', 'bolt', 'maut'] };
const PFEIL = { l: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>', r: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>' };
const A = { week: null, teil: 'woche', fahrer: null, daten: {}, lauf: 0 };
Object.assign(ERR, { abr_erledigt: 'Diese Woche ist für den Fahrer schon erledigt. Öffne sie zuerst wieder', abr_stand: 'Konnte nicht gespeichert werden' });
const prozText = g => `${proz(g.prozent)} vom Umsatz über ${voll(g.grenze)}`;
const prozInfo = (g, r) => `${g.quellen.map(k => QUELLE[k]).join(' + ')}: ${eur(r.basis)}, ` + (r.ueber ? `darüber ${eur(r.ueber)}` : 'Grenze nicht erreicht');
const regelText = g => g ? `Autopauschale ${voll(g.auto)}<br>${g.prozent ? prozText(g) : 'ohne Prozent'}` : 'noch nichts eingestellt';

// ---------- Daten ----------
async function abrUmsatz(week, neu) {
  const { data, error } = await sb.functions.invoke('firma-umsatz', { body: { week, neu } });
  if (error) throw error;
  return data;
}
// Von Hand zugeordnet (diese Woche vor dauerhaft), sonst Bolt-Konto, sonst eindeutiger Name
function findeFahrer(quelle, k, zuordnung) {
  const z = zuordnung.filter(z => z.quelle === quelle && z.name === k.name).sort((a, b) => a.immer - b.immer)[0];
  if (z && S.drivers.some(d => d.id === z.driver)) return { id: z.driver, hand: true, immer: z.immer };
  const b = quelle === 'bolt' && S.drivers.find(d => d.bolt_driver_uuid === k.id); if (b) return { id: b.id };
  let t = S.drivers.filter(d => sameName(d.name, k.name)); if (t.length > 1) t = t.filter(d => d.active);
  return t.length === 1 ? { id: t[0].id, name: true } : null;
}
function verteile(week) {
  const { umsatz, abr } = A.daten[week], offen = [], je = {};
  for (const q of ['uber', 'bolt']) {
    const L = (umsatz[q]?.rows || []).map(k => ({ k, f: findeFahrer(q, k, abr.zuordnung) }));
    // Zwei Konten passen nur über den Namen zum selben Fahrer (z. B. „Mohamed“): lieber fragen als falsch rechnen
    for (const { k, f } of L) if (f && !(f.name && L.some(x => x.k !== k && x.f?.id === f.id))) (je[f.id] ||= { uber: [], bolt: [] })[q].push({ ...k, hand: f.hand, immer: f.immer }); else offen.push({ q, k });
  }
  const zeilen = S.drivers.map(f => {
    const fertig = abr.fertig.find(x => x.driver === f.id), regel = abr.regeln.find(x => x.driver === f.id) || null, konten = je[f.id] || { uber: [], bolt: [] };
    const eintraege = abr.eintraege.filter(e => e.driver === f.id), live = { uber: addiere('uber', konten.uber), bolt: addiere('bolt', konten.bolt) };
    const s = fertig?.stand, g = s?.regel || regel || REGEL, r = abrechnen({ uber: s?.uber || live.uber, bolt: s?.bolt || live.bolt, eintraege, regel: g });
    const summeLive = abrechnen({ ...live, eintraege: [], regel: REGEL });
    return { f, r, g, regel: s?.regel || regel, konten, eintraege, fertig, anders: !!s && (summeLive.uberErg !== r.uberErg || summeLive.boltErg !== r.boltErg),
      aktiv: !!(fertig || eintraege.length || konten.uber.length || konten.bolt.length) };
  }).filter(z => z.aktiv || z.f.active).sort((a, b) => byName(a.f, b.f));
  return { zeilen: zeilen.filter(z => z.aktiv), ruhig: zeilen.filter(z => !z.aktiv), offen };
}
const kontoBetrag = ({ q, k }) => q === 'uber' ? k.netto + k.maut + k.sonst - k.bar : k.netto - k.bar;
const FEHLER = { abgelaufen: 'Verbindung abgelaufen', nicht_erreichbar: 'antwortet gerade nicht' };
// Was fehlt oder ist alt? Für Hinweis, PDF und „erledigt“
function luecken(u) {
  return ['uber', 'bolt'].filter(q => u[q]?.error && u[q].error !== 'nicht_verbunden').map(q => ({ q, abgelaufen: u[q].error === 'abgelaufen', text: `${QUELLE[q]}: ${FEHLER[u[q].error] || 'Fehler beim Laden'}. ` + (u[q].asOf ? `Stand ${fmtRel(u[q].asOf)}.` : `Die Umsätze von ${QUELLE[q]} fehlen in dieser Woche.`) }));
}

async function ladeWoche(week, neu) {
  const lauf = ++A.lauf, [umsatz, abr] = await Promise.all([abrUmsatz(week, neu), rpc(sb, 'abr_laden', { p_week: week })]);
  if (umsatz.error) throw new Error(umsatz.error);
  A.daten[week] = { umsatz, abr, um: Date.now() };
  return lauf === A.lauf;
}
async function ladeEintraege(week) { const abr = await rpc(sb, 'abr_laden', { p_week: week }); if (A.daten[week]) A.daten[week].abr = abr; }

// ---------- Rahmen ----------
function viewAbr() {
  A.week ||= tagPlus(dieseWoche(), -7); A.fahrer = null;
  zeigAbr(); if (!A.daten[A.week] || Date.now() - A.daten[A.week].um > 3e5) holeAbr();
}
const abrDa = () => S.tab === 'abr' && $('#main');
async function holeAbr(neu) {
  const week = A.week;
  try { if (await ladeWoche(week, neu) && abrDa() && A.week === week) zeigAbr(false); if (neu) toast('Neu geladen'); }
  catch (e) { if (abrDa() && A.week === week) { if (A.daten[week]) toast(errMsg(e)); else zeigFehler(e); } }
}
function zeigFehler(e) {
  const b = $('#abr-inhalt'); if (!b) return;
  b.innerHTML = `<div class="card"><p class="bad" style="margin:0 0 12px">Die Abrechnung konnte nicht geladen werden. ${esc(errMsg(e))}</p><button class="btn pri" id="nochmal">Nochmal versuchen</button></div>`;
  $('#nochmal').onclick = () => { zeigAbr(false); holeAbr(); };
}
function zeigAbr(oben = true) {
  const m = abrDa(); if (!m) return;
  const quer = oben ? 0 : $('.tab', m)?.scrollLeft || 0;
  m.className = 'abr';
  A.fahrer ? zeigFahrer(m) : A.teil === 'regeln' ? zeigRegeln(m) : zeigWoche(m);
  $$('[data-teil]', m).forEach(b => b.onclick = () => { A.teil = b.dataset.teil; zeigAbr(); });
  if (oben) scrollTo(0, 0); else if ($('.tab', m)) $('.tab', m).scrollLeft = quer;
}
const teilHtml = () => `<div class="teil" role="group" aria-label="Ansicht">${[['woche', 'Woche'], ['regeln', 'Einstellungen']].map(([k, t]) => `<button type="button" data-teil="${k}" aria-pressed="${A.teil === k}">${t}</button>`).join('')}</div>`;

// ---------- Woche ----------
const SPALTEN = [['Uber', r => r.uberErg], ['Bolt', r => r.boltErg], ['Maut', r => r.maut, 'maut'], ['myPOS', r => r.mypos, '', 'mypos'], ['Privat', r => r.pauschal, '', 'pauschal'], ['Zusammen', r => r.zusammen, 'zus'], ['Auto', r => -r.auto], ['Prozent', r => -r.anteil]];
const farbe = c => c < 0 ? 'bad' : 'ok';
function tabelle(L) {
  const sum = g => L.reduce((a, x) => a + g(x.r), 0);
  const sp = (f, z) => SPALTEN.map(([, g, c, art]) => art && z && !z.fertig ? `<td class="ein"><button type="button" data-ein="${art}" data-wer="${z.f.id}" aria-label="${ART[art]} für ${esc(z.f.name)} eintragen">${f(g) ? zahl(f(g)) : '+'}</button></td>` : `<td class="${c || ''}">${zahl(f(g))}</td>`).join('');
  return `<div class="tab" tabindex="0" role="region" aria-label="Abrechnung als Tabelle"><table><thead><tr><th scope="col">Fahrer</th>${SPALTEN.map(([t, , c]) => `<th scope="col" class="${c || ''}">${t}</th>`).join('')}<th scope="col">Ergebnis</th></tr></thead>
    <tbody>${L.map(z => `<tr class="drv" data-f="${z.f.id}"><th scope="row"><button type="button">${esc(z.f.name)}</button>${z.fertig ? '<small>✓ erledigt</small>' : ''}</th>${sp(g => g(z.r), z)}<td class="${farbe(z.r.auszahlung)}">${zahl(z.r.auszahlung)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">Summe</th>${sp(sum)}<td class="${farbe(sum(r => r.auszahlung))}">${zahl(sum(r => r.auszahlung))}</td></tr></tfoot></table></div>`;
}
function zeigWoche(m) {
  const d = A.daten[A.week], jetzt = dieseWoche(), laeuft = A.week === jetzt, v = d && verteile(A.week), L = v?.zeilen || [], sum = g => L.reduce((a, x) => a + g(x.r), 0), l = d ? luecken(d.umsatz) : [], w = x => d ? eur(x()) : '…';
  const stand = d && ['uber', 'bolt'].filter(q => d.umsatz[q]?.asOf).map(q => `${QUELLE[q]} ${fmtRel(d.umsatz[q].asOf)}`).join('<br>');
  const ohne = L.filter(z => !z.regel).map(z => esc(z.f.name));
  m.innerHTML = `<section class="top2"><div>${teilHtml()}<div class="week"><button id="alt" aria-label="Woche davor" ${A.week <= tagPlus(jetzt, -7 * 52) ? 'disabled' : ''}>${PFEIL.l}</button><span>${wocheText(A.week)}${laeuft ? '<small>läuft noch</small>' : ''}</span><button id="neu" aria-label="Woche danach" ${laeuft ? 'disabled' : ''}>${PFEIL.r}</button></div>
    <div class="meter"><div class="l">Du zahlst den Fahrern</div><div class="v ${d ? '' : 'lade'}">${w(() => sum(r => Math.max(r.auszahlung, 0)))}</div>
      <div class="sub"><span>Fahrer zahlen dir<b>${w(() => sum(r => Math.max(-r.auszahlung, 0)))}</b></span><span>Autopauschalen<b>${w(() => sum(r => r.auto))}</b></span><span>Dein Anteil in Prozent<b>${w(() => sum(r => r.anteil))}</b></span></div></div></div></section>
    <div class="inh pull" id="abr-inhalt">${!d ? '<div class="card s">Umsätze von Uber und Bolt werden geladen…</div>' : `
      ${l.length ? `<div class="card">${l.map(x => `<p class="warn" style="margin:0 0 8px"><b>${esc(x.text)}</b></p>`).join('')}${l.some(x => x.abgelaufen) ? '<button class="btn sm" id="zuzugang">Zugang erneuern</button>' : ''}</div>` : ''}
      ${v.offen.length ? `<div class="card"><h3>Wem gehört dieses Konto?</h3><p class="s" style="margin:0">Diese Beträge sind noch in keiner Abrechnung.</p>${v.offen.map((o, i) => `<div class="konto"><div class="row between" style="flex-wrap:nowrap"><b>${esc(o.k.name || 'Ohne Name')} <span class="s">${QUELLE[o.q]}</span></b><b class="num">${eur(kontoBetrag(o))}</b></div><label class="f">Fahrer<select data-offen="${i}"><option value="">Bitte wählen</option>${S.drivers.slice().sort(byName).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label></div>`).join('')}<p class="s" style="margin:0">Fehlt der Fahrer in der Liste, leg ihn zuerst unter „Fahrer“ an.</p></div>` : ''}
      ${L.length ? tabelle(L) : '<div class="card s">In dieser Woche gibt es noch keine Umsätze.</div>'}
      <div class="geladen"><span>${stand || ''}</span><button type="button" class="btn sm" id="frisch">Neu laden</button></div>
      ${ohne.length ? `<div class="card"><b>Noch ohne Autopauschale und Prozent:</b> ${ohne.join(', ')}<br><button type="button" class="link-btn" data-teil="regeln">Jetzt einstellen</button></div>` : ''}
      ${L.length ? '<p class="s">Tippe beim Fahrer auf <b>myPOS</b> oder <b>Privat</b>, um einen Betrag einzutragen. Tippe auf den Namen für die ganze Rechnung. Uber und Bolt sind schon ohne Bargeld, die Maut steckt schon drin.</p>' : ''}
      ${v.ruhig.length ? `<div class="card"><h3>Ohne Umsatz in dieser Woche</h3><p class="s" style="margin:0 0 6px">Hier wird auch keine Autopauschale gerechnet. Sobald du etwas einträgst, kommt der Fahrer in die Tabelle.</p>${v.ruhig.map(z => `<button type="button" class="regel" data-f="${z.f.id}"><b>${esc(z.f.name)}</b><span class="aend">Öffnen</span></button>`).join('')}</div>` : ''}
      ${L.length ? '<button class="btn pri block" id="pdf-firma" style="margin-bottom:10px">PDF ganze Firma</button><button class="btn block" id="pdf">PDF einzeln für jeden Fahrer</button>' : ''}`}</div>`;
  const gehe = n => { A.week = tagPlus(A.week, n); zeigAbr(); if (!A.daten[A.week] || Date.now() - A.daten[A.week].um > 3e5) holeAbr(); };
  $('#alt').onclick = () => gehe(-7); $('#neu').onclick = () => gehe(7);
  if (!d) return;
  $('#frisch').onclick = e => { e.target.disabled = true; e.target.textContent = 'Lädt…'; holeAbr(true).then(() => { if (e.target.isConnected) { e.target.disabled = false; e.target.textContent = 'Neu laden'; } }); };
  if ($('#zuzugang')) $('#zuzugang').onclick = () => go('zugang');
  $$('[data-f]', m).forEach(b => b.onclick = () => { A.fahrer = b.dataset.f; zeigAbr(); });
  $$('[data-ein]', m).forEach(b => b.onclick = e => { e.stopPropagation(); eintragForm(S.drivers.find(f => f.id === b.dataset.wer), b.dataset.ein); });
  $$('[data-offen]', m).forEach(s => s.onchange = async () => {
    const o = v.offen[s.dataset.offen], f = S.drivers.find(x => x.id === s.value); if (!f) return;
    if (!confirm(`${QUELLE[o.q]}-Konto „${o.k.name}“ immer zu ${f.name} rechnen?`)) { s.value = ''; return; }
    s.disabled = true;
    try { await rpc(sb, 'abr_zuordnen', { p_quelle: o.q, p_name: o.k.name, p_week: null, p_driver: f.id }); A.daten = { [A.week]: A.daten[A.week] }; await ladeEintraege(A.week); zeigAbr(false); toast('Zugeordnet'); } catch (e) { s.disabled = false; toast(errMsg(e)); }
  });
  if (L.length) { $('#pdf').onclick = e => abrPdf(L, e.currentTarget); $('#pdf-firma').onclick = e => abrPdf(null, e.currentTarget); }
}

// ---------- Fahrer ----------
const zeile = (e, fest) => `<div class="ent"><span class="g"><b>${ART[e.art] || esc(e.art)}</b><span class="src">${[esc(e.notiz || ''), e.kasse === 'fahrer' ? 'vom Fahrer bar kassiert' : ''].filter(Boolean).join('<br>')}</span></span><b class="num">${eur(e.betrag)}</b>${fest ? '' : `<button type="button" class="del" data-del="${e.id}" aria-label="${ART[e.art]} ${eur(e.betrag)} löschen">×</button>`}</div>`;
async function loesche(id, week) { await rpc(sb, 'abr_eintrag_weg', { p_id: id }); await ladeEintraege(week); toast('Eintrag gelöscht'); }
function zeigFahrer(m) {
  const v = A.daten[A.week] && verteile(A.week), z = v && [...v.zeilen, ...v.ruhig].find(x => x.f.id === A.fahrer);
  if (!z) { A.fahrer = null; return zeigWoche(m); }
  const { f, r, g } = z, a = r.auszahlung, b = r.bolt, u = r.uber, laeuft = A.week === dieseWoche(), l = luecken(A.daten[A.week].umsatz);
  const li = (t, s, w, c = '') => `<li class="${c}"><span>${t}${s ? `<span class="src">${s}</span>` : ''}</span><span class="num">${w}</span></li>`;
  const konto = q => { const k = z.konten[q].filter(k => toks(k.name).join() !== toks(f.name).join()); return k.length ? 'Konto: ' + k.map(k => esc(k.name)).join(', ') : 'kommt automatisch'; };
  const hand = ['uber', 'bolt'].flatMap(q => z.konten[q].filter(k => k.hand).map(k => ({ q, k })));
  m.innerHTML = `<section class="top2"><div><div class="kopf"><button class="back" id="back" aria-label="Zurück zur Woche">${PFEIL.l}</button><span>${esc(f.name)}</span></div>
      <div class="meter"><div class="l">${a > 0 ? 'Du zahlst dem Fahrer' : a < 0 ? 'Der Fahrer zahlt dir' : 'Ausgeglichen'}</div><div class="v">${eur(Math.abs(a))}</div><div class="sub"><span>${wocheText(A.week)}</span>${z.fertig ? '<span style="color:var(--lamp)">✓ erledigt</span>' : ''}</div></div></div></section>
    <div class="inh pull">
      ${l.length && !z.fertig ? `<div class="card warn"><b>${l.map(x => esc(x.text)).join('<br>')}</b></div>` : ''}
      ${z.anders ? '<div class="card warn"><b>Uber oder Bolt haben nach dem Abschluss etwas geändert.</b> Hier steht der Stand, den du als erledigt markiert hast. Zum Übernehmen die Woche wieder öffnen.</div>' : ''}
      <div class="card"><h3>So wird gerechnet</h3><ul class="calc">
        ${li('Uber Netto-Umsatz', konto('uber'), eur(u.netto))}${u.maut ? li('Maut von Uber', '', plus(u.maut), 'neben') : ''}${u.sonst ? li('Andere Erstattungen und Abzüge von Uber', '', plus(u.sonst), 'neben') : ''}${li('💸 Bar bei Uber', '', minus(u.bar), 'neben')}${li('Uber Ergebnis', '', eur(r.uberErg), 'erg')}
        ${li('Bolt Netto-Umsatz', konto('bolt') + (b.maut ? `<br>Maut ${eur(b.maut)} schon dabei` : ''), eur(b.netto))}${li('💸 Bar bei Bolt', '', minus(b.bar), 'neben')}${li('Bolt Ergebnis', '', eur(r.boltErg), 'erg')}
        ${li('myPOS', '', plus(r.mypos))}${li('Privatfahrten', '', plus(r.pauschal))}
        ${li('Zusammen', '', eur(r.zusammen), 'sum')}${li('🚕 Autopauschale', '', minus(r.auto))}${g.prozent ? li(prozText(g), prozInfo(g, r), minus(r.anteil)) : ''}${li(a >= 0 ? 'Fahrer bekommt' : 'Fahrer zahlt', '', eur(Math.abs(a)), 'sum')}</ul>
        ${r.pauschalBar ? `<p class="s" style="margin:10px 0 0">${eur(r.pauschalBar)} aus Privatfahrten hat der Fahrer selbst bar kassiert. Das Geld hat er schon, deshalb wird es nicht dazugerechnet.</p>` : ''}
        ${z.fertig ? '' : '<button class="btn sm" id="regel" style="margin-top:14px">Pauschale und Prozent ändern</button>'}</div>
      <div class="card"><h3>Mautgebühren</h3><ul class="calc">${li('Uber', '', eur(u.maut))}${li('Bolt', '', eur(b.maut))}${li('Maut gesamt', '', eur(r.maut), 'sum')}${li('Davon die Hälfte', '', eur(Math.round(r.maut / 2)))}</ul>
        <p class="s" style="margin:8px 0 0">Steckt schon in den Ergebnissen von Uber und Bolt, wird nicht noch einmal dazugerechnet.</p></div>
      <div class="card"><div class="row between" style="margin-bottom:8px"><h3 style="margin:0">Einträge</h3>${z.fertig ? '' : '<button class="btn sm pri" id="add">+ Eintrag</button>'}</div>
        ${z.eintraege.length ? z.eintraege.map(e => zeile(e, z.fertig)).join('') : '<p class="s" style="margin:0">Noch nichts eingetragen. Hier kommen myPOS und Privatfahrten hinein.</p>'}</div>
      ${b.fahrpreis ? `<div class="card"><h3>Bolt im Detail</h3><div class="split"><i style="width:${b.bar / b.fahrpreis * 100}%"></i><i style="flex:1"></i></div>
        <div class="legend"><span>💸 Bar<br><b class="num">${eur(b.bar)}</b></span><span style="text-align:right">💳 Karte und App<br><b class="num">${eur(b.fahrpreis - b.bar)}</b></span></div>
        <ul class="calc" style="margin-top:10px">${li('Fahrpreis', `${b.fahrten} ${b.fahrten === 1 ? 'Fahrt' : 'Fahrten'}${b.maut ? `, davon Maut ${eur(b.maut)}` : ''}`, eur(b.fahrpreis))}${li('Bolt-Provision, 18 %', b.maut ? 'ohne Maut gerechnet' : '', minus(b.fahrpreis + b.tip - b.netto))}${li('Trinkgeld', '', plus(b.tip))}${li('Bolt netto', '', eur(b.netto), 'sum')}</ul></div>` : ''}
      ${hand.length && !z.fertig ? `<div class="card"><h3>Von Hand zugeordnet</h3>${hand.map((h, i) => `<div class="row between"><span>${esc(h.k.name)}, ${QUELLE[h.q]}</span><button type="button" class="link-btn" data-loesen="${i}">Lösen</button></div>`).join('')}</div>` : ''}
      <button class="btn pri block" id="pdf" style="margin-bottom:10px">PDF für ${esc(f.name.split(' ')[0])}</button>
      ${laeuft && !z.fertig ? '<p class="s" style="text-align:center">Als erledigt markieren kannst du die Woche, sobald sie vorbei ist.</p>' : `<button class="btn block" id="bez">${z.fertig ? 'Wieder öffnen' : 'Als erledigt markieren'}</button>`}</div>`;
  $('#back').onclick = () => { A.fahrer = null; zeigAbr(); };
  if ($('#add')) $('#add').onclick = () => eintragForm(f);
  if ($('#regel')) $('#regel').onclick = () => regelForm(f);
  $$('[data-del]', m).forEach(x => x.onclick = async () => { x.disabled = true; try { await loesche(x.dataset.del, A.week); zeigAbr(false); } catch (e) { x.disabled = false; toast(errMsg(e)); } });
  $$('[data-loesen]', m).forEach(x => x.onclick = async () => { const h = hand[x.dataset.loesen]; x.disabled = true; try { await rpc(sb, 'abr_zuordnen', { p_quelle: h.q, p_name: h.k.name, p_week: h.k.immer ? null : A.week, p_driver: null }); A.daten = { [A.week]: A.daten[A.week] }; await ladeEintraege(A.week); A.fahrer = null; zeigAbr(); toast('Zuordnung gelöst'); } catch (e) { x.disabled = false; toast(errMsg(e)); } });
  if ($('#bez')) $('#bez').onclick = async e => {
    if (!z.fertig && l.length && !confirm(l.map(x => x.text).join('\n') + '\n\nTrotzdem als erledigt markieren?')) return;
    e.target.disabled = true;
    try { await rpc(sb, 'abr_erledigt', { p_week: A.week, p_driver: f.id, p_stand: z.fertig ? null : { uber: u, bolt: b, regel: { auto: g.auto, grenze: g.grenze, prozent: g.prozent, quellen: g.quellen }, auszahlung: a } }); await ladeEintraege(A.week); zeigAbr(false); toast(z.fertig ? 'Wieder offen' : 'Als erledigt gespeichert'); }
    catch (er) { e.target.disabled = false; toast(errMsg(er)); }
  };
  $('#pdf').onclick = e => abrPdf([z], e.currentTarget);
}
// art gesetzt: direkt aus der Tabelle, sonst mit Auswahl
function eintragForm(f, art) {
  const wochen = Array.from({ length: 9 }, (_, i) => tagPlus(dieseWoche(), -7 * i)); if (!wochen.includes(A.week)) wochen.push(A.week);
  const m = openModal(art ? `${ART[art]} für ${f.name}` : 'Neuer Eintrag', `<form id="ef" autocomplete="off">${art ? `<input type="hidden" name="art" value="${art}">` : `<fieldset class="seg c2"><legend>Was ist es?</legend>${Object.entries(ART).map(([k, t], i) => `<label><input type="radio" name="art" value="${k}" ${i ? '' : 'checked'}>${t}</label>`).join('')}</fieldset>`}
    <label class="f">Woche<select name="w">${wochen.map(w => `<option value="${w}" ${w === A.week ? 'selected' : ''}>${wocheText(w)}</option>`).join('')}</select></label>
    <label class="f">Betrag in €<input name="b" inputmode="decimal" placeholder="0,00" required></label>
    <fieldset class="seg c2" id="kasse" ${art === 'pauschal' ? '' : 'hidden'}><legend>Wer hat das Geld bekommen?</legend><label><input type="radio" name="kasse" value="firma" checked>Die Firma</label><label><input type="radio" name="kasse" value="fahrer">Der Fahrer, bar</label></fieldset>
    <label class="f">Notiz (freiwillig)<input name="n" maxlength="60"></label><button class="btn pri block" type="submit">Speichern</button><div class="err"></div></form>
    <div id="da"></div>`), z = $('#ef', m);
  $$('[name=art][type=radio]', m).forEach(x => x.onchange = () => { $('#kasse', m).hidden = x.value !== 'pauschal'; });
  const schon = async () => {
    const box = $('#da', m), w = z.w.value; box.innerHTML = ''; if (!art) return;
    let da; try { da = (w === A.week && A.daten[w] ? A.daten[w].abr : await rpc(sb, 'abr_laden', { p_week: w })); } catch { return; }
    if (!box.isConnected || z.w.value !== w) return;
    const L = da.eintraege.filter(e => e.driver === f.id && e.art === art), fest = da.fertig.some(x => x.driver === f.id);
    box.innerHTML = L.length ? `<h3 style="margin:20px 0 4px">Schon eingetragen</h3>${L.map(e => zeile(e, fest)).join('')}` : '';
    $$('[data-del]', box).forEach(x => x.onclick = async () => { x.disabled = true; try { await loesche(x.dataset.del, w); if (w === A.week) zeigAbr(false); schon(); } catch (e) { x.disabled = false; toast(errMsg(e)); } });
  };
  z.w.onchange = schon; schon();
  if (art) z.b.focus();
  onSubmit(z, 'Speichert…', async () => {
    const c = cent(z.b.value), w = z.w.value; if (!(c > 0)) throw new Error('Bitte einen Betrag eingeben, zum Beispiel 45,50');
    if (c > 1e7) throw new Error('Der Betrag ist zu hoch');
    await rpc(sb, 'abr_eintrag_neu', { p_week: w, p_driver: f.id, p_art: z.art.value, p_betrag: c, p_tag: w, p_notiz: z.n.value.trim(), p_kasse: z.art.value === 'pauschal' ? z.kasse.value : 'firma' });
    await ladeEintraege(w); closeModal(); zeigAbr(false); toast(w === A.week ? 'Gespeichert' : `Gespeichert für ${wocheText(w)}`);
  });
}

// ---------- Einstellungen ----------
function zeigRegeln(m) {
  const d = A.daten[A.week], R = d?.abr.regeln || [];
  m.innerHTML = `<section class="top2" style="padding-bottom:18px"><div>${teilHtml()}</div></section><div class="inh weit"><h2>Pauschale und Prozent</h2><p class="s">Tippe auf einen Fahrer. Änderungen gelten sofort für alle Wochen, die noch nicht erledigt sind.</p>
    ${d ? `<div class="card">${S.drivers.filter(f => f.active || R.some(x => x.driver === f.id)).map(f => `<button type="button" class="regel" data-r="${f.id}"><span><b>${esc(f.name)}</b><span class="src">${regelText(R.find(x => x.driver === f.id))}</span></span><span class="aend">Ändern</span></button>`).join('') || '<span class="s">Noch keine Fahrer angelegt.</span>'}</div>` : '<div class="card s" id="abr-inhalt">Lade…</div>'}</div>`;
  $$('[data-r]', m).forEach(b => b.onclick = () => regelForm(S.drivers.find(f => f.id === b.dataset.r)));
}
function regelForm(f) {
  const g = A.daten[A.week].abr.regeln.find(x => x.driver === f.id) || REGEL, an = g.prozent > 0;
  const m = openModal(f.name, `<form id="rf" autocomplete="off"><label class="f">Autopauschale pro Woche in €<input name="auto" inputmode="decimal" value="${komma(g.auto)}" required></label>
    <label class="chk"><input type="checkbox" name="an" ${an ? 'checked' : ''}> <b>Prozent ab einer Umsatzgrenze</b></label>
    <div id="pz"><div class="two"><label class="f">Ab wie viel €?<input name="grenze" inputmode="decimal" value="${komma(an ? g.grenze : 120000)}"></label><label class="f">Wie viel Prozent?<input name="prozent" inputmode="decimal" value="${String(an ? g.prozent : 10).replace('.', ',')}"></label></div>
      <fieldset class="qu"><legend>Welcher Umsatz zählt?</legend>${Object.entries(QUELLE).map(([k, t]) => `<label class="chk"><input type="checkbox" name="q" value="${k}" ${g.quellen.includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}</fieldset><p class="s" id="bsp" aria-live="polite"></p></div>
    <button class="btn pri block" type="submit">Speichern</button><div class="err"></div></form>`), z = $('#rf', m);
  const lies = () => { const p = Number(z.prozent.value.trim().replace(',', '.')); return { auto: cent(z.auto.value), grenze: cent(z.grenze.value), prozent: p > 0 && p <= 100 ? Math.round(p * 100) / 100 : NaN, quellen: $$('[name=q]:checked', z).map(i => i.value) }; };
  const zeig = () => { const w = lies(); $('#pz', m).hidden = !z.an.checked; $('#bsp', m).textContent = w.grenze >= 0 && w.prozent > 0 ? `Beispiel: Bei ${voll(w.grenze + 30000)} Umsatz sind ${voll(30000)} über der Grenze. Davon ${proz(w.prozent)} sind ${eur(Math.round(300 * w.prozent))} für dich.` : ''; };
  z.oninput = zeig; zeig();
  onSubmit(z, 'Speichert…', async () => {
    let w = lies(); if (!(w.auto <= 1e7)) throw new Error('Bitte die Autopauschale prüfen');
    if (z.an.checked) {
      if (!(w.grenze <= 1e8)) throw new Error('Bitte die Umsatzgrenze prüfen');
      if (Number.isNaN(w.prozent)) throw new Error('Bitte den Prozentsatz prüfen, zum Beispiel 10');
      if (!w.quellen.length) throw new Error('Bitte mindestens einen Umsatz auswählen');
    } else w = { auto: w.auto, grenze: 0, prozent: 0, quellen: g.quellen };
    await rpc(sb, 'abr_regel_set', { p_driver: f.id, p_auto: w.auto, p_grenze: w.grenze, p_prozent: w.prozent, p_quellen: w.quellen });
    A.daten = { [A.week]: A.daten[A.week] }; await ladeEintraege(A.week); closeModal(); zeigAbr(false); toast('Gespeichert');
  });
}

// ---------- PDF ----------
let abrLibs;
const ladePdf = () => abrLibs ||= (async () => {
  const load = (file, integrity) => new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src: 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/' + file, integrity, crossOrigin: 'anonymous', onload: ok, onerror: no })));
  await load('pdfmake.min.js', 'sha384-G23ofMOEI98f9UnroUBjDi6Ll55Y5E6bOX4VAMJo0nIbuQRIxzn0g4athUOb58zs');
  await load('vfs_fonts.js', 'sha384-pv+tpy6KGI5sKXJDf7oGPdvyVNKYXfAmDYpZ3r3PNP0d13PJQ6YMiiAEndd5sU15');
})().catch(e => { abrLibs = null; throw e; });
const LINIEN = (h, w = 6) => ({ hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#dccad6', paddingTop: () => h, paddingBottom: () => h, paddingLeft: () => w, paddingRight: () => w });
const abrFuss = () => ({ footer: (s, n) => ({ text: `${S.firm.name}, ${wocheText(A.week)}${n > 1 ? `, Seite ${s} von ${n}` : ''}`, alignment: 'center', color: '#6d5a74', fontSize: 9 }) });
// Hinweis auf dem PDF, wenn etwas fehlt oder die Woche noch läuft
function abrHinweis(L) {
  const t = [...luecken(A.daten[A.week].umsatz).map(x => x.text), ...(A.week === dieseWoche() ? ['Die Woche läuft noch, die Beträge ändern sich noch.'] : [])];
  return t.length && L.some(z => !z.fertig) ? [{ text: 'Vorläufig: ' + t.join(' '), bold: true, color: '#8f4d00', margin: [0, 0, 0, 10] }] : [];
}
function pdfFahrer(L) {
  const seite = ({ f, r, g, eintraege, fertig }, i) => {
    const a = r.auszahlung, z = (t, v, o = {}) => [{ text: t, ...o }, { text: v, alignment: 'right', noWrap: true, ...o }], B = { bold: true, fillColor: '#f3e6ed' };
    return [{ text: S.firm.name, bold: true, color: '#a3245f', fontSize: 12, pageBreak: i ? 'before' : undefined }, { text: 'Fahrerabrechnung', fontSize: 24, bold: true, margin: [0, 2, 0, 2] },
      { text: `${f.name}, ${wocheText(A.week)}`, fontSize: 13, margin: [0, 0, 0, 14] }, ...abrHinweis([{ fertig }]),
      { table: { widths: ['*', 'auto'], body: [z('Uber Netto-Umsatz', eur(r.uber.netto)), ...(r.uber.maut ? [z('Maut von Uber', plus(r.uber.maut))] : []), ...(r.uber.sonst ? [z('Andere Erstattungen und Abzüge von Uber', plus(r.uber.sonst))] : []), z('Bar bei Uber', minus(r.uber.bar)), z('Uber Ergebnis', eur(r.uberErg), B),
        z('Bolt Netto-Umsatz', eur(r.bolt.netto)), z('Bar bei Bolt', minus(r.bolt.bar)), z('Bolt Ergebnis', eur(r.boltErg), B),
        z('myPOS', plus(r.mypos)), z('Privatfahrten', plus(r.pauschal)), z('Zusammen', eur(r.zusammen), B), z('Autopauschale', minus(r.auto)), ...(g.prozent ? [z(`${prozText(g)}\n${prozInfo(g, r)}`, minus(r.anteil))] : []),
        z(a >= 0 ? 'Auszahlung an den Fahrer' : 'Fahrer zahlt an die Firma', eur(Math.abs(a)), { bold: true, fontSize: 14, fillColor: '#2b1038', color: '#ffffff' })] }, layout: LINIEN(6.5, 8) },
      { text: `Mautgebühren gesamt: ${eur(r.maut)} (Uber ${eur(r.uber.maut)}, Bolt ${eur(r.bolt.maut)}). In den Ergebnissen schon enthalten.`, margin: [8, 12, 0, 0] },
      ...(eintraege.length ? [{ text: 'Einträge', bold: true, fontSize: 13, margin: [0, 16, 0, 4] }, { table: { widths: ['auto', '*', 'auto'], body: eintraege.map(e => [ART[e.art] || e.art, [e.notiz, e.kasse === 'fahrer' && 'vom Fahrer bar kassiert'].filter(Boolean).join(', '), { text: eur(e.betrag), alignment: 'right', noWrap: true }]) }, layout: 'lightHorizontalLines' }] : []),
      { columns: [{ text: 'Datum, Unterschrift Fahrer' }, { text: 'Datum, Unterschrift Firma' }], columnGap: 30, margin: [0, 50, 0, 0], color: '#6d5a74', unbreakable: true }];
  };
  return { pageSize: 'A4', pageMargins: [44, 44, 44, 50], defaultStyle: { font: 'Roboto', fontSize: 11, color: '#2b1038' }, info: { title: 'Fahrerabrechnung' }, content: L.flatMap(seite), ...abrFuss() };
}
function pdfFirma({ zeilen: L, offen }) {
  const sum = g => L.reduce((a, x) => a + g(x.r), 0), w = firmaSummen(L.map(x => x.r));
  const re = (t, o = {}) => ({ text: t, alignment: 'right', noWrap: true, ...o }), kopf = { bold: true, color: '#ffffff', fillColor: '#2b1038' }, fuss = { bold: true, fillColor: '#f3e6ed' }, rot = c => c < 0 ? '#bd2a1d' : '#14704a';
  const block = (titel, zeilen) => ({ stack: [{ text: titel, bold: true, fontSize: 12, margin: [0, 0, 0, 4] }, { table: { widths: ['*', 'auto'], body: zeilen.map(([t, v, s]) => { const st = s ? fuss : {}; return [{ text: t, ...st }, re(v, st)]; }) }, layout: LINIEN(4) }] });
  return { pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [36, 32, 36, 40], defaultStyle: { font: 'Roboto', fontSize: 10, color: '#2b1038' }, info: { title: 'Firmenabrechnung' },
    content: [{ text: S.firm.name, bold: true, color: '#a3245f', fontSize: 12 }, { text: 'Firmenabrechnung', fontSize: 22, bold: true }, { text: `${wocheText(A.week)}, ${L.length} Fahrer`, fontSize: 12, margin: [0, 0, 0, 12] }, ...abrHinweis(L),
      { columnGap: 24, margin: [0, 0, 0, 16], columns: [
        block('Umsatz der Firma', [['Uber', eur(w.uber)], ['Bolt', eur(w.bolt)], ['myPOS', eur(w.mypos)], ['Privatfahrten', eur(w.privat)], ['Umsatz gesamt', eur(w.umsatz), 1]]),
        block('Geld an die Fahrer', [['Umsatz gesamt', eur(w.umsatz)], ['Bargeld, das die Fahrer schon haben', minus(w.bar)], ['Autopauschalen', minus(w.auto)], ['Prozent-Anteil', minus(w.anteil)], ['Noch an die Fahrer', eur(w.ergebnis), 1]]),
        block('Das bleibt der Firma', [['Autopauschalen', eur(w.auto)], ['Prozent-Anteil', eur(w.anteil)], ['Bleibt der Firma', eur(w.firma), 1]])] },
      { text: 'Alle Fahrer', bold: true, fontSize: 12, margin: [0, 0, 0, 4] },
      { table: { headerRows: 1, dontBreakRows: true, widths: ['*', ...SPALTEN.map(() => 'auto'), 'auto', 'auto'], body: [
        [{ text: 'Fahrer', ...kopf }, ...SPALTEN.map(([t]) => re(t, kopf)), re('Ergebnis', kopf), { text: '', ...kopf }],
        ...L.map(({ f, r }) => [{ text: f.name, bold: true }, ...SPALTEN.map(([, g]) => re(zahl(g(r)))), re(zahl(r.auszahlung), { bold: true, color: rot(r.auszahlung) }), { text: r.auszahlung > 0 ? 'bekommt' : r.auszahlung < 0 ? 'zahlt' : '', color: rot(r.auszahlung) }]),
        [{ text: 'Summe', ...fuss }, ...SPALTEN.map(([, g]) => re(zahl(sum(g)), fuss)), re(zahl(w.ergebnis), fuss), { text: '', ...fuss }]] }, layout: LINIEN(5) },
      { text: `Du zahlst aus: ${eur(w.zahlen)}     Fahrer zahlen dir: ${eur(w.bekommen)}`, bold: true, margin: [0, 10, 0, 4] },
      ...(offen.length ? [{ text: `Nicht enthalten, weil noch keinem Fahrer zugeordnet: ${offen.map(o => `${o.k.name} (${QUELLE[o.q]}) ${eur(kontoBetrag(o))}`).join(', ')}.`, bold: true, color: '#8f4d00', margin: [0, 0, 0, 4] }] : []),
      { text: `In der Tabelle sind Uber, Bolt und Privatfahrten schon ohne das Bargeld der Fahrer. Uber und Bolt nach Abzug der Provision. Maut ${eur(w.maut)} ist im Umsatz schon enthalten. „Bleibt der Firma“ ist vor Kosten wie Auto, Sprit, Versicherung und Steuer.`, fontSize: 9, color: '#6d5a74' }], ...abrFuss() };
}
// L leer: ganze Firma
async function abrPdf(L, b) {
  const t = b.textContent, name = !L ? 'Firmenabrechnung' : L.length > 1 ? 'Fahrerabrechnung_alle' : 'Fahrerabrechnung_' + L[0].f.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-');
  b.disabled = true; b.textContent = 'PDF wird erstellt…';
  try {
    await ladePdf();
    const doc = L ? pdfFahrer(L) : pdfFirma(verteile(A.week)), blob = await new Promise(ok => window.pdfMake.createPdf(doc).getBlob(ok));
    await pdfZeigen(new File([blob], `${name}_${A.week}.pdf`, { type: 'application/pdf' }));
  } catch (e) { console.error(e); toast('PDF konnte nicht erstellt werden. Bist du online?'); }
  if (b.isConnected) { b.disabled = false; b.textContent = t; }
}
