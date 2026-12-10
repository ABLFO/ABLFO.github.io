(() => {
"use strict";

/* ===================================================================
   TGA Chanukah Raffle: one page, two views.
   - Watch view (the plain link): anyone can follow each night's drawing.
   - Organizer view (the link ending in #run): password page, then the draw desk.
   Each change is signed with the organizer's key (unlocked by the password)
   and sent through ntfy.sh; every open copy updates within a second.
   A GitHub workflow keeps a lasting copy of the latest results in state.json.
   =================================================================== */

/* ---------- Raffle definition (from causematch.com/tgacr26) ---------- */
const PRIZES = {
  1: { name: "Summer On Us", tier: "Gold", blurb: "One session of sleepaway camp this coming summer (up to $3,500)" },
  2: { name: "Crowning Glory", tier: "Gold", blurb: "A beautiful new sheitel (up to $2,000)" },
  3: { name: "Siyum Hashas", tier: "Gold", blurb: "A seat at the Siyum Hashas this summer, transportation included" },
  4: { name: "Getaway for 2", tier: "Gold", blurb: "Domestic flights and a hotel stay for two" },
  5: { name: "Grill Master", tier: "Silver", blurb: "A new meat smoker and a selection of meat to get you started" },
  6: { name: "Shopping Spree", tier: "Silver", blurb: "Gift cards to Fame, T.O. Online, Adee, Tottini and Hosiery Plus" },
  7: { name: "Library of Your Dreams", tier: "Silver", blurb: "A $500 ArtScroll gift card" },
  8: { name: "Night Out", tier: "Silver", blurb: "Dinner for two at Casa, dinner for the kids, and babysitting" },
};
// Night n draws prize 9-n. Chanukah 5787: first candle Friday Dec 4, 2026.
const NIGHTS = [
  { n: 1, prize: 8, light: "Fri, Dec 4", draw: "Motzei Shabbos, Dec 5" },
  { n: 2, prize: 7, light: "Motzei Shabbos, Dec 5", draw: "Motzei Shabbos, Dec 5" },
  { n: 3, prize: 6, light: "Sun, Dec 6", draw: "Mon, Dec 7, during the school day" },
  { n: 4, prize: 5, light: "Mon, Dec 7", draw: "Tue, Dec 8, during the school day" },
  { n: 5, prize: 4, light: "Tue, Dec 8", draw: "Wed, Dec 9, during the school day" },
  { n: 6, prize: 3, light: "Wed, Dec 9", draw: "Thu, Dec 10, during the school day" },
  { n: 7, prize: 2, light: "Thu, Dec 10", draw: "Fri, Dec 11, during the school day" },
  { n: 8, prize: 1, light: "Fri, Dec 11", draw: "Motzei Shabbos, Dec 12" },
];
const NIGHT_OF = Object.fromEntries(NIGHTS.map(N => [N.prize, N.n]));
const ALL = [1,2,3,4,5,6,7,8], GOLD = [1,2,3,4], SILVER = [5,6,7,8];
const mk = (prizes, k) => Object.fromEntries(prizes.map(p => [p, k]));
const PACKAGES = [
  { id: "b10", label: "10 Tickets in Each Package", short: "Full Illumination", price: 500, per: mk(ALL, 10), img: "img/pkg-b10.jpg" },
  { id: "b5",  label: "5 Tickets in Each Package", short: "Shining Bright", price: 360, per: mk(ALL, 5), img: "img/pkg-b5.jpg" },
  { id: "b2",  label: "2 Tickets in Each Package", short: "Double Light", price: 250, per: mk(ALL, 2), img: "img/pkg-b2.jpg" },
  { id: "b1",  label: "1 Ticket in Each Package", short: "First Light", price: 180, per: mk(ALL, 1), img: "img/pkg-b1.jpg" },
  { id: "bg",  label: "1 Ticket in Each Gold Package", short: "Solid Gold", price: 150, per: mk(GOLD, 1), img: "img/pkg-bg.jpg" },
  { id: "bs",  label: "1 Ticket in Each Silver Package", short: "Pure Silver", price: 100, per: mk(SILVER, 1), img: "img/pkg-bs.jpg" },
  ...ALL.map(p => ({ id: "p" + p, label: `${PRIZES[p].name} (${PRIZES[p].tier} #${p})`, short: PRIZES[p].name, price: p <= 4 ? 50 : 36, per: { [p]: 1 }, img: `img/prize-${p}.jpg` })),
];
const PKG = Object.fromEntries(PACKAGES.map(p => [p.id, p]));
const REVEAL_MS = 15000;
const LEAD_MS = 2000;   // "Get ready" before the first ticket, so every watcher sees the list from the start
const SLOW_MS = 12000;   // the long slowdown at the end, so the last names can be read
// about 40 ms a ticket, between 12 and 36 seconds, plus the slowdown
const rollTime = tickets => Math.min(45000, Math.max(16000, tickets * 50)) + SLOW_MS;
const HOLD_MS = 20000; // how long viewers see the winner on the draw screen before returning to the dashboard // time between pressing Draw and the name appearing, so watchers' screens catch up

/* ---------- Small helpers ---------- */
const $ = id => document.getElementById(id);
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false && k !== "") e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const fmt = n => Number(n).toLocaleString("en-US");
// CauseMatch puts an apostrophe in front of numbers so Excel keeps them as text; drop it.
const norm = s => String(s ?? "").replace(/\s+/g, " ").trim().replace(/^'(?=\S)/, "");
// Names shown differently from how CauseMatch has them (matched ignoring case, spacing and any title already there).
const NAME_FIXES = { "zev munk": "Dr. Zev Munk", "chaim helprin": "Rabbi Chaim Helprin" };
const fixName = s => { const k = norm(s).toLowerCase().replace(/^(dr\.?|rabbi)\s+/, ""); return NAME_FIXES[k] || norm(s); };
const store = {
  get(k, d) { try { const v = localStorage.getItem("tga-raffle:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("tga-raffle:" + k, JSON.stringify(v)); } catch {} },
};
const session = {
  get(k, d) { try { const v = sessionStorage.getItem("tga-raffle:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem("tga-raffle:" + k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { sessionStorage.removeItem("tga-raffle:" + k); } catch {} },
};
let toastT;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3800); }
// The name shown on public screens. A buyer who ticked privacy or wrote "anonymous" (or short-name mode)
// shows first name and last initial; only a buyer with no real name at all shows as Anonymous.
function displayName(e) {
  const n = norm(e.name);
  const real = n === "(no name)" ? "" : norm(n.replace(/anonym\w*/gi, " ").replace(/[^\p{L}\s'’.-]/gu, ""));
  if (!/\p{L}/u.test(real)) return "Anonymous";
  return (e.private || S.flags.short || /anonym/i.test(n)) ? shortName(real) : n;
}
function shortName(n) { const p = norm(n).split(" "); return p.length < 2 ? n : p.slice(0, -1).join(" ") + " " + p[p.length - 1][0] + "."; }
const when = d => d ? d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const hhmm = d => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
// when the winning ticket was bought, on Houston time (Aaron, Dec 5: shown small on the public screen)
const boughtAt = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""; };
// SHA-256 in plain JavaScript, for browsers or frames without crypto.subtle
const K256 = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
function sha256Bytes(msg) {
  const len = msg.length, total = ((len + 9 + 63) >> 6) << 6, buf = new Uint8Array(total);
  buf.set(msg); buf[len] = 0x80; const bits = len * 8;
  buf[total - 4] = bits >>> 24; buf[total - 3] = bits >>> 16; buf[total - 2] = bits >>> 8; buf[total - 1] = bits; buf[total - 5] = Math.floor(bits / 2 ** 32);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), W = new Uint32Array(64);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = (buf[o + 4 * i] << 24) | (buf[o + 4 * i + 1] << 16) | (buf[o + 4 * i + 2] << 8) | buf[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) { const a = W[i - 15], b = W[i - 2]; W[i] = (((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ (a >>> 3)) + W[i - 7] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ (b >>> 10)) + W[i - 16]) | 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) | 0;
      const t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32); for (let i = 0; i < 8; i++) { out[4 * i] = H[i] >>> 24; out[4 * i + 1] = H[i] >>> 16; out[4 * i + 2] = H[i] >>> 8; out[4 * i + 3] = H[i]; }
  return out;
}
const hasSubtle = () => { try { return !!(window.crypto && crypto.subtle && crypto.subtle.digest); } catch { return false; } };
async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  if (hasSubtle()) { try { return hex(await crypto.subtle.digest("SHA-256", bytes)); } catch {} }
  return hex(sha256Bytes(bytes));
}
function randomBelow(n) { // unbiased integer in [0, n) from the browser's cryptographic generator
  const lim = Math.floor(0x100000000 / n) * n, a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= lim);
  return a[0] % n;
}
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const unhex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
async function pbkdf2(pw, saltHex, iter) {
  const pwBytes = new TextEncoder().encode(pw);
  if (hasSubtle()) {
    try {
      const key = await crypto.subtle.importKey("raw", pwBytes, "PBKDF2", false, ["deriveBits"]);
      return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: iter }, key, 256));
    } catch {}
  }
  // plain JavaScript fallback (HMAC-SHA-256, one 32-byte block)
  let key = pwBytes.length > 64 ? sha256Bytes(pwBytes) : pwBytes;
  const ip = new Uint8Array(64).fill(0x36), op = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < key.length; i++) { ip[i] ^= key[i]; op[i] ^= key[i]; }
  const hmac = m => { const a = new Uint8Array(64 + m.length); a.set(ip); a.set(m, 64); const inner = sha256Bytes(a); const b = new Uint8Array(96); b.set(op); b.set(inner, 64); return sha256Bytes(b); };
  const salt = unhex(saltHex), s1 = new Uint8Array(salt.length + 4); s1.set(salt); s1[s1.length - 1] = 1;
  let u = hmac(s1); const t = u.slice();
  for (let i = 1; i < iter; i++) { u = hmac(u); for (let j = 0; j < 32; j++) t[j] ^= u[j]; if (i % 20000 === 0) await new Promise(r => setTimeout(r)); }
  return hex(t);
}
// passwords are compared without regard to capitals or surrounding spaces (phones like to capitalize)
const normPw = pw => String(pw || "").trim().toLowerCase();

/* ---------- Live state: signed messages over ntfy.sh ---------- */
const CFG = JSON.parse(document.getElementById("raffle-config").textContent);
let STATE = { ver: 0, results: [], live: null };
const NAMES = {};                 // drawing id -> names flashed on screen (older format)
const TICKETS = {};               // drawing id -> { of, parts: { i: { first, names, counts } } }
// every ticket in the drawing as { n: name, t: ticket number }; built from whichever parts have arrived
function ticketList(id) {
  const T = TICKETS[id];
  if (!T) return NAMES[id] ? NAMES[id].map((n, i) => ({ n, t: i + 1 })) : null;
  const out = [];
  for (const part of Object.values(T.parts)) {
    let t = part.first;
    part.names.forEach((n, i) => { for (let k = 0; k < (part.counts[i] || 1); k++) out.push({ n, t: t++ }); });
  }
  return out.length ? out : null;
}
function ticketsFromPool(pool, display) {
  const out = [];
  for (const e of pool.entries) for (let t = e.from; t <= e.to; t++) out.push({ n: display(e), t });
  return out;
}
// split names + ticket counts into pieces that each fit one message
function chunkTickets(names, counts) {
  const parts = []; let cur = { first: 1, names: [], counts: [] }, next = 1;
  for (let i = 0; i < names.length; i++) {
    cur.names.push(names[i]); cur.counts.push(counts[i]);
    if (encUtf8(JSON.stringify(cur)).length > 3200 && cur.names.length > 1) {
      cur.names.pop(); cur.counts.pop(); parts.push(cur);
      cur = { first: next, names: [names[i]], counts: [counts[i]] };
    }
    next += counts[i];
  }
  parts.push(cur);
  return parts;
}
const encUtf8 = s => new TextEncoder().encode(s);
const b64 = buf => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let PUBKEY = null, SIGNER = null;
async function pubKey() { return PUBKEY || (PUBKEY = await crypto.subtle.importKey("jwk", CFG.pub, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])); }
// the password decrypts the organizer's signing key; a wrong password simply fails to decrypt
async function unlock(pw) {
  const base = await crypto.subtle.importKey("raw", encUtf8(pw), "PBKDF2", false, ["deriveKey"]);
  const aes = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unhex(CFG.enc.salt), iterations: CFG.enc.iter }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: unhex(CFG.enc.iv) }, aes, unb64(CFG.enc.ct));
}
async function useSigner(pkcs8) { SIGNER = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]); }
async function signed(payload) {
  const text = JSON.stringify(payload);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, SIGNER, encUtf8(text));
  return b64(sig) + "\n" + text;
}
async function readSigned(body) {
  if (typeof body !== "string") return null;
  const i = body.indexOf("\n"); if (i < 1) return null;
  try {
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await pubKey(), unb64(body.slice(0, i)), encUtf8(body.slice(i + 1)));
    return ok ? JSON.parse(body.slice(i + 1)) : null;
  } catch { return null; }
}
const NTFY = "https://ntfy.sh/" + CFG.topic;
async function post(payload) {
  const body = await signed(payload);
  if (encUtf8(body).length > 3990) throw { code: "too_large" };
  const r = await fetch(NTFY, { method: "POST", body });
  if (!r.ok) throw { code: r.status === 429 ? "rate_limited" : "upstream_error" };
  await ingest(body);
}
// keep the flashing-names message inside ntfy's 4 KB limit
function fitNames(names) {
  const list = [...names];
  while (list.length > 5 && encUtf8(JSON.stringify(list)).length > 3300) list.splice(randomBelow(list.length), 1);
  return list;
}
// Corrections Aaron made to a drawn result after the drawing, applied to the saved results as they load (Dec 8).
// Night 4 (Prize #5 Grill Master): the winner stands as drawn, Chaya D.; the seller is Chani Friedman.
const CORRECTIONS = [{ night: 4, name: "Chaya D.", set: { seller: "Chani Friedman" } }];
function applyCorrections(results) {
  for (const r of results) for (const c of CORRECTIONS)
    if (r.night === c.night && r.name === c.name && !r.practice && r.status !== "void") Object.assign(r, c.set);
  return results;
}
const listeners = new Set();
async function ingest(body) {
  const p = await readSigned(body);
  if (!p) return;
  if (p.kind === "names" && p.id && Array.isArray(p.names)) { NAMES[p.id] = p.names; return; }
  if (p.kind === "tickets" && p.id && Array.isArray(p.names) && Array.isArray(p.counts)) {
    const T = TICKETS[p.id] || (TICKETS[p.id] = { of: p.of, parts: {} });
    T.parts[p.part] = { first: p.first, names: p.names, counts: p.counts };
    return;
  }
  if (p.kind === "state" && p.ver > (STATE.ver || 0)) {
    const results = await unpackResults(p);
    if (!results || p.ver <= (STATE.ver || 0)) return;   // a browser that can't unpack keeps the last state it could read
    STATE = { ver: p.ver, results: applyCorrections(results), live: p.live || null };
    store.set("lastState", body);
    listeners.forEach(fn => { try { fn(); } catch {} });
  }
}
const FEED = { connected: false, lastAt: 0 };
async function startFeed() {
  const saved = store.get("lastState", null); if (saved) await ingest(saved);
  fetch(CFG.stateUrl + "?t=" + Date.now(), { cache: "no-store" }).then(r => r.ok ? r.text() : "").then(t => t && ingest(t.trim())).catch(() => {});
  let lastId = "all", pollTimer = null;
  const onMsg = m => { if (m && m.event === "message" && m.message) { lastId = m.id || lastId; FEED.lastAt = Math.max(FEED.lastAt, (m.time || 0) * 1000); ingest(m.message); } };
  const poll = async () => {
    try {
      const r = await fetch(`${NTFY}/json?poll=1&since=${lastId}`, { cache: "no-store" });
      const t = await r.text();
      for (const line of t.split("\n")) if (line.trim()) { try { onMsg(JSON.parse(line)); } catch {} }
      FEED.connected = true;
    } catch { FEED.connected = false; }
    pollTimer = setTimeout(poll, 4000);
  };
  if (window.EventSource) {
    let errors = 0;
    const es = new EventSource(`${NTFY}/sse?since=all`);
    es.onopen = () => { FEED.connected = true; errors = 0; };
    es.onmessage = e => { try { onMsg(JSON.parse(e.data)); } catch {} };
    es.onerror = () => { FEED.connected = false; if (++errors >= 3 && !pollTimer) { es.close(); poll(); } };
  } else poll();
  // an organizer's desk refreshes the copy ntfy keeps (12 hours), so late arrivals still get it
  setInterval(() => { if (SIGNER) republishIfStale(); }, 30 * 60e3);
}
async function republishIfStale() {
  const body = store.get("lastState", null);
  if (!body || Date.now() - FEED.lastAt < 3 * 60 * 60e3) return;
  try { const r = await fetch(NTFY, { method: "POST", body }); if (r.ok) FEED.lastAt = Date.now(); } catch {}
}
/* The whole state has to fit one ntfy message (4 KB). By Night 6 the plain list of results filled it, so confirming
   the Night 6 winner was refused as too big (Dec 10). Now the results go out plain while they fit, else as columns
   (the field names once, then one row per result), else as those columns compressed. Every page reads all three. */
const STATE_ROOM = 3990 - 100;   // the signature and its line break take under 100 bytes
const fitsOne = payload => encUtf8(JSON.stringify(payload)).length <= STATE_ROOM;
async function zipText(text, unzip) {
  const Ctor = unzip ? window.DecompressionStream : window.CompressionStream;
  const input = unzip ? unb64(text) : encUtf8(text);
  const out = await new Response(new Blob([input]).stream().pipeThrough(new Ctor("deflate-raw"))).arrayBuffer();
  return unzip ? new TextDecoder().decode(out) : b64(out);
}
async function packState(base, results) {
  const plain = { ...base, results };
  if (fitsOne(plain)) return plain;
  const k = [...new Set(results.flatMap(r => Object.keys(r)))];
  const rc = { k, r: results.map(r => k.map(f => r[f] === undefined ? null : r[f])) };
  const cols = { ...base, rc };
  if (fitsOne(cols) || !window.CompressionStream) return cols;
  return { ...base, rz: await zipText(JSON.stringify(rc), false) };
}
async function unpackResults(p) {
  if (Array.isArray(p.results)) return p.results;
  let rc = p.rc;
  if (!rc && typeof p.rz === "string") {
    if (!window.DecompressionStream) return null;
    try { rc = JSON.parse(await zipText(p.rz, true)); } catch { return null; }
  }
  if (!rc || !Array.isArray(rc.k) || !Array.isArray(rc.r)) return [];
  return rc.r.map(row => { const o = {}; rc.k.forEach((f, i) => { if (row[i] !== null && row[i] !== undefined) o[f] = row[i]; }); return o; });
}
async function publishState(mutate) {
  if (!SIGNER) return { ok: false, code: "locked" };
  const next = JSON.parse(JSON.stringify(STATE));
  mutate(next);
  const live = next.live ? { ...next.live } : null;
  let entries = null;
  if (live && live.entries) { entries = live.entries; delete live.entries; }
  try {
    if (entries) {
      const parts = chunkTickets(entries.names, entries.counts);
      TICKETS[live.id] = { of: parts.length, parts: {} };
      for (let i = 0; i < parts.length; i++) {
        TICKETS[live.id].parts[i] = parts[i];
        await post({ kind: "tickets", id: live.id, part: i, of: parts.length, ...parts[i] });
      }
    }
    await post(await packState({ kind: "state", ver: Math.max(Date.now(), (STATE.ver || 0) + 1), live }, next.results || []));
    return { ok: true };
  } catch (e) { return { ok: false, code: (e && e.code) || "upstream_error" }; }
}

/* ---------- Shared storage in TGA's Google Drive (Aaron, Dec 9: the desk the same from every login) ----------
   A small Apps Script web app owned by TGA's Google account keeps one private Drive folder (scripts/drive-store).
   Every call is signed with a key derived from the organizer key, and every value is encrypted here in the browser
   with a second derived key, so the Drive folder only ever holds scrambled text. CFG.store is the web app's address;
   until it is set, the desk works as before, one browser at a time. */
const DS = { keys: null, keysFor: null, claimed: null, state: "off", at: "", err: "" };
async function dsKeys() {
  const raw = session.get("key", null);
  if (!raw || !CFG.store) return null;
  if (DS.keys && DS.keysFor === raw) return DS.keys;
  const base = await crypto.subtle.importKey("raw", unb64(raw), "HKDF", false, ["deriveKey", "deriveBits"]);
  const h = info => ({ name: "HKDF", hash: "SHA-256", salt: encUtf8("tga-drive-store"), info: encUtf8(info) });
  const auth = new Uint8Array(await crypto.subtle.deriveBits(h("auth-v1"), base, 256));
  const aes = await crypto.subtle.deriveKey(h("enc-v1"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const mac = await crypto.subtle.importKey("raw", auth, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  DS.keys = { auth: b64(auth), aes, mac }; DS.keysFor = raw;
  return DS.keys;
}
async function dsPost(body) {
  let r;
  try { r = await fetch(CFG.store, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) }); }
  catch { throw { code: "unreachable" }; }   // blocked before any answer: usually the deployment isn't open to "Anyone"
  const t = await r.text().catch(() => "");
  try { return JSON.parse(t); } catch {}
  // Google answered with a page instead of data: the script hit an error. Keep Google's own line about it.
  const txt = t.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const i = txt.search(/Exception|Error|You do not have permission|Authorization|Script function/i);
  const detail = i < 0 ? (r.status ? "HTTP " + r.status : "") : txt.slice(i, i + 260).split(/ \(line \d/)[0].trim();
  throw { code: "script_error", detail };
}
const dsWhy = e => e && e.code === "script_error" ? `The Google script hit an error${e.detail ? ": " + e.detail : "."}`
  : "Couldn't reach the Google script from this page. In the script, open Deploy, Manage deployments, and check that Who has access is Anyone.";
async function dsCall(op, key = "", data = null, arg = null) {
  const k = await dsKeys(); if (!k) throw { code: "off" };
  const ts = Date.now(), d = data == null ? "" : data, a = arg == null ? "" : String(arg);
  const sig = b64(await crypto.subtle.sign("HMAC", k.mac, encUtf8([op, key, ts, a, d].join("\n"))));
  const j = await dsPost({ op, key, ts, arg: a, data: d, sig });
  if (!j || !j.ok) throw (j || { code: "unreachable" });
  return j;
}
async function dsZip(text) {
  if (typeof CompressionStream === "undefined") return { z: false, bytes: encUtf8(text) };
  return { z: true, bytes: new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()) };
}
async function dsUnzip(bytes, z) {
  if (!z) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}
async function dsSeal(value) {
  const k = await dsKeys(); const { z, bytes } = await dsZip(JSON.stringify(value));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.aes, bytes);
  return JSON.stringify({ v: 1, z, iv: b64(iv), ct: b64(ct) });
}
async function dsOpen(text) {
  const k = await dsKeys(); const box = JSON.parse(text);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, k.aes, unb64(box.ct));
  return JSON.parse(await dsUnzip(new Uint8Array(plain), box.z));
}
// Is the store set up and connected? Asks the web app once per page; "unclaimed" means it waits for the setup phrase.
async function dsCheck() {
  if (!CFG.store || !SIGNER) { DS.state = "off"; return false; }
  if (DS.claimed === true) return true;
  try { const j = await dsPost({ op: "ping" }); DS.claimed = !!j.claimed; DS.state = j.claimed ? "on" : "unclaimed"; }
  catch (e) { DS.state = "error"; DS.err = dsWhy(e); return false; }
  return DS.claimed;
}
async function dsClaim(phrase) {
  const k = await dsKeys(); if (!k) return { ok: false, code: "off" };
  try { const j = await dsPost({ op: "claim", phrase, authKey: k.auth }); if (j.ok) { DS.claimed = true; DS.state = "on"; } return j; }
  catch (e) { return { ok: false, code: e.code || "unreachable", why: dsWhy(e) }; }
}
const dsNote = (ok, what) => { DS.at = new Date().toISOString(); DS.state = ok ? "on" : "error"; DS.err = ok ? "" : what; if (typeof renderStore === "function" && $("storeState")) renderStore(); };
// The other parts of the desk (the Campaign analysis tab included) use this. Values are any JSON.
const TGAStore = {
  ready: () => !!(CFG.store && SIGNER && DS.claimed === true),
  check: () => dsCheck(),
  async get(key) { const j = await dsCall("get", key); dsNote(true); return j.found ? { value: await dsOpen(j.data), rev: j.rev } : null; },
  async put(key, value, ifRev) {
    try { const j = await dsCall("put", key, await dsSeal(value), ifRev || null); dsNote(true); return { ok: true, rev: j.rev }; }
    catch (e) { if (e && e.code === "conflict") return { ok: false, code: "conflict", rev: e.rev }; dsNote(false, "Couldn't save to TGA's Google Drive."); throw e; }
  },
  async list(prefix = "") { const j = await dsCall("list", "", null, prefix); dsNote(true); return j.items || []; },
  async del(key) { await dsCall("del", key); dsNote(true); return true; },
};
window.TGAStore = TGAStore;

// What the desk shares through the store: the newest upload (everything a drawing needs), a copy of each upload
// kept for checking later, the list of upload fingerprints, and the package fixes. Winners, voids and the log were
// already shared through the signed live state, so they are not stored here.
const dsMsg = e => e && e.code === "denied" ? "TGA's Google Drive turned this desk's key away. If the organizer password changed, the store has to be reset (steps in the setup note)."
  : e && e.code === "unclaimed" ? "The Google script isn't connected yet." : dsWhy(e);
const deskPayload = () => ({ header: S.header, rows: S.rows, map: S.map, campaign: S.campaign, fileName: S.fileName, upload: S.upload || null });
let dsDeskT = null;
function syncDeskSoon(withCopy) {
  if (!TGAStore.ready() || S.source !== "file" || !S.upload) return;
  DS.pendingCopy = DS.pendingCopy || !!withCopy;
  clearTimeout(dsDeskT); dsDeskT = setTimeout(syncDeskNow, 800);
}
async function syncDeskNow() {
  const copy = DS.pendingCopy; DS.pendingCopy = false;
  if (!TGAStore.ready() || S.source !== "file" || !S.upload) return;
  try {
    const p = deskPayload();
    const w = await TGAStore.put("desk/latest", p);
    DS.latestRev = w.rev; DS.latestAt = S.upload.at;
    if (copy && S.upload.hash) { await TGAStore.put("uploads/" + S.upload.hash, p); await syncUploadIndex(); }
  } catch (e) { dsNote(false, dsMsg(e)); }
}
function mergeUploads(a, b) {
  const m = new Map();
  for (const u of [...(a || []), ...(b || [])]) if (u && u.hash && u.at) m.set(u.hash + "|" + u.at, u);
  return [...m.values()].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, UPLOAD_KEEP);
}
async function syncUploadIndex() {
  let merged = uploadHistory();
  for (let i = 0; i < 3; i++) {
    const r = await TGAStore.get("uploads/index");
    merged = mergeUploads(r ? r.value : [], uploadHistory());
    const w = await TGAStore.put("uploads/index", merged, r ? r.rev : null);
    if (w.ok) break;
  }
  store.set("uploads", merged); renderUploads();
  // keep the copies of the listed uploads and of every file a drawing used; older copies go to Drive's trash
  const keep = new Set(merged.map(u => u.hash));
  for (const d of savedDraws()) if (d.fileInfo && d.fileInfo.hash) keep.add(d.fileInfo.hash);
  for (const it of await TGAStore.list("uploads/")) { const h = it.key.slice(8); if (h !== "index" && !keep.has(h)) await TGAStore.del(it.key); }
}
// A package fix made on one login reaches the others. Only the fixes changed here are applied over the stored set,
// so two organizers fixing different packages don't undo each other.
async function shareOverrides(changes) {
  if (!TGAStore.ready()) return;
  try {
    for (let i = 0; i < 3; i++) {
      const r = await TGAStore.get("desk/overrides");
      const next = { ...(r ? r.value || {} : S.overrides) };
      for (const [k, v] of Object.entries(changes)) { if (v == null || v === "") delete next[k]; else next[k] = v; }
      const w = await TGAStore.put("desk/overrides", next, r ? r.rev : null);
      if (!w.ok) continue;
      const changed = JSON.stringify(next) !== JSON.stringify(S.overrides);
      S.overrides = next; store.set("overrides", next);
      if (changed) refresh();
      return;
    }
  } catch (e) { dsNote(false, dsMsg(e)); }
}
async function applyDesk(v) {
  Object.assign(S, { header: v.header, rows: v.rows, map: v.map || {}, campaign: v.campaign ?? null, fileName: v.fileName || "", upload: v.upload || null, source: "file", selected: null });
  DS.latestAt = v.upload ? v.upload.at : "";
  $("storeNote") && $("storeNote").replaceChildren();
  try { const ix = TGAStore.ready() && await TGAStore.get("uploads/index"); if (ix) store.set("uploads", mergeUploads(ix.value, uploadHistory())); } catch {}
  stashDesk(); await refresh(); renderUploads();
  window.TGAAnalysis && TGAAnalysis.liveChanged();
}
function showNewer(v) {
  const n = $("storeNote"); if (!n) return;
  n.replaceChildren(el("div", { class: "notice warn" },
    `A newer upload is in TGA's Google Drive: ${v.fileName} (${fileLine(v.upload)}). `,
    el("button", { class: "btn small", type: "button", text: "Load the newer upload", onclick: async () => { await applyDesk(v); toast(`Loaded ${v.fileName} from TGA's Google Drive.`); } })));
}
// After sign-in: bring this login up to date from the store, and share anything newer this browser has.
async function deskFromDrive() {
  if (!(await dsCheck())) { renderStore(); return; }
  renderStore();
  try {
    const ov = await TGAStore.get("desk/overrides");
    let changed = false;
    if (ov && JSON.stringify(ov.value || {}) !== JSON.stringify(S.overrides)) { S.overrides = ov.value || {}; store.set("overrides", S.overrides); changed = true; }
    const ix = await TGAStore.get("uploads/index");
    if (ix) { store.set("uploads", mergeUploads(ix.value, uploadHistory())); renderUploads(); }
    const latest = await TGAStore.get("desk/latest");
    const mine = S.source === "file" && S.upload ? S.upload.at || "" : "";
    if (latest && latest.value && latest.value.rows) {
      const v = latest.value, theirs = v.upload ? v.upload.at || "" : "";
      DS.latestRev = latest.rev;
      if (!mine) { await applyDesk(v); toast(`Loaded the latest upload from TGA's Google Drive: ${v.fileName}`); return; }
      if (theirs > mine && !(v.upload && S.upload && v.upload.hash === S.upload.hash)) showNewer(v);
      else if (mine > theirs) syncDeskSoon(true);
      else DS.latestAt = theirs;
    } else if (mine) syncDeskSoon(true);
    if (changed) await refresh();
  } catch (e) { dsNote(false, dsMsg(e)); }
}
// While the desk is open, look every few minutes for an upload made on another login.
async function watchDrive() {
  if (!TGAStore.ready() || !$("storeNote")) return;
  try {
    const it = (await TGAStore.list("desk/")).find(x => x.key === "desk/latest");
    if (!it || it.rev === DS.latestRev) return;
    const r = await TGAStore.get("desk/latest"); if (!r) return;
    DS.latestRev = r.rev;
    const v = r.value, mine = S.source === "file" && S.upload ? S.upload.at || "" : "";
    if (v && v.rows && v.upload && v.upload.at > mine) { if (!mine) await applyDesk(v); else showNewer(v); }
  } catch {}
}
function renderStore() {
  const s = $("storeState"); if (!s) return;
  $("storeClaim").hidden = !(CFG.store && DS.state === "unclaimed");
  s.textContent = !CFG.store ? "Not set up yet. Until it is, each browser keeps its own uploaded file, package fixes and upload list; winners and the log are shared already."
    : DS.state === "unclaimed" ? "The Google script is ready. In the script, run openSetup, then press Connect here within 10 minutes."
    : DS.state === "error" ? `${DS.err || "Couldn't reach TGA's Google Drive."} The desk still works in this browser.`
    : DS.state === "on" ? `Connected. The latest upload, package fixes and upload list are the same on every organizer login.${DS.at ? " Last saved " + when(new Date(DS.at)) + "." : ""}`
    : "Checking…";
}

/* ===================================================================
   Watch view
   =================================================================== */
let holdBack = null; // a result still being revealed stays off the dashboard until the reveal ends
function officialResults() { return (STATE.results || []).filter(r => !r.practice && r.id !== holdBack); }
// The newest drawing of a night decides it: if that drawing was voided, the night is open again,
// and an older drawing it replaced never comes back as the winner (Aaron, Dec 9).
function latestFor(list, n) { const d = list.filter(r => r.night === n).sort((a, b) => b.drawnAt.localeCompare(a.drawnAt))[0]; return d && d.status !== "void" ? d : undefined; }
function winnerOf(n) { return latestFor(officialResults(), n); }
function nextNight() { return NIGHTS.find(N => !winnerOf(N.n)); }
function confirmedWinner(n) { const w = winnerOf(n); return w && w.confirmed ? w : null; }
// the gold ribbon over a prize picture once its winner is confirmed
function winTag(name) { return el("div", { class: "win-tag" }, el("span", { class: "wt-lab", text: "Winner" }), el("span", { class: "wt-name", text: name })); }
const WATCH_HTML = `
<div class="watch" id="watch">
  <img class="banner" src="img/banner.jpg" alt="TGA Illuminations Chanukah Raffle">
  <div><div class="eyebrow">Bnos Yisroel of Houston · Chanukah 5787</div><h1>8 Nights · 8 Winners</h1></div>
  <div id="wNotice"></div>
  <section class="w-now" id="wNow" aria-live="polite"></section>
  <section class="w-cta" id="wCta" hidden></section>
  <section style="display:grid;gap:12px" aria-labelledby="wWinH">
    <h2 id="wWinH">The prizes</h2>
    <div class="w-grid" id="wGrid"></div>
  </section>
  <img class="sponsors" src="img/sponsors.jpg?v=2" alt="Thank you to our sponsors">
  <p class="w-foot">When a drawing starts, this page switches to it by itself. Keep it open. · <a href="#run" id="orgLink">Organizers</a></p>
</div>`;
function renderWatch() {
  const L = STATE.live, now = Date.now();
  $("wNotice").replaceChildren(L && L.phase === "test" && now - L.at < 60 * 60e3
    ? el("div", { class: "notice good", text: `Test from the organizers received at ${hhmm(L.at)}. The live page is working.` })
    : L && L.practice && now - L.at < 60 * 60e3 ? el("div", { class: "notice good", text: `Rehearsal at ${hhmm(L.at)} worked. No prize was drawn.` }) : "");
  const latest = officialResults().filter(r => r.status !== "void").sort((a, b) => b.drawnAt.localeCompare(a.drawnAt))[0];
  const nx = nextNight();
  const open = NIGHTS.filter(N => !winnerOf(N.n));
  const box = $("wNow"); box.replaceChildren();
  if (latest) {
    const N = NIGHTS[latest.night - 1];
    const just = now - Date.parse(latest.drawnAt) < 12 * 60 * 60e3;
    const ok = !!latest.confirmed;
    box.append(el("div", { class: "pic" }, el("img", { src: `img/prize-${latest.prize}.jpg`, alt: "" }), ok ? winTag(latest.name) : ""), el("div", { class: "txt" },
      el("div", { class: "eyebrow", text: `${just ? "Just drawn" : "Latest winner"} · Night ${N.n} · Prize #${latest.prize}` }),
      el("div", { class: "big", text: PRIZES[latest.prize].name }),
      ok ? el("div", { class: "who", text: latest.name }) : el("div", { class: "who pending", text: "Confirming the winner" }),
      ok ? el("div", { class: "muted", text: `Ticket #${fmt(latest.ticket)} of ${fmt(latest.poolTickets)}${latest.seller ? " · sold by " + latest.seller : ""}` }) : el("div", { class: "muted", text: "The winner's name goes up here as soon as it's confirmed." }),
      ok && boughtAt(latest.bought) ? el("div", { class: "muted", text: `Ticket bought ${boughtAt(latest.bought)}` }) : "",
      nx ? el("div", { class: "small", text: `Up next: Night ${nx.n}, Prize #${nx.prize} ${PRIZES[nx.prize].name}, ${nx.draw}` }) : el("div", { class: "small muted", text: "That was the last prize. Thank you to everyone who took part!" })));
  } else if (nx) {
    box.append(el("div", { class: "pic" }, el("img", { src: `img/prize-${nx.prize}.jpg`, alt: "" })), el("div", { class: "txt" },
      el("div", { class: "eyebrow", text: `Up next · Night ${nx.n}` }),
      el("div", { class: "big", text: `Prize #${nx.prize}: ${PRIZES[nx.prize].name}` }),
      el("div", { class: "muted", text: PRIZES[nx.prize].blurb }),
      el("div", { text: `Drawing ${nx.draw}. Keep this page open to watch it live.` })));
  }
  // the ticket pitch appears once at least one prize has been drawn and others are still open
  const cta = $("wCta");
  cta.hidden = !(latest && open.length);
  if (!cta.hidden) cta.replaceChildren(el("div", null,
      el("div", { class: "cta-h", text: "Still want in? You can still get tickets." }),
      el("div", { class: "muted", text: `${open.length === 1 ? "One prize is" : open.length + " prizes are"} still to be drawn. Bundles bought now count for every prize still to come.` })),
    el("a", { class: "btn primary cta-btn", href: "https://tgatexas.org/raffle", target: "_blank", rel: "noopener", text: "Buy tickets" }));
  $("wGrid").replaceChildren(...NIGHTS.map(N => {
    const d = winnerOf(N.n), w = d && d.confirmed ? d : null;
    return el("div", { class: "w-card" + (w ? " won" : "") }, el("div", { class: "pic" }, el("img", { src: `img/prize-${N.prize}.jpg`, alt: "", loading: "lazy" }), w ? winTag(w.name) : ""), el("div", { class: "body" },
      el("span", { class: "eyebrow", text: `Night ${N.n} · ${N.draw}` }),
      el("div", { style: "font-family:var(--f-display);font-weight:700", text: `#${N.prize} ${PRIZES[N.prize].name}` }),
      w ? el("div", { class: "winner", text: "Won by " + w.name }) : d ? el("div", { class: "pending", text: "Drawn · confirming the winner" }) : el("div", { class: "pending", text: "Tickets still available" }),
      w && w.seller ? el("div", { class: "small muted", text: "Sold by " + w.seller }) : "",
      w && boughtAt(w.bought) ? el("div", { class: "small muted", text: "Bought " + boughtAt(w.bought) }) : ""));
  }));
}
function markRehearsal() {
  const n = $("stNight"); if (n && !/^Rehearsal/.test(n.textContent)) n.textContent = "Rehearsal · " + n.textContent;
  const m = $("stMeta"); if (m && !/rehearsal/i.test(m.textContent)) m.prepend("Rehearsal, not a real drawing · ");
}
function showDashboard() {
  if (document.documentElement.dataset.view !== "watch") return;
  shownKey = shownKey || "none";
  stopSpin(); stage.rolling = false; holdBack = null;
  $("stage").hidden = true; document.body.style.overflow = "";
  delete document.documentElement.dataset.stage;
  renderWatch(); window.scrollTo(0, 0);
}
// The ticket pitch (buy button and open prizes) appears only once a winner is on screen.
function renderWinnersStrip(promo = false) {
  const box = $("stWinners"); if (!box) return;
  const won = NIGHTS.map(N => ({ N, w: confirmedWinner(N.n) })).filter(x => x.w);
  const open = promo ? NIGHTS.filter(N => !winnerOf(N.n)) : [];
  $("buyLink").hidden = stage.operator || !open.length;
  box.replaceChildren(
    won.length ? el("div", { class: "strip" }, el("span", { class: "lab", text: "Winners so far" }),
      ...won.map(({ N, w }) => el("span", { class: "chip-w" }, el("b", { text: `#${N.prize} ${PRIZES[N.prize].name}` }), " " + w.name + (w.seller ? " · sold by " + w.seller : "")))) : "",
    open.length ? el("div", { class: "strip" }, el("span", { class: "lab", text: open.length === 8 ? "All 8 prizes still open" : "Still open: tickets available" }),
      ...open.map(N => el("span", { class: "chip-w open" }, el("b", { text: `#${N.prize}` }), ` ${PRIZES[N.prize].name} · ${N.draw}`)),
      el("a", { class: "buy-inline", href: "https://tgatexas.org/raffle", target: "_blank", rel: "noopener", text: "Buy at tgatexas.org/raffle" }),
      el("span", { class: "hint", text: "Bundles bought now count for every prize still to be drawn." })) : "");
}
/* ===================================================================
   Organizer password page
   =================================================================== */
const GATE_HTML = `
<div class="gate" id="gate">
  <div class="gate-card">
    <img src="img/banner.jpg" alt="TGA Illuminations Chanukah Raffle">
    <form id="gateForm" autocomplete="off">
      <h2>Organizer sign-in</h2>
      <p class="muted small">This part of the page runs the drawing. Enter the organizer password to continue.</p>
      <label class="small muted" for="gatePw">Password</label>
      <input type="password" id="gatePw" autocomplete="current-password">
      <div class="gate-err" id="gateErr" aria-live="polite"></div>
      <div class="row" style="justify-content:space-between">
        <a href="#" id="gateBack" class="small muted">Back to the live view</a>
        <button class="btn primary" type="submit">Continue</button>
      </div>
    </form>
  </div>
</div>`;

/* ===================================================================
   Organizer desk
   =================================================================== */
const DESK_HTML = `
<div class="wrap" id="desk">
  <img class="banner" src="img/banner.jpg" alt="TGA Illuminations Chanukah Raffle">
  <header class="top">
    <div>
      <div class="eyebrow">Organizer view · Chanukah 5787</div>
      <h1>Raffle Draw Desk</h1>
      <p class="lede">Load the CauseMatch export, check the packages, and draw tonight's winner. Each drawing shows up on the public live view by itself.</p>
    </div>
    <div class="row" id="modeChips"></div>
  </header>

  <section class="drop upload-bar" id="uploadBar" aria-label="Upload">
    <div style="display:grid;gap:4px;min-width:0">
      <strong>Upload a CauseMatch export</strong>
      <span class="muted small">One upload updates both tabs: this year's raffle loads on the Draw desk, and every file goes into the Campaign analysis. Files stay in this browser.</span>
      <span class="small" id="upNow"></span>
    </div>
    <div class="row">
      <label class="btn primary" for="fileInput">Upload file</label>
      <!-- no accept filter: some pickers grey out a CauseMatch .csv when one is set -->
      <input type="file" id="fileInput" multiple hidden>
    </div>
  </section>

  <nav class="desk-tabs" role="tablist" aria-label="Desk sections">
    <button type="button" role="tab" class="desk-tab" data-tab="draw" aria-selected="true">Draw desk</button>
    <button type="button" role="tab" class="desk-tab" data-tab="analysis" aria-selected="false">Campaign analysis</button>
  </nav>
  <section id="anaView" class="ana" aria-label="Campaign analysis"></section>

  <section aria-labelledby="nightsH" style="display:grid;gap:12px">
    <div class="step-head">
      <h2 id="nightsH">8 Nights · 8 Winners</h2>
      <span class="muted small">We start with Prize #8 and build up to the grand prize. Friday drawings happen Motzei Shabbos.</span>
    </div>
    <div class="nights" id="nights"></div>
  </section>

  <section class="step" aria-labelledby="s1">
    <div class="step-head">
      <div class="lab"><span class="step-no">1</span><h2 id="s1">The raffle file</h2></div>
      <span class="muted small">Upload it with the button at the top of the page, or drop it here. Nothing in it is shown to viewers.</span>
    </div>
    <div class="drop" id="drop">
      <div style="display:grid;gap:4px;min-width:0">
        <strong id="fileName">Sample export loaded</strong>
        <span class="muted small" id="fileHint"></span>
      </div>
      <div class="row">
        <button class="btn" id="loadSample" type="button">Use sample data</button>
      </div>
    </div>
    <div class="campaign" id="campaignRow" hidden>
      <label class="small muted" for="campaignSel">Raffle in this file</label>
      <select id="campaignSel"></select>
    </div>
    <div class="stats" id="loadStats"></div>
    <div id="loadNotices" style="display:grid;gap:8px"></div>
    <div id="storeNote" style="display:grid;gap:8px"></div>
    <details id="upDetails">
      <summary>Uploads saved in this browser</summary>
      <p class="muted small" style="margin-top:6px">Each upload's fingerprint is kept here, newest first: when it was uploaded, its rows and tickets, its newest purchase and a hash of the file. The file itself is not kept. Each drawing records the fingerprint of the file it used.</p>
      <div class="table-wrap"><table id="upTable"></table></div>
    </details>
    <details id="mapDetails">
      <summary>Columns used from the file</summary>
      <p class="muted small" style="margin-top:6px">These are picked automatically from the column headings. Change one only if it picked the wrong column.</p>
      <div class="map-grid" id="mapGrid"></div>
    </details>
  </section>

  <section class="step" aria-labelledby="s2">
    <div class="step-head">
      <div class="lab"><span class="step-no">2</span><h2 id="s2">Check the packages</h2></div>
      <span class="muted small" id="pkgSummary"></span>
    </div>
    <div id="reviewBox" style="display:grid;gap:10px"></div>
    <div class="table-wrap scroll"><table id="pkgTable"></table></div>
  </section>

  <section class="step" aria-labelledby="s3">
    <div class="step-head">
      <div class="lab"><span class="step-no">3</span><h2 id="s3">Tonight's ticket pool</h2></div>
      <span class="muted small" id="poolFor"></span>
    </div>
    <div class="stats" id="poolStats"></div>
    <div id="poolNotices" style="display:grid;gap:8px"></div>
    <div class="row" style="justify-content:space-between">
      <div class="row">
        <button class="btn primary" id="openStage" type="button">Open the draw screen</button>
        <button class="btn" id="dlWorkbook" type="button">Download all prize tabs (.xlsx)</button>
        <button class="btn" id="copyList" type="button">Copy this list</button>
      </div>
      <div class="row">
        <label class="check"><input type="checkbox" id="oneWin"> One prize per person</label>
        <label class="check"><input type="checkbox" id="perTicket"> Excel: one row per ticket</label>
      </div>
    </div>
    <div class="row">
      <input type="search" id="poolSearch" placeholder="Find a name, email, seller or ticket number" aria-label="Find a name, email, seller or ticket number in the pool" style="flex:1;min-width:200px">
      <label class="check"><input type="checkbox" id="onlyNew"> Only new since the last drawing</label>
      <span class="muted small" id="poolCount"></span>
    </div>
    <div class="table-wrap scroll"><table id="poolTable"></table></div>
  </section>

  <section class="step" aria-labelledby="s4">
    <div class="step-head">
      <div class="lab"><span class="step-no">4</span><h2 id="s4">Results log</h2></div>
      <span class="muted small" id="logWhere"></span>
    </div>
    <div class="table-wrap"><table id="logTable"></table></div>
    <div class="row"><button class="btn" id="dlResults" type="button">Download results (.csv)</button></div>
  </section>

  <section class="step settings" aria-labelledby="s5">
    <div class="step-head">
      <div class="lab"><h2 id="s5">Live view and sign-in</h2></div>
      <span class="muted small" id="pubState"></span>
    </div>
    <p class="muted small">The live view is this page's address without <span class="mono">#run</span> at the end. Each drawing, void and test is sent to everyone watching within a second or two. No one needs to refresh.</p>
    <div class="row">
      <button class="btn" id="testLive" type="button">Send a test to the live view</button>
      <button class="btn" id="clearLive" type="button">Clear the live screen</button>
      <button class="btn" id="viewLive" type="button">See the live view</button>
      <button class="btn" id="signOut" type="button">Sign out</button>
    </div>
    <p class="muted small">To change the organizer password, ask Claude to issue a new one; the page is updated with it.</p>
    <h3 class="small">Shared storage in TGA's Google Drive</h3>
    <p class="muted small" id="storeState"></p>
    <div class="row" id="storeClaim" hidden>
      <input type="password" id="storePhrase" autocomplete="off" placeholder="Setup phrase (blank after openSetup)" aria-label="Setup phrase">
      <button class="btn" id="storeConnect" type="button">Connect</button>
    </div>
    <p class="small" id="storeErr" style="color:var(--bad)"></p>
  </section>

  <img class="sponsors" src="img/sponsors.jpg?v=2" alt="Thank you to our sponsors">
</div>`;

const STAGE_HTML = `
<div class="stage" id="stage" hidden role="dialog" aria-modal="true" aria-labelledby="stPrize">
  <div class="stage-top">
    <img class="wordmark" src="img/wordmark.png" alt="Illuminations: TGA Chanukah Raffle">
    <div class="row">
      <span class="live-dot" id="stLive" hidden>Live</span>
      <a class="btn gold buy" id="buyLink" href="https://tgatexas.org/raffle" target="_blank" rel="noopener" hidden>Buy tickets</a>
      <label class="check" id="stShortWrap"><input type="checkbox" id="stShort"> Last initial only</label>
      <label class="check" id="stPracticeWrap"><input type="checkbox" id="stPractice"> Practice draw</label>
      <label class="check" id="stShowWrap"><input type="checkbox" id="stShow"> Show practice on live page</label>
      <button class="btn" id="stClose" type="button">Close</button>
    </div>
  </div>
  <div class="stage-mid">
    <div class="st-info">
      <div class="st-imgwrap"><img class="st-prize-img" id="stImg" alt=""><div class="st-wintag" id="stWinTag" hidden><span class="wt-lab">Winner</span><span class="wt-name" id="stWinName"></span></div></div>
      <div class="st-night" id="stNight"></div>
      <div class="st-prize" id="stPrize"></div>
      <div class="st-detail" id="stDetail"></div>
    </div>
    <div class="st-center">
      <div class="wheel" id="wheel" aria-hidden="true">
        <canvas class="wheel-slices" id="wheelCv"></canvas>
        <canvas class="wheel-rim" id="wheelRim"></canvas>
        <div class="wheel-hub"><span class="hub-lab">Prize</span><span class="hub-no" id="wheelHub"></span></div>
        <canvas class="wheel-lens" id="wheelLens"></canvas>
        <svg class="wheel-pointer" id="wheelPtr" viewBox="0 0 72 60"><path d="M2 30 L60 6 Q68 4 68 12 L68 48 Q68 56 60 54 Z" fill="#e9c46a" stroke="#081239" stroke-width="3" stroke-linejoin="round"/><circle cx="55" cy="30" r="6" fill="#fff6d0"/></svg>
      </div>
      <div class="plaque">
        <div class="st-name" id="stName" aria-live="polite"></div>
        <div class="st-count" id="stCount"></div>
      </div>
    </div>
    <div class="st-side">
      <svg class="menorah" id="menorah" viewBox="0 0 520 220" aria-hidden="true"></svg>
    </div>
    <div class="st-facts">
      <div class="st-sub" id="stSub"></div>
      <div class="st-seller" id="stSeller"></div>
      <div class="st-meta" id="stMeta"></div>
    </div>
  </div>
  <div class="stage-bot" id="stControls"></div>
  <div class="st-winners" id="stWinners"></div>
  <img class="stage-sponsors" src="img/sponsors.jpg?v=2" alt="Thank you to our sponsors">
  <canvas class="fx" id="fx" aria-hidden="true"></canvas>
</div>
<button class="sound-btn" id="soundBtn" type="button" hidden></button>
<div class="toast" id="toast" hidden></div>`;

/* ---------- Package matching ---------- */
function matchPackage(text) {
  const t = norm(text).toLowerCase().replace(/[’']/g, "'");
  if (!t) return null;
  if (/silver/.test(t) && /\b(each|all)\b/.test(t)) return "bs";
  if (/gold/.test(t) && /\b(each|all)\b/.test(t)) return "bg";
  const b = t.match(/\b(10|5|2|1)\s*tickets?\b.*\b(each|all|every)\b/);
  if (b) return "b" + b[1];
  for (const p of PACKAGES.slice(0, 6)) if (t === p.short.toLowerCase()) return p.id;
  const num = t.match(/(?:gold|silver|prize)\s*(?:package\s*)?#\s*([1-8])\b/) || t.match(/\bpackage\s*#\s*([1-8])\b/);
  if (num) return "p" + num[1];
  for (const p of ALL) if (t.includes(PRIZES[p].name.toLowerCase())) return "p" + p;
  return null;
}
// CauseMatch lists several packages in one cell ("Getaway for 2,Summer On Us") with matching quantities ("1,1").
function splitPackages(titleCell, qtyCell, hasQtyCol) {
  const title = norm(titleCell);
  if (!title) return [];
  const qtys = norm(qtyCell).split(/\s*,\s*/).filter(Boolean).map(q => Math.max(1, Math.round(parseFloat(q)) || 1));
  let parts = title.split(/\s*[;|\n]\s*/).filter(Boolean);
  if (parts.length === 1 && title.includes(",")) {
    const byComma = title.split(/\s*,\s*/).filter(Boolean);
    if (byComma.length === qtys.length || byComma.every(matchPackage)) parts = byComma;
  }
  return parts.map((p, i) => {
    let text = p, qty = hasQtyCol ? (qtys.length === parts.length ? qtys[i] : (qtys.length === 1 ? qtys[0] : 1)) : 1;
    let m = p.match(/^(.*?)\s*[x×]\s*(\d+)\s*$/i) || p.match(/^(.*?)\s*\((\d+)\)\s*$/);
    if (m) { text = m[1].trim(); qty = +m[2] * (hasQtyCol && qtys.length === 1 && parts.length === 1 ? qty : 1); }
    else if ((m = p.match(/^(\d+)\s*[x×]\s+(.*)$/i))) { text = m[2].trim(); qty = +m[1]; }
    return { text, qty };
  });
}
const AMOUNT_FALLBACK = { 500: "b10", 360: "b5", 250: "b2", 180: "b1", 150: "bg", 100: "bs" };

/* ---------- Column detection ---------- */
const FIELDS = [
  { key: "campaign", label: "Campaign", re: /^campaign( name)?$|^page name$/i },
  { key: "first", label: "First name", re: /first\s*name|^first$|given/i },
  { key: "last", label: "Last name", re: /last\s*name|^last$|surname|family name/i },
  { key: "name", label: "Full name (if no first/last)", re: /^(full\s*name|name|donor|donor\s*name|donor\s*full\s*name|customer\s*name|buyer)$/i },
  { key: "email", label: "Email", re: /e-?mail/i },
  { key: "phone", label: "Phone", re: /phone|mobile|cell/i },
  { key: "pkg", label: "Package (perk)", re: /perk\s*title|reward|package|perk|product|item|prize|option/i },
  { key: "qty", label: "Quantity", re: /perk\s*quantity|^(qty|quantity|units?)$|quantity/i },
  { key: "amount", label: "Amount", re: /without multiplier|amount in local currency donated|^amount$|^total$|donation amount|amount/i },
  { key: "status", label: "Payment status", re: /payment\s*status|^status$/i },
  { key: "date", label: "Purchase date and time", re: /date.*(hh|time)|^date$|created|^date/i },
  { key: "seller", label: "Sold by", re: /sold\s*by|seller|sales\s*person/i },
  // 2026 exports name the student who sold it under STUDENT NAME and leave SOLD BY NAME empty
  { key: "student", label: "Student", re: /^student(\s*name)?$/i },
  { key: "ambassador", label: "Ambassador", re: /ambassador/i },
  { key: "privacy", label: "Anonymous / privacy", re: /^privacy$|anonymous/i },
  // the name the donor asked to be shown on the donation page; "anonymous" there counts as the privacy box
  { key: "display", label: "Display name", re: /display\s*name/i },
  { key: "id", label: "Transaction ID", re: /^txn\s*id$|(donation|transaction|order|payment|receipt)\s*(id|#|no|number)|^id$/i },
];
const AVOID = /team|dedicat|honou?r|memory|display|card|referr|fundrais|comment|message|note|address|city|zip|country|^state|gift\s*aid|utm|stripe|fee|pledge|exchange|subscription|installment/i;
// split a pattern on its top-level "|" only, so grouped alternatives stay whole
function topLevelAlts(src) {
  const out = []; let depth = 0, cur = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") { cur += c + src[++i]; continue; }
    if (c === "(") depth++; else if (c === ")") depth--;
    if (c === "|" && depth === 0) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
function detectColumns(header) {
  const map = {}, used = new Set();
  for (const f of FIELDS) {
    // try each alternative in order, so the most specific heading wins
    const alts = topLevelAlts(f.re.source).map(s => new RegExp(s, "i"));
    let best = -1;
    for (const alt of alts) {
      header.forEach((h, i) => {
        if (best >= 0 || used.has(i)) return;
        const hh = norm(h);
        if (!hh || !alt.test(hh)) return;
        if (AVOID.test(hh) && !["seller", "ambassador", "display"].includes(f.key)) return;
        if (f.key === "amount" && /id$|date|number|#|count|ticket|perk|fee|tip|net/i.test(hh)) return;
        if (f.key === "pkg" && /id$|date|count|qty|quantity|number|amount|discount/i.test(hh)) return;
        if (f.key === "date" && /update|birth|pledge|due|reminder|batch/i.test(hh)) return;
        if (f.key === "phone" && /prefix/i.test(hh)) return;
        best = i;
      });
      if (best >= 0) break;
    }
    if (best >= 0) { map[f.key] = best; used.add(best); }
  }
  return map;
}
function findHeaderRow(rows) {
  let best = 0, bestScore = -1;
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const score = rows[r].filter(c => { const s = norm(c); return s && FIELDS.some(f => f.re.test(s)); }).length;
    if (score > bestScore) { bestScore = score; best = r; }
  }
  return best;
}
const EXCLUDE_STATUS = /refund|fail|cancel|declin|void|chargeback|reject|revers|dispute|error|unpaid/i;
function toNumber(v) { const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; }
function parseDate(v, header) {
  if (v instanceof Date) return isNaN(v) ? null : v;
  const s = norm(v); if (!s) return null;
  const utc = /utc/i.test(header);
  const m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i);
  if (m) {
    const dayFirst = /dd\s*\/\s*mm/i.test(header) || +m[1] > 12;
    let [d, mo] = dayFirst ? [+m[1], +m[2]] : [+m[2], +m[1]];
    let h = +(m[4] || 0); if (m[7]) h = (h % 12) + (/pm/i.test(m[7]) ? 12 : 0);
    const args = [+m[3], mo - 1, d, h, +(m[5] || 0), +(m[6] || 0)];
    const dt = utc ? new Date(Date.UTC(...args)) : new Date(...args);
    return isNaN(dt) ? null : dt;
  }
  const dt = new Date(utc && !/z|[+-]\d\d:?\d\d$/i.test(s) ? s.replace(" ", "T") + "Z" : s);
  return isNaN(dt) ? null : dt;
}
const isTrue = v => /^(true|yes|1|y|anonymous)$/i.test(norm(v));

/* ---------- Desk state ---------- */
const S = {
  source: "sample", fileName: "", upload: null, header: [], rows: [], map: {}, campaign: null,
  overrides: store.get("overrides", {}),
  selected: null, localDraws: store.get("localDraws", []), practice: [],
  processed: null, pool: null, keyHash: new Map(),
  flags: { oneWin: store.get("oneWin", false), perTicket: false, short: false, onlyNew: false, showPractice: store.get("showPractice", true) },
};
function stashDesk() {
  if (S.source === "sample") { session.del("desk"); session.set("sampleFlags", S.flags); return true; }
  const ok = session.set("desk", { header: S.header, rows: S.rows, map: S.map, campaign: S.campaign, fileName: S.fileName, upload: S.upload || null, selected: S.selected, flags: S.flags });
  if (!ok) toast("This file is too big to keep through the page reload. Load it again after the drawing if you need it.");
  return ok;
}

/* ---------- Processing ---------- */
function campaignsIn() {
  if (S.map.campaign == null) return [];
  const c = new Map();
  for (const r of S.rows) { const k = norm(r[S.map.campaign]); if (!k) continue; const d = parseDate(r[S.map.date], S.header[S.map.date] || ""); const e = c.get(k) || { name: k, rows: 0, last: 0 }; e.rows++; if (d && +d > e.last) e.last = +d; c.set(k, e); }
  return [...c.values()];
}
function pickCampaign(list) {
  if (list.length < 2) return null;
  const raffle = list.filter(c => /raffle|chanuk|hanuk|illumin/i.test(c.name));
  const pool = raffle.length ? raffle : list;
  return pool.sort((a, b) => b.last - a.last || b.rows - a.rows)[0].name;
}
function process() {
  const { rows, map } = S;
  const dateHeader = map.date != null ? S.header[map.date] : "";
  const entrants = new Map(); const groups = new Map();
  let counted = 0, excluded = 0, otherCampaign = 0, latest = null, total = 0, noDate = 0;
  const excludedRows = [], purchases = [];
  rows.forEach((r, i) => {
    const get = k => map[k] != null ? r[map[k]] : "";
    if (r.every(c => !norm(c))) return;
    if (S.campaign && map.campaign != null && norm(get("campaign")) !== S.campaign) { otherCampaign++; return; }
    total++;
    const status = norm(get("status"));
    const name = fixName(norm(map.first != null || map.last != null ? `${norm(get("first"))} ${norm(get("last"))}` : get("name")) || norm(get("name")));
    const email = norm(get("email")).toLowerCase();
    if (status && EXCLUDE_STATUS.test(status)) { excluded++; excludedRows.push({ name, status }); return; }
    const date = parseDate(get("date"), dateHeader);
    if (date && (!latest || date > latest)) latest = date;
    if (!date) noDate++;
    const amount = toNumber(get("amount"));
    const seller = fixName(norm(get("seller")) || norm(get("student")) || norm(get("ambassador")));
    const rowId = norm(get("id")) || "row" + (i + 1);
    let parts = splitPackages(get("pkg"), get("qty"), map.qty != null);
    const blank = !parts.length;
    if (blank) parts = [{ text: "", qty: 1 }];
    const rowPurchases = [];
    for (const p of parts) {
      // a row with no package chosen is decided on its own, since it could be anything
      const key = blank ? `(no package) ${rowId}` : p.text.toLowerCase().replace(/[’']/g, "'");
      let rule = S.overrides[key], how = rule ? "you" : "";
      if (!rule) { rule = blank ? (AMOUNT_FALLBACK[amount] || null) : matchPackage(p.text); how = rule ? (blank ? "amount" : "auto") : ""; }
      const g = groups.get(key) || { key, text: blank ? `No package chosen · $${fmt(amount)}` : p.text, blank, who: blank ? name : "", rule, how, rows: 0, qty: 0, examples: [] };
      g.rows++; g.qty += p.qty; if (g.examples.length < 3 && name && !blank) g.examples.push(name);
      groups.set(key, g);
      if (rule && rule !== "skip") {
        const tickets = {};
        for (const [prize, k] of Object.entries(PKG[rule].per)) tickets[prize] = k * p.qty;
        rowPurchases.push({ tickets, line: `${PKG[rule].short}${p.qty > 1 ? " ×" + p.qty : ""}`, rule, qty: p.qty });
      }
    }
    if (!rowPurchases.length) return;
    counted++;
    // A buyer is one name at one email. CauseMatch gives offline (cash/check) sales the email of whoever
    // entered them, so one email can carry several families: each name stays its own buyer (Dec 8).
    const ekey = name ? (email ? email + "|" : "name:") + name.toLowerCase() : (email || "row:" + i);
    const e = entrants.get(ekey) || { key: ekey, name: name || "(no name)", email, phone: "", private: false, purchases: [] };
    if (!e.phone) e.phone = norm(get("phone"));
    if (map.privacy != null && isTrue(get("privacy"))) e.private = true;
    // a donor who wrote "anonymous" as their name or display name is treated like the privacy box (Aaron, Dec 8)
    if (/anonym/i.test(name) || (map.display != null && /anonym/i.test(norm(get("display"))))) e.private = true;
    const rowPhone = norm(get("phone"));
    for (const rp of rowPurchases) { const pu = { ...rp, ekey, date, seller, rowId, phone: rowPhone, email }; e.purchases.push(pu); purchases.push(pu); }
    entrants.set(ekey, e);
  });
  const groupList = [...groups.values()].sort((a, b) => (a.rule ? 1 : 0) - (b.rule ? 1 : 0) || (a.blank - b.blank) || b.rows - a.rows);
  S.processed = { entrants: [...entrants.values()], purchases, groups: groupList, counted, excluded, excludedRows, otherCampaign, latest, total, noDate };
}

// Results that count: the page's saved results, plus any kept only in this browser when it couldn't save the page.
function savedDraws() {
  const ids = new Set(officialResults().map(r => r.id));
  return officialResults().concat(S.localDraws.filter(d => !ids.has(d.id)));
}
function officialDraws() { return S.source === "sample" ? S.practice : savedDraws(); }
// The results log and its download always show the saved winners, with or without a file loaded (Aaron, Dec 6)
function logDraws() { return savedDraws().concat(S.practice).sort((a, b) => a.night - b.night || a.drawnAt.localeCompare(b.drawnAt)); }
function nightRecord(n) { return latestFor(officialDraws(), n); }
// The night cards show the saved winner even when no file is loaded (sample mode), so the desk never reads
// "Selected" or "Not drawn yet" for a night that has a winner (Aaron, Dec 8). Practice draws show only where nothing is saved.
function cardRecord(n) {
  const all = savedDraws().filter(d => d.night === n);
  if (all.length) return latestFor(all, n) || null;
  return S.source === "sample" ? nightRecord(n) || null : null;
}
// The list for a night is frozen the moment its first drawing happens; later sales never change it.
// practice draws never freeze a list
function closeTime(n) { const t = officialDraws().filter(d => d.night === n && !d.practice).map(d => d.drawnAt).sort()[0]; return t ? new Date(t) : null; }
function lastDrawBefore(n) { const t = officialDraws().filter(d => d.night < n && d.status !== "void" && !d.practice).map(d => d.drawnAt).sort().pop(); return t ? new Date(t) : null; }

async function hashKey(k) { if (!S.keyHash.has(k)) S.keyHash.set(k, (await sha256(k)).slice(0, 16)); return S.keyHash.get(k); }
async function buildPool(night) {
  const N = NIGHTS[night - 1]; const prize = N.prize;
  const cutoff = closeTime(night), since = lastDrawBefore(night);
  const winners = S.flags.oneWin ? new Set(officialDraws().filter(d => d.status !== "void" && d.night < night).map(d => d.keyHash)) : new Set();
  const list = [];
  let lateLeftOut = 0;
  for (const e of S.processed.entrants) {
    const parts = [];
    for (const pu of e.purchases) {
      const k = pu.tickets[prize] || 0; if (!k) continue;
      if (cutoff && pu.date && pu.date > cutoff) { lateLeftOut += k; continue; }
      parts.push({ count: k, line: pu.line, seller: pu.seller, date: pu.date, phone: pu.phone, email: pu.email, rowId: pu.rowId, isNew: !!(since && pu.date && pu.date > since) });
    }
    if (!parts.length) continue;
    parts.sort((a, b) => (a.date ? +a.date : 0) - (b.date ? +b.date : 0));
    list.push({ key: e.key, name: e.name, email: e.email, phone: e.phone, private: e.private, keyHash: await hashKey(e.key), parts, count: parts.reduce((s, p) => s + p.count, 0), isNew: parts.some(p => p.isNew) });
  }
  const removed = list.filter(e => winners.has(e.keyHash));
  const entries = list.filter(e => !winners.has(e.keyHash))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.key.localeCompare(b.key));
  let next = 1;
  for (const e of entries) { e.from = next; for (const p of e.parts) { p.from = next; p.to = next + p.count - 1; next = p.to + 1; } e.to = next - 1; }
  const total = next - 1;
  const newTickets = entries.reduce((s, e) => s + e.parts.filter(p => p.isNew).reduce((t, p) => t + p.count, 0), 0);
  const canon = entries.map(e => `${e.from}-${e.to}\t${e.name}\t${e.keyHash}`).join("\n");
  const fp = (await sha256(`TGA-${night}-${prize}\n${canon}`)).slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, "$1 ");
  return { night, prize, entries, total, fp, removed, cutoff, since, newTickets, lateLeftOut };
}
function ticketOwner(pool, ticket) {
  let lo = 0, hi = pool.entries.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1, e = pool.entries[mid]; if (ticket < e.from) hi = mid - 1; else if (ticket > e.to) lo = mid + 1; else return { entry: e, part: e.parts.find(p => ticket >= p.from && ticket <= p.to) }; }
  return null;
}
// Single-prize tickets bought after that prize was already drawn can never be drawn.
function strandedPurchases() {
  const out = [];
  for (const pu of S.processed.purchases) {
    if (!pu.date) continue;
    const live = Object.keys(pu.tickets).map(Number).filter(p => { const c = closeTime(NIGHT_OF[p]); return !c || pu.date <= c; });
    if (!live.length) { const e = S.processed.entrants.find(x => x.key === pu.ekey); out.push({ name: e ? e.name : "", line: pu.line, date: pu.date, seller: pu.seller }); }
  }
  return out;
}

/* ---------- Desk rendering ---------- */
function renderChips() {
  const c = $("modeChips"); if (!c) return; c.replaceChildren();
  if (S.source === "sample") c.append(el("span", { class: "chip practice" }, el("span", { class: "dot" }), "Practice: sample data"));
  else c.append(el("span", { class: "chip live" }, el("span", { class: "dot" }), "Live file loaded"));
  c.append(el("span", { class: "chip " + (FEED.connected ? "live" : "warn"), text: FEED.connected ? "Connected to the live view" : "Connecting to the live view…" }));
}
function renderNights() {
  const box = $("nights"); box.replaceChildren();
  for (const N of NIGHTS) {
    const rec = cardRecord(N.n);
    const flames = el("span", { class: "flames", "aria-hidden": "true" }, ...Array.from({ length: 8 }, (_, i) => el("i", { class: i < N.n ? "on" : "" })));
    const ok = rec && rec.confirmed;
    box.append(el("button", { class: "night", type: "button", "aria-pressed": String(S.selected === N.n), onclick: () => selectNight(N.n) },
      el("div", { class: "pic" }, el("img", { src: `img/prize-${N.prize}.jpg`, alt: "", loading: "lazy" }), ok ? winTag(rec.name) : ""),
      el("div", { class: "body" },
        el("div", { class: "n" }, el("span", { class: "eyebrow", text: `Night ${N.n}` }), flames),
        el("div", { class: "prize", text: `#${N.prize} ${PRIZES[N.prize].name}` }),
        el("div", { class: "when", text: N.draw }),
        el("div", { class: "status" + (rec ? " won" : ""), text: rec ? `${rec.practice ? "Practice: " : ok ? "Won by " : "Drawn: "}${rec.name}${ok ? "" : " · not confirmed yet"}` : (S.selected === N.n ? "Selected" : "Not drawn yet") }))));
  }
}
function colLetter(i) { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
function renderLoad() {
  const P = S.processed;
  $("fileName").textContent = S.source === "sample" ? "Sample export loaded (made-up names)" : S.fileName;
  $("fileHint").textContent = S.source === "sample"
    ? "Practice with this. On the night, download the donations export from CauseMatch right before the drawing and drop it here."
    : `${fmt(P.total)} purchases in this raffle${P.latest ? " · newest " + when(P.latest) : ""}. Load a fresh download before each drawing.`;
  const camps = campaignsIn();
  $("campaignRow").hidden = camps.length < 2;
  if (camps.length >= 2) {
    const sel = $("campaignSel"); sel.replaceChildren(...camps.sort((a, b) => b.last - a.last).map(c => el("option", { value: c.name, text: `${c.name} (${fmt(c.rows)} rows)` })));
    sel.value = S.campaign || "";
  }
  const needs = P.groups.filter(g => !g.rule).length;
  $("loadStats").replaceChildren(
    el("div", { class: "stat" }, el("b", { text: fmt(P.counted) }), el("span", { text: "purchases counted" })),
    el("div", { class: "stat" }, el("b", { text: fmt(P.entrants.length) }), el("span", { text: "people in the raffle" })),
    el("div", { class: "stat" + (P.excluded ? " warn" : "") }, el("b", { text: fmt(P.excluded) }), el("span", { text: "refunded or failed, left out" })),
    el("div", { class: "stat" + (needs ? " bad" : "") }, el("b", { text: fmt(needs) }), el("span", { text: needs === 1 ? "item needs a decision" : "items need a decision" })),
  );
  const notes = $("loadNotices"); notes.replaceChildren();
  const missing = [];
  if (S.map.pkg == null) missing.push("package (perk)");
  if (S.map.first == null && S.map.last == null && S.map.name == null) missing.push("name");
  if (S.map.email == null) missing.push("email");
  if (missing.length) notes.append(el("div", { class: "notice bad", text: `Couldn't find a ${missing.join(", ")} column. Pick it under "Columns used from the file" below.` }));
  if (P.otherCampaign) notes.append(el("div", { class: "notice good", text: `${fmt(P.otherCampaign)} rows from other campaigns in this file are left out.` }));
  if (S.map.date == null && S.source !== "sample") notes.append(el("div", { class: "notice warn", text: "No purchase date column was found, so purchases made after a drawing can't be kept out of that night's list." }));
  if (S.map.seller == null && S.map.student == null && S.map.ambassador == null && S.source !== "sample") notes.append(el("div", { class: "notice warn", text: "No \"Sold by\" or ambassador column was found, so the seller won't be shown." }));
  if (S.map.status == null && S.source !== "sample") notes.append(el("div", { class: "notice warn", text: "No payment status column was found, so refunds can't be left out automatically. Check CauseMatch for refunds before drawing." }));

  const grid = $("mapGrid"); grid.replaceChildren();
  for (const f of FIELDS) {
    const sel = el("select", { id: "map-" + f.key, onchange: e => { const v = e.target.value; if (v === "") delete S.map[f.key]; else S.map[f.key] = +v; if (f.key === "campaign") S.campaign = pickCampaign(campaignsIn()); stashDesk(); syncDeskSoon(); refresh(); } },
      el("option", { value: "", text: "(not in file)" }),
      ...S.header.map((h, i) => el("option", { value: String(i), text: `${colLetter(i)}: ${norm(h) || "(blank heading)"}` })));
    sel.value = S.map[f.key] != null ? String(S.map[f.key]) : "";
    grid.append(el("label", { for: "map-" + f.key }, f.label, sel));
  }
}
function pkgSelect(g) {
  const sel = el("select", { "aria-label": `What is "${g.text}"?`, onchange: e => {
    const v = e.target.value;
    if (v === "") delete S.overrides[g.key]; else S.overrides[g.key] = v;
    store.set("overrides", S.overrides); refresh(); shareOverrides({ [g.key]: v });
  } },
    el("option", { value: "", text: g.rule && g.how !== "you" ? "Matched automatically" : "Choose what this is…" }),
    el("option", { value: "skip", text: "Not a raffle ticket (leave out)" }),
    ...PACKAGES.map(p => el("option", { value: p.id, text: `${p.label} · $${p.price}` })));
  sel.value = g.how === "you" ? g.rule : "";
  return sel;
}
function perPrizeText(rule) {
  if (!rule || rule === "skip") return "";
  const per = PKG[rule].per, ks = Object.keys(per);
  if (ks.length === 8) return `${per[1]} in every prize`;
  if (ks.length === 4) return `1 in each ${+ks[0] === 1 ? "Gold (#1–4)" : "Silver (#5–8)"}`;
  return `1 in #${ks[0]} only`;
}
function renderPackages() {
  const P = S.processed;
  const needs = P.groups.filter(g => !g.rule);
  const box = $("reviewBox"); box.replaceChildren();
  if (needs.length) {
    box.append(el("div", { class: "notice bad" },
      `${needs.length === 1 ? "One item" : needs.length + " items"} in the file didn't match a raffle package. Choose what each one is. Your choices are remembered for later files.`,
      needs.some(g => g.blank) ? el("div", { style: "margin-top:8px" }, el("button", { class: "btn", type: "button", onclick: () => {
        needs.filter(g => g.blank).forEach(g => S.overrides[g.key] = "skip"); store.set("overrides", S.overrides); refresh(); shareOverrides(Object.fromEntries(needs.filter(g => g.blank).map(g => [g.key, "skip"])));
      }, text: "Leave out every purchase with no package chosen" })) : ""));
  } else {
    box.append(el("div", { class: "notice good", text: "Every package in the file is matched. Check the ticket counts below look right." }));
  }
  const stranded = strandedPurchases();
  if (stranded.length) box.append(el("div", { class: "notice warn" },
    `${stranded.length === 1 ? "One purchase was" : stranded.length + " purchases were"} made after its prize was already drawn, so it can't win anything: `,
    stranded.slice(0, 6).map(s => `${s.name} (${s.line}, ${when(s.date)}${s.seller ? ", sold by " + s.seller : ""})`).join("; "),
    stranded.length > 6 ? ` and ${stranded.length - 6} more.` : ".",
    " Close each prize's package in CauseMatch after its drawing to stop this."));
  $("pkgSummary").textContent = `${P.groups.length} package names found`;
  $("pkgTable").replaceChildren(
    el("thead", null, el("tr", null, el("th", { text: "In the file" }), el("th", { text: "Counts as" }), el("th", { text: "Tickets" }), el("th", { class: "r", text: "Rows" }), el("th", { class: "r", text: "Qty" }), el("th", { text: "Decision" }))),
    el("tbody", null, ...P.groups.map(g => el("tr", null,
      el("td", null, el("div", { text: g.text }), g.who ? el("div", { class: "muted small", text: g.who }) : g.examples.length ? el("div", { class: "muted small", text: "e.g. " + g.examples.join(", ") }) : null),
      el("td", null, !g.rule ? el("span", { class: "chip bad", text: "Needs a decision" }) : g.rule === "skip" ? el("span", { class: "chip quiet", text: "Left out" }) :
        el("div", { class: "pk" }, el("img", { src: PKG[g.rule].img, alt: "", loading: "lazy" }), el("div", null, PKG[g.rule].label, g.how === "amount" ? el("div", { class: "muted small", text: "matched by price" }) : g.how === "you" ? el("div", { class: "muted small", text: "your choice" }) : null))),
      el("td", { text: perPrizeText(g.rule) }),
      el("td", { class: "r", text: fmt(g.rows) }), el("td", { class: "r", text: fmt(g.qty) }),
      el("td", null, pkgSelect(g))))));
}
let poolSeq = 0;
async function renderPool() {
  const seq = ++poolSeq;
  const pool = await buildPool(S.selected);
  if (seq !== poolSeq) return;
  S.pool = pool;
  const N = NIGHTS[S.selected - 1];
  $("poolFor").textContent = `Night ${N.n} · Prize #${N.prize} ${PRIZES[N.prize].name} · drawn ${N.draw}`;
  const top = pool.entries.reduce((m, e) => Math.max(m, e.count), 0);
  $("poolStats").replaceChildren(
    el("div", { class: "stat" }, el("b", { text: fmt(pool.total) }), el("span", { text: "tickets in this drawing" })),
    el("div", { class: "stat" }, el("b", { text: fmt(pool.entries.length) }), el("span", { text: "people holding them" })),
    el("div", { class: "stat new" }, el("b", { text: pool.since ? fmt(pool.newTickets) : "–" }), el("span", { text: pool.since ? "tickets added since the last drawing" : "new since last drawing (after night 1)" })),
    el("div", { class: "stat" }, el("b", { text: pool.total ? (100 * top / pool.total).toFixed(1) + "%" : "–" }), el("span", { text: "best single chance" })),
    el("div", { class: "stat" }, el("b", { class: "mono", style: "font-size:15px;padding-top:6px", text: pool.fp }), el("span", { text: "list fingerprint" })),
  );
  const notes = $("poolNotices"); notes.replaceChildren();
  const byEmail = new Map();
  for (const e of pool.entries) if (e.email) byEmail.set(e.email, (byEmail.get(e.email) || 0) + 1);
  const shared = [...byEmail.values()].filter(n => n > 1);
  if (shared.length) notes.append(el("div", { class: "notice", text: `${fmt(shared.length)} ${shared.length === 1 ? "email is" : "emails are"} used by more than one buyer name (often office cash and check sales). Each name is counted as its own buyer, with its own tickets.` }));
  if (pool.cutoff) notes.append(el("div", { class: "notice good", text: `This list was frozen when the prize was drawn (${when(pool.cutoff)}). ${pool.lateLeftOut ? fmt(pool.lateLeftOut) + " tickets bought after that are left out of it." : "Later purchases don't change it."}` }));
  else if (pool.since) notes.append(el("div", { class: "notice new", text: `Purchases since the last drawing (${when(pool.since)}) are marked New. They count for this prize and every prize still to come.` }));
  const drawn = nightRecord(S.selected);
  if (drawn && !drawn.confirmed) {
    const b = el("button", { class: "btn gold", type: "button", text: "Confirm winner" });
    b.addEventListener("click", async () => { b.disabled = true; if (await confirmResult(drawn)) refresh(); else b.disabled = false; });
    notes.append(el("div", { class: "notice warn confirm-row" }, el("span", { text: `${drawn.name} was drawn for this prize and isn't confirmed yet. Once you confirm, the name shows on the prize on the live page.` }), b));
  } else if (drawn) notes.append(el("div", { class: "notice good confirm-row" }, el("span", { text: `${drawn.name} is confirmed as the winner.` }), ...winnerGraphicButtons(drawn)));
  $("openStage").disabled = !pool.total;
  renderPoolTable();
}
function renderPoolTable() {
  const pool = S.pool; if (!pool) return;
  const q = norm($("poolSearch").value).toLowerCase().replace(/^#/, "");
  let rows = pool.entries;
  if (S.flags.onlyNew) rows = rows.filter(e => e.isNew);
  if (q) rows = /^\d+$/.test(q) ? rows.filter(e => +q >= e.from && +q <= e.to)
    : rows.filter(e => e.name.toLowerCase().includes(q) || e.email.includes(q) || e.parts.some(p => (p.seller || "").toLowerCase().includes(q)));
  $("poolCount").textContent = (q || S.flags.onlyNew) ? `${fmt(rows.length)} of ${fmt(pool.entries.length)} shown` : (pool.removed.length ? `${pool.removed.length} earlier ${pool.removed.length === 1 ? "winner" : "winners"} left out` : "");
  const shown = rows.slice(0, 400);
  $("poolTable").replaceChildren(
    el("thead", null, el("tr", null, el("th", { text: "Ticket numbers" }), el("th", { text: "Name" }), el("th", { class: "r", text: "Tickets" }), el("th", { text: "Packages" }), el("th", { text: "Sold by" }))),
    el("tbody", null, ...shown.map(e => el("tr", null,
      el("td", { class: "mono", text: e.from === e.to ? `${e.from}` : `${e.from}–${e.to}` }),
      el("td", null, el("div", { text: e.name }), el("div", { class: "muted small", text: e.email })),
      el("td", { class: "r", text: fmt(e.count) }),
      el("td", null, ...e.parts.map(p => el("span", { class: "tag" + (p.isNew ? " new" : ""), title: p.date ? "Bought " + when(p.date) : "", text: (p.isNew ? "New · " : "") + p.line + (p.count > 1 ? ` (${p.count})` : "") }))),
      el("td", { class: "small", text: [...new Set(e.parts.map(p => p.seller).filter(Boolean))].join(", ") || "–" })))),
    rows.length > 400 ? el("tfoot", null, el("tr", null, el("td", { colspan: "5", class: "muted", text: `Showing the first 400. The download has all ${fmt(rows.length)}.` }))) : "");
}
function renderUploads() {
  const t = $("upTable"); if (!t) return;
  const ups = uploadHistory();
  if (!ups.length) { t.replaceChildren(el("tbody", null, el("tr", null, el("td", { class: "muted", text: "No uploads in this browser yet." })))); return; }
  const used = new Map();
  for (const d of savedDraws()) if (d.fileInfo && d.fileInfo.hash && !d.practice && d.status !== "void") (used.get(d.fileInfo.hash) || used.set(d.fileInfo.hash, []).get(d.fileInfo.hash)).push("Night " + d.night);
  const cur = S.source === "file" && S.upload ? S.upload : null;
  t.replaceChildren(
    el("thead", null, el("tr", null, ...["Uploaded", "File", "Rows", "Tickets", "Newest purchase", "Hash", "Used for"].map((h, i) => el("th", { class: i === 2 || i === 3 ? "r" : "", text: h })))),
    el("tbody", null, ...ups.map(u => el("tr", null,
      el("td", { class: "small", text: when(new Date(u.at)) }),
      el("td", { class: "small" }, u.name, cur && cur.hash === u.hash && cur.at === u.at ? el("span", { class: "chip live", style: "margin-left:6px", text: "On the desk now" }) : ""),
      el("td", { class: "r", text: fmt(u.rows || 0) }), el("td", { class: "r", text: fmt(u.tickets || 0) }),
      el("td", { class: "small", text: u.newest ? when(new Date(u.newest)) : "–" }),
      el("td", { class: "mono small", text: u.hash }),
      el("td", { class: "small", text: (used.get(u.hash) || []).join(", ") || "–" })))));
}
// The buyer behind each saved winner, looked up in the file loaded in this browser. Organizer only: it is shown
// on this desk and never sent anywhere. Winners drawn before Dec 8 were keyed by email alone, so a shared email
// can match several buyers; the seller on the record then picks the one it was (Aaron, Dec 8).
async function logBuyers(list) {
  const out = new Map();
  if (S.source !== "file" || !S.processed) return out;
  const byHash = new Map();
  for (const e of S.processed.entrants) for (const k of new Set([e.key, e.email].filter(Boolean))) {
    const h = await hashKey(k); (byHash.get(h) || byHash.set(h, []).get(h)).push(e);
  }
  const low = v => norm(v).toLowerCase();
  for (const d of list) {
    if (d.practice || d.status === "void" || !d.keyHash) continue;
    let m = [...new Set(byHash.get(d.keyHash) || [])].filter(e => e.purchases.some(p => p.tickets && p.tickets[d.prize]));
    if (m.length > 1 && d.seller) {
      const bySeller = m.filter(e => e.purchases.some(p => (p.tickets && p.tickets[d.prize]) && low(p.seller) === low(d.seller)));
      if (bySeller.length) m = bySeller;
    }
    if (m.length) out.set(d.id, m.map(e => {
      const pu = e.purchases.filter(p => p.tickets && p.tickets[d.prize]);
      const phone = (pu.find(p => p.phone) || {}).phone || e.phone || "";
      const txns = [...new Set(pu.map(p => p.rowId).filter(id => id && !/^row\d+$/.test(id)))];
      return [e.name, phone, e.email, txns.length ? "TXN " + txns.join(", ") : ""].filter(Boolean).join(" · ");
    }));
  }
  return out;
}
let logSeq = 0;
// a drawing that a later drawing for the same night replaced (the later one is the winner)
const replaced = d => !d.practice && d.status !== "void" && savedDraws().some(o => o.night === d.night && !o.practice && o.status !== "void" && o.drawnAt > d.drawnAt);
function renderLog() {
  const list = logDraws();
  $("logWhere").textContent = "Sent to the live view and kept by the site";
  const t = $("logTable");
  if (!list.length) { t.replaceChildren(el("tbody", null, el("tr", null, el("td", { class: "muted", text: "No drawings yet. Each winner appears here the moment they're drawn, with the winning ticket, who sold it, and the list fingerprint." })))); return; }
  t.replaceChildren(
    el("thead", null, el("tr", null, ...["Night", "Prize", "Winner", "Ticket", "Sold by", "Pool", "Fingerprint", "File used", "Drawn", "", "Share"].map((h, i) => el("th", { class: i === 3 || i === 5 ? "r" : "", text: h })))),
    el("tbody", null, ...list.map(d => el("tr", { class: d.status === "void" ? "void" : "" },
      el("td", { text: d.night }), el("td", { text: `#${d.prize} ${PRIZES[d.prize].name}` }),
      el("td", null, el("div", { text: d.name }), el("div", { class: "muted small log-buyer", "data-id": d.id })),
      el("td", { class: "r mono", text: `#${fmt(d.ticket)}` }),
      el("td", null, d.seller || "–", d.pkg ? el("div", { class: "muted small", text: d.pkg }) : null),
      el("td", { class: "r", text: fmt(d.poolTickets) }),
      el("td", { class: "mono small", text: d.fp }),
      el("td", { class: "small" }, el("div", { text: d.file || "–" }), d.fileInfo ? el("div", { class: "muted small", text: fileLine(d.fileInfo) }) : ""),
      el("td", { class: "small", text: new Date(d.drawnAt).toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" }) }),
      el("td", { class: "keep" }, d.practice ? el("span", { class: "chip practice", text: "Practice" }) : d.status === "void" ? el("span", { class: "chip bad", text: "Void: " + (d.voidReason || "") }) : d.localOnly ? el("span", { class: "chip warn", text: "This browser only" }) : replaced(d) ? el("span", { class: "chip warn", text: "Replaced by a later draw" }) : el("span", { class: "chip live", text: "Official" })),
      el("td", { class: "keep" }, d.status === "void" ? "" : el("div", { class: "row", style: "gap:6px;flex-wrap:nowrap" }, ...logShare(d), d.practice ? null : logVoidButton(d)))))));
  const seq = ++logSeq;
  logBuyers(list).then(map => {
    if (seq !== logSeq) return;
    for (const cell of t.querySelectorAll(".log-buyer")) {
      const b = map.get(cell.dataset.id);
      cell.textContent = b ? (b.length > 1 ? `${b.length} buyers share this email: ` : "Buyer (this desk only): ") + b.join(" | ") : (S.source === "file" ? "Buyer not in the loaded file" : "Load the file to see the buyer");
    }
  }).catch(() => {});
}
// Void a drawing from the results log, any time after the draw screen is closed (Aaron, Dec 9).
// Same reasons as the draw screen; a confirmed winner needs one more press. The row stays in the log, marked void.
const VOID_REASONS = ["Winner couldn't be reached", "Winner isn't eligible", "Drawn from the wrong list", "Other"];
function logVoidButton(d) {
  const box = el("span", { class: "row log-void", style: "gap:6px;flex-wrap:nowrap" });
  const start = () => {
    const sel = el("select", { "aria-label": "Reason for voiding", class: "log-void-reason" }, ...VOID_REASONS.map(r => el("option", { value: r, text: r })));
    const go = el("button", { class: "btn small danger log-void-go", type: "button", text: "Void it" });
    let armed = false;
    go.addEventListener("click", async () => {
      if (d.confirmed && !armed) { armed = true; go.textContent = `Yes, void ${d.name}'s confirmed win`; return; }
      go.disabled = true;
      if (await voidFromLog(d, sel.value)) refresh(); else go.disabled = false;
    });
    box.replaceChildren(sel, go, el("button", { class: "btn small", type: "button", text: "Cancel", onclick: () => box.replaceChildren(open) }));
  };
  const open = el("button", { class: "btn small log-void-open", type: "button", text: "Void…", onclick: start });
  box.append(open);
  return box;
}
async function voidFromLog(d, reason) {
  if (!SIGNER) { toast(publishError("locked")); return false; }
  const at = new Date().toISOString();
  if (d.localOnly) {
    const l = S.localDraws.find(x => x.id === d.id); if (l) { l.status = "void"; l.voidReason = reason; l.voidedAt = at; } store.set("localDraws", S.localDraws);
    toast("Voided in this browser. The night can be drawn again."); return true;
  }
  const r = await publishState(s => {
    const x = s.results.find(y => y.id === d.id); if (x) { x.status = "void"; x.voidReason = reason; x.voidedAt = at; }
    // if the live screen is still showing this result, take it down
    if (s.live && s.live.id === d.id) s.live = null;
  });
  if (!r.ok) { toast("Couldn't void it. " + publishError(r.code)); return false; }
  toast(`Night ${d.night} voided for everyone. It stays in the log, and the night can be drawn again.`);
  return true;
}
function logShare(d) {
  const pic = el("button", { class: "btn small", type: "button", text: "Picture" });
  const clip = el("button", { class: "btn small", type: "button", text: "Clip" });
  pic.addEventListener("click", async () => { pic.disabled = true; try { await winnerPicture(d); } catch { toast("Couldn't make the picture here."); } pic.disabled = false; });
  clip.addEventListener("click", async () => {
    clip.disabled = true;
    try { const names = await namesForNight(d.night); await winnerClip(d, names, p => clip.textContent = `${Math.round(p * 100)}%`); }
    catch { toast("Couldn't make the clip in this browser. Try Chrome or Safari."); }
    clip.textContent = "Clip"; clip.disabled = false;
  });
  return [pic, clip];
}
function renderPubState() {
  const L = STATE.live;
  $("pubState").textContent = L ? `Live screen: ${L.phase === "test" ? "test" : L.phase === "ready" ? "night " + L.night + ", waiting to draw" : L.phase === "drawn" ? "night " + L.night + " winner" : "cleared"} (${hhmm(L.at)})` : "Live screen: showing the schedule";
}

async function refresh() {
  process();
  if (S.selected == null) S.selected = (NIGHTS.find(N => !cardRecord(N.n) || cardRecord(N.n).practice) || NIGHTS[7]).n;
  renderChips(); renderNights(); renderLoad(); renderPackages(); renderLog(); renderUploads(); renderPubState(); upNow();
  await renderPool();
}
function selectNight(n) { S.selected = n; renderNights(); renderPool(); }

/* ---------- File loading ---------- */
function loadTable(aoa, name, source, keepSelected) {
  const h = findHeaderRow(aoa);
  S.header = (aoa[h] || []).map(norm);
  S.rows = aoa.slice(h + 1).map(r => S.header.map((_, i) => r[i] ?? ""));
  S.map = detectColumns(S.header);
  S.campaign = pickCampaign(campaignsIn());
  S.fileName = name; S.source = source;
  if (!keepSelected) S.selected = null;
  $("mapDetails").open = false;
  stashDesk();
  return refresh().then(v => { window.TGAAnalysis && TGAAnalysis.liveChanged(); return v; });
}
// Each upload's fingerprint (never the file): name, when it was uploaded, rows, purchases counted, tickets,
// newest purchase and a hash of the file's bytes. The last 20 are kept in this browser, and each drawing records
// the fingerprint of the file it used, so anyone can check afterwards that the newest file was used (Aaron, Dec 8).
const UPLOAD_KEEP = 20;
async function hashBytes(buf) {
  const bytes = new Uint8Array(buf);
  let h = null;
  if (hasSubtle()) { try { h = hex(await crypto.subtle.digest("SHA-256", bytes)); } catch {} }
  return (h || hex(sha256Bytes(bytes))).slice(0, 12).toUpperCase();
}
function uploadHistory() { return store.get("uploads", []); }
function recordUpload(info) {
  const list = uploadHistory().filter(u => !(u.hash === info.hash && u.at === info.at));
  list.unshift(info); store.set("uploads", list.slice(0, UPLOAD_KEEP));
}
function ticketTotal() {
  if (!S.processed) return 0;
  return S.processed.purchases.reduce((s, p) => s + Object.values(p.tickets || {}).reduce((a, b) => a + (+b || 0), 0), 0);
}
const fileLine = f => f ? [f.at ? "uploaded " + when(new Date(f.at)) : "", f.rows != null ? fmt(f.rows) + " rows" : "", f.tickets ? fmt(f.tickets) + " tickets" : "", f.newest ? "newest purchase " + when(new Date(f.newest)) : "", f.hash ? "#" + f.hash : ""].filter(Boolean).join(" · ") : "";
async function readFile(file) {
  if (!window.XLSX) { toast("The spreadsheet reader didn't load. Check the connection and reload the page."); return; }
  try {
    const buf = await file.arrayBuffer();
    const hash = await hashBytes(buf);
    const wb = XLSX.read(buf, { type: "array", raw: true, cellDates: true });
    let best = null;
    for (const n of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true, blankrows: false });
      if (!best || aoa.length > best.aoa.length) best = { n, aoa };
    }
    if (!best || best.aoa.length < 2) { toast("That file has no rows to read."); return; }
    // dates from Excel become text so they survive the page reload after each drawing
    const aoa = best.aoa.map(r => r.map(c => c instanceof Date ? c.toISOString() : c));
    S.upload = { name: file.name, at: new Date().toISOString(), hash };
    await loadTable(aoa, file.name, "file");
    const P = S.processed;
    Object.assign(S.upload, { rows: S.rows.length, purchases: P ? P.counted : 0, tickets: ticketTotal(), newest: P && P.latest ? P.latest.toISOString() : "" });
    recordUpload({ ...S.upload }); stashDesk(); renderUploads(); syncDeskSoon(true);
    toast(`Loaded ${file.name}`);
  } catch (err) { toast("Couldn't read that file. Save it from CauseMatch as .xlsx or .csv and try again."); }
}

/* ---------- Sample export, shaped like a real CauseMatch file (made-up people) ---------- */
function sampleData() {
  let seed = 5787; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const firsts = ["Leah", "Rivka", "Chaya", "Miriam", "Esther", "Sarah", "Devorah", "Rachel", "Malka", "Shira", "Yael", "Tova", "Dina", "Batsheva", "Naomi", "Yosef", "Dovid", "Moshe", "Eli", "Avi", "Shmuel", "Binyamin", "Ari", "Yehuda"];
  const lasts = ["Adler", "Baum", "Feld", "Gross", "Hirsch", "Kessler", "Klein", "Lerner", "Mandel", "Roth", "Schreiber", "Stern", "Weiss", "Wolf", "Zeller", "Brenner", "Falk", "Gelb"];
  const sellers = ["Ambassador A", "Ambassador B", "Ambassador C", "Ambassador D", "Ambassador E", ""];
  const weights = [["10 Tickets in Each Package", 500, 3], ["5 Tickets in Each Package", 360, 4], ["2 Tickets in Each Package", 250, 5], ["1 Ticket in Each Package", 180, 8], ["1 Ticket in Each Gold Package", 150, 5], ["1 Ticket in Each Silver Package", 100, 5],
    ["Summer On Us", 50, 4], ["Crowning Glory", 50, 3], ["Siyum Hashas", 50, 2], ["Getaway for 2", 50, 3], ["Grill Master", 36, 2], ["Shopping Spree", 36, 3], ["Library of Your Dreams", 36, 2], ["Night Out", 36, 2]];
  const bag = weights.flatMap(([n, p, w]) => Array(w).fill([n, p]));
  const out = [["FIRST NAME", "LAST NAME", "EMAIL", "CAMPAIGN", "DONATION AMOUNT IN DEFAULT CURRENCY", "DATE (DD/MM/YYYY HH:MM) UTC", "PHONE", "TXN ID", "PRIVACY", "PAYMENT STATUS", "SOLD BY NAME", "PERK TITLE", "PERK AMOUNT", "PERK QUANTITY"]];
  const people = [];
  for (let i = 0; i < 46; i++) { const f = pick(firsts), l = pick(lasts); people.push([f, l, `${f}.${l}${i}`.toLowerCase() + "@example.com", `713555${String(1000 + Math.floor(rnd() * 8999))}`, pick(sellers)]); }
  const pad = n => String(n).padStart(2, "0");
  const stamp = d => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  let id = 880100;
  for (let i = 0; i < 70; i++) {
    const p = people[i < 46 ? i : Math.floor(rnd() * 46)];
    const k = rnd() < 0.1 ? 2 : 1;
    const picks = Array.from({ length: k }, () => pick(bag));
    const q = picks.map(() => rnd() < 0.1 ? 2 : 1);
    const d = new Date(Date.now() - Math.floor((1 + rnd() * 20) * 864e5));
    out.push([p[0], p[1], p[2], "Illuminations: TGA Chanukah Raffle", String(picks.reduce((s, x, j) => s + x[1] * q[j], 0)), stamp(d), p[3], String(id++), rnd() < 0.15 ? "TRUE" : "FALSE", "PAYMENT SUCCEEDED", p[4],
      "'" + picks.map(x => x[0]).join(","), "'" + picks.map(x => x[1]).join(","), "'" + q.join(",")]);
  }
  out.push(["Tova", "Brenner", "tova.brenner90@example.com", "Illuminations: TGA Chanukah Raffle", "180", stamp(new Date(Date.now() - 3 * 864e5)), "7135554410", String(id++), "FALSE", "REFUNDED", "Ambassador B", "'1 Ticket in Each Package", "'180", "'1"]);
  out.push(["Naomi", "Falk", "naomi.falk92@example.com", "Illuminations: TGA Chanukah Raffle", "18", stamp(new Date(Date.now() - 2 * 864e5)), "7135553301", String(id++), "FALSE", "PAYMENT SUCCEEDED", "", "", "", ""]);
  out.push(["Avi", "Gelb", "avi.gelb91@example.com", "TGA Campaign 2026", "360", "12/05/2026 15:00", "7135557720", String(id++), "FALSE", "PAYMENT SUCCEEDED", "", "", "", ""]);
  return out;
}

/* ---------- Exports ---------- */
const TYPES = { jpg: "image/jpeg", mp4: "video/mp4", gif: "image/gif", csv: "text/csv", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
async function save(filename, data) {
  const type = TYPES[filename.split(".").pop()] || "application/octet-stream";
  const blob = data instanceof Blob && data.type ? data : new Blob([data], { type });
  // on phones, offer the share sheet (WhatsApp, Photos) when the browser allows it
  try {
    const file = new File([blob], filename, { type });
    if (/iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast("Saved " + filename);
}
function sheetName(s) { return s.replace(/[:\\/?*\[\]]/g, "").slice(0, 31); }
const sellersOf = e => [...new Set(e.parts.map(p => p.seller).filter(Boolean))].join(", ");
async function workbook() {
  if (!window.XLSX) { toast("The spreadsheet writer didn't load. Reload the page."); return; }
  const wb = XLSX.utils.book_new();
  const P = S.processed;
  const summary = [["Name", "Email", "Phone", "Sold by", ...NIGHTS.map(N => `N${N.n} #${N.prize} ${PRIZES[N.prize].name}`)]];
  for (const e of [...P.entrants].sort((a, b) => a.name.localeCompare(b.name))) {
    const t = {}; e.purchases.forEach(pu => Object.entries(pu.tickets).forEach(([p, k]) => t[p] = (t[p] || 0) + k));
    summary.push([e.name, e.email, e.phone, [...new Set(e.purchases.map(p => p.seller).filter(Boolean))].join(", "), ...NIGHTS.map(N => t[N.prize] || 0)]);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "All entrants");
  for (const N of NIGHTS) {
    const pool = await buildPool(N.n);
    const aoa = [[`Night ${N.n} · Prize #${N.prize} ${PRIZES[N.prize].name} · drawn ${N.draw}`], [`${pool.total} tickets · ${pool.entries.length} people · fingerprint ${pool.fp}${pool.cutoff ? " · frozen at " + pool.cutoff.toISOString() : ""}`], []];
    if (S.flags.perTicket) {
      aoa.push(["Ticket", "Name", "Email", "Phone", "Package", "Sold by", "Bought"]);
      for (const e of pool.entries) for (const p of e.parts) for (let t = p.from; t <= p.to; t++) aoa.push([t, e.name, e.email, e.phone, p.line, p.seller, p.date ? p.date.toISOString() : ""]);
    } else {
      aoa.push(["First ticket", "Last ticket", "Tickets", "Name", "Email", "Phone", "Packages", "Sold by", "New since last drawing"]);
      for (const e of pool.entries) aoa.push([e.from, e.to, e.count, e.name, e.email, e.phone, e.parts.map(p => p.line).join("; "), sellersOf(e), e.isNew ? "yes" : ""]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName(`N${N.n} #${N.prize} ${PRIZES[N.prize].name}`));
  }
  const bySeller = new Map();
  for (const pu of P.purchases) { const k = pu.seller || "(no seller)"; const s = bySeller.get(k) || { n: 0, t: 0 }; s.n++; s.t += Object.values(pu.tickets).reduce((a, b) => a + b, 0); bySeller.set(k, s); }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Sold by", "Packages sold", "Tickets across all prizes"], ...[...bySeller.entries()].sort((a, b) => b[1].t - a[1].t).map(([k, s]) => [k, s.n, s.t])]), "Sellers");
  const rev = [["In the file", "Counts as", "Rows", "Qty"], ...P.groups.map(g => [g.text + (g.who ? " · " + g.who : ""), !g.rule ? "NEEDS A DECISION" : g.rule === "skip" ? "Left out" : PKG[g.rule].label, g.rows, g.qty])];
  rev.push([], ["Refunded / failed rows left out"], ...P.excludedRows.map(r => [r.name, r.status]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rev), "Package check");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resultsAoa()), "Results");
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  await save(`TGA-raffle-tickets-${stamp}.xlsx`, new Blob([out]));
}
function resultsAoa() {
  const list = logDraws();
  return [["Night", "Prize", "Winner", "Winning ticket", "Package it came from", "Sold by", "Tickets held", "Tickets in pool", "People in pool", "Fingerprint", "Drawn at", "Status", "Void reason", "Voided at", "Source file", "File uploaded at", "File rows", "File tickets", "File newest purchase", "File hash"],
    ...list.map(d => [d.night, `#${d.prize} ${PRIZES[d.prize].name}`, d.name, d.ticket, d.pkg || "", d.seller || "", d.held, d.poolTickets, d.poolEntrants, d.fp, d.drawnAt, d.practice ? "practice" : d.status, d.voidReason || "", d.voidedAt || "", d.file || "", d.fileInfo ? d.fileInfo.at : "", d.fileInfo ? d.fileInfo.rows : "", d.fileInfo ? d.fileInfo.tickets : "", d.fileInfo ? d.fileInfo.newest : "", d.fileInfo ? d.fileInfo.hash : ""])];
}

/* ===================================================================
   Draw stage (shared by both views)
   =================================================================== */
const NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
function drawMenorah(lit, glowNight) {
  const m = $("menorah"); m.replaceChildren();
  const defs = svg("defs", {}), rg = svg("radialGradient", { id: "flameHalo" });
  [["0", "#fff1b8", "0.95"], ["0.35", "#ffc24a", "0.55"], ["1", "#ff8a1a", "0"]].forEach(([o, c, a]) => rg.append(svg("stop", { offset: o, "stop-color": c, "stop-opacity": a })));
  defs.append(rg); m.append(defs);
  const gold = "#e9c46a", metal = "#c9a64a";
  const xs = [40, 92, 144, 196, 324, 376, 428, 480];
  m.append(svg("rect", { x: 160, y: 196, width: 200, height: 12, rx: 4, fill: metal }));
  m.append(svg("rect", { x: 254, y: 104, width: 12, height: 94, fill: metal }));
  m.append(svg("rect", { x: 28, y: 116, width: 464, height: 9, rx: 4, fill: metal }));
  m.append(svg("rect", { x: 244, y: 64, width: 32, height: 9, rx: 3, fill: metal }));
  m.append(svg("rect", { x: 254, y: 72, width: 12, height: 44, fill: metal }));
  const candle = (x, y, on, glow) => {
    m.append(svg("rect", { x: x - 6, y, width: 12, height: 34, rx: 2, fill: "#ece7f4" }));
    const f = svg("path", { class: "flame-path", d: `M${x} ${y - 24} C ${x + 9} ${y - 12}, ${x + 6} ${y - 2}, ${x} ${y - 2} C ${x - 6} ${y - 2}, ${x - 9} ${y - 12}, ${x} ${y - 24} Z`, fill: gold, opacity: on ? 1 : 0.12 });
    if (glow) {
      const halo = svg("circle", { class: "halo", cx: x, cy: y - 12, r: 26, fill: "url(#flameHalo)" });
      m.append(halo);
      f.setAttribute("opacity", "0.12"); f.classList.add("ignite"); requestAnimationFrame(() => requestAnimationFrame(() => f.setAttribute("opacity", "1"))); }
    m.append(f);
  };
  candle(260, 30, true, false);
  // candles are added right to left: the rightmost is night 1
  xs.forEach((x, i) => { const order = 8 - i; candle(x, 82, order <= lit, order === glowNight); });
}
const stage = { rec: null, rolling: false, operator: false, timer: null, raf: 0 };
function stageFrame(night, { operator, subtitle }) {
  const N = NIGHTS[night - 1];
  stage.operator = operator;
  $("stage").hidden = false; document.body.style.overflow = "hidden";
  document.documentElement.dataset.stage = "open";
  setHeat(0); updateSoundBtn();
  $("stShortWrap").hidden = !operator; $("stPracticeWrap").hidden = !operator; $("stShowWrap").hidden = true;
  $("stLive").hidden = operator;
  $("stClose").hidden = !operator;
  $("stWinners").hidden = true;
  $("buyLink").hidden = true;
  drawMenorah(N.n - 1, 0);
  stopSpin(); $("wheelHub").textContent = "#" + N.prize; wheelDeco(); setWheelAngle(0); $("wheelPtr").style.transform = "";
  $("stage").classList.remove("result"); $("stWinTag").hidden = true; $("stWinTag").classList.remove("on"); clearTimeout(stage.resultTimer);
  $("stImg").src = `img/prize-${N.prize}.jpg`; $("stImg").alt = `Prize #${N.prize}: ${PRIZES[N.prize].name}`;
  $("stNight").textContent = `Night ${N.n} · Prize #${N.prize}`;
  $("stPrize").textContent = PRIZES[N.prize].name;
  $("stDetail").textContent = PRIZES[N.prize].blurb;
  $("stName").textContent = ""; $("stName").className = "st-name";
  $("stCount").textContent = ""; $("stSeller").textContent = "";
  $("stSub").textContent = subtitle || "";
  $("stMeta").replaceChildren();
  $("stControls").replaceChildren();
}
function closeStage() {
  if (stage.rolling || !stage.operator) return;
  stopSpin();
  $("stage").hidden = true; document.body.style.overflow = "";
  delete document.documentElement.dataset.stage;
  updateSoundBtn();
  try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch {}
  if (stage.operator) refresh();
}
/* ---------- The wheel ----------
   Every ticket in the drawing is its own equal slice of the wheel, in ticket order, so a person with five tickets
   has five slices. The wheel's angle is worked out from the clock alone, so every screen watching shows the same
   spin, and it comes to rest with the pointer on the ticket the draw already picked. It only shows the result. */
const WHEEL_COLORS = [["#16297a", "#f5f1e6"], ["#e9c46a", "#081239"], ["#2c50c4", "#f5f1e6"], ["#c9a24a", "#081239"]];
const W = { total: 0, night: 0, names: null, runs: [], runIdx: null, perm: null, known: 0, deco: true, win: 0, lit: false, phase: 0, theta: 0 };
// The tickets go round the wheel shuffled, so one person's tickets are spread out rather than side by side.
// The order comes from the night and the number of tickets alone, so every screen lays the wheel out the same way.
// It is only where each ticket sits on the wheel; it has nothing to do with which ticket wins.
const ORDER = new Map();
function wheelOrder(night, total) {
  const key = night + "|" + total;
  let o = ORDER.get(key); if (o) return o;
  const perm = new Int32Array(total + 1), inv = new Int32Array(total + 1);
  for (let i = 1; i <= total; i++) perm[i] = i;
  let x = idHash("TGA wheel " + key) || 1;
  const rnd = () => { x = (x + 0x6D2B79F5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = total; i > 1; i--) { const j = 1 + Math.floor(rnd() * i); const tmp = perm[i]; perm[i] = perm[j]; perm[j] = tmp; }
  for (let i = 1; i <= total; i++) inv[perm[i]] = i;
  o = { perm, inv }; ORDER.set(key, o);
  return o;
}
function wheelFrom(total, list, night) {
  total = Math.max(1, total | 0); night = night || W.night || 0;
  const names = new Array(total + 1).fill(null); let known = 0;
  if (list) for (const x of list) if (x.t >= 1 && x.t <= total && names[x.t] == null) { names[x.t] = x.n; known++; }
  const { perm, inv } = wheelOrder(night, total);
  const runs = [], runIdx = new Int32Array(total + 1);
  for (let s = 1; s <= total; s++) runs.push({ from: s, to: s, n: names[perm[s]] });   // one equal slice per ticket, in shuffled order
  for (let t = 1; t <= total; t++) runIdx[t] = inv[t] - 1;
  Object.assign(W, { total, night, names, runs, runIdx, perm, known, deco: false });
  drawWheel();
}
// before the names arrive: a plain wheel in the campaign colors
function wheelDeco() {
  const runs = Array.from({ length: 24 }, (_, i) => ({ from: i + 1, to: i + 1, n: "" }));
  Object.assign(W, { total: 24, names: null, runs, runIdx: null, perm: null, known: 0, deco: true, win: 0, lit: false });
  drawWheel();
}
function wheelColor(i, n) {
  let c = i % WHEEL_COLORS.length;
  if (n > 1 && i === n - 1 && c === 0) c = 2;   // the last slice never matches the first
  return WHEEL_COLORS[c];
}
function wheelFont() { return 'Inter, "Helvetica Neue", Arial, sans-serif'; }
function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, mid) + "…").width <= max) lo = mid; else hi = mid - 1; }
  return lo ? text.slice(0, lo).trimEnd() + "…" : "";
}
function wheelCanvas(cv) {
  const box = $("wheel"); if (!box || !cv) return 0;
  const css = box.clientWidth; if (!css) return 0;
  const px = Math.round(css * Math.min(2, window.devicePixelRatio || 1));
  if (cv.width !== px) { cv.width = px; cv.height = px; }
  return px;
}
function drawWheel() {
  const cv = $("wheelCv"), px = wheelCanvas(cv); if (!px) return;
  wheelCanvas($("wheelRim"));
  const ctx = cv.getContext("2d"), R = px / 2, rs = R * 0.935;
  ctx.setTransform(1, 0, 0, 1, R, R); ctx.clearRect(-R, -R, px, px);
  const step = Math.PI * 2 / W.total, n = W.runs.length, k = px / 600, dpr = px / Math.max(1, $("wheel").clientWidth);
  // with hundreds of tickets each slice is only a few pixels wide; colouring them one by one makes the wheel shimmer
  // into streaks as it turns, so neighbouring slices share a colour in bands wide enough to see
  const band = Math.max(1, Math.ceil(14 / (step * rs)));
  // banded: equal colour wedges, a whole number of colour rounds, so the pattern has no odd seam where it wraps
  // (one odd seam is what reads as a single line sweeping round, like a clock hand, when the wheel turns)
  const nb = band > 1 ? WHEEL_COLORS.length * Math.max(2, Math.round(Math.PI * 2 * rs / 14 / WHEEL_COLORS.length)) : n;
  const bandAt = i => Math.floor(((W.runs[i].from - 0.5) / W.total) * nb) % nb;
  const color = i => band > 1 ? WHEEL_COLORS[bandAt(i) % WHEEL_COLORS.length] : wheelColor(i, n);
  const slice = (r, fill) => {
    const a0 = (r.from - 1) * step - Math.PI / 2, a1 = r.to * step - Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, rs, a0, a1); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    return (a0 + a1) / 2;
  };
  const label = (r, mid, ink) => {
    if (!r.n) return;
    const span = (r.to - r.from + 1) * step, rOut = rs * 0.91, hub = R * 0.22;
    const font = Math.min(R * 0.068, span * rOut * 0.8);
    if (font < 3 * dpr) return;   // names this small only show as texture; the lens and the plaque make them readable
    const rin = Math.max(hub, font / (span * 0.9)), max = rOut - rin;
    if (max < font * 2) return;
    ctx.save(); ctx.rotate(mid);
    ctx.font = `600 ${font}px ${wheelFont()}`; ctx.fillStyle = ink; ctx.textAlign = "right"; ctx.textBaseline = "middle";
    ctx.fillText(fitText(ctx, r.n, max), rOut, 0);
    ctx.restore();
  };
  if (band > 1) {
    // each band drawn as one wedge, so no seams show between the thin slices inside it
    const bs = Math.PI * 2 / nb;
    for (let b = 0; b < nb; b++) {
      const a0 = b * bs - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, rs, a0, a0 + bs + 0.002); ctx.closePath();
      ctx.fillStyle = WHEEL_COLORS[b % WHEEL_COLORS.length][0]; ctx.fill();
    }
    W.runs.forEach((r, i) => { if (r.n == null) slice(r, "#0e1b52"); else label(r, ((r.from - 1 + r.to) / 2) * step - Math.PI / 2, color(i)[1]); });
  } else W.runs.forEach((r, i) => {
    const [fill, ink] = r.n == null ? ["#0e1b52", ""] : color(i);
    const mid = slice(r, fill);
    {   // a hairline between slices
      const a = mid - (r.to - r.from + 1) * step / 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * rs, Math.sin(a) * rs);
      ctx.strokeStyle = "rgba(8,18,57,.45)"; ctx.lineWidth = Math.max(1, k); ctx.stroke();
    }
    label(r, mid, ink);
  });
  if (W.win && W.runIdx) {
    // the winner's slice stays bright; everything else dims
    ctx.beginPath(); ctx.arc(0, 0, rs, 0, Math.PI * 2); ctx.fillStyle = "rgba(4,9,30,.45)"; ctx.fill();
    const r = W.runs[W.runIdx[W.win]];
    const mid = slice(r, "#ffd76a");
    ctx.save(); ctx.shadowColor = "rgba(255,240,190,.9)"; ctx.shadowBlur = 18 * k; ctx.strokeStyle = "#fff6d0"; ctx.lineWidth = 3 * k; ctx.lineJoin = "round"; ctx.stroke(); ctx.restore();
    label(r, mid, "#081239");
  }
  // the slices all meet in the middle, too thin to draw there: a plain ring under the hub instead
  ctx.beginPath(); ctx.arc(0, 0, R * 0.3, 0, Math.PI * 2); ctx.fillStyle = "#0b1850"; ctx.fill();
  ctx.strokeStyle = "rgba(233,196,106,.55)"; ctx.lineWidth = Math.max(1, 2 * k); ctx.stroke();
  // a soft sheen over the slices
  const g = ctx.createRadialGradient(0, -rs * 0.35, rs * 0.1, 0, 0, rs);
  g.addColorStop(0, "rgba(255,255,255,.10)"); g.addColorStop(1, "rgba(0,0,0,.18)");
  ctx.beginPath(); ctx.arc(0, 0, rs, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  drawRim(); drawLens();
}
// The magnifier: the few tickets passing the pointer, drawn many times wider so the name can be read as it goes by.
const LENS_FIT = new Map();
function drawLens() {
  const cv = $("wheelLens"), px = wheelCanvas(cv); if (!px) return;
  const ctx = cv.getContext("2d"), R = px / 2;
  ctx.setTransform(1, 0, 0, 1, R, R); ctx.clearRect(-R, -R, px, px);
  if (W.deco || !W.total) return;
  const total = W.total, n = W.runs.length;
  const a = (((90 - W.theta) % 360) + 360) % 360, u = a / 360 * total, cur = Math.min(total, Math.floor(u) + 1);
  const x0 = R * 0.25, x1 = R * 0.925, h = R * 0.19, rad = h * 0.5, rs = R * 0.935;
  const om = Math.max(15, 360 / total) * Math.PI / 180;   // the width each ticket gets inside the lens
  const box = () => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x0, -h, x1 - x0, h * 2, rad); else ctx.rect(x0, -h, x1 - x0, h * 2); };
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = R * 0.06; ctx.shadowOffsetY = R * 0.015;
  box(); ctx.fillStyle = "#081239"; ctx.fill();
  ctx.restore();
  ctx.save(); box(); ctx.clip();
  const font = Math.min(R * 0.115, om * R * 0.5 * 0.85), reach = Math.ceil(Math.atan2(h, x0) / om) + 1;
  for (let d = -reach; d <= reach; d++) {
    const j = ((cur - 1 + d) % total + total) % total + 1;   // the slot, wrapping round the wheel
    const tk = W.perm ? W.perm[j] : j, nm = W.names ? W.names[tk] : null, dim = W.win && tk !== W.win;
    const a0 = (cur - 1 + d - u) * om, a1 = a0 + om;
    const [fill, ink] = nm == null ? ["#0e1b52", "#a9b4da"] : wheelColor(j - 1, n);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, rs, a0, a1); ctx.closePath();
    ctx.fillStyle = dim ? "#2a3150" : fill; ctx.fill();
    ctx.strokeStyle = "rgba(8,18,57,.6)"; ctx.lineWidth = Math.max(1, R * 0.004); ctx.stroke();
    ctx.save(); ctx.rotate((a0 + a1) / 2);
    ctx.font = `700 ${font}px ${wheelFont()}`; ctx.fillStyle = dim ? "#6b7396" : ink; ctx.textAlign = "right"; ctx.textBaseline = "middle";
    const key = font.toFixed(1) + "|" + tk + "|" + nm;
    let txt = LENS_FIT.get(key); if (txt == null) { txt = fitText(ctx, nm == null ? "#" + tk : nm, x1 - x0 - R * 0.06); if (LENS_FIT.size > 4000) LENS_FIT.clear(); LENS_FIT.set(key, txt); }
    ctx.fillText(txt, x1 - R * 0.035, 0);
    ctx.restore();
  }
  // a glassy sheen and a gold frame
  const g = ctx.createLinearGradient(0, -h, 0, h);
  g.addColorStop(0, "rgba(255,255,255,.28)"); g.addColorStop(0.45, "rgba(255,255,255,.04)"); g.addColorStop(1, "rgba(0,0,0,.18)");
  ctx.fillStyle = g; ctx.fillRect(x0, -h, x1 - x0, h * 2);
  ctx.restore();
  box(); ctx.strokeStyle = "#f2d58a"; ctx.lineWidth = R * 0.018; ctx.stroke();
  box(); ctx.strokeStyle = "rgba(8,18,57,.7)"; ctx.lineWidth = R * 0.005; ctx.stroke();
}
// the gold rim with its ring of bulbs; the bulbs chase while the wheel spins and all light up for the winner
function drawRim() {
  const cv = $("wheelRim"); if (!cv || !cv.width) return;
  const px = cv.width, R = px / 2, ctx = cv.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, R, R); ctx.clearRect(-R, -R, px, px);
  const ro = R * 0.995, ri = R * 0.93;
  const lg = ctx.createLinearGradient(-R, -R, R, R);
  lg.addColorStop(0, "#fbe7a6"); lg.addColorStop(0.45, "#c9a24a"); lg.addColorStop(0.7, "#f2d58a"); lg.addColorStop(1, "#a8832f");
  ctx.beginPath(); ctx.arc(0, 0, ro, 0, Math.PI * 2); ctx.arc(0, 0, ri, 0, Math.PI * 2, true); ctx.fillStyle = lg; ctx.fill("evenodd");
  ctx.beginPath(); ctx.arc(0, 0, ri, 0, Math.PI * 2); ctx.strokeStyle = "rgba(8,18,57,.7)"; ctx.lineWidth = Math.max(1.5, R * 0.008); ctx.stroke();
  const N = 24, rb = (ro + ri) / 2, br = R * 0.017;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, x = Math.cos(a) * rb, y = Math.sin(a) * rb, on = W.lit || (i + W.phase) % 2 === 0;
    ctx.beginPath(); ctx.arc(x, y, br, 0, Math.PI * 2);
    if (on) { ctx.save(); ctx.shadowColor = "rgba(255,236,170,.95)"; ctx.shadowBlur = br * 2.4; ctx.fillStyle = "#fff6d0"; ctx.fill(); ctx.restore(); }
    else { ctx.fillStyle = "#7d6125"; ctx.fill(); }
  }
}
function setWheelAngle(deg) {
  W.theta = deg;
  const cv = $("wheelCv"); if (cv) cv.style.transform = `rotate(${deg}deg)`;
  drawLens();
}
// the slot sitting under the pointer (at the right, 3 o'clock) when the wheel is turned by deg
function slotAt(deg, total) {
  const a = (((90 - deg) % 360) + 360) % 360;
  return Math.min(total, Math.floor(a / 360 * total) + 1);
}
function idHash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
// Where the winning ticket sits on the wheel (degrees clockwise from the first slot's edge), a little way into its slice.
function winAngle(rec) {
  const total = Math.max(1, rec.poolTickets || 1), off = 0.2 + 0.6 * (idHash(rec.id) % 1000) / 1000;
  const slot = wheelOrder(rec.night || 0, total).inv[Math.min(total, Math.max(1, rec.ticket))];
  return (slot - 1 + off) / total * 360;
}
// The spin: speed up, run at full speed, then a long, gentle slowdown so the last names can be read,
// stopping exactly on the winning ticket at the reveal time.
function spinPlan(rec, revealAt, rollMs) {
  const D = Math.max(3, rollMs / 1000), A = Math.min(1.2, D * 0.08), T = Math.min(24, Math.max(4, D * 0.66));
  const unit = D - A / 2 - 2 * T / 3, aT = winAngle(rec);
  const dist = 360 * Math.ceil((140 * unit + aT - 90) / 360) + 90 - aT;
  return { start: revealAt - rollMs, D, A, T, v0: dist / unit, dist };
}
function spinAngle(p, now) {
  const t = (now - p.start) / 1000;
  if (t <= 0) return 0;
  if (t >= p.D) return p.dist;
  if (t < p.A) return p.v0 * t * t / (2 * p.A);
  const cruiseEnd = p.D - p.T;
  if (t < cruiseEnd) return p.v0 * (t - p.A / 2);
  const s = (t - cruiseEnd) / p.T;
  return p.v0 * (cruiseEnd - p.A / 2) + p.v0 * p.T * (1 - Math.pow(1 - s, 3)) / 3;   // eases to a stop without a long crawl at the end
}
function stopSpin() { cancelAnimationFrame(stage.raf); clearTimeout(stage.timer); clearTimeout(stage.resultTimer); }
// The wheel spins until the reveal; the name under it is always the ticket the pointer is passing.
function rollTo(rec, revealAt, tickets, rollMs) {
  return new Promise(resolve => {
    stage.rolling = true;
    const nm = $("stName"), cnt = $("stCount"), ptr = $("wheelPtr");
    nm.className = "st-name rolling";
    const total = Math.max(1, rec.poolTickets || 1);
    const p = spinPlan(rec, revealAt, rollMs || REVEAL_MS), slowAt = p.start + (p.D - p.T) * 1000;
    const getList = () => typeof tickets === "function" ? tickets() : tickets;
    let shown = -1, nextHit = 0, lastRun = -1, lastTick = 0, nextList = 0, kick = 0, last = Date.now(), bulbAt = 0, done = false;
    const finish = () => {
      if (done) return; done = true; stopSpin();
      setWheelAngle(p.dist); if (ptr) ptr.style.transform = "";
      stage.rolling = false; resolve();
    };
    const frame = () => {
      const now = Date.now();
      if (now >= revealAt) return finish();
      // on the live page the ticket list can still be arriving: fill in the wheel as it comes
      if (W.known < total && now >= nextList) { nextList = now + 500; const l = getList(); if (l && l.length !== W.known) wheelFrom(total, l, rec.night); }
      const th = spinAngle(p, now); setWheelAngle(th);
      // the winner's name is on the plaque and the wheel only has a sliver left to creep: stop here, so the flame follows at once
      if (now >= slowAt && p.dist - th < Math.min(180 / total, 1.5)) return finish();
      if (now < p.start) {
        nm.textContent = "Get ready"; cnt.textContent = `${fmt(total)} tickets in this drawing`;
      } else {
        const slot = slotAt(th, total), t = W.perm ? W.perm[slot] : slot;
        if (t !== shown) { shown = t; const n = W.names && W.names[t]; nm.textContent = n || "#" + fmt(t); cnt.textContent = n ? "Ticket #" + fmt(t) : "Drawing…"; }
        if (now < slowAt) {
          const prog = (now - p.start) / Math.max(1, slowAt - p.start);
          setHeat(0.15 + 0.6 * prog);
          if (now >= nextHit) { sfxHit(0.05 + 0.13 * prog); nextHit = now + 1000 / (13 + 11 * prog); }
        } else {
          const s = (now - slowAt) / (p.T * 1000);
          setHeat(0.75 + 0.25 * s);
          const ri = slot;
          if (ri !== lastRun) { if (lastRun >= 0 && now - lastTick > 45) { sfxTick(); lastTick = now; kick = 1; } lastRun = ri; }
        }
        if (now >= bulbAt) { W.phase ^= 1; drawRim(); bulbAt = now + (now < slowAt ? 120 : 120 + 380 * (now - slowAt) / (p.T * 1000)); }
      }
      kick *= Math.exp(-(now - last) / 90); last = now;
      if (ptr) ptr.style.transform = kick > 0.02 ? `rotate(${-18 * kick}deg)` : "";
      stage.raf = requestAnimationFrame(frame);
    };
    stage.timer = setTimeout(finish, Math.max(0, revealAt - Date.now()));
    frame();
  });
}
function winnerContact(rec) {
  if (!S.pool || S.pool.night !== rec.night || !rec.ticket) return null;
  const hit = ticketOwner(S.pool, rec.ticket);
  if (!hit || hit.entry.keyHash !== rec.keyHash) return null;
  return { phone: (hit.part && hit.part.phone) || hit.entry.phone || "", email: (hit.part && hit.part.email) || hit.entry.email || "",
    buyer: hit.entry.name || "", txn: (hit.part && hit.part.rowId) || "" };
}
function showWinner(rec, fresh = true) {
  const N = NIGHTS[rec.night - 1];
  $("stName").textContent = rec.name; $("stName").className = "st-name won" + (fresh ? " landing" : "");
  setHeat(0);
  W.win = W.runIdx ? Math.min(W.total, rec.ticket) : 0; W.lit = true; setWheelAngle(90 - winAngle(rec)); drawWheel();
  if (fresh) { sfxIgnite(); setTimeout(sfxFanfare, 150); requestAnimationFrame(() => { candleSparks(N.n); confetti(); }); $("stage").classList.remove("flash"); void $("stage").offsetWidth; $("stage").classList.add("flash"); }
  $("stCount").textContent = "";
  $("stSub").textContent = `Ticket #${fmt(rec.ticket)} of ${fmt(rec.poolTickets)} · held ${fmt(rec.held)} ${rec.held === 1 ? "ticket" : "tickets"}`;
  const bought = boughtAt(rec.bought);
  $("stSeller").textContent = [rec.seller ? `Sold by ${rec.seller}${rec.pkg ? " · " + rec.pkg : ""}` : (rec.pkg || ""), bought ? `bought ${bought}` : ""].filter(Boolean).join(" · ");
  $("stMeta").replaceChildren(rec.practice ? "Practice draw, not recorded · " : "", "List fingerprint ", el("span", { class: "fp", text: rec.fp }));
  // the controller alone sees how to reach the winner: phone and email from the purchase, never sent to the public screen
  if (stage.operator) {
    const c = winnerContact(rec);
    if (c && (c.phone || c.email)) $("stMeta").append(el("div", { class: "st-contact" }, "Contact (only on this screen): ", [c.phone, c.email].filter(Boolean).join(" · ")));
    // check the winning row against CauseMatch before confirming
    if (c && (c.buyer || c.txn)) $("stMeta").append(el("div", { class: "st-contact" }, "Buyer in CauseMatch: ", [c.buyer, c.txn && !/^row\d+$/.test(c.txn) ? "TXN " + c.txn : ""].filter(Boolean).join(" · ")));
  }
  drawMenorah(N.n, N.n);
}
// The winner's name lifts off the plaque and settles on the prize picture; the wheel clears and the prize and menorah center.
const RESULT_AFTER_MS = 2500;
function toResult(rec, animate = true) {
  const tag = $("stWinTag"), from = $("stName").getBoundingClientRect();
  $("stWinName").textContent = rec.name;
  tag.hidden = false;
  if (!animate || REDUCED() || !from.width) { $("stage").classList.add("result"); tag.classList.add("on"); return; }
  const fly = el("div", { class: "st-fly", text: rec.name });
  const cs = getComputedStyle($("stName"));
  Object.assign(fly.style, { left: from.left + "px", top: from.top + "px", width: from.width + "px", height: from.height + "px", fontSize: cs.fontSize });
  document.body.append(fly);
  $("stage").classList.add("result", "settling");
  requestAnimationFrame(() => {
    const to = $("stWinName").getBoundingClientRect();
    const sx = to.width / from.width, sy = to.height / from.height, s = Math.min(1.4, Math.max(0.35, (sx + sy) / 2));
    fly.style.transform = `translate(${to.left + to.width / 2 - (from.left + from.width / 2)}px, ${to.top + to.height / 2 - (from.top + from.height / 2)}px) scale(${s})`;
    fly.classList.add("go");
    setTimeout(() => { tag.classList.add("on"); $("stage").classList.remove("settling"); fly.remove(); }, 950);
  });
}
async function playReveal(rec, revealAt, operator, tickets, rollMs) {
  const list = typeof tickets === "function" ? tickets() : tickets;
  stage.names = list ? [...new Set(list.map(x => x.n))] : [];
  stageFrame(rec.night, { operator, subtitle: `${fmt(rec.poolTickets)} tickets · ${fmt(rec.poolEntrants)} people` });
  wheelFrom(rec.poolTickets, list, rec.night);
  $("stMeta").replaceChildren("List fingerprint ", el("span", { class: "fp", text: rec.fp }));
  if (Date.now() < revealAt) await rollTo(rec, revealAt, tickets, rollMs);
  const fresh = Date.now() - revealAt < 4000;
  showWinner(rec, fresh);
  if (operator) operatorControls("done");
  const wait = Math.min(revealAt, Date.now()) + RESULT_AFTER_MS - Date.now();
  if (wait > 0) stage.resultTimer = setTimeout(() => toResult(rec, true), wait); else toResult(rec, false);
}

/* ===================================================================
   Sound and celebration effects for the draw screen
   Sounds are made in the browser (no files). Phones only play sound after a tap,
   so viewers turn it on with the gold button; the organizer's Draw press counts.
   =================================================================== */
const REDUCED = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SFX = { ctx: null, master: null, noise: null };
function soundWanted() {
  const v = document.documentElement.dataset.view;
  const pref = store.get(v === "desk" ? "soundDesk" : "soundWatch", null);
  return pref === null ? v === "desk" : pref;   // organizer: on unless muted; viewers: off until they tap
}
function audio() {
  if (!soundWanted()) return null;
  if (!SFX.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    try { SFX.ctx = new AC(); } catch { return null; }
    SFX.master = SFX.ctx.createGain(); SFX.master.gain.value = 0.55; SFX.master.connect(SFX.ctx.destination);
  }
  if (SFX.ctx.state === "suspended") SFX.ctx.resume().catch(() => {});
  return SFX.ctx.state === "running" ? SFX.ctx : null;
}
function unlockAudio() { if (soundWanted()) { audio(); setTimeout(updateSoundBtn, 50); } }
function noiseBuf(c) {
  if (SFX.noise) return SFX.noise;
  const b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return (SFX.noise = b);
}
// one stroke of the snare drumroll
function sfxHit(vol) {
  const c = audio(); if (!c) return;
  const t = c.currentTime, src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noiseBuf(c); bp.type = "bandpass"; bp.frequency.value = 1700 + Math.random() * 300; bp.Q.value = 0.8;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.07);
  src.connect(bp).connect(g).connect(SFX.master); src.start(t, Math.random() * 0.8); src.stop(t + 0.09);
}
// the click of each name in the slow-down, like a prize wheel
function sfxTick() {
  const c = audio(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = "square"; o.frequency.setValueAtTime(2300, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.03);
  g.gain.setValueAtTime(0.09, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.035);
  o.connect(g).connect(SFX.master); o.start(t); o.stop(t + 0.04);
}
// the reveal: a bright rising arpeggio into a held chord, a soft cymbal and a few sparkles
function sfxFanfare() {
  const c = audio(); if (!c) return;
  const t0 = c.currentTime + 0.02;
  const note = (f, start, dur, vol, type = "triangle") => {
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + start); g.gain.exponentialRampToValueAtTime(vol, t0 + start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + start + dur);
    o.connect(g).connect(SFX.master); o.start(t0 + start); o.stop(t0 + start + dur + 0.05);
  };
  [523.25, 659.25, 783.99].forEach((f, i) => note(f, i * 0.09, 0.5, 0.16));
  [523.25, 659.25, 783.99, 1046.5].forEach(f => note(f, 0.3, 1.9, 0.11));
  note(261.63, 0.3, 1.9, 0.12, "sine");
  for (let i = 0; i < 9; i++) note(2000 + Math.random() * 2200, 0.35 + Math.random() * 1.1, 0.35, 0.035, "sine");
  const src = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noiseBuf(c); hp.type = "highpass"; hp.frequency.value = 6500;
  g.gain.setValueAtTime(0.0001, t0 + 0.3); g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.32); g.gain.exponentialRampToValueAtTime(0.0008, t0 + 1.9);
  src.connect(hp).connect(g).connect(SFX.master); src.start(t0 + 0.3); src.stop(t0 + 2);
}
// the gold sound button, on the watch page and on the organizer's draw screen
const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path class="waves" d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path class="slash" d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function updateSoundBtn() {
  const b = $("soundBtn"); if (!b) return;
  const v = document.documentElement.dataset.view;
  b.hidden = v === "gate" || (v === "desk" && $("stage").hidden);
  const on = soundWanted() && SFX.ctx && SFX.ctx.state === "running";
  b.classList.toggle("on", !!on);
  b.innerHTML = SPEAKER + `<span>${on ? "Sound on" : soundWanted() ? "Tap to start sound" : "Tap for sound"}</span>`;
  b.setAttribute("aria-pressed", String(!!on));
}
function toggleSound() {
  const v = document.documentElement.dataset.view, key = v === "desk" ? "soundDesk" : "soundWatch";
  const on = soundWanted() && SFX.ctx && SFX.ctx.state === "running";
  store.set(key, !on);
  if (!on) { audio(); setTimeout(() => { updateSoundBtn(); sfxTick(); }, 60); }
  updateSoundBtn();
}
// rising glow behind the flashing names (0 = calm, 1 = about to land)
function setHeat(h) { const st = $("stage"); if (st) st.style.setProperty("--heat", String(Math.max(0, Math.min(1, h)))); }
// One animation layer for the reveal: sparks from tonight's candle and confetti from the winner's name.
const FXS = { parts: [], emitters: [], running: false, W: 0, H: 0, ctx: null };
function fxStart() {
  const cv = $("fx"); if (!cv) return null;
  if (!FXS.running) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    FXS.W = innerWidth; FXS.H = innerHeight;
    cv.width = FXS.W * dpr; cv.height = FXS.H * dpr; cv.style.width = FXS.W + "px"; cv.style.height = FXS.H + "px";
    FXS.ctx = cv.getContext("2d"); FXS.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    FXS.running = true;
    let last = performance.now();
    const frame = now => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const ctx = FXS.ctx; ctx.clearRect(0, 0, FXS.W, FXS.H);
      for (const em of FXS.emitters) { em.left -= dt; em.acc += em.rate * dt; while (em.acc >= 1 && em.left > 0) { em.acc--; FXS.parts.push(em.make()); } }
      FXS.emitters = FXS.emitters.filter(e => e.left > 0);
      for (const p of FXS.parts) {
        p.age += dt; p.px = p.x; p.py = p.y;
        p.vy += p.g * dt; p.vx *= p.drag; p.vy *= p.drag; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += (p.vr || 0) * dt;
        const life = 1 - p.age / p.life; if (life <= 0) continue;
        if (p.kind === "spark") {
          ctx.globalAlpha = Math.min(1, life * 1.3) * (0.75 + 0.25 * Math.sin(p.age * 40 + p.seed));
          ctx.strokeStyle = p.c; ctx.lineWidth = p.size; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(p.px - p.vx * 0.025, p.py - p.vy * 0.025); ctx.lineTo(p.x, p.y); ctx.stroke();
          ctx.globalAlpha = life * 0.28; ctx.fillStyle = "#ff9a3c"; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 2.2, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.globalAlpha = Math.min(1, life * 1.6); ctx.fillStyle = p.c;
          if (p.star) { const r = 2.5 + 1.5 * Math.sin(p.age * 18 + p.seed); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); }
          else { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.rot * 1.7)); ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore(); }
        }
      }
      ctx.globalAlpha = 1;
      FXS.parts = FXS.parts.filter(p => p.age < p.life);
      if (FXS.parts.length || FXS.emitters.length) requestAnimationFrame(frame);
      else { ctx.clearRect(0, 0, FXS.W, FXS.H); FXS.running = false; }
    };
    requestAnimationFrame(frame);
  }
  return FXS;
}
function confetti() {
  if (REDUCED() || !fxStart()) return;
  const r = $("stName").getBoundingClientRect(), ox = r.left + r.width / 2, oy = r.top + r.height / 2;
  const colors = ["#e9c46a", "#f7dc8c", "#f5f1e6", "#c9a64a", "#9fb5ff"], scale = Math.min(1.4, Math.max(0.7, FXS.W / 900));
  for (let i = 0; i < 170; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5, sp = (260 + Math.random() * 620) * scale;
    FXS.parts.push({ kind: "confetti", x: ox + (Math.random() - 0.5) * r.width * 0.6, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 900 * scale, drag: 0.985, w: 6 + Math.random() * 7, h: 3 + Math.random() * 4, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14, c: colors[i % colors.length], star: i % 6 === 0, seed: Math.random() * 9, age: 0, life: 3.4 + Math.random() * 0.4 });
  }
}
// tonight's candle bursts into flame: a shower of sparks from its wick for about a second and a half
function candleSparks(night) {
  if (REDUCED()) return;
  const svgEl = $("menorah"); if (!svgEl || !fxStart()) return;
  const r = svgEl.getBoundingClientRect(); if (!r.width) return;
  const xs = [40, 92, 144, 196, 324, 376, 428, 480], cx = xs[8 - night], k = r.width / 520;
  const ox = r.left + cx * k, oy = r.top + (82 - 14) * k, s = Math.max(0.6, k * 1.6);
  const hot = ["#fff6c8", "#ffe08a", "#ffc24a", "#ff9a3c", "#ff7a1a"];
  const spark = burst => () => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * (burst ? 2.6 : 1.3), sp = (burst ? 260 + Math.random() * 520 : 120 + Math.random() * 260) * s;
    return { kind: "spark", x: ox + (Math.random() - 0.5) * 4, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 420 * s, drag: 0.97, size: (1.2 + Math.random() * 1.8) * Math.min(1.6, s), c: hot[randomBelow(hot.length)], seed: Math.random() * 9, age: 0, life: 0.5 + Math.random() * (burst ? 1.1 : 0.8) };
  };
  const first = spark(true); for (let i = 0; i < 60; i++) FXS.parts.push(first());
  FXS.emitters.push({ rate: 55, acc: 0, left: 1.6, make: spark(false) });
}
// the whoosh and crackle of the candle catching
function sfxIgnite() {
  const c = audio(); if (!c) return;
  const t = c.currentTime, src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noiseBuf(c); lp.type = "lowpass"; lp.Q.value = 2;
  lp.frequency.setValueAtTime(250, t); lp.frequency.exponentialRampToValueAtTime(4200, t + 0.35); lp.frequency.exponentialRampToValueAtTime(900, t + 0.9);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 0.12); g.gain.exponentialRampToValueAtTime(0.0008, t + 1.0);
  src.connect(lp).connect(g).connect(SFX.master); src.start(t, Math.random() * 0.5); src.stop(t + 1.05);
  for (let i = 0; i < 9; i++) {
    const tt = t + 0.12 + Math.random() * 1.1, s2 = c.createBufferSource(), hp = c.createBiquadFilter(), g2 = c.createGain();
    s2.buffer = noiseBuf(c); hp.type = "highpass"; hp.frequency.value = 2500 + Math.random() * 3000;
    g2.gain.setValueAtTime(0.06 + Math.random() * 0.08, tt); g2.gain.exponentialRampToValueAtTime(0.0008, tt + 0.03);
    s2.connect(hp).connect(g2).connect(SFX.master); s2.start(tt, Math.random() * 0.8); s2.stop(tt + 0.04);
  }
}

/* ===================================================================
   Shareable winner picture and clip (for WhatsApp chats and statuses)
   Both are drawn on a canvas in the campaign's colors, sized 9:16 for statuses.
   =================================================================== */
const imgCache = {};
function loadImg(src) {
  if (!imgCache[src]) imgCache[src] = new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  return imgCache[src];
}
async function shareAssets(rec) {
  await Promise.all(["800 110px Cinzel", "700 76px Cinzel", "700 40px Inter", "500 36px Inter"].map(f => document.fonts.load(f).catch(() => {})));
  const [wordmark, prize] = await Promise.all([loadImg("img/wordmark.png"), loadImg(`img/prize-${rec.prize}.jpg`)]);
  return { wordmark, prize };
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function fitFont(ctx, text, weight, size, family, maxW) {
  let s = size; ctx.font = `${weight} ${s}px ${family}`;
  while (ctx.measureText(text).width > maxW && s > 20) { s -= 2; ctx.font = `${weight} ${s}px ${family}`; }
  return s;
}
function spaced(ctx, px) { try { ctx.letterSpacing = px + "px"; } catch {} }
function canvasMenorah(ctx, cx, top, width, lit, glowNight, glow) {
  const k = width / 520, x0 = cx - width / 2;
  const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x0 + x * k, top + y * k, w * k, h * k); };
  const metal = "#c9a64a";
  R(160, 196, 200, 12, metal); R(254, 104, 12, 94, metal); R(28, 116, 464, 9, metal); R(244, 64, 32, 9, metal); R(254, 72, 12, 44, metal);
  const flame = (x, y, a) => {
    ctx.globalAlpha = a; ctx.fillStyle = "#e9c46a"; ctx.beginPath();
    const X = v => x0 + v * k, Y = v => top + v * k;
    ctx.moveTo(X(x), Y(y - 24)); ctx.bezierCurveTo(X(x + 9), Y(y - 12), X(x + 6), Y(y - 2), X(x), Y(y - 2)); ctx.bezierCurveTo(X(x - 6), Y(y - 2), X(x - 9), Y(y - 12), X(x), Y(y - 24));
    ctx.fill(); ctx.globalAlpha = 1;
  };
  const candle = (x, y, a) => { R(x - 6, y, 12, 34, "#ece7f4"); flame(x, y, a); };
  candle(260, 30, 1);
  [40, 92, 144, 196, 324, 376, 428, 480].forEach((x, i) => { const order = 8 - i; candle(x, 82, order === glowNight ? 0.12 + 0.88 * glow : order <= lit ? 1 : 0.12); });
}
// One frame of the card. state: "roll" (a flashing name) or "won" (glow 0..1).
function drawCard(ctx, W, H, A, rec, { state, label, glow = 1 }) {
  const k = W / 1080; ctx.save(); ctx.scale(k, k);
  const w = 1080, h = 1920, cx = w / 2;
  const g = ctx.createRadialGradient(cx, 0, 80, cx, 300, 1500); g.addColorStop(0, "#1b2f82"); g.addColorStop(0.55, "#0d1a4e"); g.addColorStop(1, "#060d2c");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(233,196,106,.45)"; ctx.lineWidth = 3; roundRect(ctx, 36, 36, w - 72, h - 72, 40); ctx.stroke();
  const ww = 760, wh = ww * A.wordmark.height / A.wordmark.width; ctx.drawImage(A.wordmark, cx - ww / 2, 96, ww, wh);
  const ps = 640, px = cx - ps / 2, py = 290;
  ctx.save(); ctx.shadowColor = "rgba(0,0,0,.5)"; ctx.shadowBlur = 50; ctx.shadowOffsetY = 20; roundRect(ctx, px, py, ps, ps, 36); ctx.fillStyle = "#000"; ctx.fill(); ctx.restore();
  ctx.save(); roundRect(ctx, px, py, ps, ps, 36); ctx.clip(); ctx.drawImage(A.prize, px, py, ps, ps); ctx.restore();
  ctx.strokeStyle = "rgba(233,196,106,.6)"; ctx.lineWidth = 3; roundRect(ctx, px, py, ps, ps, 36); ctx.stroke();
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  spaced(ctx, 6); ctx.fillStyle = "#e9c46a"; ctx.font = "700 36px Inter, sans-serif"; ctx.fillText(`NIGHT ${rec.night} · PRIZE #${rec.prize}`, cx, 1012);
  spaced(ctx, 1); ctx.fillStyle = "#f5f1e6"; fitFont(ctx, PRIZES[rec.prize].name, 700, 78, "Cinzel, Georgia, serif", 940); ctx.fillText(PRIZES[rec.prize].name, cx, 1104);
  canvasMenorah(ctx, cx, 1150, 330, rec.night - 1, state === "won" ? rec.night : 0, state === "won" ? glow : 0);
  spaced(ctx, 10); ctx.fillStyle = "#e9c46a"; ctx.font = "700 38px Inter, sans-serif";
  ctx.fillText(state === "won" ? "MAZEL TOV TO OUR WINNER" : "DRAWING…", cx, 1370);
  spaced(ctx, 0);
  if (state === "won") {
    fitFont(ctx, label, 800, 118, "Cinzel, Georgia, serif", 960);
    ctx.save(); ctx.shadowColor = `rgba(233,196,106,${0.55 * glow})`; ctx.shadowBlur = 60 * glow; ctx.fillStyle = "#e9c46a"; ctx.fillText(label, cx, 1500); ctx.restore();
    ctx.globalAlpha = Math.min(1, glow * 1.4);
    ctx.fillStyle = "#f5f1e6"; ctx.font = "500 38px Inter, sans-serif"; ctx.fillText(`Ticket #${fmt(rec.ticket)} of ${fmt(rec.poolTickets)}`, cx, 1580);
    if (rec.seller) { ctx.fillStyle = "#e9c46a"; fitFont(ctx, `Sold by ${rec.seller}`, 500, 38, "Inter, sans-serif", 940); ctx.fillText(`Sold by ${rec.seller}`, cx, 1636); }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = "#a9b4da"; fitFont(ctx, label, 800, 104, "Cinzel, Georgia, serif", 960); ctx.fillText(label, cx, 1500);
  }
  const open = NIGHTS.filter(N => !winnerOf(N.n) && N.n !== rec.night).length;
  ctx.fillStyle = "rgba(233,196,106,.14)"; roundRect(ctx, 90, 1712, w - 180, 112, 56); ctx.fill();
  ctx.fillStyle = "#f5f1e6"; ctx.font = "600 34px Inter, sans-serif";
  ctx.fillText(open ? `${open} more ${open === 1 ? "prize" : "prizes"} to go · tgatexas.org/raffle` : "Thank you for supporting TGA this Chanukah", cx, 1780);
  ctx.fillStyle = "#a9b4da"; ctx.font = "500 26px Inter, sans-serif"; ctx.fillText("Bnos Yisroel of Houston · Chanukah 5787", cx, 1872);
  ctx.restore();
}
const slug = rec => `TGA-raffle-night${rec.night}-${PRIZES[rec.prize].name.replace(/[^a-z0-9]+/gi, "-")}`;
async function winnerPicture(rec) {
  const A = await shareAssets(rec);
  const c = document.createElement("canvas"); c.width = 1080; c.height = 1920;
  drawCard(c.getContext("2d"), 1080, 1920, A, rec, { state: "won", label: rec.name, glow: 1 });
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.92));
  await save(`${slug(rec)}-winner.jpg`, blob);
}
// The prize box graphic: the prize's own square picture with a gold winner ribbon across it.
async function winnerSquare(rec) {
  const A = await shareAssets(rec);
  const S2 = 1080, c = document.createElement("canvas"); c.width = S2; c.height = S2;
  const ctx = c.getContext("2d");
  ctx.drawImage(A.prize, 0, 0, S2, S2);
  // a soft shade at the bottom so the ribbon stands out on any picture
  const g = ctx.createLinearGradient(0, S2 * 0.55, 0, S2); g.addColorStop(0, "rgba(6,13,44,0)"); g.addColorStop(1, "rgba(6,13,44,.7)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, S2, S2);
  const bh = 250, by = S2 - bh - 56, bx = 56, bw = S2 - 112;
  ctx.save(); ctx.shadowColor = "rgba(0,0,0,.5)"; ctx.shadowBlur = 40; ctx.shadowOffsetY = 12;
  const gg = ctx.createLinearGradient(0, by, 0, by + bh);
  gg.addColorStop(0, "#fdf0c2"); gg.addColorStop(0.4, "#efd27f"); gg.addColorStop(0.65, "#d9b45a"); gg.addColorStop(1, "#c49a3e");
  roundRect(ctx, bx, by, bw, bh, 28); ctx.fillStyle = gg; ctx.fill(); ctx.restore();
  ctx.strokeStyle = "rgba(122,90,24,.7)"; ctx.lineWidth = 5; roundRect(ctx, bx + 10, by + 10, bw - 20, bh - 20, 20); ctx.stroke();
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  spaced(ctx, 10); ctx.fillStyle = "#4a3a12"; ctx.font = "700 38px Inter, sans-serif";
  ctx.fillText(`WINNER · NIGHT ${rec.night} · PRIZE #${rec.prize}`, S2 / 2, by + 62);
  spaced(ctx, 0); ctx.fillStyle = "#081239"; fitFont(ctx, rec.name, 800, 104, "Cinzel, Georgia, serif", bw - 90);
  ctx.fillText(rec.name, S2 / 2, by + 158);
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.92));
  await save(`${slug(rec)}-winner-prize-box.jpg`, blob);
}
function winnerGraphicButtons(rec) {
  const sq = el("button", { class: "btn", type: "button" }, ...twoLabels("Download prize box with winner", "Prize box"));
  sq.addEventListener("click", async () => { sq.disabled = true; try { await winnerSquare(rec); } catch { toast("Couldn't make the picture here."); } sq.disabled = false; });
  const post = el("button", { class: "btn", type: "button" }, ...twoLabels("Download winner post", "Winner post"));
  post.addEventListener("click", async () => { post.disabled = true; try { await winnerPicture(rec); } catch { toast("Couldn't make the picture here."); } post.disabled = false; });
  return [sq, post];
}
// The clip: names flash and slow down, then the winner is revealed. About 8 seconds.
const CLIP = { start: 0.6, reveal: 4.8, end: 8.4, fps: 30 };
function flashPlan(names, rec) {
  const list = names && names.length ? names : Array.from({ length: Math.min(rec.poolTickets || 1, 400) }, (_, i) => "#" + (i + 1));
  const plan = []; let t = CLIP.start, last = -1;
  while (t < CLIP.reveal) {
    let i = randomBelow(list.length); if (i === last && list.length > 1) i = (i + 1) % list.length; last = i;
    plan.push({ t, name: list[i] });
    const p = (t - CLIP.start) / (CLIP.reveal - CLIP.start); t += 0.06 + 0.42 * p * p * p;
  }
  return plan;
}
function clipFrame(ctx, W, H, A, rec, plan, t) {
  if (t < CLIP.start) return drawCard(ctx, W, H, A, rec, { state: "roll", label: "Get ready" });
  if (t < CLIP.reveal) { let cur = plan[0]; for (const p of plan) { if (p.t <= t) cur = p; else break; } return drawCard(ctx, W, H, A, rec, { state: "roll", label: cur.name }); }
  return drawCard(ctx, W, H, A, rec, { state: "won", label: rec.name, glow: Math.min(1, (t - CLIP.reveal) / 0.6) });
}
async function winnerClip(rec, names, onProgress) {
  const A = await shareAssets(rec), plan = flashPlan(names, rec);
  const type = ["video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4"].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (type) {
    const W = 720, H = 1280, c = document.createElement("canvas"); c.width = W; c.height = H;
    const ctx = c.getContext("2d"); clipFrame(ctx, W, H, A, rec, plan, 0);
    const stream = c.captureStream(CLIP.fps), mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5e6 }), chunks = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    const done = new Promise(r => mr.onstop = r);
    mr.start(250);
    const t0 = performance.now();
    await new Promise(res => {
      const iv = setInterval(() => {
        const t = (performance.now() - t0) / 1000;
        clipFrame(ctx, W, H, A, rec, plan, Math.min(t, CLIP.end));
        onProgress && onProgress(Math.min(1, t / CLIP.end));
        if (t >= CLIP.end) { clearInterval(iv); res(); }
      }, 1000 / CLIP.fps);
    });
    mr.stop(); await done; stream.getTracks().forEach(tr => tr.stop());
    return save(`${slug(rec)}-drawing.mp4`, new Blob(chunks, { type: "video/mp4" }));
  }
  // browsers that can't record MP4 (e.g. Firefox) get an animated GIF instead
  const { GIFEncoder, quantize, applyPalette } = await import("https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js");
  const W = 360, H = 640, c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true }), gif = GIFEncoder();
  const times = [0]; plan.forEach(p => times.push(p.t)); for (let t = CLIP.reveal; t < CLIP.reveal + 0.6; t += 0.1) times.push(t); times.push(CLIP.reveal + 0.6);
  for (let i = 0; i < times.length; i++) {
    clipFrame(ctx, W, H, A, rec, plan, times[i] + 0.001);
    const { data } = ctx.getImageData(0, 0, W, H), pal = quantize(data, 256);
    const delay = i < times.length - 1 ? Math.max(40, Math.round((times[i + 1] - times[i]) * 1000)) : 3500;
    gif.writeFrame(applyPalette(data, pal), W, H, { palette: pal, delay });
    onProgress && onProgress((i + 1) / times.length);
    if (i % 5 === 0) await new Promise(r => setTimeout(r));
  }
  gif.finish();
  return save(`${slug(rec)}-drawing.gif`, new Blob([gif.bytes()], { type: "image/gif" }));
}
// long label on wide screens, short one on upright phones
const twoLabels = (long, short) => [el("span", { class: "lbl-l", text: long }), el("span", { class: "lbl-s", text: short })];
function shareButtons(rec, names, onStage) {
  const pic = el("button", { class: "btn", type: "button" }, ...twoLabels("Download winner picture", "Winner picture"));
  const clip = el("button", { class: "btn", type: "button" }, ...twoLabels("Download drawing clip", "Drawing clip"));
  pic.addEventListener("click", async () => { pic.disabled = true; try { await winnerPicture(rec); } catch { toast("Couldn't make the picture here."); } pic.disabled = false; });
  clip.addEventListener("click", async () => {
    clip.disabled = true;
    try { await winnerClip(rec, names, p => clip.textContent = `Making clip… ${Math.round(p * 100)}%`); }
    catch { toast("Couldn't make the clip in this browser. Try Chrome or Safari."); }
    clip.replaceChildren(...twoLabels("Download drawing clip", "Drawing clip")); clip.disabled = false;
  });
  return [pic, clip];
}
async function namesForNight(night) {
  if (stage.rec && stage.rec.night === night && stage.names && stage.names.length) return stage.names;
  if (!S.processed || S.source === "sample" && !S.practice.length) return [];
  const pool = await buildPool(night);
  return [...new Set(pool.entries.map(e => displayName(e)))];
}

/* ---------- Operator side of the stage ---------- */
function openStageReady() {
  const N = NIGHTS[S.selected - 1];
  stageFrame(N.n, { operator: true, subtitle: `${fmt(S.pool.total)} tickets · ${fmt(S.pool.entries.length)} people` });
  wheelFrom(S.pool.total, ticketsFromPool(S.pool, e => displayName(e)), N.n);
  $("stPractice").checked = S.source === "sample"; $("stPractice").disabled = S.source === "sample";
  $("stShort").checked = S.flags.short;
  $("stShow").checked = S.flags.showPractice;
  $("stShowWrap").hidden = !$("stPractice").checked;
  $("stMeta").replaceChildren("List fingerprint ", el("span", { class: "fp", text: S.pool.fp }));
  operatorControls("ready");
  $("stControls").querySelector("button")?.focus();
}
async function openStage() {
  if (!S.pool || !S.pool.total) return;
  try { document.documentElement.requestFullscreen?.().catch(() => {}); } catch {}
  openStageReady();
  // tell the live view which prize is up, unless this is practice
  const rehearsal = S.source === "sample";
  if ((!rehearsal || S.flags.showPractice) && SIGNER) {
    const night = S.selected, pool = S.pool;
    const showName = e => displayName(e);
    const entries = { names: pool.entries.map(showName), counts: pool.entries.map(e => e.count) };
    const id = `ready-n${night}-${Date.now().toString(36)}`;
    const r = await publishState(s => { s.live = { phase: "ready", night, id, total: pool.total, at: Date.now(), entries, practice: rehearsal || undefined }; }, { expectStage: true });
    if (!r.ok) { renderChips(); toast("The live view couldn't be reached. You can still draw here. " + publishError(r.code)); }
  }
}
function operatorControls(mode) {
  const c = $("stControls"); c.replaceChildren();
  if (mode === "ready") c.append(el("button", { class: "btn gold", type: "button", onclick: runDraw, text: "Draw the winner" }));
  if (mode === "busy") c.append(el("span", { style: "color:var(--stage-muted)", text: "Sending to the live view…" }));
  if (mode === "done" && stage.rec && !stage.rec.confirmed) {
    const ok = el("button", { class: "btn gold", type: "button" }, ...twoLabels("Confirm winner", "Confirm"));
    ok.addEventListener("click", async () => { ok.disabled = true; if (await confirmResult(stage.rec)) operatorControls("done"); else ok.disabled = false; });
    c.append(ok,
      el("button", { class: "btn", type: "button", onclick: () => operatorControls("void") }, ...twoLabels("Void and redraw…", "Void…")),
      el("button", { class: "btn", type: "button", onclick: closeStage }, ...twoLabels("Close without confirming", "Close")));
  } else if (mode === "done") c.append(
    el("span", { class: "confirmed-lab", text: "Confirmed" }),
    ...winnerGraphicButtons(stage.rec),
    ...shareButtons(stage.rec, stage.names, true).slice(1),
    el("button", { class: "btn gold", type: "button", onclick: closeStage, text: "Done" }));
  if (mode === "void") {
    const sel = el("select", { id: "voidReason", "aria-label": "Reason for voiding" }, ...VOID_REASONS.map(r => el("option", { value: r, text: r })));
    c.append(el("span", { style: "color:var(--stage-muted)", text: "Void this result because" }), sel,
      el("button", { class: "btn", type: "button", onclick: () => operatorControls("done"), text: "Keep the winner" }),
      el("button", { class: "btn gold", type: "button", onclick: () => voidAndRedraw(sel.value), text: "Void it" }));
  }
}
// Confirming a result puts the winner's name on the prize on the live page and the desk.
async function confirmResult(rec) {
  if (!rec) return false;
  if (rec.confirmed) return true;
  const at = new Date().toISOString();
  if (rec.practice) { rec.confirmed = true; rec.confirmedAt = at; toast("Practice result confirmed on this screen only."); return true; }
  if (rec.localOnly) {
    const l = S.localDraws.find(d => d.id === rec.id); if (l) { l.confirmed = true; l.confirmedAt = at; } store.set("localDraws", S.localDraws);
    rec.confirmed = true; rec.confirmedAt = at;
    toast("Confirmed in this browser. The live page doesn't have this result, so the name won't show there."); return true;
  }
  const r = await publishState(s => { const x = s.results.find(d => d.id === rec.id); if (x) { x.confirmed = true; x.confirmedAt = at; } });
  if (!r.ok) { toast("Couldn't confirm. " + publishError(r.code)); return false; }
  rec.confirmed = true; rec.confirmedAt = at;
  toast("Winner confirmed. The name is on the prize on the live page.");
  return true;
}
async function voidAndRedraw(reason) {
  const rec = stage.rec; if (!rec) return;
  operatorControls("busy");
  if (rec.practice) { rec.status = "void"; rec.voidReason = reason; }
  else if (rec.localOnly) { const l = S.localDraws.find(d => d.id === rec.id); if (l) { l.status = "void"; l.voidReason = reason; } store.set("localDraws", S.localDraws); }
  else {
    const r = await publishState(s => { const x = s.results.find(d => d.id === rec.id); if (x) { x.status = "void"; x.voidReason = reason; } s.live = { phase: "ready", night: rec.night, at: Date.now() }; }, { expectStage: true });
    if (!r.ok) { toast(publishError(r.code)); operatorControls("done"); return; }
    rec.status = "void"; rec.voidReason = reason;
  }
  toast("Result voided. It stays in the log.");
  S.pool = await buildPool(S.selected); // the same frozen list as the first draw
  openStageReady();
}
async function runDraw() {
  const pool = S.pool; if (!pool || !pool.total || stage.rolling) return;
  audio(); updateSoundBtn();
  $("stControls").replaceChildren();
  const ticket = randomBelow(pool.total) + 1;
  const { entry: winner, part } = ticketOwner(pool, ticket);
  const practice = $("stPractice").checked;
  const display = displayName(winner);
  const rec = { id: `n${pool.night}-${Date.now().toString(36)}`, night: pool.night, prize: pool.prize, name: display, keyHash: winner.keyHash,
    ticket, held: winner.count, seller: part.seller || "", pkg: part.line, bought: part.date ? part.date.toISOString() : "",
    poolTickets: pool.total, poolEntrants: pool.entries.length, fp: pool.fp, drawnAt: new Date().toISOString(),
    status: "drawn", file: S.source === "sample" ? "sample data" : S.fileName,
    // the fingerprint of the file this drawing used (no names, emails or phones)
    fileInfo: S.source === "file" && S.upload ? { at: S.upload.at, rows: S.upload.rows, tickets: S.upload.tickets, newest: S.upload.newest, hash: S.upload.hash } : null };
  stage.rec = rec;
  // names as shown on screen (never emails or phones), each with its number of tickets
  const showName = e => displayName(e);
  const tickets = ticketsFromPool(pool, showName);
  const entries = { names: pool.entries.map(showName), counts: pool.entries.map(e => e.count) };
  const rollMs = rollTime(pool.total);
  if (practice) {
    rec.practice = true; S.practice.push(rec);
    const revealAt = Date.now() + LEAD_MS + rollMs;
    const show = playReveal(rec, revealAt, true, tickets, rollMs);
    if (S.flags.showPractice && SIGNER) {
      const r = await publishState(s => { s.live = { phase: "drawn", night: rec.night, id: rec.id, revealAt, rollMs, at: Date.now(), entries, practice: true, rec }; }, { expectStage: true });
      if (!r.ok) toast("The live page couldn't be reached, so this rehearsal is on your screen only.");
    }
    await show; return;
  }
  const revealAt = Date.now() + LEAD_MS + rollMs;
  const show = playReveal(rec, revealAt, true, tickets, rollMs);
  // save the result into the page; everyone watching reloads and flashes the same names until the same moment
  const r = await publishState(s => { s.results.push(rec); s.live = { phase: "drawn", night: rec.night, id: rec.id, revealAt, rollMs, at: Date.now(), entries }; }, { expectStage: true, pending: rec });
  if (!r.ok) {
    rec.localOnly = true; S.localDraws.push(rec); store.set("localDraws", S.localDraws);
    toast("Couldn't reach the live view, so this result is saved in this browser only. " + publishError(r.code));
  }
  await show;
}

/* ===================================================================
   Boot
   =================================================================== */
function clearHash() { try { if (location.hash) history.replaceState(null, "", location.pathname + location.search); } catch {} }
let MEM = { mode: null, authed: null };
function wantsDesk() { return location.hash === "#run" || MEM.mode === "run" || session.get("mode") === "run"; }
async function authed() {
  if (SIGNER) return true;
  const k = session.get("key", null);
  if (k) { try { await useSigner(unb64(k)); return true; } catch { session.del("key"); } }
  return false;
}
function mount(html) {
  const app = $("app"); app.innerHTML = html + STAGE_HTML;
  $("soundBtn").addEventListener("click", toggleSound);
  if (window.ResizeObserver) new ResizeObserver(() => drawWheel()).observe($("wheel"));
  document.fonts?.ready.then(() => drawWheel());
  // on the organizer's draw screen the sound switch sits in the top bar, clear of the Draw and Done buttons
  if (document.documentElement.dataset.view === "desk") document.querySelector(".stage-top .row").prepend($("soundBtn"));
  setTimeout(updateSoundBtn);
}
function setView(v) { document.documentElement.dataset.view = v; }
let shownKey = null;
// The watch page follows the live state as it arrives: dashboard, draw screen, then back.
function applyWatch() {
  if (document.documentElement.dataset.view !== "watch" || MEM.preview) return;
  const L = STATE.live, now = Date.now();
  const rec = L && L.phase === "drawn" ? ((STATE.results || []).find(r => r.id === L.id && r.status !== "void") || (L.practice ? L.rec : null)) : null;
  const key = L ? `${L.phase}:${L.id || L.night}:${L.at}` : "none";
  if (rec && now < L.revealAt + HOLD_MS) {
    if (shownKey === key) return;
    shownKey = key; holdBack = rec.id; renderWatch();
    const id = rec.id;
    (async () => {
      const show = playReveal(rec, L.revealAt, false, () => ticketList(id), L.rollMs || REVEAL_MS);
      if (L.practice) markRehearsal();
      await show;
      if (L.practice) markRehearsal();
      if (shownKey !== key) return;
      stage.timer = setTimeout(() => { if (shownKey === key) { holdBack = null; showDashboard(); } }, Math.max(0, L.revealAt + HOLD_MS - Date.now()));
    })();
    return;
  }
  if (L && L.phase === "ready" && now - L.at < 6 * 60 * 60e3 && (L.practice || !winnerOf(L.night))) {
    if (shownKey === key) return;
    shownKey = key; stopSpin();
    stageFrame(L.night, { operator: false, subtitle: L.practice ? "Rehearsal: no prize is being drawn." : "The drawing is about to begin." });
    if (L.practice) markRehearsal();
    $("stName").textContent = "Going live"; $("stName").className = "st-name waiting";
    $("stCount").textContent = "Names will start in a moment. Keep this page open.";
    // show the wheel loaded with tonight's tickets, filling in as the list arrives
    if (L.id && L.total) {
      const fill = () => { if (shownKey !== key || stage.rolling) return; const l = ticketList(L.id); if (l && l.length !== W.known) wheelFrom(L.total, l, L.night); if (!l || l.length < L.total) stage.timer = setTimeout(fill, 700); };
      wheelFrom(L.total, ticketList(L.id), L.night); fill();
    }
    return;
  }
  if (stage.rolling) return;
  shownKey = key;
  if (!$("stage").hidden) { stopSpin(); holdBack = null; showDashboard(); } else renderWatch();
}
async function bootWatch() {
  document.title = "TGA Chanukah Raffle";
  setView("watch");
  mount(WATCH_HTML);
  $("orgLink").addEventListener("click", e => { e.preventDefault(); MEM.mode = "run"; session.set("mode", "run"); boot(); });
  shownKey = null;
  renderWatch();
  applyWatch();
}
async function bootGate() {
  setView("gate");
  mount(GATE_HTML);
  $("gateBack").addEventListener("click", e => { e.preventDefault(); MEM.mode = null; session.del("mode"); clearHash(); boot(); });
  $("gateForm").addEventListener("submit", async e => {
    e.preventDefault();
    const pw = normPw($("gatePw").value); $("gateErr").textContent = "Checking…";
    let pkcs8 = null;
    try { pkcs8 = await unlock(pw); } catch {}
    if (pkcs8) { await useSigner(pkcs8); session.set("key", b64(pkcs8)); MEM.mode = "run"; session.set("mode", "run"); boot(); }
    else { $("gateErr").textContent = "That password isn't right. Check with the person who runs the raffle."; $("gatePw").select(); }
  });
  $("gatePw").focus();
}
// the one upload: every file goes to the campaign analysis, which also puts this year's raffle on the Draw desk;
// a file the analysis can't read (or before it opens) goes to the Draw desk as before
async function uploadFiles(files) {
  files = files.filter(Boolean); if (!files.length) return;
  let r = null;
  if (window.TGAAnalysis && TGAAnalysis.upload) { try { r = await TGAAnalysis.upload(files); } catch { r = null; } }
  if (!r || !r.added) await readFile(files[0]);
  upNow();
}
function upNow() {
  const n = $("upNow"); if (!n) return;
  n.textContent = S.source === "file" && S.fileName ? `On the Draw desk now: ${S.fileName}${S.upload && S.upload.name === S.fileName ? " · " + fileLine(S.upload) : ""}` : "On the Draw desk now: sample data (practice only)";
}
async function bootDesk() {
  document.title = "TGA Raffle Draw Desk";
  setView("desk");
  mount(DESK_HTML);
  $("fileInput").addEventListener("change", e => { const f = [...e.target.files]; e.target.value = ""; uploadFiles(f); });
  for (const drop of [$("drop"), $("uploadBar")]) {
    ["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", e => uploadFiles([...e.dataTransfer.files]));
  }
  $("loadSample").addEventListener("click", () => { loadTable(sampleData(), "", "sample"); toast("Sample data loaded. Draws are practice only."); });
  $("campaignSel").addEventListener("change", e => { S.campaign = e.target.value; S.selected = null; stashDesk(); syncDeskSoon(); refresh(); });
  $("dlWorkbook").addEventListener("click", workbook);
  $("dlResults").addEventListener("click", () => {
    const csv = resultsAoa().map(r => r.map(v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\n");
    save("TGA-raffle-results.csv", csv);
  });
  $("copyList").addEventListener("click", () => {
    const pool = S.pool; if (!pool) return;
    const tsv = [["First ticket", "Last ticket", "Tickets", "Name", "Email", "Phone", "Sold by"].join("\t"), ...pool.entries.map(e => [e.from, e.to, e.count, e.name, e.email, e.phone, sellersOf(e)].join("\t"))].join("\n");
    navigator.clipboard.writeText(tsv).then(() => toast("Copied. Paste into a blank Excel sheet."), () => toast("Copy was blocked here. Use the download instead."));
  });
  $("poolSearch").addEventListener("input", renderPoolTable);
  $("onlyNew").addEventListener("change", e => { S.flags.onlyNew = e.target.checked; renderPoolTable(); });
  $("oneWin").checked = S.flags.oneWin;
  $("oneWin").addEventListener("change", e => { S.flags.oneWin = e.target.checked; store.set("oneWin", S.flags.oneWin); stashDesk(); renderPool(); });
  $("perTicket").addEventListener("change", e => { S.flags.perTicket = e.target.checked; });
  $("openStage").addEventListener("click", openStage);
  $("stClose").addEventListener("click", closeStage);
  $("stShort").addEventListener("change", e => { S.flags.short = e.target.checked; });
  $("stShow").addEventListener("change", e => { S.flags.showPractice = e.target.checked; store.set("showPractice", S.flags.showPractice); stashDesk(); });
  $("stPractice").addEventListener("change", e => { $("stShowWrap").hidden = !e.target.checked; });
  $("testLive").addEventListener("click", async () => {
    const r = await publishState(s => { s.live = { phase: "test", at: Date.now() }; });
    toast(r.ok ? "Test sent. Open the live link on another device to see it." : publishError(r.code));
  });
  $("clearLive").addEventListener("click", async () => {
    const r = await publishState(s => { s.live = null; });
    toast(r.ok ? "Live screen cleared. Viewers see the schedule and winners." : publishError(r.code));
  });
  $("viewLive").addEventListener("click", () => { MEM.mode = null; session.del("mode"); clearHash(); boot(); });
  $("signOut").addEventListener("click", () => { window.TGAAnalysis && TGAAnalysis.reset(); SIGNER = null; DS.keys = null; DS.keysFor = null; clearInterval(DS.watchT); MEM.mode = null; session.del("key"); session.del("mode"); session.del("desk"); clearHash(); boot(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("stage").hidden) closeStage(); });

  // Bring back the file and settings from before the page reloaded
  const saved = session.get("desk", null);
  if (saved && saved.rows && saved.rows.length) {
    Object.assign(S, { header: saved.header, rows: saved.rows, map: saved.map, campaign: saved.campaign, fileName: saved.fileName, upload: saved.upload || null, source: "file", selected: saved.selected });
    Object.assign(S.flags, saved.flags || {});
    $("oneWin").checked = S.flags.oneWin;
    await refresh();
  } else {
    Object.assign(S.flags, session.get("sampleFlags", {}));
    await loadTable(sampleData(), "", "sample");
  }

  // Campaign analysis tab, behind the same sign-in
  const showTab = t => {
    $("desk").dataset.tab = t; session.set("tab", t);
    for (const b of document.querySelectorAll(".desk-tab")) b.setAttribute("aria-selected", String(b.dataset.tab === t));
    if (t === "analysis" && window.TGAAnalysis) TGAAnalysis.shown();
  };
  for (const b of document.querySelectorAll(".desk-tab")) b.addEventListener("click", () => showTab(b.dataset.tab));
  if (window.TGAAnalysis) {
    TGAAnalysis.mount($("anaView"), { live: () => (S.source === "file" && S.rows && S.rows.length ? { header: S.header, rows: S.rows, name: S.fileName } : null), toast, loadRaffle: f => readFile(f) });
  } else $("anaView").textContent = "The analysis didn't load. Reload the page.";
  showTab(session.get("tab", "draw") === "analysis" ? "analysis" : "draw");

  // Shared storage in TGA's Google Drive
  $("storeConnect").addEventListener("click", async () => {
    const p = $("storePhrase").value.trim();
    const r = await dsClaim(p); $("storePhrase").value = "";
    toast(r.ok ? "Connected to TGA's Google Drive." : r.code === "wrong_phrase" ? "That phrase doesn't match the one in the Google script."
      : r.code === "no_phrase" ? "Setup isn't open. In the Google script, run openSetup, then press Connect here within 10 minutes."
      : r.code === "already_claimed" ? "The Google script is already connected." : r.why || "Couldn't reach the Google script.");
    if (!r.ok && r.why) { DS.err = r.why; $("storeErr").textContent = r.why; }
    renderStore(); if (r.ok) { $("storeErr").textContent = ""; deskFromDrive(); }
  });
  renderStore();
  deskFromDrive();
  clearInterval(DS.watchT); DS.watchT = setInterval(watchDrive, 3 * 60e3);

}
function publishError(code) {
  if (code === "locked") return "Sign in with the organizer password first.";
  if (code === "rate_limited") return "Too many updates in a short time. Wait a minute and try again.";
  if (code === "too_large") return "That update was too big to send. Tell Claude.";
  return "Couldn't reach the live view. Check the internet connection and try again.";
}
// #preview: a practice spin with made-up names, on this screen only. Nothing is sent, saved or drawn for real.
async function bootPreview() {
  document.title = "TGA Chanukah Raffle · Preview";
  setView("watch"); MEM.preview = true;
  mount(WATCH_HTML);
  const firsts = ["Leah", "Rivka", "Chaya", "Miriam", "Esther", "Sarah", "Devorah", "Rachel", "Malka", "Shira", "Yael", "Tova", "Dina", "Batsheva", "Naomi", "Yosef", "Dovid", "Moshe", "Eli", "Avi", "Shmuel", "Binyamin", "Ari", "Yehuda"];
  const lasts = ["Adler", "Baum", "Feld", "Gross", "Hirsch", "Kessler", "Klein", "Lerner", "Mandel", "Roth", "Schreiber", "Stern", "Weiss", "Wolf", "Zeller", "Brenner", "Falk", "Gelb"];
  const label = () => {
    const n = $("stNight"); if (!/^Preview/.test(n.textContent)) n.textContent = "Preview · " + n.textContent;
    $("stMeta").textContent = "Made-up names. This is a preview, not a real drawing.";
  };
  const play = () => {
    const list = []; let t = 1, people = 0;
    for (let i = 0; i < 150; i++) {
      const n = `${firsts[randomBelow(firsts.length)]} ${lasts[randomBelow(lasts.length)]}`, c = [1, 1, 2, 2, 3, 5, 10][randomBelow(7)];
      for (let k = 0; k < c; k++) list.push({ n, t: t++ });
      people++;
    }
    const night = 1 + randomBelow(8), N = NIGHTS[night - 1], total = t - 1, ticket = randomBelow(total) + 1, who = list[ticket - 1].n;
    const rec = { id: "preview-" + Date.now().toString(36), night, prize: N.prize, name: who, ticket, held: list.filter(x => x.n === who).length, seller: "", pkg: "",
      poolTickets: total, poolEntrants: people, fp: "preview", practice: true, status: "drawn" };
    const rollMs = rollTime(total);
    const show = playReveal(rec, Date.now() + LEAD_MS + rollMs, false, list, rollMs);
    label();
    show.then(() => { if (!MEM.preview) return; label(); $("stControls").replaceChildren(el("button", { class: "btn gold", type: "button", onclick: play, text: "Spin again" })); });
  };
  play();
}
async function boot() {
  // stop anything the previous view still had running
  stopSpin(); stage.rolling = false; holdBack = null; MEM.preview = false;
  delete document.documentElement.dataset.stage; document.body.style.overflow = "";
  $("app")?.replaceChildren();
  if (location.hash === "#preview") await bootPreview();
  else if (wantsDesk()) { (await authed()) ? await bootDesk() : await bootGate(); }
  else await bootWatch();
}
window.addEventListener("hashchange", () => { if (location.hash === "#run") { MEM.mode = "run"; session.set("mode", "run"); } boot(); });

listeners.add(() => {
  const v = document.documentElement.dataset.view;
  if (v === "watch") applyWatch();
  else if (v === "desk" && $("stage").hidden) refresh();
  else if (v === "desk") renderPubState();
});
setInterval(() => { if ($("modeChips")) renderChips(); }, 5000);
document.addEventListener("pointerdown", unlockAudio, { capture: true });
(async () => {
  startFeed();
  await boot();
})();
})();
