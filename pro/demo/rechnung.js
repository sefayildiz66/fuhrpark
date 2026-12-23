// Rechenkern der Demo-Abrechnung. Alle Beträge in Cent.
// (Uber netto − bar) + (Bolt netto − bar) + myPOS + Pauschalfahrten + Flughafen-Tickets − Autopauschale = Fahrer bekommt
function boltNetto(b, provision) { return Math.round((b.fahrpreis - b.maut) * (100 - provision) / 100) + b.maut + b.tip; }
function abrechnen({ uber, bolt, eintraege, auto }, provision) {
  const summe = (art, kasse) => eintraege.filter(e => e.art === art && (!kasse || e.kasse === kasse)).reduce((a, e) => a + e.betrag, 0);
  const boltNet = boltNetto(bolt, provision), uberErg = uber.netto - uber.bar, boltErg = boltNet - bolt.bar;
  const mypos = summe('mypos'), tickets = summe('ticket'), pauschal = summe('pauschal', 'firma'), pauschalBar = summe('pauschal', 'fahrer');
  // Maut ist in Uber netto und Bolt netto schon enthalten: nur zum Ansehen, wird nicht dazugerechnet
  const mautUber = uber.maut || 0, mautBolt = bolt.maut, maut = mautUber + mautBolt;
  const zusammen = uberErg + boltErg + mypos + pauschal + tickets;
  return { boltNet, uberErg, boltErg, mypos, tickets, pauschal, pauschalBar, mautUber, mautBolt, maut, zusammen, auto, auszahlung: zusammen - auto };
}
if (typeof module !== 'undefined') module.exports = { boltNetto, abrechnen };
