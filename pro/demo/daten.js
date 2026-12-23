// Erfundene Beispieldaten. Kein echter Fahrer, kein echter Betrag.
const WOCHEN = ['2026-12-14', '2026-12-07', '2026-11-30'];
const FAHRER = [
  { id: 'mario', name: 'Mario Huber', auto: 50000, grenze: 0, prozent: 0, quellen: ['uber', 'bolt'] },
  { id: 'goran', name: 'Goran Petrović', auto: 50000, grenze: 120000, prozent: 10, quellen: ['uber', 'bolt'] },
  { id: 'emre', name: 'Emre Aydın', auto: 45000, grenze: 0, prozent: 0, quellen: ['uber', 'bolt'] },
  { id: 'daniel', name: 'Daniel Koller', auto: 50000, grenze: 120000, prozent: 10, quellen: ['uber', 'bolt'] },
  { id: 'stefan', name: 'Stefan Bauer', auto: 50000, grenze: 0, prozent: 0, quellen: ['uber', 'bolt'] },
];
// [Uber netto, Uber bar, Bolt Fahrpreis, Bolt bar, Bolt Maut, Trinkgeld, Uber Maut (schon im Uber netto)]
const PLATTFORM = {
  '2026-12-14': { mario: [100000, 30000, 120000, 20000, 0, 1600, 528], goran: [48915, 9730, 91280, 41260, 580, 900, 264], emre: [72480, 21350, 38790, 12940, 0, 600, 0], daniel: [83125, 18240, 65940, 22480, 1740, 2100, 792], stefan: [39670, 11290, 52310, 28850, 0, 350, 264] },
  '2026-12-07': { mario: [57830, 12410, 81260, 30440, 580, 1200, 264], goran: [51240, 13120, 84730, 35970, 1160, 750, 0], emre: [68950, 17680, 42180, 15310, 580, 850, 264], daniel: [90310, 21450, 58820, 19760, 580, 1650, 528], stefan: [44180, 9870, 61540, 25230, 580, 500, 0] },
  '2026-11-30': { mario: [65490, 16230, 69870, 24890, 580, 950, 264], goran: [46380, 8940, 97650, 44120, 1740, 1100, 264], emre: [70120, 19870, 35460, 11780, 0, 400, 0], daniel: [78640, 15320, 72110, 27640, 1160, 1900, 528], stefan: [41950, 12640, 48970, 21460, 0, 200, 264] },
};
// [Woche, Fahrer, Art, Betrag, Tag 0 = Montag, Notiz, wer hat kassiert (nur Privatfahrt)]
const EINTRAEGE = [
  ['2026-12-14', 'mario', 'mypos', 15000, 5, ''], ['2026-12-14', 'mario', 'pauschal', 8000, 1, 'Schwechat, Stammkunde', 'firma'],
  ['2026-12-14', 'goran', 'pauschal', 3600, 2, '', 'firma'], ['2026-12-14', 'goran', 'mypos', 4180, 3, ''],
  ['2026-12-14', 'emre', 'mypos', 8920, 6, 'Wochensumme'], ['2026-12-14', 'emre', 'ticket', 380, 2, ''],
  ['2026-12-14', 'daniel', 'pauschal', 12000, 5, 'Hochzeit', 'firma'], ['2026-12-14', 'daniel', 'pauschal', 4500, 3, '', 'fahrer'], ['2026-12-14', 'daniel', 'ticket', 1140, 4, '3 Tickets'],
  ['2026-12-07', 'mario', 'mypos', 5270, 3, ''], ['2026-12-07', 'goran', 'pauschal', 4200, 5, '', 'firma'], ['2026-12-07', 'emre', 'ticket', 760, 1, '2 Tickets'], ['2026-12-07', 'daniel', 'mypos', 7430, 6, ''], ['2026-12-07', 'stefan', 'pauschal', 3000, 4, '', 'firma'],
  ['2026-11-30', 'mario', 'pauschal', 3900, 2, '', 'firma'], ['2026-11-30', 'goran', 'ticket', 380, 0, ''], ['2026-11-30', 'daniel', 'pauschal', 4800, 5, '', 'firma'], ['2026-11-30', 'stefan', 'mypos', 2960, 3, ''],
];
