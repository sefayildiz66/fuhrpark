// Rechenkern der Fahrerabrechnung in Zielradar. Alle Beträge in Cent.
// Uber Ergebnis + Bolt Ergebnis + myPOS + Privatfahrten − Autopauschale − Prozent vom Umsatz über der Grenze = Fahrer bekommt
const LEER = { uber: { netto: 0, bar: 0, maut: 0, sonst: 0 }, bolt: { fahrten: 0, fahrpreis: 0, bar: 0, maut: 0, tip: 0, netto: 0 } };
// Mehrere Konten eines Fahrers zusammenzählen
const addiere = (quelle, konten) => konten.reduce((a, k) => { for (const f in a) a[f] += Number(k[f]) || 0; return a; }, { ...LEER[quelle] });
function abrechnen({ uber, bolt, eintraege, regel }) {
  const summe = (art, kasse) => eintraege.filter(e => e.art === art && (!kasse || e.kasse === kasse)).reduce((a, e) => a + e.betrag, 0);
  // Uber zahlt die Maut zusätzlich zum Netto-Umsatz aus, bei Bolt steckt sie schon im Netto-Umsatz
  const uberErg = uber.netto + uber.maut + uber.sonst - uber.bar, boltErg = bolt.netto - bolt.bar;
  const mypos = summe('mypos'), pauschal = summe('pauschal', 'firma'), pauschalBar = summe('pauschal', 'fahrer'), maut = uber.maut + bolt.maut;
  const zusammen = uberErg + boltErg + mypos + pauschal;
  const umsatz = { uber: uber.netto, bolt: bolt.netto - bolt.maut, maut, mypos, pauschal: pauschal + pauschalBar };
  const basis = regel.quellen.reduce((a, k) => a + (umsatz[k] || 0), 0), ueber = regel.prozent > 0 ? Math.max(0, basis - regel.grenze) : 0, anteil = Math.round(ueber * regel.prozent / 100);
  return { uber, bolt, uberErg, boltErg, mypos, pauschal, pauschalBar, maut, zusammen, auto: regel.auto, basis, ueber, anteil, auszahlung: zusammen - regel.auto - anteil };
}
function firmaSummen(R) {
  const s = g => R.reduce((a, r) => a + g(r), 0);
  const uber = s(r => r.uberErg + r.uber.bar), bolt = s(r => r.bolt.netto), mypos = s(r => r.mypos), privat = s(r => r.pauschal + r.pauschalBar), auto = s(r => r.auto), anteil = s(r => r.anteil);
  return { uber, bolt, mypos, privat, umsatz: uber + bolt + mypos + privat, bar: s(r => r.uber.bar + r.bolt.bar + r.pauschalBar), auto, anteil, firma: auto + anteil, maut: s(r => r.maut),
    ergebnis: s(r => r.auszahlung), zahlen: s(r => Math.max(r.auszahlung, 0)), bekommen: s(r => Math.max(-r.auszahlung, 0)) };
}
if (typeof module !== 'undefined') module.exports = { LEER, addiere, abrechnen, firmaSummen };
