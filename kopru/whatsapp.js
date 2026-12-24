// Asil Kuyumcu Köprü — WhatsApp (gayriresmî, WhatsApp Web bağlantısı)
//
// Dükkân bilgisayarındaki köprü, WhatsApp'a "bağlı cihaz" olarak bağlanır (QR kod ile).
// Program mesajı köprüye gönderir, köprü WhatsApp'tan iletir. Ücretsizdir; ancak WhatsApp'ın
// resmî yolu değildir — numara kısıtlanabilir. Bu yüzden bildirimler için AYRI bir hat önerilir.
// Toplu / reklam mesajı göndermeyin. Gönderimler sıraya alınır ve aralıklı gönderilir.
'use strict';
const path = require('path');
const fs = require('fs');

const AUTH_DIR = path.join(__dirname, 'wa-oturum');
let lib = null;           // { baileys, pino, QR }
let sock = null;
let starting = null;
let status = 'kapalı';    // kapalı | bağlanıyor | qr | bağlı | hata
let qrDataUrl = '';
let me = '';
let lastError = '';
let queue = Promise.resolve();
let lastSendAt = 0;
let daily = { day: '', count: 0 };
let opts = { minIntervalMs: 4000, dailyLimit: 300, sendWaitMs: 45000, log: () => {} };
let reconnectTimer = null;
let failCount = 0;        // açılmadan art arda kopma sayısı (bekleme süresini uzatır)
let lastCode = 0;
let waVersion = null;     // { version, at }

// Gelen mesajlar (müşterinin "ONAY" cevabı gibi) diske yazılır: program kapalıyken gelenler de sonra okunur.
let inboxFile = path.join(__dirname, 'wa-gelen.json');
let lidFile = path.join(__dirname, 'wa-lid.json');
let inboxList = null;
let lidMap = null;
const digits = (j) => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '');
function readJson(file, fallback) { if (!file) return fallback; try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } }
function writeJson(file, value) { if (!file) return; try { fs.writeFileSync(file, JSON.stringify(value)); } catch (_) {} }
function loadInbox() { if (!inboxList) { inboxList = readJson(inboxFile, []); if (!Array.isArray(inboxList)) inboxList = []; } return inboxList; }
function loadLid() { if (!lidMap) { lidMap = readJson(lidFile, {}); if (!lidMap || typeof lidMap !== 'object') lidMap = {}; } return lidMap; }
function textOf(msg) {
  msg = msg || {};
  if (msg.ephemeralMessage) msg = msg.ephemeralMessage.message || {};
  return String(msg.conversation || (msg.extendedTextMessage && msg.extendedTextMessage.text)
    || (msg.buttonsResponseMessage && msg.buttonsResponseMessage.selectedDisplayText)
    || (msg.templateButtonReplyMessage && msg.templateButtonReplyMessage.selectedDisplayText) || '').trim();
}
function onIncoming(m) {
  if (!m || !m.key || m.key.fromMe) return;
  const rj = String(m.key.remoteJid || '');
  if (rj.endsWith('@g.us') || rj === 'status@broadcast' || rj.endsWith('@newsletter')) return;
  const text = textOf(m.message);
  if (!text) return;
  // Yeni WhatsApp sürümleri numara yerine gizli kimlik (@lid) verebilir; gerçek numara ayrı alanda gelir.
  const pnJid = [m.key.senderPn, m.key.remoteJidAlt, m.key.participantPn, rj].find((x) => x && String(x).endsWith('@s.whatsapp.net')) || '';
  const lid = rj.endsWith('@lid') ? digits(rj) : '';
  const from = digits(pnJid) || (lid && loadLid()[lid]) || '';
  const msg = m.message && m.message.ephemeralMessage ? m.message.ephemeralMessage.message || {} : (m.message || {});
  const ctx = (msg.extendedTextMessage && msg.extendedTextMessage.contextInfo) || {};
  const list = loadInbox();
  const id = String(m.key.id || '');
  if (id && list.some((x) => x.id === id)) return;
  list.push({ id, from, lid, text: text.slice(0, 500), ts: Number(m.messageTimestamp || 0) * 1000 || Date.now(), quoted: String(ctx.stanzaId || '') });
  if (list.length > 1000) list.splice(0, list.length - 1000);
  writeJson(inboxFile, list);
  opts.log(`WhatsApp mesaj geldi: ${from || rj} · ${text.slice(0, 40)}`);
}
function inbox(since) { return loadInbox().filter((x) => x.ts > Number(since || 0)).slice(-200); }

async function loadLib() {
  if (lib) return lib;
  try {
    const baileys = await import('@whiskeysockets/baileys');
    const pino = (await import('pino')).default;
    const qr = await import('qrcode');
    lib = { baileys, pino, QR: qr.default || qr };
    return lib;
  } catch (e) {
    throw new Error('WhatsApp modülü kurulu değil. C:\\kopru\\WHATSAPP_KUR.bat dosyasını çalıştırın.');
  }
}

/* WhatsApp olayları ayrıca whatsapp.log dosyasına yazılır (pencere kapansa da kopma sebebi sonradan okunur; 1 MB'ı geçince eski yarısı silinir). */
let logFile = path.join(__dirname, 'whatsapp.log');
function fileLog(line) {
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, new Date().toLocaleString('tr-TR') + '  ' + line + '\n');
    const st = fs.statSync(logFile);
    if (st.size > 1024 * 1024) { const t = fs.readFileSync(logFile, 'utf8'); fs.writeFileSync(logFile, t.slice(Math.floor(t.length / 2))); }
  } catch (_) {}
}
function configure(o = {}) {
  const base = typeof o.log === 'function' ? o.log : opts.baseLog || (() => {});
  opts = {
    ...opts,
    minIntervalMs: Math.max(1000, Number(o.waMinIntervalMs || opts.minIntervalMs)),
    dailyLimit: Math.max(1, Number(o.waDailyLimit || opts.dailyLimit)),
    sendWaitMs: Math.max(0, Number(o.waSendWaitMs != null ? o.waSendWaitMs : opts.sendWaitMs)),
    baseLog: base,
    log: (m) => { fileLog(m); base(m); }
  };
}

/* WhatsApp, eski WhatsApp Web sürümüyle gelen bağlantıyı reddeder (405): QR hiç gelmez, köprü sürekli "bağlanıyor" kalır.
   Bu yüzden her başlangıçta güncel sürüm web.whatsapp.com'dan alınır (6 saat saklanır); alınamazsa kütüphanenin sürümü kullanılır. */
async function latestVersion(baileys) {
  if (waVersion && Date.now() - waVersion.at < 6 * 3600e3) return waVersion.version;
  const f = baileys.fetchLatestWaWebVersion || baileys.fetchLatestBaileysVersion;
  if (typeof f !== 'function') return undefined;
  try {
    const r = await Promise.race([f(), new Promise((_, rej) => setTimeout(() => rej(new Error('zaman aşımı')), 10000))]);
    if (r && Array.isArray(r.version)) { waVersion = { version: r.version, at: Date.now() }; opts.log('WhatsApp Web sürümü: ' + r.version.join('.')); return r.version; }
  } catch (e) { opts.log('WhatsApp Web sürümü alınamadı (' + (e.message || e) + '); kütüphane sürümü kullanılacak.'); }
  return waVersion ? waVersion.version : undefined;
}
function wipeSession() { try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch (_) {} }
function scheduleReconnect(ms) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => { reconnectTimer = null; start().catch(e => { status = 'hata'; lastError = String(e.message || e); }); }, ms);
}
/* Bağlantı kısa süre koptuysa (internet kesintisi, bilgisayar uykudan uyandı) mesaj hemen reddedilmez:
   oturum varsa yeniden bağlanma hemen başlatılır ve bağlanana kadar beklenir (en çok sendWaitMs). QR bekleniyorsa beklenmez. */
async function waitConnected(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (sock && status === 'bağlı') return true;
    if (status === 'qr' || !hasSession()) return false;
    if (!sock && !starting) { clearTimeout(reconnectTimer); reconnectTimer = null; start().catch(() => {}); }
    await new Promise(r => setTimeout(r, 500));
  }
  return !!(sock && status === 'bağlı');
}
/* Bekçi: oturum varken bağlantı düşmüş ve yeniden deneme kurulmamışsa (ör. hata sonrası) dakikada bir yeniden bağlanır.
   Bilgisayar uykudan uyanınca (saat sıçraması) "bağlı" görünen ama ölmüş bağlantı kapatılır, yenisi kurulur. */
let lastTick = Date.now();
let connectingSince = 0;
const watchdog = setInterval(() => {
  const now = Date.now(), slept = now - lastTick > 90000; lastTick = now;
  try {
    if (slept && sock && status === 'bağlı') { opts.log('WhatsApp: bilgisayar uykudan uyandı, bağlantı yenileniyor.'); try { sock.end(new Error('uykudan uyandı')); } catch (_) {} return; }
    // "Bağlı" görünen ama soketi kapanmış bağlantı (ağ değişti, modem yeniden başladı): kapatılır, yeniden bağlanılır.
    if (sock && status === 'bağlı' && sock.ws && sock.ws.isOpen === false && sock.ws.isConnecting !== true) { opts.log('WhatsApp: bağlantı sessizce kapanmış, yenileniyor.'); try { sock.end(new Error('soket kapalı')); } catch (_) {} return; }
    // Uzun süre "bağlanıyor"da takılı kaldıysa (olay gelmedi) soket yenilenir.
    if (sock && status === 'bağlanıyor' && connectingSince && now - connectingSince > 120000) { opts.log('WhatsApp: bağlantı 2 dakikadır kurulamadı, yeniden deneniyor.'); connectingSince = 0; const old = sock; sock = null; try { old.end(new Error('bağlanma zaman aşımı')); } catch (_) {} start().catch(() => {}); return; }
    if (!sock && !starting && !reconnectTimer && status !== 'qr' && status !== 'kapalı' && hasSession()) start().catch(() => {});
  } catch (_) {}
}, 30000);
if (watchdog.unref) watchdog.unref();

function hasSession() { try { return fs.existsSync(path.join(AUTH_DIR, 'creds.json')); } catch (_) { return false; } }

async function start() {
  if (sock || starting) return starting;
  starting = (async () => {
    const { baileys, pino, QR } = await loadLib();
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, DisconnectReason, Browsers, makeCacheableSignalKeyStore } = baileys;
    status = 'bağlanıyor'; lastError = ''; connectingSince = Date.now();
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const version = await latestVersion(baileys);
    const logger = pino({ level: 'silent' });
    /* Kararlılık: anahtarlar bellekte önbelleklenir (disk yarışında oturum bozulmaz), bağlantı 20 sn'de bir canlı tutulur,
       yavaş internette 60 sn beklenir; eski mesaj isteği boş cevaplanır (yeniden deneme döngüsü olmaz). */
    const s = makeWASocket({
      ...(version ? { version } : {}),
      auth: typeof makeCacheableSignalKeyStore === 'function' && state && state.keys ? { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) } : state,
      logger,
      keepAliveIntervalMs: 20000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 2000,
      getMessage: async () => undefined,
      emitOwnEvents: false,
      browser: Browsers && Browsers.windows ? Browsers.windows('Asil Kuyumcu') : ['Asil Kuyumcu', 'Desktop', '1.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false
    });
    sock = s;
    s.ev.on('creds.update', saveCreds);
    s.ev.on('messages.upsert', (u) => { try { ((u && u.messages) || []).forEach(onIncoming); } catch (_) {} });
    s.ev.on('connection.update', async (u) => {
      if (u.qr) {
        status = 'qr';
        try { qrDataUrl = await QR.toDataURL(u.qr, { margin: 1, width: 280 }); } catch (_) { qrDataUrl = ''; }
        opts.log('WhatsApp: QR kod hazır — programdan okutun.');
      }
      if (u.connection === 'open') {
        status = 'bağlı'; qrDataUrl = ''; lastError = ''; failCount = 0; lastCode = 0; connectingSince = 0;
        me = String((s.user && s.user.id) || '').split(':')[0].split('@')[0];
        opts.log(`WhatsApp bağlandı: ${me}`);
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
        lastError = (u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.message) || '';
        lastCode = Number(code || 0);
        if (sock === s) sock = null;
        try { s.end(undefined); } catch (_) {}
        const R = DisconnectReason || {};
        if (code === R.loggedOut) {
          status = 'kapalı'; me = ''; qrDataUrl = ''; failCount = 0; wipeSession();
          opts.log('WhatsApp oturumu kapatıldı (telefondan çıkış). Yeniden bağlamak için QR okutun.');
          return;
        }
        if (code === R.connectionReplaced) {
          // Aynı oturum başka yerde açıldı (ör. ikinci bir köprü penceresi): birbirini düşürmemek için hemen denemez.
          status = 'hata'; lastError = 'WhatsApp bağlantısı başka bir yerde açıldı (ikinci köprü penceresi açık olabilir). 1 dakika sonra tekrar denenecek.';
          opts.log(lastError); scheduleReconnect(60000); return;
        }
        if (code === R.restartRequired) { status = 'bağlanıyor'; opts.log('WhatsApp: QR okundu, bağlantı yenileniyor…'); scheduleReconnect(500); return; }
        failCount++;
        /* Oturum artık kendiliğinden SİLİNMEZ (her kopmada QR okutma derdi buydu). Yalnız telefondan çıkış (loggedOut) ya da
           art arda 5 kez "bozuk oturum" (badSession / multideviceMismatch) gelirse silinir. Reddedilen sürümde (405) güncel sürüm yeniden alınır. */
        if ((code === R.badSession || code === R.multideviceMismatch) && failCount >= 5 && hasSession()) { wipeSession(); opts.log(`WhatsApp oturumu açılamadı (kod ${code}); oturum sıfırlandı, yeni QR kod hazırlanıyor.`); }
        if (code === 405 || failCount % 4 === 0) waVersion = null;
        if (code === R.forbidden) { lastError = 'WhatsApp bu numarayı geçici olarak kısıtlamış olabilir (403). Telefondaki WhatsApp\'ı kontrol edin.'; }
        const wait = Math.min(60000, 3000 * Math.pow(2, Math.min(failCount - 1, 5)));
        status = 'bağlanıyor'; connectingSince = Date.now() + wait;
        opts.log(`WhatsApp bağlantısı koptu (kod ${code || '?'}${lastError ? ': ' + lastError : ''}); ${Math.round(wait / 1000)} sn sonra yeniden denenecek.`);
        scheduleReconnect(wait);
      }
    });
  })();
  try { await starting; } catch (e) { status = 'hata'; lastError = String(e.message || e); sock = null; throw e; } finally { starting = null; }
}

function info() {
  return { status, qr: status === 'qr' ? qrDataUrl : '', me, error: lastError || undefined, code: lastCode || undefined, tries: failCount || undefined, sentToday: daily.day === today() ? daily.count : 0, dailyLimit: opts.dailyLimit };
}

const today = () => new Date().toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d[0] === '0') d = '9' + d;
  else if (d.length === 10 && d[0] === '5') d = '90' + d;
  return d.length >= 11 ? d : '';
}

function send(phone, text) {
  const job = queue.then(async () => {
    if ((!sock || status !== 'bağlı') && !(opts.sendWaitMs && await waitConnected(opts.sendWaitMs))) {
      if (status === 'qr' || !hasSession()) throw new Error('WhatsApp bağlı değil. Programda WhatsApp Ayarları → QR kodu okutun.');
      throw new Error('WhatsApp bağlantısı koptu, yeniden bağlanıyor' + (lastError ? ' (' + lastError + ')' : '') + '. Biraz sonra tekrar Gönder\'e basın; düzelmezse köprü penceresini kapatıp açın.');
    }
    const num = normPhone(phone);
    if (!num) throw new Error('Geçersiz telefon numarası');
    const msg = String(text || '').trim();
    if (!msg) throw new Error('Mesaj boş');
    if (daily.day !== today()) daily = { day: today(), count: 0 };
    if (daily.count >= opts.dailyLimit) throw new Error(`Günlük mesaj sınırı (${opts.dailyLimit}) doldu`);
    const wait = lastSendAt + opts.minIntervalMs + Math.floor(Math.random() * 1500) - Date.now();
    if (wait > 0) await sleep(wait);
    const jid = num + '@s.whatsapp.net';
    const found = await sock.onWhatsApp(jid);
    const r = Array.isArray(found) ? found[0] : found;
    if (!r || !r.exists) throw new Error(`${num} numarası WhatsApp kullanmıyor`);
    if (r.lid) { const map = loadLid(), l = digits(r.lid); if (l && map[l] !== num) { map[l] = num; writeJson(lidFile, map); } }
    const res = await sock.sendMessage(r.jid || jid, { text: msg });
    lastSendAt = Date.now(); daily.count++;
    opts.log(`WhatsApp gönderildi → ${num}`);
    return { ok: true, id: res && res.key && res.key.id, to: num };
  });
  queue = job.catch(() => {});
  return job;
}

async function logout() {
  try { if (sock) await sock.logout(); } catch (_) {}
  clearTimeout(reconnectTimer); failCount = 0; lastCode = 0;
  sock = null; status = 'kapalı'; me = ''; qrDataUrl = '';
  wipeSession();
  return { ok: true };
}

// Testler için: sahte kütüphane / soket.
function _setLib(l) { lib = l; }
function _reset(files) { logFile = (files && files.log) || null; connectingSince = 0; inboxList = null; lidMap = null; if (files !== undefined) { inboxFile = files && files.inbox; lidFile = files && files.lid; } clearTimeout(reconnectTimer); failCount = 0; lastCode = 0; waVersion = null; sock = null; starting = null; status = 'kapalı'; qrDataUrl = ''; me = ''; lastError = ''; queue = Promise.resolve(); lastSendAt = 0; daily = { day: '', count: 0 }; }

module.exports = { configure, start, info, send, logout, hasSession, normPhone, inbox, _onIncoming: onIncoming, _setLib, _reset };
