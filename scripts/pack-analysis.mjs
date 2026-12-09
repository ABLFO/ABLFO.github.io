// Seals campaign donation tables to the organizer key, for the Campaign analysis tab.
// Usage: node scripts/pack-analysis.mjs tables.json [index.html] > data/analysis.pack
// tables.json is [{ name, header: [...], rows: [[...], ...] }, ...], already trimmed to the columns the tab uses,
// or { tables: [...], qb: [...] } where qb is TGA's QuickBooks couples ({ last, a: [first], b: [first], label }).
// Only the holder of the organizer password can open the result: the browser derives the
// key from the organizer signing key that the password unlocks. Never commit tables.json.
import fs from "fs";
import zlib from "zlib";
const [tablesPath, indexPath = new URL("../index.html", import.meta.url).pathname] = process.argv.slice(2);
if (!tablesPath) { console.error("usage: node scripts/pack-analysis.mjs tables.json [index.html]"); process.exit(1); }
const html = fs.readFileSync(indexPath, "utf8");
const cfg = JSON.parse(html.match(/<script id="raffle-config" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const { subtle, getRandomValues } = globalThis.crypto;
const b64 = u => Buffer.from(u).toString("base64");
const input = JSON.parse(fs.readFileSync(tablesPath, "utf8"));
const tables = Array.isArray(input) ? input : input.tables, qb = Array.isArray(input) ? [] : input.qb || [];
const built = new Date().toISOString().slice(0, 10);
const plain = zlib.gzipSync(Buffer.from(JSON.stringify({ built, tables, qb })));
const pub = await subtle.importKey("jwk", { ...cfg.pub, ext: true }, { name: "ECDH", namedCurve: "P-256" }, false, []);
const eph = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const bits = await subtle.deriveBits({ name: "ECDH", public: pub }, eph.privateKey, 256);
const salt = getRandomValues.call(globalThis.crypto, new Uint8Array(16)), iv = getRandomValues.call(globalThis.crypto, new Uint8Array(12));
const hk = await subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
const aes = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode("tga-analysis-pack-v1") }, hk, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
const ct = await subtle.encrypt({ name: "AES-GCM", iv }, aes, plain);
const epk = await subtle.exportKey("jwk", eph.publicKey);
process.stdout.write(JSON.stringify({ v: 1, built, z: true, epk: { kty: epk.kty, crv: epk.crv, x: epk.x, y: epk.y }, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) }));
