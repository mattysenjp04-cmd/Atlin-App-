// Atlin stock app server: shows the app (index.html) and keeps all shared data in this folder.
// Run: node server.js   (port 3000). Data: atlin-db.json, daily copies in backups\.
const http = require("http");
const https = require("https");
const net = require("net");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const DIR = __dirname;
const PORT = +process.env.PORT || 3000;
const APP = path.join(DIR, "index.html");
const SHIM = path.join(DIR, "pc-storage.js");
const DB = path.join(DIR, "atlin-db.json");
const BACKUPS = path.join(DIR, "backups");
const KEEP_BACKUPS = 60;
const MAX_DOC = 1e6;

function log(msg) {
  try { fs.appendFileSync(path.join(DIR, "server.log"), new Date().toISOString() + " " + msg + "\n"); } catch (e) {}
}

// store: { seq, docs: {path: {d, s}}, gone: {path: s} }
let store = { seq: 0, docs: {}, gone: {} };
try { store = JSON.parse(fs.readFileSync(DB, "utf8")); } catch (e) {}
if (!store.epoch) { store.epoch = Date.now().toString(36); setTimeout(saveNow, 0); }
const locks = new Map();

let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow() {
  try {
    if (fs.existsSync(DB)) {
      fs.mkdirSync(BACKUPS, { recursive: true });
      const f = path.join(BACKUPS, "atlin-db-" + new Date().toISOString().slice(0, 10) + ".json");
      if (!fs.existsSync(f)) fs.copyFileSync(DB, f);
      const all = fs.readdirSync(BACKUPS).filter(x => x.startsWith("atlin-db-")).sort();
      while (all.length > KEEP_BACKUPS) fs.unlinkSync(path.join(BACKUPS, all.shift()));
    }
    fs.writeFileSync(DB + ".tmp", JSON.stringify(store));
    fs.renameSync(DB + ".tmp", DB);
  } catch (e) { log("save error " + e.message); }
}

const waiting = new Set();
function wake() {
  for (const w of waiting) { waiting.delete(w); clearTimeout(w.t); w.done(); }
}
function changesSince(since, ep) {
  const out = [];
  if (ep && ep !== store.epoch) since = 0; // data was re-imported: send everything
  if (since > store.seq) since = 0; // data file was replaced: send everything
  for (const p in store.docs) if (store.docs[p].s > since) out.push({ p, d: store.docs[p].d });
  if (since > 0) for (const p in store.gone) if (store.gone[p] > since) out.push({ p, d: null });
  return { seq: store.seq, epoch: store.epoch, full: since === 0, changes: out };
}
function setDoc(p, d) {
  store.seq++;
  if (d === null) { delete store.docs[p]; store.gone[p] = store.seq; }
  else { store.docs[p] = { d, s: store.seq }; delete store.gone[p]; }
}

const okPath = p => typeof p === "string" && p.length < 400 && /^[^/]+(\/[^/]+)+$/.test(p) && !p.split("/").some(s => s === "." || s === "..");

// Speed: replies over 1 KB are sent compressed to browsers that accept it (all do); the page and data arrive several times faster.
function send(res, code, body, type, extra) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const head = Object.assign({ "Content-Type": type || "application/json; charset=utf-8", "Cache-Control": "no-store" }, extra || {});
  const req = res.req;
  if (text.length > 1024 && req && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    return zlib.gzip(text, { level: 6 }, (err, buf) => {
      if (err) { res.writeHead(code, head); return res.end(text); }
      res.writeHead(code, Object.assign(head, { "Content-Encoding": "gzip", "Vary": "Accept-Encoding" }));
      res.end(buf);
    });
  }
  res.writeHead(code, head);
  res.end(text);
}
// The app page is read again only when index.html or pc-storage.js changes on disk, and phones that
// already have the current page are told "not changed" instead of downloading it again.
let page = null;
function appPage() {
  const a = fs.statSync(APP), b = fs.statSync(SHIM), key = a.mtimeMs + ":" + a.size + ":" + b.mtimeMs + ":" + b.size;
  if (!page || page.key !== key) {
    // Add the PC storage script in front of the app's own code, so a new index.html can be dropped in as it is.
    let html = fs.readFileSync(APP, "utf8");
    html = html.replace(/<head([^>]*)>/i, m => m + '\n<script src="/pc-storage.js"></script>');
    page = { key, html, etag: '"' + crypto.createHash("sha1").update(html).digest("base64").slice(0, 20) + '"' };
  }
  return page;
}
function readBody(req, cb) {
  let body = "", size = 0;
  req.on("data", c => { size += c.length; if (size > 30e6) req.destroy(); else body += c; });
  req.on("end", () => { let j = null; try { j = JSON.parse(body); } catch (e) {} cb(j); });
}

function handler(req, res) {
  const [url, qs] = req.url.split("?");
  try {
    if (req.method === "GET" && (url === "/" || url === "/index.html")) {
      const pg = appPage();
      if (req.headers["if-none-match"] === pg.etag) { res.writeHead(304, { "ETag": pg.etag, "Cache-Control": "no-cache" }); return res.end(); }
      return send(res, 200, pg.html, "text/html; charset=utf-8", { "ETag": pg.etag, "Cache-Control": "no-cache" });
    }
    if (req.method === "GET" && url === "/pc-storage.js") {
      return send(res, 200, fs.readFileSync(SHIM, "utf8"), "text/javascript; charset=utf-8");
    }
    if (url === "/api/db" && req.method === "GET") {
      const q = new URLSearchParams(qs || ""), since = +q.get("since") || 0, ep = q.get("e") || "";
      if (since === 0 || since !== store.seq || (ep && ep !== store.epoch)) return send(res, 200, changesSince(since, ep));
      const w = { done: () => send(res, 200, changesSince(since, ep)) };
      w.t = setTimeout(() => { waiting.delete(w); w.done(); }, 25000);
      waiting.add(w);
      req.on("close", () => { if (waiting.has(w)) { waiting.delete(w); clearTimeout(w.t); } });
      return;
    }
    if (url === "/api/db" && req.method === "POST") {
      return readBody(req, m => {
        if (!m || !okPath(m.path)) return send(res, 400, { error: "bad request" });
        if (m.op === "set") {
          if (!m.data || typeof m.data !== "object") return send(res, 400, { error: "bad data" });
          if (JSON.stringify(m.data).length > MAX_DOC) return send(res, 413, { error: "too large" });
          setDoc(m.path, m.data);
        } else if (m.op === "delete") {
          if (!store.docs[m.path]) return send(res, 200, { seq: store.seq });
          setDoc(m.path, null);
        } else if (m.op === "acquire") {
          const now = Date.now(), l = locks.get(m.path);
          if (l && l.until > now && l.holder !== m.holder) return send(res, 200, { acquired: false });
          locks.set(m.path, { holder: m.holder, until: now + Math.min(+m.ttlMs || 2000, 60000) });
          return send(res, 200, { acquired: true });
        } else if (m.op === "release") {
          const l = locks.get(m.path); if (l && l.holder === m.holder) locks.delete(m.path);
          return send(res, 200, { ok: true });
        } else return send(res, 400, { error: "bad op" });
        saveSoon(); wake();
        send(res, 200, { seq: store.seq });
      });
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    log("error " + e.message);
    send(res, 500, { error: "server error" });
  }
}

// One port for both: browsers that insist on https get a secure page (self-signed certificate), others plain http.
const plain = http.createServer(handler);
let secure = null;
try {
  secure = https.createServer({ key: fs.readFileSync(path.join(DIR, "cert", "key.pem")), cert: fs.readFileSync(path.join(DIR, "cert", "cert.pem")) }, handler);
} catch (e) { log("no certificate, https off: " + e.message); }
net.createServer(sock => {
  sock.once("data", buf => {
    sock.pause();
    const target = buf[0] === 0x16 && secure ? secure : plain;
    target.emit("connection", sock);
    sock.unshift(buf);
    sock.resume();
  });
  sock.on("error", () => {});
}).listen(PORT, "0.0.0.0", () => log("listening on port " + PORT + (secure ? " (http and https)" : "")));

process.on("SIGINT", () => { saveNow(); process.exit(0); });
