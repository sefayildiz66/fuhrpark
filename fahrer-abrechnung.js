// Fahrerabrechnung: aus den Wochenberichten (Uber, Bolt, 40100, myPOS) wird pro Fahrer die Auszahlung berechnet. Beträge in Cent.
const ABR_ART = { pauschal: 'Pauschalfahrt', ticket: 'Flughafen-Ticket', mypos: 'myPOS', '40100': 'Taxi 40100', abzug: 'Abzug' };
const ABR_QUELLE = { uber: 'Uber', bolt: 'Bolt', '40100': 'Taxi 40100', mypos: 'myPOS', pauschal: 'Pauschalfahrten' };
// Eigene Reihenfolge: JavaScript würde den Schlüssel 40100 sonst immer an den Anfang stellen
const ABR_ART_LISTE = ['pauschal', 'ticket', 'mypos', '40100', 'abzug'], ABR_QUELLE_LISTE = ['uber', 'bolt', '40100', 'mypos', 'pauschal'];
const ABR_NULL = { auto: 0, grenze: 0, prozent: 0, quellen: ['uber', 'bolt'] };

// uber.umsatz ist vor Bargeld, uber.netto danach. bolt.netto ist vor Bargeld.
function abrRechne(q, eintraege, regel) {
  const sum = (art, kasse) => eintraege.filter(e => e.art === art && (!kasse || e.kasse === kasse)).reduce((a, e) => a + e.betrag, 0);
  const uberErg = q.uber.netto, boltErg = q.bolt.netto - q.bolt.bar, t40100 = q.t40100 + sum('40100'), mypos = q.mypos + sum('mypos');
  const pauschal = sum('pauschal', 'firma'), pauschalBar = sum('pauschal', 'fahrer'), tickets = sum('ticket'), abzug = sum('abzug');
  const zusammen = uberErg + boltErg + t40100 + mypos + pauschal + tickets - abzug;
  const umsatz = { uber: q.uber.umsatz, bolt: q.bolt.netto, '40100': t40100, mypos, pauschal: pauschal + pauschalBar };
  const basis = regel.quellen.reduce((a, k) => a + umsatz[k], 0), ueber = regel.prozent > 0 ? Math.max(0, basis - regel.grenze) : 0;
  const anteil = Math.round(ueber * regel.prozent / 100);
  return { uberUmsatz: q.uber.umsatz, uberBar: q.uber.umsatz - q.uber.netto, uberErg, boltNetto: q.bolt.netto, boltBar: q.bolt.bar, boltErg, t40100, mypos, pauschal, pauschalBar, tickets, abzug,
    zusammen, auto: regel.auto, basis, ueber, anteil, auszahlung: zusammen - regel.auto - anteil, regel };
}
const abrFold = s => String(s || '').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/Đ/g, 'D').replace(/Ł/g, 'L').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'SS').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
const abrZiffern = s => String(s || '').replace(/\D/g, '');

// Von Hand gesetzte Zuordnung: die für diese Woche geht vor der dauerhaften
const abrFest = (zuordnung, drivers, quelle, name) => { const t = zuordnung.filter(z => z.quelle === quelle && z.name === name && drivers.some(d => d.id === z.driver)); return t.find(z => !z.immer) || t[0]; };
// Welcher Fahrer hat in dieser Woche welches Auto? Von Hand eingetragen, sonst laut Zuteilung
function abrAutos(week, { drivers, vehicles, assignments, zuordnung }) {
  const ende = addDays(week, 6);
  return vehicles.map(v => {
    const h = abrFest(zuordnung, drivers, 'auto', v.plate); if (h) return { plate: v.plate, driver: h.driver, art: h.immer ? 'immer' : 'woche', grund: '' };
    const f = [...new Set(assignments.filter(a => a.vehicle_id === v.id && a.from_date <= ende && (!a.to_date || a.to_date >= week)).map(a => a.driver_id))];
    return { plate: v.plate, driver: f.length === 1 ? f[0] : null, art: 'zuteilung', grund: f.length > 1 ? 'mehrere Fahrer in dieser Woche' : f.length ? '' : 'kein Fahrer für dieses Auto' };
  });
}
// Taxi 40100: Fahrernummern gibt es erst seit Ende Dezember 2026, ältere Wochen kennen nur das Kennzeichen
const abrNr = nr => 'Fahrernr. ' + nr, abrHatNr = sources => (sources['40100']?.rows || []).some(r => (r.fahrer || []).some(f => f.nr));
// 40100 nach Fahrer: eine Zeile pro Fahrernummer über alle Autos, Fahrten ohne Nummer bleiben beim Auto
function abrTaxiFahrer(rows, plate) {
  const nr = new Map(), ohne = [];
  for (const r of rows) for (const f of r.fahrer || [{ nr: '', values: r.values }]) {
    const wert = (f.values.card || 0) + (f.values.invoice || 0), auto = plate(r.name);
    if (!f.nr) { ohne.push({ name: r.name + ' ohne Fahrernummer', label: auto + ' ohne Fahrernummer', wert, grund: '40100 hat keinen Fahrer geliefert' }); continue; }
    const z = nr.get(f.nr) || { name: abrNr(f.nr), nr: f.nr, wert: 0, autos: [], grund: 'Fahrernummer noch keinem Fahrer zugeordnet' };
    z.wert += wert; z.autos.push(auto); z.label = `${z.autos.join(', ')} (Nr. ${f.nr})`; nr.set(f.nr, z);
  }
  return [...nr.values(), ...ohne];
}
// Jede Berichtszeile einem Fahrer zuordnen: eigene Zuordnung zuerst, dann Name bzw. Fahrzeug laut Zuteilung dieser Woche
function abrVerteile(week, sources, { drivers, vehicles, assignments, zuordnung, modus }) {
  const zeilen = [];
  const autos = abrAutos(week, { drivers, vehicles, assignments, zuordnung }), fest = (quelle, name) => abrFest(zuordnung, drivers, quelle, name);
  const nachName = name => { const k = abrFold(name), t = drivers.filter(d => abrFold(d.name) === k); return t.length === 1 ? t[0].id : null; };
  const nachAuto = name => {
    const z = abrZiffern(name), v = z ? vehicles.filter(x => abrZiffern(x.plate) === z) : [];
    if (v.length !== 1) return { driver: null, auto: name };
    const a = autos.find(x => x.plate === v[0].plate);
    return { driver: a.driver, auto: v[0].plate, grund: a.grund };
  };
  const cent = n => Number.isSafeInteger(n) ? n : 0, nachFahrer = modus === 'fahrer' && abrHatNr(sources);
  for (const quelle of ['uber', 'bolt', '40100', 'mypos']) for (const r of quelle === '40100' && nachFahrer ? [] : sources[quelle]?.rows || []) {
    const v = r.values, auto = quelle === '40100' || quelle === 'mypos' ? nachAuto(r.name) : null;
    const wert = quelle === 'uber' ? { umsatz: cent(v.revenue), netto: cent(v.net) } : quelle === 'bolt' ? { netto: cent(v.net), bar: cent(v.cash) } : quelle === '40100' ? cent(v.card) + cent(v.invoice) : cent(v.revenue);
    const f = fest(quelle, r.name);
    zeilen.push({ quelle, name: r.name, label: auto?.auto || r.name, grund: auto ? auto.grund : 'Name nicht gefunden', wert, betrag: quelle === 'uber' ? cent(v.revenue) : quelle === 'bolt' ? cent(v.net) : wert, driver: f?.driver || (auto ? auto.driver : nachName(r.name)), fest: f ? (f.immer ? 'immer' : 'woche') : '' });
  }
  if (nachFahrer) for (const { name, nr, label, wert, grund } of abrTaxiFahrer(sources['40100'].rows, n => nachAuto(n).auto)) {
    const f = fest('40100', name);
    zeilen.push({ quelle: '40100', name, nr, label, grund, wert, betrag: wert, driver: f?.driver || null, fest: f ? (f.immer ? 'immer' : 'woche') : '' });
  }
  return zeilen;
}
function abrQuellen(zeilen, driver, name = '') {
  const q = { uber: { umsatz: 0, netto: 0 }, bolt: { netto: 0, bar: 0 }, t40100: 0, mypos: 0, autos: { '40100': [], mypos: [], uber: [], bolt: [] } };
  for (const z of zeilen.filter(x => x.driver === driver)) {
    if ((z.quelle === 'uber' || z.quelle === 'bolt') && abrFold(z.name) !== abrFold(name)) q.autos[z.quelle].push('Konto: ' + z.name);
    if (z.quelle === 'uber') { q.uber.umsatz += z.wert.umsatz; q.uber.netto += z.wert.netto; }
    else if (z.quelle === 'bolt') { q.bolt.netto += z.wert.netto; q.bolt.bar += z.wert.bar; }
    else { q[z.quelle === 'mypos' ? 'mypos' : 't40100'] += z.wert; q.autos[z.quelle].push(z.label); }
  }
  return q;
}
// Summen der ganzen Firma: R = Rechnungen aller Fahrer, offen = Beträge, die noch keinem Fahrer gehören
function abrFirma(R, offen) {
  const s = g => R.reduce((a, r) => a + g(r), 0), o = q => offen.filter(z => z.quelle === q).reduce((a, z) => a + z.betrag, 0);
  const w = { uber: s(r => r.uberUmsatz) + o('uber'), bolt: s(r => r.boltNetto) + o('bolt'), t40100: s(r => r.t40100) + o('40100'), mypos: s(r => r.mypos) + o('mypos'), pauschal: s(r => r.pauschal + r.pauschalBar) };
  const auto = s(r => r.auto), anteil = s(r => r.anteil), abzug = s(r => r.abzug), tickets = s(r => r.tickets);
  return { ...w, umsatz: w.uber + w.bolt + w.t40100 + w.mypos + w.pauschal, offen: offen.reduce((a, z) => a + z.betrag, 0), bar: s(r => r.uberBar + r.boltBar + r.pauschalBar), auto, anteil, abzug, tickets, firma: auto + anteil + abzug - tickets, ergebnis: s(r => r.auszahlung) };
}
if (typeof module !== 'undefined') module.exports = { abrFirma, abrRechne, abrVerteile, abrQuellen, abrFold, abrAutos, abrTaxiFahrer, abrHatNr };

const abrEur = c => reportMoney(c), abrMinus = c => (c > 0 ? '− ' : '') + abrEur(c), abrPlus = c => (c > 0 ? '+ ' : '') + abrEur(c);
const reportZahl = c => (c / 100).toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\s\u00a0\u202f]/g, '.').replace('-', '−');
const abrKomma = c => (c / 100).toFixed(2).replace('.', ','), abrProz = p => String(p).replace('.', ',') + ' %';
const abrCent = s => { const t = String(s ?? '').trim(); const n = parseAmount(/^\d{1,3}(\.\d{3})+$/.test(t) ? t + ',00' : t); return n == null || !(n >= 0) ? NaN : Math.round(n * 100); };
const abrErr = e => (e?.message || '').includes('abr_erledigt') ? 'Diese Abrechnung ist erledigt. Zuerst wieder öffnen.' : errMsg(e);
async function abrRpc(fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; }

// Zeilen der Rechnung: [Text, Betrag, Art, Zusatz]
function abrZeilen(r, live) {
  const autos = { '40100': [], mypos: [], uber: [], bolt: [], ...(r.autos || live) };
  const z = [['Uber Netto-Umsatz', abrEur(r.uberUmsatz), '', autos.uber.join(', ')], r.uberBar >= 0 ? ['💸 Bar bei Uber', abrMinus(r.uberBar), 'neben'] : ['Erstattungen von Uber', abrPlus(-r.uberBar), 'neben'], ['Uber Ergebnis', abrEur(r.uberErg), 'erg'],
    ['Bolt Netto-Umsatz', abrEur(r.boltNetto), '', autos.bolt.join(', ')], ['💸 Bar bei Bolt', abrMinus(r.boltBar), 'neben'], ['Bolt Ergebnis', abrEur(r.boltErg), 'erg'],
    ['Taxi 40100', abrPlus(r.t40100), '', autos['40100'].join(', ')], ['myPOS', abrPlus(r.mypos), '', autos.mypos.join(', ')], ['Pauschalfahrten', abrPlus(r.pauschal)], ['Flughafen-Tickets', abrPlus(r.tickets)]];
  if (r.abzug) z.push(['Abzug', abrMinus(r.abzug)]);
  z.push(['Zusammen', abrEur(r.zusammen), 'sum'], ['🚕 Autopauschale', abrMinus(r.auto)]);
  if (r.regel.prozent > 0) z.push([`${abrProz(r.regel.prozent)} vom Umsatz über ${abrEur(r.regel.grenze)}`, abrMinus(r.anteil), '', `${r.regel.quellen.map(k => ABR_QUELLE[k]).join(' + ')}: ${abrEur(r.basis)}` + (r.ueber ? `, darüber ${abrEur(r.ueber)}` : ', Grenze nicht erreicht')]);
  z.push([r.auszahlung >= 0 ? 'Fahrer bekommt' : 'Fahrer zahlt', abrEur(Math.abs(r.auszahlung)), 'sum']);
  return z;
}

// Spalten der Übersicht, gleich in App und PDF
const abrSonst = r => r.pauschal + r.tickets - r.abzug;
const abrSpalten = L => [['Uber', r => r.uberErg], ['Bolt', r => r.boltErg], ['40100', r => r.t40100], ['myPOS', r => r.mypos], ...(L.some(x => abrSonst(x.r)) ? [['Sonstiges', abrSonst]] : []), ['Pauschale', r => -r.auto], ['Prozent', r => -r.anteil]];
const abrZahl = c => c ? reportZahl(c) : '–', abrSumme = (L, g) => L.reduce((a, x) => a + g(x.r), 0);

async function abrView(box, week, data, geladen) {
  const A = { week, data };
  async function laden() {
    const [d, modus, a] = await Promise.all([abrRpc('abr_laden', { p_week: week }), abrRpc('abr_modus', { p_week: week }), sb.from('assignments').select('driver_id,vehicle_id,from_date,to_date')]);
    if (a.error) throw a.error;
    Object.assign(A, d);
    const ctx = { drivers: S.drivers, vehicles: S.vehicles, assignments: a.data || [], zuordnung: d.zuordnung, modus };
    A.modus = modus; A.nrName = nr => { const z = abrFest(d.zuordnung, S.drivers, '40100', abrNr(nr)); return z ? drvName(z.driver) : ''; }; geladen?.(A.nrName);
    A.zeilen = abrVerteile(week, data.sources, ctx); A.autos = abrAutos(week, ctx);
    A.liste = S.drivers.map(f => {
      const regel = d.regeln.find(x => x.driver === f.id), eintraege = d.eintraege.filter(e => e.driver === f.id), fertig = d.fertig.find(x => x.driver === f.id), q = abrQuellen(A.zeilen, f.id, f.name);
      const jetzt = abrRechne(q, eintraege, regel || ABR_NULL);
      return { f, regel, eintraege, fertig, q, jetzt, wagen: A.autos.filter(w => w.driver === f.id), r: fertig ? fertig.stand : jetzt, da: A.zeilen.some(z => z.driver === f.id) || eintraege.length > 0 || !!fertig || (f.active && regel?.auto > 0) };
    }).filter(x => x.da).sort((x, y) => x.f.name.localeCompare(y.f.name, 'de'));
  }
  const neu = async () => { await laden(); liste(); };
  // Taxi 40100 pro Auto und darunter pro Fahrer; pro Woche wählbar, wonach abgerechnet wird
  function taxiKarte() {
    const rows = data.sources['40100']?.rows || []; if (!rows.length) return '';
    const hat = abrHatNr(data.sources), nachFahrer = hat && A.modus === 'fahrer', wert = r => (r.values.card || 0) + (r.values.invoice || 0);
    const plate = n => { const z = abrZiffern(n), v = S.vehicles.filter(x => z && abrZiffern(x.plate) === z); return v.length === 1 ? v[0].plate : n; };
    return `<section class="card" id="abr-taxi"><h3>Taxi 40100</h3>${hat ? `<div class="s" style="margin-bottom:6px">Diese Woche abrechnen:</div><div class="chips" style="margin-bottom:6px"><button type="button" class="chip ${nachFahrer ? '' : 'on'}" data-modus="auto" aria-pressed="${!nachFahrer}">Nach Kennzeichen</button><button type="button" class="chip ${nachFahrer ? 'on' : ''}" data-modus="fahrer" aria-pressed="${nachFahrer}">Nach Fahrer</button></div>
      <p class="s" style="margin:0 0 8px">${nachFahrer ? 'Jeder Fahrer bekommt nur die Fahrten mit seiner Fahrernummer.' : 'Der ganze Betrag eines Autos geht an den Fahrer, dem das Auto zugeteilt ist.'}</p>` : '<p class="s" style="margin:0 0 8px">40100 hat für diese Woche keine Fahrernummern geliefert. Abgerechnet wird nach Kennzeichen.</p>'}
      ${rows.map(r => { const p = plate(r.name), w = A.autos.find(x => x.plate === p); return `<div class="line"><span><b>${esc(p)}</b>${!nachFahrer && w?.driver ? `<br><span class="s">${esc(drvName(w.driver))}</span>` : ''}</span><b style="white-space:nowrap">${abrEur(wert(r))}</b></div>${hat ? [...(r.fahrer || [])].sort((a, b) => !a.nr - !b.nr || wert(b) - wert(a)).map(f => `<div class="line s" style="border-top:0;padding:2px 0 2px 14px"><span>${f.nr ? (A.nrName(f.nr) ? `${esc(A.nrName(f.nr))}, ` : '') + 'Nr. ' + esc(f.nr) : 'ohne Fahrernummer'}</span><span style="white-space:nowrap">${abrEur(wert(f))}</span></div>`).join('') : ''}`; }).join('')}</section>`;
  }
  const fehlt = () => reportSources.filter(q => !data.sources[q.id]).map(q => q.label);

  // Eine Zeile pro Fahrer; Name links und Ergebnis rechts bleiben beim Wischen stehen
  function tabelle(L) {
    const zahl = abrZahl, summe = g => abrSumme(L, g), sp = abrSpalten(L);
    const farbe = c => c < 0 ? 'bad' : 'good';
    return `<div class="abr-t" tabindex="0" role="region" aria-label="Fahrerabrechnung als Tabelle"><table><thead><tr><th scope="col">Fahrer</th>${sp.map(([t]) => `<th scope="col">${t}</th>`).join('')}<th scope="col">Ergebnis</th></tr></thead><tbody>${L.map(({ f, regel, r, fertig, wagen }) => `<tr data-abr="${f.id}"><th scope="row"><button type="button">${esc(f.name)}</button>${wagen.map(w => `<small>${esc(w.plate)}</small>`).join('')}${!regel && !fertig ? '<small class="warn">Pauschale fehlt</small>' : ''}</th>${sp.map(([, g]) => `<td>${zahl(g(r))}</td>`).join('')}<td class="${farbe(r.auszahlung)}">${reportZahl(Math.abs(r.auszahlung))}<small>${r.auszahlung < 0 ? 'zahlt dir' : 'bekommt'}${fertig ? ' ✓' : ''}</small></td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Summe</th>${sp.map(([, g]) => `<td>${zahl(summe(g))}</td>`).join('')}<td class="${farbe(summe(r => r.auszahlung))}">${reportZahl(summe(r => r.auszahlung))}</td></tr></tfoot></table></div>
      <p class="s" style="margin:0 0 12px">Beträge in Euro, Uber und Bolt schon ohne Bargeld. Für Autopauschale und Prozent nach links wischen. Tippe auf einen Fahrer für die ganze Rechnung.</p>`;
  }
  function liste() {
    if (!box.isConnected) return;
    const L = A.liste, offen = A.zeilen.filter(z => !z.driver && Math.abs(z.betrag) >= 100), summe = g => L.reduce((a, x) => a + g(x.r), 0);
    const wahl = z => `<div class="line" style="align-items:flex-start;flex-wrap:wrap"><span><b>${esc(ABR_QUELLE[z.quelle])}</b> ${esc(z.label)}<br><span class="s">${abrEur(z.betrag)}${!z.driver && z.grund ? ', ' + esc(z.grund) : ''}</span></span>
      <select class="inp" style="flex:0 1 210px" data-z="${A.zeilen.indexOf(z)}" aria-label="Fahrer für ${esc(z.label)}"><option value="">${z.fest ? 'automatisch' : 'Fahrer wählen'}</option>${[...S.drivers].sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'de')).map(d => `<option value="${d.id}" ${z.driver === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>`;
    const weg = fehlt();
    box.innerHTML = `${weg.length ? `<section class="card" style="background:#fff7e0"><b>Noch nicht vollständig</b><p class="s" style="margin:4px 0 0">Für diese Woche fehlt: ${esc(weg.join(', '))}.</p></section>` : ''}
      ${taxiKarte()}
      ${offen.length ? `<section class="card" style="background:#fff7e0"><b>Wem gehört das?</b><p class="s" style="margin:4px 0 8px">Diese Beträge sind noch bei keinem Fahrer dabei.</p>${offen.map(wahl).join('')}</section>` : ''}
      <section class="card"><div class="grid2"><div class="stat">Du zahlst aus<b>${abrEur(summe(r => Math.max(r.auszahlung, 0)))}</b></div><div class="stat">Fahrer zahlen dir<b>${abrEur(summe(r => Math.max(-r.auszahlung, 0)))}</b></div></div>
        <div class="line" style="margin-top:12px"><span>Autopauschalen</span><b>${abrEur(summe(r => r.auto))}</b></div><div class="line"><span>Dein Anteil in Prozent</span><b>${abrEur(summe(r => r.anteil))}</b></div></section>
      ${L.length ? tabelle(L) : '<div class="card empty">Keine Fahrerdaten für diese Woche</div>'}
      ${L.length ? '<button class="btn pri block" id="abr-pdf-firma" style="margin-bottom:8px">PDF ganze Firma</button><button class="btn block" id="abr-pdf" style="margin-bottom:12px">PDF als Tabelle</button>' : ''}
      ${A.zeilen.some(z => !offen.includes(z)) ? `<details class="card"><summary>Zuordnung ansehen oder ändern</summary><p class="s">Uber und Bolt laufen über den Namen, ${A.modus === 'fahrer' && abrHatNr(data.sources) ? '40100 über die Fahrernummer, myPOS' : '40100 und myPOS'} über das Auto und deine Zuteilung in dieser Woche.</p>${A.zeilen.filter(z => !offen.includes(z)).map(wahl).join('')}</details>` : ''}`;
    $$('[data-modus]', box).forEach(b => b.onclick = async () => {
      const modus = b.dataset.modus; if (b.classList.contains('on')) return;
      const n = A.fertig.length; if (n && !confirm(`${n} Abrechnung${n > 1 ? 'en sind' : ' ist'} schon erledigt und ändert sich nicht mehr. Dadurch kann Umsatz doppelt oder gar nicht gezählt werden. Trotzdem umstellen?`)) return;
      $$('[data-modus]', box).forEach(x => x.disabled = true);
      try { await abrRpc('abr_modus_set', { p_week: week, p_modus: modus }); await neu(); toast(modus === 'fahrer' ? '40100 läuft jetzt nach Fahrer' : '40100 läuft jetzt nach Kennzeichen'); } catch (e) { toast(abrErr(e)); $$('[data-modus]', box).forEach(x => x.disabled = false); }
    });
    $$('[data-abr]', box).forEach(b => b.onclick = () => detail(b.dataset.abr));
    $$('[data-z]', box).forEach(s => s.onchange = () => {
      const z = A.zeilen[s.dataset.z], konto = z.quelle === 'uber' || z.quelle === 'bolt';
      if (!s.value) return loesen(z.quelle, z.name).then(neu).then(() => toast('Wieder automatisch')).catch(e => toast(abrErr(e)));
      const alt = z.driver || ''; umfang(`${ABR_QUELLE[z.quelle]} ${z.label}`, `Gehört zu ${drvName(s.value)}.`, konto, async immer => { await setzen(z.quelle, z.name, s.value, immer); await neu(); closeModal(); }, () => { s.value = alt; closeModal(); }, !!z.nr);
    });
    const p = $('#abr-pdf', box); if (p) p.onclick = () => abrPdf(week, L, p, true, fehlt());
    const pf = $('#abr-pdf-firma', box); if (pf) pf.onclick = () => abrPdf(week, L, pf, true, fehlt(), A.zeilen.filter(z => !z.driver));
  }

  const setzen = async (quelle, name, driver, immer) => { if (immer) await loesen(quelle, name); await abrRpc('abr_zuordnen', { p_quelle: quelle, p_name: name, p_week: immer ? null : week, p_driver: driver }); };
  const loesen = async (quelle, name) => { for (const w of [week, null]) await abrRpc('abr_zuordnen', { p_quelle: quelle, p_name: name, p_week: w, p_driver: null }); };
  // Nur diese Woche oder dauerhaft?
  function umfang(titel, text, konto, tun, zurueck, immerZuerst) {
    const knopf = (u, pri) => `<button class="btn ${pri ? 'pri ' : ''}block" data-u="${u}" style="margin-bottom:8px">${u ? 'Für alle Wochen' : 'Nur diese Woche'}</button>`;
    const m = openModal(titel, `<div class="card">${esc(text)}${konto ? '<p class="s" style="margin:6px 0 0">Der ganze Betrag dieses Kontos wird diesem Fahrer angerechnet. In seiner Rechnung steht dann, über welches Konto gefahren wurde.</p>' : ''}${immerZuerst ? '<p class="s" style="margin:6px 0 0">Mit „Für alle Wochen“ merkt sich die App die Fahrernummer, auch wenn er das Auto wechselt.</p>' : ''}</div>
      ${immerZuerst ? knopf(1, 1) + knopf(0) : knopf(0, 1) + knopf(1)}<p class="s">„Für alle Wochen“ gilt auch für frühere Wochen, die noch nicht erledigt sind.</p><button class="btn block" id="u-zur">Zurück</button>`);
    $('#u-zur', m).onclick = zurueck; $('[data-close]').onclick = zurueck;
    $$('[data-u]', m).forEach(b => b.onclick = async () => { $$('button', m).forEach(x => x.disabled = true); try { await tun(b.dataset.u === '1'); toast('Gespeichert'); } catch (e) { toast(abrErr(e)); $$('button', m).forEach(x => x.disabled = false); } });
  }
  function autoForm(x) {
    const zurueck = () => detail(x.f.id), text = w => w.art === 'zuteilung' ? 'laut Zuteilung' : w.art === 'immer' ? 'von dir eingetragen, alle Wochen' : 'von dir eingetragen, nur diese Woche';
    const m = openModal('Auto von ' + x.f.name, `${x.wagen.length ? `<div class="card">${x.wagen.map(w => `<div class="line"><span><b>${esc(w.plate)}</b><br><span class="s">${text(w)}</span></span>${w.art === 'zuteilung' ? '' : `<button class="btn sm" data-los="${esc(w.plate)}">Entfernen</button>`}</div>`).join('')}</div>` : ''}
      <label class="f">Auto eintragen<select id="wa"><option value="">Auto wählen</option>${A.autos.filter(w => w.driver !== x.f.id).map(w => `<option value="${esc(w.plate)}">${esc(w.plate)}${w.driver ? ' (jetzt ' + esc(drvName(w.driver)) + ')' : ''}</option>`).join('')}</select></label>
      <p class="s">${A.modus === 'fahrer' && abrHatNr(data.sources) ? 'myPOS von diesem Auto wird dann diesem Fahrer angerechnet. 40100 läuft in dieser Woche nach Fahrernummer.' : '40100 und myPOS von diesem Auto werden dann diesem Fahrer angerechnet.'} Das gilt nur für die Abrechnung. Für Strafen und Lenkerauskunft trag das Auto bitte unter „Zuteilung“ ein.</p><button class="btn block" id="w-zur">Zurück</button>`);
    $('#w-zur', m).onclick = zurueck;
    $$('[data-los]', m).forEach(b => b.onclick = async () => { b.disabled = true; try { await loesen('auto', b.dataset.los); await neu(); detail(x.f.id); toast('Entfernt'); } catch (e) { toast(abrErr(e)); b.disabled = false; } });
    $('#wa', m).onchange = e => { const plate = e.target.value, w = A.autos.find(y => y.plate === plate); if (plate) umfang(plate, `Fährt ${x.f.name}${w.driver ? ' statt ' + drvName(w.driver) : ''}.`, false, async immer => { await setzen('auto', plate, x.f.id, immer); await neu(); detail(x.f.id); }, () => autoForm(x)); };
  }

  function detail(id) {
    const x = A.liste.find(y => y.f.id === id); if (!x) return closeModal();
    const { f, r, fertig, eintraege, q, jetzt, wagen } = x, anders = fertig && jetzt.auszahlung !== r.auszahlung;
    const m = openModal(f.name, `<div class="card" style="background:#16181d;color:#fff;border:0"><div style="color:#c6cad1">${r.auszahlung < 0 ? 'Der Fahrer zahlt dir' : 'Du zahlst dem Fahrer'}</div><div style="font-size:38px;font-weight:800;color:var(--acc);line-height:1.15;font-variant-numeric:tabular-nums">${abrEur(Math.abs(r.auszahlung))}</div><div style="color:#c6cad1">${fmtD(week)} bis ${fmtD(addDays(week, 6))}${fertig ? ', erledigt am ' + fmtDate(fertig.am) : ''}</div></div>
      ${anders ? `<div class="card" style="background:#fff7e0">Seit dem Erledigen haben sich Zahlen geändert. Neu gerechnet wären es ${abrEur(Math.abs(jetzt.auszahlung))}${jetzt.auszahlung < 0 ? ' zu deinen Gunsten' : ''}.</div>` : ''}
      <div class="card abr">${abrZeilen(r, q.autos).map(([t, v, art = '', zusatz]) => `<div class="${art}"><span>${esc(t)}${zusatz ? `<small>${esc(zusatz)}</small>` : ''}</span><b>${v}</b></div>`).join('')}
        ${r.pauschalBar ? `<p class="s">${abrEur(r.pauschalBar)} aus Pauschalfahrten hat der Fahrer selbst bar kassiert. Das wird nicht dazugerechnet.</p>` : ''}</div>
      <div class="card"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><span><b>Auto</b><br><span class="s">${wagen.length ? esc(wagen.map(w => w.plate).join(', ')) : 'noch keines eingetragen'}</span></span>${fertig ? '' : `<button class="btn sm pri" id="a-auto">${wagen.length ? 'Ändern' : 'Eintragen'}</button>`}</div></div>
      <div class="card"><div class="row" style="justify-content:space-between"><b>Einträge</b>${fertig ? '' : '<button class="btn sm pri" id="a-neu">+ Eintrag</button>'}</div>${eintraege.length ? eintraege.map(e => `<div class="line"><span>${ABR_ART[e.art]}<br><span class="s">${fmtD(e.tag)}${e.notiz ? ', ' + esc(e.notiz) : ''}${e.kasse === 'fahrer' ? ', vom Fahrer bar kassiert' : ''}</span></span><span class="row" style="flex-wrap:nowrap"><b style="white-space:nowrap">${abrEur(e.betrag)}</b>${fertig ? '' : `<button class="btn sm" data-weg="${e.id}" aria-label="${ABR_ART[e.art]} löschen">×</button>`}</span></div>`).join('') : '<p class="s">Pauschalfahrten, Flughafen-Tickets oder Abzüge hier eintragen.</p>'}</div>
      <button class="btn pri block" id="a-pdf" style="margin-bottom:8px">PDF für ${esc(f.name)}</button>${fertig ? '' : '<button class="btn block" id="a-regel" style="margin-bottom:8px">Autopauschale und Prozent einstellen</button>'}<button class="btn block" id="a-ok">${fertig ? 'Wieder öffnen' : 'Als erledigt speichern'}</button>`);
    const tu = async (b, fn, text) => { b.disabled = true; try { await fn(); await neu(); detail(id); toast(text); } catch (e) { toast(abrErr(e)); b.disabled = false; } };
    $('#a-pdf', m).onclick = e => abrPdf(week, [x], e.currentTarget);
    $$('[data-weg]', m).forEach(b => b.onclick = () => tu(b, () => abrRpc('abr_eintrag_weg', { p_id: b.dataset.weg }), 'Eintrag gelöscht'));
    $('#a-ok', m).onclick = e => {
      const weg = fehlt(), laeuft = Object.values(data.sources).some(s => s.partial);
      if (!fertig && (weg.length || laeuft) && !confirm((weg.length ? 'Es fehlt noch: ' + weg.join(', ') + '. ' : '') + (laeuft ? 'Die Woche ist noch nicht abgeschlossen, Beträge können sich ändern. ' : '') + 'Trotzdem als erledigt speichern?')) return;
      tu(e.currentTarget, () => abrRpc('abr_erledigt', { p_week: week, p_driver: id, p_stand: fertig ? null : { ...jetzt, autos: q.autos } }), fertig ? 'Wieder offen' : 'Erledigt');
    };
    if (fertig) return;
    $('#a-regel', m).onclick = () => regelForm(x); $('#a-neu', m).onclick = () => eintragForm(x); $('#a-auto', m).onclick = () => autoForm(x);
  }

  function eintragForm(x) {
    const heute = ymd(new Date()), tag = heute >= week && heute <= addDays(week, 6) ? heute : week;
    const m = openModal('Eintrag für ' + x.f.name, `<form id="ef" autocomplete="off"><label class="f">Was ist es?<select name="art">${ABR_ART_LISTE.map(k => `<option value="${k}">${ABR_ART[k]}</option>`).join('')}</select></label>
      <div class="grid2"><label class="f">Betrag in €<input name="b" inputmode="decimal" placeholder="0,00" required></label><label class="f">Tag<input type="date" name="tag" value="${tag}" min="${week}" max="${addDays(week, 6)}" required></label></div>
      <label class="f" id="ks">Wer hat das Geld bekommen?<select name="kasse"><option value="firma">Die Firma</option><option value="fahrer">Der Fahrer, bar</option></select></label>
      <label class="f">Notiz (freiwillig)<input name="n" maxlength="80"></label><button class="btn pri block">Speichern</button><button type="button" class="btn block" id="zur" style="margin-top:8px">Zurück</button></form>`), z = $('#ef', m);
    z.art.onchange = () => { $('#ks', m).style.display = z.art.value === 'pauschal' ? '' : 'none'; };
    $('#zur', m).onclick = () => detail(x.f.id);
    z.onsubmit = async e => {
      e.preventDefault(); const c = abrCent(z.b.value), b = z.querySelector('.pri'); if (!(c > 0)) return toast('Bitte einen Betrag eingeben, zum Beispiel 45,50'); b.disabled = true;
      try { await abrRpc('abr_eintrag_neu', { p_week: week, p_driver: x.f.id, p_art: z.art.value, p_betrag: c, p_tag: z.tag.value, p_notiz: z.n.value, p_kasse: z.art.value === 'pauschal' ? z.kasse.value : 'firma' }); await neu(); detail(x.f.id); toast('Gespeichert'); } catch (er) { toast(abrErr(er)); b.disabled = false; }
    };
  }

  function regelForm(x) {
    const R = x.regel || ABR_NULL, an = R.prozent > 0;
    const m = openModal('Regeln für ' + x.f.name, `<form id="rf" autocomplete="off"><div class="card"><label class="f" style="margin:0">Autopauschale pro Woche in €<input name="auto" inputmode="decimal" value="${abrKomma(R.auto)}" required></label></div>
      <div class="card"><label class="chk" style="margin-top:0"><input type="checkbox" name="an" ${an ? 'checked' : ''}><b>Prozent ab einer Umsatzgrenze</b></label><div id="pz"><div class="grid2"><label class="f">Ab wie viel €?<input name="grenze" inputmode="decimal" value="${abrKomma(an ? R.grenze : 120000)}"></label><label class="f">Wie viel Prozent?<input name="prozent" inputmode="decimal" value="${String(an ? R.prozent : 10).replace('.', ',')}"></label></div>
        <div style="font-size:13px;color:var(--mut);font-weight:600">Welcher Umsatz zählt?</div>${ABR_QUELLE_LISTE.map(k => `<label class="chk"><input type="checkbox" name="q" value="${k}" ${R.quellen.includes(k) ? 'checked' : ''}>${ABR_QUELLE[k]}</label>`).join('')}<p class="s" id="bsp" aria-live="polite"></p></div></div>
      <p class="s">Gilt für alle Wochen, die noch nicht erledigt sind.</p><button class="btn pri block">Speichern</button><button type="button" class="btn block" id="zur" style="margin-top:8px">Zurück</button></form>`), z = $('#rf', m);
    const lies = () => { const an = z.an.checked, p = Number(String(z.prozent.value).trim().replace(',', '.')); return { auto: abrCent(z.auto.value), grenze: an ? abrCent(z.grenze.value) : 0, prozent: an ? (z.prozent.value.trim() && p > 0 && p <= 100 ? Math.round(p * 100) / 100 : NaN) : 0, quellen: $$('[name=q]:checked', z).map(i => i.value) }; };
    const zeig = () => { const w = lies(); $('#pz', m).style.display = z.an.checked ? '' : 'none'; const u = w.grenze + 30000; $('#bsp', m).textContent = w.grenze >= 0 && w.prozent > 0 ? `Beispiel: Bei ${abrEur(u)} Umsatz sind ${abrEur(30000)} über der Grenze. Davon ${abrProz(w.prozent)} sind ${abrEur(Math.round(300 * w.prozent))} für dich.` : ''; };
    z.oninput = zeig; zeig(); $('#zur', m).onclick = () => detail(x.f.id);
    z.onsubmit = async e => {
      e.preventDefault(); const w = lies(), b = z.querySelector('.pri');
      if (Number.isNaN(w.auto)) return toast('Bitte die Autopauschale prüfen'); if (Number.isNaN(w.grenze)) return toast('Bitte die Umsatzgrenze prüfen'); if (Number.isNaN(w.prozent)) return toast('Bitte den Prozentsatz prüfen');
      if (z.an.checked && !w.quellen.length) return toast('Bitte mindestens einen Umsatz auswählen'); b.disabled = true;
      try { await abrRpc('abr_regel_set', { p_driver: x.f.id, p_auto: w.auto, p_grenze: w.grenze, p_prozent: w.prozent, p_quellen: w.quellen }); await neu(); detail(x.f.id); toast('Gespeichert'); } catch (er) { toast(abrErr(er)); b.disabled = false; }
    };
  }
  box.innerHTML = '<div class="card">Fahrer werden berechnet …</div>';
  try { await neu(); } catch (e) { if (box.isConnected) box.innerHTML = `<div class="card">Fahrerabrechnung konnte nicht geladen werden: ${esc(abrErr(e))}</div>`; }
}

// ---------- PDF ----------
function abrPdfDoc(week, liste) {
  const firma = S.settings.company_name || 'YILDIZ TAXI KG', period = fmtD(week) + ' bis ' + fmtD(addDays(week, 6)), ohne = t => t.replace(/^(💸|🚕) /u, '');
  return { pageSize: 'A4', pageMargins: [44, 44, 44, 50], defaultStyle: { font: 'Roboto', fontSize: 11, color: '#182736' }, info: { title: firma + ' Fahrerabrechnung ' + period },
    content: liste.flatMap(({ f, r, q, eintraege, fertig }, i) => [{ text: firma, bold: true, color: '#735600', fontSize: 12, pageBreak: i ? 'before' : undefined }, { text: 'Fahrerabrechnung', fontSize: 24, bold: true, margin: [0, 2, 0, 2] }, { text: f.name + ', ' + period, fontSize: 13, margin: [0, 0, 0, 14] },
      { table: { widths: ['*', 'auto'], dontBreakRows: true, body: abrZeilen(r, q.autos).map(([t, v, art, zusatz], n, a) => { const st = n === a.length - 1 ? { bold: true, fontSize: 14, fillColor: '#233443', color: '#ffffff' } : art === 'erg' ? { bold: true, fillColor: '#f2f5f6' } : art === 'sum' ? { bold: true, fillColor: '#fff1bc' } : {}; return [{ ...st, stack: [ohne(t), ...(zusatz ? [{ text: zusatz, fontSize: 9, color: '#495461' }] : [])] }, { text: v, alignment: 'right', ...st }]; }) },
        layout: { hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#d5dadd', paddingTop: () => 6, paddingBottom: () => 6, paddingLeft: () => 8, paddingRight: () => 8 } },
      ...(eintraege.length ? [{ text: 'Einträge', bold: true, fontSize: 13, margin: [0, 16, 0, 4] }, { table: { widths: ['auto', 'auto', '*', 'auto'], body: eintraege.map(e => [fmtD(e.tag), ABR_ART[e.art], [e.notiz, e.kasse === 'fahrer' && 'vom Fahrer bar kassiert'].filter(Boolean).join(', '), { text: abrEur(e.betrag), alignment: 'right' }]) }, layout: 'lightHorizontalLines' }] : []),
      ...(fertig ? [] : [{ text: 'Vorläufig, noch nicht als erledigt gespeichert.', fontSize: 9, color: '#655000', margin: [0, 12, 0, 0] }]),
      { columns: [{ text: 'Datum, Unterschrift Fahrer' }, { text: 'Datum, Unterschrift Firma' }], columnGap: 30, margin: [0, 50, 0, 0], color: '#52616d' }]),
    footer: (p, c) => ({ text: period + '   |   ' + p + ' / ' + c, alignment: 'right', fontSize: 8, color: '#52616d', margin: [0, 10, 44, 0] }) };
}
// Alle Fahrer in einer Tabelle, A4 quer
function abrPdfTabelle(week, L, fehlt) {
  const firma = S.settings.company_name || 'YILDIZ TAXI KG', period = fmtD(week) + ' bis ' + fmtD(addDays(week, 6)), sp = abrSpalten(L), R = { alignment: 'right' }, farbe = c => c < 0 ? '#b3261e' : '#137333';
  const kopf = { bold: true, fillColor: '#233443', color: '#ffffff' }, fuss = { bold: true, fillColor: '#fff1bc' }, sum = g => abrSumme(L, g), ohne = L.filter(x => !x.regel && !x.fertig), offen = L.filter(x => !x.fertig).length;
  const body = [[{ text: 'Fahrer', ...kopf }, ...sp.map(([t]) => ({ text: t, ...R, ...kopf })), { text: 'Ergebnis', ...R, ...kopf }, { text: '', ...kopf }],
    ...L.map(({ f, r }, i) => { const fc = { fillColor: i % 2 ? '#f2f5f6' : '#ffffff' }; return [{ text: f.name, bold: true, ...fc }, ...sp.map(([, g]) => ({ text: abrZahl(g(r)), ...R, ...fc })), { text: reportZahl(Math.abs(r.auszahlung)), bold: true, color: farbe(r.auszahlung), ...R, ...fc }, { text: r.auszahlung < 0 ? 'zahlt' : 'bekommt', color: farbe(r.auszahlung), ...fc }]; }),
    [{ text: 'Summe', ...fuss }, ...sp.map(([, g]) => ({ text: abrZahl(sum(g)), ...R, ...fuss })), { text: reportZahl(sum(r => r.auszahlung)), ...R, ...fuss }, { text: '', ...fuss }]];
  const hinweise = ['Beträge in Euro. Uber und Bolt nach Abzug des Bargelds.', fehlt.length && 'Es fehlt noch: ' + fehlt.join(', ') + '.', ohne.length && 'Ohne eingestellte Autopauschale: ' + ohne.map(x => x.f.name).join(', ') + '.', offen && (offen === L.length ? 'Vorläufig, noch nicht als erledigt gespeichert.' : `Vorläufig bei ${offen} von ${L.length} Fahrern.`)].filter(Boolean);
  return { pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [32, 30, 32, 36], defaultStyle: { font: 'Roboto', fontSize: 10.5, color: '#182736' }, info: { title: firma + ' Fahrerabrechnung ' + period },
    content: [{ text: firma, bold: true, color: '#735600' }, { text: 'Fahrerabrechnung', fontSize: 22, bold: true, margin: [0, 2, 0, 0] }, { text: period, fontSize: 12, margin: [0, 0, 0, 10] },
      { table: { headerRows: 1, dontBreakRows: true, widths: ['*', ...sp.map(() => 'auto'), 'auto', 'auto'], body }, layout: { hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#d5dadd', paddingTop: () => 5, paddingBottom: () => 5, paddingLeft: () => 9, paddingRight: () => 9 } },
      { columns: [{ text: 'Auszahlung an Fahrer: ' + abrEur(sum(r => Math.max(r.auszahlung, 0))), bold: true, width: 'auto' }, { text: 'Fahrer zahlen: ' + abrEur(sum(r => Math.max(-r.auszahlung, 0))), bold: true, width: 'auto' }], columnGap: 30, margin: [0, 12, 0, 6] },
      { text: hinweise.join('\n'), fontSize: 9, color: '#495461' }],
    footer: (p, c) => ({ text: period + '   |   ' + p + ' / ' + c, alignment: 'right', fontSize: 8, color: '#52616d', margin: [0, 8, 32, 0] }) };
}
// Ganze Firma: Summen oben, darunter dieselbe Tabelle mit allen Fahrern
function abrPdfFirma(week, L, fehlt, offen) {
  const doc = abrPdfTabelle(week, L, fehlt), w = abrFirma(L.map(x => x.r), offen), fuss = { bold: true, fillColor: '#fff1bc' };
  const linien = { hLineWidth: () => .5, vLineWidth: () => 0, hLineColor: () => '#d5dadd', paddingTop: () => 3, paddingBottom: () => 3, paddingLeft: () => 6, paddingRight: () => 6 };
  const block = (titel, zeilen) => ({ stack: [{ text: titel, bold: true, fontSize: 11, margin: [0, 0, 0, 3] }, { table: { widths: ['*', 'auto'], body: zeilen.filter(Boolean).map(([t, v, s]) => [{ text: t, ...(s ? fuss : {}) }, { text: v, alignment: 'right', noWrap: true, ...(s ? fuss : {}) }]) }, layout: linien }] });
  const minus = c => abrMinus(c).replace(/^-/, '−');
  doc.defaultStyle.fontSize = 9.5; doc.info.title = doc.info.title.replace('Fahrerabrechnung', 'Firmenabrechnung'); doc.content[1].text = 'Firmenabrechnung'; doc.content[2].text += `, ${L.length} Fahrer`;
  doc.content[3].layout = { ...doc.content[3].layout, paddingTop: () => 3.5, paddingBottom: () => 3.5 };
  doc.content.splice(3, 0, { columnGap: 20, margin: [0, 0, 0, 12], columns: [
    block('Umsatz der Firma', [['Uber', abrEur(w.uber)], ['Bolt', abrEur(w.bolt)], ['Taxi 40100', abrEur(w.t40100)], ['myPOS', abrEur(w.mypos)], w.pauschal && ['Pauschalfahrten', abrEur(w.pauschal)], ['Umsatz gesamt', abrEur(w.umsatz), 1]]),
    block('Geld an die Fahrer', [['Umsatz gesamt', abrEur(w.umsatz)], w.offen && ['Noch keinem Fahrer zugeordnet', minus(w.offen)], ['Bargeld, das die Fahrer schon haben', minus(w.bar)], w.tickets && ['Flughafen-Tickets', abrPlus(w.tickets)], w.abzug && ['Abzüge', minus(w.abzug)], ['Autopauschalen', minus(w.auto)], ['Prozent-Anteil', minus(w.anteil)], ['Noch an die Fahrer', abrEur(w.ergebnis), 1]]),
    block('Das bleibt der Firma', [['Autopauschalen', abrEur(w.auto)], ['Prozent-Anteil', abrEur(w.anteil)], w.abzug && ['Abzüge', abrEur(w.abzug)], w.tickets && ['Flughafen-Tickets', minus(w.tickets)], ['Bleibt der Firma', abrEur(w.firma), 1]])] });
  doc.content[doc.content.length - 1].text += `\nUber und Bolt sind nach Abzug der Provision, 40100 ist nur Karte und Rechnung. Erstattungen von Uber, zum Beispiel die Flughafengebühr, sind beim Bargeld gegengerechnet.${w.offen ? ` ${abrEur(w.offen)} gehören noch keinem Fahrer und sind bei „Bleibt der Firma“ nicht dabei.` : ''}\n„Bleibt der Firma“ ist vor Kosten wie Auto, Sprit, Versicherung und Steuer.`;
  doc.content[doc.content.length - 1].fontSize = 8;
  return doc;
}
// offen gesetzt: ganze Firma
async function abrPdf(week, liste, b, alsTabelle, fehlt, offen) {
  const t = b.textContent; b.disabled = true; b.textContent = 'PDF wird erstellt …';
  try {
    await loadReportPdfLibraries();
    const blob = await new Promise(ok => window.pdfMake.createPdf(offen ? abrPdfFirma(week, liste, fehlt, offen) : alsTabelle ? abrPdfTabelle(week, liste, fehlt) : abrPdfDoc(week, liste)).getBlob(ok));
    const name = (alsTabelle ? 'alle' : liste[0].f.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-')), file = new File([blob], `${offen ? 'Firmenabrechnung' : 'Fahrerabrechnung_' + name}_${week}.pdf`, { type: 'application/pdf' });
    await pdfZeigen(file);
  } catch { toast('PDF konnte nicht erstellt werden'); }
  if (b.isConnected) { b.disabled = false; b.textContent = t; }
}
