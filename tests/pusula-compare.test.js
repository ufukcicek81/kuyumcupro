// Pusula işlem raporu ↔ Asil kasa karşılaştırması (yalnız sentetik veri).
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/asil-pusula-compare.js');

const H = ['FIRMA UNVANI', 'TIP', 'TARIHSAAT', 'RY', 'MIKTAR', 'Milyem', 'Has', 'Kur/Fiyat', 'Kur/Iscilik', 'Birim', 'TUTAR', '', 'Aciklama', 'miktar', 'tutar', 'iscilik', 'Sat.No'];
const rows = [
  H,
  ['0000002 - PESIN MUSTERI', 'MS', '06.12.2026 11:08:07', '', 1, 1605, 10570, 'CEYREK', 10570, 'TL.', 10570, '', 'SATIŞ-1', 1, 10570, 0, 1],
  ['0000002 - PESIN MUSTERI', 'NT', '06.12.2026 11:08:07', '', '', '', '', '', 1, 'TL.', 10570, '', '1', 10570, 10570, '', 1],
  ['0000008 - DOVIZ A-S', 'NT', '06.12.2026 11:18:54', '', 10656, 'TL.', '', 1, 66.6, 'GBP', 160, '', '', 10656, 160, '', 0],
  ['0000008 - DOVIZ A-S', 'NO', '06.12.2026 11:18:54', '', '', '', '', '', 66.6, 'GBP', 160, '', '', 160, 160, '', 0],
  ['0000008 - DOVIZ A-S', 'NT', '06.12.2026 14:03:20', '', 20, 'EUR', '', 54.5, 1, 'TL.', 1090, '', '', 20, 1090, '', 0],
  ['0000008 - DOVIZ A-S', 'NO', '06.12.2026 14:03:20', '', '', '', '', '', 1, 'TL.', 1090, '', '', 1090, 1090, '', 0],
  ['0000361 - BANKA', 'NO', '07.12.2026 10:28:01', '', '', '', '', '', 1, 'TL.', 10034, '', 'yazılmamış', 10034, 10034, '', 0],
  ['0000361 - BANKA', 'GH', '07.12.2026 10:30:00', '', '', '', '', '', 1, 'TL.', 5000, '', 'havale', 5000, 5000, '', 7],
  ['0000008 - DOVIZ A-S', 'NO', '06.12.2026 11:17:53', '', 4024.8, 'TL.', '', 1, 6291.93, 'HAS', 0.64, '', 'HURDA', 4024.8, 0.64, '', 0],
];

test('Pusula işlem raporundan nakit hareketleri doğru cins ve yönle okunur; kart/havale ve HAS atlanır', () => {
  const r = C.parsePusula(rows);
  assert.equal(r.ok, true);
  const k = r.moves.map((m) => `${m.cur}:${m.amount}`);
  assert.deepEqual(k, ['TL:10570', 'TL:10656', 'GBP:-160', 'EUR:20', 'TL:-1090', 'TL:-10034', 'TL:-4024.8']);
  assert.equal(r.moves[0].party, 'PESIN MUSTERI');
  assert.ok(r.moves[0].date.startsWith('2026-12-06'));
});

test('karşılaştırma: aynı tutar eşleşir, yakın tutar "tutarı farklı", kalanlar iki tarafta listelenir; fark toplamı tutar', () => {
  const p = C.parsePusula(rows).moves;
  const d = (h) => new Date(2026, 11, 6, h).toISOString();
  const a = [
    { cur: 'TL', amount: 10570, date: d(11), doc: 'SAT-1' },
    { cur: 'TL', amount: 10656, date: d(11), doc: 'DS-1' },
    { cur: 'GBP', amount: -160, date: d(11), doc: 'DS-1' },
    { cur: 'EUR', amount: 20, date: d(14), doc: 'DA-1' },
    { cur: 'TL', amount: -1100, date: d(14), doc: 'DA-1' }, // tutar farklı
    { cur: 'TL', amount: 23186, date: d(16), doc: 'NT-9' }, // yalnız Asil
  ];
  const r = C.compare(p, a);
  assert.equal(r.matched.length, 4);
  assert.equal(r.near.length, 1); assert.equal(r.near[0].diff, -10);
  assert.deepEqual(r.onlyPusula.map((x) => x.amount).sort(), [-10034, -4024.8].sort());
  assert.deepEqual(r.onlyAsil.map((x) => x.doc), ['NT-9']);
  const tl = r.summary.find((s) => s.cur === 'TL');
  const sumA = r.onlyAsil.filter((x) => x.cur === 'TL').reduce((n, x) => n + x.amount, 0);
  const sumP = r.onlyPusula.filter((x) => x.cur === 'TL').reduce((n, x) => n + x.amount, 0);
  const nearD = r.near.filter((x) => x.p.cur === 'TL').reduce((n, x) => n + x.diff, 0);
  assert.equal(Math.round((sumA - sumP + nearD) * 100) / 100, tl.diff, 'fark = Asil fazla − Pusula fazla + tutar farkları');
});

test('başlıksız dosyada anlaşılır hata döner', () => {
  const r = C.parsePusula([['a', 'b'], [1, 2]]);
  assert.equal(r.ok, false); assert.match(r.error, /TIP/);
});
