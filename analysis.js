(() => {
"use strict";

/* ===================================================================
   Campaign analysis: a tab on the organizer desk, after the password.
   It reads CauseMatch exports (any campaign, any year) and the raffle
   file loaded on the Draw desk, then answers the questions that come
   up during a campaign: how are we doing against last year, who hasn't
   given yet and how to reach them, which packages sell, which students
   have people left to ask.
   Donor data never leaves this browser. Files are kept on this device
   encrypted with a key that only opens after the organizer password,
   and an optional data pack (data/analysis.pack) is encrypted to the
   organizer key the same way. Nothing here sends a message to anyone:
   email and phone links open your own mail and phone apps.
   =================================================================== */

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
const svgEl = (tag, attrs, ...kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
};
const clean = s => String(s ?? "").replace(/\s+/g, " ").trim().replace(/^'(?=\S)/, "");
const toNum = v => { if (typeof v === "number") return isFinite(v) ? v : 0; const n = parseFloat(clean(v).replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };
const money = n => (n < 0 ? "-$" : "$") + Math.round(Math.abs(n)).toLocaleString("en-US");
const num = n => Math.round(n).toLocaleString("en-US");
const pct = (a, b) => b ? Math.round(100 * a / b) + "%" : "–";
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sum = (a, f = x => x) => a.reduce((s, x) => s + f(x), 0);
const enc = s => new TextEncoder().encode(s);
const b64 = buf => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const DAY = 864e5;
const dayNum = d => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY);
const dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);
const shortDay = d => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
const csvCell = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/* ---------- Dates: everything is shown on Houston time ---------- */
let CHI_FMT = null;
function chicago(ms) {
  CHI_FMT = CHI_FMT || new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(CHI_FMT.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24 };
}
function chicagoOffset(Y, M, D) { // hours behind UTC on that day (6 in winter, 5 in summer)
  const noonUtc = Date.UTC(Y, M - 1, D, 18);
  return 18 - chicago(noonUtc).hour;
}
function wall(Y, M, D, h, m, off) { // a Houston wall-clock time
  const o = off != null ? off : chicagoOffset(Y, M, D);
  return { t: Date.UTC(Y, M - 1, D, h, m) + o * 3600e3, day: `${Y}-${String(M).padStart(2, "0")}-${String(D).padStart(2, "0")}`, hour: h };
}
function parseWhen(v, hdr) {
  if (v === "" || v == null) return null;
  hdr = String(hdr || "").toUpperCase();
  const gmt = hdr.match(/GMT\s*([+-]\d+)/), off = gmt ? -Number(gmt[1]) : null;
  if (typeof v === "number" && v > 20000 && v < 80000) { // Excel serial, Houston wall time
    const d = new Date(Math.round((v - 25569) * DAY));
    return wall(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), off);
  }
  const s = clean(v);
  if (/^\d{4}-\d\d-\d\dT/.test(s)) { const t = Date.parse(s); if (isNaN(t)) return null; return { t, ...chicago(t) }; }
  if (/^\d{5}(\.\d+)?$/.test(s)) return parseWhen(Number(s), hdr);
  const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2}))?/);
  if (!m) { const t = Date.parse(s); return isNaN(t) ? null : { t, ...chicago(t) }; }
  let [a, b] = [+m[1], +m[2]]; const Y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
  const dayFirst = /\(DD[\/.-]/.test(hdr) || a > 12;
  const M = dayFirst ? b : a, D = dayFirst ? a : b, h = +(m[4] || 0), mi = +(m[5] || 0);
  if (M < 1 || M > 12 || D < 1 || D > 31) return null;
  if (/UTC/.test(hdr)) { const t = Date.UTC(Y, M - 1, D, h, mi); return { t, ...chicago(t) }; }
  return wall(Y, M, D, h, mi, off);
}

/* ---------- Reading CauseMatch exports ---------- */
const COLS = {
  first: /^FIRST NAME$/, last: /^LAST NAME$/, name: /^(FULL NAME|NAME|MAPPED NAME)$/, email: /^E-?MAIL( ADDRESS)?$/, campaign: /^CAMPAIGN( NAME)?$/,
  amtM: /^DONATION AMOUNT IN (USD|DEFAULT CURRENCY)$|^AMOUNT$/, amt: /^DONATION AMOUNT IN (USD|DEFAULT CURRENCY) WITHOUT MULTIPLIER$/,
  date: /^DATE \((MM|DD)\/(DD|MM)\/YYYY HH:MM\)/, day: /^DATE \((MM|DD)\/(DD|MM)\/YYYY\)/,
  prefix: /^PREFIX$/, phone: /^PHONE( NUMBER)?$/, address: /^ADDRESS$/, city: /^CITY$/, state: /^STATE CODE$|^STATE$/, zip: /^ZIP( CODE)?$/,
  txn: /^TXN ID$/, payType: /^PAYMENT TYPE$/, method: /^PAYMENT METHOD$/, privacy: /^PRIVACY$/, tip: /^TIP IN LOCAL CURRENCY$/,
  status: /^PAYMENT STATUS$/, refunded: /^REFUNDED AMOUNT$/, student: /^STUDENT NAME$/, soldBy: /^SOLD BY( NAME)?$/, amb: /^AMBASSADORS? NAME$/,
  team: /^TEAMS? NAME$|^COMMUNITIES NAME$/, perk: /^PERK TITLE$/, perkAmt: /^PERK AMOUNT$/, perkQty: /^PERK QUANTITY$/, rescued: /^RESCUED DONATION$/,
  dtype: /^DONATION TYPE$/, display: /^DISPLAY NAME$/, notes: /^NOTES$/, dedication: /^DEDICATION( NAME)?$/, summary: /^SUMMARY$/,
};
const up = h => clean(h).toUpperCase();
function detect(header) {
  const H = header.map(up), m = {};
  for (const [k, re] of Object.entries(COLS)) {
    let i = H.findIndex(h => re.test(h));
    if (k === "state") { const c = H.indexOf("STATE CODE"); if (c >= 0) i = c; }
    if (i >= 0) m[k] = i;
  }
  return m;
}
function headerRow(aoa) {
  for (let r = 0; r < Math.min(aoa.length, 15); r++) {
    const H = aoa[r].map(up);
    if (H.includes("CAMPAIGN") && (H.includes("EMAIL") || H.includes("FIRST NAME"))) return r;
  }
  return -1;
}
// keep only the columns this page uses, so saved copies stay small
function trimTable(aoa, name) {
  const h = headerRow(aoa); if (h < 0) return null;
  const header = aoa[h].map(clean), m = detect(header);
  if (m.campaign == null || (m.amt == null && m.amtM == null)) return null;
  const keep = [...new Set(Object.values(m))].sort((a, b) => a - b);
  const rows = [];
  for (const r of aoa.slice(h + 1)) {
    if (!clean(r[m.campaign])) continue;
    rows.push(keep.map(i => { const v = r[i]; return typeof v === "number" ? v : clean(v); }));
  }
  return rows.length ? { name, header: keep.map(i => header[i]), rows } : null;
}

const BAD_STATUS = /refund|fail|cancel|declin|void|chargeback|reject|revers|dispute|error|unpaid|pending/i;
const PLACEHOLDER_EMAIL = /causematch\.com$|^offline|noemail|no-?email|none@|example\.(com|org)$|^test@/i;
function campInfo(name, year) {
  const raffle = /raffle|chanuk|hanuk|illumin/i.test(name);
  const y = +((name.match(/20\d\d/) || [])[0] || year || 0);
  return { key: name, kind: raffle ? "raffle" : "campaign", year: y, label: (raffle ? "Raffle " : "Spring campaign ") + (y || "") };
}
function splitList(v) { const s = clean(v); return s ? s.split(",").map(x => clean(x)) : []; }
function perksOf(title, amt, qty) {
  const t = splitList(title), a = splitList(amt), q = splitList(qty);
  return t.filter(Boolean).map((title, i) => ({ title, price: toNum(a[i]), qty: Math.max(1, toNum(q[i]) || 1) }));
}
function giftsFrom(table, src) {
  const m = detect(table.header), out = [];
  const get = (r, k) => m[k] != null ? r[m[k]] : "";
  const dateHdr = m.date != null ? table.header[m.date] : m.day != null ? table.header[m.day] : "";
  for (const r of table.rows) {
    const camp = clean(get(r, "campaign")); if (!camp) continue;
    const status = clean(get(r, "status"));
    if (status && BAD_STATUS.test(status)) continue;
    let amt = toNum(m.amt != null ? get(r, "amt") : get(r, "amtM"));
    const matched = toNum(m.amtM != null ? get(r, "amtM") : get(r, "amt"));
    const refunded = toNum(get(r, "refunded"));
    if (refunded) amt -= refunded;
    let first = clean(get(r, "first")), last = clean(get(r, "last"));
    if (!first && !last) { const n = clean(get(r, "name")); const p = n.split(" "); last = p.length > 1 ? p.pop() : ""; first = p.join(" "); }
    const name = clean(`${first} ${last}`);
    if (amt <= 0) continue;
    if (/\btest\b/i.test(name) && amt <= 10) continue;
    const when = parseWhen(m.date != null ? get(r, "date") : get(r, "day"), dateHdr);
    let email = clean(get(r, "email")).toLowerCase(); if (!/@/.test(email) || PLACEHOLDER_EMAIL.test(email)) email = "";
    const pre = clean(get(r, "prefix")).replace(/[^\d+]/g, ""), ph = clean(get(r, "phone")).replace(/\D/g, "");
    const student = cleanStudent(get(r, "student") || get(r, "soldBy") || get(r, "amb"));
    out.push({
      camp, src, t: when ? when.t : null, day: when ? when.day : null, hour: when ? when.hour : null,
      amt, matched: Math.max(matched, amt), tip: toNum(get(r, "tip")),
      first, last, name, email, phone: ph ? (pre && pre !== "+1" && pre !== "1" ? pre + " " : "") + ph : "", us: !pre || pre === "+1" || pre === "1",
      city: clean(get(r, "city")), state: clean(get(r, "state")), address: clean(get(r, "address")), zip: clean(get(r, "zip")), display: clean(get(r, "display")),
      student, team: clean(get(r, "team")),
      perks: perksOf(get(r, "perk"), get(r, "perkAmt"), get(r, "perkQty")),
      offline: /offline|import|check|cash/i.test(clean(get(r, "payType")) + " " + clean(get(r, "dtype"))),
      dtype: clean(get(r, "dtype")), private: /^(true|yes|1|anonymous)$/i.test(clean(get(r, "privacy"))),
      rescued: /^(true|yes|1)$/i.test(clean(get(r, "rescued"))), summary: /^(true|yes|1)$/i.test(clean(get(r, "summary"))),
      txn: clean(get(r, "txn")),
    });
  }
  return out;
}
function cleanStudent(s) {
  s = clean(s);
  if (!s || /^(no ambassador|general|none|n\/a|tga|tga general)$/i.test(s)) return "";
  return s;
}
const studentKey = s => s.toLowerCase().replace(/\b[a-z]\.\s*/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "rabbi", "rebbetzin", "rav", "reb", "family", "the", "and", "r", "rebbitzen"]);
function nameKey(n) {
  const t = n.toLowerCase().replace(/&/g, " and ").replace(/[^a-z ]/g, " ").split(/\s+/).filter(w => w && !TITLES.has(w));
  if (t.length < 2 || /anonym|no name|unknown/.test(n.toLowerCase())) return "";
  return t.join(" ");
}

/* ---------- 2026 raffle: tickets per prize ---------- */
const PRIZES = { 1: "Summer On Us", 2: "Crowning Glory", 3: "Siyum Hashas", 4: "Getaway for 2", 5: "Grill Master", 6: "Shopping Spree", 7: "Library of Your Dreams", 8: "Night Out" };
const DRAWS = [ // night -> prize, draw date (Houston)
  { n: 1, prize: 8, day: "2026-12-05" }, { n: 2, prize: 7, day: "2026-12-05" }, { n: 3, prize: 6, day: "2026-12-07" }, { n: 4, prize: 5, day: "2026-12-08" },
  { n: 5, prize: 4, day: "2026-12-09" }, { n: 6, prize: 3, day: "2026-12-10" }, { n: 7, prize: 2, day: "2026-12-11" }, { n: 8, prize: 1, day: "2026-12-12" },
];
const FIRST_NIGHT = { 2022: "2022-12-18", 2023: "2023-12-07", 2024: "2024-12-25", 2025: "2025-12-14", 2026: "2026-12-04", 2027: "2027-12-24", 2028: "2028-12-12" };
function ticketsFor(title) { // { prizeNo: tickets } for one unit of a 2026 perk
  const t = title.toLowerCase(), all = {}, put = (list, k) => list.forEach(p => all[p] = k);
  const n = (t.match(/^(\d+)\s+tickets?\s+in\s+each/) || [])[1];
  if (n && /gold/.test(t)) put([1, 2, 3, 4], +n); else if (n && /silver/.test(t)) put([5, 6, 7, 8], +n); else if (n) put([1, 2, 3, 4, 5, 6, 7, 8], +n);
  else { for (const [p, name] of Object.entries(PRIZES)) if (t.startsWith(name.toLowerCase())) all[p] = 1; }
  return all;
}
// a perk's kind, the same way across years so 2025 and 2026 line up
function perkKind(p) {
  const t = p.title.toLowerCase();
  const n = (t.match(/(\d+)\s*(tickets?)?\s*in\s*each/) || [])[1];
  if (/gold/.test(t) && /(pkg|package|each)/.test(t)) return "Gold package";
  if (/silver/.test(t) && /(pkg|package|each)/.test(t)) return "Silver package";
  if (n && +n >= 2) return `${n} in each (every prize)`;
  if (n || /1 in each|in each package/.test(t)) return "1 in each (every prize)";
  if (p.price >= 45) return "Single prize, $50 tier";
  if (p.price > 0) return "Single prize, $36 tier";
  return "Other";
}
const KIND_ORDER = ["10 in each (every prize)", "5 in each (every prize)", "2 in each (every prize)", "1 in each (every prize)", "Gold package", "Silver package", "Single prize, $50 tier", "Single prize, $36 tier", "Other", "No prize picked"];

/* ---------- Building the picture ---------- */
function build(tables, live, famOpts) {
  // the newest file for each campaign wins, so refunds and late gifts follow the latest export
  const byCamp = new Map();
  const all = [...tables.map(t => ({ ...t, live: false })), ...(live ? [{ ...live, live: true }] : [])];
  all.forEach((t, i) => {
    const gifts = giftsFrom(t, i);
    const per = new Map();
    for (const g of gifts) { if (!per.has(g.camp)) per.set(g.camp, []); per.get(g.camp).push(g); }
    for (const [camp, list] of per) {
      const dated = list.some(g => g.day), lastT = Math.max(0, ...list.map(g => g.t || 0));
      const score = [dated ? 1 : 0, t.live ? 1 : 0, lastT, list.length];
      const cur = byCamp.get(camp);
      const better = !cur || score.some((v, j) => v !== cur.score[j] && (score.findIndex((x, k) => x !== cur.score[k]) === j) && v > cur.score[j]);
      if (better) byCamp.set(camp, { score, list, src: t.name, live: t.live });
    }
  });
  const gifts = [...byCamp.values()].flatMap(x => x.list);
  // campaigns
  const camps = new Map();
  for (const [key, x] of byCamp) {
    const days = x.list.map(g => g.day).filter(Boolean).sort();
    const info = campInfo(key, days.length ? +days[0].slice(0, 4) : 0);
    camps.set(key, { ...info, gifts: x.list, src: x.src, live: x.live, first: days[0] || null, last: days[days.length - 1] || null, summary: !days.length });
  }
  const order = [...camps.values()].sort((a, b) => a.year - b.year || (a.kind === b.kind ? 0 : a.kind === "campaign" ? -1 : 1) || String(a.first).localeCompare(String(b.first)));
  order.forEach((c, i) => c.i = i);
  // students: one name per student, whatever spelling or "family" label a campaign used
  const studentFix = canonStudents(gifts, camps);
  for (const g of gifts) { g.studentRaw = g.student; if (g.student) g.student = studentFix.map.get(g.student) ?? g.student; }
  // people: see sameDonors() for how gifts are matched to one donor
  const { groups: personOf, review } = sameDonors(gifts);
  // families: people joined into one household (see families())
  const F = families(gifts, personOf, famOpts || {});
  const groups = personOf.map(id => F.famOf.get(id));
  const people = new Map();
  gifts.forEach((g, i) => {
    const id = groups[i];
    let p = people.get(id);
    if (!p) people.set(id, p = { id, gifts: [], by: new Map(), thru: new Map() });
    p.gifts.push(g);
    const c = camps.get(g.camp), b = p.by.get(c) || { amt: 0, n: 0, perks: [], students: [], last: null };
    b.amt += g.amt; b.n++; b.perks.push(...g.perks); if (g.student) b.students.push(g.student); if (g.day && (!b.last || g.day > b.last)) b.last = g.day;
    p.by.set(c, b);
    if (g.student) { const t = p.thru.get(g.student) || { amt: 0, n: 0, camps: new Map() }; t.amt += g.amt; t.n++; t.camps.set(c, (t.camps.get(c) || 0) + g.amt); p.thru.set(g.student, t); }
  });
  for (const p of people.values()) {
    const gs = [...p.gifts].sort((a, b) => (camps.get(a.camp).i - camps.get(b.camp).i) || ((a.t || 0) - (b.t || 0)));
    const latest = k => { for (let i = gs.length - 1; i >= 0; i--) if (gs[i][k]) return gs[i]; return null; };
    // the name used most often, the latest one on a tie
    const names = new Map(); gs.forEach((g, i) => { if (g.name) { const e = names.get(g.name) || { n: 0, i: 0, g }; e.n++; e.i = i; e.g = g; names.set(g.name, e); } });
    const nb = [...names.values()].sort((a, b) => b.n - a.n || b.i - a.i)[0];
    p.name = nb ? nb.g.name : "(no name)"; p.first = nb ? nb.g.first : "";
    p.names = [...names.keys()].filter(n => n !== p.name);
    p.email = latest("email")?.email || "";
    p.emails = [...new Set(gs.map(g => g.email).filter(Boolean))];
    const ph = latest("phone"); p.phone = ph ? ph.phone : ""; p.us = ph ? ph.us : true;
    // every phone number they used, newest first
    const pm = new Map(); for (const g of [...gs].reverse()) if (g.phone) { const k = g.phone.replace(/\D/g, "").slice(-10); if (k.length >= 7 && !/^(\d)\1+$/.test(k) && !pm.has(k)) pm.set(k, { phone: g.phone, us: g.us }); }
    p.phoneList = [...pm.values()];
    p.emails = [...new Set([...gs].reverse().map(g => g.email).filter(Boolean))];
    const loc = latest("city"); p.city = loc ? [loc.city, loc.state].filter(Boolean).join(", ") : "";
    p.students = [...new Set(gs.filter(g => g.student).reverse().map(g => g.student))];
    p.total = sum(gs, g => g.amt);
    p.firstCamp = camps.get(gs[0].camp); p.lastCamp = camps.get(gs[gs.length - 1].camp);
    p.private = gs.some(g => g.private);
    const ms = F.members.get(p.id) || [];
    p.members = ms; p.famWhy = F.why.get(p.id) || [];
    if (ms.length > 1) { const label = familyLabel(ms); p.names = [...new Set([p.name, ...p.names, ...ms.map(m => m.name)])].filter(n => n !== label); p.name = label; p.family = true; }
  }
  const byGift = new Map(); for (const p of people.values()) for (const g of p.gifts) byGift.set(g, p);
  for (const r of review) { r.a = byGift.get(r.ga); r.b = byGift.get(r.gb); }
  // one email or phone under names that share nothing: often a gift paid for someone else
  for (const m of F.persons) { // within one person, not across a family
    const main = new Set(nameKey(m.name).split(" ").filter(Boolean)), p = byGift.get(m.gifts[0]);
    for (const n of m.nameN.keys()) {
      if (n === m.name) continue;
      const t = nameKey(n).split(" ").filter(Boolean);
      if (main.size && t.length && !t.some(w => main.has(w))) { const ga = m.gifts.find(g => g.name === m.name), gb = m.gifts.find(g => g.name === n); review.push({ kind: "shared", a: p, b: p, ga, gb, why: "one email or phone under two different names; counted as one donor" }); }
    }
  }
  const list = [...people.values()];
  const famOfPerson = new Map(); for (const p of list) for (const m of p.members) famOfPerson.set(m.id, p);
  // a close call waiting on a person, as seen from each family: "maybe the same family as ..."
  const pendFor = new Map();
  const pending = F.pending.map(x => ({ ...x, fa: famOfPerson.get(x.a.id), fb: famOfPerson.get(x.b.id) })).filter(x => x.fa && x.fb && x.fa !== x.fb);
  for (const x of pending) for (const [me, other] of [[x.fa, x.fb], [x.fb, x.fa]]) { if (!pendFor.has(me)) pendFor.set(me, []); pendFor.get(me).push(other); }
  const fam = { pending, pendFor, kept: F.kept, famOfPerson, persons: F.persons };
  return { camps: order, campByKey: camps, people: list, gifts, studentFix: studentFix.notes, review: lookAlikes(list, review), fam };
}

/* ---------- Matching students and donors ----------
   CauseMatch gets names typed in many ways. A student shows up as
   "Esti Glazer" one year and "Esther Glazer" the next, or as "Toso
   Family"; a donor gives under two emails, or two different people
   share a name. These rules decide what counts as the same. */
const NICK = [["esti", "esther"], ["estie", "esther"], ["rivky", "rivka"], ["suri", "sara"], ["suri", "sarah"], ["miri", "miriam"], ["chavi", "chava"]];
const swapped = (a, b) => { if (a.length !== b.length || a === b) return false; const d = [...a].map((ch, i) => ch !== b[i] ? i : -1).filter(i => i >= 0); return d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]]; };
function editOne(a, b) { // one letter added, dropped or changed
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0, j = 0, e = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++e > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
  return e + (a.length - i) + (b.length - j) <= 1;
}
function sameFirst(a, b) { // the first-name part of two spellings of a student's name
  const fa = a.split(" "), fb = b.split(" ");
  if (fa[0] === fb[0]) return true; // Rachel / Rachel Leah, Chaya E / Chaya Emunah
  if (NICK.some(([x, y]) => (fa[0] === x && fb[0] === y) || (fa[0] === y && fb[0] === x))) return true;
  return swapped(fa[0], fb[0]); // Neomi / Noemi
}
function canonStudents(gifts, camps) {
  const raw = new Map(); // spelling -> { n, last, camps }
  for (const g of gifts) if (g.student) {
    const e = raw.get(g.student) || { n: 0, last: -1, camps: new Set() }, i = camps.get(g.camp).i;
    e.n++; e.last = Math.max(e.last, i); e.camps.add(i); raw.set(g.student, e);
  }
  const titled = s => /^(mrs?|ms|miss|dr|rabbi|rebbetzin|rav|reb|morah|chacham|the)\b\.?/i.test(s);
  const family = s => /\bfamil(y|ies)\b/i.test(s);
  const couple = s => /&|\band\b|,/i.test(s) || /\balumn/i.test(s); // parents, couples and teams ambassador too
  const words = s => studentKey(s).split(" ").filter(Boolean);
  const map = new Map(), notes = [];
  // people's names: group by last name, then join spellings of the same first name
  const bySur = new Map();
  for (const s of raw.keys()) { const w = words(s); if (titled(s) || family(s) || couple(s) || w.length < 2) continue; const k = w[w.length - 1]; if (!bySur.has(k)) bySur.set(k, []); bySur.get(k).push(s); }
  const canonList = [];
  for (const [, list] of bySur) {
    const groups = [];
    for (const s of list.sort((a, b) => raw.get(b).last - raw.get(a).last || raw.get(b).n - raw.get(a).n)) {
      const first = words(s).slice(0, -1).join(" ");
      // two spellings used side by side in one campaign are two girls, not one
      const g = groups.find(gr => sameFirst(gr.first, first) && !gr.members.some(m => [...raw.get(m).camps].some(i => raw.get(s).camps.has(i))));
      if (g) g.members.push(s); else groups.push({ first, members: [s] });
    }
    for (const g of groups) { const canon = g.members[0]; canonList.push(canon); for (const m of g.members) { map.set(m, canon); if (m !== canon) notes.push({ from: m, to: canon, why: "another spelling of the same name" }); } }
  }
  // "Medetsky Family": the one student with that last name, if there is exactly one
  for (const s of raw.keys()) {
    if (map.has(s)) continue;
    if (family(s)) {
      const sur = words(s).filter(w => !/^famil/.test(w));
      const hits = sur.length === 1 ? canonList.filter(c => words(c).slice(-1)[0] === sur[0]) : [];
      if (hits.length === 1) { map.set(s, hits[0]); notes.push({ from: s, to: hits[0], why: "the only student with that last name" }); continue; }
      const label = sur.length === 1 ? sur[0][0].toUpperCase() + sur[0].slice(1) + " family" : s;
      map.set(s, label); if (hits.length > 1) notes.push({ from: s, to: label, why: `kept as a family: ${hits.join(", ")} share that name` });
      continue;
    }
    map.set(s, s);
  }
  return { map, notes };
}
function sameDonors(gifts) {
  const parent = new Map(), find = k => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
  const add = k => { if (!parent.has(k)) parent.set(k, k); }, union = (a, b) => { add(a); add(b); const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); return ra; };
  const phoneKey = g => { const d = g.phone.replace(/\D/g, ""), t = g.us ? d.slice(-10) : d; return t.length >= 10 && !/^(\d)\1+$/.test(t) ? "p:" + t : ""; };
  // 1. the same email or the same phone number is the same donor (a household shares one), except an
  // email or phone the office typed in for other people's cash and check sales: the school's own
  // addresses, or one used under three or more different last names
  const lastsOf = new Map();
  gifts.forEach(g => { const l = (nameKey(g.name).split(" ").pop() || ""); if (!l) return; for (const k of [g.email && "e:" + g.email, phoneKey(g)].filter(Boolean)) { if (!lastsOf.has(k)) lastsOf.set(k, new Set()); lastsOf.get(k).add(l); } });
  const entry = k => /@tgatexas\.org$/.test(k) || (lastsOf.get(k) || new Set()).size >= 3;
  gifts.forEach((g, i) => { const n = "g:" + i; add(n); for (const k of [g.email && "e:" + g.email, phoneKey(g)].filter(Boolean)) if (!entry(k)) union(n, k); });
  // 2. the same full name is the same donor too, unless the two live in different cities
  const cityOf = g => g.city.toLowerCase().replace(/[^a-z]/g, "");
  const where = new Map(), contacts = new Set();
  gifts.forEach((g, i) => {
    const r = find("g:" + i);
    if (g.city) { if (!where.has(r)) where.set(r, new Set()); where.get(r).add(cityOf(g)); }
    if (g.email || phoneKey(g)) contacts.add(r);
  });
  const byName = new Map();
  gifts.forEach((g, i) => { const k = nameKey(g.name); if (!k) return; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(i); });
  const review = [];
  for (const [, idx] of byName) {
    for (const i of idx) {
      const ra = find("g:" + idx[0]), rb = find("g:" + i); if (ra === rb) continue;
      const ca = where.get(ra), cb = where.get(rb);
      if (ca && cb && ![...ca].some(c => cb.has(c))) { // two people with one name
        if (!review.some(r => r.kind === "apart" && r.key === idx[0])) review.push({ kind: "apart", key: idx[0], ga: gifts[idx[0]], gb: gifts[i], why: `same name, different cities (${gifts[idx[0]].city || [...ca][0]} and ${gifts[i].city})` });
        continue;
      }
      const both = contacts.has(ra) && contacts.has(rb);
      const r = union(ra, rb), other = r === ra ? rb : ra;
      if (ca || cb) where.set(r, new Set([...(ca || []), ...(cb || [])]));
      if (contacts.has(other)) contacts.add(r);
      if (both) review.push({ kind: "merged", ga: gifts[idx[0]], gb: gifts[i], why: "same name under a different email or phone; counted as one donor" });
    }
  }
  return { groups: gifts.map((g, i) => find("g:" + i)), review };
}
// names close enough that someone should look: "Avigail" and "Avigayil Cohen", or "Rivka Cohen" and "Moshe and Rivka Cohen"
function lookAlikes(people, review) { // close first names now wait on the Families tab (families())
  const out = [], seen = new Set();
  for (const r of review) { if (!r.a || !r.b) continue; const k = r.kind + [r.a.id, r.b.id].sort().join("|"); if (seen.has(k)) continue; seen.add(k); out.push(r); }
  return out;
}
/* ---------- Families ----------
   One family counts as one giver (Aaron, Dec 9): when a husband gave last year and his wife
   gave this year, the family is in this year, and he isn't on anyone's call list.
   Gifts are first joined into people (sameDonors), then people into families:
   - on their own when they share an email or phone (already one person), or when a gift's own
     name or display name names the couple ("Moshe & Rivka Cohen"), or TGA's QuickBooks lists
     the couple, and each first name matches exactly one person with that last name;
   - for a person to confirm on the Families tab, on closer calls: a first name spelled close to
     the couple's, two people with one last name giving through a student with that name, the
     same street address, or first names a letter apart.
   What a person decides on the Families tab (same family, not the same) is shared by every
   organizer desk and always wins over the rules. */
const FIRSTS = [["dovid", "david"], ["moshe", "moses"], ["yosef", "joseph"], ["yossi", "yosef"], ["avi", "avraham"], ["avrohom", "avraham"], ["avrum", "avraham"],
  ["shmuel", "samuel"], ["yaakov", "jacob"], ["yankel", "yaakov"], ["yitzchak", "isaac"], ["binyomin", "benjamin"], ["binyamin", "benjamin"], ["dov", "dovid"],
  ["rivky", "rivka"], ["rivki", "rivka"], ["sara", "sarah"], ["suri", "sarah"], ["esti", "esther"], ["estie", "esther"], ["miri", "miriam"], ["chavi", "chava"],
  ["malky", "malka"], ["malkie", "malka"], ["tzippy", "tzipora"], ["tzippy", "tziporah"], ["shoshi", "shoshana"], ["chani", "chana"], ["channie", "chana"],
  ["devora", "devorah"], ["dvora", "devorah"], ["leah", "lea"], ["shaindy", "shaindel"], ["faigy", "faige"], ["frumie", "frumet"], ["elisheva", "sheva"]];
const firstClose = (a, b) => !!a && !!b && a !== b && (FIRSTS.some(([x, y]) => (a === x && b === y) || (a === y && b === x)) || NICK.some(([x, y]) => (a === x && b === y) || (a === y && b === x))
  || (a.length >= 4 && b.length >= 4 && (editOne(a, b) || swapped(a, b))));
const COUPLE = /\s*(?:&|\+|\band\b)\s*/i;
const nameWords = s => String(s || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(t => t && !TITLES.has(t));
// "Moshe & Rivka Cohen", "Cohen, Moshe & Rivka", "Moshe and Rivka" (+ a last name hint) -> { last, a: [first], b: [first] }
function coupleOf(text, lastHint) {
  const s = clean(text).replace(/\([^)]*\)/g, " ");
  if (!COUPLE.test(s) || /famil|kids|children|grand|zaid|bubb|nana|savta|saba|staff|class/i.test(s)) return null;
  let last = "", parts;
  if (s.includes(",")) { const i = s.indexOf(","); last = s.slice(0, i); parts = s.slice(i + 1).split(COUPLE); } else parts = s.split(COUPLE);
  if (parts.length !== 2) return null;
  const w = parts.map(nameWords);
  if (!w[0].length || !w[1].length) return null;
  if (last) last = nameWords(last).pop() || "";
  else if (w[1].length >= 2) last = w[1].pop();
  else last = (nameWords(lastHint).pop() || "");
  if (!last || w[0].length > 2 || w[1].length > 2) return null;
  return { last, a: [w[0][0]], b: [w[1][0]] };
}
function families(gifts, groups, opts = {}) {
  const P = new Map(), order = [];
  const phoneK = g => { const d = g.phone.replace(/\D/g, ""), t = g.us ? d.slice(-10) : d; return t.length >= 10 && !/^(\d)\1+$/.test(t) ? "p:" + t : ""; };
  gifts.forEach((g, i) => {
    const id = groups[i];
    let p = P.get(id);
    if (!p) { P.set(id, p = { id, gifts: [], nameN: new Map(), keys: new Set(), lasts: new Set(), firsts: new Set(), students: new Set(), addrs: new Set(), claims: [] }); order.push(p); }
    p.gifts.push(g);
    if (g.email) p.keys.add("e:" + g.email);
    const pk = phoneK(g); if (pk) p.keys.add(pk);
    const nk = nameKey(g.name);
    if (nk) { p.keys.add("n:" + nk); p.nameN.set(g.name, (p.nameN.get(g.name) || 0) + 1); }
    if (g.student) p.students.add(g.student);
    if (g.address) { const a = g.address.toLowerCase().replace(/[^a-z0-9]/g, ""); if (/\d/.test(a) && a.length >= 6) p.addrs.add(a + "|" + (g.zip || "").slice(0, 5)); }
    const own = coupleOf(g.name, g.last);
    if (own) { p.claims.push({ ...own, src: "name", label: g.name, owner: true }); p.lasts.add(own.last); p.firsts.add(own.a[0]); p.firsts.add(own.b[0]); }
    else if (nk) { const w = nk.split(" "); p.lasts.add(w[w.length - 1]); p.firsts.add(w[0]); }
    const disp = g.display && coupleOf(g.display, g.last);
    if (disp) p.claims.push({ ...disp, src: "display", label: g.display });
  });
  for (const p of order) {
    const nb = [...p.nameN].sort((a, b) => b[1] - a[1])[0];
    p.name = nb ? nb[0] : (p.gifts[0].name || "(no name)");
    p.total = sum(p.gifts, g => g.amt);
  }
  const byLast = new Map();
  for (const p of order) for (const l of p.lasts) { if (!byLast.has(l)) byLast.set(l, []); byLast.get(l).push(p); }
  // union-find over people
  const up = new Map(order.map(p => [p.id, p.id])), find = k => { while (up.get(k) !== k) { up.set(k, up.get(up.get(k))); k = up.get(k); } return k; };
  const pairKey = (a, b) => a < b ? a + "|" + b : b + "|" + a;
  // decisions: the newest one for a pair wins
  const keyIx = new Map();
  for (const p of order) for (const k of p.keys) { if (!keyIx.has(k)) keyIx.set(k, new Set()); keyIx.get(k).add(p.id); }
  // a stable handle for a person: a key only they have (an email first), or two keys together ("n:...&e:...")
  const resolve = k => { let hit = null; for (const part of String(k).split("&")) { const s = keyIx.get(part); if (!s) return null; hit = hit ? new Set([...hit].filter(x => s.has(x))) : new Set(s); } return hit && hit.size === 1 ? [...hit][0] : null; };
  const rank = k => k.startsWith("e:") ? 0 : k.startsWith("p:") ? 1 : 2;
  for (const p of order) {
    const ks = [...p.keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    p.key = ks.find(k => keyIx.get(k).size === 1) || ks.flatMap(a => ks.filter(b => b > a).map(b => a + "&" + b)).find(k => resolve(k) === p.id) || "x:" + p.id;
  }
  const dec = new Map();
  for (const d of [...(opts.decisions || [])].sort((x, y) => String(x.at).localeCompare(String(y.at)))) {
    const a = resolve(d.a), b = resolve(d.b); if (!a || !b || a === b) continue;
    if (d.v === "clear") dec.delete(pairKey(a, b)); else dec.set(pairKey(a, b), { ...d, ia: a, ib: b });
  }
  const apart = k => dec.get(k) && dec.get(k).v === "apart";
  const edges = [], sugg = [];
  const link = (a, b, why, src) => { if (a.id === b.id) return; const k = pairKey(a.id, b.id); if (apart(k)) return; edges.push({ a, b, why, src }); };
  const suggest = (a, b, why) => { if (a.id === b.id) return; sugg.push({ a, b, why }); };
  // couples named on a gift or in QuickBooks
  const claims = [];
  for (const p of order) for (const c of p.claims) claims.push({ ...c, from: p });
  for (const c of opts.qb || []) claims.push({ last: c.last, a: c.a, b: c.b, src: "qb", label: c.label });
  const whyOf = c => c.src === "qb" ? `TGA's QuickBooks lists them together as "${c.label}"` : c.src === "name" ? `a gift was given as "${c.label}"` : `a gift was signed "${c.label}"`;
  for (const c of claims) {
    const L = byLast.get(c.last) || [];
    const side = alts => ({ exact: L.filter(p => alts.some(f => p.firsts.has(f))), close: L.filter(p => !alts.some(f => p.firsts.has(f)) && alts.some(f => [...p.firsts].some(x => firstClose(f, x)))) });
    const isCouple = p => p.claims.some(x => x.owner);
    const A = side(c.a), B = side(c.b);
    // someone who gave as a couple with a different partner isn't this couple ("Dan & Leah" is not "Sam & Leah")
    const fits = q => { const own = q.claims.filter(x => x.owner && x.last === c.last); if (!own.length || q === c.from) return true; const has = (xs, ys) => xs.some(f => ys.includes(f)); return own.some(x => (has(x.a, c.a) && has(x.b, c.b)) || (has(x.a, c.b) && has(x.b, c.a))); };
    for (const S of [A, B]) { S.exact = S.exact.filter(fits); S.close = S.close.filter(fits); }
    const anchor = [];
    if (c.from && c.src === "name") anchor.push(c.from);
    else if (c.from && c.from.lasts.has(c.last)) { /* signer is one of the two: found through the name match below */ }
    else if (c.from && [...c.from.firsts].some(f => c.a.includes(f) || c.b.includes(f))) {
      // signed with a married name the gift's own name doesn't carry ("Leah + Sam Cohen" from Leah Katz): a close call
      for (const q of [...A.exact, ...B.exact]) if (q !== c.from) suggest(c.from, q, whyOf(c) + ", under another last name");
    }
    const sure = [...new Set([...anchor, ...A.exact, ...B.exact])];
    if (A.exact.filter(p => !isCouple(p)).length > 1 || B.exact.filter(p => !isCouple(p)).length > 1) { // two people fit one name: let a person decide
      const pool = [...new Set([...anchor, ...A.exact, ...B.exact])];
      for (let i = 1; i < pool.length; i++) suggest(pool[0], pool[i], whyOf(c) + ", and more than one person fits a name");
    } else for (let i = 1; i < sure.length; i++) link(sure[0], sure[i], whyOf(c), c.src);
    const hub = sure[0];
    if (hub) for (const q of [...A.close, ...B.close]) if (!sure.includes(q)) suggest(hub, q, whyOf(c) + `, with "${q.name}" spelled differently`);
  }
  // two people with one last name giving through a student with that name: likely her parents
  const thru = new Map();
  for (const p of order) for (const s of p.students) { const w = studentKey(s).split(" "), l = w[w.length - 1]; if (p.lasts.has(l)) { if (!thru.has(s)) thru.set(s, []); thru.get(s).push(p); } }
  // only when they never gave in the same campaign: that is the husband-one-year, wife-the-next case
  const campsOf = p => new Set(p.gifts.map(g => g.camp));
  for (const [s, list] of thru) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const ca = campsOf(list[i]); if ([...campsOf(list[j])].some(c => ca.has(c))) continue;
    suggest(list[i], list[j], `both gave through ${s} and share her last name, in different years`);
  }
  // the same street address
  const byAddr = new Map();
  for (const p of order) for (const a of p.addrs) { if (!byAddr.has(a)) byAddr.set(a, []); byAddr.get(a).push(p); }
  for (const [, list] of byAddr) { // an address under three last names or more is an office or a building, not a clue
    if (new Set(list.flatMap(p => [...p.lasts])).size >= 3) continue;
    for (let i = 1; i < list.length; i++) suggest(list[0], list[i], "the same street address");
  }
  // one last name, first names a letter or a nickname apart
  for (const [, list] of byLast) {
    if (list.length > 80) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const fa = [...list[i].firsts], fb = [...list[j].firsts];
      if (fa.some(x => fb.some(y => firstClose(x, y)))) suggest(list[i], list[j], `first names close (${list[i].name} and ${list[j].name}); the same person or family?`);
    }
  }
  // decisions a person made
  const byId = new Map(order.map(p => [p.id, p]));
  for (const d of dec.values()) if (d.v === "same") edges.push({ a: byId.get(d.ia), b: byId.get(d.ib), why: "confirmed on the Families tab", src: "you" });
  for (const e of edges) { const ra = find(e.a.id), rb = find(e.b.id); if (ra !== rb) up.set(rb, ra); }
  // what's left to confirm, one line per pair of families
  const pend = new Map();
  for (const s of sugg) {
    const ra = find(s.a.id), rb = find(s.b.id); if (ra === rb || apart(pairKey(s.a.id, s.b.id))) continue;
    const k = pairKey(ra, rb), e = pend.get(k) || { a: s.a, b: s.b, ra, rb, why: [] };
    if (!e.why.includes(s.why)) e.why.push(s.why);
    pend.set(k, e);
  }
  const famOf = new Map(order.map(p => [p.id, find(p.id)]));
  const members = new Map();
  for (const p of order) { const r = famOf.get(p.id); if (!members.has(r)) members.set(r, []); members.get(r).push(p); }
  for (const m of members.values()) m.sort((a, b) => b.total - a.total);
  const why = new Map();
  for (const e of edges) { const r = famOf.get(e.a.id); if (!why.has(r)) why.set(r, []); why.get(r).push(e); }
  const kept = [...dec.values()].filter(d => d.v === "apart").map(d => ({ ...d, pa: byId.get(d.ia), pb: byId.get(d.ib) }));
  return { famOf, members, why, pending: [...pend.values()], kept, persons: order, byId };
}
// "Moshe & Rivka Cohen", or the names side by side when the last names differ
function familyLabel(ms) {
  if (ms.length === 1) return ms[0].name;
  const own = ms.find(m => m.claims.some(c => c.owner));
  const parts = ms.map(m => { const w = clean(m.name).split(" "); return { first: w.slice(0, -1).join(" ") || m.name, last: w.length > 1 ? w[w.length - 1] : "" }; });
  const lasts = new Set(parts.map(x => x.last.toLowerCase()));
  if (own && ms.length === 2) return own.name;
  if (lasts.size === 1 && parts[0].last) {
    if (ms.length === 2) return `${parts[0].first} & ${parts[1].first} ${parts[0].last}`;
    return `${parts[0].last} family (${parts.map(x => x.first).join(", ")})`;
  }
  return ms.map(m => m.name).join(" & ");
}
// the current student most likely to reach a past donor: recent, larger giving through a student who is selling now
function ownerFor(p, cur, active) {
  let best = null, score = 0;
  for (const [s, t] of p.thru) {
    if (!active.has(s)) continue;
    let v = 0; for (const [c, amt] of t.camps) if (c.i < cur.i) v += (amt + 18) * Math.pow(0.6, Math.max(0, cur.i - c.i - 1)) * (c.kind === cur.kind ? 1.5 : 1);
    if (v > score) { score = v; best = s; }
  }
  return best;
}
function activeStudents(cur) { return new Set(cur.gifts.map(g => g.student).filter(Boolean)); }
function thruText(p, cur, active) {
  return [...p.thru].filter(([, t]) => [...t.camps.keys()].some(c => c.i < cur.i))
    .sort((a, b) => b[1].amt - a[1].amt)
    .map(([s, t]) => `${s} ${[...t.camps.keys()].filter(c => c.i < cur.i).sort((x, y) => y.i - x.i).map(short).join(" ")}${active.has(s) ? "" : " (not selling now)"}`).join(" · ");
}

function anchorDay(c) {
  if (c.kind === "raffle" && FIRST_NIGHT[c.year]) return FIRST_NIGHT[c.year];
  const per = new Map(); for (const g of c.gifts) if (g.day) per.set(g.day, (per.get(g.day) || 0) + g.amt);
  let best = null, v = -1; for (const [d, a] of per) if (a > v) { v = a; best = d; }
  return best;
}
function launchDay(c) { // first day with three gifts or more
  const per = new Map(); for (const g of c.gifts) if (g.day) per.set(g.day, (per.get(g.day) || 0) + 1);
  return [...per.keys()].sort().find(d => per.get(d) >= 3) || c.first;
}
function series(c, anchor) { // cumulative $ by day, offset from the anchor day
  const a = dayNum(anchor), per = new Map();
  for (const g of c.gifts) if (g.day) { const k = dayNum(g.day) - a; per.set(k, (per.get(k) || 0) + g.amt); }
  const ks = [...per.keys()].sort((x, y) => x - y); if (!ks.length) return { pts: [], at: () => 0, total: 0 };
  let cum = 0; const pts = [];
  for (let k = ks[0]; k <= ks[ks.length - 1]; k++) { cum += per.get(k) || 0; pts.push({ k, cum, day: per.get(k) || 0 }); }
  const at = k => { let v = 0; for (const p of pts) { if (p.k <= k) v = p.cum; else break; } return v; };
  return { pts, at, total: cum, from: ks[0], to: ks[ks.length - 1] };
}
function todayHouston() { return chicago(Date.now()).day; }

const LADDER = [[500, "10 in each", "$500"], [360, "5 in each", "$360"], [250, "2 in each", "$250"], [180, "1 in each", "$180"], [150, "Gold package", "$150"], [100, "Silver package", "$100"], [50, "a Gold prize", "$50"], [36, "a Silver prize", "$36"]];
const rung = r => `${r[1]} (${r[2]})`;
function suggestAsk(prevAmt, curAmt, seg) {
  if (seg === "upgrade") return `Match last time, ${money(prevAmt)}`;
  if (curAmt) { // already in: the next package up from what they have
    const next = [...LADDER].reverse().find(([p]) => p > curAmt && p >= 100);
    return next ? `Top up to ${rung(next)}` : "Thank them";
  }
  const i = LADDER.findIndex(([p]) => prevAmt >= p);
  if (i < 0) return rung(LADDER[LADDER.length - 1]);
  const up = i > 0 && prevAmt >= LADDER[i][0] * 1.15 ? LADDER[i - 1] : null;
  return up ? `${rung(LADDER[i])} or ${rung(up)}` : rung(LADDER[i]);
}

/* ---------- Device copy, encrypted with a key that opens only after sign-in ---------- */
function signingKeyBytes() { try { const v = sessionStorage.getItem("tga-raffle:key"); return v ? unb64(JSON.parse(v)) : null; } catch { return null; } }
let DEV_KEY = null;
async function deviceKey() {
  if (DEV_KEY) return DEV_KEY;
  const raw = signingKeyBytes(); if (!raw) throw new Error("locked");
  const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  return DEV_KEY = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc("tga-analysis"), info: enc("device-copy-v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function gzip(text) {
  if (!window.CompressionStream) return { z: false, data: enc(text) };
  return { z: true, data: new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()) };
}
async function gunzip(bytes, z) {
  if (!z) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}
async function seal(obj) {
  const { z, data } = await gzip(JSON.stringify(obj)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await deviceKey(), data);
  return { v: 1, z, iv: b64(iv), ct: b64(ct) };
}
async function unseal(box) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, await deviceKey(), unb64(box.ct));
  return JSON.parse(await gunzip(new Uint8Array(plain), box.z));
}
function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open("tga-analysis", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function idbGet(k) { try { const db = await idb(); return await new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } catch { return null; } }
async function idbSet(k, v) { try { const db = await idb(); return await new Promise((res, rej) => { const tx = db.transaction("kv", "readwrite"); v === undefined ? tx.objectStore("kv").delete(k) : tx.objectStore("kv").put(v, k); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); }); } catch { return false; } }

// the data pack on the site, sealed to the organizer key (see scripts/pack-analysis.mjs)
async function openPack() {
  let pack;
  try { const r = await fetch("data/analysis.pack?ts=" + Date.now(), { cache: "no-store" }); if (!r.ok) return null; pack = await r.json(); } catch { return null; }
  const raw = signingKeyBytes(); if (!raw || !pack || !pack.epk) return null;
  try {
    const priv = await crypto.subtle.importKey("pkcs8", raw, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const epk = await crypto.subtle.importKey("jwk", pack.epk, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: epk }, priv, 256);
    const hk = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
    const aes = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: unb64(pack.salt), info: enc("tga-analysis-pack-v1") }, hk, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(pack.iv) }, aes, unb64(pack.ct));
    const data = JSON.parse(await gunzip(new Uint8Array(plain), pack.z !== false));
    return { built: pack.built || data.built || "", tables: data.tables || [], qb: data.qb || [] };
  } catch { return null; }
}

/* ---------- State ---------- */
const ST = {
  ctx: null, root: null, tab: "today", tables: [], pack: null, packTried: false, model: null, dirty: true,
  marks: {}, cmp: null, cur: null, align: "night",
  contact: { seg: "students", q: "", student: "", need: "any", hideDone: true, show: 150, sort: "score" },
  loaded: false,
};
function liveTable() {
  const L = ST.ctx && ST.ctx.live && ST.ctx.live();
  if (!L || !L.rows || !L.rows.length) return null;
  const t = trimTable([L.header, ...L.rows], "Draw desk: " + (L.name || "raffle file"));
  return t;
}
function model() {
  if (ST.model && !ST.dirty) return ST.model;
  const tables = [...(ST.pack ? ST.pack.tables.map(t => ({ ...t, name: "Site data pack: " + t.name })) : []), ...ST.tables];
  // raffles only (Aaron, Dec 2): spring campaign files stay saved but are left out of every view
  ST.model = build(raffleTables(tables), liveTable(), { qb: ST.pack ? ST.pack.qb : [], decisions: FAM.decs }); ST.dirty = false;
  const M = ST.model, raffles = M.camps.filter(c => c.kind === "raffle" && !c.summary);
  if (!ST.cur || !M.campByKey.has(ST.cur)) ST.cur = (raffles[raffles.length - 1] || M.camps[M.camps.length - 1] || {}).key || null;
  const cur = M.campByKey.get(ST.cur);
  if (!ST.cmp || !M.campByKey.has(ST.cmp) || ST.cmp === ST.cur) {
    const same = M.camps.filter(c => cur && c.kind === cur.kind && c.i < cur.i && !c.summary);
    ST.cmp = (same[same.length - 1] || M.camps.filter(c => cur && c.i < cur.i).pop() || {}).key || null;
  }
  return M;
}
async function saveTables() {
  try { await idbSet("tables", await seal(ST.tables)); return true; } catch { return false; }
}
async function saveMarks() { try { await idbSet("marks", await seal(ST.marks)); } catch {} }
/* ---------- Family decisions, shared between organizer desks ----------
   A "same family" or "not the same" choice on the Families tab goes out as a signed
   message on the desk's ntfy topic, its contents sealed to the organizer key (so the
   public topic and the public repo carry no names). scripts/sync.mjs keeps every one
   in data/families.log, and each desk reads that log plus the topic. */
const FAM = { decs: [], seen: new Set(), queue: [], started: false };
const CFG_A = (() => { try { return JSON.parse(document.getElementById("raffle-config").textContent); } catch { return null; } })();
let FAM_KEYS = null;
async function famKeys() {
  if (FAM_KEYS) return FAM_KEYS;
  const raw = signingKeyBytes(); if (!raw || !CFG_A) throw new Error("locked");
  const pubXY = { kty: "EC", crv: "P-256", x: CFG_A.pub.x, y: CFG_A.pub.y, ext: true };
  return FAM_KEYS = {
    sign: await crypto.subtle.importKey("pkcs8", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]),
    open: await crypto.subtle.importKey("pkcs8", raw, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]),
    verify: await crypto.subtle.importKey("jwk", pubXY, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]),
    to: await crypto.subtle.importKey("jwk", pubXY, { name: "ECDH", namedCurve: "P-256" }, false, []),
  };
}
const FAM_INFO = "tga-family-decisions-v1";
async function boxKey(bits, salt) {
  const hk = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: enc(FAM_INFO) }, hk, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function sealToOrganizer(obj) {
  const K = await famKeys();
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: K.to }, eph.privateKey, 256);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await boxKey(bits, salt), enc(JSON.stringify(obj)));
  const e = await crypto.subtle.exportKey("jwk", eph.publicKey);
  return { x: e.x, y: e.y, s: b64(salt), iv: b64(iv), ct: b64(ct) };
}
async function openBox(box) {
  const K = await famKeys();
  const epk = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: box.x, y: box.y, ext: true }, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: epk }, K.open, 256);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, await boxKey(bits, unb64(box.s)), unb64(box.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}
const decId = d => [d.a, d.b, d.v, d.at].join("|");
function famAdd(list) {
  const have = new Set(FAM.decs.map(decId)); let n = 0;
  for (const d of list || []) if (d && d.a && d.b && /^(same|apart|clear)$/.test(d.v) && d.at && !have.has(decId(d))) { FAM.decs.push({ a: d.a, b: d.b, v: d.v, at: d.at }); have.add(decId(d)); n++; }
  return n;
}
// one signed line: signature, newline, {"kind":"fam","box":...}
async function famRead(body) {
  if (typeof body !== "string" || FAM.seen.has(body)) return 0;
  const i = body.indexOf("\n"); if (i < 1) return 0;
  try {
    const K = await famKeys(), text = body.slice(i + 1);
    if (!text.includes('"kind":"fam"')) return 0;
    if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, K.verify, unb64(body.slice(0, i)), enc(text))) return 0;
    const m = JSON.parse(text); if (m.kind !== "fam" || !m.box) return 0;
    FAM.seen.add(body);
    const inner = await openBox(m.box);
    return famAdd((inner.pairs || []).map(x => ({ ...x, at: x.at || inner.at })));
  } catch { return 0; }
}
// the desk's shared Drive store, once it's connected: one record holding every choice, merged on each save
const FAM_STORE_KEY = "analysis/families";
const famStore = () => { try { return window.TGAStore && window.TGAStore.ready() ? window.TGAStore : null; } catch { return null; } };
async function famStoreSync() {
  const S = famStore(); if (!S) return 0;
  let added = 0; FAM.storeOk = false;
  try {
    for (let tries = 0; tries < 4; tries++) {
      const got = await S.get(FAM_STORE_KEY);
      const theirs = got && got.value && Array.isArray(got.value.decs) ? got.value.decs : [];
      added += famAdd(theirs);
      const have = new Set(theirs.map(decId));
      if (FAM.decs.every(d => have.has(decId(d)))) { FAM.storeOk = true; return added; } // the store has all of ours
      const r = await S.put(FAM_STORE_KEY, { decs: FAM.decs }, got ? got.rev : undefined);
      if (r && r.ok) { FAM.storeOk = true; return added; }
      if (!r || r.code !== "conflict") break;
    }
  } catch {}
  return added;
}
async function famSaveLocal() { try { await idbSet("famdec", await seal({ decs: FAM.decs, queue: FAM.queue })); } catch {} }
const famTopic = () => CFG_A ? "https://ntfy.sh/" + CFG_A.topic : null;
async function famFlush() {
  const url = famTopic(); if (!url || !FAM.queue.length) return;
  const left = [];
  for (const body of FAM.queue) { try { const r = await fetch(url, { method: "POST", body }); if (!r.ok) left.push(body); } catch { left.push(body); } }
  FAM.queue = left; await famSaveLocal();
}
// load what this device has, then what the other desks decided
async function famStart() {
  if (FAM.started) return; FAM.started = true;
  try { const v = await idbGet("famdec"); if (v) { const o = await unseal(v); famAdd(o.decs); FAM.queue = o.queue || []; } } catch {}
  let n = 0;
  const logUrl = CFG_A && CFG_A.stateUrl ? CFG_A.stateUrl.replace(/state\.json$/, "data/families.log") : null;
  if (logUrl) try { const r = await fetch(logUrl + "?t=" + Date.now(), { cache: "no-store" }); if (r.ok) for (const line of (await r.text()).split("\n")) if (line.trim()) n += await famRead(line.trim().replace("\\n", "\n")); } catch {}
  const url = famTopic();
  if (url) try { const r = await fetch(`${url}/json?poll=1&since=all`, { cache: "no-store" }); if (r.ok) for (const line of (await r.text()).split("\n")) { try { const m = JSON.parse(line); if (m.event === "message") n += await famRead(m.message); } catch {} } } catch {}
  famFlush();
  n += await famStoreSync();
  if (n) { await famSaveLocal(); ST.dirty = true; render(); }
}
// record choices here at once, then send them to the other desks
async function famDecide(pairs, v, note) {
  const at = new Date().toISOString(), list = pairs.filter(([a, b]) => a && b && a !== b).map(([a, b]) => ({ a, b, v, at }));
  if (!list.length) return;
  famAdd(list); ST.dirty = true;
  let sent = true;
  try {
    const K = await famKeys();
    for (let i = 0; i < list.length;) {
      let j = Math.min(list.length, i + 12), body;
      for (;;) {
        const text = JSON.stringify({ kind: "fam", box: await sealToOrganizer({ at, pairs: list.slice(i, j).map(({ a, b, v }) => ({ a, b, v })) }) });
        body = b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, K.sign, enc(text))) + "\n" + text;
        if (enc(body).length <= 3900 || j - i === 1) break;
        j = i + Math.max(1, Math.floor((j - i) / 2));
      }
      FAM.seen.add(body); FAM.queue.push(body); i = j;
    }
    await famFlush();
    sent = !FAM.queue.length;
  } catch { sent = false; }
  if (famStore()) { await famStoreSync(); sent = sent || FAM.storeOk; }
  await famSaveLocal();
  toast((note || "Saved.") + (sent ? " Every organizer desk gets it." : " Saved on this device; it goes to the other desks once the connection is back."));
  render();
}
async function loadDevice() {
  try { const t = await idbGet("tables"); if (t) ST.tables = await unseal(t); } catch { ST.tables = []; }
  try { const m = await idbGet("marks"); if (m) ST.marks = await unseal(m); } catch { ST.marks = {}; }
}

/* ---------- Reading files the organizer drops in ---------- */
// a file holding this year's raffle also goes to the Draw desk, so one upload feeds the drawing and the analysis
function holdsThisRaffle(t) {
  const live = liveTable(), liveCamps = live ? new Set(giftsFrom(live, 0).map(g => g.camp)) : null;
  const year = +todayHouston().slice(0, 4), gifts = giftsFrom(t, 0);
  const camps = new Set(gifts.map(g => g.camp));
  for (const c of camps) {
    if (liveCamps && liveCamps.has(c)) return true;
    const days = gifts.filter(g => g.camp === c && g.day).map(g => g.day).sort();
    const info = campInfo(c, days.length ? +days[0].slice(0, 4) : 0);
    if (info.kind === "raffle" && info.year >= year && days.length) return true;
  }
  return false;
}
async function readFiles(files, opt = {}) {
  if (!window.XLSX) { toast("The spreadsheet reader didn't load. Check the connection and reload the page."); return; }
  let added = 0, skipped = [], toDesk = null;
  for (const f of files) {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array", raw: true, cellDates: false });
      let got = 0;
      for (const sn of wb.SheetNames) {
        const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: "", raw: true, blankrows: false });
        const t = trimTable(aoa, wb.SheetNames.length > 1 ? `${f.name} (${sn})` : f.name);
        if (t) { t.id = `${f.name}|${sn}|${f.size}`; t.added = new Date().toISOString(); ST.tables = ST.tables.filter(x => x.id !== t.id); ST.tables.push(t); got++; if (!toDesk && holdsThisRaffle(t)) toDesk = f; }
      }
      if (got) added += got; else skipped.push(f.name);
    } catch { skipped.push(f.name); }
  }
  ST.dirty = true;
  const saved = added ? await saveTables() : true;
  let desk = false;
  if (toDesk && ST.ctx && ST.ctx.loadRaffle) { try { await ST.ctx.loadRaffle(toDesk); desk = true; } catch {} }
  if (added || !opt.quiet) toast((added ? `Added ${added} ${added === 1 ? "sheet" : "sheets"} of donations to the analysis${saved ? ", saved on this device" : " (couldn't save on this device; they stay until you sign out)"}.` + (skipped.length ? ` Skipped ${skipped.join(", ")}: no donation list found.` : "")
    : `No donation list found in ${skipped.join(", ")}. Use a CauseMatch donations export (.csv or .xlsx).`) + (desk ? ` ${toDesk.name} is on the Draw desk too.` : ""));
  render();
  return { added, desk };
}

/* ---------- UI ---------- */
const toast = msg => ST.ctx && ST.ctx.toast ? ST.ctx.toast(msg) : console.log(msg);
const TABS = [["today", "How we're doing"], ["opps", "Opportunities"], ["contact", "Who to contact"], ["lists", "Student lists"], ["prizes", "Prizes and packages"], ["students", "Students"], ["history", "All campaigns"], ["families", "Families"], ["data", "Data"]];

function shell() {
  ST.root.replaceChildren(
    el("div", { class: "step-head" },
      el("div", { class: "lab" }, el("h2", { text: "Campaign analysis" })),
      el("span", { class: "muted small", id: "anaWhat" }),
      ),
    el("div", { class: "ana-tabs", role: "tablist", id: "anaTabs" }, TABS.map(([k, label]) =>
      el("button", { type: "button", role: "tab", class: "ana-tab", "aria-selected": String(ST.tab === k), "data-k": k, text: label, onclick: () => { ST.tab = k; try { sessionStorage.setItem("tga-raffle:anaTab", k); } catch {} render(); } }))),
    el("div", { id: "anaBody", class: "ana-body" }));
}
function picker() {
  const M = model(), opts = c => el("option", { value: c.key, text: c.label + (c.summary ? " (totals only)" : "") });
  const cur = el("select", { "aria-label": "Campaign to look at", onchange: e => { ST.cur = e.target.value; ST.cmp = null; ST.dirty = true; render(); } }, M.camps.map(opts));
  const cmp = el("select", { "aria-label": "Compare with", onchange: e => { ST.cmp = e.target.value; render(); } }, M.camps.map(opts));
  cur.value = ST.cur || ""; cmp.value = ST.cmp || "";
  return el("div", { class: "row ana-pick" }, el("label", { class: "small muted", text: "Looking at" }), cur, el("label", { class: "small muted", text: "compared with" }), cmp);
}
function stat(value, label, cls) { return el("div", { class: "stat" + (cls ? " " + cls : "") }, el("b", { text: value }), el("span", { text: label })); }
function table(headers, rows, opts = {}) {
  return el("div", { class: "table-wrap scroll" + (opts.tall ? " ana-tall" : "") }, el("table", null,
    el("thead", null, el("tr", null, headers.map(h => el("th", { class: /^[$#%]|^\d{4} (that|total)|^(Raised|Gifts|Donors|Avg|Median|Orders|Tickets|Share|Last|This|Came|New|Total|Left|Students selling|Ahead)/.test(h) ? "r" : null, text: h })))),
    el("tbody", null, rows)));
}
const td = (v, r) => el("td", { class: r ? "r" : null }, v);

function render() {
  if (!ST.root || !ST.loaded) return;
  if (!$("anaBody")) shell();
  for (const b of ST.root.querySelectorAll(".ana-tab")) b.setAttribute("aria-selected", String(b.dataset.k === ST.tab));
  const M = model(), body = $("anaBody");
  const cur = M.campByKey.get(ST.cur);
  $("anaWhat").textContent = M.gifts.length ? `${num(M.gifts.length)} gifts from ${num(M.people.length)} donors across ${M.camps.length} ${M.camps.length === 1 ? "campaign" : "campaigns"}` : "";
  if (!M.gifts.length && ST.tab !== "data") { body.replaceChildren(empty()); return; }
  const fb = ST.root.querySelector('.ana-tab[data-k="families"]'), np = M.fam ? M.fam.pending.length : 0;
  if (fb) fb.textContent = np ? `Families (${np} to confirm)` : "Families";
  const views = { today: viewToday, opps: viewOpps, contact: viewContact, lists: viewLists, prizes: viewPrizes, students: viewStudents, history: viewHistory, families: viewFamilies, data: viewData };
  try { body.replaceChildren(...[].concat(views[ST.tab](M, cur))); }
  catch (err) { console.error(err); body.replaceChildren(el("div", { class: "notice bad", text: "Something in this view didn't work with the loaded files. The other views still do. Tell Claude what you clicked." })); }
}
function empty() {
  return el("div", { class: "notice", style: "display:grid;gap:8px" },
    el("strong", { text: "No campaign data yet" }),
    el("span", { text: "Load the raffle file on the Draw desk tab, and add past CauseMatch exports on the Data tab. Everything stays in this browser." }),
    el("div", { class: "row" }, el("button", { class: "btn primary", type: "button", text: "Go to Data", onclick: () => { ST.tab = "data"; render(); } })));
}

/* ----- How we're doing ----- */
function viewToday(M, cur) {
  if (!cur) return empty();
  const prev = M.campByKey.get(ST.cmp);
  const out = [picker()];
  if (cur.summary) { out.push(el("div", { class: "notice", text: "This campaign was loaded as totals per donor only, with no dates, so there's no day by day view. See All campaigns." })); return out; }
  const anchorOf = c => ST.align === "launch" ? launchDay(c) : anchorDay(c);
  const aC = anchorOf(cur), sC = series(cur, aC);
  const today = todayHouston(), endK = Math.min(dayNum(today), dayNum(cur.last)) - dayNum(aC);
  const ongoing = dayNum(today) - dayNum(cur.last) <= 3;
  const people = new Set(M.people.filter(p => p.by.has(cur)).map(p => p.id));
  const amts = cur.gifts.map(g => g.amt);
  const raised = sum(amts);
  let prevAt = null, sP = null, aP = null;
  if (prev && !prev.summary) { aP = anchorOf(prev); sP = series(prev, aP); prevAt = sP.at(ongoing ? endK : sP.to); }
  const lag = prevAt ? raised / prevAt - 1 : null;
  const anchorWord = ST.align === "launch" ? "launch" : cur.kind === "raffle" ? "the first night of Chanukah" : "the biggest day";
  out.push(el("div", { class: "row ana-align" },
    el("span", { class: "small muted", text: "Line up the years by" }),
    ...[["night", cur.kind === "raffle" ? "Chanukah's first night" : "the biggest day"], ["launch", "launch day"]].map(([k, l]) =>
      el("button", { type: "button", class: "btn small" + (ST.align === k ? " primary" : ""), text: l, onclick: () => { ST.align = k; render(); } }))));
  const returning = M.people.filter(p => people.has(p.id) && [...p.by.keys()].some(c => c.i < cur.i)).length;
  const fromPrev = prev ? M.people.filter(p => people.has(p.id) && p.by.has(prev)).length : 0;
  out.push(el("div", { class: "stats" },
    stat(money(raised), `raised${cur.live ? " so far" : ""}`),
    prevAt != null ? stat(money(prevAt), `${prev.label} at the same point`, lag < -0.05 ? "warn" : lag > 0.05 ? "new" : "") : null,
    prev ? stat(money(sum(prev.gifts, g => g.amt)), `${prev.label}, final`) : null,
    stat(num(cur.gifts.length), "gifts"),
    stat(num(people.size), "donors"),
    stat(money(raised / (cur.gifts.length || 1)), "average gift"),
    stat(`${num(returning)} of ${num(people.size)}`, "gave to an earlier campaign"),
    prev ? stat(num(fromPrev), `also gave to ${prev.label}`) : null));
  if (prevAt && ongoing && sP.total > prevAt) {
    const proj = raised * sP.total / prevAt;
    out.push(el("p", { class: "small muted", text: `If the rest of ${cur.label} goes the way ${prev.label} did from this point, it ends near ${money(proj)}. Days are lined up by ${anchorWord}. This is a rough guide, not a forecast.` }));
  }
  out.push(insights(M, cur, prev));
  out.push(el("h3", { text: "Money in, day by day" }), paceChart(sC, sP, cur, prev, aC, aP, ongoing ? endK : null));
  out.push(dayTable(M, cur, prev, aC, aP, sC.from, ongoing ? endK : sC.to, anchorWord));
  // the newest gifts
  const recent = [...cur.gifts].filter(g => g.t).sort((a, b) => b.t - a.t).slice(0, 12);
  if (recent.length) {
    out.push(el("h3", { text: "Newest gifts" }), table(["When", "Name", "Amount", "Picked", "Student"], recent.map(g => el("tr", null,
      td(new Date(g.t).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })), td(g.name + (g.private ? " (private)" : "")), td(money(g.amt), true),
      td(g.perks.map(p => (p.qty > 1 ? p.qty + " × " : "") + p.title).join(", ") || "–"), td(g.student || "–")))));
  }
  return out;
}
// tickets in one gift, any year: "N tickets in each" counts N per prize in the bundle, a single prize counts 1
function anyTickets(g) {
  let n = 0;
  for (const p of g.perks) {
    const m = p.title.match(/(\d+)\s*tickets?\s*in\s*each/i);
    n += (m ? +m[1] * (/gold|silver/i.test(p.title) ? 4 : 8) : 1) * (p.qty || 1);
  }
  return n;
}
// one row per day of the campaign: that day's numbers, running totals, and the comparison year on the same day
function dayRows(M, c, anchor, k0, k1) {
  const personOf = new Map(); for (const p of M.people) for (const g of p.gifts) personOf.set(g, p);
  const a = dayNum(anchor), per = new Map();
  for (const g of c.gifts) if (g.day) {
    const k = dayNum(g.day) - a, e = per.get(k) || { amt: 0, gifts: 0, tix: 0, donors: new Set(), students: new Set(), noStu: 0 };
    e.amt += g.amt; e.gifts++; e.tix += anyTickets(g);
    e.donors.add(personOf.get(g) || g); if (g.student) e.students.add(g.student); else e.noStu++;
    per.set(k, e);
  }
  const seen = new Set(), sellers = new Set(), rows = [];
  let cAmt = 0, cGifts = 0, cTix = 0;
  for (let k = k0; k <= k1; k++) {
    const e = per.get(k) || { amt: 0, gifts: 0, tix: 0, donors: new Set(), students: new Set(), noStu: 0 };
    let fresh = 0; for (const d of e.donors) if (!seen.has(d)) { seen.add(d); fresh++; }
    let newSellers = 0; for (const s of e.students) if (!sellers.has(s)) { sellers.add(s); newSellers++; }
    cAmt += e.amt; cGifts += e.gifts; cTix += e.tix;
    rows.push({ k, day: dayStr(a + k), amt: e.amt, gifts: e.gifts, tix: e.tix, donors: e.donors.size, fresh, students: e.students.size, newSellers,
      cAmt, cGifts, cTix, cDonors: seen.size, cSellers: sellers.size });
  }
  return rows;
}
function dayTable(M, cur, prev, aC, aP, k0, k1, anchorWord) {
  const P = prev && !prev.summary ? prev : null;
  const rc = dayRows(M, cur, aC, k0, k1);
  const rp = P ? new Map(dayRows(M, P, aP, Math.min(k0, P.gifts.filter(g => g.day).reduce((m, g) => Math.min(m, dayNum(g.day) - dayNum(aP)), 0)), k1).map(r => [r.k, r])) : null;
  const draws = cur.kind === "raffle" && cur.year === 2026 ? new Map(DRAWS.map(d => [d.day, d])) : new Map();
  const label = r => shortDay(r.day) + " " + new Date(r.day + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const note = r => [r.k === 0 ? "★" : "", draws.has(r.day) ? [...DRAWS].filter(d => d.day === r.day).map(d => "Draw: " + PRIZES[d.prize]).join(", ") : ""].filter(Boolean).join(" ");
  const y = P ? P.label.replace(/\D+/g, "") || P.label : "";
  const head = ["Date", "Note", "Raised", "Gifts", "Tickets", "Donors", "New donors", "Students selling", "Avg gift",
    "Total raised", "Total tickets", "Total donors", "Total students", ...(P ? [`${y} date`, `${y} that day`, `${y} total`, `Ahead or behind ${y}`] : [])];
  const cells = r => {
    const p = rp && rp.get(r.k), diff = p ? r.cAmt - p.cAmt : null;
    return [label(r), note(r), money(r.amt), num(r.gifts), num(r.tix), num(r.donors), num(r.fresh), num(r.students), r.gifts ? money(r.amt / r.gifts) : "–",
      money(r.cAmt), num(r.cTix), num(r.cDonors), num(r.cSellers), ...(P ? [shortDay(dayStr(dayNum(aP) + r.k)), p ? money(p.amt) : "$0", p ? money(p.cAmt) : "–", diff == null ? "–" : (diff >= 0 ? "+" : "−") + money(Math.abs(diff))] : [])];
  };
  const isNum = i => i >= 2 && !(P && i === 13);
  const body = rc.map(r => el("tr", { class: r.k === k1 ? "ana-today" : null }, cells(r).map((v, i) => {
    const t = td(v, isNum(i));
    if (P && i === head.length - 1 && /^−/.test(v)) t.classList.add("neg");
    return t;
  })));
  const last = rc[rc.length - 1] || { cAmt: 0, cGifts: 0, cTix: 0, cDonors: 0, cSellers: 0 }, lp = rp && rp.get(k1);
  const daysWithGifts = rc.filter(r => r.gifts).length;
  body.push(el("tr", { class: "ana-total" }, td(`${num(rc.length)} days`), td(`${num(daysWithGifts)} with gifts`), td(money(last.cAmt), true), td(num(last.cGifts), true), td(num(last.cTix), true),
    td(num(last.cDonors), true), td(num(last.cDonors), true), td(num(last.cSellers), true), td(last.cGifts ? money(last.cAmt / last.cGifts) : "–", true),
    td(money(last.cAmt), true), td(num(last.cTix), true), td(num(last.cDonors), true), td(num(last.cSellers), true),
    ...(P ? [td(""), td(lp ? money(sum([...rp.values()].filter(r => r.k >= k0 && r.k <= k1), r => r.amt)) : "–", true), td(lp ? money(lp.cAmt) : "–", true),
      td(lp ? ((last.cAmt - lp.cAmt) >= 0 ? "+" : "−") + money(Math.abs(last.cAmt - lp.cAmt)) : "–", true)] : [])));
  const xlsx = () => {
    if (!window.XLSX) { toast("The spreadsheet tool didn't load. Reload the page and try again."); return; }
    const aoa = [head, ...rc.map(cells)];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Day by day");
    XLSX.writeFile(wb, `${cur.label} day by day.xlsx`);
  };
  return el("div", { style: "display:grid;gap:8px" },
    el("div", { class: "row", style: "justify-content:space-between" },
      el("h3", { text: "Day by day" }),
      el("button", { type: "button", class: "btn small", text: "Download (.xlsx)", onclick: xlsx })),
    el("p", { class: "small muted", text: `One row per day. "Total" columns are running totals up to that day. Tickets count every ticket in a bundle (10 in each of 8 prizes is 80). New donors are people giving for the first time in this campaign; students selling counts the girls named on that day's gifts. ★ marks ${anchorWord}${P ? `; ${y} is lined up to the same day` : ""}.` }),
    table(head, body, { tall: true }));
}
function insights(M, cur, prev) {
  const items = [];
  const notIn = c => M.people.filter(p => p.by.has(c) && !p.by.has(cur));
  if (prev) {
    const lost = notIn(prev);
    if (lost.length) items.push([`${num(lost.length)} people who gave to ${prev.label} haven't given yet. Last time they gave ${money(sum(lost, p => p.by.get(prev).amt))}.`, "lastRaffle"]);
  }
  const otherKind = M.camps.filter(c => c.kind !== cur.kind && c.i < cur.i && !c.summary).pop();
  if (otherKind) {
    const s = notIn(otherKind);
    if (s.length) items.push([`${num(s.length)} donors to ${otherKind.label} aren't in ${cur.label} yet.`, "spring"]);
  }
  if (prev) {
    const down = M.people.filter(p => p.by.has(cur) && p.by.has(prev) && p.by.get(cur).amt < p.by.get(prev).amt);
    if (down.length) items.push([`${num(down.length)} people are in for less than last time, ${money(sum(down, p => p.by.get(prev).amt - p.by.get(cur).amt))} short in all.`, "upgrade"]);
  }
  const noStudent = cur.gifts.filter(g => !g.student);
  if (noStudent.length) items.push([`${num(noStudent.length)} gifts (${money(sum(noStudent, g => g.amt))}) came in with no student named.`, null]);
  if (cur.kind === "raffle" && cur.year === 2026) {
    const T = tickets(cur), today = todayHouston(), next = DRAWS.filter(d => d.day >= today).slice(0, 2);
    for (const d of next) items.push([`${shortDay(d.day)} draw, ${PRIZES[d.prize]}: ${num(T[d.prize] || 0)} tickets in so far, so one more ticket has about a 1 in ${num((T[d.prize] || 0) + 1)} chance.`, null]);
  }
  if (!items.length) return null;
  return el("div", { class: "ana-insights" }, items.map(([text, seg]) => el("div", { class: "notice" + (seg ? " new" : "") },
    el("span", { text }), seg ? el("button", { type: "button", class: "btn small", text: "Show them", onclick: () => { ST.tab = "contact"; ST.contact.seg = seg; ST.contact.show = 150; render(); } }) : null)));
}
function paceChart(sC, sP, cur, prev, aC, aP, nowK) {
  const W = 720, H = 260, L = 64, R = 16, T = 14, B = 34;
  const ks = [sC.from, sC.to, ...(sP && sP.pts.length ? [sP.from, sP.to] : [])], k0 = Math.min(...ks), k1 = Math.max(...ks, k0 + 1);
  const maxY = Math.max(sC.total, sP ? sP.total : 0, 1) * 1.08;
  const x = k => L + (W - L - R) * (k - k0) / (k1 - k0), y = v => T + (H - T - B) * (1 - v / maxY);
  const path = s => s.pts.map((p, i) => `${i ? "L" : "M"}${x(p.k).toFixed(1)},${y(p.cum).toFixed(1)}`).join("");
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "ana-chart", role: "img", "aria-label": `Running total by day for ${cur.label}${prev ? " and " + prev.label : ""}` });
  const step = niceStep(maxY / 4);
  for (let v = 0; v <= maxY; v += step) svg.append(svgEl("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" }), svgEl("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "tick" }, money(v).replace(/,000$/, "k")));
  const tickEvery = Math.max(1, Math.ceil((k1 - k0) / 10));
  for (let k = k0; k <= k1; k += tickEvery) svg.append(svgEl("text", { x: x(k), y: H - 12, "text-anchor": "middle", class: "tick" }, k === 0 ? "★" : (k > 0 ? "+" : "") + k));
  if (k0 <= 0 && k1 >= 0) svg.append(svgEl("line", { x1: x(0), x2: x(0), y1: T, y2: H - B, class: "zero" }));
  if (sP && sP.pts.length) svg.append(svgEl("path", { d: path(sP), class: "line prev" }));
  svg.append(svgEl("path", { d: path(sC), class: "line cur" }));
  if (nowK != null) { const v = sC.at(nowK); svg.append(svgEl("circle", { cx: x(nowK), cy: y(v), r: 4.5, class: "dot" })); }
  const legend = el("div", { class: "row small ana-legend" },
    el("span", null, el("i", { class: "sw cur" }), `${cur.label} (★ ${shortDay(aC)})`),
    prev && sP && sP.pts.length ? el("span", null, el("i", { class: "sw prev" }), `${prev.label} (★ ${shortDay(aP)})`) : null,
    el("span", { class: "muted", text: "Days before and after ★" }));
  return el("div", { class: "ana-chart-wrap" }, svg, legend);
}
function niceStep(v) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1)))), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
function tickets(c) {
  const T = {};
  for (const g of c.gifts) for (const p of g.perks) for (const [prize, k] of Object.entries(ticketsFor(p.title))) T[prize] = (T[prize] || 0) + k * p.qty;
  return T;
}

/* ----- Who to contact ----- */
const SEGS = [
  ["students", "Each student's people"],
  ["office", "Past donors with no student now"],
  ["lastRaffle", "Gave last time, not yet now"],
  ["lapsed", "Anyone who ever gave, not yet now"],
  ["upgrade", "In for less than last time"],
  ["single", "Bought one prize, could take a package"],
  ["big", "Biggest donors overall, not yet now"],
];
function segment(M, cur, prev, seg) {
  const other = M.camps.filter(c => c.kind !== cur.kind && c.i < cur.i).pop();
  const P = M.people, notCur = p => !p.by.has(cur), active = activeStudents(cur), past = p => [...p.by.keys()].some(c => c.i < cur.i);
  const owner = new Map();
  let list;
  if (seg === "students" || seg === "office") {
    // every past donor once: with the current student they've given through before, unless already in through her now
    list = P.filter(p => {
      if (!past(p)) return false;
      const o = ownerFor(p, cur, active); owner.set(p, o);
      if (seg === "office") return !o && notCur(p);
      return o && !(p.by.has(cur) && p.by.get(cur).students.includes(o));
    });
  } else if (seg === "lastRaffle") list = prev ? P.filter(p => p.by.has(prev) && notCur(p)) : [];
  else if (seg === "spring") list = other ? P.filter(p => p.by.has(other) && notCur(p)) : [];
  else if (seg === "lapsed") list = P.filter(p => notCur(p) && [...p.by.keys()].some(c => c.i < cur.i));
  else if (seg === "upgrade") list = prev ? P.filter(p => p.by.has(cur) && p.by.has(prev) && p.by.get(cur).amt < p.by.get(prev).amt) : [];
  else if (seg === "single") list = P.filter(p => p.by.has(cur) && p.by.get(cur).amt <= 72 && p.by.get(cur).perks.length && p.by.get(cur).perks.every(x => /single/i.test(perkKind(x))));
  else list = P.filter(p => notCur(p) && p.total >= 360);
  return list.map(p => {
    const pa = prev && p.by.has(prev) ? p.by.get(prev).amt : 0, oa = other && p.by.has(other) ? p.by.get(other).amt : 0, ca = p.by.has(cur) ? p.by.get(cur).amt : 0;
    const base = pa || (seg === "single" ? 0 : Math.min(oa, 500)) || Math.min(p.total / Math.max(1, p.by.size), 500);
    const score = seg === "upgrade" ? pa - ca : pa * 3 + oa + p.total / 4 + (p.lastCamp && p.lastCamp.i >= cur.i - 2 ? 50 : 0);
    const o = owner.get(p) || null, b = p.by.get(cur);
    const nowVia = b ? [...new Set(b.students)].filter(s => s !== o) : [];
    const note = b ? `In now: ${money(b.amt)}${nowVia.length ? " via " + nowVia.join(", ") : b.students.length ? "" : " with no student named"}` : "";
    return { p, pa, oa, ca, score, ask: suggestAsk(seg === "upgrade" ? pa : base, ca, seg), other, owner: o, note, thru: thruText(p, cur, active) };
  });
}
function history(p, M) {
  return [...p.by.entries()].sort((a, b) => a[0].i - b[0].i).map(([c, b]) => `${short(c)} ${money(b.amt)}`).join(" · ");
}
const short = c => (c.kind === "raffle" ? "R" : "S") + String(c.year).slice(2);
function viewContact(M, cur) {
  if (!cur) return empty();
  const prev = M.campByKey.get(ST.cmp), C = ST.contact;
  let rows = segment(M, cur, prev, C.seg);
  const stuOf = r => r.owner ? [r.owner] : r.p.students;
  const students = [...new Set(rows.flatMap(stuOf))].sort((a, b) => a.localeCompare(b));
  const q = C.q.trim().toLowerCase();
  rows = rows.filter(r => (!q || [r.p.name, ...(r.p.names || []), ...(r.p.emails || [r.p.email]), ...(r.p.phoneList || []).map(x => x.phone), r.p.phone, r.p.city, ...r.p.students].join(" ").toLowerCase().includes(q))
    && (!C.student || stuOf(r).some(s => studentKey(s) === studentKey(C.student)))
    && (C.need === "any" || (C.need === "phone" ? r.p.phone : C.need === "email" ? r.p.email : (r.p.phone || r.p.email)))
    && (!C.hideDone || !ST.marks[r.p.id]));
  const sorters = { score: C.seg === "students" ? (a, b) => (C.student ? 0 : a.owner.localeCompare(b.owner)) || b.score - a.score : (a, b) => b.score - a.score, name: (a, b) => a.p.name.localeCompare(b.p.name), total: (a, b) => b.p.total - a.p.total };
  rows.sort(sorters[C.sort] || sorters.score);
  const done = segment(M, cur, prev, C.seg).filter(r => ST.marks[r.p.id]).length;
  const out = [picker()];
  out.push(el("div", { class: "ana-segs" }, SEGS.map(([k, l]) => el("button", { type: "button", class: "btn small" + (C.seg === k ? " primary" : ""), text: l, onclick: () => { C.seg = k; C.show = 150; render(); } }))));
  const segNote = {
    students: `Every past donor, once, with the student now selling who they've given through before (the most recent and largest counts most). People already in ${cur.label} through that student are left off; people in through someone else stay, with a note, since their own student may get more.`,
    office: `Past donors not in ${cur.label} yet whose students aren't selling now (graduated, or not started), or who never had a student named. For the office, or to hand to a student.`,
    lastRaffle: prev ? `People who gave to ${prev.label} and haven't given to ${cur.label}. Start at the top: they gave the most last time.` : "Pick a campaign to compare with above.",
    spring: `People who gave to ${(rows[0] && rows[0].other ? rows[0].other.label : "the other campaign")} but not to ${cur.label}.`,
    lapsed: `Everyone who gave to any earlier campaign and not to ${cur.label}.`,
    upgrade: prev ? `People already in ${cur.label} for less than they gave to ${prev.label}. The ask is the next step up.` : "Pick a campaign to compare with above.",
    single: "People in for one $36 or $50 prize. A package puts them in every drawing.",
    big: `Donors who gave $360 or more in all, not in ${cur.label} yet.`,
  }[C.seg];
  out.push(el("p", { class: "small muted", text: segNote + " Email and call links open your own apps; nothing is sent from this page." }));
  const search = el("input", { type: "search", placeholder: "Find a name, email, phone, city or student", value: C.q, "aria-label": "Find in this list", style: "flex:1;min-width:200px" });
  search.addEventListener("input", () => { C.q = search.value; C.show = 150; const pos = search.selectionStart; render(); const s = ST.root.querySelector('input[type="search"]'); if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch {} } });
  const stuSel = el("select", { "aria-label": "Student", onchange: e => { C.student = e.target.value; C.show = 150; render(); } }, el("option", { value: "", text: "Any student" }), students.map(s => el("option", { value: s, text: s })));
  stuSel.value = C.student;
  const needSel = el("select", { "aria-label": "Contact details", onchange: e => { C.need = e.target.value; render(); } },
    [["any", "With or without contact details"], ["either", "Has a phone or email"], ["phone", "Has a phone"], ["email", "Has an email"]].map(([v, t]) => el("option", { value: v, text: t })));
  needSel.value = C.need;
  const sortSel = el("select", { "aria-label": "Sort", onchange: e => { C.sort = e.target.value; render(); } }, [["score", "Best leads first"], ["total", "Most given overall"], ["name", "By name"]].map(([v, t]) => el("option", { value: v, text: t })));
  sortSel.value = C.sort;
  const hide = el("input", { type: "checkbox" }); hide.checked = C.hideDone; hide.addEventListener("change", () => { C.hideDone = hide.checked; render(); });
  out.push(el("div", { class: "row" }, search, stuSel, needSel, sortSel, el("label", { class: "check" }, hide, `Hide people marked reached (${done})`)));
  const pastAmt = rows.map(r => r.pa || r.oa || 0);
  out.push(el("div", { class: "stats" }, stat(num(rows.length), "people in this list"), stat(num(rows.filter(r => r.p.phone).length), "with a phone"), stat(num(rows.filter(r => r.p.email).length), "with an email"),
    C.seg === "upgrade" ? stat(money(sum(rows, r => r.pa - r.ca)), "short of last time") : stat(money(sum(pastAmt)), prev && C.seg === "lastRaffle" ? `they gave to ${prev.label}` : "they gave last time")));
  out.push(el("div", { class: "row" },
    el("button", { class: "btn", type: "button", text: "Copy emails", onclick: () => copy(rows.filter(r => r.p.email).map(r => r.p.email).join("; "), "Emails copied. Paste them into Bcc.") }),
    el("button", { class: "btn", type: "button", text: "Copy names and phones", onclick: () => copy(rows.filter(r => r.p.phone).map(r => `${r.p.name}\t${fmtPhone(r.p)}`).join("\n"), "Copied. Paste into a sheet or a note.") }),
    el("button", { class: "btn", type: "button", text: "Download this list (.xlsx)", onclick: () => download(rows, cur, prev, false) }),
    el("button", { class: "btn", type: "button", text: "One tab per student (.xlsx)", onclick: () => download(rows, cur, prev, true) })));
  const shown = rows.slice(0, C.show);
  out.push(table(["Name", "Gave before", "Suggested ask", C.seg === "students" ? "Her student, and history" : "Through", "Reach them", "Reached"], shown.map(r => contactRow(r, M)), { tall: true }));
  if (rows.length > shown.length) out.push(el("div", { class: "row" }, el("button", { class: "btn", type: "button", text: `Show ${Math.min(150, rows.length - shown.length)} more of ${num(rows.length - shown.length)}`, onclick: () => { C.show += 150; render(); } })));
  out.push(el("p", { class: "small muted", text: "Gave before: R and the year, so R25 is the 2025 raffle. Marks are kept on this device only." }));
  return out;
}
// a close call on the Families tab that touches this donor
function famWaiting(p, M) { return M && M.fam && M.fam.pendFor.get(p) || []; }
function famFlag(p, M) {
  const w = famWaiting(p, M); if (!w.length) return null;
  return el("div", { class: "ana-note" }, `Maybe the same family as ${w.slice(0, 2).map(o => o.name).join(" or ")}. `,
    el("a", { href: "#", text: "Check on the Families tab", onclick: e => { e.preventDefault(); ST.tab = "families"; try { sessionStorage.setItem("tga-raffle:anaTab", "families"); } catch {} render(); } }));
}
function fmtPhone(p) { const d = p.phone.replace(/\D/g, ""); return p.us && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p.phone; }
function telHref(p) { const d = p.phone.replace(/[^\d+]/g, ""); return "tel:" + (p.us && d.length === 10 ? "+1" + d : d); }
function contactRow(r, M) {
  const p = r.p, mark = ST.marks[p.id];
  const first = (p.first || p.name).split(/\s+(and|&)\s+/i)[0];
  const subj = encodeURIComponent("TGA Chanukah Raffle"), bodyTxt = encodeURIComponent(`Hi ${first},\n\n`);
  const phones = (p.phoneList || []).slice(0, 3), emails = (p.emails && p.emails.length ? p.emails : p.email ? [p.email] : []).slice(0, 3);
  const reach = el("div", { class: "ana-reach" },
    ...phones.flatMap(ph => [el("a", { href: telHref(ph), text: fmtPhone(ph) }), ph.us ? el("a", { href: "sms:" + telHref(ph).slice(4), class: "small", text: "Text" }) : null]),
    ...emails.map(e => el("a", { href: `mailto:${e}?subject=${subj}&body=${bodyTxt}`, text: e })),
    !phones.length && !emails.length ? el("span", { class: "muted small", text: p.students[0] ? `No details on file; ask ${p.students[0]}` : "No details on file" }) : null);
  const btn = el("button", { type: "button", class: "btn small" + (mark ? " primary" : ""), text: mark ? `Reached ${shortDay(mark.at.slice(0, 10))}` : "Mark reached",
    onclick: async () => { if (ST.marks[p.id]) delete ST.marks[p.id]; else ST.marks[p.id] = { at: new Date().toISOString() }; await saveMarks(); render(); } });
  return el("tr", null,
    td(el("div", null, el("strong", { text: p.name }), p.city ? el("div", { class: "muted small", text: p.city }) : null)),
    td(el("span", { class: "small", text: history(p, M) })),
    td(el("span", { class: "small", text: r.ask })),
    td(el("div", { class: "small" }, r.owner ? el("strong", { text: r.owner }) : null, r.note ? el("div", { class: "ana-note", text: r.note }) : null,
      el("div", { class: "muted", text: r.thru || p.students.slice(0, 2).join(", ") || "–" }),
      p.family ? el("div", { class: "muted", text: "One family: " + p.members.map(m => m.name).join(", ") }) : p.names && p.names.length ? el("div", { class: "muted", text: "Also as " + p.names.slice(0, 2).join(", ") }) : null,
      famFlag(p, M))),
    td(reach), td(btn));
}
async function copy(text, ok) {
  if (!text) { toast("Nobody in this list has that."); return; }
  try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast("Copy was blocked here. Use the download instead."); }
}
function download(rows, cur, prev, perStudent) {
  if (!window.XLSX) { toast("The spreadsheet tool didn't load. Reload the page and try again."); return; }
  const head = ["Name", "Phone", "Email", "City", "Gave before", "Suggested ask", "Student to ask", "Note", "Students over the years", prev ? `${prev.label} $` : "Last time $", "Total ever $", "Reached"];
  const line = r => [r.p.name, r.p.phone ? fmtPhone(r.p) : "", r.p.email, r.p.city, history(r.p), r.ask, r.owner || "", r.note || "", r.thru || r.p.students.join(", "), r.pa || "", Math.round(r.p.total), ST.marks[r.p.id] ? ST.marks[r.p.id].at.slice(0, 10) : ""];
  const wb = XLSX.utils.book_new();
  if (perStudent) {
    const groups = new Map();
    for (const r of rows) { const s = r.owner || r.p.students[0] || "No student"; if (!groups.has(s)) groups.set(s, []); groups.get(s).push(r); }
    const used = new Set();
    for (const [s, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      let n = s.replace(/[\\\/?*\[\]:]/g, "").slice(0, 28) || "Sheet"; while (used.has(n)) n = n.slice(0, 26) + used.size; used.add(n);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...list.map(line)]), n);
    }
  } else XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...rows.map(line)]), "Contact list");
  XLSX.writeFile(wb, `TGA contact list - ${cur.label}.xlsx`);
}

/* ----- Prizes and packages ----- */
function kinds(c) {
  const k = new Map(), add = (name, orders, units, amt) => { const e = k.get(name) || { orders: 0, units: 0, amt: 0 }; e.orders += orders; e.units += units; e.amt += amt; k.set(name, e); };
  for (const g of c.gifts) {
    if (!g.perks.length) { add("No prize picked", 1, 0, g.amt); continue; }
    const kindsHere = new Set();
    for (const p of g.perks) { const n = perkKind(p); add(n, kindsHere.has(n) ? 0 : 1, p.qty, p.price * p.qty || 0); kindsHere.add(n); }
  }
  return k;
}
function priceBands(c) {
  const b = new Map(), bands = [[500, "$500+"], [360, "$360 to $499"], [250, "$250 to $359"], [180, "$180 to $249"], [100, "$100 to $179"], [50, "$50 to $99"], [36, "$36 to $49"], [0, "Under $36"]];
  for (const g of c.gifts) { const l = bands.find(([v]) => g.amt >= v)[1]; const e = b.get(l) || { n: 0, amt: 0 }; e.n++; e.amt += g.amt; b.set(l, e); }
  return bands.map(([, l]) => [l, b.get(l) || { n: 0, amt: 0 }]);
}
function viewPrizes(M, cur) {
  if (!cur) return empty();
  const prev = M.campByKey.get(ST.cmp), out = [picker()];
  const kc = kinds(cur), kp = prev ? kinds(prev) : new Map(), oc = cur.gifts.length || 1, op = prev ? prev.gifts.length || 1 : 1;
  const names = KIND_ORDER.filter(n => kc.has(n) || kp.has(n));
  out.push(el("h3", { text: "What people picked" }), el("p", { class: "small muted", text: "Orders count a gift once per kind it included. Shares are of all gifts in that campaign." }));
  out.push(table(["Kind", "Orders", "Share", "Units", "$ (list price)", ...(prev ? [`${prev.label} orders`, `${prev.label} share`] : [])], names.map(n => {
    const a = kc.get(n) || { orders: 0, units: 0, amt: 0 }, b = kp.get(n) || { orders: 0 };
    return el("tr", null, td(n), td(num(a.orders), true), td(pct(a.orders, oc), true), td(num(a.units), true), td(a.amt ? money(a.amt) : "–", true), ...(prev ? [td(num(b.orders), true), td(pct(b.orders, op), true)] : []));
  })));
  const bc = priceBands(cur), bp = prev ? priceBands(prev) : [];
  out.push(el("h3", { text: "Gift sizes" }), table(["Gift size", "Gifts", "Share", "$", ...(prev ? [`${prev.label} gifts`, `${prev.label} share`] : [])], bc.map(([l, a], i) => el("tr", null,
    td(l), td(num(a.n), true), td(pct(a.n, oc), true), td(money(a.amt), true), ...(prev ? [td(num(bp[i][1].n), true), td(pct(bp[i][1].n, op), true)] : [])))));
  // titles as sold
  const titles = new Map();
  for (const g of cur.gifts) for (const p of g.perks) { const e = titles.get(p.title) || { units: 0, amt: 0 }; e.units += p.qty; e.amt += p.price * p.qty; titles.set(p.title, e); }
  out.push(el("h3", { text: `${cur.label}: each item as sold` }), table(["Item", "Units", "$ (list price)"], [...titles].sort((a, b) => b[1].amt - a[1].amt).map(([t, e]) => el("tr", null, td(t), td(num(e.units), true), td(money(e.amt), true)))));
  if (cur.kind === "raffle" && cur.year === 2026) {
    const T = tickets(cur), today = todayHouston();
    out.push(el("h3", { text: "Tickets in each drawing" }), el("p", { class: "small muted", text: "From the packages and prizes picked. The Draw desk's own count after its checks is the one used for the drawing." }),
      table(["Night", "Draw date", "Prize", "Tickets", "Chance per ticket"], DRAWS.map(d => el("tr", { class: d.day < today ? "muted" : null },
        td(String(d.n)), td(shortDay(d.day)), td(PRIZES[d.prize]), td(num(T[d.prize] || 0), true), td(T[d.prize] ? `1 in ${num(T[d.prize])}` : "–", true)))));
  }
  return out;
}

/* ----- Students ----- */
function giftTickets(g) { let n = 0; for (const p of g.perks) for (const k of Object.values(ticketsFor(p.title))) n += k * p.qty; return n; }
/* ----- Student lists: raffles only, one list per student to text or email her ----- */
const RAFFLE_RE = /raffle|chanuk|hanuk|illumin/i;
function raffleTables(tables) {
  return tables.map(t => { const m = detect(t.header); if (m.campaign == null) return null; const rows = t.rows.filter(r => RAFFLE_RE.test(clean(r[m.campaign]))); return rows.length ? { ...t, rows } : null; }).filter(Boolean);
}
const rmodel = () => model();
function contactLine(p) {
  const bits = [...(p.phoneList || (p.phone ? [{ phone: p.phone, us: p.us }] : [])).map(fmtPhone), ...(p.emails || (p.email ? [p.email] : []))];
  return bits.length ? bits.join(" · ") : "No phone or email on file";
}
function gaveLine(p, cur, me) {
  const past = [...p.by].filter(([c]) => c.i < cur.i).sort((a, b) => b[0].i - a[0].i).map(([c, b]) => `${money(b.amt)} in ${c.year}`);
  const others = [...p.thru].filter(([s, t]) => s !== me && [...t.camps.keys()].some(c => c.i < cur.i)).map(([s]) => s);
  const out = [`Gave ${past.join(", ")}` + (me ? "" : others.length ? ` through ${others.join(", ")}` : " with no student named") + "."];
  if (me && others.length) out.push(`Also gave through ${others.join(", ")}.`);
  const b = p.by.get(cur);
  if (b) { const via = [...new Set(b.students)].filter(s => s !== me); out.push(`Already in this year: ${money(b.amt)}${via.length ? " through " + via.join(", ") : ""}.`); }
  return out.join(" ");
}
function studentLists(M) {
  const raffles = M.camps.filter(c => c.kind === "raffle" && !c.summary);
  const cur = raffles[raffles.length - 1], prev = raffles[raffles.length - 2] || null;
  if (!cur) return null;
  const rank = r => -(r.pa * 3 + r.p.total);
  const groups = new Map();
  for (const r of segment(M, cur, prev, "students")) { if (!groups.has(r.owner)) groups.set(r.owner, []); groups.get(r.owner).push(r); }
  const entry = (r, me) => `${r.p.name}${r.p.names.length ? ` (also as ${r.p.names.slice(0, 2).join(", ")})` : ""}\n${gaveLine(r.p, cur, me)}\n${contactLine(r.p)}`;
  const list = [...groups].map(([student, rows]) => {
    rows.sort((a, b) => rank(a) - rank(b));
    const text = `${student}: your TGA raffle list (${rows.length} ${rows.length === 1 ? "person" : "people"})\nThey gave to the raffle through you before and haven't given through you this year.\n\n` + rows.map((r, i) => `${i + 1}. ${entry(r, student)}`).join("\n\n");
    return { student, rows, text };
  }).sort((a, b) => a.student.localeCompare(b.student));
  const open = segment(M, cur, prev, "office").sort((a, b) => rank(a) - rank(b));
  const openText = `Raffle donors open for the taking (${open.length} people)\nThey gave to the TGA raffle before and haven't given this year, and no student selling now has them.\n\n` + open.map((r, i) => `${i + 1}. ${entry(r, null)}`).join("\n\n");
  return { cur, prev, list, open: { rows: open, text: openText } };
}
function viewLists() {
  const M = rmodel(), L = studentLists(M);
  if (!L) return el("div", { class: "notice", text: "No raffle data loaded yet." });
  const C = ST.lists || (ST.lists = { student: "" });
  if (C.student && C.student !== "__open" && !L.list.some(x => x.student === C.student)) C.student = "";
  const out = [el("p", { class: "small muted", text: `From ${L.prev ? L.prev.label + " and " : ""}${L.cur.label}. Each student gets the people who gave through her before and haven't given through her this year, with every phone and email they used. Copy a list and text or email it to her. Nothing is sent from this page.` })];
  const sel = el("select", { "aria-label": "Student", onchange: e => { C.student = e.target.value; render(); } }, el("option", { value: "", text: `All students (${L.list.length})` }), L.list.map(x => el("option", { value: x.student, text: `${x.student} (${x.rows.length})` })), el("option", { value: "__open", text: `Open for the taking (${L.open.rows.length})` }));
  sel.value = C.student;
  out.push(el("div", { class: "row" }, sel, el("button", { class: "btn", type: "button", text: "Copy every list", onclick: () => copy([...L.list.map(x => x.text), L.open.text].join("\n\n------------------------------\n\n"), "All the lists are copied.") })));
  const card = (title, sub, text) => el("div", { class: "ana-list" },
    el("div", { class: "row" }, el("h3", { text: title }), el("span", { class: "muted small", text: sub }), el("button", { class: "btn small primary", type: "button", text: "Copy text", onclick: () => copy(text, `${title}: copied. Paste it into a text or an email to her.`) })),
    el("pre", { class: "ana-text", text }));
  const shown = C.student === "__open" ? [] : L.list.filter(x => !C.student || x.student === C.student);
  for (const x of shown) out.push(card(x.student, `${x.rows.length} ${x.rows.length === 1 ? "person" : "people"}`, x.text));
  if (!C.student || C.student === "__open") out.push(card("Open for the taking", `${L.open.rows.length} people no student selling now has`, L.open.text));
  return out;
}
// where the money is: students behind last year, last year's biggest donors not back yet, and donors in for less
function opportunities(M) {
  const raffles = M.camps.filter(c => c.kind === "raffle" && !c.summary);
  const cur = raffles[raffles.length - 1], prev = raffles[raffles.length - 2] || null;
  if (!cur || !prev) return null;
  const active = activeStudents(cur), owners = segment(M, cur, prev, "students");
  const S = new Map(), get = s => { if (!S.has(s)) S.set(s, { name: s, cur: 0, prev: 0, prevPeople: new Set(), back: 0, left: 0, leftAmt: 0, selling: active.has(s) }); return S.get(s); };
  const personOf = new Map(); for (const p of M.people) for (const g of p.gifts) personOf.set(g, p);
  for (const g of cur.gifts) if (g.student) get(g.student).cur += g.amt;
  for (const g of prev.gifts) if (g.student) { const e = get(g.student), p = personOf.get(g); e.prev += g.amt; if (p) e.prevPeople.add(p); }
  for (const e of S.values()) e.back = [...e.prevPeople].filter(p => p.by.has(cur)).length;
  for (const r of owners) { const e = get(r.owner); e.left++; e.leftAmt += r.pa || 0; }
  const students = [...S.values()].filter(e => e.prev >= 180 && e.prev > e.cur).map(e => ({ ...e, gap: e.prev - e.cur, prevN: e.prevPeople.size }))
    .sort((a, b) => b.gap - a.gap);
  const through = (p, c) => { const b = p.by.get(c); return b ? [...new Set(b.students)] : []; };
  const big = M.people.filter(p => p.by.has(prev) && !p.by.has(cur)).map(p => {
    const thru = through(p, prev), owner = ownerFor(p, cur, active);
    return { p, pa: p.by.get(prev).amt, thru, owner };
  }).sort((a, b) => b.pa - a.pa);
  const less = M.people.filter(p => p.by.has(prev) && p.by.has(cur) && p.by.get(cur).amt < p.by.get(prev).amt)
    .map(p => ({ p, pa: p.by.get(prev).amt, ca: p.by.get(cur).amt, short: p.by.get(prev).amt - p.by.get(cur).amt, thru: through(p, cur) })).sort((a, b) => b.short - a.short);
  return { cur, prev, students, big, less, bigTotal: sum(big, r => r.pa), lessTotal: sum(less, r => r.short) };
}
function viewOpps() {
  const M = rmodel(), O = opportunities(M);
  if (!O) return el("div", { class: "notice", text: "This needs this year's raffle and last year's raffle loaded." });
  const { cur, prev } = O, y0 = prev.year, y1 = cur.year, out = [];
  const behind = O.students.filter(e => e.selling), idle = O.students.filter(e => !e.selling);
  out.push(el("div", { class: "stats" },
    stat(money(sum(O.students, e => e.gap)), `${num(O.students.length)} students are short of their ${y0} totals`),
    stat(money(O.bigTotal), `from ${num(O.big.length)} ${y0} donors not in yet`),
    stat(money(O.lessTotal), `short from ${num(O.less.length)} donors in for less than ${y0}`)));
  const listBtn = e => e.left ? el("button", { class: "btn small", type: "button", text: "Her list", onclick: () => { ST.tab = "lists"; ST.lists = { student: e.name }; render(); } }) : "";
  const stuTable = rows => table(["Student", `${y0} $`, `${y1} $ so far`, `To match ${y0}`, `${y0} donors`, "Back this year", "Left to ask", ""],
    rows.map(e => el("tr", null, td(e.name), td(money(e.prev), true), td(e.cur ? money(e.cur) : "–", true), td(money(e.gap), true), td(num(e.prevN), true), td(num(e.back), true), td(num(e.left), true), td(listBtn(e)))));
  out.push(el("h3", { text: `Students behind their ${y0} total` }));
  out.push(el("p", { class: "small muted", text: `Selling this year, ordered by how far they are from last year. "Left to ask" is people who gave through her before and haven't given through her yet. A personal goal of getting back to last year's number fits here.` }));
  out.push(behind.length ? stuTable(behind) : el("p", { class: "muted", text: "Every selling student is at or past last year." }));
  if (idle.length) {
    out.push(el("h3", { text: `Raised in ${y0}, not selling in ${y1}` }));
    out.push(el("p", { class: "small muted", text: "If she's still at TGA, worth a call to her or her family. Until she starts, her people are on the Open for the taking list." }));
    out.push(stuTable(idle));
  }
  const who = r => r.owner ? r.owner : r.thru.length ? `Open (${r.thru.join(", ")} not selling)` : "Open";
  out.push(el("h3", { text: `Biggest ${y0} donors not in yet` }));
  out.push(table(["Donor", `${y0} $`, `Gave through in ${y0}`, "Who can reach them", "Contact"],
    O.big.slice(0, 25).map(r => el("tr", null, td(el("div", null, r.p.name, famFlag(r.p, M))), td(money(r.pa), true), td(r.thru.join(", ") || "no student named"), td(who(r)), td(contactLine(r.p))))));
  if (O.less.length) {
    out.push(el("h3", { text: `In for less than ${y0}` }));
    out.push(table(["Donor", `${y0} $`, `${y1} $`, "Short by", `Through in ${y1}`],
      O.less.slice(0, 15).map(r => el("tr", null, td(r.p.name), td(money(r.pa), true), td(money(r.ca), true), td(money(r.short), true), td(r.thru.join(", ") || "no student named")))));
  }
  return out;
}
function viewStudents(M, cur) {
  if (!cur) return empty();
  const prev = M.campByKey.get(ST.cmp), out = [picker()];
  const other = M.camps.filter(c => c.kind !== cur.kind && c.i < cur.i).pop();
  const active = activeStudents(cur), owners = segment(M, cur, prev, "students");
  const S = new Map(), get = s => { if (!S.has(s)) S.set(s, { name: s, cur: 0, curN: 0, tix: 0, donors: new Set(), fresh: 0, back: 0, prev: 0, other: 0, left: 0, leftAmt: 0, big: 0 }); return S.get(s); };
  const personOf = new Map(); for (const p of M.people) for (const g of p.gifts) personOf.set(g, p);
  for (const g of cur.gifts) if (g.student) {
    const e = get(g.student), p = personOf.get(g); e.cur += g.amt; e.curN++; e.tix += giftTickets(g); e.big = Math.max(e.big, g.amt);
    if (p && !e.donors.has(p)) { e.donors.add(p); if (p.firstCamp === cur) e.fresh++; else if (prev && p.by.has(prev)) e.back++; }
  }
  if (prev) for (const g of prev.gifts) if (g.student) get(g.student).prev += g.amt;
  if (other) for (const g of other.gifts) if (g.student) get(g.student).other += g.amt;
  for (const r of owners) { const e = get(r.owner); e.left++; e.leftAmt += r.pa || 0; }
  const list = [...S.values()].filter(e => active.has(e.name) || e.left);

  // leaderboards
  const board = (title, key, fmt, unit) => {
    const top = list.filter(e => e[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 5);
    return el("div", { class: "ana-board" }, el("h4", { text: title }), el("ol", null, top.map(e => el("li", null, el("span", { text: e.name }), el("b", { text: fmt(e[key]) + (unit ? " " + unit : "") })))));
  };
  out.push(el("h3", { text: `${cur.label} leaderboard` }));
  const hasTix = list.some(e => e.tix > 0);
  out.push(el("div", { class: "ana-boards" },
    board("Most raised", "cur", money), board("Most gifts", "curN", num, ""), hasTix ? board("Most raffle tickets sold", "tix", num, "") : null,
    board("Most new donors", "fresh", num, ""), board("Biggest single gift", "big", money)));

  // fun facts
  const facts = [], gifts = [...cur.gifts].filter(g => g.t).sort((a, b) => a.t - b.t);
  const nameOf = g => g.private ? "a private donor" : (personOf.get(g)?.name || g.name);
  if (gifts.length) facts.push(`First gift in: ${nameOf(gifts[0])}, ${new Date(gifts[0].t).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${gifts[0].student ? ", through " + gifts[0].student : ""}.`);
  const big = [...cur.gifts].sort((a, b) => b.amt - a.amt)[0];
  if (big) facts.push(`Biggest gift: ${money(big.amt)} from ${nameOf(big)}${big.student ? ", through " + big.student : ""}.`);
  const perDay = new Map(); for (const g of cur.gifts) if (g.day) { const e = perDay.get(g.day) || { n: 0, amt: 0 }; e.n++; e.amt += g.amt; perDay.set(g.day, e); }
  const bestDay = [...perDay].sort((a, b) => b[1].amt - a[1].amt)[0];
  if (bestDay) facts.push(`Best day: ${shortDay(bestDay[0])}, ${money(bestDay[1].amt)} from ${num(bestDay[1].n)} gifts.`);
  const perHour = new Map(); for (const g of cur.gifts) if (g.hour != null) perHour.set(g.hour, (perHour.get(g.hour) || 0) + 1);
  const bestHour = [...perHour].sort((a, b) => b[1] - a[1])[0];
  if (bestHour) { const h = bestHour[0], t = h === 0 ? "midnight" : h === 12 ? "noon" : h < 12 ? `${h} AM` : `${h - 12} PM`; facts.push(`Busiest hour of the day: ${t}, ${num(bestHour[1])} gifts.`); }
  const raffles = M.camps.filter(c => c.kind === cur.kind && !c.summary && c.i <= cur.i);
  if (raffles.length > 1) { const loyal = M.people.filter(p => raffles.every(c => p.by.has(c))).length; if (loyal) facts.push(`${num(loyal)} ${loyal === 1 ? "donor has" : "donors have"} given to every ${cur.kind === "raffle" ? "raffle" : "campaign"} on file (${raffles.map(short).join(", ")}).`); }
  const fresh = M.people.filter(p => p.firstCamp === cur).length;
  if (fresh) facts.push(`${num(fresh)} donors are giving to TGA for the first time on file.`);
  const fams = new Map(); for (const s of active) { const l = studentKey(s).split(" ").pop(); fams.set(l, [...(fams.get(l) || []), s]); }
  const sis = [...fams.values()].filter(v => v.length > 1);
  if (sis.length) { const team = sis.map(v => ({ v, amt: sum(v, s => (S.get(s) || {}).cur || 0) })).sort((a, b) => b.amt - a.amt)[0]; facts.push(`Top family team (by last name): ${team.v.join(" and ")}, ${money(team.amt)} together.`); }
  const cities = new Map(); for (const p of M.people) if (p.by.has(cur) && p.city) cities.set(p.city, (cities.get(p.city) || 0) + 1);
  const outOfTown = [...cities].filter(([c]) => !/houston/i.test(c)).sort((a, b) => b[1] - a[1])[0];
  if (outOfTown) facts.push(`Most donors outside Houston: ${outOfTown[0]}, ${num(outOfTown[1])}.`);
  out.push(el("h3", { text: "Fun facts" }), el("ul", { class: "ana-facts" }, facts.map(f => el("li", { text: f }))));

  // the full table
  out.push(el("h3", { text: "Every student" }));
  out.push(el("p", { class: "small muted", text: `"Left to ask" counts past donors who have given through her before and aren't in ${cur.label} through her yet, each donor counted once. The button opens her list.` }));
  out.push(table(["Student", `${cur.label} $`, "Gifts", ...(hasTix ? ["Tickets"] : []), "New donors", "Back from last time", ...(prev ? [`${prev.label} $`] : []), ...(other ? [`${other.label} $`] : []), "Left to ask", ""],
    list.sort((a, b) => b.cur - a.cur || b.left - a.left).map(e => el("tr", null,
      td(e.name + (active.has(e.name) ? "" : " (not selling now)")), td(money(e.cur), true), td(num(e.curN), true), ...(hasTix ? [td(num(e.tix), true)] : []), td(num(e.fresh), true), td(num(e.back), true),
      ...(prev ? [td(e.prev ? money(e.prev) : "–", true)] : []), ...(other ? [td(e.other ? money(e.other) : "–", true)] : []), td(num(e.left), true),
      td(e.left ? el("button", { class: "btn small", type: "button", text: "Her list", onclick: () => { ST.tab = "lists"; ST.lists = { student: e.name }; render(); } }) : ""))).concat([(() => {
      const t = k => sum(list, e => e[k] || 0);
      return el("tr", { class: "ana-total" }, td("Total, " + num(list.length) + " students"), td(money(t("cur")), true), td(num(t("curN")), true), ...(hasTix ? [td(num(t("tix")), true)] : []), td(num(t("fresh")), true), td(num(t("back")), true),
        ...(prev ? [td(money(t("prev")), true)] : []), ...(other ? [td(money(t("other")), true)] : []), td(num(t("left")), true), td(""));
    })()])));
  return out;
}

/* ----- All campaigns ----- */
function viewHistory(M) {
  const out = [];
  const rows = M.camps.map((c, i) => {
    const ppl = M.people.filter(p => p.by.has(c)), amts = c.gifts.map(g => g.amt), raised = sum(amts), matched = sum(c.gifts, g => g.matched);
    const fresh = ppl.filter(p => p.firstCamp === c).length;
    const before = M.camps.filter(x => x.kind === c.kind && x.i < c.i).pop();
    const back = before ? M.people.filter(p => p.by.has(before) && p.by.has(c)).length : null, beforeN = before ? M.people.filter(p => p.by.has(before)).length : 0;
    return el("tr", null, td(c.label + (c.live ? " (live)" : "")), td(c.first ? `${shortDay(c.first)} to ${shortDay(c.last)}` : "totals only"), td(money(raised), true), td(matched > raised + 1 ? money(matched) : "–", true),
      td(c.summary ? "–" : num(c.gifts.length), true), td(num(ppl.length), true), td(money(raised / (ppl.length || 1)), true), td(c.summary ? "–" : money(median(amts)), true),
      td(i ? `${num(fresh)} (${pct(fresh, ppl.length)})` : "–", true), td(back != null ? `${num(back)} of ${num(beforeN)} (${pct(back, beforeN)})` : "–", true));
  });
  out.push(el("h3", { text: "Every campaign loaded" }), table(["Campaign", "Dates", "Raised", "With match", "Gifts", "Donors", "Avg per donor", "Median gift", "New donors", "Came back from the one before"], rows));
  out.push(el("p", { class: "small muted", text: "Raised is what donors gave, before matching and without tips. New donors gave for the first time in that campaign, counting only the campaigns loaded here. Came back compares with the same kind of campaign before it." }));
  // overlap between the kinds in each year
  const years = [...new Set(M.camps.map(c => c.year))];
  const both = years.map(y => { const s = M.camps.find(c => c.year === y && c.kind === "campaign"), r = M.camps.find(c => c.year === y && c.kind === "raffle"); if (!s || !r) return null;
    const ns = M.people.filter(p => p.by.has(s)).length, nr = M.people.filter(p => p.by.has(r)).length, nb = M.people.filter(p => p.by.has(s) && p.by.has(r)).length;
    return el("tr", null, td(String(y)), td(num(ns), true), td(num(nr), true), td(num(nb), true), td(pct(nb, nr), true)); }).filter(Boolean);
  if (both.length) out.push(el("h3", { text: "Spring campaign and raffle, same year" }), table(["Year", "Spring donors", "Raffle donors", "Gave to both", "Of raffle donors"], both));
  // top donors
  const top = [...M.people].sort((a, b) => b.total - a.total).slice(0, 40);
  out.push(el("h3", { text: "Top donors across all campaigns" }), table(["Name", ...M.camps.map(short), "Total", "Student"], top.map(p => el("tr", null,
    td(p.name), ...M.camps.map(c => td(p.by.has(c) ? money(p.by.get(c).amt) : "", true)), td(money(p.total), true), td(el("span", { class: "small", text: p.students[0] || "" }))))));
  out.push(el("p", { class: "small muted", text: M.camps.map(c => `${short(c)} = ${c.label}`).join(" · ") }));
  return out;
}

/* ----- Data ----- */
function viewData(M) {
  const out = [];
  // no accept filter: some pickers grey out a CauseMatch .csv when one is set; a file that isn't a donation list gets a toast
  const input = el("input", { type: "file", multiple: true, hidden: true, id: "anaFile" });
  input.addEventListener("change", e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) readFiles(f); });
  const drop = el("div", { class: "drop", id: "anaDrop" },
    el("div", { style: "display:grid;gap:4px;min-width:0" }, el("strong", { text: "Add CauseMatch donation exports" }),
      el("span", { class: "muted small", text: "Any campaign, any year, .csv or .xlsx. A workbook with a donation list sheet works too. This year's raffle export also loads on the Draw desk, so one upload updates the drawing, these numbers, the lists and the downloads. Files stay in this browser, saved on this device in a form that opens only after the organizer password." })),
    el("div", { class: "row" }, el("label", { class: "btn primary", for: "anaFile", text: "Choose files" }), input));
  ["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", e => { const f = [...e.dataTransfer.files]; if (f.length) readFiles(f); });
  out.push(drop);
  const live = liveTable();
  out.push(el("div", { class: "notice" + (live ? " good" : " warn"), text: live ? "The raffle file loaded on the Draw desk is included automatically, so the numbers follow each new export you load there." : "Load this year's raffle export on the Draw desk tab and it shows up here too." }));
  if (ST.pack) out.push(el("div", { class: "notice good", text: `The site's own data pack is loaded${ST.pack.built ? ", built " + ST.pack.built : ""}: ${ST.pack.tables.map(t => t.name).join(", ")}.` }));
  // which file each campaign comes from
  out.push(el("h3", { text: "Campaigns and where they come from" }), table(["Campaign", "Gifts", "Raised", "From"], M.camps.map(c => el("tr", null, td(c.label), td(c.summary ? "totals" : num(c.gifts.length), true), td(money(sum(c.gifts, g => g.amt)), true), td(el("span", { class: "small", text: c.src }))))));
  out.push(el("p", { class: "small muted", text: "When two files hold the same campaign, the newest one is used, so load a fresh export whenever you want the latest numbers." }));
  if (ST.tables.length) {
    out.push(el("h3", { text: "Files saved on this device" }), table(["File", "Rows", "Added", ""], ST.tables.map(t => el("tr", null, td(t.name), td(num(t.rows.length), true), td(t.added ? shortDay(t.added.slice(0, 10)) : ""),
      td(el("button", { class: "btn small", type: "button", text: "Remove", onclick: async () => { ST.tables = ST.tables.filter(x => x !== t); ST.dirty = true; await saveTables(); render(); } }))))));
    out.push(el("div", { class: "row" }, el("button", { class: "btn", type: "button", text: "Remove all files and marks from this device", onclick: async () => {
      ST.tables = []; ST.marks = {}; ST.dirty = true; await idbSet("tables", undefined); await idbSet("marks", undefined); toast("Removed from this device."); render(); } })));
  }
  // how names were matched
  out.push(el("h3", { text: "How names were matched" }));
  out.push(el("p", { class: "small muted", text: "Gifts are joined into one donor when they share an email or a phone number, or the same full name (titles like Mr. and Mrs. and \"and\" or \"&\" are ignored). Two people with the same name in different cities are kept apart. An office email or a phone used for three families or more doesn't join anyone. Donors are then joined into families (a husband and wife who give separately), with close calls on the Families tab. Student names typed differently across years are joined, and a \"Family\" label goes to the one student with that last name." }));
  const fix = M.studentFix || [];
  if (fix.length) out.push(el("h4", { text: "Student names joined" }), table(["As typed", "Counted as", "Why"], fix.map(f => el("tr", null, td(f.from), td(f.to), td(el("span", { class: "small", text: f.why }))))));
  const rv = M.review || [], label = { merged: "Joined", shared: "Joined, check", apart: "Kept apart", maybe: "Maybe the same" };
  const who = (p, g) => g ? [g.name, g.email || (g.phone ? fmtPhone(g) : ""), g.city].filter(Boolean).join(", ") : [p.name, p.email || (p.phone ? fmtPhone(p) : ""), p.city].filter(Boolean).join(", ");
  if (rv.length) {
    out.push(el("h4", { text: `Worth a look (${num(rv.length)})` }), el("p", { class: "small muted", text: "Close calls the rules made on their own. If one is wrong, tell Claude and the rule gets a fix." }));
    out.push(table(["", "One", "Other", "Why"], rv.slice(0, 300).map(r => el("tr", null, td(label[r.kind]), td(el("span", { class: "small", text: who(r.a, r.ga) })), td(el("span", { class: "small", text: who(r.b, r.gb) })), td(el("span", { class: "small", text: r.why }))))));
  }
  out.push(el("p", { class: "small muted", text: "Every view uses the raffles only; spring campaign files stay saved here but are left out of the numbers. Where the files are: the 2023 to 2025 workbook is \"TGA CAMPAIGN DATA 23-25.xlsx\" in Aaron's OneDrive; the spring 2026 and raffle 2025 export is in the TGA finance Drive under TGA Campaigns and Raffles, folder 05; each campaign's export can also be downloaded from CauseMatch." }));
  return out;
}

/* ----- Families ----- */
// a husband who gave last year and a wife who gave this year are one family, so nobody calls him as if he'd stopped
function viewFamilies(M) {
  const F = M.fam, out = [], Q = ST.fam || (ST.fam = { q: "", show: 40 });
  const keyOf = m => m.key;
  const gaveText = p => history(p, M) || "–";
  const who = p => el("div", { class: "ana-fam-side" },
    el("strong", { text: p.name }),
    p.members.length > 1 ? el("div", { class: "small", text: "People: " + p.members.map(m => m.name).join(", ") }) : p.names.length ? el("div", { class: "small muted", text: "Also as " + p.names.slice(0, 3).join(", ") }) : null,
    el("div", { class: "small", text: "Gave: " + gaveText(p) }),
    p.students.length ? el("div", { class: "small muted", text: "Through " + p.students.slice(0, 3).join(", ") }) : null,
    el("div", { class: "small muted", text: contactLine(p) + (p.city ? " · " + p.city : "") }));
  const contactShared = p => p.members.some(m => m.nameN.size > 1 && new Set([...m.nameN.keys()].map(n => nameKey(n).split(" ")[0])).size > 1);
  const joined = M.people.filter(p => p.members.length > 1 || contactShared(p)).sort((a, b) => b.total - a.total);
  out.push(el("p", { class: "small muted", text: "One family is one donor in every list here: gifts from a husband one year and his wife the next count together, so nobody is asked as if they'd stopped giving. Gifts that share a phone number or an email are always one family. Couples named on a gift (\"Moshe & Rivka Cohen\") or listed together in TGA's QuickBooks are joined on their own. Close calls wait below for you. What you choose here goes to every organizer desk." }));
  out.push(el("div", { class: "stats" },
    stat(num(F.pending.length), "to confirm", F.pending.length ? "warn" : ""),
    stat(num(M.people.filter(p => p.members.length > 1).length), "families joined from two or more donors"),
    stat(num(M.people.filter(contactShared).length), "share one phone or email under different names"),
    stat(num(F.kept.length), "kept apart by you")));
  // to confirm
  out.push(el("h3", { text: F.pending.length ? `To confirm (${F.pending.length})` : "Nothing to confirm" }));
  if (F.pending.length) out.push(el("p", { class: "small muted", text: "Each one is two donors that might be one family. Same family joins them everywhere; Not the same keeps them apart and stops asking." }));
  for (const x of F.pending) {
    const cross = [];
    for (const a of x.fa.members) for (const b of x.fb.members) cross.push([keyOf(a), keyOf(b)]);
    out.push(el("div", { class: "ana-fam" },
      el("div", { class: "ana-fam-pair" }, who(x.fa), el("div", { class: "ana-fam-and", text: "and" }), who(x.fb)),
      el("div", { class: "small" }, el("strong", { text: "Clues: " }), x.why.join("; ") + "."),
      el("div", { class: "row" },
        el("button", { class: "btn primary small", type: "button", text: "Same family", onclick: () => famDecide([[keyOf(x.a), keyOf(x.b)]], "same", `${x.fa.name} and ${x.fb.name} are one family now.`) }),
        el("button", { class: "btn small", type: "button", text: "Not the same", onclick: () => famDecide(cross, "apart", `${x.fa.name} and ${x.fb.name} stay apart.`) }))));
  }
  // joined
  out.push(el("h3", { text: `Families joined (${num(joined.length)})` }));
  out.push(el("p", { class: "small muted", text: "Why each was joined is under it. If one is wrong, Split off takes that person out of the family." }));
  const search = el("input", { type: "search", placeholder: "Find a name, email or phone", value: Q.q, "aria-label": "Find a family", style: "flex:1;min-width:200px" });
  search.addEventListener("input", () => { Q.q = search.value; Q.show = 40; const pos = search.selectionStart; render(); const s2 = ST.root.querySelector('.ana-body input[type="search"]'); if (s2) { s2.focus(); try { s2.setSelectionRange(pos, pos); } catch {} } });
  out.push(el("div", { class: "row" }, search));
  const q = Q.q.trim().toLowerCase();
  const list = joined.filter(p => !q || [p.name, ...p.names, ...p.emails, ...(p.phoneList || []).map(x => x.phone)].join(" ").toLowerCase().includes(q));
  for (const p of list.slice(0, Q.show)) {
    const reasons = [...new Set(p.famWhy.map(e => e.why))];
    if (contactShared(p)) reasons.unshift("the same phone or email was used under different names");
    out.push(el("div", { class: "ana-fam" },
      el("div", { class: "row", style: "justify-content:space-between;align-items:baseline" }, el("strong", { text: p.name }), el("span", { class: "small muted", text: "Gave: " + gaveText(p) })),
      p.members.length > 1 ? el("div", { class: "ana-fam-members" }, p.members.map(m => el("div", { class: "row small", style: "justify-content:space-between" },
        el("span", null, el("strong", { text: m.name }), " · " + [...new Set(m.gifts.map(g => g.email).filter(Boolean))].concat([...new Set(m.gifts.map(g => g.phone).filter(Boolean))]).slice(0, 3).join(" · ")),
        el("button", { class: "btn small", type: "button", text: "Split off", onclick: () => famDecide(p.members.filter(o => o !== m).map(o => [keyOf(m), keyOf(o)]), "apart", `${m.name} is split off from ${p.name}.`) })))) :
        el("div", { class: "small muted", text: "Names: " + [p.name, ...p.names].join(", ") + " · " + contactLine(p) }),
      el("div", { class: "small muted", text: "Why: " + reasons.join("; ") + "." })));
  }
  if (list.length > Q.show) out.push(el("div", { class: "row" }, el("button", { class: "btn", type: "button", text: `Show more (${num(list.length - Q.show)} left)`, onclick: () => { Q.show += 40; render(); } })));
  // by hand
  out.push(el("h3", { text: "Join two donors by hand" }));
  out.push(el("p", { class: "small muted", text: "For a family the clues missed. Pick both names from the list." }));
  const opts = F.persons.filter(m => m.name).map(m => ({ label: `${m.name}${m.gifts[0] && m.gifts[0].city ? " (" + m.gifts[0].city + ")" : ""}`, key: m.key }));
  const seenL = new Map(); for (const o of opts) { let l = o.label, i = 2; while (seenL.has(l)) l = `${o.label} #${i++}`; o.label = l; seenL.set(l, o.key); }
  const dl = el("datalist", { id: "anaFamNames" }, opts.map(o => el("option", { value: o.label })));
  const i1 = el("input", { list: "anaFamNames", placeholder: "First donor", "aria-label": "First donor", style: "flex:1;min-width:180px" });
  const i2 = el("input", { list: "anaFamNames", placeholder: "Second donor", "aria-label": "Second donor", style: "flex:1;min-width:180px" });
  out.push(dl, el("div", { class: "row" }, i1, i2, el("button", { class: "btn", type: "button", text: "Join", onclick: () => {
    const a = seenL.get(i1.value.trim()), b = seenL.get(i2.value.trim());
    if (!a || !b) { toast("Pick both names from the list."); return; }
    if (a === b) { toast("That's the same donor twice."); return; }
    famDecide([[a, b]], "same", `${i1.value.trim()} and ${i2.value.trim()} are one family now.`);
  } })));
  // kept apart
  if (F.kept.length) {
    out.push(el("h3", { text: `Kept apart (${F.kept.length})` }));
    out.push(table(["One", "Other", "Since", ""], F.kept.filter(d => d.pa && d.pb).map(d => el("tr", null, td(d.pa.name), td(d.pb.name), td(shortDay(String(d.at).slice(0, 10))),
      td(el("button", { class: "btn small", type: "button", text: "Undo", onclick: () => famDecide([[d.pa.key, d.pb.key]], "clear", `${d.pa.name} and ${d.pb.name} can be matched again.`) }))))));
  }
  return out;
}
/* ---------- Hooks used by the desk ---------- */
window.TGAAnalysis = {
  async mount(root, ctx) {
    ST.root = root; ST.ctx = ctx; ST.loaded = false; ST.dirty = true;
    try { ST.tab = sessionStorage.getItem("tga-raffle:anaTab") || ST.tab; } catch {}
    root.replaceChildren(el("p", { class: "muted", text: "Opening the campaign data…" }));
    if (!signingKeyBytes()) { root.replaceChildren(el("div", { class: "notice warn", text: "Sign in again to open the campaign data." })); return; }
    await loadDevice();
    if (!ST.packTried) { ST.packTried = true; ST.pack = await openPack(); }
    ST.loaded = true; shell(); render();
    famStart();
  },
  shown() { render(); },
  // the desk's one upload button: every file feeds the analysis, and this year's raffle also loads the Draw desk
  async upload(files) { if (!ST.loaded) return null; return readFiles(files, { quiet: true }); },
  liveChanged() { ST.dirty = true; if (ST.root && ST.root.offsetParent !== null) render(); },
  reset() { Object.assign(ST, { tables: [], pack: null, packTried: false, model: null, dirty: true, marks: {}, loaded: false, root: null }); DEV_KEY = null; FAM_KEYS = null; Object.assign(FAM, { decs: [], seen: new Set(), queue: [], started: false }); },
  _core: { parseWhen, trimTable, giftsFrom, build, segment, series, anchorDay, launchDay, perkKind, ticketsFor, suggestAsk, kinds, tickets, nameKey, ownerFor, activeStudents, thruText, giftTickets, short, raffleTables, studentLists, contactLine, opportunities },
};
})();
