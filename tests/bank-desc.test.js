// Havale açıklama kontrolü (bankDescCheckV7): index.html içindeki fonksiyonlar alınıp sentetik açıklamalarla denenir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const grab = (name) => {
  const i = src.indexOf('  function ' + name + '(');
  assert.ok(i >= 0, name + ' bulunamadı');
  let depth = 0;
  for (let k = src.indexOf('{', i); k < src.length; k++) {
    if (src[k] === '{') depth++;
    if (src[k] === '}' && !--depth) return src.slice(i, k + 1);
  }
  throw new Error(name);
};
const consts = src.match(/const BANK_RISK_DEF_V7=.*\n/)[0] + src.match(/const BANK_OK_DEF_V7=.*\n/)[0];
const check = new Function('state', consts + ['bankWatchCfgV7', 'bankNormV7', 'bankTcValidV7', 'bankDescCheckV7', 'bankFlatNameV7', 'bankSenderGuessV7'].map(grab).join('\n') + '\nreturn bankDescCheckV7;')({});

// Sentetik, sağlama hanesi tutan TC (gerçek kişi değildir)
const tc = (() => { const d = '123456789'.split('').map(Number); const o = d[0] + d[2] + d[4] + d[6] + d[8], e = d[1] + d[3] + d[5] + d[7]; d.push(((o * 7 - e) % 10 + 10) % 10); d.push(d.reduce((a, b) => a + b, 0) % 10); return d.join(''); })();

test('boşluklu açıklama uygun', () => {
  assert.equal(check('AHMET YILMAZ ALTIN ÖDEMESİ ' + tc).level, 'uygun');
});

test('boşluksuz yazılmış açıklama da uygun sayılır', () => {
  const r = check('ahmetyılmazaltınödemesieldenteslimaldım' + tc);
  assert.equal(r.level, 'uygun', r.msg);
});

test('boşluksuz ama isimsiz açıklama: isim eksik', () => {
  assert.match(check('altınödemesi' + tc).msg, /isim soyisim yok/);
});

test('boşluksuz isim var, ödeme sözü yok: açıklama eksik', () => {
  assert.match(check('ahmetyılmaz' + tc).msg, /altın ödemesi/);
});

test('riskli söz yine kırmızı uyarı verir', () => {
  assert.equal(check('AHMET YILMAZ BORÇ ' + tc).level, 'risk');
});

const consts2 = consts + src.match(/  const TR_FIRST_NAMES_V8=.*\n/)[0];
const flatName = (customers) => new Function('state', consts2 + ['bankWatchCfgV7', 'bankNormV7', 'bankFlatSenderV8'].map(grab).join('\n') + '\nreturn bankFlatSenderV8;')({ customers });

test('boşluksuz açıklamadan isim çıkarılır ve adlara bölünür', () => {
  const f = flatName([]);
  assert.equal(f('halilibrahimyıldırımaltınödemesieldenteslimaldım' + tc), 'HALİL İBRAHİM YILDIRIM');
  assert.equal(f('mehmetdemiraltinodemesi'), 'MEHMET DEMİR');
  assert.equal(f('xqzwvbnmkaltınödemesi'), '', 'tanınmayan harf dizisi isim sayılmaz');
  assert.equal(f('AHMET YILMAZ ALTIN ÖDEMESİ'), '', 'boşluklu açıklama başka yoldan okunur');
});

test('boşluksuz isim kayıtlı cari adıyla eşleşirse cari adı kullanılır', () => {
  assert.equal(flatName([{ name: 'AYŞE KAYA' }])('ayşekayaziynet'), 'AYŞE KAYA');
});
