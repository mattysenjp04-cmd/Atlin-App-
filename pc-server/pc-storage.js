// Lets the Atlin app run from the office PC: gives it the same "claude.use" storage it has on claude.ai,
// but keeps the data on the PC (server.js saves it in this folder).
(function () {
  if (window.claude && window.claude.use) return;
  const docs = new Map();          // path -> data
  // Speed: each collection keeps its own list of paths, each document keeps its JSON text,
  // and only listeners whose documents changed are checked after a save or an update from another device.
  const cols = new Map();          // collection path -> Set of document paths (same order as docs)
  const json = new Map();          // path -> JSON text of its data (made when first needed)
  let dirty = new Set(), allDirty = false;
  let seq = 0, epoch = "", loaded = null;
  const colListeners = new Set();  // {col, cb, seen:Map(id->json), opts}
  const docListeners = new Set();  // {path, cb, last}
  const parentOf = p => p.slice(0, p.lastIndexOf("/"));
  const idOf = p => p.slice(p.lastIndexOf("/") + 1);
  const clone = x => x == null ? x : JSON.parse(JSON.stringify(x));
  const META = { fromCache: false, hasPendingWrites: false };

  function put(p, d) {
    if (!docs.has(p)) { const c = parentOf(p); let s = cols.get(c); if (!s) cols.set(c, s = new Set()); s.add(p); }
    docs.set(p, d); json.delete(p); dirty.add(p);
  }
  function drop(p) {
    if (!docs.has(p)) return;
    docs.delete(p); json.delete(p); dirty.add(p);
    const c = parentOf(p), s = cols.get(c); if (s) { s.delete(p); if (!s.size) cols.delete(c); }
  }
  function clearAll() { docs.clear(); cols.clear(); json.clear(); allDirty = true; }
  function jsonOf(p) {
    let j = json.get(p);
    if (j === undefined && docs.has(p)) { j = JSON.stringify(docs.get(p)); if (j !== undefined) json.set(p, j); }
    return j;
  }
  function mkDoc(path) {
    const has = docs.has(path), d = docs.get(path), j = has ? jsonOf(path) : undefined;
    return { id: idOf(path), ref: { path }, exists: has, metadata: META, data: () => has ? (j === undefined ? d : JSON.parse(j)) : undefined };
  }
  function colDocs(col, opts) {
    const s = cols.get(col);
    let list = s ? Array.from(s) : [];
    if (opts && opts.order) {
      const [f, dir] = opts.order, m = dir === "desc" ? -1 : 1;
      list.sort((a, b) => { const x = (docs.get(a) || {})[f], y = (docs.get(b) || {})[f]; return x === y ? 0 : (x > y ? m : -m); });
    }
    if (opts && opts.limit) list = list.slice(0, opts.limit);
    return list;
  }
  function colSnap(L) {
    const paths = colDocs(L.col, L.opts), now = new Map(), changes = [];
    paths.forEach(p => {
      const j = jsonOf(p), id = idOf(p);
      now.set(id, j);
      if (!L.seen.has(id)) changes.push({ type: "added", doc: mkDoc(p) });
      else if (L.seen.get(id) !== j) changes.push({ type: "modified", doc: mkDoc(p) });
    });
    for (const id of L.seen.keys()) if (!now.has(id)) {
      changes.push({ type: "removed", doc: { id, exists: false, metadata: META, data: () => undefined } });
    }
    const first = !L.started; L.started = true; L.seen = now;
    if (!first && !changes.length) return null;
    const ds = paths.map(mkDoc);
    return { docs: ds, size: ds.length, empty: !ds.length, metadata: META, docChanges: () => changes, forEach: f => ds.forEach(f) };
  }
  function notify() {
    const d = dirty, all = allDirty;
    dirty = new Set(); allDirty = false;
    const dc = new Set();
    d.forEach(p => dc.add(parentOf(p)));
    colListeners.forEach(L => {
      if (L.started && !all && !dc.has(L.col)) return; // nothing in this collection changed
      const s = colSnap(L); if (s) try { L.cb(s) } catch (e) { console.error(e) }
    });
    docListeners.forEach(L => {
      if (L.started && !all && !d.has(L.path)) return;
      const j = jsonOf(L.path);
      if (L.started && j === L.last) return;
      L.started = true; L.last = j;
      try { L.cb(mkDoc(L.path)) } catch (e) { console.error(e) }
    });
  }
  function apply(changes) {
    changes.forEach(c => { if (c.d === null || c.d === undefined) drop(c.p); else put(c.p, c.d) });
  }
  async function poll() {
    for (;;) {
      try {
        const r = await fetch("/api/db?since=" + seq + "&e=" + epoch, { cache: "no-store" });
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        if (j.full) clearAll();
        apply(j.changes); seq = j.seq; epoch = j.epoch || "";
        if (j.changes.length || j.full) notify();
      } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
    }
  }
  function load() {
    if (!loaded) loaded = (async () => {
      for (;;) {
        try {
          const r = await fetch("/api/db?since=0", { cache: "no-store" });
          const j = await r.json(); apply(j.changes); seq = j.seq; epoch = j.epoch || ""; break;
        } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
      }
      poll();
    })();
    return loaded;
  }
  async function send(body) {
    let r;
    try { r = await fetch("/api/db", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
    catch (x) { const e = new Error("can't reach the PC"); e.code = "unavailable"; throw e; }
    if (!r.ok) { const e = new Error("save failed"); e.code = r.status === 413 ? "resource_exhausted" : "unavailable"; throw e; }
    return r.json();
  }
  function query(col, opts) {
    return {
      orderBy: (f, dir) => query(col, Object.assign({}, opts, { order: [f, dir || "asc"] })),
      limit: n => query(col, Object.assign({}, opts, { limit: n })),
      doc: id => docRef(col + "/" + id),
      async get() { await load(); const ds = colDocs(col, opts).map(mkDoc); return { docs: ds, size: ds.length, empty: !ds.length, metadata: META, forEach: f => ds.forEach(f) }; },
      async add(data) { const id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36); await docRef(col + "/" + id).set(data); return docRef(col + "/" + id); },
      onSnapshot(cb, err) {
        const L = { col, cb, opts, seen: new Map(), started: false };
        colListeners.add(L);
        load().then(() => { if (colListeners.has(L)) { const s = colSnap(L); if (s) cb(s) } });
        return () => colListeners.delete(L);
      }
    };
  }
  function docRef(path) {
    return {
      id: idOf(path), path,
      async get() { await load(); return mkDoc(path); },
      async set(data) { await load(); const j = await send({ op: "set", path, data }), t = JSON.stringify(data); put(path, t === undefined ? data : JSON.parse(t)); if (t !== undefined) json.set(path, t); notify(); return j; },
      async update(data) { await load(); const d = Object.assign({}, docs.get(path) || {}, data); return this.set(d); },
      async delete() { await load(); await send({ op: "delete", path }); drop(path); notify(); },
      async acquire(o) { const j = await send({ op: "acquire", path, holder: o && o.holder, ttlMs: o && o.ttlMs }); return { acquired: !!j.acquired }; },
      async release(o) { await send({ op: "release", path, holder: o && o.holder }); },
      onSnapshot(cb, err) {
        const L = { path, cb, started: false, last: undefined };
        docListeners.add(L);
        load().then(() => { if (docListeners.has(L)) { L.started = true; L.last = jsonOf(path); cb(mkDoc(path)) } });
        return () => docListeners.delete(L);
      }
    };
  }
  const db = { collection: p => query(p, {}), doc: p => docRef(p) };
  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || "application/octet-stream" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename || "download";
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 2000);
      return { ok: true };
    }
  };
  window.claude = Object.assign(window.claude || {}, {
    async use(name) { if (name === "db") { load(); return db; } if (name === "downloads") return downloads; return null; }
  });
})();
