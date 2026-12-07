/* Chat Room - Vercel/Supabase compatibility shim.
   Provides the same `window.root` API the UI code was written against:
   root.profanity / root.kv / root.superFetch / root.uploadPlugin / root.createServerSocket
   Realtime transport: Supabase Realtime (broadcast + presence).
   History/media: the app's own Supabase mirror (messages table) - unchanged.
   Translation: Google Translate via /api/translate (no key needed). */
window.generatorName = window.generatorName || "chat";
(function () {
"use strict";
var DEF_URL = "https://yvqndfyiwkegxkeolvoh.supabase.co";
var DEF_KEY = "sb_publishable_AVPKoEterodpUPjlLCn3RA_d6q3ZJNn";
var CFG = { url: DEF_URL, publicUrl: DEF_URL, key: DEF_KEY, proxy: false };
try {
  if (window.__SUPABASE_URL) { CFG.url = window.__SUPABASE_URL; CFG.publicUrl = window.__SUPABASE_URL; }
  if (window.__SUPABASE_ANON_KEY) CFG.key = window.__SUPABASE_ANON_KEY;
} catch (e) {}
var _createClientFn = (window.supabase && typeof window.supabase.createClient === "function")
  ? window.supabase.createClient
  : null;
var _createClientPromise = null;
function loadCreateClient() {
  if (_createClientFn) return Promise.resolve(_createClientFn);
  if (window.supabase && typeof window.supabase.createClient === "function") {
    _createClientFn = window.supabase.createClient;
    return Promise.resolve(_createClientFn);
  }
  if (!_createClientPromise) {
    _createClientPromise = import("https://esm.sh/@supabase/supabase-js@2.47.10").then(function (m) {
      _createClientFn = m && m.createClient ? m.createClient : null;
      return _createClientFn;
    }).catch(function () { return null; });
  }
  return _createClientPromise;
}
var configReady = new Promise(function (res) {
  var done = false;
  function fin() {
    if (!done) {
      done = true;
      window.__SB_API_URL = CFG.url;
      window.__SB_PUBLIC_URL = CFG.publicUrl;
      window.__SB_KEY = CFG.key;
      res(true);
    }
  }
  fetch("/api/config").then(function (r) { return r.json(); }).then(function (j) {
    if (j && j.url && j.key) {
      CFG.publicUrl = j.url;
      CFG.key = j.key;
      if (j.proxy && window.location && /^https?:$/i.test(window.location.protocol)) {
        CFG.proxy = true;
        CFG.url = window.location.origin + "/sb";
      } else {
        CFG.url = j.url;
      }
    }
    fin();
  }).catch(fin);
  setTimeout(fin, 2500);
});
window.__sbConfigReady = configReady;
function sbH() {
  return { apikey: CFG.key, Authorization: "Bearer " + CFG.key, "Content-Type": "application/json", Prefer: "return=minimal" };
}
function rest(path, method, body) {
  return configReady.then(function () {
    var opt = { method: method || "GET", headers: sbH() };
    if (body !== undefined) opt.body = JSON.stringify(body);
    return fetch(CFG.url + "/rest/v1/" + path, opt);
  });
}
function restJson(path) {
  return rest(path, "GET").then(function (r) { return r.json(); }).catch(function () { return null; });
}
var _sb = null;
function sbClient() {
  if (_sb) return _sb;
  if (!_createClientFn && window.supabase && typeof window.supabase.createClient === "function") {
    _createClientFn = window.supabase.createClient;
  }
  if (!_createClientFn) throw new Error("Supabase client library unavailable");
  _sb = _createClientFn(CFG.url, CFG.key);
  return _sb;
}
function sha256Hex(s) {
  var buf = new TextEncoder().encode(s);
  return crypto.subtle.digest("SHA-256", buf).then(function (d) {
    var h = "", b = new Uint8Array(d);
    for (var i = 0; i < b.length; i++) h += b[i].toString(16).padStart(2, "0");
    return h;
  });
}
function hashPass(pass, salt) { return sha256Hex(salt + "\0" + pass); }
var ADMIN_NAME = "admin";
var PROTECTED = [
  { name: "Anya", salt: "482212aa9240f0dcee8d4692e653fbf5", hash: "880ea8a131d2589e50f65ac7752481159ae837ec904edeb6dc3cb506e97d89a3" },
  { name: "Jonathan", salt: "8deed5a1a0fe04392742b7c36af5b757", hash: "cf5893331e6c67509878f31618428a0058eab189cc23075c5e8672c280d71a19" }
];
function protectedUser(name) {
  var ln = String(name || "").toLowerCase();
  for (var i = 0; i < PROTECTED.length; i++) if (PROTECTED[i].name.toLowerCase() === ln) return PROTECTED[i];
  return null;
}
var DELETED_NAME = "Deleted Account";
var BANNED_AVATAR = "https://user.uploads.dev/file/3bf59504a6ff80b5fff8a808243faf85.jpg";
var loginAttempts = {};
function hashPw(pw, uname) { return sha256Hex(String(uname).toLowerCase() + "\0" + pw); }
function acctKey(u) { return encodeURIComponent(String(u).toLowerCase()); }
function acctGet(uname) {
  return restJson("accounts?select=username,display,pass_hash,legacy&username=eq." + acctKey(uname)).then(function (r) {
    if (r === null || r === undefined) return null;
    return (Array.isArray(r) && r.length) ? r[0] : false;
  }).catch(function () { return null; });
}
function acctCreate(uname, display, hash) {
  return rest("accounts", "POST", { username: String(uname).toLowerCase(), display: display, pass_hash: hash || null, legacy: !hash }).then(function (r) {
    return r.ok;
  }).catch(function () { return false; });
}
function acctSetHash(uname, hash) {
  return rest("accounts?username=eq." + acctKey(uname), "PATCH", { pass_hash: hash, legacy: false }).then(function (r) { return r.ok; }).catch(function () { return false; });
}
function attemptsHit(uname) {
  var k = String(uname).toLowerCase(), now = Date.now();
  var rec = loginAttempts[k];
  if (rec && now - rec.t > 60000) rec = null;
  if (rec && rec.count >= 8) return true;
  loginAttempts[k] = { count: (rec ? rec.count : 0) + 1, t: rec ? rec.t : now };
  return false;
}
function attemptsClear(uname) { delete loginAttempts[String(uname).toLowerCase()]; }
function hasEmoji(s) {
  return /(?:\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF]|[\u00A9\u00AE\u2122\u2139\u2194-\u2199\u21A9\u21AA\u231A\u231B\u2328\u23CF\u23E9-\u23F3\u23F8-\u23FA\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB-\u25FE\u2600-\u27BF\u2934\u2935\u2B05-\u2B07\u2B1B\u2B1C\u2B50\u2B55\u3030\u303D\u3297\u3299\uFE0F\u200D\u20E3])/.test(s || "");
}
function nameValid(n) {
  if (!n || Array.from(n).length < 4 || hasEmoji(n)) return false;
  if (!/^[A-Za-z0-9 _-]+$/.test(String(n))) return false;
  const m = String(n).match(/[A-Za-z]/g);
  return !!m && m.length >= 4;
}
var PROF = [];
fetch("/profanity.json").then(function (r) { return r.json(); }).then(function (a) { if (Array.isArray(a)) PROF = a; }).catch(function () {});
function normName(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(.)\1+/g, "$1"); }
function nameHasBlacklisted(name) {
  var n = normName(name);
  if (!n) return false;
  for (var i = 0; i < PROF.length; i++) {
    var w = String(PROF[i]).toLowerCase();
    if (w.length < 4) { if (n === w) return true; continue; }
    if (n.indexOf(w) !== -1) return true;
  }
  return false;
}
function isEmoji(s) {
  if (typeof s !== "string" || !s) return false;
  var cps = [], i, ch;
  for (var ch of s) cps.push(ch.codePointAt(0));
  if (cps.length > 12) return false;
  var pict = 0;
  for (i = 0; i < cps.length; i++) {
    var c = cps[i];
    if (c >= 0x1F000 && c <= 0x1FAFF) { pict++; continue; }
    if (c >= 0x2600 && c <= 0x27BF) { pict++; continue; }
    if (c >= 0x2B00 && c <= 0x2BFF) { pict++; continue; }
    if (c >= 0x2190 && c <= 0x21FF) continue;
    if (c >= 0x2300 && c <= 0x23FF) continue;
    if (c >= 0x2900 && c <= 0x297F) continue;
    if (c >= 0x3030 && c <= 0x303D) continue;
    if (c === 0x00A9 || c === 0x00AE || c === 0x2122 || c === 0x2139 ||
        c === 0x203C || c === 0x2049 || c === 0x25AA || c === 0x25AB ||
        c === 0x25B6 || c === 0x25C0 || c === 0x25FB || c === 0x25FC ||
        c === 0x25FD || c === 0x25FE || c === 0x2B05 || c === 0x2B06 ||
        c === 0x2B07 || c === 0x2B1B || c === 0x2B1C || c === 0x2B50 ||
        c === 0x2B55 || c === 0x2934 || c === 0x2935) continue;
    if (c === 0x200D || c === 0x20E3) continue;
    if (c >= 0xFE00 && c <= 0xFE0F) { if (c === 0xFE0F) pict++; continue; }
    if (c >= 0xE0020 && c <= 0xE007F) continue;
    if (c === 0x23 || c === 0x2A || (c >= 0x30 && c <= 0x39)) continue;
    return false;
  }
  return pict > 0;
}
var _metaCache = {};
var _metaPending = {};
var META_TTL_MS = 2500;
function metaInvalidate(key) {
  if (key) { delete _metaCache[key]; delete _metaPending[key]; }
}
function metaGet(key, fb) {
  var now = Date.now();
  var hit = _metaCache[key];
  if (hit && (now - hit.t) < META_TTL_MS) {
    return Promise.resolve(hit.has ? hit.v : fb);
  }
  if (_metaPending[key]) {
    return _metaPending[key].then(function (res) { return res.has ? res.v : fb; });
  }
  var p = restJson("room_meta?select=value&key=eq." + encodeURIComponent(key)).then(function (r) {
    delete _metaPending[key];
    var has = Array.isArray(r) && r.length && r[0] && r[0].value !== undefined;
    var val = has ? r[0].value : undefined;
    _metaCache[key] = { t: Date.now(), has: has, v: val };
    return { has: has, v: val };
  }).catch(function () {
    delete _metaPending[key];
    return { has: false, v: undefined };
  });
  _metaPending[key] = p;
  return p.then(function (res) { return res.has ? res.v : fb; });
}
function metaSet(key, value) {
  _metaCache[key] = { t: Date.now(), has: true, v: value };
  delete _metaPending[key];
  return rest("room_meta", "POST", { key: key, value: value }).then(function (r) {
    if (r.ok) return true;
    return rest("room_meta?key=eq." + encodeURIComponent(key), "PATCH", { value: value }).then(function (r2) { return r2.ok; }).catch(function () { return false; });
  }).catch(function () { return false; });
}
function dmRowToMsg(row) {
  var meta = {};
  try { meta = JSON.parse(row.reply_to || "{}"); } catch (e) {}
  var kind = meta.s === "img" || meta.s === "voice" ? meta.s : "chat";
  var m = { t: kind, from: row.sender, ts: Number(row.ts) || 0, sb: true, id: meta.id ? "sb-" + meta.id : "sb-dm-" + row.id };
  if (meta.rp) m.replyTo = meta.rp;
  if (kind === "chat") m.text = row.text || "";
  else if (kind === "img") { m.url = row.url || ""; if (row.text) m.caption = row.text; }
  else { m.url = row.url || ""; m.dur = row.dur || 0; m.size = row.size || 0; }
  return { msg: m, meta: meta };
}
var _dmRowsCache = null;
var _dmRowsPending = null;
function dmRowsInvalidate() { _dmRowsCache = null; }
function dmRowsAll() {
  var now = Date.now();
  if (_dmRowsCache && (now - _dmRowsCache.t) < 1500) return Promise.resolve(_dmRowsCache.rows);
  if (_dmRowsPending) return _dmRowsPending;
  _dmRowsPending = restJson("messages?select=id,ts,sender,type,text,url,dur,size,reply_to&type=like.dm.*&order=ts.desc&limit=2000").then(function (r) {
    _dmRowsPending = null;
    var rows = Array.isArray(r) ? r : [];
    _dmRowsCache = { t: Date.now(), rows: rows };
    return rows;
  }).catch(function () {
    _dmRowsPending = null;
    return [];
  });
  return _dmRowsPending;
}
var TARGET_ALIAS = { zh: "zh-CN", "zh-cn": "zh-CN", fil: "tl", iw: "he" };
function normLangCode(code) {
  var c = String(code || "en").trim().toLowerCase();
  if (TARGET_ALIAS[c]) return TARGET_ALIAS[c];
  return c || "en";
}
function baseLangCode(code) {
  var c = normLangCode(code).toLowerCase();
  return c.split("-")[0];
}
function googleDirect(texts, target) {
  var tg = normLangCode(target);
  var tgBase = baseLangCode(tg);
  var jobs = texts.map(function (t) {
    var trimmed = String(t || "").trim();
    if (!trimmed) return Promise.resolve({ text: t, sameLang: true });
    var u = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" + encodeURIComponent(tg) + "&dt=t&q=" + encodeURIComponent(trimmed);
    return fetch(u).then(function (r) { if (!r.ok) throw new Error("gtx " + r.status); return r.json(); }).then(function (j) {
      var s = "";
      if (j && Array.isArray(j[0])) {
        for (var i = 0; i < j[0].length; i++) {
          if (j[0][i] && j[0][i][0]) s += j[0][i][0];
        }
      }
      var src = (j && typeof j[2] === "string") ? j[2] : "";
      var out = String(s || "").trim() || trimmed;
      var same = !!(src && baseLangCode(src) === tgBase && out.toLowerCase() === trimmed.toLowerCase());
      return { text: out, sameLang: same };
    }).catch(function () { return { text: trimmed, sameLang: false }; });
  });
  return Promise.all(jobs).then(function (res) {
    return {
      translations: res.map(function (x) { return x.text; }),
      sameLang: res.map(function (x) { return x.sameLang; })
    };
  });
}
function translateTexts(texts, target) {
  var list = Array.isArray(texts) ? texts.map(function (t) { return String(t == null ? "" : t); }) : [];
  if (!list.length) return Promise.resolve({ translations: [], sameLang: [] });
  var tg = normLangCode(target);
  function allUnchangedAndUnsure(res) {
    if (!res || !Array.isArray(res.translations) || res.translations.length !== list.length) return true;
    var sl = Array.isArray(res.sameLang) ? res.sameLang : [];
    for (var i = 0; i < list.length; i++) {
      if (sl[i]) return false;
      if (String(res.translations[i] || "").trim().toLowerCase() !== String(list[i] || "").trim().toLowerCase()) return false;
    }
    return true;
  }
  return fetch("/api/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texts: list, target: tg })
  }).then(function (r) {
    if (!r.ok) throw new Error("api " + r.status);
    return r.json();
  }).then(function (j) {
    if (j && Array.isArray(j.translations) && j.translations.length === list.length && !allUnchangedAndUnsure(j)) {
      return {
        translations: j.translations,
        sameLang: Array.isArray(j.sameLang) ? j.sameLang : list.map(function () { return false; })
      };
    }
    return googleDirect(list, tg);
  }).catch(function () {
    return googleDirect(list, tg);
  });
}
function kvStore(prefix) {
  return {
    get: function (k) { return Promise.resolve().then(function () { try { var v = localStorage.getItem("kv:" + prefix + ":" + k); return v == null ? null : JSON.parse(v); } catch (e) { return null; } }); },
    set: function (k, v) { return Promise.resolve().then(function () { try { localStorage.setItem("kv:" + prefix + ":" + k, JSON.stringify(v)); } catch (e) {} return true; }); },
    delete: function (k) { return Promise.resolve().then(function () { try { localStorage.removeItem("kv:" + prefix + ":" + k); } catch (e) {} return true; }); }
  };
}
function uploadBlob(blob) {
  var ext = "bin";
  var t = (blob && blob.type) || "";
  if (t.indexOf("jpeg") !== -1 || t.indexOf("jpg") !== -1) ext = "jpg";
  else if (t.indexOf("png") !== -1) ext = "png";
  else if (t.indexOf("gif") !== -1) ext = "gif";
  else if (t.indexOf("webp") !== -1) ext = "webp";
  else if (t.indexOf("ogg") !== -1 || t.indexOf("opus") !== -1) ext = "ogg";
  else if (t.indexOf("webm") !== -1) ext = "webm";
  else if (t.indexOf("mp4") !== -1 || t.indexOf("m4a") !== -1 || t.indexOf("aac") !== -1) ext = "m4a";
  var name = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10) + "." + ext;
  return configReady.then(function () {
    var headers = { apikey: CFG.key, Authorization: "Bearer " + CFG.key, "Content-Type": t || "application/octet-stream", "x-upsert": "true" };
    return fetch(CFG.url + "/storage/v1/object/chat-media/" + name, { method: "POST", headers: headers, body: blob }).then(function (r) {
      if (!r.ok) throw new Error("upload " + r.status);
      return { url: (CFG.publicUrl || CFG.url) + "/storage/v1/object/public/chat-media/" + name, error: null };
    });
  }).catch(function (e) { return { url: "", error: String((e && e.message) || e) }; });
}
function SupaSocket() {
  var self = this;
  self._et = new EventTarget();
  self.rpc = {};
  Object.keys(SupaSocket.prototype.rpc).forEach(function (k) {
    if (typeof SupaSocket.prototype.rpc[k] !== "function" || k.indexOf("__w_") === 0) return;
    self.rpc[k] = function (a) { return SupaSocket.prototype.rpc[k].call(self, a); };
  });
  self.readyState = 0;
  self._reconnectDone = false;
  self._myName = null;
  self._myUid = "";
  self._named = false;
  self._openResolve = null;
  self._openReject = null;
  self.opened = new Promise(function (res, rej) { self._openResolve = res; self._openReject = rej; });
  self._inbox = null;
  self._inboxName = null;
  self._room = null;
  self._rxCache = null;
  self._presenceSynced = false;
  self._presenceKey = "sock-" + Math.random().toString(36).slice(2) + "-" + Date.now().toString(36);
  self._presenceReadyResolve = null;
  self._presenceReady = new Promise(function (res) { self._presenceReadyResolve = res; });
  self._leaveTimers = {};
  self._simHidden = {};
  self._simAdded = {};
  self._kicksCache = {};
  self._joinedAt = 0;
  self._init();
}
SupaSocket.prototype.addEventListener = function (t, l, o) { return this._et.addEventListener(t, l, o); };
SupaSocket.prototype.removeEventListener = function (t, l, o) { return this._et.removeEventListener(t, l, o); };
SupaSocket.prototype.dispatchEvent = function (e) { return this._et.dispatchEvent(e); };
SupaSocket.prototype._normName = function (nm) {
  return String(nm || "").trim().toLowerCase();
};
SupaSocket.prototype._otherSessionsCount = function (name, excludeKey) {
  var target = this._normName(name);
  if (!target) return 0;
  var count = 0;
  try {
    var st = this._room ? this._room.presenceState() : {};
    for (var k in st) {
      if (excludeKey && k === excludeKey) continue;
      var arr = st[k] || [];
      for (var i = 0; i < arr.length; i++) {
        var n = arr[i] && arr[i].name;
        if (n && arr[i].named !== false && this._normName(n) === target) {
          count++;
          break;
        }
      }
    }
  } catch (e) {}
  return count;
};
SupaSocket.prototype._cancelLeave = function (nm) {
  var low = this._normName(nm);
  if (!low || !this._leaveTimers || !this._leaveTimers[low]) return;
  try { clearTimeout(this._leaveTimers[low]); } catch (e) {}
  delete this._leaveTimers[low];
};
SupaSocket.prototype._suppressLeave = function (nm) {
  var low = this._normName(nm);
  if (!low) return;
  this._renameCool = this._renameCool || window.__presRenameCool || {};
  this._renameCool[low] = Date.now();
  window.__presRenameCool = this._renameCool;
  this._cancelLeave(low);
};
SupaSocket.prototype._isSimHidden = function (rawName) {
  var low = this._normName(rawName);
  if (!low || !this._simHidden || !this._simHidden[low]) return false;
  var rec = this._simHidden[low];
  var oldKeys = (rec && rec.keys) ? rec.keys : {};
  try {
    var st = this._room ? this._room.presenceState() : {};
    for (var k in st) {
      var arr = st[k] || [];
      for (var i = 0; i < arr.length; i++) {
        var n = arr[i] && arr[i].name;
        if (n && arr[i].named !== false && this._normName(n) === low) {
          var tok = k + "|" + (arr[i].phx_ref || "") + "|" + (arr[i].joinedAt || "");
          if (!oldKeys[tok] && !oldKeys[k]) {
            delete this._simHidden[low];
            return false;
          }
        }
      }
    }
  } catch (e) {}
  return true;
};
SupaSocket.prototype._applySimPresence = function (mode, rawName) {
  var nm = String(rawName || "").trim();
  var low = this._normName(nm);
  if (!low) return;
  this._simHidden = this._simHidden || {};
  this._simAdded = this._simAdded || {};
  if (mode === "left") {
    var keys = {};
    try {
      var st = this._room ? this._room.presenceState() : {};
      for (var k in st) {
        var arr = st[k] || [];
        for (var i = 0; i < arr.length; i++) {
          var n = arr[i] && arr[i].name;
          if (n && arr[i].named !== false && this._normName(n) === low) {
            var tok = k + "|" + (arr[i].phx_ref || "") + "|" + (arr[i].joinedAt || "");
            keys[tok] = 1;
          }
        }
      }
    } catch (e) {}
    this._simHidden[low] = { name: nm, keys: keys };
    delete this._simAdded[low];
    this._suppressLeave(nm);
  } else if (mode === "join") {
    delete this._simHidden[low];
    this._simAdded[low] = nm;
  }
};
var KICK_COOLDOWN_MS = 2 * 60 * 1000;
var KICK_STALE_MS = 24 * 60 * 60 * 1000;
function pruneKicksMap(raw) {
  var out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  var now = Date.now();
  for (var k in raw) {
    var rec = raw[k];
    if (!rec || typeof rec !== "object") continue;
    var at = Number(rec.at) || 0;
    if (at && (now - at) < KICK_STALE_MS) out[k] = rec;
  }
  return out;
}
SupaSocket.prototype._clearKickFor = function (rawName) {
  var self = this;
  var low = self._normName(rawName);
  if (!low) return Promise.resolve();
  if (self._kicksCache && self._kicksCache[low]) delete self._kicksCache[low];
  return metaGet("kicks", {}).then(function (km) {
    var pruned = pruneKicksMap(km);
    if (pruned[low]) {
      delete pruned[low];
      self._kicksCache = pruned;
      return metaSet("kicks", pruned);
    }
  }).catch(function () {});
};
SupaSocket.prototype._isKickedPresence = function (rawName, joinedAt, kicksMap) {
  var low = this._normName(rawName);
  if (!low || low === ADMIN_NAME) return false;
  var kmap = kicksMap || this._kicksCache || {};
  var rec = kmap[low];
  if (!rec || typeof rec !== "object") return false;
  var at = Number(rec.at) || 0;
  if (!at) return false;
  var now = Date.now();
  if ((now - at) > KICK_STALE_MS) return false;
  var until = Number(rec.until) || 0;
  if (until && now < until) return true;
  var jAt = Number(joinedAt) || 0;
  if (!jAt || jAt < at) return true;
  return false;
};
SupaSocket.prototype._effectiveOnlineList = function (fakeArr, kicksMap) {
  var kmap = kicksMap || this._kicksCache || {};
  var names = this._presenceNames(kmap), seen = {}, list = [];
  for (var i = 0; i < names.length; i++) {
    var low = this._normName(names[i].name);
    if (low && !seen[low]) { seen[low] = 1; list.push({ name: names[i].name, count: 1 }); }
  }
  var fake = Array.isArray(fakeArr) ? fakeArr : [];
  for (var j = 0; j < fake.length; j++) {
    if (this._isSimHidden(fake[j]) || this._isKickedPresence(fake[j], 0, kmap)) continue;
    var flow = this._normName(fake[j]);
    if (flow && !seen[flow]) { seen[flow] = 1; list.push({ name: fake[j], count: 1 }); }
  }
  if (this._simAdded) {
    for (var sLow in this._simAdded) {
      var sName = this._simAdded[sLow];
      if (!sName || this._isSimHidden(sName) || this._isKickedPresence(sName, 0, kmap)) continue;
      var sl = this._normName(sName);
      if (sl && !seen[sl]) { seen[sl] = 1; list.push({ name: sName, count: 1 }); }
    }
  }
  return list;
};
SupaSocket.prototype._emit = function (obj) {
  try {
    if (obj && obj.t === "rename" && obj.from) this._suppressLeave(obj.from);
    else if (obj && obj.t === "ban" && obj.name) { this._suppressLeave(obj.name); metaInvalidate("bans"); }
    else if (obj && obj.t === "kick" && obj.name) {
      var kLow = this._normName(obj.name);
      var kTs = Number(obj.ts) || Date.now();
      var kUntil = Number(obj.until) || (kTs + KICK_COOLDOWN_MS);
      metaInvalidate("kicks");
      this._kicksCache = this._kicksCache || {};
      if (kLow) this._kicksCache[kLow] = { at: kTs, until: kUntil, name: obj.name };
      this._suppressLeave(obj.name);
      this._applySimPresence("left", obj.name);
      if (this._myName && this._normName(this._myName) === kLow && !this._adminImpersonating) {
        this._myName = null;
        this._named = false;
        this._expectName = null;
        this._quietJoin = false;
        this._joinedAt = 0;
        try { if (this._room && this._room.untrack) this._room.untrack(); } catch (e) {}
      }
      this._presence();
    }
    else if (obj && obj.t === "unban") metaInvalidate("bans");
    else if (obj && obj.t === "pfp") metaInvalidate("pfps");
    else if (obj && obj.t === "profile") metaInvalidate("profiles");
    else if (obj && obj.t === "title") metaInvalidate("title");
    else if (obj && obj.t === "icon") metaInvalidate("icon");
    else if (obj && (obj.t === "verified" || obj.t === "unverified")) metaInvalidate("verified");
    else if (obj && (obj.t === "pin" || obj.t === "unpin")) metaInvalidate("pinned");
    else if (obj && (obj.t === "del" || obj.t === "delnote")) metaInvalidate("deleted");
    else if (obj && obj.t === "react") { metaInvalidate("rx"); metaInvalidate("rxnames"); }
    else if (obj && obj.t === "dm") {
      dmRowsInvalidate();
      if (obj.ev === "read") metaInvalidate("dm_reads");
    }
    else if (obj && obj.t === "system" && obj.text) {
      var stxt = String(obj.text).trim();
      if (obj.fake) {
        var fjm = stxt.match(/^(.+?)\s+joined$/i);
        var flm = stxt.match(/^(.+?)\s+left$/i);
        if (obj.presence === "left" || (flm && flm[1])) {
          this._applySimPresence("left", obj.target || (flm && flm[1]) || "");
          this._presence();
        } else if (obj.presence === "join" || (fjm && fjm[1])) {
          this._applySimPresence("join", obj.target || (fjm && fjm[1]) || "");
          this._presence();
        }
      }
      var jm = !obj.fake && stxt.match(/^(.+?)\s+joined$/i);
      if (jm && jm[1]) {
        var jName = (obj.joinName || jm[1]).trim();
        var jLow = this._normName(jName);
        var jKey = obj.joinKey || "";
        if (this._simHidden && this._simHidden[jLow]) {
          delete this._simHidden[jLow];
          this._presence();
        }
        if (this._kicksCache && this._kicksCache[jLow]) {
          delete this._kicksCache[jLow];
          metaInvalidate("kicks");
        }
        this._cancelLeave(jLow);
        // If this user already has another active tab/browser/device online,
        // or was already tracked under a different session key without leaving,
        // suppress the duplicate "joined" capsule.
        if (this._presenceSynced && this._otherSessionsCount(jName, jKey) > 0) return;
        var stableMap = this._stable || window.__presStable || {};
        var stEntry = stableMap[jLow];
        if (stEntry && stEntry.keys && jKey) {
          for (var sk in stEntry.keys) {
            if (sk !== jKey) return;
          }
        }
        this._joinCool = this._joinCool || window.__presJoinCool || {};
        var jNow = Date.now();
        if (this._joinCool[jLow] && (jNow - this._joinCool[jLow]) < 15000) return;
        this._joinCool[jLow] = jNow;
        window.__presJoinCool = this._joinCool;
      } else {
        var lm = !obj.fake && stxt.match(/^(.+?)\s+left$/i);
        if (lm && lm[1]) {
          var lName = lm[1].trim();
          var lLow = this._normName(lName);
          // Never show "left" if another tab/browser/device for this user is still online.
          if (this._presenceSynced && this._otherSessionsCount(lName) > 0) return;
          if (this._joinCool && this._joinCool[lLow]) delete this._joinCool[lLow];
          if (window.__presJoinCool && window.__presJoinCool[lLow]) delete window.__presJoinCool[lLow];
          this._suppressLeave(lName);
        } else {
          var sm = stxt.match(/^(.+?)\s+(was banned|was kicked|deleted their account)$/i);
          if (sm && sm[1]) {
            var sLow = this._normName(sm[1]);
            if (this._joinCool && this._joinCool[sLow]) delete this._joinCool[sLow];
            if (window.__presJoinCool && window.__presJoinCool[sLow]) delete window.__presJoinCool[sLow];
            this._suppressLeave(sm[1].trim());
          }
        }
      }
    }
  } catch (e) {}
  var ev;
  try { ev = new MessageEvent("message", { data: JSON.stringify(obj) }); }
  catch (e) { ev = new Event("message"); ev.data = JSON.stringify(obj); }
  this.dispatchEvent(ev);
};
SupaSocket.prototype._fail = function (err) {
  this.readyState = 3;
  if (this._openReject) this._openReject(err);
  var ev = new Event("close"); ev.code = 1006;
  this.dispatchEvent(ev);
};
SupaSocket.prototype._init = function () {
  var self = this;
  Promise.all([configReady, loadCreateClient()]).then(function () {
  var chan;
  try {
    chan = sbClient().channel("chat-room-v1", { config: { broadcast: { self: true }, presence: { key: self._presenceKey } } });
  } catch (e) { self._fail(e); return; }
  self._room = chan;
  chan.on("broadcast", { event: "msg" }, function (p) { if (p && p.payload) self._emit(p.payload); });
  chan.on("presence", { event: "sync" }, function () {
    self._presenceSynced = true;
    if (self._presenceReadyResolve) { self._presenceReadyResolve(true); self._presenceReadyResolve = null; }
    self._presence();
  });
  chan.subscribe(function (status) {
    if (status === "SUBSCRIBED") {
      self.readyState = 1;
      window.__sockState = 1;
      if (self._openResolve) self._openResolve(true);
      self.dispatchEvent(new Event("open"));
      self._presence();
      setTimeout(function () {
        if (self._presenceReadyResolve) { self._presenceReadyResolve(false); self._presenceReadyResolve = null; }
      }, 1500);
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      if (self.readyState === 0) self._fail(new Error(status));
      else { self.readyState = 3; var ev = new Event("close"); ev.code = 1006; self.dispatchEvent(ev); }
    }
  });
  });
};
SupaSocket.prototype._presenceNames = function (kicksMap) {
  var out = [], seen = {};
  var kmap = kicksMap || this._kicksCache || {};
  try {
    var st = this._room ? this._room.presenceState() : {};
    for (var k in st) {
      var arr = st[k] || [];
      for (var i = 0; i < arr.length; i++) {
        var n = arr[i] && arr[i].name;
        if (!n || arr[i].named === false) continue;
        if (this._isSimHidden(n)) continue;
        if (this._isKickedPresence(n, arr[i].joinedAt, kmap)) continue;
        var low = this._normName(n);
        if (!low || seen[low]) continue;
        seen[low] = 1;
        out.push({ name: n, uid: arr[i].uid || "", joinedAt: Number(arr[i].joinedAt) || 0 });
      }
    }
  } catch (e) {}
  return out;
};
// Join notices come from the server broadcast, but Supabase presence has no
// server-side leave hook - so a leave is synthesized locally: a named user
// that was present and vanishes gets an "X left" notice ONLY once ALL of
// their active tabs, browsers, and devices have disconnected.
SupaSocket.prototype._presence = function () {
  var self = this;
  try {
    var list = self._presenceNames();
    // Do not run leave detection before the channel has received its initial
    // presence sync; otherwise reconnects see an empty presenceState() and
    // falsely emit "X left" for every user carried over in __presStable.
    if (self._presenceSynced) {
      var cur = {}, curKeys = {}, i;
      try {
        var stRaw = self._room ? self._room.presenceState() : {};
        for (var pk in stRaw) {
          var parr = stRaw[pk] || [];
          for (var pi = 0; pi < parr.length; pi++) {
            var pn = parr[pi] && parr[pi].name;
            if (!pn || parr[pi].named === false) continue;
            var plow = self._normName(pn);
            if (!plow) continue;
            if (!cur[plow]) cur[plow] = pn;
            if (!curKeys[plow]) curKeys[plow] = {};
            curKeys[plow][pk] = 1;
          }
        }
      } catch (e0) {
        for (i = 0; i < list.length; i++) {
          var fl = self._normName(list[i].name);
          if (fl) cur[fl] = list[i].name;
        }
      }
      self._stable = self._stable || window.__presStable || {};
      self._renameCool = self._renameCool || window.__presRenameCool || {};
      self._leftCool = self._leftCool || window.__presLeftCool || {};
      self._leaveTimers = self._leaveTimers || {};
      var now = Date.now(), low;
      for (low in cur) {
        var prevSt = self._stable[low];
        var nextKeys = (prevSt && prevSt.keys) ? prevSt.keys : {};
        if (curKeys[low]) {
          for (var ck in curKeys[low]) nextKeys[ck] = 1;
        }
        self._stable[low] = {
          name: cur[low],
          count: ((prevSt && typeof prevSt === "object" ? prevSt.count : Number(prevSt)) || 0) + 1,
          keys: nextKeys
        };
        self._cancelLeave(low);
      }
      var myLow = self._normName(self._myName);
      var expLow = self._normName(self._expectName);
      for (low in self._stable) {
        if (!cur[low]) {
          var entry = self._stable[low];
          var whoName = (entry && typeof entry === "object" && entry.name) ? entry.name : low;
          if (low === myLow || (expLow && low === expLow)) {
            self._cancelLeave(low);
            continue;
          }
          if (self._renameCool[low] && now - self._renameCool[low] <= 25000) {
            self._cancelLeave(low);
            delete self._stable[low];
            continue;
          }
          if (!self._leaveTimers[low]) {
            (function (whoLow, displayWho) {
              self._leaveTimers[whoLow] = setTimeout(function () {
                delete self._leaveTimers[whoLow];
                if (self.readyState !== 1) return;
                // Abort if any tab, browser, or device for this user is still online.
                if (self._otherSessionsCount(displayWho) > 0) return;
                var curMyLow = self._normName(self._myName);
                var curExpLow = self._normName(self._expectName);
                if (whoLow === curMyLow || (curExpLow && whoLow === curExpLow)) return;
                var tsNow = Date.now();
                var rCool = self._renameCool || window.__presRenameCool || {};
                var lCool = self._leftCool || window.__presLeftCool || {};
                var stRec = self._stable && self._stable[whoLow];
                var stCount = stRec ? (typeof stRec === "object" ? stRec.count : Number(stRec)) : 0;
                if (stCount >= 1 &&
                    (!rCool[whoLow] || tsNow - rCool[whoLow] > 25000) &&
                    (!lCool[whoLow] || tsNow - lCool[whoLow] > 25000)) {
                  lCool[whoLow] = tsNow;
                  self._leftCool = lCool;
                  window.__presLeftCool = lCool;
                  self._emit({ t: "system", text: displayWho + " left", ts: tsNow });
                }
                if (self._stable) delete self._stable[whoLow];
                window.__presStable = self._stable;
              }, 3500);
            })(low, whoName);
          }
        }
      }
      var keys = Object.keys(self._stable);
      if (keys.length > 200) for (i = 0; i < keys.length - 200; i++) delete self._stable[keys[i]];
      window.__presStable = self._stable;
      window.__presRenameCool = self._renameCool;
      window.__presLeftCool = self._leftCool;
    }
  } catch (e) {}
  Promise.all([metaGet("fake", []), metaGet("kicks", {})]).then(function (res) {
    var fake = Array.isArray(res[0]) ? res[0] : [];
    var kicks = pruneKicksMap(res[1]);
    self._kicksCache = kicks;
    if (self._named && self._myName && !self._adminImpersonating && self._isKickedPresence(self._myName, self._joinedAt, kicks)) {
      var myRec = kicks[self._normName(self._myName)] || {};
      self._emit({ t: "kick", name: self._myName, ts: Number(myRec.at) || Date.now(), until: Number(myRec.until) || 0 });
      return;
    }
    var eff = self._effectiveOnlineList(fake, kicks);
    self._emit({ t: "presence", count: eff.length });
  }).catch(function () {
    self._emit({ t: "presence", count: self._effectiveOnlineList([], self._kicksCache).length });
  });
};
SupaSocket.prototype._broad = function (obj) {
  var self = this;
  if (!self._room || self.readyState !== 1) return Promise.resolve("error");
  try {
    return self._room.send({ type: "broadcast", event: "msg", payload: obj }).catch(function () { return "error"; });
  } catch (e) { return Promise.resolve("error"); }
};
SupaSocket.prototype._inboxSend = function (name, obj) {
  var self = this;
  var lowName = String(name || "").toLowerCase();
  if (!lowName) return Promise.resolve("error");
  var topic = "inbox-" + lowName;
  function via(ch) {
    try {
      return ch.send({ type: "broadcast", event: "dm", payload: obj }).catch(function () { return "error"; });
    } catch (e) { return Promise.resolve("error"); }
  }
  if (self._inboxName && self._inboxName.toLowerCase() === lowName) {
    var readyP = (self._inbox && self._inboxReady) ? Promise.resolve(true) : self._ensureInbox(self._inboxName);
    return readyP.then(function (ok) {
      if (!ok || !self._inbox) return "error";
      return via(self._inbox);
    });
  }
  self._outbox = self._outbox || {};
  var entry = self._outbox[topic];
  if (entry) {
    if (entry.ready) {
      return via(entry.ch).then(function (res) {
        if (res === "error") {
          try { sbClient().removeChannel(entry.ch); } catch (e) {}
          if (self._outbox[topic] === entry) delete self._outbox[topic];
        }
        return res;
      });
    }
    return entry.readyP.then(function (ok) {
      if (!ok || !self._outbox[topic] || self._outbox[topic] !== entry) return "error";
      return via(entry.ch);
    });
  }
  var ch = sbClient().channel(topic, { config: { broadcast: { self: true } } });
  entry = { ch: ch, ready: false, readyP: null };
  self._outbox[topic] = entry;
  entry.readyP = new Promise(function (res) {
    var done = false;
    var timer = null;
    function fin(ok) {
      if (done) return;
      done = true;
      if (timer) { try { clearTimeout(timer); } catch (e) {} timer = null; }
      if (ok) {
        entry.ready = true;
      } else {
        entry.ready = false;
        if (self._outbox && self._outbox[topic] === entry) delete self._outbox[topic];
        try { sbClient().removeChannel(ch); } catch (e) {}
      }
      res(ok);
    }
    try {
      ch.subscribe(function (s) {
        if (s === "SUBSCRIBED") {
          fin(true);
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          if (entry.ready) {
            entry.ready = false;
            if (self._outbox && self._outbox[topic] === entry) delete self._outbox[topic];
            try { sbClient().removeChannel(ch); } catch (e) {}
          } else {
            fin(false);
          }
        }
      });
      timer = setTimeout(function () { fin(false); }, 8000);
    } catch (e) { fin(false); }
  });
  return entry.readyP.then(function (ok) {
    if (!ok) return "error";
    return via(ch);
  });
};
SupaSocket.prototype._ensureInbox = function (name) {
  var self = this;
  var lowName = String(name || "").toLowerCase();
  if (self._inbox && self._inboxName && self._inboxName.toLowerCase() === lowName) {
    if (self._inboxReady) return Promise.resolve(true);
    if (self._inboxReadyP) return self._inboxReadyP;
  }
  if (self._inbox) { try { sbClient().removeChannel(self._inbox); } catch (e) {} self._inbox = null; }
  self._inboxName = name;
  self._inboxReady = false;
  var ch = sbClient().channel("inbox-" + lowName, { config: { broadcast: { self: true } } });
  self._inbox = ch;
  ch.on("broadcast", { event: "dm" }, function (p) { if (p && p.payload) self._emit(p.payload); });
  var p = new Promise(function (res) {
    var done = false;
    var timer = null;
    function fin(ok) {
      if (done) return;
      done = true;
      if (timer) { try { clearTimeout(timer); } catch (e) {} timer = null; }
      if (self._inbox === ch) {
        self._inboxReady = !!ok;
        if (!ok) self._inboxReadyP = null;
      }
      res(!!ok);
    }
    try {
      ch.subscribe(function (s) {
        if (s === "SUBSCRIBED") {
          fin(true);
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          if (self._inbox === ch) {
            self._inboxReady = false;
            self._inboxReadyP = null;
          }
          fin(false);
        }
      });
      timer = setTimeout(function () { fin(false); }, 6000);
    } catch (e) { fin(false); }
  });
  self._inboxReadyP = p;
  return p;
};
SupaSocket.prototype.close = function () {
  try {
    if (this._leaveTimers) {
      for (var lk in this._leaveTimers) clearTimeout(this._leaveTimers[lk]);
      this._leaveTimers = {};
    }
  } catch (e) {}
  try { if (this._room) sbClient().removeChannel(this._room); } catch (e) {}
  try { if (this._inbox) sbClient().removeChannel(this._inbox); } catch (e) {}
  this._inbox = null;
  this._inboxReady = false;
  this._inboxReadyP = null;
  try {
    if (this._outbox) {
      for (var ok in this._outbox) {
        var entry = this._outbox[ok];
        if (entry && entry.ch) { try { sbClient().removeChannel(entry.ch); } catch (e2) {} }
      }
      this._outbox = {};
    }
  } catch (e) {}
  this.readyState = 3;
  window.__sockState = 3;
  if (!this._reconnectDone) { var ev = new Event("close"); ev.code = 1000; this.dispatchEvent(ev); }
};
SupaSocket.prototype.send = function (str) {
  var self = this;
  var m;
  try { m = JSON.parse(str); } catch (e) { return; }
  if (!m || typeof m.t !== "string") return;
  if (self.readyState !== 1 || !self._room) return;
  if (!self._named || !self._myName) return;
  if (!self._adminImpersonating && self._isKickedPresence(self._myName, self._joinedAt, self._kicksCache)) {
    var kRec = (self._kicksCache && self._kicksCache[self._normName(self._myName)]) || {};
    self._emit({ t: "kick", name: self._myName, ts: Number(kRec.at) || Date.now(), until: Number(kRec.until) || 0 });
    return;
  }
  var now = Date.now();
  if (m.t === "chat" || m.t === "img" || m.t === "voice") {
    var text = String(m.text || "").trim().slice(0, 500);
    if (m.t === "chat" && !text) return;
    if ((m.t === "img" || m.t === "voice") && String(m.url || "").indexOf("https://") !== 0) return;
    var msgId = (typeof m.id === "string" && m.id.trim()) ? m.id.trim().slice(0, 64) : (now + "-" + Math.floor(Math.random() * 1000));
    var isBotMsg = !!(m.asBot && /^nsfw\s*blocker(\s*bot)?$/i.test(String(m.from || "").trim()));
    var msg = { t: m.t, from: isBotMsg ? "NSFW BLOCKER" : self._myName, id: msgId, ts: Number(m.ts) || now };
    if (self._myUid && !isBotMsg) msg.uid = self._myUid;
    if (m.t === "chat") msg.text = text;
    else {
      msg.url = String(m.url).slice(0, 500);
      if (m.t === "img" && m.caption) msg.caption = String(m.caption).slice(0, 500);
      if (m.t === "voice") { msg.dur = Number(m.dur) || 0; msg.size = Number(m.size) || 0; }
    }
    if (m.replyTo && typeof m.replyTo === "object") msg.replyTo = m.replyTo;
    self._broad(msg);
  } else if (m.t === "edit") {
    self._broad({ t: "edit", id: String(m.id || ""), text: String(m.text || "").slice(0, 500), from: m.from || self._myName, mts: m.ts != null ? Number(m.ts) : null, ts: now });
  } else if (m.t === "del") {
    var silent = m.silent === true;
    if (m.snap && typeof m.snap === "object" && (m.realFrom || m.from)) {
      var delAuthor = String(m.realFrom || m.from).trim().slice(0, 20);
      var delBy = String(m.by || self._myName || "").trim().slice(0, 24);
      var delTs = m.ts != null ? Number(m.ts) : now;
      var rec = {
        ts: delTs,
        at: now,
        from: delAuthor,
        by: delBy,
        self: !m.by && delAuthor.toLowerCase() === String(self._myName || "").toLowerCase(),
        t: m.snap.t || "chat",
        text: String(m.snap.text || "").slice(0, 500),
        url: String(m.snap.url || "").slice(0, 500),
        caption: String(m.snap.caption || "").slice(0, 500),
        dur: Number(m.snap.dur) || 0,
        size: Number(m.snap.size) || 0
      };
      metaGet("deleted", []).then(function (d) {
        var arr = Array.isArray(d) ? d : [];
        var key = rec.from + "|" + rec.ts;
        var exists = arr.some(function (x) { return x && (x.from + "|" + x.ts) === key; });
        if (!exists) {
          arr.unshift(rec);
          if (arr.length > 300) arr.length = 300;
          metaSet("deleted", arr);
        }
      }).catch(function () {});
    }
    if (!silent) {
      self._broad({ t: "delnote", id: String(m.id || ""), from: m.from || null, mts: m.ts != null ? Number(m.ts) : null, ts: now, orig: (m.snap && typeof m.snap === "object") ? m.snap : null, by: m.by || self._myName });
    } else {
      self._broad({ t: "del", id: String(m.id || ""), from: m.from || null, mts: m.ts != null ? Number(m.ts) : null, ts: now });
    }
  } else if (m.t === "react") {
    self._toggleRx(m.from || null, m.ts != null ? Number(m.ts) : null, String(m.emoji || ""), m.id || null);
  } else if (m.t === "flag") {
    self._broad({ t: "flag", id: String(m.id || ""), flagged: !!m.to, from: m.from || null, mts: m.ts != null ? Number(m.ts) : null, ts: now });
  } else if (m.t === "pin") {
    (function () {
      var pin = { id: String(m.id || ""), from: m.from || null, ts: m.mts != null ? Number(m.mts) : null, text: String(m.text || "").slice(0, 300), url: String(m.url || "").slice(0, 500), by: self._myName, at: now };
      metaSet("pinned", pin).then(function () { self._broad({ t: "pin", pin: pin }); });
    })();
  } else if (m.t === "unpin") {
    (function () {
      metaSet("pinned", null).then(function () { self._broad({ t: "unpin", by: self._myName, ts: now }); });
    })();
  } else if (m.t === "typing") {
    self._broad({ t: "typing", from: self._myName, uid: self._myUid || "" });
  } else if (m.t === "sysmsg") {
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return;
    var isPres = m.presence === "join" || m.presence === "left";
    var txt = String(m.text || "").trim().slice(0, isPres ? 100 : 240);
    if (!txt) return;
    var implicitMatch = !isPres && txt.match(/^(.+?)\s+(joined|left)$/i);
    var effPres = isPres ? m.presence : (implicitMatch ? (implicitMatch[2].toLowerCase() === "left" ? "left" : "join") : "");
    if (!effPres) {
      self._broad({ t: "system", text: txt, fake: false, ts: now });
      return;
    }
    var nm = txt.replace(/\s+(joined|left)$/i, "").trim();
    if (effPres === "join") self._clearKickFor(nm);
    if (!m.persistFake) {
      self._applySimPresence(effPres, nm);
      self._broad({ t: "system", text: txt, fake: true, presence: effPres, target: nm, ts: now });
      self._presence();
      return;
    }
    metaGet("fake", []).then(function (fake) {
      fake = Array.isArray(fake) ? fake : [];
      if (effPres === "join") { if (nm && fake.indexOf(nm) === -1) fake.push(nm); }
      else if (effPres === "left") { fake = fake.filter(function (x) { return x !== nm; }); }
      metaSet("fake", fake).then(function () {
        if (self._simHidden) delete self._simHidden[self._normName(nm)];
        self._broad({ t: "system", text: txt, fake: true, presence: effPres, target: nm, ts: now });
        self._presence();
      });
    });
  } else if (m.t === "dm") {
    self._dmSend(m);
  }
};
SupaSocket.prototype._rxKey = function (from, ts) { return String(from) + "|" + String(Number(ts) || 0); };
function rxUserId(name, uid) {
  var n = String(name || "").trim();
  if (n) return "n:" + n.toLowerCase();
  return uid ? "u:" + uid : "";
}
function rxCanonicalId(id, nm) {
  id = String(id || "");
  if (!id) return "";
  var known = nm && nm[id] ? String(nm[id]).trim() : "";
  if (known) return "n:" + known.toLowerCase();
  if (id.slice(0, 2) === "n:") return "n:" + id.slice(2).trim().toLowerCase();
  return id;
}
function rxDisplayFor(rawId, cid, nm) {
  if (nm && nm[cid]) return String(nm[cid]);
  if (nm && nm[rawId]) return String(nm[rawId]);
  if (cid.slice(0, 2) === "n:") return cid.slice(2);
  return "";
}
function rxNormalizeMap(prev, nm, namesOut) {
  var next = {};
  if (!prev || typeof prev !== "object") return next;
  // Pass 1: track the last emoji each canonical user reacted with so each user
  // holds at most one reaction per message (collapsing legacy duplicate UIDs
  // and multi-emoji spam).
  var userLastEmoji = {};
  var keys = Object.keys(prev);
  for (var ki = 0; ki < keys.length; ki++) {
    var k = keys[ki];
    var arr = prev[k];
    if (!Array.isArray(arr) || !arr.length) continue;
    for (var i = 0; i < arr.length; i++) {
      var cid = rxCanonicalId(arr[i], nm);
      if (!cid) continue;
      userLastEmoji[cid] = k;
      if (namesOut) {
        var dn = rxDisplayFor(arr[i], cid, nm);
        if (dn) namesOut[cid] = dn;
      }
    }
  }
  for (var kj = 0; kj < keys.length; kj++) {
    var em = keys[kj];
    var src = prev[em];
    if (!Array.isArray(src) || !src.length) continue;
    var dedup = [], seen = {};
    for (var j = 0; j < src.length && dedup.length < 120; j++) {
      var c = rxCanonicalId(src[j], nm);
      if (!c || seen[c] || userLastEmoji[c] !== em) continue;
      seen[c] = 1;
      dedup.push(c);
    }
    if (dedup.length) next[em] = dedup;
  }
  return next;
}
SupaSocket.prototype._toggleRx = function (from, ts, emoji, id, dmPeer) {
  var self = this;
  if (!from || ts == null || !isEmoji(emoji)) return Promise.resolve();
  if (!self._named || !self._myName) return Promise.resolve();
  var who = rxUserId(self._myName, self._myUid);
  if (!who) return Promise.resolve();
  var myLegacyUid = self._myUid ? "u:" + self._myUid : "";
  var run = function () {
    return Promise.all([metaGet("rx", {}), metaGet("rxnames", {})]).then(function (res) {
      var store = (res[0] && typeof res[0] === "object") ? res[0] : {};
      var nm = (res[1] && typeof res[1] === "object") ? res[1] : {};
      var key = self._rxKey(from, ts);
      var e = store[key] || { f: String(from).slice(0, 20), t: Number(ts) || 0, rx: {} };
      var prev = (e.rx && typeof e.rx === "object") ? e.rx : {};
      var isMe = function (raw) {
        var cid = rxCanonicalId(raw, nm);
        return cid === who || (myLegacyUid && raw === myLegacyUid);
      };
      var hadEmoji = Array.isArray(prev[emoji]) && prev[emoji].some(isMe);
      var names = {};
      var cleaned = rxNormalizeMap(prev, nm, names);
      var next = {}, k;
      for (k in cleaned) {
        var filtered = cleaned[k].filter(function (x) { return !isMe(x); });
        if (filtered.length) next[k] = filtered;
      }
      if (!hadEmoji) {
        var list = Array.isArray(next[emoji]) ? next[emoji].slice() : [];
        if (list.length < 120) list.push(who);
        if (list.length) next[emoji] = list;
      }
      if (Object.keys(next).length) store[key] = { f: e.f, t: e.t, rx: next };
      else delete store[key];
      nm[who] = self._myName;
      if (myLegacyUid) nm[myLegacyUid] = self._myName;
      names[who] = self._myName;
      return metaSet("rxnames", nm).then(function () { return metaSet("rx", store); }).then(function () {
        if (dmPeer) {
          var payload = { t: "dm", ev: "react", id: id, from: from, mts: ts, rx: next, nm: names, ts: Date.now() };
          self._inboxSend(dmPeer, Object.assign({}, payload, { peer: self._myName }));
          if (dmPeer !== self._myName) self._inboxSend(self._myName, Object.assign({}, payload, { peer: dmPeer }));
        } else {
          self._broad({ t: "react", id: id, from: from, mts: ts, rx: next, nm: names, ts: Date.now() });
        }
      });
    }).catch(function () {});
  };
  self._rxQueue = (self._rxQueue || Promise.resolve()).then(run, run);
  return self._rxQueue;
};
SupaSocket.prototype._dmPairKey = function (a, b) {
  var x = a < b ? a : b, y = a < b ? b : a;
  return sha256Hex(x + "\0" + y).then(function (h) { return "dm." + h.slice(0, 32); });
};
function dmReadKey(reader, peer) {
  return String(reader || "").trim().toLowerCase() + "||" + String(peer || "").trim().toLowerCase();
}
function dmReadVal(map, reader, peer) {
  if (!map || typeof map !== "object") return 0;
  var k1 = dmReadKey(reader, peer);
  var k2 = String(reader || "") + "||" + String(peer || "");
  return Math.max(Number(map[k1]) || 0, Number(map[k2]) || 0);
}
SupaSocket.prototype._dmSend = function (m) {
  var self = this;
  if (!self._named || !self._myName) return;
  var to = String(m.to || "").trim().slice(0, 20);
  if (!to || to === self._myName) return;
  var now = Date.now();
  if (m.ev === "read") {
    var readTs = Math.max(now, Number(m.ts) || 0);
    var rk = dmReadKey(self._myName, to);
    if (!SupaSocket._dmReadsLocal) SupaSocket._dmReadsLocal = {};
    SupaSocket._dmReadsLocal[rk] = Math.max(Number(SupaSocket._dmReadsLocal[rk]) || 0, readTs);
    metaGet("dm_reads", {}).then(function (cur) {
      var obj = {};
      if (cur && typeof cur === "object" && !Array.isArray(cur)) {
        for (var ck in cur) {
          if (ck.indexOf("\0") === -1) obj[ck] = cur[ck];
        }
      }
      var prev = Number(obj[rk]) || 0;
      if (readTs > prev) {
        obj[rk] = readTs;
        metaSet("dm_reads", obj);
      }
    }).catch(function () {});
    self._inboxSend(to, { t: "dm", peer: self._myName, ev: "read", ts: readTs });
    return;
  }
  if (m.ev === "typing") {
    self._inboxSend(to, { t: "dm", peer: self._myName, ev: "typing" });
    return;
  }
  if (m.ev === "del" || m.ev === "delete") {
    var delMts = m.ts != null ? Number(m.ts) : (m.mts != null ? Number(m.mts) : null);
    var p = { t: "dm", peer: self._myName, ev: "del", id: String(m.id || ""), from: self._myName, mts: delMts, ts: now };
    self._inboxSend(to, p);
    self._inboxSend(self._myName, { t: "dm", peer: to, ev: "del", id: String(m.id || ""), from: self._myName, mts: delMts, ts: now });
    return;
  }
  if (m.ev === "edit") {
    var editMts = m.ts != null ? Number(m.ts) : (m.mts != null ? Number(m.mts) : null);
    var pe = { t: "dm", peer: self._myName, ev: "edit", id: String(m.id || ""), from: self._myName, mts: editMts, text: String(m.text || "").slice(0, 500), ts: now };
    self._inboxSend(to, pe);
    self._inboxSend(self._myName, { t: "dm", peer: to, ev: "edit", id: String(m.id || ""), from: self._myName, mts: editMts, text: String(m.text || "").slice(0, 500), ts: now });
    return;
  }
  if (m.ev === "react") {
    self._toggleRx(m.from || null, m.ts != null ? Number(m.ts) : (m.mts != null ? Number(m.mts) : null), String(m.emoji || ""), m.id || null, to).then(function () {});
    return;
  }
  if (m.ev) return;
  var sub = m.sub === "img" || m.sub === "voice" ? m.sub : "chat";
  var dmId = (typeof m.id === "string" && m.id.trim()) ? m.id.trim().slice(0, 64) : ("d" + now + "-" + Math.floor(Math.random() * 1000));
  var msg = { t: "dm", sub: sub, from: self._myName, ts: Number(m.ts) || now, id: dmId };
  if (self._myUid) msg.uid = self._myUid;
  if (sub === "chat") {
    msg.text = String(m.text || "").trim().slice(0, 500);
    if (!msg.text) return;
  } else {
    if (String(m.url || "").indexOf("https://") !== 0) return;
    msg.url = String(m.url).slice(0, 500);
    if (sub === "img" && m.caption) msg.caption = String(m.caption).slice(0, 500);
    if (sub === "voice") { msg.dur = Number(m.dur) || 0; msg.size = Number(m.size) || 0; }
  }
  if (m.replyTo && typeof m.replyTo === "object") msg.replyTo = m.replyTo;
  var a = Object.assign({}, msg, { peer: self._myName });
  var b = Object.assign({}, msg, { peer: to });
  self._inboxSend(to, a);
  if (to !== self._myName) {
    self._inboxSend(self._myName, b).then(function (res) {
      if (res !== "ok") self._emit(b);
    });
  }
};
SupaSocket.prototype.rpc = {};
SupaSocket.prototype.rpc.getBanned = function () {
  return metaGet("bans", []).then(function (b) { return JSON.stringify((Array.isArray(b) ? b : []).map(function (x) { return x.name; })); });
};
SupaSocket.prototype.rpc.getReactions = function () {
  return Promise.all([metaGet("rx", {}), metaGet("rxnames", {})]).then(function (r) {
    var store = r[0] || {}, nm = r[1] || {}, out = [];
    for (var k in store) {
      var e = store[k];
      if (e && e.rx && Object.keys(e.rx).length) {
        var names = {};
        var cleanRx = rxNormalizeMap(e.rx, nm, names);
        if (Object.keys(cleanRx).length) out.push({ from: e.f, ts: e.t, rx: cleanRx, nm: names });
      }
    }
    return JSON.stringify(out);
  });
};
SupaSocket.prototype.rpc.getTitle = function () {
  return metaGet("title", "").then(function (t) { return String(t || ""); });
};
SupaSocket.prototype.rpc.setTitle = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var t = String(data || "").trim().slice(0, 60);
  if (!t) return Promise.resolve("invalid");
  return metaSet("title", t).then(function () { self._broad({ t: "title", title: t, ts: Date.now() }); return "ok"; });
};
SupaSocket.prototype.rpc.getIcon = function () {
  return metaGet("icon", "").then(function (u) { return String(u || ""); });
};
SupaSocket.prototype.rpc.setIcon = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var u = String(data || "").trim().slice(0, 500);
  if (u && u.indexOf("https://") !== 0) return Promise.resolve("invalid");
  return metaSet("icon", u).then(function () { self._broad({ t: "icon", url: u, ts: Date.now() }); return "ok"; });
};
SupaSocket.prototype.rpc.getOnline = function () {
  var self = this;
  return Promise.all([metaGet("fake", []), metaGet("kicks", {})]).then(function (res) {
    var fake = Array.isArray(res[0]) ? res[0] : [];
    var kicks = pruneKicksMap(res[1]);
    self._kicksCache = kicks;
    return JSON.stringify(self._effectiveOnlineList(fake, kicks));
  });
};
SupaSocket.prototype.rpc.getPfps = function () {
  return metaGet("pfps", {}).then(function (p) { return JSON.stringify(p && typeof p === "object" ? p : {}); });
};
SupaSocket.prototype.rpc.removePfp = function (data) {
  var self = this;
  if (!self._named || !self._myName) return Promise.resolve("not_logged_in");
  var target = self._myName;
  if (data) {
    var d = data;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = { name: d }; } }
    if (d && d.name) target = String(d.name).trim().slice(0, 20);
  }
  if (!target) return Promise.resolve("invalid");
  if (target !== self._myName && self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("forbidden");
  return metaGet("pfps", {}).then(function (p) {
    p = (p && typeof p === "object") ? p : {};
    delete p[target];
    return metaSet("pfps", p).then(function () {
      self._broad({ t: "pfp", name: target, url: "" });
      return "ok";
    });
  }).catch(function () { return "db_error"; });
};
SupaSocket.prototype.rpc.getProfiles = function () {
  return metaGet("profiles", {}).then(function (p) { return JSON.stringify(p && typeof p === "object" ? p : {}); });
};
SupaSocket.prototype.rpc.setProfile = function (data) {
  var self = this;
  var name = String(self._myName || "").trim().slice(0, 20);
  if (!name || name.toLowerCase() === DELETED_NAME.toLowerCase()) return Promise.resolve("not_logged_in");
  var obj = data;
  if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = {}; } }
  obj = obj || {};
  var allowedColors = { "": 1, blue: 1, violet: 1, coral: 1, emerald: 1, amber: 1, rose: 1, cyan: 1 };
  return metaGet("profiles", {}).then(function (all) {
    all = (all && typeof all === "object") ? all : {};
    var cur = (all[name] && typeof all[name] === "object") ? all[name] : {};
    var nextBio = obj.bio !== undefined ? String(obj.bio || "").replace(/\r\n?/g, "\n").trim().slice(0, 140) : String(cur.bio || "");
    var rawColor = obj.color !== undefined ? String(obj.color || "").trim().toLowerCase() : String(cur.color || "");
    var nextColor = allowedColors[rawColor] ? rawColor : "";
    if (!nextBio && !nextColor) delete all[name];
    else all[name] = { bio: nextBio, color: nextColor };
    return metaSet("profiles", all).then(function () {
      self._broad({ t: "profile", name: name, bio: nextBio, color: nextColor });
      return "ok";
    });
  }).catch(function () { return "db_error"; });
};
SupaSocket.prototype.rpc.getVerified = function () {
  return metaGet("verified", []).then(function (v) { return JSON.stringify(Array.isArray(v) ? v : []); });
};
SupaSocket.prototype.rpc.setName = function (data) {
  var self = this;
  var obj = data;
  if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = { name: obj }; } }
  obj = obj || {};
  var name = String(obj.name || "").trim().slice(0, 20);
  var pass = String(obj.password || obj.pass || "");
  if (!name) return Promise.resolve("invalid");
  if (name.toLowerCase() === DELETED_NAME.toLowerCase()) return Promise.resolve("invalid");
  if (/^nsfw\s*blocker(\s*bot)?$/i.test(name)) return Promise.resolve("invalid");
  if (nameHasBlacklisted(name)) return Promise.resolve("blocked_word");
  if (!nameValid(name)) return Promise.resolve("invalid");
  var uid = String(obj.uid || "").trim();
  if (/^[A-Za-z0-9_-]{6,40}$/.test(uid)) self._myUid = uid;
  function finish(finalName) {
    var old = self._myName;
    var first = !self._named;
    self._myName = finalName;
    self._named = true;
    self._expectName = finalName;
    try {
      if (obj.pfp !== undefined) {
        var u = String(obj.pfp || "");
        if (u && u.indexOf("https://") !== 0) u = "";
        metaGet("pfps", {}).then(function (p) {
          p = (p && typeof p === "object") ? p : {};
          if (u) p[finalName] = u; else delete p[finalName];
          metaSet("pfps", p);
          self._broad({ t: "pfp", name: finalName, url: u });
        });
      }
    } catch (e) {}
    var alreadyOnline = self._otherSessionsCount(finalName, self._presenceKey) > 0;
    var finalLow = self._normName(finalName);
    self._joinedAt = Date.now();
    if (self._simHidden) delete self._simHidden[finalLow];
    if (self._kicksCache && self._kicksCache[finalLow]) {
      delete self._kicksCache[finalLow];
      metaGet("kicks", {}).then(function (km) {
        var pruned = pruneKicksMap(km);
        if (pruned[finalLow]) {
          delete pruned[finalLow];
          metaSet("kicks", pruned);
        }
      }).catch(function () {});
    }
    self._cancelLeave(finalName);
    try { self._room.track({ name: finalName, uid: self._myUid || "", named: true, joinedAt: self._joinedAt }); } catch (e) {}
    if (first) {
      if (!self._quietJoin && !alreadyOnline) {
        var announceJoin = function () {
          if (self.readyState !== 1) return;
          if (!self._myName || self._normName(self._myName) !== self._normName(finalName)) return;
          if (self._otherSessionsCount(finalName, self._presenceKey) > 0) return;
          self._broad({ t: "system", text: finalName + " joined", joinKey: self._presenceKey, joinName: finalName, ts: Date.now() });
        };
        if (self._presenceSynced) announceJoin();
        else self._presenceReady.then(announceJoin);
      }
    } else if (old && old !== finalName) {
      self._suppressLeave(old);
      metaGet("profiles", {}).then(function (all) {
        if (all && typeof all === "object" && all[old]) {
          all[finalName] = all[old];
          delete all[old];
          metaSet("profiles", all);
        }
      }).catch(function () {});
      self._broad({ t: "rename", from: old, to: finalName, uid: self._myUid || "", ts: Date.now() });
      self._broad({ t: "system", text: old + " is now " + finalName, ts: Date.now() });
    }
    self._ensureInbox(finalName).then(function () {
      self._presence();
    });
    return "ok";
  }
  if (/^admin$/i.test(name)) {
    if (!pass) return Promise.resolve("password_required");
    if (attemptsHit(ADMIN_NAME)) return Promise.resolve("too_many_attempts");
    return fetch("/api/admin-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: pass })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        attemptsClear(ADMIN_NAME);
        return finish(ADMIN_NAME);
      }
      return acctGet(ADMIN_NAME).then(function (acct) {
        if (acct && acct.pass_hash && /^[a-f0-9]{64}$/i.test(String(acct.pass_hash))) {
          return hashPw(pass, ADMIN_NAME).then(function (h) {
            if (h !== String(acct.pass_hash).toLowerCase()) return "wrong_password";
            attemptsClear(ADMIN_NAME);
            return finish(ADMIN_NAME);
          });
        }
        return "wrong_password";
      }).catch(function () { return "wrong_password"; });
    }).catch(function () { return "wrong_password"; });
  }
  function checkKickForLogin(nm) {
    var nmLow = self._normName(nm);
    if (!nmLow || nmLow === ADMIN_NAME) return Promise.resolve(null);
    return metaGet("kicks", {}).then(function (km) {
      var kicks = pruneKicksMap(km);
      self._kicksCache = kicks;
      var rec = kicks[nmLow];
      if (!rec || !rec.at) return null;
      var nowTs = Date.now();
      var untilTs = Number(rec.until) || 0;
      if (untilTs > nowTs) {
        return "kicked:" + Math.max(1, Math.ceil((untilTs - nowTs) / 1000));
      }
      if (obj.auto && Number(rec.at) > Number(obj.loginAt || 0)) {
        return "kicked";
      }
      return null;
    }).catch(function () { return null; });
  }
  var prot = protectedUser(name);
  if (prot) {
    if (!pass) return Promise.resolve("password_required");
    if (attemptsHit(prot.name)) return Promise.resolve("too_many_attempts");
    return acctGet(prot.name).then(function (acct) {
      if (acct === null) return "db_error";
      if (acct && acct.pass_hash) {
        return hashPw(pass, prot.name).then(function (h) {
          if (h !== acct.pass_hash) return "wrong_password";
          attemptsClear(prot.name);
          var dName = acct.display || prot.name;
          return checkKickForLogin(dName).then(function (kr) { return kr || finish(dName); });
        });
      }
      return hashPass(pass, prot.salt).then(function (h) {
        if (h !== prot.hash) return "wrong_password";
        return hashPw(pass, prot.name).then(function (nh) {
          return acctCreate(prot.name, prot.name, nh).then(function () {
            attemptsClear(prot.name);
            return checkKickForLogin(prot.name).then(function (kr) { return kr || finish(prot.name); });
          });
        });
      });
    }).catch(function () { return "wrong_password"; });
  }
  function joinChecks(nm, display, authed) {
    return Promise.all([metaGet("bans", []), metaGet("verified", []), metaGet("kicks", {})]).then(function (r) {
      var bans = Array.isArray(r[0]) ? r[0] : [];
      var verified = Array.isArray(r[1]) ? r[1] : [];
      var kicks = pruneKicksMap(r[2]);
      self._kicksCache = kicks;
      var isExempt = /^admin$/i.test(nm) || verified.some(function (v) { return String(v || "").trim().toLowerCase() === nm.toLowerCase(); });
      if (!isExempt) {
        for (var i = 0; i < bans.length; i++) if (bans[i] && String(bans[i].name).toLowerCase() === nm.toLowerCase()) return "banned";
      }
      var kRec = kicks[self._normName(nm)];
      if (kRec && kRec.at && !/^admin$/i.test(nm)) {
        var nowTs = Date.now();
        var untilTs = Number(kRec.until) || 0;
        if (untilTs > nowTs) {
          return "kicked:" + Math.max(1, Math.ceil((untilTs - nowTs) / 1000));
        }
        if (obj.auto && Number(kRec.at) > Number(obj.loginAt || 0)) {
          return "kicked";
        }
      }
      if (!authed) {
        var others = self._presenceNames(kicks).filter(function (x) { return x.name.toLowerCase() === nm.toLowerCase(); });
        for (var j = 0; j < others.length; j++) {
          if (!(self._myUid && others[j].uid && others[j].uid === self._myUid)) return "name_taken";
        }
      }
      return finish(display || nm);
    });
  }
  return acctGet(name).then(function (acct) {
    if (acct === null) return "db_error";
    if (!acct) {
      if (!pass) return "password_setup";
      if (pass.length < 4) return "weak_password";
      return hashPw(pass, name).then(function (h) {
        return acctCreate(name, name, h).then(function (made) {
          if (!made) return "password_required";
          attemptsClear(name);
          return joinChecks(name, name, true);
        });
      });
    }
    var disp = acct.display || name;
    if (!acct.pass_hash) {
      if (!pass) return "password_setup";
      if (pass.length < 4) return "weak_password";
      return hashPw(pass, name).then(function (h) {
        return acctSetHash(name, h).then(function (okc) {
          if (!okc) return "db_error";
          attemptsClear(name);
          return joinChecks(name, disp, true);
        });
      });
    }
    if (!pass) return "password_required";
    if (attemptsHit(name)) return "too_many_attempts";
    return hashPw(pass, name).then(function (h) {
      if (h !== acct.pass_hash) return "wrong_password";
      attemptsClear(name);
      return joinChecks(name, disp, true);
    });
  }).catch(function () { return "db_error"; });
};
SupaSocket.prototype.rpc.fakeSay = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var d = {};
  try { d = JSON.parse(data); } catch (e) {}
  var name = String(d.name || "").trim().slice(0, 20);
  var text = String(d.text || "").trim().slice(0, 500);
  if (!nameValid(name) || nameHasBlacklisted(name) || name === ADMIN_NAME || name.toLowerCase() === DELETED_NAME.toLowerCase()) return Promise.resolve("invalid");
  if (protectedUser(name)) return Promise.resolve("invalid");
  if (!text) return Promise.resolve("invalid");
  var now = Date.now();
  return acctGet(name).then(function (acct) {
    if (acct === null) return "db_error";
    if (acct) return "invalid";
    return metaGet("fake", []).then(function (fake) {
    fake = Array.isArray(fake) ? fake : [];
    if (fake.indexOf(name) === -1) fake.push(name);
    return Promise.all([metaSet("fake", fake), self._clearKickFor(name)]).then(function () {
      try {
        rest("messages", "POST", { ts: now, sender: name, type: "chat", text: text }).catch(function () {});
      } catch (e) {}
      self._broad({ t: "chat", from: name, text: text, id: now + "-" + Math.floor(Math.random() * 1000), ts: now });
      self._presence();
      return "ok";
      });
    });
  });
};
SupaSocket.prototype.rpc.getFakeUsers = function () {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  return metaGet("fake", []).then(function (f) { return JSON.stringify(Array.isArray(f) ? f : []); });
};
SupaSocket.prototype.rpc.clearFakeUsers = function () {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  self._simAdded = {};
  return metaSet("fake", []).then(function () {
    self._presence();
    return "ok";
  });
};
SupaSocket.prototype.rpc.loginAsFake = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var d = {};
  try { d = typeof data === "string" ? JSON.parse(data) : (data || {}); } catch (e) { d = { name: data }; }
  var target = String((d && d.name) || "").trim().slice(0, 20);
  if (!nameValid(target) || nameHasBlacklisted(target) || /^admin$/i.test(target) || target.toLowerCase() === DELETED_NAME.toLowerCase()) {
    return Promise.resolve("invalid");
  }
  if (protectedUser(target)) return Promise.resolve("invalid");
  var old = self._myName;
  self._adminImpersonating = true;
  self._myName = target;
  self._named = true;
  self._expectName = target;
  self._joinedAt = Date.now();
  if (old) self._suppressLeave(old);
  self._cancelLeave(target);
  if (self._simHidden) delete self._simHidden[self._normName(target)];
  try { self._room.track({ name: target, uid: self._myUid || "", named: true, joinedAt: self._joinedAt }); } catch (e) {}
  return Promise.all([
    metaGet("fake", []).then(function (fake) {
      fake = Array.isArray(fake) ? fake : [];
      if (fake.indexOf(target) === -1) fake.push(target);
      return metaSet("fake", fake);
    }),
    self._clearKickFor(target)
  ]).catch(function () {}).then(function () {
    return self._ensureInbox(target);
  }).then(function () {
    self._presence();
    return "ok";
  });
};
SupaSocket.prototype.rpc.returnToAdmin = function () {
  var self = this;
  if (!self._adminImpersonating && self._myName !== ADMIN_NAME) return Promise.resolve("admin only");
  var old = self._myName;
  self._adminImpersonating = false;
  self._myName = ADMIN_NAME;
  self._named = true;
  self._expectName = ADMIN_NAME;
  self._joinedAt = Date.now();
  if (old) self._suppressLeave(old);
  self._cancelLeave(ADMIN_NAME);
  try { self._room.track({ name: ADMIN_NAME, uid: self._myUid || "", named: true, joinedAt: self._joinedAt }); } catch (e) {}
  return self._ensureInbox(ADMIN_NAME).then(function () {
    self._presence();
    return "ok";
  });
};
SupaSocket.prototype.rpc.clearAll = function () {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  try { rest("messages?type=not.like.dm.*", "DELETE").catch(function () {}); } catch (e) {}
  self._broad({ t: "clear", ts: Date.now() });
  return Promise.resolve("ok");
};
SupaSocket.prototype.rpc.banUser = function (data) {
  var self = this;
  return metaGet("verified", []).then(function (v) {
    var verified = Array.isArray(v) ? v : [];
    var d = {};
    try { d = typeof data === "string" ? JSON.parse(data) : (data || {}); } catch (e) {}
    var target = String((d && d.name) || "").trim().slice(0, 20);
    var isTargetAdmin = /^admin$/i.test(target) || /^nsfw\s*blocker(\s*bot)?$/i.test(target);
    var isTargetVerified = verified.some(function (vn) {
      return String(vn || "").trim().toLowerCase() === target.toLowerCase();
    });
    var isAutoNsfw = !!(d && d.autoNsfw && target && self._myName && target === self._myName);
    if (!isAutoNsfw && self._myName !== ADMIN_NAME && !self._adminImpersonating && verified.indexOf(self._myName) === -1) return "admin only";
    if (!target || isTargetAdmin) return "invalid";
    if (isTargetVerified) return "verified user cannot be banned";
    if (!isAutoNsfw && self._myName !== ADMIN_NAME && !self._adminImpersonating && protectedUser(target)) return "protected";
    return metaGet("bans", []).then(function (b) {
      var bans = Array.isArray(b) ? b : [];
      var alreadyBanned = bans.some(function (r) { return r && r.name === target; });
      if (!alreadyBanned) bans.push({ name: target });
      var saveBans = alreadyBanned ? Promise.resolve() : metaSet("bans", bans);
      return saveBans.then(function () {
        var enc = encodeURIComponent(target);
        try {
          rest("messages?sender=eq." + enc + "&type=not.like.dm.*", "PATCH", { sender: DELETED_NAME }).catch(function () {});
          rest("messages?sender=eq." + enc + "&type=like.dm.*", "PATCH", { sender: DELETED_NAME }).catch(function () {});
          rest("accounts?username=eq." + acctKey(target), "DELETE").catch(function () {});
        } catch (e) {}
        return Promise.all([
          metaGet("fake", []).then(function (fake) {
            if (self._simAdded) delete self._simAdded[self._normName(target)];
            fake = Array.isArray(fake) ? fake.filter(function (x) { return x !== target; }) : [];
            return metaSet("fake", fake);
          }),
          metaGet("pfps", {}).then(function (p) {
            p = (p && typeof p === "object") ? p : {};
            delete p[target];
            p[DELETED_NAME] = BANNED_AVATAR;
            return metaSet("pfps", p);
          }),
          metaGet("profiles", {}).then(function (p) {
            p = (p && typeof p === "object") ? p : {};
            delete p[target];
            return metaSet("profiles", p);
          }),
          metaGet("banned_names", {}).then(function (bn) {
            bn = (bn && typeof bn === "object") ? bn : {};
            bn[target] = { at: Date.now(), by: isAutoNsfw ? "NSFW BLOCKER" : self._myName };
            return metaSet("banned_names", bn);
          })
        ]).then(function () {
          self._broad({ t: "rename", from: target, to: DELETED_NAME, uid: "", ts: Date.now() });
          self._broad({ t: "pfp", name: DELETED_NAME, url: BANNED_AVATAR });
          if (!alreadyBanned) {
            self._broad({ t: "system", text: target + " was banned", ts: Date.now() });
          }
          self._broad({ t: "ban", name: target, ts: Date.now() });
          if (target === self._myName && !self._adminImpersonating) {
            try { if (self._room && self._room.untrack) self._room.untrack(); } catch (e) {}
          }
          self._presence();
          return "ok";
        });
      });
    });
  });
};
SupaSocket.prototype.rpc.kickUser = function (data) {
  var self = this;
  return metaGet("verified", []).then(function (v) {
    var verified = Array.isArray(v) ? v : [];
    var d = {};
    try { d = typeof data === "string" ? JSON.parse(data) : (data || {}); } catch (e) {}
    var target = String((d && d.name) || "").trim().slice(0, 20);
    var tLow = self._normName(target);
    var callerLow = self._normName(self._myName);
    var isCallerVerified = verified.some(function (vn) {
      return self._normName(vn) === callerLow;
    });
    var isTargetAdmin = /^admin$/i.test(target) || /^nsfw\s*blocker(\s*bot)?$/i.test(target);
    var isTargetVerified = verified.some(function (vn) {
      return self._normName(vn) === tLow;
    });
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating && !isCallerVerified) return "admin only";
    if (!target || isTargetAdmin) return "invalid";
    if (isTargetVerified && self._myName !== ADMIN_NAME && !self._adminImpersonating) return "verified user cannot be kicked";
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating && protectedUser(target)) return "protected";
    return Promise.all([metaGet("fake", []), metaGet("kicks", {})]).then(function (res) {
      var fake = Array.isArray(res[0]) ? res[0] : [];
      var kicks = pruneKicksMap(res[1]);
      var pList = self._presenceNames(kicks);
      for (var pi = 0; pi < pList.length; pi++) {
        if (self._normName(pList[pi].name) === tLow) { target = pList[pi].name; break; }
      }
      for (var fi = 0; fi < fake.length; fi++) {
        if (self._normName(fake[fi]) === tLow) { target = fake[fi]; break; }
      }
      var nowTs = Date.now();
      var untilTs = nowTs + KICK_COOLDOWN_MS;
      kicks[tLow] = { at: nowTs, until: untilTs, by: self._myName || ADMIN_NAME, name: target };
      self._kicksCache = kicks;
      self._applySimPresence("left", target);
      var arr = fake.filter(function (x) { return self._normName(x) !== tLow; });
      var saveFake = (arr.length !== fake.length) ? metaSet("fake", arr) : Promise.resolve();
      return Promise.all([saveFake, metaSet("kicks", kicks)]).then(function () {
        self._broad({ t: "system", text: target + " was kicked", ts: nowTs });
        self._broad({ t: "kick", name: target, ts: nowTs, until: untilTs });
        self._presence();
        return "ok";
      });
    });
  });
};
SupaSocket.prototype.rpc.removeFakeUser = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var d = {};
  try { d = typeof data === "string" ? JSON.parse(data) : (data || {}); } catch (e) { d = { name: data }; }
  var target = String((d && d.name) || data || "").trim().slice(0, 20);
  if (!target) return Promise.resolve("invalid");
  return metaGet("fake", []).then(function (fake) {
    if (self._simAdded) delete self._simAdded[self._normName(target)];
    fake = Array.isArray(fake) ? fake.filter(function (x) { return x !== target; }) : [];
    return metaSet("fake", fake).then(function () {
      self._broad({ t: "system", text: target + " left", presence: "left", target: target, ts: Date.now(), fake: true });
      self._presence();
      return "ok";
    });
  });
};
SupaSocket.prototype.rpc.deleteMyAccount = function (data) {
  var self = this;
  var o = {};
  try { o = typeof data === "string" ? JSON.parse(data) : data; } catch (e) {}
  var pass = String((o && o.password) || "");
  var name = String(self._myName || "").trim().slice(0, 20);
  if (!name || /^admin$/i.test(name)) return Promise.resolve("invalid");
  if (name.toLowerCase() === DELETED_NAME.toLowerCase()) return Promise.resolve("invalid");
  function doDelete() {
    var enc = encodeURIComponent(name);
    var jobs = [
      rest("messages?sender=eq." + enc + "&type=not.like.dm.*", "PATCH", { sender: DELETED_NAME }).catch(function () {}),
      rest("messages?sender=eq." + enc + "&type=like.dm.*", "PATCH", { sender: DELETED_NAME }).catch(function () {}),
      metaGet("fake", []).then(function (fake) { fake = Array.isArray(fake) ? fake.filter(function (x) { return x !== name; }) : []; return metaSet("fake", fake); }).catch(function () {}),
      metaGet("pfps", {}).then(function (p) { p = (p && typeof p === "object") ? p : {}; delete p[name]; return metaSet("pfps", p); }).catch(function () {}),
      metaGet("profiles", {}).then(function (p) { p = (p && typeof p === "object") ? p : {}; delete p[name]; return metaSet("profiles", p); }).catch(function () {}),
      metaGet("verified", []).then(function (v) { v = Array.isArray(v) ? v : []; return metaSet("verified", v.filter(function (x) { return String(x).toLowerCase() !== name.toLowerCase(); })); }).catch(function () {}),
      rest("accounts?username=eq." + acctKey(name), "DELETE").then(function () {}).catch(function () {})
    ];
    return Promise.all(jobs).then(function () {
      self._broad({ t: "rename", from: name, to: DELETED_NAME, uid: "", ts: Date.now() });
      self._broad({ t: "pfp", name: name, url: "" });
      self._broad({ t: "system", text: name + " deleted their account", ts: Date.now() });
      self._myName = null;
      self._named = false;
      try { if (self._room && self._room.untrack) self._room.untrack(); } catch (e) {}
      try { self._presence(); } catch (e) {}
      return "ok";
    });
  }
  return acctGet(name).then(function (acct) {
    if (acct === null) return "db_error";
    if (acct && acct.pass_hash) {
      if (!pass) return "password_required";
      return hashPw(pass, name).then(function (h) { return h === acct.pass_hash ? doDelete() : "wrong_password"; });
    }
    var prot = protectedUser(name);
    if (prot) {
      if (!pass) return "password_required";
      return hashPass(pass, prot.salt).then(function (h) { return h === prot.hash ? doDelete() : "wrong_password"; });
    }
    return doDelete();
  }).catch(function () { return "db_error"; });
};
SupaSocket.prototype.rpc.changePassword = function (data) {
  var self = this;
  var o = {};
  try { o = typeof data === "string" ? JSON.parse(data) : data; } catch (e) {}
  var curPass = String((o && o.currentPassword) || "");
  var newPass = String((o && o.newPassword) || "");
  var name = String(self._myName || "").trim().slice(0, 20);
  if (!self._named || !name) return Promise.resolve("invalid");
  if (name.toLowerCase() === DELETED_NAME.toLowerCase()) return Promise.resolve("invalid");
  if (!newPass || newPass.length < 4 || newPass.length > 40) return Promise.resolve("weak_password");
  if (curPass && newPass === curPass) return Promise.resolve("same_password");
  if (attemptsHit(name)) return Promise.resolve("too_many_attempts");
  if (/^admin$/i.test(name)) {
    if (!curPass) return Promise.resolve("password_required");
    return fetch("/api/admin-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: curPass })
    }).then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }).then(function (j) {
      return acctGet(ADMIN_NAME).then(function (acct) {
        if (acct === null) return "db_error";
        var saveNew = function () {
          return hashPw(newPass, ADMIN_NAME).then(function (nh) {
            var save = acct ? acctSetHash(ADMIN_NAME, nh) : acctCreate(ADMIN_NAME, ADMIN_NAME, nh);
            return save.then(function (okc) {
              if (!okc) return "db_error";
              attemptsClear(ADMIN_NAME);
              return "ok";
            });
          });
        };
        if (j && j.ok) return saveNew();
        if (acct && acct.pass_hash && /^[a-f0-9]{64}$/i.test(String(acct.pass_hash))) {
          return hashPw(curPass, ADMIN_NAME).then(function (h) {
            if (h !== String(acct.pass_hash).toLowerCase()) return "wrong_password";
            return saveNew();
          });
        }
        return "wrong_password";
      });
    }).catch(function () { return "db_error"; });
  }
  return acctGet(name).then(function (acct) {
    if (acct === null) return "db_error";
    if (acct && acct.pass_hash) {
      if (!curPass) return "password_required";
      return hashPw(curPass, name).then(function (h) {
        if (h !== acct.pass_hash) return "wrong_password";
        return hashPw(newPass, name).then(function (nh) {
          return acctSetHash(name, nh).then(function (okc) {
            if (!okc) return "db_error";
            attemptsClear(name);
            return "ok";
          });
        });
      });
    }
    if (acct) {
      return hashPw(newPass, name).then(function (nh) {
        return acctSetHash(name, nh).then(function (okc) {
          if (!okc) return "db_error";
          attemptsClear(name);
          return "ok";
        });
      });
    }
    var prot = protectedUser(name);
    if (prot) {
      if (!curPass) return "password_required";
      return hashPass(curPass, prot.salt).then(function (h) {
        if (h !== prot.hash) return "wrong_password";
        return hashPw(newPass, prot.name).then(function (nh) {
          return acctCreate(prot.name, prot.name, nh).then(function (made) {
            if (!made) return "db_error";
            attemptsClear(name);
            return "ok";
          });
        });
      });
    }
    return "not_found";
  }).catch(function () { return "db_error"; });
};
SupaSocket.prototype.rpc.unbanUser = function (data) {
  var self = this;
  return metaGet("verified", []).then(function (v) {
    var verified = Array.isArray(v) ? v : [];
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating && verified.indexOf(self._myName) === -1) return "admin only";
    var d = {};
    try { d = JSON.parse(data); } catch (e) {}
    var target = String(d.name || "").trim().slice(0, 20);
    if (!target) return "invalid";
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating && protectedUser(target)) return "protected";
    return metaGet("bans", []).then(function (b) {
      var bans = (Array.isArray(b) ? b : []).filter(function (r) { return !(r && r.name === target); });
      return metaSet("bans", bans).then(function () {
        self._broad({ t: "unban", name: target, ts: Date.now() });
        return "ok";
      });
    });
  });
};
SupaSocket.prototype.rpc.verifyUser = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var d = {};
  try { d = JSON.parse(data); } catch (e) {}
  var target = String(d.name || "").trim().slice(0, 20);
  if (!target || target === ADMIN_NAME) return Promise.resolve("invalid");
  return metaGet("verified", []).then(function (v) {
    var arr = Array.isArray(v) ? v : [];
    if (arr.indexOf(target) !== -1) return "already";
    arr.push(target);
    return metaSet("verified", arr).then(function () {
      self._broad({ t: "verified", name: target, ts: Date.now() });
      return "ok";
    });
  });
};
SupaSocket.prototype.rpc.unverifyUser = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var d = {};
  try { d = JSON.parse(data); } catch (e) {}
  var target = String(d.name || "").trim().slice(0, 20);
  if (!target) return Promise.resolve("invalid");
  return metaGet("verified", []).then(function (v) {
    var arr = (Array.isArray(v) ? v : []).filter(function (x) { return x !== target; });
    return metaSet("verified", arr).then(function () {
      self._broad({ t: "unverified", name: target, ts: Date.now() });
      return "ok";
    });
  });
};
function dmPreview(m) {
  if (!m) return "";
  if (m.t === "voice") return "Voice message";
  if (m.text) return String(m.text).slice(0, 80);
  if (m.caption) return String(m.caption).slice(0, 80);
  if (m.url) return "Photo";
  return "";
}
SupaSocket.prototype._dmThreads = function () {
  var self = this;
  return Promise.all([dmRowsAll(), metaGet("verified", []), metaGet("dm_reads", {})]).then(function (r) {
    var rows = r[0], verified = Array.isArray(r[1]) ? r[1] : [];
    var reads = (r[2] && typeof r[2] === "object" && !Array.isArray(r[2])) ? r[2] : {};
    var localReads = SupaSocket._dmReadsLocal || {};
    var me = self._myName;
    var mine = (me === ADMIN_NAME) || verified.indexOf(me) !== -1;
    if (!me || !mine) return [];
    var groups = {};
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i], meta = {};
      try { meta = JSON.parse(row.reply_to || "{}"); } catch (e) {}
      if (!meta.a || !meta.b) continue;
      if (meta.a !== me && meta.b !== me) continue;
      var peer = meta.a === me ? meta.b : meta.a;
      if (!groups[row.type]) groups[row.type] = { peer: peer, rows: [] };
      groups[row.type].rows.push(row);
    }
    var out = [];
    for (var k in groups) {
      var g = groups[k];
      g.rows.sort(function (a, b) { return Number(a.ts) - Number(b.ts); });
      var lastRow = g.rows[g.rows.length - 1];
      var last = dmRowToMsg(lastRow).msg;
      var lastMyTs = 0, lastPeerTs = 0;
      for (var j = 0; j < g.rows.length; j++) {
        var rts = Number(g.rows[j].ts) || 0;
        if (g.rows[j].sender === me) {
          if (rts > lastMyTs) lastMyTs = rts;
        } else if (g.rows[j].sender === g.peer) {
          if (rts > lastPeerTs) lastPeerTs = rts;
        }
      }
      var myRead = Math.max(dmReadVal(reads, me, g.peer), dmReadVal(localReads, me, g.peer), lastMyTs);
      var peerRead = Math.max(dmReadVal(reads, g.peer, me), dmReadVal(localReads, g.peer, me), lastPeerTs);
      var unread = 0;
      for (var u = 0; u < g.rows.length; u++) {
        if (g.rows[u].sender === g.peer && (Number(g.rows[u].ts) || 0) > myRead) unread++;
      }
      out.push({ peer: g.peer, ts: Number(lastRow.ts) || 0, unread: unread, from: lastRow.sender, preview: dmPreview(last), read: peerRead });
    }
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  });
};
SupaSocket.prototype.rpc.getDmThreads = function () {
  return this._dmThreads().then(function (t) { return JSON.stringify(t); });
};
SupaSocket.prototype.rpc.getDm = function (data) {
  var self = this;
  var peer = "";
  try { peer = String((JSON.parse(data) || {}).peer || ""); } catch (e) { peer = String(data || ""); }
  peer = peer.trim().slice(0, 20);
  if (!peer || peer === self._myName) return Promise.resolve("{}");
  return self._dmPairKey(self._myName, peer).then(function (key) {
    return Promise.all([
      restJson("messages?select=id,ts,sender,type,text,url,dur,size,reply_to&type=eq." + key + "&order=ts.asc&limit=5000"),
      metaGet("dm_reads", {})
    ]).then(function (res) {
      var rows = Array.isArray(res[0]) ? res[0] : [];
      var reads = (res[1] && typeof res[1] === "object" && !Array.isArray(res[1])) ? res[1] : {};
      var localReads = SupaSocket._dmReadsLocal || {};
      var lastPeerTs = 0;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].sender === peer) {
          var rts = Number(rows[i].ts) || 0;
          if (rts > lastPeerTs) lastPeerTs = rts;
        }
      }
      var peerRead = Math.max(dmReadVal(reads, peer, self._myName), dmReadVal(localReads, peer, self._myName), lastPeerTs);
      var msgs = rows.map(function (row) { return dmRowToMsg(row).msg; });
      return JSON.stringify({ peer: peer, msgs: msgs, read: peerRead });
    });
  }).catch(function () { return "{}"; });
};
SupaSocket.prototype.rpc.dmDelete = function (data) {
  var self = this;
  var peer = "";
  try { peer = String((JSON.parse(data) || {}).peer || ""); } catch (e) { peer = String(data || ""); }
  peer = peer.trim().slice(0, 20);
  if (!peer || peer === self._myName) return Promise.resolve("invalid");
  return self._dmPairKey(self._myName, peer).then(function (key) {
    return rest("messages?type=eq." + key, "DELETE").then(function () {
      self._inboxSend(peer, { t: "dm", peer: self._myName, ev: "delete", ts: Date.now() });
      return "ok";
    }).catch(function () { return "ok"; });
  });
};
SupaSocket.prototype.rpc.getDeleted = function () {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("[]");
  return metaGet("deleted", []).then(function (d) { return JSON.stringify(Array.isArray(d) ? d : []); });
};
SupaSocket.prototype.rpc.clearDeleted = function () {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  return metaSet("deleted", []).then(function () { return "ok"; });
};
SupaSocket.prototype.rpc.importDeleted = function (data) {
  var self = this;
  if (self._myName !== ADMIN_NAME && !self._adminImpersonating) return Promise.resolve("admin only");
  var list = [];
  try { list = JSON.parse(data); } catch (e) { return Promise.resolve("[]"); }
  if (!Array.isArray(list)) return Promise.resolve("[]");
  return metaGet("deleted", []).then(function (d) {
    var arr = Array.isArray(d) ? d : [], seen = {}, i;
    for (i = 0; i < arr.length; i++) if (arr[i] && arr[i].from) seen[arr[i].from + "|" + arr[i].ts] = 1;
    for (i = 0; i < list.length && arr.length < 300; i++) {
      var r = list[i];
      if (!r || !r.from || r.ts == null || seen[r.from + "|" + r.ts]) continue;
      seen[r.from + "|" + r.ts] = 1;
      arr.push(r);
    }
    arr.sort(function (a, b) { return (Number(b.at || b.ts) || 0) - (Number(a.at || a.ts) || 0); });
    return metaSet("deleted", arr).then(function () { return JSON.stringify({ added: 0, total: arr.length }); });
  });
};
SupaSocket.prototype.rpc.getPinned = function () {
  return metaGet("pinned", null).then(function (p) { return JSON.stringify(p || null); });
};
SupaSocket.prototype.rpc.pinMessage = function (data) {
  var self = this;
  return metaGet("verified", []).then(function (v) {
    var verified = Array.isArray(v) ? v : [];
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating && verified.indexOf(self._myName) === -1) return "admin only";
    var d = {};
    try { d = JSON.parse(data); } catch (e) {}
    var pin = { id: String(d.id || "").slice(0, 64), from: String(d.from || "").slice(0, 20), ts: d.ts != null ? Number(d.ts) : Date.now(), text: String(d.text || "").slice(0, 300), url: String(d.url || "").slice(0, 500), by: self._myName, at: Date.now() };
    if (!pin.id) return "invalid";
    return metaSet("pinned", pin).then(function () { self._broad({ t: "pin", pin: pin }); return "ok"; });
  });
};
SupaSocket.prototype.rpc.unpinMessage = function () {
  var self = this;
  return metaGet("verified", []).then(function (v) {
    var verified = Array.isArray(v) ? v : [];
    if (self._myName !== ADMIN_NAME && !self._adminImpersonating && verified.indexOf(self._myName) === -1) return "admin only";
    return metaSet("pinned", null).then(function () { self._broad({ t: "unpin", by: self._myName, ts: Date.now() }); return "ok"; });
  });
};
window.root = {
  profanity: null,
  kv: { identity: kvStore("identity") },
  superFetch: function (url, opts) { return fetch(url, opts); },
  uploadPlugin: uploadBlob,
  translateTexts: translateTexts,
  createServerSocket: function () { return new SupaSocket(); }
};
fetch("/profanity.json").then(function (r) { return r.json(); }).then(function (a) {
  PROF = Array.isArray(a) ? a : [];
  window.root.profanity = { selectAll: PROF.map(function (w) { return { evaluateItem: w }; }), getLength: PROF.length };
}).catch(function () { window.root.profanity = { selectAll: [], getLength: 0 }; });
window.root.profanity = { selectAll: [], getLength: 0 };

})();
