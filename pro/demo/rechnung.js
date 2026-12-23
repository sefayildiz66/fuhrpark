// Rechenkern der Demo-Abrechnung. Alle Beträge in Cent.
// Auszahlung = Umsatz × Anteil − Pauschale − Bargeld beim Fahrer ± Flughafen-Tickets
function boltNetto(b, provision) { return Math.round((b.fahrpreis - b.maut) * (100 - provision) / 100) + b.maut + b.tip; }
function abrechnen({ uber, bolt, eintraege, anteil, pauschale }, regeln) {
  const summe = art => eintraege.filter(e => e.art === art).reduce((a, e) => a + e.betrag, 0);
  const privat = summe('privat'), mypos = summe('mypos'), tickets = summe('ticket');
  const zaehlt = regeln.privat === 'umsatz';
  const boltNet = boltNetto(bolt, regeln.provision);
  const umsatz = uber.netto + boltNet + mypos + (zaehlt ? privat : 0);
  const fahreranteil = Math.round(umsatz * anteil / 100);
  const bar = uber.bar + bolt.bar + (zaehlt ? privat : 0);
  const ticketWert = regeln.tickets === 'zurueck' ? tickets : -tickets;
  const auszahlung = fahreranteil - pauschale - bar + ticketWert;
  return { privat, mypos, tickets, zaehlt, boltNet, umsatz, fahreranteil, pauschale, bar, ticketWert, auszahlung, firma: umsatz - fahreranteil + pauschale - ticketWert };
}
if (typeof module !== 'undefined') module.exports = { boltNetto, abrechnen };
