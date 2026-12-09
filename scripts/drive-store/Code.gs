/*
  TGA Raffle Desk: shared storage in TGA's Google Drive.

  Paste this whole file into a new Apps Script project made while signed in to TGA's Google account,
  and deploy it as a web app (Execute as: Me, Who has access: Anyone).
  Steps are in README.md beside this file.

  What it does:
  - keeps one private folder, "TGA Raffle Desk (private)", in this account's My Drive. It is never shared.
  - stores and returns files for the raffle desk. Every value arrives already encrypted by the desk,
    with a key only a signed-in organizer has, so the folder holds only scrambled text.
  - answers only calls signed with the organizer key. "Anyone" in the deployment means anyone can reach the
    address, not read anything: an unsigned or wrongly signed call gets "denied".
*/

// Optional. To connect the desk, either run openSetup below and press Connect on the desk within 10 minutes,
// or pick a phrase of 8 or more characters here and type it once on the desk. Either way it's used only once.
const SETUP_PHRASE = "CHANGE-ME";

const FOLDER_NAME = "TGA Raffle Desk (private)";
const MAX_SKEW_MS = 10 * 60 * 1000;   // a signed call older or newer than 10 minutes is refused
const MAX_BYTES = 40 * 1024 * 1024;

function doGet() { return out({ ok: true, service: "tga-raffle-store" }); }

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, code: "bad_request" }); }
  const props = PropertiesService.getScriptProperties();
  const key64 = props.getProperty("AUTH_KEY");
  if (req.op === "ping") return out({ ok: true, claimed: !!key64 });
  if (req.op === "claim") return claim(req, props, key64);
  if (!key64) return out({ ok: false, code: "unclaimed" });
  if (!verify(req, key64)) return out({ ok: false, code: "denied" });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // each signed call works once: a copy sent again within the 10 minutes is refused
    const cache = CacheService.getScriptCache(), seen = "sig:" + String(req.sig).slice(0, 200);
    if (cache.get(seen)) return out({ ok: false, code: "denied" });
    cache.put(seen, "1", 1200);
    const folder = getFolder(props);
    const name = fileName(req.key || "");
    if (req.op === "get") {
      const f = findFile(folder, name);
      return out(f ? { ok: true, found: true, data: f.getBlob().getDataAsString(), rev: rev(f) } : { ok: true, found: false });
    }
    if (req.op === "put") {
      if (!req.key) return out({ ok: false, code: "bad_request" });
      if (String(req.data || "").length > MAX_BYTES) return out({ ok: false, code: "too_large" });
      let f = findFile(folder, name);
      if (req.arg && f && rev(f) !== String(req.arg)) return out({ ok: false, code: "conflict", rev: rev(f) });
      if (req.arg && !f) return out({ ok: false, code: "conflict", rev: "" });
      // a new file each time, and the old one goes to Drive's trash, so the last few versions can be restored for 30 days
      const nf = folder.createFile(Utilities.newBlob(String(req.data), "text/plain", name));
      if (f) f.setTrashed(true);
      return out({ ok: true, rev: rev(nf) });
    }
    if (req.op === "list") {
      const prefix = fileName(req.arg || "").replace(/\.txt$/, "");
      const items = [], it = folder.getFiles();
      while (it.hasNext()) {
        const f = it.next(), n = f.getName();
        if (!n.endsWith(".txt") || n.indexOf(prefix) !== 0) continue;
        items.push({ key: decodeURIComponent(n.slice(0, -4)), rev: rev(f), size: f.getSize() });
      }
      return out({ ok: true, items: items });
    }
    if (req.op === "del") {
      const f = findFile(folder, name);
      if (f) f.setTrashed(true);   // to Drive's trash, where it can be restored for 30 days
      return out({ ok: true });
    }
    return out({ ok: false, code: "bad_request" });
  } finally { lock.releaseLock(); }
}

// The first desk to connect with the right phrase sets the key. Later claims are refused.
function claim(req, props, key64) {
  if (key64) return out({ ok: false, code: "already_claimed" });
  const phraseSet = !!SETUP_PHRASE && SETUP_PHRASE !== "CHANGE-ME" && SETUP_PHRASE.length >= 8;
  const byPhrase = phraseSet && String(req.phrase || "").trim() === SETUP_PHRASE;
  const byWindow = Number(props.getProperty("SETUP_OPEN_UNTIL") || 0) > Date.now();
  if (!byPhrase && !byWindow) return out({ ok: false, code: phraseSet && req.phrase ? "wrong_phrase" : "no_phrase" });
  if (!/^[A-Za-z0-9+/=]{40,}$/.test(String(req.authKey || ""))) return out({ ok: false, code: "bad_request" });
  props.setProperty("AUTH_KEY", req.authKey);
  props.deleteProperty("SETUP_OPEN_UNTIL");
  getFolder(props);
  return out({ ok: true, claimed: true });
}

// Run this once from the editor (Run, with openSetup picked) to let the desk connect without a phrase:
// for the next 10 minutes, pressing Connect on the signed-in desk links it. Only this account can run it.
function openSetup() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty("AUTH_KEY")) { Logger.log("Already connected. To connect again, delete the AUTH_KEY script property first."); return; }
  props.setProperty("SETUP_OPEN_UNTIL", String(Date.now() + 10 * 60 * 1000));
  getFolder(props);
  Logger.log("Setup is open for 10 minutes: press Connect on the raffle desk now.");
}

function verify(req, key64) {
  const ts = Number(req.ts);
  if (!ts || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return false;
  const msg = [req.op, req.key || "", ts, req.arg == null ? "" : String(req.arg), req.data == null ? "" : String(req.data)].join("\n");
  const mac = Utilities.computeHmacSha256Signature(Utilities.newBlob(msg).getBytes(), Utilities.base64Decode(key64));
  return same(Utilities.base64Encode(mac), String(req.sig || ""));
}
function same(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

function getFolder(props) {
  const id = props.getProperty("FOLDER_ID");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(FOLDER_NAME);
  f.setDescription("Private storage for the TGA raffle desk. Do not share this folder.");
  props.setProperty("FOLDER_ID", f.getId());
  return f;
}
function fileName(key) { return encodeURIComponent(String(key)).replace(/\*/g, "%2A") + ".txt"; }
function findFile(folder, name) { const it = folder.getFilesByName(name); return it.hasNext() ? it.next() : null; }
function rev(f) { return f.getId(); }   // each save is a new file, so its id names the version
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
