// Rechenkern der Demo-Abrechnung. Alle Beträge in Cent.
// (Uber netto − bar) + (Bolt netto − bar) + myPOS + Privatfahrten − Autopauschale − Prozent vom Umsatz über der Grenze = Fahrer bekommt
function boltNetto(b, provision) { return Math.round((b.fahrpreis - b.maut) * (100 - provision) / 100) + b.maut + b.tip; }
function abrechnen({ uber, bolt, eintraege, auto, grenze = 0, prozent = 0, quellen = [] }, provision) {
  const summe = (art, kasse) => eintraege.filter(e => e.art === art && (!kasse || e.kasse === kasse)).reduce((a, e) => a + e.betrag, 0);
  const boltNet = boltNetto(bolt, provision), uberErg = uber.netto - uber.bar, boltErg = boltNet - bolt.bar;
  const mypos = summe('mypos'), pauschal = summe('pauschal', 'firma'), pauschalBar = summe('pauschal', 'fahrer');
  // Maut ist in Uber netto und Bolt netto schon enthalten: nur zum Ansehen, wird nicht dazugerechnet
  const mautUber = uber.maut || 0, mautBolt = bolt.maut, maut = mautUber + mautBolt;
  const zusammen = uberErg + boltErg + mypos + pauschal;
  // Umsatz vor Bargeld. Prozent nur von dem Teil, der über der Grenze liegt
  const umsatz = { uber: uber.netto, bolt: boltNet, mypos, pauschal: pauschal + pauschalBar };
  const basis = quellen.reduce((a, k) => a + umsatz[k], 0), ueber = prozent > 0 ? Math.max(0, basis - grenze) : 0, anteil = Math.round(ueber * prozent / 100);
  return { boltNet, uberBar: uber.bar, boltBar: bolt.bar, uberErg, boltErg, mypos, pauschal, pauschalBar, mautUber, mautBolt, maut, zusammen, auto, basis, ueber, anteil, auszahlung: zusammen - auto - anteil };
}
// Summen der ganzen Firma. R = Ergebnisse von abrechnen() für alle Fahrer
function firmaSummen(R) {
  const s = g => R.reduce((a, r) => a + g(r), 0);
  const uber = s(r => r.uberErg + r.uberBar), bolt = s(r => r.boltNet), mypos = s(r => r.mypos), privat = s(r => r.pauschal + r.pauschalBar);
  const auto = s(r => r.auto), anteil = s(r => r.anteil);
  return { uber, bolt, mypos, privat, umsatz: uber + bolt + mypos + privat, bar: s(r => r.uberBar + r.boltBar + r.pauschalBar), auto, anteil, firma: auto + anteil, maut: s(r => r.maut),
    ergebnis: s(r => r.auszahlung), zahlen: s(r => Math.max(r.auszahlung, 0)), bekommen: s(r => Math.max(-r.auszahlung, 0)) };
}
if (typeof module !== 'undefined') module.exports = { boltNetto, abrechnen, firmaSummen };
