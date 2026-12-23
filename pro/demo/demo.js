// Demo-Abrechnung: läuft nur in diesem Browser, keine Verbindung zu Bolt, Uber oder zur Datenbank
const FIRMA = 'Taxi AS GmbH', KEY = 'zr-abrechnung-demo-2', PROVISION = 18;
const eur = c => (c / 100).toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, '.') + ' €';
const plus = c => (c > 0 ? '+ ' : '') + eur(c);
const minus = c => (c > 0 ? '− ' : '') + eur(c);
const tag = (w, n) => { const d = new Date(w + 'T12:00:00'); d.setDate(d.getDate() + n); return d; };
const kurz = d => d.toLocaleDateString('de-AT', { day: 'numeric', month: 'numeric' });
const woche = w => `${kurz(tag(w, 0))} bis ${kurz(tag(w, 6))}${tag(w, 6).getFullYear()}`;
const QUELLE = { uber: 'Uber', bolt: 'Bolt', mypos: 'myPOS', pauschal: 'Privatfahrten' };
const proz = n => String(n).replace('.', ',') + ' %';
const voll = c => c % 100 ? eur(c) : (c / 100).toLocaleString('de-AT').replace(/\s/g, '.') + ' €';
const prozText = f => `${proz(f.prozent)} vom Umsatz über ${voll(f.grenze)}`;
const prozInfo = (f, r) => `${f.quellen.map(k => QUELLE[k]).join(' + ')}: ${eur(r.basis)}, ` + (r.ueber ? `darüber ${eur(r.ueber)}` : 'Grenze nicht erreicht');
const ART = { mypos: 'myPOS', pauschal: 'Privatfahrt' };
const cent = s => { const t = String(s).trim().replace(/[€\s]/g, ''); const n = t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t; return /^\d+(\.\d{1,2})?$/.test(n) ? Math.round(Number(n) * 100) : NaN; };
const komma = c => (c / 100).toFixed(2).replace('.', ',');

const start = () => ({
  fahrer: structuredClone(FAHRER), bezahlt: {}, nr: EINTRAEGE.length,
  eintraege: EINTRAEGE.map(([week, fahrer, art, betrag, notiz, kasse], i) => ({ id: i, week, fahrer, art, betrag, notiz, kasse })),
});
let D; try { D = JSON.parse(localStorage.getItem(KEY)) || start(); } catch { D = start(); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch {} };
// Flughafen-Tickets gibt es nicht mehr
D.eintraege = D.eintraege.filter(e => ART[e.art]);
// Ältere gespeicherte Demo ohne Prozent-Regel ergänzen
D.fahrer.forEach(f => { if (!f.quellen) { const n = FAHRER.find(x => x.id === f.id); f.grenze = n.grenze; f.prozent = n.prozent; f.quellen = [...n.quellen]; } });
const V = { tab: 'woche', week: WOCHEN[0], fahrer: null };

function rechne(f, week = V.week) {
  const [uNet, uBar, preis, bBar, maut, tip, uMaut] = PLATTFORM[week][f.id];
  const uber = { netto: uNet, bar: uBar, maut: uMaut }, bolt = { fahrpreis: preis, bar: bBar, maut, tip };
  const eintraege = D.eintraege.filter(e => e.week === week && e.fahrer === f.id);
  return { uber, bolt, eintraege, ...abrechnen({ uber, bolt, eintraege, auto: f.auto, grenze: f.grenze, prozent: f.prozent, quellen: f.quellen }, PROVISION) };
}
const richtung = c => c > 0 ? 'bekommt' : c < 0 ? 'zahlt dir' : 'ausgeglichen';
const bez = f => !!D.bezahlt[V.week + f.id];
const ICON = {
  l: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>', r: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  woche: '<svg viewBox="0 0 24 24"><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6"/></svg>', regeln: '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
};

function render(oben = true) {
  const quer = oben ? 0 : $('.tab')?.scrollLeft || 0; // Tabelle bleibt nach dem Eintragen dort, wo sie war
  if (V.fahrer) viewFahrer(); else {
    $('#app').innerHTML = `<header class="top"><div class="brand">${LOGO}Abrechnung</div><span class="demo">Demo</span></header>${V.tab === 'woche' ? htmlWoche() : htmlRegeln()}
      <nav class="bottom">${[['woche', 'Woche'], ['regeln', 'Einstellungen']].map(([k, t]) => `<button data-tab="${k}" class="${V.tab === k ? 'on' : ''}" ${V.tab === k ? 'aria-current="page"' : ''}>${ICON[k]}${t}</button>`).join('')}</nav>`;
    $$('[data-tab]').forEach(b => b.onclick = () => { V.tab = b.dataset.tab; render(); });
    V.tab === 'woche' ? bindWoche() : bindRegeln();
  }
  if (oben) scrollTo(0, 0); else if ($('.tab')) $('.tab').scrollLeft = quer;
}

// ---------- Woche ----------
const zahl = c => c ? eur(c).replace(' €', '') : '–';
const SPALTEN = [['Uber', r => r.uberErg], ['Bolt', r => r.boltErg], ['Maut', r => r.maut, 'maut'], ['myPOS', r => r.mypos, '', 'mypos'], ['Privat', r => r.pauschal, '', 'pauschal'], ['Zusammen', r => r.zusammen, 'zus'], ['Auto', r => -r.auto], ['Prozent', r => -r.anteil]];
function tabelle(L, sum) {
  const sp = (f, wer) => SPALTEN.map(([, g, c, art]) => art && wer ? `<td class="ein"><button type="button" data-ein="${art}" data-wer="${wer.id}" aria-label="${ART[art]} für ${esc(wer.name)} eintragen">${f(g) ? zahl(f(g)) : '+'}</button></td>` : `<td class="${c || ''}">${zahl(f(g))}</td>`).join(''), farbe = c => c < 0 ? 'bad' : 'ok';
  return `<div class="tab" tabindex="0" role="region" aria-label="Abrechnung als Tabelle"><table><thead><tr><th scope="col">Fahrer</th>${SPALTEN.map(([t, , c]) => `<th scope="col" class="${c || ''}">${t}</th>`).join('')}<th scope="col">Ergebnis</th></tr></thead>
    <tbody>${L.map(({ f, r }) => `<tr class="drv" data-f="${f.id}"><th scope="row"><button type="button">${esc(f.name)}</button>${bez(f) ? '<small>✓ erledigt</small>' : ''}</th>${sp(g => g(r), f)}<td class="${farbe(r.auszahlung)}">${zahl(r.auszahlung)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">Summe</th>${sp(sum)}<td class="${farbe(sum(r => r.auszahlung))}">${zahl(sum(r => r.auszahlung))}</td></tr></tfoot></table></div>
    <p class="s">Tippe beim Fahrer auf <b>myPOS</b> oder <b>Privat</b>, um einen Betrag einzutragen. Alles wird automatisch zusammengerechnet. Beträge in Euro, Uber und Bolt schon ohne Bargeld. Die Maut steckt schon in Uber und Bolt. Für mehr Spalten nach links wischen.</p>`;
}
function htmlWoche() {
  const L = D.fahrer.map(f => ({ f, r: rechne(f) })), i = WOCHEN.indexOf(V.week), sum = g => L.reduce((a, x) => a + g(x.r), 0);
  return `<section class="top2"><div><div class="week"><button id="alt" aria-label="Woche davor" ${i === WOCHEN.length - 1 ? 'disabled' : ''}>${ICON.l}</button><span>${woche(V.week)}</span><button id="neu" aria-label="Woche danach" ${i === 0 ? 'disabled' : ''}>${ICON.r}</button></div>
    <div class="meter"><div class="l">Du zahlst den Fahrern</div><div class="v">${eur(sum(r => Math.max(r.auszahlung, 0)))}</div>
      <div class="sub"><span>Fahrer zahlen dir<b>${eur(sum(r => Math.max(-r.auszahlung, 0)))}</b></span><span>Autopauschalen<b>${eur(sum(r => r.auto))}</b></span><span>Dein Anteil in Prozent<b>${eur(sum(r => r.anteil))}</b></span></div></div></div></section>
    <main class="pull">${tabelle(L, sum)}
      <button class="btn pri block" id="pdf-firma" style="margin-bottom:10px">PDF ganze Firma</button>
      <button class="btn block" id="pdf">PDF einzeln für jeden Fahrer</button>
      <p class="s">Alle Fahrer und Beträge sind erfunden. Tippe auf einen Fahrer, um die Rechnung zu sehen.</p></main>`;
}
function bindWoche() {
  const i = WOCHEN.indexOf(V.week);
  $('#alt').onclick = () => { V.week = WOCHEN[i + 1]; render(); };
  $('#neu').onclick = () => { V.week = WOCHEN[i - 1]; render(); };
  $$('[data-f]').forEach(b => b.onclick = () => { V.fahrer = b.dataset.f; render(); });
  $$('[data-ein]').forEach(b => b.onclick = e => { e.stopPropagation(); neuerEintrag(D.fahrer.find(f => f.id === b.dataset.wer), b.dataset.ein); });
  $('#pdf').onclick = e => pdf(D.fahrer, e.currentTarget);
  $('#pdf-firma').onclick = e => pdf(null, e.currentTarget);
}

// ---------- Fahrer ----------
function viewFahrer() {
  const f = D.fahrer.find(x => x.id === V.fahrer), r = rechne(f), a = r.auszahlung, b = r.bolt;
  const li = (t, s, v, c = '') => `<li class="${c}"><span>${t}${s ? `<span class="src">${s}</span>` : ''}</span><span class="num">${v}</span></li>`;
  $('#app').innerHTML = `<header class="top"><button class="back" id="back" aria-label="Zurück zur Woche">${ICON.l}</button><div class="who">${esc(f.name)}</div><span class="demo">Demo</span></header>
    <section class="top2"><div><div class="meter"><div class="l">${a > 0 ? 'Du zahlst dem Fahrer' : a < 0 ? 'Der Fahrer zahlt dir' : 'Ausgeglichen'}</div><div class="v">${eur(Math.abs(a))}</div><div class="sub"><span>${woche(V.week)}</span>${bez(f) ? '<span style="color:var(--lamp)">✓ erledigt</span>' : ''}</div></div></div></section>
    <main class="pull">
      <div class="card"><h3>So wird gerechnet</h3><ul class="calc">
        ${li('Uber Netto-Umsatz', 'kommt automatisch', eur(r.uber.netto))}${li('💸 Bar bei Uber', '', minus(r.uber.bar), 'neben')}${li('Uber Ergebnis', '', eur(r.uberErg), 'erg')}
        ${li('Bolt Netto-Umsatz', 'kommt automatisch', eur(r.boltNet))}${li('💸 Bar bei Bolt', '', minus(b.bar), 'neben')}${li('Bolt Ergebnis', '', eur(r.boltErg), 'erg')}
        ${li('myPOS', '', plus(r.mypos))}${li('Privatfahrten', '', plus(r.pauschal))}
        ${li('Zusammen', '', eur(r.zusammen), 'sum')}${li('🚕 Autopauschale', '', minus(r.auto))}${f.prozent ? li(prozText(f), prozInfo(f, r), minus(r.anteil)) : ''}${li(a >= 0 ? 'Fahrer bekommt' : 'Fahrer zahlt', '', eur(Math.abs(a)), 'sum')}</ul>
        ${r.pauschalBar ? `<p class="s" style="margin:10px 0 0">${eur(r.pauschalBar)} aus Privatfahrten hat der Fahrer selbst bar kassiert. Das Geld hat er schon, deshalb wird es nicht dazugerechnet.</p>` : ''}</div>
      <div class="card"><h3>Mautgebühren</h3><ul class="calc">${li('Uber', '', eur(r.mautUber))}${li('Bolt', '', eur(r.mautBolt))}${li('Maut gesamt', '', eur(r.maut), 'sum')}${li('Davon die Hälfte', '', eur(Math.round(r.maut / 2)))}</ul>
        <p class="s" style="margin:8px 0 0">Schon im Netto-Umsatz enthalten, wird nicht noch einmal dazugerechnet.</p></div>
      <div class="card"><div class="row between" style="margin-bottom:8px"><h3 style="margin:0">Einträge</h3><button class="btn sm pri" id="add">+ Eintrag</button></div>
        ${r.eintraege.length ? r.eintraege.map(zeile).join('') : '<p class="s" style="margin:0">Noch nichts eingetragen. Hier kommen myPOS und Privatfahrten hinein.</p>'}</div>
      <div class="card"><h3>Bolt im Detail</h3><div class="split"><i style="width:${b.bar / b.fahrpreis * 100}%"></i><i style="flex:1"></i></div>
        <div class="legend"><span>💸 Bar<br><b class="num">${eur(b.bar)}</b></span><span style="text-align:right">💳 Karte und App<br><b class="num">${eur(b.fahrpreis - b.bar)}</b></span></div>
        <ul class="calc" style="margin-top:10px">${li('Fahrpreis', b.maut ? `davon Maut ${eur(b.maut)}` : '', eur(b.fahrpreis))}${li(`Bolt-Provision, ${PROVISION} %`, b.maut ? 'ohne Maut gerechnet' : '', minus(b.fahrpreis + b.tip - r.boltNet))}${li('Trinkgeld', '', '+ ' + eur(b.tip))}${li('Bolt netto', '', eur(r.boltNet), 'sum')}</ul></div>
      <button class="btn pri block" id="pdf" style="margin-bottom:10px">PDF für ${esc(f.name.split(' ')[0])}</button>
      <button class="btn block" id="bez">${bez(f) ? 'Doch nicht erledigt' : 'Als erledigt markieren'}</button></main>`;
  $('#back').onclick = () => { V.fahrer = null; render(); };
  $('#add').onclick = () => neuerEintrag(f);
  $$('[data-del]').forEach(x => x.onclick = () => { loesche(x.dataset.del); render(false); });
  $('#bez').onclick = () => { const k = V.week + f.id; D.bezahlt[k] ? delete D.bezahlt[k] : D.bezahlt[k] = 1; save(); render(false); toast(D.bezahlt[k] ? 'Als erledigt markiert' : 'Wieder offen'); };
  $('#pdf').onclick = e => pdf([f], e.currentTarget);
}
const zeile = e => `<div class="ent"><span class="g"><b>${ART[e.art]}</b><span class="src">${[esc(e.notiz || ''), e.kasse === 'fahrer' ? 'vom Fahrer bar kassiert' : ''].filter(Boolean).join('<br>')}</span></span><b class="num">${eur(e.betrag)}</b><button type="button" class="del" data-del="${e.id}" aria-label="${ART[e.art]} ${eur(e.betrag)} löschen">×</button></div>`;
const loesche = id => { D.eintraege = D.eintraege.filter(e => e.id !== Number(id)); save(); toast('Eintrag gelöscht'); };
// art gesetzt: direkt aus der Tabelle, sonst mit Auswahl
function neuerEintrag(f, art) {
  const m = openModal(art ? `${ART[art]} für ${f.name}` : 'Neuer Eintrag', `<form id="ef" autocomplete="off">${art ? `<input type="hidden" name="art" value="${art}">` : `<fieldset class="seg c2"><legend>Was ist es?</legend>${Object.entries(ART).map(([k, t], i) => `<label><input type="radio" name="art" value="${k}" ${i ? '' : 'checked'}>${t}</label>`).join('')}</fieldset>`}
    <label class="f">Woche<select name="w">${WOCHEN.map(w => `<option value="${w}" ${w === V.week ? 'selected' : ''}>${woche(w)}</option>`).join('')}</select></label>
    <label class="f">Betrag in €<input name="b" inputmode="decimal" placeholder="0,00" required></label>
    <fieldset class="seg c2" id="kasse" ${art === 'pauschal' ? '' : 'hidden'}><legend>Wer hat das Geld bekommen?</legend><label><input type="radio" name="kasse" value="firma" checked>Die Firma</label><label><input type="radio" name="kasse" value="fahrer">Der Fahrer, bar</label></fieldset>
    <label class="f">Notiz (freiwillig)<input name="n" maxlength="60"></label><button class="btn pri block" type="submit">Speichern</button><div class="err"></div></form>
    <div id="da"></div>`);
  $$('[name=art][type=radio]', m).forEach(x => x.onchange = () => { $('#kasse', m).hidden = x.value !== 'pauschal'; });
const schon = () => {
    const da = art ? D.eintraege.filter(e => e.week === $('[name=w]', m).value && e.fahrer === f.id && e.art === art) : [];
    $('#da', m).innerHTML = da.length ? `<h3 style="margin:20px 0 4px">Schon eingetragen</h3>${da.map(zeile).join('')}` : '';
    $$('[data-del]', m).forEach(x => x.onclick = () => { loesche(x.dataset.del); render(false); schon(); });
  };
  $('[name=w]', m).onchange = schon; schon();
  if (art) $('[name=b]', m).focus();
  onSubmit($('#ef', m), 'Speichert…', async z => {
    const c = cent(z.b.value); if (!(c > 0)) throw new Error('Bitte einen Betrag eingeben, zum Beispiel 45,50');
    D.eintraege.push({ id: D.nr++, week: z.w.value, fahrer: f.id, art: z.art.value, betrag: c, notiz: z.n.value.trim(), kasse: z.art.value === 'pauschal' ? z.kasse.value : undefined });
    save(); closeModal(); render(false); toast(z.w.value === V.week ? 'Gespeichert' : `Gespeichert für ${woche(z.w.value)}`);
  });
}

// ---------- Einstellungen ----------
function htmlRegeln() {
  return `<main><h2>Einstellungen</h2><p class="s">Tippe auf einen Fahrer, um Autopauschale und Prozent zu ändern.</p>
    <div class="card">${D.fahrer.map(f => `<button class="regel" data-r="${f.id}"><span><b>${esc(f.name)}</b><span class="src">Autopauschale ${voll(f.auto)}<br>${f.prozent ? prozText(f) : 'ohne Prozent'}</span></span><span class="aend">Ändern</span></button>`).join('')}</div>
    <button class="btn block" id="reset">Demo zurücksetzen</button></main>`;
}
function regelForm(f) {
  const an = f.prozent > 0;
  const m = openModal(f.name, `<form id="rf" autocomplete="off"><label class="f">Autopauschale pro Woche in €<input name="auto" inputmode="decimal" value="${komma(f.auto)}" required></label>
    <label class="chk"><input type="checkbox" name="an" ${an ? 'checked' : ''}> <b>Prozent ab einer Umsatzgrenze</b></label>
    <div id="pz"><div class="two"><label class="f">Ab wie viel €?<input name="grenze" inputmode="decimal" value="${komma(an ? f.grenze : 120000)}"></label><label class="f">Wie viel Prozent?<input name="prozent" inputmode="decimal" value="${String(an ? f.prozent : 10).replace('.', ',')}"></label></div>
      <fieldset class="qu"><legend>Welcher Umsatz zählt?</legend>${Object.entries(QUELLE).map(([k, t]) => `<label class="chk"><input type="checkbox" name="q" value="${k}" ${f.quellen.includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}</fieldset><p class="s" id="bsp" aria-live="polite"></p></div>
    <button class="btn pri block" type="submit">Speichern</button><div class="err"></div></form>`), z = $('#rf', m);
  const lies = () => { const p = Number(z.prozent.value.trim().replace(',', '.')); return { auto: cent(z.auto.value), grenze: cent(z.grenze.value), prozent: p > 0 && p <= 100 ? Math.round(p * 100) / 100 : NaN, quellen: $$('[name=q]:checked', z).map(i => i.value) }; };
  const zeig = () => { const w = lies(); $('#pz', m).hidden = !z.an.checked; $('#bsp', m).textContent = w.grenze >= 0 && w.prozent > 0 ? `Beispiel: Bei ${voll(w.grenze + 30000)} Umsatz sind ${voll(30000)} über der Grenze. Davon ${proz(w.prozent)} sind ${eur(Math.round(300 * w.prozent))} für dich.` : ''; };
  z.oninput = zeig; zeig();
  onSubmit(z, 'Speichert…', async () => {
    const w = lies(); if (Number.isNaN(w.auto)) throw new Error('Bitte die Autopauschale prüfen');
    if (z.an.checked) {
      if (Number.isNaN(w.grenze)) throw new Error('Bitte die Umsatzgrenze prüfen');
      if (Number.isNaN(w.prozent)) throw new Error('Bitte den Prozentsatz prüfen, zum Beispiel 10');
      if (!w.quellen.length) throw new Error('Bitte mindestens einen Umsatz auswählen');
      Object.assign(f, w);
    } else Object.assign(f, { auto: w.auto, grenze: 0, prozent: 0 });
    save(); closeModal(); render(false); toast('Gespeichert');
  });
}
function bindRegeln() {
  $$('[data-r]').forEach(b => b.onclick = () => regelForm(D.fahrer.find(f => f.id === b.dataset.r)));
  $('#reset').onclick = () => { if (!confirm('Alle Änderungen in der Demo löschen?')) return; D = start(); save(); V.week = WOCHEN[0]; V.tab = 'woche'; render(); toast('Demo zurückgesetzt'); };
}

// ---------- PDF ----------
let libs;
const ladePdf = () => libs ||= (async () => {
  const load = (file, integrity) => new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src: 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/' + file, integrity, crossOrigin: 'anonymous', onload: ok, onerror: no })));
  await load('pdfmake.min.js', 'sha384-G23ofMOEI98f9UnroUBjDi6Ll55Y5E6bOX4VAMJo0nIbuQRIxzn0g4athUOb58zs');
  await load('vfs_fonts.js', 'sha384-pv+tpy6KGI5sKXJDf7oGPdvyVNKYXfAmDYpZ3r3PNP0d13PJQ6YMiiAEndd5sU15');
})().catch(e => { libs = null; throw e; });
function pdfDoc(liste) {
  const seite = (f, i) => {
    const r = rechne(f), a = r.auszahlung, z = (t, v, o = {}) => [{ text: t, ...o }, { text: v, alignment: 'right', ...o }], S = { bold: true, fillColor: '#f3e6ed' };
    return [{ text: FIRMA, bold: true, color: '#a3245f', fontSize: 12, pageBreak: i ? 'before' : undefined }, { text: 'Fahrerabrechnung', fontSize: 24, bold: true, margin: [0, 2, 0, 2] },
      { text: `${f.name}, ${woche(V.week)}`, fontSize: 13, margin: [0, 0, 0, 14] },
      { table: { widths: ['*', 'auto'], body: [z('Uber Netto-Umsatz', eur(r.uber.netto)), z('Bar bei Uber', minus(r.uber.bar)), z('Uber Ergebnis', eur(r.uberErg), S),
        z('Bolt Netto-Umsatz', eur(r.boltNet)), z('Bar bei Bolt', minus(r.bolt.bar)), z('Bolt Ergebnis', eur(r.boltErg), S),
        z('myPOS', plus(r.mypos)), z('Privatfahrten', plus(r.pauschal)), z('Zusammen', eur(r.zusammen), S), z('Autopauschale', minus(r.auto)), ...(f.prozent ? [z(`${prozText(f)}\n${prozInfo(f, r)}`, minus(r.anteil))] : []),
        z(a >= 0 ? 'Auszahlung an den Fahrer' : 'Fahrer zahlt an die Firma', eur(Math.abs(a)), { bold: true, fontSize: 14, fillColor: '#2b1038', color: '#ffffff' })] },
        layout: { hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#dccad6', paddingTop: () => 7, paddingBottom: () => 7, paddingLeft: () => 8, paddingRight: () => 8 } },
      { text: `Mautgebühren gesamt: ${eur(r.maut)} (Uber ${eur(r.mautUber)}, Bolt ${eur(r.mautBolt)}). Im Netto-Umsatz schon enthalten.`, margin: [8, 12, 0, 0] },
      ...(r.eintraege.length ? [{ text: 'Einträge', bold: true, fontSize: 13, margin: [0, 18, 0, 4] }, { table: { widths: ['auto', '*', 'auto'], body: r.eintraege.map(e => [ART[e.art], [e.notiz, e.kasse === 'fahrer' && 'vom Fahrer bar kassiert'].filter(Boolean).join(', '), { text: eur(e.betrag), alignment: 'right' }]) }, layout: 'lightHorizontalLines' }] : []),
      { columns: [{ text: 'Datum, Unterschrift Fahrer' }, { text: 'Datum, Unterschrift Firma' }], columnGap: 30, margin: [0, 60, 0, 0], color: '#6d5a74' }];
  };
  return { pageSize: 'A4', pageMargins: [44, 44, 44, 50], defaultStyle: { font: 'Roboto', fontSize: 11, color: '#2b1038' }, info: { title: 'Fahrerabrechnung Demo' }, content: liste.flatMap(seite),
    footer: () => ({ text: 'Demo mit erfundenen Zahlen', alignment: 'center', color: '#6d5a74', fontSize: 9 }) };
}
// Ganze Firma: Summen und alle Fahrer auf einem Blatt
function pdfFirma() {
  const L = D.fahrer.map(f => ({ f, r: rechne(f) })), sum = g => L.reduce((a, x) => a + g(x.r), 0), w = firmaSummen(L.map(x => x.r));
  const re = (t, o = {}) => ({ text: t, alignment: 'right', noWrap: true, ...o }), kopf = { bold: true, color: '#ffffff', fillColor: '#2b1038' }, fuss = { bold: true, fillColor: '#f3e6ed' }, farbe = c => c < 0 ? '#bd2a1d' : '#14704a';
  const block = (titel, zeilen) => ({ stack: [{ text: titel, bold: true, fontSize: 12, margin: [0, 0, 0, 4] }, { table: { widths: ['*', 'auto'], body: zeilen.map(([t, v, s]) => { const st = s ? fuss : {}; return [{ text: t, ...st }, re(v, st)]; }) }, layout: linien(4) }] });
  const linien = h => ({ hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#dccad6', paddingTop: () => h, paddingBottom: () => h, paddingLeft: () => 6, paddingRight: () => 6 });
  return { pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [36, 32, 36, 40], defaultStyle: { font: 'Roboto', fontSize: 10, color: '#2b1038' }, info: { title: 'Firmenabrechnung Demo' },
    content: [{ text: FIRMA, bold: true, color: '#a3245f', fontSize: 12 }, { text: 'Firmenabrechnung', fontSize: 22, bold: true }, { text: `${woche(V.week)}, ${L.length} Fahrer`, fontSize: 12, margin: [0, 0, 0, 12] },
      { columnGap: 24, margin: [0, 0, 0, 16], columns: [
        block('Umsatz der Firma', [['Uber', eur(w.uber)], ['Bolt', eur(w.bolt)], ['myPOS', eur(w.mypos)], ['Privatfahrten', eur(w.privat)], ['Umsatz gesamt', eur(w.umsatz), 1]]),
        block('Geld an die Fahrer', [['Umsatz gesamt', eur(w.umsatz)], ['Bargeld, das die Fahrer schon haben', minus(w.bar)], ['Autopauschalen', minus(w.auto)], ['Prozent-Anteil', minus(w.anteil)], ['Noch an die Fahrer', eur(w.ergebnis), 1]]),
        block('Das bleibt der Firma', [['Autopauschalen', eur(w.auto)], ['Prozent-Anteil', eur(w.anteil)], ['Bleibt der Firma', eur(w.firma), 1]])] },
      { text: 'Alle Fahrer', bold: true, fontSize: 12, margin: [0, 0, 0, 4] },
      { table: { headerRows: 1, dontBreakRows: true, widths: ['*', ...SPALTEN.map(() => 'auto'), 'auto', 'auto'], body: [
        [{ text: 'Fahrer', ...kopf }, ...SPALTEN.map(([t]) => re(t, kopf)), re('Ergebnis', kopf), { text: '', ...kopf }],
        ...L.map(({ f, r }) => [{ text: f.name, bold: true }, ...SPALTEN.map(([, g]) => re(zahl(g(r)))), re(zahl(r.auszahlung), { bold: true, color: farbe(r.auszahlung) }), { text: r.auszahlung > 0 ? 'bekommt' : r.auszahlung < 0 ? 'zahlt' : '', color: farbe(r.auszahlung) }]),
        [{ text: 'Summe', ...fuss }, ...SPALTEN.map(([, g]) => re(zahl(sum(g)), fuss)), re(zahl(w.ergebnis), fuss), { text: '', ...fuss }]] }, layout: linien(5) },
      { text: `Du zahlst aus: ${eur(w.zahlen)}     Fahrer zahlen dir: ${eur(w.bekommen)}`, bold: true, margin: [0, 10, 0, 4] },
      { text: `In der Tabelle sind Uber, Bolt und Privatfahrten schon ohne das Bargeld der Fahrer. Uber und Bolt nach Abzug der Provision. Maut ${eur(w.maut)} ist im Umsatz schon enthalten. „Bleibt der Firma“ ist vor Kosten wie Auto, Sprit, Versicherung und Steuer.`, fontSize: 9, color: '#6d5a74' }],
    footer: () => ({ text: 'Demo mit erfundenen Zahlen', alignment: 'center', color: '#6d5a74', fontSize: 9 }) };
}
// liste leer: ganze Firma
async function pdf(liste, b) {
  const t = b.textContent; b.disabled = true; b.textContent = 'PDF wird erstellt…';
  try {
    await ladePdf();
    const blob = await new Promise(ok => window.pdfMake.createPdf(liste ? pdfDoc(liste) : pdfFirma()).getBlob(ok));
    const file = new File([blob], `Demo-${liste ? 'Abrechnung' : 'Firmenabrechnung'}_${!liste ? '' : (liste.length > 1 ? 'alle' : liste[0].id) + '_'}${V.week}.pdf`, { type: 'application/pdf' });
    await pdfZeigen(file);
  } catch { toast('PDF konnte nicht erstellt werden. Bist du online?'); }
  if (b.isConnected) { b.disabled = false; b.textContent = t; }
}
render();
