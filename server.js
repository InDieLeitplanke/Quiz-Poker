// WILD WEST POKER – Quiz-Poker im Saloon · Server ohne externe Pakete
// Start: node server.js   ->  http://localhost:3000
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const clients = new Map();

const START_CHIPS = 10000;
const EMOJIS = ['🤠','👢','🌵','🐎','🦅','🔫','💀','🃏','🥃','🚬','⭐','🐂'];
const BOT_NAMES = ['Bob','Ringo','Cassidy','Wyatt'];
const GUESS_TIME = 120; // Sekunden zum Schätzen

let S;
function reset() {
  S = { phase: 'lobby', hostId: null, players: [], round: 0, blinds: { small: 10, big: 20 },
        pool: [], cur: null, act: null, seq: [], pot: 0, bet: 0, dealer: -1,
        timerStart: null, timerEnd: null, log: '', winner: null, practice: false };
}
reset();

const P = id => S.players.find(p => p.id === id);
const mitChips = () => S.players.filter(p => p.chips > 0 && !p.out);
const inRunde = () => S.players.filter(p => p.inRound && !p.folded && !p.out);
const kannSetzen = p => p && p.inRound && !p.folded && !p.out && p.chips > 0;

function drawQ() {
  if (!S.pool.length) return { q: '(Keine Fragen mehr – Nachschub im Host-Panel)', a: null, h1: '–', h2: '–' };
  return S.pool.splice(Math.floor(Math.random() * S.pool.length), 1)[0];
}
function setTimer(sec) { S.timerStart = Date.now(); S.timerEnd = Date.now() + sec * 1000; }

/* ---------- Runde ---------- */
function startRound() {
  const al = mitChips();
  if (al.length <= 1) { S.phase = 'end'; S.winner = al[0] ? al[0].name : null; S.act = null; return; }
  S.round++;
  S.pot = 0; S.bet = 0; S.act = null;
  S.cur = { ...drawQ(), stage: 0 };
  S.players.forEach(p => { p.guess = undefined; p.folded = false; p.contributed = 0; p.done = false; p.inRound = p.chips > 0 && !p.out; });
  S.dealer = (S.dealer + 1) % al.length;
  S.seq = al.map(p => p.id);
  S.seq = S.seq.slice(S.dealer).concat(S.seq.slice(0, S.dealer)); // Reihenfolge ab Small Blind
  S.phase = 'question';
  setTimer(GUESS_TIME);
  S.log = `Runde ${S.round} – Schätzt eure Zahl!`;
}

function einsatz(p, betrag) {
  const z = Math.max(0, Math.min(Math.round(betrag), p.chips));
  p.chips -= z; p.contributed += z; S.pot += z;
  if (p.contributed > S.bet) S.bet = p.contributed;
  return z;
}

function beginBetting() {
  S.timerStart = S.timerEnd = null;
  S.players.forEach(p => p.done = false);
  let start = 0;
  if (S.cur.stage === 0) {
    // Blinds automatisch: erster Spieler Small Blind, zweiter Big Blind
    const sb = P(S.seq[0]), bb = P(S.seq[1]);
    if (sb) einsatz(sb, S.blinds.small);
    if (bb) einsatz(bb, S.blinds.big);
    S.bet = Math.max(S.bet, S.blinds.big);
    S.log = `${sb ? sb.name : '?'} setzt Small Blind ${S.blinds.small}, ${bb ? bb.name : '?'} Big Blind ${S.blinds.big}.`;
    start = 2 % S.seq.length;
  }
  S.act = null;
  nextActor(start - 1);
}

// nächster Spieler nach Position "von", der noch handeln muss
function nextActor(von) {
  if (inRunde().length <= 1) return auswerten();          // alle anderen gefoldet
  const n = S.seq.length;
  for (let k = 1; k <= n; k++) {
    const i = ((von + k) % n + n) % n, p = P(S.seq[i]);
    if (kannSetzen(p) && (!p.done || p.contributed < S.bet)) { S.act = { pid: p.id, pos: i }; S.phase = 'betting'; return; }
  }
  S.act = null;
  S.phase = 'reveal-ready';
  S.log = S.cur.stage < 3 ? `Setzrunde beendet – Topf ${S.pot}. Die Spielleitung deckt auf.` : `Letzte Setzrunde beendet – Topf ${S.pot}. Auswertung!`;
}
function weiter(p) { p.done = true; nextActor(S.act.pos); }

function auswerten() {
  S.act = null;
  const im = inRunde();
  let w;
  if (im.length === 1) w = im[0];
  else {
    const mitTipp = im.filter(p => typeof p.guess === 'number');
    if (!mitTipp.length || S.cur.a === null) { S.log = 'Kein Gewinner ermittelbar – der Topf wird zurückgegeben.'; im.forEach(p => { p.chips += p.contributed; }); S.pot = 0; S.phase = 'result'; return; }
    mitTipp.sort((a, b) => Math.abs(a.guess - S.cur.a) - Math.abs(b.guess - S.cur.a));
    const best = Math.abs(mitTipp[0].guess - S.cur.a);
    const gleich = mitTipp.filter(p => Math.abs(p.guess - S.cur.a) === best);
    if (gleich.length > 1) {
      const teil = Math.floor(S.pot / gleich.length);
      gleich.forEach(p => p.chips += teil);
      S.log = `🤝 Gleich nah dran: ${gleich.map(p => p.name).join(' & ')} teilen sich den Topf (${S.pot}). Lösung: ${S.cur.a}`;
      S.pot = 0; S.cur.stage = 3; S.phase = 'result'; return;
    }
    w = mitTipp[0];
  }
  w.chips += S.pot;
  S.log = `🏆 ${w.name} gewinnt den Topf von ${S.pot} Chips!` + (typeof w.guess === 'number' && S.cur.a !== null ? ` (Tipp ${w.guess}, Lösung ${S.cur.a})` : ' (alle anderen gefoldet)');
  S.pot = 0; S.cur.stage = 3; S.phase = 'result';
  S.players.forEach(p => { if (p.chips <= 0) p.inRound = false; });
}

/* ---------- Übungs-Bots ---------- */
setInterval(() => {
  if (!S.practice) return;
  let geaendert = false;
  S.players.filter(p => p.bot).forEach(p => {
    if (S.phase === 'question' && p.guess === undefined && p.inRound) {
      const base = S.cur.a ?? 100;
      p.guess = Math.max(1, Math.round(base * (0.5 + Math.random())));
      geaendert = true;
    }
  });
  if (S.phase === 'betting' && S.act) {
    const p = P(S.act.pid);
    if (p && p.bot) {
      const fehlt = S.bet - p.contributed, r = Math.random();
      if (fehlt > 0 && r < 0.12) { p.folded = true; S.log = `${p.name} foldet.`; }
      else if (r > 0.9 && p.chips > fehlt + S.blinds.big) { einsatz(p, fehlt + S.blinds.big); S.log = `${p.name} erhöht auf ${S.bet}.`; S.players.forEach(x => { if (x !== p) x.done = false; }); }
      else if (fehlt > 0) { einsatz(p, fehlt); S.log = `${p.name} callt.`; }
      else S.log = `${p.name} checkt.`;
      weiter(p); geaendert = true;
    }
  }
  if (geaendert) broadcast();
}, 1500);

/* ---------- Aktionen ---------- */
function act(m) {
  const id = m.id, host = id === S.hostId, me = P(id);
  const amZug = S.phase === 'betting' && S.act && S.act.pid === id && me;
  switch (m.type) {
    case 'host': if (!S.hostId && !me) S.hostId = id; break;
    case 'join':
      if (S.phase === 'lobby' && !me && !host && m.name)
        S.players.push({ id, name: String(m.name).slice(0, 20), fig: EMOJIS.includes(m.fig) ? m.fig : EMOJIS[0],
          chips: START_CHIPS, contributed: 0, bot: false, out: false, folded: false, inRound: false });
      break;
    case 'practice':
      if (host && S.phase === 'lobby') {
        S.practice = !S.practice;
        S.players = S.players.filter(p => !p.bot);
        if (S.practice) BOT_NAMES.forEach((n, i) => S.players.push({ id: 'bot' + i, name: n + ' (Bot)', fig: EMOJIS[i + 2],
          chips: START_CHIPS, contributed: 0, bot: true, out: false, folded: false, inRound: false }));
      }
      break;
    case 'addq':
      if (!host) break;
      String(m.text || '').split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
        const t = l.replace(/^\d+[.)]\s*/, '').split('|').map(x => x.trim());
        const zahl = Number(String(t[1] || '').replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
        S.pool.push({ q: t[0], a: t[1] && !isNaN(zahl) ? zahl : null, h1: t[2] || '–', h2: t[3] || '–' });
      });
      break;
    case 'start': if (host && (S.phase === 'lobby' || S.phase === 'result') && mitChips().length >= 2) startRound(); break;
    case 'guess':
      if (S.phase === 'question' && me && me.inRound && me.guess === undefined) {
        const n = Number(String(m.text).replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
        if (String(m.text).trim() !== '' && !isNaN(n)) me.guess = n;
      }
      break;
    case 'startsetzen': if (host && S.phase === 'question') beginBetting(); break;
    case 'blinds': if (host) { const s = Math.max(1, Math.round(m.small)); S.blinds = { small: s, big: s * 2 }; } break;
    case 'show':
      if (host && S.phase === 'reveal-ready') {
        if (S.cur.stage < 3) { S.cur.stage++; S.log = ['', 'Hint 1 aufgedeckt!', 'Hint 2 aufgedeckt!', 'Die Lösung ist raus!'][S.cur.stage]; beginBetting(); }
        else auswerten();
      }
      break;
    case 'check': if (amZug && me.contributed >= S.bet) { S.log = `${me.name} checkt.`; weiter(me); } break;
    case 'call': if (amZug) { const z = einsatz(me, S.bet - me.contributed); S.log = `${me.name} callt (${z}).`; weiter(me); } break;
    case 'raise':
      if (amZug) {
        const um = Math.max(S.blinds.big, Math.round(Number(m.amount) || 0));
        einsatz(me, S.bet - me.contributed + um);
        S.players.forEach(p => { if (p !== me) p.done = false; });
        S.log = me.chips === 0 ? `${me.name} geht ALL IN!` : `${me.name} erhöht auf ${S.bet}.`;
        weiter(me);
      }
      break;
    case 'allin':
      if (amZug && me.chips > 0) {
        const vorher = S.bet; einsatz(me, me.chips);
        if (S.bet > vorher) S.players.forEach(p => { if (p !== me) p.done = false; });
        S.log = `${me.name} geht ALL IN!`; weiter(me);
      }
      break;
    case 'fold': if (amZug) { me.folded = true; S.log = `${me.name} foldet.`; weiter(me); } break;
    case 'kick': case 'quit': {
      const t = m.type === 'kick' ? (host ? P(m.pid) : null) : me;
      if (!t) break;
      t.out = true; t.folded = true;
      S.log = m.type === 'kick' ? `${t.name} wurde aus dem Saloon geworfen.` : `${t.name} hat den Saloon verlassen.`;
      if (S.phase === 'lobby') S.players = S.players.filter(p => p !== t);
      else if (S.phase === 'betting' && S.act && S.act.pid === t.id) nextActor(S.act.pos);
      else if (S.phase === 'betting' && inRunde().length <= 1) auswerten();
      break;
    }
    case 'restart':
      if (host) {
        S.players = S.players.filter(p => !p.out);
        S.players.forEach(p => { p.chips = START_CHIPS; p.contributed = 0; p.folded = false; p.inRound = false; p.guess = undefined; });
        Object.assign(S, { phase: 'lobby', round: 0, cur: null, act: null, pot: 0, bet: 0, winner: null, log: '', dealer: -1 });
      }
      break;
    case 'reset': if (host) reset(); break;
  }
}

/* ---------- Sicht je Spieler (Tipps und Lösung geheim) ---------- */
function view(id) {
  const host = id === S.hostId;
  const v = { ...S, pool: undefined, poolCount: S.pool.length };
  v.players = S.players.map(p => ({ ...p, guess: (host || p.id === id || S.phase === 'result' || S.phase === 'end') ? p.guess : (p.guess === undefined ? undefined : 'versteckt') }));
  if (S.cur && !host) v.cur = { ...S.cur, a: S.cur.stage >= 3 ? S.cur.a : undefined, h1: S.cur.stage >= 1 ? S.cur.h1 : undefined, h2: S.cur.stage >= 2 ? S.cur.h2 : undefined };
  const p = S.act ? P(S.act.pid) : null;
  v.zug = p ? p.name : null; v.zugId = p ? p.id : null;
  return v;
}
const send = id => { const r = clients.get(id); if (r) r.write('data: ' + JSON.stringify(view(id)) + '\n\n'); };
const broadcast = () => clients.forEach((_, id) => send(id));

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const id = u.searchParams.get('id'); clients.set(id, res); send(id);
    req.on('close', () => { if (clients.get(id) === res) clients.delete(id); });
    return;
  }
  if (req.method === 'POST' && u.pathname === '/action') {
    let b = ''; req.on('data', c => b += c);
    req.on('end', () => { try { act(JSON.parse(b)); } catch (e) { console.error(e); } res.end('ok'); broadcast(); });
    return;
  }
  // Bilder ausliefern: /logo.png direkt, /bilder/xyz.png im Ordner
  if (/\.png$/i.test(u.pathname)) {
    const teile = u.pathname.replace(/^\/+/, '').split('/');
    const datei = path.join(__dirname, ...teile);
    // nur PNG-Dateien innerhalb des Projektordners
    if (datei.startsWith(__dirname) && /\.png$/i.test(datei)) {
      fs.readFile(datei, (e, d) => {
        if (e) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' }); res.end(d);
      });
      return;
    }
  }
  fs.readFile(path.join(__dirname, 'index.html'), (e, d) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(d);
  });
}).listen(PORT, () => console.log('Wild West Poker läuft auf http://localhost:' + PORT));
setInterval(() => clients.forEach(r => r.write(':\n\n')), 20000);
