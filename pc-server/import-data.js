// Turns a "Download all data" file from the claude.ai app (atlin-export-DATE.json) into the PC's atlin-db.json.
// Use: stop the server, then: node import-data.js "C:\path\atlin-export-2026-12-15.json", then start the server.
const fs = require("fs");
const path = require("path");

const src = process.argv[2];
if (!src) { console.log("Give the export file's path."); process.exit(1); }
const X = JSON.parse(fs.readFileSync(src, "utf8"));
if (X.format !== "atlin-export") { console.log("This is not an Atlin export file."); process.exit(1); }

// Same document ids the app uses (copied from its shared-storage code).
const okSeg = s => /^[A-Za-z0-9_\-.~:@+]{1,120}$/.test(s) && s !== "." && s !== "..";
const hsh = s => { let a = 2166136261, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) ^ c) | 0 } return (a >>> 0).toString(36) + (b >>> 0).toString(36) };
const keyOf = (p, r) => { if (p === "clock") return "c" + hsh((r.worker || "") + "|" + (r.d || "")); const id = r && r.id != null ? String(r.id) : ""; return okSeg(id) ? id : "h" + hsh(id || JSON.stringify(r)) };
const BRP = id => id === "cpt" ? "" : "b/" + id + "/";

const store = { seq: 0, docs: {}, gone: {} };
const put = (p, d) => { store.seq++; store.docs[p] = { d, s: store.seq }; };
let counts = {};

for (const [bid, B] of Object.entries(X.branches || {})) {
  const P = BRP(bid);
  for (const [k, v] of Object.entries(B.v || {})) put(P + "v/" + k, { v });
  for (const [list, rows] of Object.entries(B.lists || {})) {
    rows.forEach((r, i) => put(P + "l/" + list + "/r/" + keyOf(list, r), { o: i, v: r }));
  }
  counts[B.name || bid] = (B.lists && B.lists.items || []).length + " products";
  put(P + "meta/rev", { t: Date.now() });
}
for (const d of X.dmi || []) { const { id, ...rest } = d; put("dmi/" + id, rest); }
let msgs = 0;
for (const [room, list] of Object.entries(X.chat || {})) for (const m of list) { const { id, ...rest } = m; put("chat/" + room + "/m/" + id, rest); msgs++; }

const DB = path.join(__dirname, "atlin-db.json");
if (fs.existsSync(DB)) {
  fs.mkdirSync(path.join(__dirname, "backups"), { recursive: true });
  fs.copyFileSync(DB, path.join(__dirname, "backups", "atlin-db-before-import-" + Date.now() + ".json"));
}
fs.writeFileSync(DB, JSON.stringify(store));
console.log("Imported " + store.seq + " records from export of " + X.exportedAt);
console.log(counts, msgs + " chat messages");
