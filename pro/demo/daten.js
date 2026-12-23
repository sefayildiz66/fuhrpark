// Erfundene Beispieldaten. Kein echter Fahrer, kein echter Betrag.
const WOCHEN = ['2026-12-14', '2026-12-07', '2026-11-30'];
const FAHRER = [
  { id: 'mario', name: 'Mario Huber', anteil: 50, pauschale: 0 },
  { id: 'goran', name: 'Goran Petrović', anteil: 50, pauschale: 0 },
  { id: 'emre', name: 'Emre Aydın', anteil: 45, pauschale: 0 },
  { id: 'daniel', name: 'Daniel Koller', anteil: 100, pauschale: 65000 },
  { id: 'stefan', name: 'Stefan Bauer', anteil: 100, pauschale: 55000 },
];
// [Uber netto, Uber bar, Bolt Fahrpreis, Bolt bar, Maut, Trinkgeld]
const PLATTFORM = {
  '2026-12-14': { mario: [61240, 14860, 74350, 26120, 1160, 1450], goran: [48915, 9730, 91280, 41260, 580, 900], emre: [72480, 21350, 38790, 12940, 0, 600], daniel: [83125, 18240, 65940, 22480, 1740, 2100], stefan: [39670, 11290, 52310, 28850, 0, 350] },
  '2026-12-07': { mario: [57830, 12410, 81260, 30440, 580, 1200], goran: [51240, 13120, 84730, 35970, 1160, 750], emre: [68950, 17680, 42180, 15310, 580, 850], daniel: [90310, 21450, 58820, 19760, 580, 1650], stefan: [44180, 9870, 61540, 25230, 580, 500] },
  '2026-11-30': { mario: [65490, 16230, 69870, 24890, 580, 950], goran: [46380, 8940, 97650, 44120, 1740, 1100], emre: [70120, 19870, 35460, 11780, 0, 400], daniel: [78640, 15320, 72110, 27640, 1160, 1900], stefan: [41950, 12640, 48970, 21460, 0, 200] },
};
// [Woche, Fahrer, Art, Betrag, Tag 0 = Montag, Notiz]
const EINTRAEGE = [
  ['2026-12-14', 'mario', 'privat', 4500, 1, 'Schwechat, Stammkunde'], ['2026-12-14', 'mario', 'privat', 2800, 4, ''], ['2026-12-14', 'mario', 'mypos', 6350, 5, ''], ['2026-12-14', 'mario', 'ticket', 760, 1, '2 Tickets'],
  ['2026-12-14', 'goran', 'privat', 3600, 2, ''], ['2026-12-14', 'goran', 'mypos', 4180, 3, ''],
  ['2026-12-14', 'emre', 'mypos', 8920, 6, 'Wochensumme'], ['2026-12-14', 'emre', 'ticket', 380, 2, ''],
  ['2026-12-14', 'daniel', 'privat', 5200, 5, 'Hochzeit'], ['2026-12-14', 'daniel', 'ticket', 1140, 4, '3 Tickets'],
  ['2026-12-07', 'mario', 'mypos', 5270, 3, ''], ['2026-12-07', 'goran', 'privat', 4200, 5, ''], ['2026-12-07', 'emre', 'ticket', 760, 1, '2 Tickets'], ['2026-12-07', 'daniel', 'mypos', 7430, 6, ''], ['2026-12-07', 'stefan', 'privat', 3000, 4, ''],
  ['2026-11-30', 'mario', 'privat', 3900, 2, ''], ['2026-11-30', 'goran', 'ticket', 380, 0, ''], ['2026-11-30', 'daniel', 'privat', 4800, 5, ''], ['2026-11-30', 'stefan', 'mypos', 2960, 3, ''],
];
