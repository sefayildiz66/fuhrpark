// Demo-Abrechnung: läuft nur in diesem Browser, keine Verbindung zu Bolt, Uber oder zur Datenbank
const FIRMA = 'Taxi AS GmbH', KEY = 'zr-abrechnung-demo-1';
const eur = c => (c / 100).toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, '.') + ' €';
const minus = c => (c > 0 ? '− ' : '') + eur(c);
const tag = (w, n) => { const d = new Date(w + 'T12:00:00'); d.setDate(d.getDate() + n); return d; };
const kurz = d => d.toLocaleDateString('de-AT', { day: 'numeric', month: 'numeric' });
const woche = w => `${kurz(tag(w, 0))} bis ${kurz(tag(w, 6))}${tag(w, 6).getFullYear()}`;
const ART = { privat: 'Private Fahrt', mypos: 'myPOS', ticket: 'Flughafen-Ticket' };
const cent = s => { const t = String(s).trim().replace(/[€\s]/g, ''); const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t; return /^\d+(\.\d{1,2})?$/.test(n) ? Math.round(Number(n) * 100) : NaN; };
const komma = c => (c / 100).toFixed(2).replace('.', ',');

const start = () => ({
  fahrer: structuredClone(FAHRER), bezahlt: {}, nr: EINTRAEGE.length,
  regeln: { privat: 'umsatz', tickets: 'zurueck', provision: 18 },
  eintraege: EINTRAEGE.map(([week, fahrer, art, betrag, t, notiz], i) => ({ id: i, week, fahrer, art, betrag, tag: t, notiz })),
});
let D; try { D = JSON.parse(localStorage.getItem(KEY)) || start(); } catch { D = start(); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch {} };
const V = { tab: 'woche', week: WOCHEN[0], fahrer: null };

function rechne(f, week = V.week) {
  const [uNet, uBar, preis, bBar, maut, tip] = PLATTFORM[week][f.id];
  const uber = { netto: uNet, bar: uBar }, bolt = { fahrpreis: preis, bar: bBar, maut, tip };
  const eintraege = D.eintraege.filter(e => e.week === week && e.fahrer === f.id);
  return { uber, bolt, eintraege, ...abrechnen({ uber, bolt, eintraege, anteil: f.anteil, pauschale: f.pauschale }, D.regeln) };
}
const richtung = c => c > 0 ? 'bekommt' : c < 0 ? 'zahlt an dich' : 'ausgeglichen';
const bez = f => !!D.bezahlt[V.week + f.id];
const ICON = {
  l: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>', r: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  woche: '<svg viewBox="0 0 24 24"><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6"/></svg>', regeln: '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
};

function render(oben = true) {
  if (V.fahrer) viewFahrer(); else {
    $('#app').innerHTML = `<header class="top"><div class="brand">${LOGO}Abrechnung</div><span class="demo">Demo</span></header>${V.tab === 'woche' ? htmlWoche() : htmlRegeln()}
      <nav class="bottom">${[['woche', 'Woche'], ['regeln', 'Regeln']].map(([k, t]) => `<button data-tab="${k}" class="${V.tab === k ? 'on' : ''}" ${V.tab === k ? 'aria-current="page"' : ''}>${ICON[k]}${t}</button>`).join('')}</nav>`;
    $$('[data-tab]').forEach(b => b.onclick = () => { V.tab = b.dataset.tab; render(); });
    V.tab === 'woche' ? bindWoche() : bindRegeln();
  }
  if (oben) scrollTo(0, 0);
}

// ---------- Woche ----------
function htmlWoche() {
  const L = D.fahrer.map(f => ({ f, r: rechne(f) })), i = WOCHEN.indexOf(V.week), sum = g => L.reduce((a, x) => a + g(x.r), 0);
  return `<section class="top2"><div><div class="week"><button id="alt" aria-label="Woche davor" ${i === WOCHEN.length - 1 ? 'disabled' : ''}>${ICON.l}</button><span>${woche(V.week)}</span><button id="neu" aria-label="Woche danach" ${i === 0 ? 'disabled' : ''}>${ICON.r}</button></div>
    <div class="meter"><div class="l">${esc(FIRMA)} behält, vor Kosten</div><div class="v">${eur(sum(r => r.firma))}</div>
      <div class="sub"><span>Du zahlst aus<b>${eur(sum(r => Math.max(r.auszahlung, 0)))}</b></span><span>Du bekommst<b>${eur(sum(r => Math.max(-r.auszahlung, 0)))}</b></span></div></div></div></section>
    <main class="pull"><div class="list">${L.map(({ f, r }) => `<button class="drv" data-f="${f.id}"><span><span class="n">${esc(f.name)}</span><span class="src">Umsatz <span class="num">${eur(r.umsatz)}</span></span></span>
      <span class="r"><b class="num ${r.auszahlung < 0 ? 'bad' : 'ok'}">${eur(Math.abs(r.auszahlung))}</b><span class="src">${bez(f) ? '✓ erledigt' : richtung(r.auszahlung)}</span></span></button>`).join('')}</div>
      <button class="btn block" id="pdf">PDF für alle Fahrer</button>
      <p class="s">Alle Fahrer und Beträge sind erfunden. Tippe auf einen Fahrer, um die Rechnung zu sehen.</p></main>`;
}
function bindWoche() {
  const i = WOCHEN.indexOf(V.week);
  $('#alt').onclick = () => { V.week = WOCHEN[i + 1]; render(); };
  $('#neu').onclick = () => { V.week = WOCHEN[i - 1]; render(); };
  $$('[data-f]').forEach(b => b.onclick = () => { V.fahrer = b.dataset.f; render(); });
  $('#pdf').onclick = e => pdf(D.fahrer, e.currentTarget);
}

// ---------- Fahrer ----------
function viewFahrer() {
  const f = D.fahrer.find(x => x.id === V.fahrer), r = rechne(f), a = r.auszahlung, b = r.bolt;
  const li = (t, s, v, c = '') => `<li class="${c}"><span>${t}${s ? `<span class="src">${s}</span>` : ''}</span><span class="num">${v}</span></li>`;
  const barTeile = [['Uber', r.uber.bar], ['Bolt', b.bar], ...(r.zaehlt ? [['Privat', r.privat]] : [])].filter(x => x[1]).map(x => `${x[0]} ${eur(x[1])}`).join(', ');
  $('#app').innerHTML = `<header class="top"><button class="back" id="back" aria-label="Zurück zur Woche">${ICON.l}</button><div class="who">${esc(f.name)}</div><span class="demo">Demo</span></header>
    <section class="top2"><div><div class="meter"><div class="l">${a > 0 ? 'Du zahlst dem Fahrer' : a < 0 ? 'Der Fahrer zahlt dir' : 'Ausgeglichen'}</div><div class="v">${eur(Math.abs(a))}</div><div class="sub"><span>${woche(V.week)}</span>${bez(f) ? '<span style="color:var(--lamp)">✓ erledigt</span>' : ''}</div></div></div></section>
    <main class="pull">
      <div class="card"><h3>So wird gerechnet</h3><ul class="calc">
        ${li('Uber', 'Nettoverdienst, kommt automatisch', eur(r.uber.netto))}
        ${li('Bolt', 'Nettoverdienst, kommt automatisch', eur(r.boltNet))}
        ${r.zaehlt ? li('Private Fahrten', 'selbst eingetragen', eur(r.privat)) : ''}
        ${li('myPOS', 'selbst eingetragen', eur(r.mypos))}
        ${li('Umsatz', '', eur(r.umsatz), 'sum')}
        ${li(`Anteil Fahrer, ${String(f.anteil).replace('.', ',')} %`, '', eur(r.fahreranteil))}
        ${f.pauschale ? li('Pauschale an die Firma', '', minus(r.pauschale)) : ''}
        ${li('Bargeld beim Fahrer', barTeile, minus(r.bar))}
        ${li('Flughafen-Tickets', D.regeln.tickets === 'zurueck' ? 'bekommt der Fahrer zurück' : 'werden abgezogen', D.regeln.tickets === 'zurueck' ? (r.tickets ? '+ ' : '') + eur(r.tickets) : minus(r.tickets))}
        ${li(a >= 0 ? 'Fahrer bekommt' : 'Fahrer zahlt', '', eur(Math.abs(a)), 'sum')}</ul>
        ${!r.zaehlt && r.privat ? `<p class="s" style="margin:10px 0 0">Private Fahrten (${eur(r.privat)}) gehören ganz dem Fahrer und zählen nicht mit.</p>` : ''}</div>
      <div class="card"><div class="row between" style="margin-bottom:8px"><h3 style="margin:0">Einträge</h3><button class="btn sm pri" id="add">+ Eintrag</button></div>
        ${r.eintraege.length ? [...r.eintraege].sort((x, y) => x.tag - y.tag).map(e => `<div class="ent"><span class="g"><b>${ART[e.art]}</b><span class="src">${tag(V.week, e.tag).toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'numeric' })}${e.notiz ? ' ' + esc(e.notiz) : ''}</span></span><b class="num">${eur(e.betrag)}</b><button class="del" data-del="${e.id}" aria-label="${ART[e.art]} ${eur(e.betrag)} löschen">×</button></div>`).join('') : '<p class="s" style="margin:0">Noch nichts eingetragen. Hier kommen private Fahrten, myPOS und Flughafen-Tickets hinein.</p>'}</div>
      <div class="card"><h3>Bolt im Detail</h3><div class="split"><i style="width:${b.bar / b.fahrpreis * 100}%"></i><i style="flex:1"></i></div>
        <div class="legend"><span>💸 Bar<br><b class="num">${eur(b.bar)}</b></span><span style="text-align:right">💳 Karte und App<br><b class="num">${eur(b.fahrpreis - b.bar)}</b></span></div>
        <ul class="calc" style="margin-top:10px">${li('Fahrpreis', b.maut ? `davon Maut ${eur(b.maut)}` : '', eur(b.fahrpreis))}${li(`Bolt-Provision, ${String(D.regeln.provision).replace('.', ',')} %`, b.maut ? 'ohne Maut gerechnet' : '', minus(b.fahrpreis + b.tip - r.boltNet))}${li('Trinkgeld', '', '+ ' + eur(b.tip))}${li('Bolt netto', '', eur(r.boltNet), 'sum')}</ul></div>
      <button class="btn pri block" id="pdf" style="margin-bottom:10px">PDF für ${esc(f.name.split(' ')[0])}</button>
      <button class="btn block" id="bez">${bez(f) ? 'Doch nicht erledigt' : 'Als erledigt markieren'}</button></main>`;
  $('#back').onclick = () => { V.fahrer = null; render(); };
  $('#add').onclick = () => neuerEintrag(f);
  $$('[data-del]').forEach(x => x.onclick = () => { D.eintraege = D.eintraege.filter(e => e.id !== Number(x.dataset.del)); save(); render(false); toast('Eintrag gelöscht'); });
  $('#bez').onclick = () => { const k = V.week + f.id; D.bezahlt[k] ? delete D.bezahlt[k] : D.bezahlt[k] = 1; save(); render(false); toast(D.bezahlt[k] ? 'Als erledigt markiert' : 'Wieder offen'); };
  $('#pdf').onclick = e => pdf([f], e.currentTarget);
}
function neuerEintrag(f) {
  const m = openModal('Neuer Eintrag', `<form id="ef" autocomplete="off"><fieldset class="seg c3"><legend>Was ist es?</legend>${Object.entries(ART).map(([k, t], i) => `<label><input type="radio" name="art" value="${k}" ${i ? '' : 'checked'}>${t}</label>`).join('')}</fieldset>
    <div class="two"><label class="f">Betrag in €<input name="b" inputmode="decimal" placeholder="0,00" required></label><label class="f">Tag<select name="t">${[0, 1, 2, 3, 4, 5, 6].map(n => `<option value="${n}">${tag(V.week, n).toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'numeric' })}</option>`).join('')}</select></label></div>
    <label class="f">Notiz (freiwillig)<input name="n" maxlength="60"></label><button class="btn pri block" type="submit">Speichern</button><div class="err"></div></form>`);
  onSubmit($('#ef', m), 'Speichert…', async z => {
    const c = cent(z.b.value); if (!(c > 0)) throw new Error('Bitte einen Betrag eingeben, zum Beispiel 45,50');
    D.eintraege.push({ id: D.nr++, week: V.week, fahrer: f.id, art: z.art.value, betrag: c, tag: Number(z.t.value), notiz: z.n.value.trim() });
    save(); closeModal(); render(false); toast('Gespeichert');
  });
}

// ---------- Regeln ----------
function htmlRegeln() {
  const R = D.regeln, seg = (n, leg, o) => `<fieldset class="seg"><legend>${leg}</legend>${o.map(([v, t]) => `<label><input type="radio" name="${n}" value="${v}" ${R[n] === v ? 'checked' : ''}>${t}</label>`).join('')}</fieldset>`;
  return `<main><h2>Regeln</h2><p class="s" style="margin-top:-8px">Ändere etwas und schau unter „Woche“, wie sich die Beträge verändern.</p>
    <div class="card">${seg('privat', 'Private Fahrten', [['umsatz', 'Zählen zum Umsatz'], ['fahrer', 'Gehören ganz dem Fahrer']])}${seg('tickets', 'Flughafen-Tickets', [['zurueck', 'Fahrer bekommt sie zurück'], ['abzug', 'Werden dem Fahrer abgezogen']])}
      <label class="f" style="margin:0">Bolt-Provision in %<input id="prov" inputmode="decimal" value="${String(R.provision).replace('.', ',')}"></label></div>
    <h3>Fahrer</h3><div class="card">${D.fahrer.map((f, i) => `<div class="line"><b>${esc(f.name)}</b><div class="two" style="margin-top:8px"><label class="f">Anteil in %<input data-a="${i}" inputmode="decimal" value="${String(f.anteil).replace('.', ',')}"></label><label class="f">Pauschale/Woche in €<input data-p="${i}" inputmode="decimal" value="${komma(f.pauschale)}"></label></div></div>`).join('')}</div>
    <p class="s">Nur Prozente: Pauschale auf 0 setzen. Nur Pauschale: Anteil auf 100 setzen. Beides zusammen geht auch.</p>
    <button class="btn block" id="reset">Demo zurücksetzen</button></main>`;
}
function bindRegeln() {
  const proz = s => { const n = Number(String(s).trim().replace(',', '.')); return String(s).trim() !== '' && n >= 0 && n <= 100 ? n : NaN; };
  const feld = (el, lesen, setzen, alt) => el.onchange = () => { const v = lesen(el.value); if (Number.isNaN(v)) { el.value = alt(); return toast('Dieser Wert geht nicht'); } setzen(v); save(); el.value = alt(); toast('Gespeichert'); };
  $$('main input[type=radio]').forEach(x => x.onchange = () => { D.regeln[x.name] = x.value; save(); toast('Gespeichert'); });
  feld($('#prov'), proz, v => D.regeln.provision = v, () => String(D.regeln.provision).replace('.', ','));
  $$('[data-a]').forEach(x => { const f = D.fahrer[x.dataset.a]; feld(x, proz, v => f.anteil = v, () => String(f.anteil).replace('.', ',')); });
  $$('[data-p]').forEach(x => { const f = D.fahrer[x.dataset.p]; feld(x, cent, v => f.pauschale = v, () => komma(f.pauschale)); });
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
      { table: { widths: ['*', 'auto'], body: [z('Uber netto', eur(r.uber.netto)), z('Bolt netto', eur(r.boltNet)), ...(r.zaehlt ? [z('Private Fahrten', eur(r.privat))] : []), z('myPOS', eur(r.mypos)), z('Umsatz', eur(r.umsatz), S),
        z(`Anteil Fahrer, ${String(f.anteil).replace('.', ',')} %`, eur(r.fahreranteil)), ...(f.pauschale ? [z('Pauschale an die Firma', minus(r.pauschale))] : []),
        z('Bargeld beim Fahrer', minus(r.bar)), z(D.regeln.tickets === 'zurueck' ? 'Flughafen-Tickets, zurück an den Fahrer' : 'Flughafen-Tickets', D.regeln.tickets === 'zurueck' ? eur(r.tickets) : minus(r.tickets)),
        z(a >= 0 ? 'Auszahlung an den Fahrer' : 'Fahrer zahlt an die Firma', eur(Math.abs(a)), { bold: true, fontSize: 14, fillColor: '#2b1038', color: '#ffffff' })] },
        layout: { hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#dccad6', paddingTop: () => 7, paddingBottom: () => 7, paddingLeft: () => 8, paddingRight: () => 8 } },
      ...(r.eintraege.length ? [{ text: 'Einträge', bold: true, fontSize: 13, margin: [0, 18, 0, 4] }, { table: { widths: ['auto', 'auto', '*', 'auto'], body: [...r.eintraege].sort((x, y) => x.tag - y.tag).map(e => [kurz(tag(V.week, e.tag)), ART[e.art], e.notiz || '', { text: eur(e.betrag), alignment: 'right' }]) }, layout: 'lightHorizontalLines' }] : []),
      { columns: [{ text: 'Datum, Unterschrift Fahrer' }, { text: 'Datum, Unterschrift Firma' }], columnGap: 30, margin: [0, 60, 0, 0], color: '#6d5a74' }];
  };
  return { pageSize: 'A4', pageMargins: [44, 44, 44, 50], defaultStyle: { font: 'Roboto', fontSize: 11, color: '#2b1038' }, info: { title: 'Fahrerabrechnung Demo' }, content: liste.flatMap(seite),
    footer: () => ({ text: 'Demo mit erfundenen Zahlen', alignment: 'center', color: '#6d5a74', fontSize: 9 }) };
}
async function pdf(liste, b) {
  const t = b.textContent; b.disabled = true; b.textContent = 'PDF wird erstellt…';
  try {
    await ladePdf();
    const blob = await new Promise(ok => window.pdfMake.createPdf(pdfDoc(liste)).getBlob(ok));
    const file = new File([blob], `Demo-Abrechnung_${liste.length > 1 ? 'alle' : liste[0].id}_${V.week}.pdf`, { type: 'application/pdf' });
    const url = URL.createObjectURL(file), laden = () => { const l = Object.assign(document.createElement('a'), { href: url, download: file.name }); document.body.append(l); l.click(); l.remove(); };
    const handy = matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] });
    if (!handy) laden();
    else {
      const m = openModal('PDF ist fertig', '<button class="btn pri block" id="tei">Öffnen oder teilen</button>');
      $('#tei', m).onclick = async () => { try { await navigator.share({ files: [file] }); closeModal(); } catch (e) { if (e.name !== 'AbortError') laden(); } };
    }
  } catch { toast('PDF konnte nicht erstellt werden. Bist du online?'); }
  if (b.isConnected) { b.disabled = false; b.textContent = t; }
}
render();
