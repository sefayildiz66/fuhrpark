// Rechenkern der Demo-Abrechnung. Alle Beträge in Cent.
// (Uber netto − bar) + (Bolt netto − bar) + myPOS + Privatfahrten + Flughafen-Tickets − Autopauschale − Prozent vom Umsatz über der Grenze = Fahrer bekommt
function boltNetto(b, provision) { return Math.round((b.fahrpreis - b.maut) * (100 - provision) / 100) + b.maut + b.tip; }
function abrechnen({ uber, bolt, eintraege, auto, grenze = 0, prozent = 0, quellen = [] }, provision) {
  const summe = (art, kasse) => eintraege.filter(e => e.art === art && (!kasse || e.kasse === kasse)).reduce((a, e) => a + e.betrag, 0);
  const boltNet = boltNetto(bolt, provision), uberErg = uber.netto - uber.bar, boltErg = boltNet - bolt.bar;
  const mypos = summe('mypos'), tickets = summe('ticket'), pauschal = summe('pauschal', 'firma'), pauschalBar = summe('pauschal', 'fahrer');
  // Maut ist in Uber netto und Bolt netto schon enthalten: nur zum Ansehen, wird nicht dazugerechnet
  const mautUber = uber.maut || 0, mautBolt = bolt.maut, maut = mautUber + mautBolt;
  const zusammen = uberErg + boltErg + mypos + pauschal + tickets;
  // Umsatz vor Bargeld. Prozent nur von dem Teil, der über der Grenze liegt
  const umsatz = { uber: uber.netto, bolt: boltNet, mypos, pauschal: pauschal + pauschalBar };
  const basis = quellen.reduce((a, k) => a + umsatz[k], 0), ueber = prozent > 0 ? Math.max(0, basis - grenze) : 0, anteil = Math.round(ueber * prozent / 100);
  return { boltNet, uberErg, boltErg, mypos, tickets, pauschal, pauschalBar, mautUber, mautBolt, maut, zusammen, auto, basis, ueber, anteil, auszahlung: zusammen - auto - anteil };
}
if (typeof module !== 'undefined') module.exports = { boltNetto, abrechnen };
