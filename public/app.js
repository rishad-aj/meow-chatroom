
const MAX_TEXT = 500;
let socket = null;
let myName = null;
let reconnectDelay = 500;
let lastTypingSent = 0;
// Declared up here (rather than next to its own helpers) because the first
// layout/list pass runs during module evaluation, and a `const` further down
// would still be in its temporal dead zone at that point.
const verifiedSet = new Set();
let adminImpersonating = false;
const NSFW_BOT_NAME = "NSFW BLOCKER";
const NSFW_TF_CDN = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
const NSFW_MODEL_JS_CDN = "https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/models/mobilenet_v2/model.min.js";
const NSFW_SHARD_JS_CDN = "https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/models/mobilenet_v2/group1-shard1of1.min.js";
const NSFW_LIB_CDN = "https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/browser/nsfwjs.min.js";
let _nsfwModelPromise = null;
let _nsfwUrlCache = new Map();
let _nsfwInFlight = new Map();
const _nsfwPurgedKeys = new Set();
const _nsfwBotNotifiedKeys = new Set();
function isNsfwBotName(n) {
  const l = String(n || "").trim().toLowerCase();
  return l === "nsfw blocker" || l === "nsfw blocker bot";
}
function delNoteLabelText(by) {
  const b = String(by || "").trim();
  if (isNsfwBotName(b) || b.toLowerCase() === "nsfw") {
    return "This message was deleted by the NSFW Blocker Bot";
  }
  return (b && b !== "admin") ? b + " deleted this message." : "This message was deleted by the admin";
}
function lsGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function lsSet(key, val) { try { localStorage.setItem(key, val); } catch (e) {} }
function hasEmoji(s) {
  return /(?:\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF]|[\u00A9\u00AE\u2122\u2139\u2194-\u2199\u21A9\u21AA\u231A\u231B\u2328\u23CF\u23E9-\u23F3\u23F8-\u23FA\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB-\u25FE\u2600-\u27BF\u2934\u2935\u2B05-\u2B07\u2B1B\u2B1C\u2B50\u2B55\u3030\u303D\u3297\u3299\uFE0F\u200D\u20E3])/.test(s);
}
function nameLetterCount(n) { const m = String(n || "").match(/[A-Za-z]/g); return m ? m.length : 0; }
function nameCharsOk(n) { return /^[A-Za-z0-9 _-]+$/.test(String(n || "")); }
function nameRuleMsg(n) {
  if (!n || Array.from(String(n)).length < 4) return "Name must be at least 4 characters";
  if (hasEmoji(n)) return "Emojis are not allowed in names";
  if (!nameCharsOk(n)) return "Only letters, numbers, - and _ are allowed in names";
  if (nameLetterCount(n) < 4) return "Name must contain at least 4 letters";
  return "";
}
function isSingleEmoji(s) {
  const t = String(s == null ? "" : s).trim();
  if (!t || t.length > 32) return false;
  let graphemes;
  try {
    graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].map((x) => x.segment);
  } catch (e) {
    graphemes = Array.from(t);
  }
  if (graphemes.length !== 1) return false;
  return hasEmoji(t);
}
function isEmojiOnlyText(s) {
  const t = String(s == null ? "" : s).trim();
  if (!t) return false;
  let graphemes;
  try {
    graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].map((x) => x.segment);
  } catch (e) {
    graphemes = Array.from(t);
  }
  const nonSpace = graphemes.filter((g) => g.trim() !== "");
  return nonSpace.length > 0 && nonSpace.every((g) => hasEmoji(g));
}
function syncEmojiClass(bubble, text) {
  const bt = bubble ? bubble.querySelector(".btext") : null;
  if (!bt) return;
  const only = isSingleEmoji(text);
  bubble.classList.toggle("emojiOnly", only);
  bt.classList.toggle("emojiOnlyText", only);
}
let savedNick = lsGet("tgNick_" + (window.generatorName || "chat"));
let savedAdminPass = lsGet("tgAdminPass_" + (window.generatorName || "chat"));
let savedNickApplied = false;
let joinedOnce = false;
const nickKvKey = "tgNick_" + (window.generatorName || "chat");
const adminKvKey = "tgAdminPass_" + (window.generatorName || "chat");
const loginAtKey = "tgLoginAt_" + (window.generatorName || "chat");
let savedLoginAt = Number(lsGet(loginAtKey)) || 0;
function formatKickMsg(respOrSec) {
  let sec = 0;
  if (typeof respOrSec === "number") sec = Math.max(0, Math.ceil(respOrSec));
  else if (typeof respOrSec === "string" && respOrSec.startsWith("kicked:")) sec = Math.max(0, parseInt(respOrSec.slice(7), 10) || 0);
  if (sec > 0) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    const waitStr = m > 0 ? (s > 0 ? m + "m " + s + "s" : m + "m") : s + "s";
    return "You were kicked \u2014 rejoin in " + waitStr;
  }
  return "You were kicked from the chat";
}

// ---------- identity ----------
// A nickname is neither unique nor permanent, so "is this message mine?" must
// not depend on it: two people can pick the same name (messages then swap
// sides / get attributed to the wrong person), and a name may not be applied
// yet when history is rendered (own messages land on the left after a refresh).
// Instead every browser gets a stable uid that rides along with every message.
const uidKvKey = "tgUid_" + (window.generatorName || "chat");
function newUid() {
  try { if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, ""); } catch (e) {}
  return "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
const hadStoredUid = !!lsGet(uidKvKey);
let myUid = lsGet(uidKvKey) || newUid();
if (!hadStoredUid) lsSet(uidKvKey, myUid);

// Every uid this browser has ever held. Messages already sitting in the shared
// stores keep whatever uid they were stamped with, so an ownership test must ask
// whether a message's uid is *one of ours* rather than *the current one* - the
// current one is replaced whenever this browser's storage for the generator is
// lost (or restored a moment later from kv, below).
const uidsKey = "tgUids_" + (window.generatorName || "chat");
const myUids = (() => {
  let a = [];
  try { a = JSON.parse(lsGet(uidsKey) || "[]"); } catch (e) { a = []; }
  return new Set(Array.isArray(a) ? a.map(String) : []);
})();
function rememberMyUid(u) {
  u = String(u || "");
  if (!u) return;
  myUids.add(u);
  try { lsSet(uidsKey, JSON.stringify([...myUids])); } catch (e) {}
}
rememberMyUid(myUid);

// Timestamps of the messages this browser sent. Durable history rows carry no
// uid (the shared table has no such column), so own messages reloaded from
// history are recognised by this ledger, with the nickname as a last resort.
const sentTsKey = "tgSent_" + (window.generatorName || "chat");
let mySentTs = (() => {
  try {
    const a = JSON.parse(lsGet(sentTsKey) || "[]");
    return new Set(Array.isArray(a) ? a.map(String) : []);
  } catch (e) { return new Set(); }
})();
function rememberSentTs(ts) {
  if (ts == null) return;
  mySentTs.add(String(ts));
  while (mySentTs.size > 800) mySentTs.delete(mySentTs.values().next().value);
  try { lsSet(sentTsKey, JSON.stringify([...mySentTs])); } catch (e) {}
}
function isMine(m) {
  if (!m) return false;
  if (isNsfwBotName(m.from)) return false;
  // A private thread has exactly two participants, so "not the other one" is
  // "me" - which stays true even after our uid changed and every stored message
  // came back stamped with the old one (the classic "my own messages are on the
  // left after a refresh" case).
  const peer = dmContextPeer();
  if (peer && m.from) return m.from !== peer;
  if (m.uid) return myUids.has(m.uid);
  if (m.ts != null && mySentTs.has(String(m.ts))) return true;
  return !!myName && m.from === myName;
}
// The peer of the private thread that is currently being rendered (or acted on),
// read off the container's own `data-peer`; "" in the room. Both the live
// container and every stashed thread are stamped with it.
function dmContextPeer() {
  const h = msgHost || messagesEl;
  return (h && h.dataset && h.dataset.peer) || "";
}
// Reserved names that need a password. The real check is on the server; this
// list only drives the "show password field" UI. Keep in sync with
// PROTECTED_USERS in the server script.
const PROTECTED_NAMES = ["Anya", "Jonathan"];
function protectedNameFor(v) {
  const n = String(v || "").trim().toLowerCase();
  for (const p of PROTECTED_NAMES) if (p.toLowerCase() === n) return p;
  return null;
}
function needsPass(name) { return !!String(name || "").trim(); }
let kvNickChecked = false;
async function ensureKvNick() {
  if (kvNickChecked || !root.kv || !root.kv.identity) return;
  kvNickChecked = true;
  try {
    if (!savedNick) {
      const n = await root.kv.identity.get(nickKvKey);
      if (n) savedNick = n;
    }
    if (!savedAdminPass) {
      const p = await root.kv.identity.get(adminKvKey);
      if (p) savedAdminPass = p;
    }
    if (!hadStoredUid) {
      const u = await root.kv.identity.get(uidKvKey);
      if (u && /^[A-Za-z0-9_-]{6,40}$/.test(String(u))) { myUid = String(u); lsSet(uidKvKey, myUid); rememberMyUid(myUid); }
    }
  } catch (e) {}
}
function persistNick(name, pass, refreshLoginAt) {
  lsSet("tgNick_" + (window.generatorName || "chat"), name);
  if (root.kv && root.kv.identity) root.kv.identity.set(nickKvKey, name).catch(() => {});
  if (refreshLoginAt || !savedLoginAt) {
    savedLoginAt = Date.now();
    lsSet(loginAtKey, String(savedLoginAt));
  }
  if (pass) {
    savedAdminPass = pass;
    lsSet("tgAdminPass_" + (window.generatorName || "chat"), pass);
    if (root.kv && root.kv.identity) root.kv.identity.set(adminKvKey, pass).catch(() => {});
  }
}
function clearSavedPass() {
  savedAdminPass = "";
  lsSet("tgAdminPass_" + (window.generatorName || "chat"), "");
  if (root.kv && root.kv.identity) root.kv.identity.delete(adminKvKey).catch(() => {});
}
function promptNickReentry() {
  clearSavedPass();
  forceNick();
}
// The server refuses a nickname that a different live person is already using,
// so the two never share a name (which is what made messages appear under the
// wrong person). Ask for another and prefill the taken one for quick editing.
function showNameTaken(name) {
  toast("\u201C" + (name || "That name") + "\u201D is already in use \u2014 please pick another name");
  forceNick();
  if (name) {
    nickInput.value = name;
    nickInput.dispatchEvent(new Event("input"));
    nickInput.focus();
  }
}
const clearedKey = "tgCleared_" + (window.generatorName || "chat");
let clearedAt = Number(lsGet(clearedKey)) || 0;
const lastSeenKey = "tgLastSeen_" + (window.generatorName || "chat");
let lastSeenAt = Number(lsGet(lastSeenKey)) || 0;
function markSeen() {
  if (document.visibilityState === "hidden") return;
  if (convo.mode === "dm") { if (isNearBottom()) markDmRead(); return; }
  if (convo.mode !== "room") return;
  if (Date.now() < bannerJumpUntil) return;
  if (isNearBottom()) clearUnreadState();
}
setInterval(markSeen, 5000);

/* The chat area the app draws into. `messagesEl` is whatever conversation is on
   screen - the room by default, the private-chat container while one is open -
   so every existing helper (history, reactions, selection, typing, translation)
   keeps working untouched. The room's own DOM is never torn down; it just sits
   where it is, hidden, while a private chat is up. */
const roomMessagesEl = document.getElementById("messagesEl");
const dmMessagesEl = document.getElementById("dmMessagesEl");
let messagesEl = roomMessagesEl;
const onlineSub = document.getElementById("onlineSub");
let onlineCount = 0;
const msgInput = document.getElementById("msgInput");
const sendBtn = document.getElementById("sendBtn");
const SEND_BTN_HTML = sendBtn.innerHTML;
const micBtn = document.getElementById("micBtn");
const menuBtn = document.getElementById("menuBtn");
const menuPop = document.getElementById("menuPop");
const nickItem = document.getElementById("nickItem");
const soundItem = document.getElementById("soundItem");
const nickModal = document.getElementById("nickModal");
const nickInput = document.getElementById("nickInput");
const nickPassInput = document.getElementById("nickPassInput");
const nickOkBtn = document.getElementById("nickOkBtn");
const nickCancelBtn = document.getElementById("nickCancelBtn");
const emojiBtn = document.getElementById("emojiBtn");
const avatar = document.getElementById("avatar");
const chatTitle = document.getElementById("chatTitle");
const titleEditBtn = document.getElementById("titleEditBtn");
const titleModal = document.getElementById("titleModal");
const titleInput = document.getElementById("titleInput");
const titleOkBtn = document.getElementById("titleOkBtn");
const titleCancelBtn = document.getElementById("titleCancelBtn");
const iconBtn = document.getElementById("iconBtn");
const iconModal = document.getElementById("iconModal");
const iconDesc = document.getElementById("iconDesc");
const iconInput = document.getElementById("iconInput");
const iconUploadBtn = document.getElementById("iconUploadBtn");
const iconRemoveBtn = document.getElementById("iconRemoveBtn");
const iconCancelBtn = document.getElementById("iconCancelBtn");
const avatarLetter = document.getElementById("avatarLetter");
const onlineModal = document.getElementById("onlineModal");
const onlineTitle = document.getElementById("onlineTitle");
const onlineBody = document.getElementById("onlineBody");
const onlineCloseBtn = document.getElementById("onlineCloseBtn");
let onlineTimer = null;

let currentIconUrl = "";
function paintRoomListAvatars() {
  const nodes = document.querySelectorAll(".pAvatar.roomAv");
  for (const av of nodes) {
    av.textContent = "";
    if (currentIconUrl) {
      const img = el("img", "avImg");
      img.src = currentIconUrl;
      img.alt = roomTitleText || "Chat Room";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => {
        img.remove();
        av.innerHTML = ROOM_BOOKMARK_SVG;
      }, { once: true });
      av.appendChild(img);
    } else if (typeof ROOM_BOOKMARK_SVG !== "undefined") {
      av.innerHTML = ROOM_BOOKMARK_SVG;
    }
  }
}
function applyIcon(url) {
  currentIconUrl = url || "";
  if (currentIconUrl && typeof nsfwModerateGroupIcon === "function") {
    nsfwModerateGroupIcon(currentIconUrl);
  }
  paintRoomListAvatars();
  if (typeof syncProfilePage === "function") syncProfilePage();
  if (convo.mode !== "room") return;
  avatar.style.background = "";
  avatar.style.backgroundImage = currentIconUrl ? 'url("' + currentIconUrl.replace(/"/g, '\\"') + '")' : "";
  avatar.style.backgroundSize = currentIconUrl ? "cover" : "";
  avatar.style.backgroundPosition = currentIconUrl ? "center" : "";
  avatar.style.backgroundRepeat = currentIconUrl ? "no-repeat" : "";
  avatar.style.color = currentIconUrl ? "transparent" : "";
  if (avatarLetter) avatarLetter.style.visibility = currentIconUrl ? "hidden" : "";
  avatar.classList.toggle("hasPfp", !!currentIconUrl);
}
avatar.addEventListener("click", (e) => {
  if (e.target.closest("#iconBtn")) return;
  e.stopPropagation();
  const profileName = convo.mode === "dm" ? (convo.peer || "") : "__room__";
  const url = convo.mode === "dm" ? pfpFor(convo.peer) : currentIconUrl;
  if (url) {
    openLightbox(url, { profileName });
    return;
  }
  if (typeof openProfilePage === "function" && profileName) {
    openProfilePage(profileName);
  }
});
const topbarHeaderEl = document.getElementById("topbar");
if (topbarHeaderEl) {
  topbarHeaderEl.addEventListener("click", (e) => {
    if (selectionMode || (typeof msgSearchOpen !== "undefined" && msgSearchOpen)) return;
    if (e.target.closest("#backBtn, #topRight, #iconBtn, #titleEditBtn, #selBar, #searchBar, button")) return;
    if (typeof openProfilePage !== "function") return;
    if (convo.mode === "dm" && convo.peer) {
      openProfilePage(convo.peer);
    } else if (convo.mode === "room") {
      openProfilePage("__room__");
    }
  });
}
const field = document.getElementById("field");
const recBar = document.getElementById("recBar");
const composeBar = document.getElementById("composeBar");
const appHost = document.getElementById("app");
function syncComposeH() {
  if (document.getElementById("app").classList.contains("selMode")) return;
  // Hiding the composer (the people screen) would otherwise report a height of
  // zero and collapse the message area's bottom padding.
  const h = composeBar.offsetHeight;
  if (h > 0) appHost.style.setProperty("--compose-h", h + "px");
}
if (typeof ResizeObserver !== "undefined") new ResizeObserver(syncComposeH).observe(composeBar);
syncComposeH();
const recTime = document.getElementById("recTime");
const recCancelBtn = document.getElementById("recCancelBtn");
const attachBtn = document.getElementById("attachBtn");
const imgInput = document.getElementById("imgInput");
const clearItem = document.getElementById("clearItem");
const clearModal = document.getElementById("clearModal");
const clearOkBtn = document.getElementById("clearOkBtn");
const clearCancelBtn = document.getElementById("clearCancelBtn");
const delModal = document.getElementById("delModal");
const delOkBtn = document.getElementById("delOkBtn");
const delCancelBtn = document.getElementById("delCancelBtn");
const bannedModal = document.getElementById("bannedModal");
const bannedOkBtn = document.getElementById("bannedOkBtn");
const tacModal = document.getElementById("tacModal");
const tacAgreeBtn = document.getElementById("tacAgreeBtn");
const tacDeclineBtn = document.getElementById("tacDeclineBtn");
const tacCloseBtn = document.getElementById("tacCloseBtn");
const tacKey = "tgTac_" + (window.generatorName || "chat");
let tacAgreed = lsGet(tacKey) === "1";
const replyBar = document.getElementById("replyBar");
const replyNameEl = document.getElementById("replyName");
const replySnippetEl = document.getElementById("replySnippet");
const replyCloseBtn = document.getElementById("replyCloseBtn");
const replyQuoteBox = document.getElementById("replyQuote");
const editBar = document.getElementById("editBar");
const editLabel = document.getElementById("editLabel");
const editSnippet = document.getElementById("editSnippet");
const editCloseBtn = document.getElementById("editCloseBtn");
const captionModal = document.getElementById("captionModal");
const capImg = document.getElementById("capImg");
const capInput = document.getElementById("capInput");
const capSendBtn = document.getElementById("capSendBtn");
const capCancelBtn = document.getElementById("capCancelBtn");

avatarLetter.textContent = (chatTitle.textContent.trim().charAt(0) || "C").toUpperCase();

/* ---------- profile pictures ----------
   A nickname -> image URL map. The server owns the durable copy (and publishes
   a `pfp` message on every change); this browser caches what it has seen in
   localStorage so avatars are painted instantly on reload, before the server
   answers. Pictures are purely cosmetic: any missing, removed or broken URL
   falls back to the name-coloured initial chip, so nothing else depends on it. */
const PFP_LC_KEY = "tgPfp_" + (window.generatorName || "chat");
const PFP_CACHE_MAX = 300;
let pfpMap = (() => {
  try {
    const o = JSON.parse(lsGet(PFP_LC_KEY) || "{}");
    return (o && typeof o === "object") ? o : {};
  } catch (e) { return {}; }
})();
function savePfpMap() {
  try { lsSet(PFP_LC_KEY, JSON.stringify(pfpMap)); } catch (e) {}
}
function pfpFor(name) {
  if (!name) return "";
  const direct = pfpMap[name];
  if (typeof direct === "string" && direct) return direct;
  const low = String(name).toLowerCase();
  for (const k of Object.keys(pfpMap)) {
    if (k.toLowerCase() === low && typeof pfpMap[k] === "string" && pfpMap[k]) return pfpMap[k];
  }
  return "";
}
let _lastPfpSyncAt = 0;
let _pfpSyncInFlight = null;
function syncPfpsFromServer(force) {
  if (!socket || socket.readyState !== 1 || !socket.rpc || !socket.rpc.getPfps) return Promise.resolve();
  const now = Date.now();
  if (!force && now - _lastPfpSyncAt < 15000) return Promise.resolve();
  if (_pfpSyncInFlight) return _pfpSyncInFlight;
  _lastPfpSyncAt = now;
  _pfpSyncInFlight = Promise.resolve().then(async () => {
    try {
      const pf = JSON.parse(await socket.rpc.getPfps(""));
      if (pf && typeof pf === "object") {
        let changed = false;
        for (const k of Object.keys(pf)) {
          const u = String(pf[k] || "");
          if (k && u && pfpMap[k] !== u) { pfpMap[k] = u; changed = true; }
        }
        if (changed) {
          savePfpMap();
          refreshAvatars();
        }
      }
    } catch (e) {}
  }).finally(() => { _pfpSyncInFlight = null; });
  return _pfpSyncInFlight;
}
function setPfpLocal(name, url) {
  if (!name) return;
  if (url) pfpMap[name] = String(url); else delete pfpMap[name];
  const keys = Object.keys(pfpMap);
  if (keys.length > PFP_CACHE_MAX) for (const k of keys.slice(0, keys.length - PFP_CACHE_MAX)) delete pfpMap[k];
  savePfpMap();
  refreshAvatars();
  if (url && typeof nsfwModeratePfp === "function") {
    nsfwModeratePfp(name, String(url), null);
  }
}
/* Paint one avatar chip: the picture when the nickname has one, else the chip
   the app has always drawn (initial over the name colour). A picture that fails
   to load falls back to the initial instead of leaving an empty circle. */
function paintAvatar(node, name) {
  node.textContent = "";
  node.title = name || "";
  node.classList.remove("hasGhost");
  if (name !== "admin" && !node.classList.contains("adminAvatar")) node.style.background = avatarBg(name);
  if (isDeletedName(name)) { paintGhost(node); return; }
  if (isNsfwBotName(name)) { paintNsfwBot(node); return; }
  const url = pfpFor(name);
  if (!url) { node.textContent = senderInitial(name); return; }
  if (url) {
    const img = document.createElement("img");
    img.className = "avImg";
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => { img.remove(); node.textContent = senderInitial(name); if (node.classList && node.classList.contains("msgAvatar") && !node.closest("#typingRow")) paintAvatarDot(node, name); }, { once: true });
    img.src = url;
    node.appendChild(img);
  } else {
    node.textContent = senderInitial(name);
  }
}
/* Re-paint every avatar that is currently on screen after the map changes:
   message gutters, the open DM header, the chat list, the typing bubble,
   the online/info panels and the who-reacted popover. */
function refreshAvatars() {
  // Every container, including the private chats sitting off-screen, so a
  // picture that arrives late repaints wherever that person appears.
  for (const host of msgContainers()) for (const av of host.querySelectorAll(".msgAvatar")) delete av.dataset.k;
  updateBubbleTails();
  if (convo.mode === "dm") applyHeader();
  try { refreshListView(); } catch (e) {}
  if (document.getElementById("typingRow")) renderTypingBubble();
  if (!onlineModal.classList.contains("hide")) renderOnlineList();
  try {
    if (rxWhoOpen() && rxWhoMsg && rxWhoPill && rxWhoPill.isConnected) {
      const ids = rxIdsFor(rxWhoMsg, rxWhoEmoji);
      if (ids.length) fillReactionWho(rxWhoPill, ids);
    }
  } catch (e) {}
  if (typeof syncSettingsPage === "function") syncSettingsPage();
  if (typeof syncBottomMenu === "function") syncBottomMenu();
}

const pfpPreview = document.getElementById("pfpPreview");
const pfpHint = document.getElementById("pfpHint");
const pfpInput = document.getElementById("pfpInput");
const pfpPickBtn = document.getElementById("pfpPickBtn");
const pfpRemoveBtn = document.getElementById("pfpRemoveBtn");
// The picture the profile modal is about to save: null = leave as-is,
// "" = remove it, an https URL = set it. It is applied together with the name
// (one setName round trip), so a name change can never strand a picture on the
// old nickname.
let pfpDraft = null;
let pfpBusy = false;
function renderPfpPreview() {
  const name = myName || nickInput.value.trim() || "";
  const url = pfpDraft === null ? pfpFor(name) : pfpDraft;
  pfpPreview.textContent = "";
  pfpPreview.style.background = "";
  if (url) {
    const img = document.createElement("img");
    img.className = "avImg";
    img.alt = "";
    img.src = url;
    img.addEventListener("error", () => { img.remove(); pfpPreview.textContent = senderInitial(name) || "?"; }, { once: true });
    pfpPreview.appendChild(img);
  } else {
    pfpPreview.classList.remove("hasGhost");
    if (isDeletedName(name)) paintGhost(pfpPreview);
    else if (isNsfwBotName(name)) paintNsfwBot(pfpPreview);
    else pfpPreview.textContent = senderInitial(name) || "?";
    pfpPreview.style.background = name ? avatarBg(name) : "";
  }
  pfpPreview.classList.toggle("busy", pfpBusy);
  pfpPickBtn.disabled = pfpBusy;
  pfpPickBtn.textContent = pfpBusy ? "Uploading…" : (url ? "Change photo" : "Upload photo");
  pfpRemoveBtn.classList.toggle("hide", !url || pfpBusy);
  pfpHint.textContent = pfpBusy ? "Uploading your photo…" : "Profile picture (optional)";
}
function pickPfpFile() {
  if (!pfpBusy) pfpInput.click();
}
pfpPickBtn.addEventListener("click", pickPfpFile);
pfpPreview.addEventListener("click", () => {
  const img = pfpPreview.querySelector("img");
  if (img && img.src) openLightbox(img.src);
  else pickPfpFile();
});
pfpPreview.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickPfpFile(); } });
pfpRemoveBtn.addEventListener("click", () => { pfpDraft = ""; renderPfpPreview(); });
pfpInput.addEventListener("change", async () => {
  const file = pfpInput.files && pfpInput.files[0];
  pfpInput.value = "";
  if (!file) return;
  if (!/^image\//.test(file.type || "")) { toast("Please choose an image file"); return; }
  // Uploaded before Save so the button can warn while the bytes are in flight;
  // the resulting URL is only committed to the room when Save is pressed.
  pfpBusy = true;
  renderPfpPreview();
  try {
    let blob;
    try {
      blob = await resizeImage(file, 256, 0.85);
    } catch (e) {
      toast("Couldn't read that image");
      return;
    }
    const up = await root.uploadPlugin(blob);
    const url = String((up && up.url) || "");
    if (!up || up.error || !url) { toast("Upload failed: " + ((up && up.error) || "unknown error")); return; }
    pfpDraft = url;
    if (typeof nsfwModeratePfpDraft === "function") {
      nsfwModeratePfpDraft(url, blob, myName || nickInput.value.trim() || "");
    }
  } catch (e) {
    toast("Upload failed");
  } finally {
    pfpBusy = false;
    renderPfpPreview();
  }
});

const _sep = document.querySelector("#messagesEl .sep");
if (_sep) _sep.textContent = fmtDatePill(new Date());

function fmtDatePill(d) {
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const base = d.toLocaleDateString("en-US", { month: "long" }) + " " + d.getDate();
  return d.getFullYear() !== now.getFullYear() ? base + ", " + d.getFullYear() : base;
}

let toastTimer = null;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.remove("hide");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hide"), 2300);
}

function copyFallback(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); toast("Copied"); }
  catch (e) { toast("Couldn't copy"); }
  ta.remove();
}

function scrollBottom(force) {
  if (force || scrollCtnEl.scrollHeight - scrollCtnEl.scrollTop - scrollCtnEl.clientHeight < 60) {
    scrollCtnEl.scrollTop = scrollCtnEl.scrollHeight;
  }
  updateScrollBtn();
}

const roomScrollCtn = document.getElementById("scrollCtn");
let scrollCtnEl = roomScrollCtn;
const scrollDownBtn = document.getElementById("scrollDownBtn");
let _scrollBtnHidden = null;
function updateScrollBtn() {
  const windowed = (convo.mode === "room" && roomWindowedJump) ||
    (convo.mode === "dm" && typeof dmIsWindowed === "function" && dmIsWindowed(convo.peer));
  const hide = !windowed && (scrollCtnEl.scrollHeight - scrollCtnEl.scrollTop - scrollCtnEl.clientHeight < 60);
  if (_scrollBtnHidden !== hide) {
    _scrollBtnHidden = hide;
    scrollDownBtn.classList.toggle("hide", hide);
  }
}
let _roomScrollRaf = 0;
roomScrollCtn.addEventListener("scroll", () => {
  if (convo.mode !== "room") return;
  if (_roomScrollRaf) return;
  _roomScrollRaf = requestAnimationFrame(() => {
    _roomScrollRaf = 0;
    if (convo.mode !== "room") return;
    updateScrollBtn();
    const nb = isNearBottom();
    stickToBottom = !roomWindowedJump && nb;
    if (!nb || roomWindowedJump) {
      userScrolledUp = true;
      syncUnreadChipArrow();
    } else if (document.visibilityState !== "hidden" && Date.now() >= bannerJumpUntil) {
      userScrolledUp = false;
      if (unreadCount || roomMessagesEl.querySelector(".unreadBanner") || !unreadChipBtn.classList.contains("hide")) {
        clearUnreadState();
      }
    }
    maybeLoadOlder();
    if (roomWindowedJump) maybeLoadNewerRoom();
  });
  if (translateOn) {
    clearTimeout(transDebounce);
    transDebounce = setTimeout(() => translateViewport(), 220);
  }
}, { passive: true });
let transDebounce = null;
function animateScrollTo(targetTop) {
  const start = scrollCtnEl.scrollTop;
  const delta = targetTop - start;
  if (Math.abs(delta) < 1) { updateScrollBtn(); return; }
  const dur = Math.min(500, 150 + Math.abs(delta) * 0.3);
  const t0 = Date.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = () => {
    const p = Math.min(1, (Date.now() - t0) / dur);
    scrollCtnEl.scrollTop = start + delta * ease(p);
    if (p < 1) setTimeout(step, 16);
    else updateScrollBtn();
  };
  step();
}
scrollDownBtn.addEventListener("click", () => {
  if (convo.mode === "room" && roomWindowedJump) {
    returnRoomToLatest();
    return;
  }
  if (convo.mode === "dm" && dmIsWindowed(convo.peer)) {
    returnDmToLatest(convo.peer);
    return;
  }
  animateScrollTo(scrollCtnEl.scrollHeight);
});

const unreadChipBtn = document.getElementById("unreadChipBtn");
let unreadCount = 0;
let userScrolledUp = false;
let bannerJumpUntil = 0;
function maxMsgTsIn(host) {
  let mx = 0;
  if (!host) return 0;
  for (const n of host.children) {
    if (!n.classList || !n.classList.contains("msg") || n.dataset.placeholder === "1") continue;
    const t = Number(n.dataset.ts) || 0;
    if (t > mx) mx = t;
  }
  return mx;
}
function isNearBottom() {
  return scrollCtnEl.scrollHeight - scrollCtnEl.scrollTop - scrollCtnEl.clientHeight < 60;
}
function clearUnreadState() {
  unreadCount = 0;
  unreadChipBtn.classList.add("hide");
  roomMessagesEl.querySelectorAll(".unreadBanner").forEach((b) => b.remove());
  lastSeenAt = Math.max(lastSeenAt, Date.now(), maxMsgTsIn(roomMessagesEl));
  lsSet(lastSeenKey, String(lastSeenAt));
  updateBackBadge();
  refreshListView();
}
function ensureUnreadBanner(wrap) {
  if (roomMessagesEl.querySelector(".unreadBanner")) return;
  const banner = el("div", "unreadBanner");
  banner.appendChild(el("span", "unreadLabel", "Unread Messages"));
  const chev = document.createElement("span");
  chev.innerHTML = UNREAD_CHEV;
  banner.appendChild(chev);
  if (wrap) roomMessagesEl.insertBefore(banner, wrap);
  else roomMessagesEl.appendChild(banner);
}
function syncUnreadChipArrow() {
  if (unreadChipBtn.classList.contains("hide") || convo.mode !== "room") return;
  const b = roomMessagesEl.querySelector(".unreadBanner");
  if (!b) { unreadChipBtn.classList.remove("down"); return; }
  const ct = roomScrollCtn.getBoundingClientRect();
  const r = b.getBoundingClientRect();
  unreadChipBtn.classList.toggle("down", r.top > ct.top + ct.height * 0.55);
}
function showUnreadChip(count) {
  if (convo.mode !== "room") return;
  document.getElementById("unreadChipLabel").textContent = count ? count + " unread" : "Unread messages";
  unreadChipBtn.classList.remove("hide");
  requestAnimationFrame(syncUnreadChipArrow);
}
unreadChipBtn.addEventListener("click", () => {
  if (convo.mode !== "room") { unreadChipBtn.classList.add("hide"); return; }
  unreadChipBtn.classList.add("hide");
  bannerJumpUntil = Date.now() + 900;
  if (scrollToNewBanner(true)) {
    setTimeout(() => {
      if (convo.mode === "room" && isNearBottom()) clearUnreadState();
    }, 650);
  } else {
    scrollBottom(true);
    clearUnreadState();
  }
});

/* ================= people screen + private chats =================
   The back arrow walks a small view stack: room -> People -> private chat.
   A private chat is not a separate world: it reuses the exact same message
   rendering, selection, reaction, reply and typing machinery, by pointing
   `messagesEl`/`scrollCtnEl` at the private container while it is open. The
   room's DOM is left untouched (hidden) underneath, so going back is instant
   and losing nothing. A thread you are not looking at keeps its own DOM in
   `dmDom` (off-screen), so arriving messages are drawn where they belong and a
   reopened chat is already painted.
   Nothing private ever touches the room's history store: private messages live
   only in the server's durable DM region and never in the public history. */
const dmScrollEl = document.getElementById("dmScrollCtn");

/* ---------- floating date indicator (Telegram/WhatsApp style) ----------
   Reuses the existing day-divider data/logic (dataset.ts + fmtDatePill, the
   same source refreshDaySeps derives its labels from) but renders it as a
   floating overlay instead of in-flow pills (hidden via .sep.daySep CSS).
   The single pill node is re-parented into whichever chat scroller is active,
   so it is always positioned relative to the visible chat area. Zero-height
   sticky positioning means it never pushes messages; messages scroll
   underneath it. One rAF-throttled passive listener per scroller covers
   wheel, touch, trackpad and programmatic scrolling. */
const stickyWrap = document.getElementById("stickyDateWrap");
const stickyPill = document.getElementById("stickyDate");
const stickyTopbarEl = document.getElementById("topbar");
const stickyPinnedEl = document.getElementById("pinnedBar");
let stickyHideT = null;
let stickyRaf = 0;
let stickyLastTop = -1;
function stickyActive() {
  if (scrollCtnEl === dmScrollEl) return { sc: dmScrollEl, list: dmMessagesEl };
  return { sc: roomScrollCtn, list: roomMessagesEl };
}
function stickyHideNow() {
  clearTimeout(stickyHideT);
  stickyLastTop = -1;
  _stickyGeoKey = "";
  _stickyVisibleTop = null;
  if (stickyWrap) stickyWrap.classList.remove("show");
}
let _stickyGeoKey = "";
let _stickyVisibleTop = null;
function stickyPlace(force) {
  if (!stickyWrap || !appHost) return null;
  if (stickyWrap.parentElement !== appHost) appHost.appendChild(stickyWrap);
  const { sc } = stickyActive();
  if (!sc || sc.classList.contains("hide")) { stickyHideNow(); _stickyGeoKey = ""; _stickyVisibleTop = null; return null; }
  if (!force && _stickyGeoKey && _stickyVisibleTop != null) return _stickyVisibleTop;
  const scRect = sc.getBoundingClientRect();
  if (scRect.width <= 0 || scRect.height <= 0) { stickyHideNow(); _stickyGeoKey = ""; _stickyVisibleTop = null; return null; }
  const appRect = appHost.getBoundingClientRect();
  let topEdge = scRect.top - appRect.top;
  if (stickyTopbarEl && !stickyTopbarEl.classList.contains("hide")) {
    const tr = stickyTopbarEl.getBoundingClientRect();
    if (tr.height > 0) topEdge = Math.max(topEdge, tr.bottom - appRect.top);
  }
  if (stickyPinnedEl && !stickyPinnedEl.classList.contains("hide") && sc === roomScrollCtn) {
    const pr = stickyPinnedEl.getBoundingClientRect();
    if (pr.height > 0) topEdge = Math.max(topEdge, pr.bottom - appRect.top);
  }
  const topPx = Math.round(topEdge + 8);
  const leftPx = Math.round(scRect.left - appRect.left);
  const widthPx = Math.round(sc.clientWidth || scRect.width);
  const key = topPx + "|" + leftPx + "|" + widthPx;
  if (key !== _stickyGeoKey) {
    _stickyGeoKey = key;
    stickyWrap.style.top = topPx + "px";
    stickyWrap.style.left = leftPx + "px";
    stickyWrap.style.width = widthPx + "px";
    stickyWrap.style.right = "auto";
  }
  _stickyVisibleTop = appRect.top + topEdge;
  return _stickyVisibleTop;
}
function stickyShow() {
  const visibleTop = stickyPlace(false);
  if (visibleTop == null) return;
  const { list } = stickyActive();
  const kids = list.children;
  const len = kids.length;
  if (!len) return;
  // O(log N) binary search for the first child whose bottom extends below visibleTop + 28
  let lo = 0;
  let hi = len - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = kids[mid].getBoundingClientRect();
    if (r.bottom > visibleTop + 28) {
      hit = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  if (hit === -1) hit = len - 1;
  // Check only the immediate neighborhood around `hit` for an in-flow daySep at the top edge
  const checkStart = Math.max(0, hit - 2);
  const checkEnd = Math.min(len - 1, hit + 2);
  for (let i = checkStart; i <= checkEnd; i++) {
    const n = kids[i];
    if (n.classList && n.classList.contains("daySep")) {
      const sr = n.getBoundingClientRect();
      if (sr.bottom > visibleTop && sr.top < visibleTop + 48) {
        stickyHideNow();
        return;
      }
    }
  }
  // Resolve timestamp from `hit` (or nearest .msg neighbor)
  let ts = 0;
  for (let i = hit; i < len && i <= hit + 4; i++) {
    const n = kids[i];
    if (n.classList && n.classList.contains("msg")) {
      ts = Number(n.dataset && n.dataset.ts) || 0;
      if (ts) break;
    }
  }
  if (!ts) {
    for (let i = hit - 1; i >= 0 && i >= hit - 4; i--) {
      const n = kids[i];
      if (n.classList && n.classList.contains("msg")) {
        ts = Number(n.dataset && n.dataset.ts) || 0;
        if (ts) break;
      }
    }
  }
  if (!ts) return;
  const label = fmtDatePill(new Date(ts));
  if (label && stickyPill.textContent !== label) stickyPill.textContent = label;
  if (!label) return;
  stickyPill.classList.remove("hide");
  stickyWrap.classList.add("show");
  clearTimeout(stickyHideT);
  stickyHideT = setTimeout(() => stickyWrap.classList.remove("show"), 1500);
}
function stickyOnScroll() {
  const { sc } = stickyActive();
  if (sc.scrollTop === stickyLastTop) return;
  stickyLastTop = sc.scrollTop;
  if (stickyRaf) return;
  stickyRaf = requestAnimationFrame(() => { stickyRaf = 0; stickyShow(); });
}
for (const scroller of [roomScrollCtn, dmScrollEl]) {
  scroller.addEventListener("scroll", stickyOnScroll, { passive: true });
}
window.addEventListener("resize", () => {
  _stickyGeoKey = "";
  _stickyVisibleTop = null;
  if (stickyWrap && stickyWrap.classList.contains("show")) stickyPlace(true);
});
const peopleScreen = document.getElementById("peopleScreen");
const peopleHead = document.getElementById("peopleHead");
const peopleListEl = document.getElementById("peopleList");
const peopleSearchInput = document.getElementById("convoFilter");
const peopleMenuBtn = document.getElementById("peopleMenuBtn");
const chatFoldersEl = document.getElementById("chatFolders");
const cfIndicator = document.getElementById("cfIndicator");
const cfBadgeAll = document.getElementById("cfBadgeAll");
const cfBadgePrivate = document.getElementById("cfBadgePrivate");
const cfBadgeRoom = document.getElementById("cfBadgeRoom");
const chatListPromo = document.getElementById("chatListPromo");
const chatPromoClose = document.getElementById("chatPromoClose");
const PROMO_DISMISS_KEY = "tgChatPromoDismiss_" + (window.generatorName || "chat");
let activeFolder = "all";
let chatPromoDismissed = lsGet(PROMO_DISMISS_KEY) === "1";
let cfIndicatorReady = false;
let cfAnimatingUntil = 0;

function syncFolderIndicator(animate) {
  if (!chatFoldersEl || !cfIndicator) return;
  const activeTab = chatFoldersEl.querySelector(".cfTab.active");
  if (!activeTab) return;
  const w = activeTab.offsetWidth;
  if (!w) {
    cfIndicatorReady = false;
    return;
  }
  if (!animate && Date.now() < cfAnimatingUntil) return;
  const shouldAnim = !!animate && cfIndicatorReady;
  if (shouldAnim) {
    cfAnimatingUntil = Date.now() + 310;
  } else {
    cfIndicator.classList.add("noAnim");
  }
  cfIndicator.style.width = w + "px";
  cfIndicator.style.transform = "translateX(" + activeTab.offsetLeft + "px)";
  cfIndicator.style.opacity = "1";
  if (!shouldAnim) {
    // Force layout flush so the subsequent transition re-enables cleanly.
    void cfIndicator.offsetWidth;
    cfIndicator.classList.remove("noAnim");
  }
  cfIndicatorReady = true;
}
if (chatFoldersEl && typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => syncFolderIndicator(false)).observe(chatFoldersEl);
}

/* Browsers (especially Microsoft Edge) insist on autofilling this box with our
   saved username and painting it white. Keep it readonly until real user
   interaction and ignore any value that arrives while readonly or unfocused. */
let filterUserTyped = false;
if (peopleSearchInput) {
  const unlockSearch = () => {
    if (peopleSearchInput.readOnly) peopleSearchInput.readOnly = false;
  };
  peopleSearchInput.addEventListener("pointerdown", unlockSearch);
  peopleSearchInput.addEventListener("touchstart", unlockSearch, { passive: true });
  peopleSearchInput.addEventListener("keydown", (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key !== "Tab" && e.key !== "Escape") {
      unlockSearch();
      filterUserTyped = true;
    }
  });
  peopleSearchInput.addEventListener("focus", (e) => {
    if (e.isTrusted && peopleSearchInput.matches && peopleSearchInput.matches(":focus-visible")) {
      unlockSearch();
    }
  });
  peopleSearchInput.addEventListener("blur", () => {
    if (!peopleSearchInput.value) {
      filterUserTyped = false;
      peopleSearchInput.readOnly = true;
    }
  });
  peopleSearchInput.addEventListener("animationstart", (e) => {
    if (e.animationName === "convoAutofillStart" && !filterUserTyped) {
      peopleSearchInput.value = "";
      peopleSearchInput.readOnly = true;
      renderPeopleList();
    }
  });
}

function syncChatPromo() {
  if (!chatListPromo) return;
  const hasPhoto = !!(myName && pfpFor(myName));
  chatListPromo.classList.toggle("hide", chatPromoDismissed || hasPhoto);
  if (typeof syncBottomMenu === "function") syncBottomMenu();
}
if (chatPromoClose) {
  chatPromoClose.addEventListener("click", (e) => {
    e.stopPropagation();
    chatPromoDismissed = true;
    lsSet(PROMO_DISMISS_KEY, "1");
    syncChatPromo();
  });
}
if (chatListPromo) {
  const openProfileFromPromo = () => { if (nickItem) nickItem.click(); };
  chatListPromo.addEventListener("click", openProfileFromPromo);
  chatListPromo.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openProfileFromPromo(); }
  });
}
const FOLDER_ORDER = ["all", "private", "room"];
function folderIndex(f) {
  const idx = FOLDER_ORDER.indexOf(f);
  return idx >= 0 ? idx : 0;
}
function ensureFolderPanes() {
  if (!peopleListEl) return null;
  let paneAll = peopleListEl.querySelector('.peopleFolderPane[data-folder="all"]');
  let panePrivate = peopleListEl.querySelector('.peopleFolderPane[data-folder="private"]');
  let paneRoom = peopleListEl.querySelector('.peopleFolderPane[data-folder="room"]');
  if (!paneAll || !panePrivate || !paneRoom) {
    peopleListEl.textContent = "";
    paneAll = el("div", "peopleFolderPane");
    paneAll.dataset.folder = "all";
    panePrivate = el("div", "peopleFolderPane");
    panePrivate.dataset.folder = "private";
    paneRoom = el("div", "peopleFolderPane");
    paneRoom.dataset.folder = "room";
    peopleListEl.appendChild(paneAll);
    peopleListEl.appendChild(panePrivate);
    peopleListEl.appendChild(paneRoom);
  }
  return { all: paneAll, private: panePrivate, room: paneRoom };
}
function syncFolderPager(animate) {
  if (!peopleListEl) return;
  const idx = folderIndex(activeFolder);
  if (!animate) peopleListEl.classList.add("noAnim");
  peopleListEl.style.setProperty("--folder-tx", (-idx * 100) + "%");
  if (!animate) {
    void peopleListEl.offsetWidth;
    peopleListEl.classList.remove("noAnim");
  }
}
function setActiveFolder(nextFolder, animate) {
  const f = FOLDER_ORDER.includes(nextFolder) ? nextFolder : "all";
  const changed = f !== activeFolder;
  activeFolder = f;
  if (chatFoldersEl) {
    chatFoldersEl.querySelectorAll(".cfTab").forEach((t) => {
      const on = (t.dataset.folder || "all") === activeFolder;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
  }
  syncFolderIndicator(!!animate);
  syncFolderPager(!!animate);
  if (changed && (!peopleListEl || !peopleListEl.querySelector(".peopleFolderPane"))) {
    renderPeopleList(!!animate);
  }
}
if (chatFoldersEl) {
  chatFoldersEl.querySelectorAll(".cfTab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const f = tab.dataset.folder || "all";
      if (f === activeFolder) return;
      setActiveFolder(f, true);
    });
  });
}
const backBtn = document.getElementById("backBtn");
const backBadge = document.getElementById("backBadge");
const dmDelModal = document.getElementById("dmDelModal");
const dmDelDesc = document.getElementById("dmDelDesc");
const dmDelOkBtn = document.getElementById("dmDelOkBtn");
const dmDelCancelBtn = document.getElementById("dmDelCancelBtn");
const peopleTitleEl = document.getElementById("peopleTitle");
const peopleSubEl = document.getElementById("peopleSub");

/* Wide screens get the desktop messenger layout instead of the phone one: the
   conversation list is a permanent left column, so there is no "back" to click -
   picking a row swaps the pane beside it. The CSS handles the placing; the few
   things CSS cannot express (which pane is showing, the list's 5s refresh, the
   list's own heading) are mirrored onto `body.desk` here. */
const DESK_QUERY = "(min-width: 820px)";
const deskMQ = window.matchMedia(DESK_QUERY);
function isDesk() { return deskMQ.matches; }

/* Private chat is a verified-user feature: `dmAllowed()` is whether *this*
   browser has it at all, and `canDm(name)` whether a given person may be in a
   private chat with us. The server enforces the same two rules authoritatively
   (see mayDm/dmName in the server script) - this is the matching UI side. */
function dmAllowed() { return isAdmin() || (!!myName && verifiedSet.has(myName)); }
function canDm(name) { return !!name && name !== myName && (name === "admin" || verifiedSet.has(name)); }

// Every place that lists conversations, so the "is the list on screen" test
// lives in exactly one place.
let _listViewRaf = 0;
function refreshListView() {
  if (!(peopleOpen || isDesk())) return;
  if (_listViewRaf) return;
  _listViewRaf = requestAnimationFrame(() => {
    _listViewRaf = 0;
    if (peopleOpen || isDesk()) renderPeopleList();
  });
}
// ...and the same for the People/private-chat screen being on screen at all.
function setPeopleScreenVisible(v) {
  const show = !!v || isDesk();
  peopleScreen.classList.toggle("hide", !show);
  appHost.classList.toggle("peopleMode", !!v && !isDesk());
  if (typeof syncBottomMenu === "function") syncBottomMenu();
}

function startPeopleTimer() { clearInterval(peopleTimer); peopleTimer = setInterval(refreshPeople, 12000); }

/* Append target override. Building a message for a conversation that isn't on
   screen (a stashed private chat) needs the same renderers to drop it into that
   thread's own DOM instead of the visible one. */
let msgHost = null;
/* An empty private thread shows a "No messages yet" hint; the first real
   message (incoming or our own outgoing placeholder) retires it. */
function stripEmptyHint(host) {
  const hint = host && host.firstElementChild;
  if (hint && hint.classList && hint.classList.contains("pEmpty")) hint.remove();
}
function hostEl() { const h = msgHost || messagesEl; stripEmptyHint(h); return h; }
/* The history store is the ROOM's, and its loads are async - a load that
   finishes after a private chat was opened must not spill room rows into that
   chat's container. Every history path appends through here instead. */
function addRoomMessageDom(m) { return withMsgHost(roomMessagesEl, () => addMessageDom(m)); }
function withMsgHost(host, fn) {
  const prev = msgHost;
  msgHost = host;
  try { return fn(); } finally { msgHost = prev; }
}

const DM_UNREAD_KEY = "tgDmUnread_" + (window.generatorName || "chat");
const dmUnreadMap = (() => {
  try { const o = JSON.parse(lsGet(DM_UNREAD_KEY) || "{}"); return (o && typeof o === "object") ? o : {}; } catch (e) { return {}; }
})();
const dmUnreadBumpAt = {};
function saveDmUnread() { try { lsSet(DM_UNREAD_KEY, JSON.stringify(dmUnreadMap)); } catch (e) {} }
function roomUnreadTotal() {
  return Math.max(0, Number(unreadCount) || 0);
}
function dmUnreadTotal() {
  if (!dmAllowed()) return 0;
  let n = 0;
  for (const k of Object.keys(dmUnreadMap)) {
    if (!canDm(k)) continue;
    const v = Math.max(0, Number(dmUnreadMap[k]) || 0);
    if (v > 0) n += v;
  }
  return n;
}
function updateFolderBadges() {
  const roomNotif = roomUnreadTotal();
  const privateNotif = dmAllowed() ? dmUnreadTotal() : 0;
  const allNotif = roomNotif + privateNotif;
  const c1 = setFolderBadge(cfBadgeAll, allNotif);
  const c2 = setFolderBadge(cfBadgePrivate, privateNotif);
  const c3 = setFolderBadge(cfBadgeRoom, roomNotif);
  if (c1 || c2 || c3) requestAnimationFrame(() => syncFolderIndicator(false));
  if (typeof syncBottomMenu === "function") syncBottomMenu();
}
function updateBackBadge() {
  const dmN = dmAllowed() ? dmUnreadTotal() : 0;
  const roomN = convo.mode !== "room" ? roomUnreadTotal() : 0;
  const n = dmN + roomN;
  backBadge.textContent = n > 99 ? "99+" : String(n);
  backBadge.classList.toggle("hide", n === 0);
  updateFolderBadges();
}

let convo = { mode: "room", peer: "" };   // "room" | "people" | "dm"
let peopleOpen = false;
let peopleTimer = null;
let onlineNames = new Set();
let dmThreads = [];
let dmPeerRead = 0;                       // the other side's read mark in the open chat
let dmReadSentAt = 0;
let roomHistoryStale = false;
let roomTitleText = chatTitle.textContent.trim();
let dmDelTarget = "";
const dmDom = new Map();                  // peer -> off-screen DOM holding that thread
const dmScrollTops = new Map();           // peer -> scroll position when it was last left
// Your own private messages carry a tick the moment they are on screen: a
// single check while the message is merely sent, the second check appearing
// once the other side's read mark passes it. The room's own `.tsCheck` would
// draw a tick of its own inside a private thread, so it is suppressed there (see
// the CSS) and this is the only tick source in a private chat.
const DM_TICK_SENT_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="m3.5 9.25 2.75 2.75 6.25-6.75"/></svg>';
const LIST_TICK_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="m1.75 9.75 2.5 2.5m3.5-4 2.5-2.5m-4.5 4 2.5 2.5 6-6.5"/></svg>';
const DM_TICK_SEEN_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="m1.75 9.75 2.5 2.5m3.5-4 2.5-2.5m-4.5 4 2.5 2.5 6-6.5"/></svg>';

function setRoomTitle(t) {
  roomTitleText = String(t || "");
  if (convo.mode === "room") {
    chatTitle.textContent = roomTitleText;
    avatarLetter.textContent = (roomTitleText.trim().charAt(0) || "C").toUpperCase();
  }
  if (typeof syncProfilePage === "function") syncProfilePage();
}
// One place decides what the header shows, because both the avatar area and the
// two title buttons are shared between the room and a private chat.
let lastMobileChat = { mode: "room", peer: "" };

function applyHeader() {
  const dmPeer = convo.mode === "dm" ? convo.peer : (convo.mode === "people" && !isDesk() && dmMessagesEl && dmMessagesEl.dataset.peer ? dmMessagesEl.dataset.peer : "");
  if (dmPeer) {
    const peer = dmPeer;
    chatTitle.textContent = peer;
    const url = pfpFor(peer);
    avatar.style.background = avatarBg(peer);
    avatar.style.backgroundImage = url ? 'url("' + url.replace(/"/g, '\\"') + '")' : "";
    avatar.style.backgroundSize = url ? "cover" : "";
    avatar.style.backgroundPosition = url ? "center" : "";
    avatar.style.backgroundRepeat = url ? "no-repeat" : "";
    avatar.style.color = url ? "transparent" : "";
    avatar.classList.toggle("hasPfp", !!url);
    avatarLetter.classList.remove("hasGhost");
    avatarLetter.style.visibility = url ? "hidden" : "";
    if (url) { avatarLetter.textContent = ""; }
    else if (isDeletedName(peer)) { avatarLetter.textContent = ""; paintGhost(avatarLetter); }
    else if (isNsfwBotName(peer)) { avatarLetter.textContent = ""; paintNsfwBot(avatarLetter); }
    else { avatarLetter.textContent = senderInitial(peer); }
    onlineSub.textContent = onlineNames.has(peer) ? "online" : "offline";
    iconBtn.classList.add("hide");
    titleEditBtn.classList.add("hide");
  } else {
    avatar.style.background = "";
    avatarLetter.classList.remove("hasGhost");
    avatarLetter.textContent = (roomTitleText.trim().charAt(0) || "C").toUpperCase();
    applyIcon(currentIconUrl);
    chatTitle.textContent = roomTitleText;
    showOnlineStatus();
    if (isAdmin()) {
      iconBtn.classList.remove("hide");
      titleEditBtn.classList.remove("hide");
    }
  }
  appHost.classList.toggle("dmMode", !!dmPeer);
  syncBackIcon();
}
function retargetTailObserver() {
  try { tailObserver.disconnect(); tailObserver.observe(messagesEl, { childList: true }); } catch (e) {}
}
/* Content can grow after the fact - a lazy photo finishing its load, the
   composer wrapping onto a second line, a day separator or read tick being
   inserted - and any of those silently pushes the newest message out of view
   whenever you were sitting at the bottom. `stickToBottom` remembers whether the
   view was parked there (programmatic scrolls fire a scroll event too, so it
   stays honest), and a either container or message list changing size pulls the
   view back down when that was the case. Somebody who scrolled up is never
   touched, so this cannot fight anyone reading back through history. */
let stickToBottom = true;
let selSuppressResyncUntil = 0;
function resyncBottom() {
  if (!stickToBottom) return;
  if (Date.now() < selSuppressResyncUntil) return;
  if (document.getElementById("app").classList.contains("selMode")) return;
  const sc = scrollCtnEl;
  if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 1) return;
  sc.scrollTop = sc.scrollHeight;
  updateScrollBtn();
}
if (typeof ResizeObserver !== "undefined") {
  const sizeWatcher = new ResizeObserver((entries) => {
    for (const en of entries) {
      if (en.target === scrollCtnEl || en.target === messagesEl) { resyncBottom(); return; }
    }
  });
  sizeWatcher.observe(roomScrollCtn);
  sizeWatcher.observe(dmScrollEl);
  sizeWatcher.observe(roomMessagesEl);
  sizeWatcher.observe(dmMessagesEl);
}
// Message DOM that leaves the screen (a stashed thread, a re-rendered thread) is
// gone for good, so its selection/reaction bookkeeping goes with it.
function msgByWrapCleanup(host) {
  for (const w of [...msgByWrap.keys()]) {
    if (!host.contains(w)) continue;
    msgByWrap.delete(w);
    selItems.delete(w);
  }
}
function findMsgDomIn(host, id, from, mts) {
  if (!host) return null;
  for (const n of [...host.children]) {
    if (!n.dataset) continue;
    if (id && n.dataset.id === id) return n;
    if (mts != null && n.dataset.ts && Number(n.dataset.ts) === Number(mts) && (!from || n.dataset.from === from || n.dataset.from === "Deleted Account" || from === "Deleted Account")) return n;
  }
  return null;
}
function dmHostFor(peer) {
  let h = dmDom.get(peer);
  if (!h) { h = el("div", "dmHold"); dmDom.set(peer, h); }
  // Stamped so ownership inside a stashed thread is readable straight off the
  // container (see dmContextPeer).
  h.dataset.peer = peer;
  return h;
}
// Everything the app considers "rendered messages" - the visible conversation,
// the room (which stays alive behind a private chat) and every stashed thread -
// so lookups by id keep working for messages that are merely off screen.
function msgContainers() {
  const list = [messagesEl, roomMessagesEl, dmMessagesEl];
  for (const h of dmDom.values()) list.push(h);
  return list;
}

function fmtTimeShort(ts) {
  const n = Number(ts) || 0;
  if (!n) return "";
  const d = new Date(n);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (now - d < 6 * 86400000) return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
  return (d.getMonth() + 1) + "/" + d.getDate();
}

// The verification badge rosette icon, drawn once and reused by the list's
// verify button, the profile verify tile, and the selection toolbar's.
const VERIFY_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="17" height="17"><path fill="currentColor" fill-rule="evenodd" d="M530.1 0.9c-1.87 0.49-7.85 2.19-13.28 3.79-5.43 1.6-12.87 4.4-16.52 6.22-3.65 1.82-10.29 6.17-14.76 9.67-4.46 3.5-28.7 26.71-53.86 51.59-39.67 39.21-47.03 45.85-55.35 49.86-5.27 2.55-13.57 5.73-18.44 7.07-7.33 2.01-21.13 2.63-79.7 3.61-38.96 0.65-73.83 1.84-77.48 2.65-3.65 0.8-10.29 2.9-14.76 4.67-4.46 1.76-11.1 5.39-14.75 8.06-3.66 2.67-10.65 9.09-15.54 14.25-5.18 5.47-10.81 13.42-13.46 18.99-2.51 5.28-5.4 13.25-6.42 17.71-1.23 5.41-2.22 31.04-2.98 76.75-0.63 37.74-1.85 72.61-2.72 77.48-0.87 4.87-3.03 12.17-4.79 16.23-1.77 4.06-5.24 10.37-7.72 14.02-2.47 3.65-20.5 22.91-40.07 42.8-19.56 19.89-41.51 42.52-48.78 50.3-7.27 7.77-15.34 18.07-17.93 22.87-2.59 4.8-6.08 14.38-7.74 21.28-1.67 6.9-3.04 15.2-3.05 18.45-0.02 3.24 1.3 11.21 2.94 17.71 1.63 6.49 5.23 16.45 8.01 22.13 3.14 6.44 9.34 15.06 16.44 22.88 6.27 6.9 25.49 26.82 42.72 44.27 17.23 17.46 35.06 35.88 39.64 40.96 4.57 5.07 10.41 13.37 12.96 18.45 2.56 5.07 5.61 12.54 6.78 16.6 1.63 5.69 2.39 24.13 3.3 80.43 0.88 54.48 1.69 74.93 3.21 80.43 1.12 4.06 4.97 12.36 8.55 18.45 3.58 6.09 10.54 15.27 15.47 20.4 6.6 6.86 12.08 10.83 20.77 15.03 6.49 3.14 14.46 6.5 17.71 7.47 4.04 1.2 27.26 1.94 73.79 2.35 37.34 0.33 72.53 1.27 78.22 2.09 6.6 0.95 14.72 3.59 22.5 7.33 11.64 5.58 14.37 7.99 61.99 54.73 28.51 27.99 53.59 51.36 58.66 54.65 4.87 3.16 14.17 7.56 20.66 9.77 9.82 3.34 14.17 3.99 25.83 3.86 11-0.13 16.72-1.04 26.56-4.24 6.9-2.25 15.54-6.1 19.19-8.57 3.65-2.46 23.57-21.2 44.27-41.65 20.7-20.44 43.28-42.42 50.18-48.85 6.9-6.42 15.53-13.38 19.19-15.45 3.65-2.07 10.79-5.22 15.86-6.99 5.07-1.78 13.71-3.88 19.19-4.68 5.48-0.79 35.19-1.46 66.04-1.48 31.1-0.01 62-0.75 69.36-1.64 7.94-0.96 17.44-3.3 23.61-5.82 7-2.85 14.14-7.47 22.14-14.33 7.93-6.78 13.88-13.48 18.13-20.37 3.47-5.64 7.7-14.57 9.38-19.84 2.87-8.95 3.15-14.49 4.2-81.91 0.95-60.71 1.53-73.74 3.6-81.17 1.36-4.87 4.08-12.18 6.05-16.24 1.96-4.05 7.07-11.43 11.36-16.39 4.28-4.95 25.84-27.53 47.9-50.18 22.06-22.64 42.82-44.48 46.14-48.54 3.31-4.06 7.92-12.36 10.24-18.45 2.32-6.08 5.07-15.71 6.11-21.4 1.48-8.07 1.52-12.67 0.19-21.03-0.93-5.88-3.38-15.18-5.44-20.66-2.06-5.48-5.94-13.28-8.63-17.34-2.68-4.06-26.41-29.29-52.73-56.08-32.04-32.62-49.38-51.38-52.5-56.82-2.55-4.46-6.15-12.43-7.98-17.71-3.23-9.27-3.38-12.01-4.38-81.17-0.58-39.76-1.73-74.85-2.59-78.95-0.85-4.06-2.92-11.03-4.61-15.5-1.68-4.46-6.71-12.6-11.17-18.08-4.45-5.48-11.59-12.72-15.85-16.09-4.26-3.37-11.9-8.02-16.97-10.33-5.08-2.31-12.05-4.92-15.5-5.79-3.69-0.94-35.78-2.1-77.85-2.82-53.88-0.91-73.58-1.74-79.69-3.32-4.47-1.16-11.77-3.95-16.24-6.22-4.46-2.26-11.1-6.52-14.75-9.46-3.66-2.94-28.06-26.11-54.24-51.48-26.18-25.37-50.08-47.7-53.13-49.62-3.04-1.92-11.18-5.3-18.08-7.5-7.05-2.25-17.06-4.22-22.87-4.51-5.68-0.28-11.87-0.12-13.74 0.36z M698.06 378.95c-2.03 0.6-6.68 3.09-10.33 5.55-3.65 2.46-9.74 8.06-13.53 12.44-3.78 4.39-10.09 12.07-14.02 17.08-3.92 5-11.78 14.97-17.46 22.14-5.68 7.18-17.64 21.89-26.57 32.7-8.93 10.81-17.88 21.77-19.9 24.35-2.02 2.58-18.89 23.94-37.47 47.48-18.59 23.54-36.61 45.79-40.05 49.44-3.43 3.66-11.88 14.28-18.77 23.62-6.89 9.33-14.61 18.79-17.16 21.03-3.72 3.25-5.22 3.76-7.59 2.58-1.62-0.81-20.88-19.08-42.8-40.59-28.82-28.29-41.78-40.01-46.85-42.37-5.51-2.57-9.7-3.27-19.56-3.27-9.42 0-14.19 0.74-19.18 2.99-3.66 1.64-9.55 5.6-13.1 8.8-3.55 3.2-8.37 9.63-10.7 14.3-3.65 7.3-4.24 10.19-4.23 20.66 0.01 9.59 0.74 13.74 3.43 19.56 1.99 4.3 9.18 13.53 17.23 22.13 7.6 8.12 25.82 26.94 40.48 41.83 14.66 14.88 37.62 37.43 51.01 50.09 16.54 15.65 26.72 24.12 31.73 26.42 4.06 1.86 11.69 3.83 16.97 4.37 8.86 0.9 10.42 0.59 20.47-4.05 7.79-3.59 13.03-7.33 18.45-13.15 4.16-4.47 11.88-13.43 17.16-19.92 5.28-6.49 14.24-17.8 19.92-25.14 5.69-7.34 27.93-35.16 49.44-61.82 21.51-26.67 45.75-56.93 53.87-67.26 8.12-10.32 26.76-33.64 41.43-51.81 14.68-18.17 32.85-41.01 40.4-50.75 7.54-9.74 15.29-20.87 17.23-24.72 1.93-3.86 3.92-9.5 4.43-12.55 0.52-3.15-0.11-10.29-1.46-16.6-1.37-6.4-4.18-13.87-6.66-17.71-2.36-3.65-6.85-8.59-9.98-10.98-3.13-2.39-7.85-5.21-10.49-6.27-2.85-1.15-10.34-1.88-18.45-1.81-7.51 0.07-15.31 0.62-17.34 1.21z"/></svg>';
const KICK_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>';
const LIST_PIN_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M16 3l5 5-2 2-1.5-.5-3.5 3.5.5 3-1.5 1.5-3.5-3.5-4.5 4.5-1-1 4.5-4.5-3.5-3.5L6.5 9l3 .5L13 6l-.5-1.5L14 3z"/></svg>';
const MUTE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5zm4.5 4.1l1.4-1.4L19 9.8l2.1-2.1 1.4 1.4L20.4 11.2l2.1 2.1-1.4 1.4L19 12.6l-2.1 2.1-1.4-1.4 2.1-2.1-2.1-2.1z"/></svg>';
const ROOM_BOOKMARK_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M6.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v15.4a.6.6 0 0 1-.96.48L12 16.4l-6.04 4.48A.6.6 0 0 1 5 20.4V5a1.5 1.5 0 0 1 1.5-1.5z"/></svg>';

function isSoundMuted() {
  try { return !soundOn; } catch (e) { return lsGet("tgSound_" + (window.generatorName || "chat")) === "off"; }
}
function buildPreviewEl(sender, text) {
  const prev = el("div", "pPreview");
  if (sender) prev.appendChild(el("span", "pSender", sender + ":"));
  prev.appendChild(el("span", "pPreviewText", text || ""));
  return prev;
}
function setFolderBadge(node, count) {
  if (!node) return false;
  const n = Math.max(0, Number(count) || 0);
  const txt = n > 999 ? "999+" : String(n);
  const hidden = n === 0;
  const changed = node.textContent !== txt || node.classList.contains("hide") !== hidden;
  node.textContent = txt;
  node.classList.toggle("hide", hidden);
  if (!hidden) node.title = n === 1 ? "1 unread notification" : n + " unread notifications";
  else node.removeAttribute("title");
  return changed;
}

/* The admin's place to verify or kick online users who are not verified yet. */
function pendingRow(peer) {
  const row = el("div", "pRow pPending");
  row.dataset.peer = peer;
  const av = el("div", "pAvatar");
  paintAvatar(av, peer);
  av.appendChild(el("span", "pOnlineDot"));
  row.appendChild(av);
  const main = el("div", "pMain");
  const top = el("div", "pTop");
  top.appendChild(el("span", "pName", peer));
  main.appendChild(top);
  const bottom = el("div", "pBottom");
  bottom.appendChild(buildPreviewEl("", "online \u00b7 not verified"));
  main.appendChild(bottom);
  row.appendChild(main);
  const acts = el("div", "pRowActs");
  const ok = el("button", "pAct");
  ok.type = "button";
  ok.title = "Give verification badge to " + peer;
  ok.setAttribute("aria-label", ok.title);
  ok.innerHTML = VERIFY_SVG;
  ok.addEventListener("click", (e) => { e.stopPropagation(); verifyPerson(peer); });
  acts.appendChild(ok);
  const kick = el("button", "pAct pKick");
  kick.type = "button";
  kick.title = "Kick " + peer;
  kick.setAttribute("aria-label", kick.title);
  kick.innerHTML = KICK_SVG;
  kick.addEventListener("click", (e) => { e.stopPropagation(); kickPerson(peer); });
  acts.appendChild(kick);
  row.appendChild(acts);
  row.addEventListener("click", () => {
    if (typeof openProfilePage === "function") openProfilePage(peer);
  });
  return row;
}
async function verifyPerson(peer) {
  if (!peer || !isAdmin() || !socket || socket.readyState !== 1) return;
  try {
    const r = await socket.rpc.verifyUser(JSON.stringify({ name: peer }));
    if (r === "ok" || r === "already") {
      verifiedSet.add(peer);
      refreshVerifiedUI();
      toast("Verified " + peer);
    }
  } catch (e) {}
}
function applyKickedUserLocal(rawName) {
  const name = String(rawName || "").trim();
  const low = name.toLowerCase();
  if (!low) return;
  for (const on of [...onlineNames]) {
    if (String(on).toLowerCase() === low) onlineNames.delete(on);
  }
  for (const fk of [...fakeUsers]) {
    if (String(fk).toLowerCase() === low) fakeUsers.delete(fk);
  }
  onlineCount = onlineNames.size;
  if (convo.mode === "dm") applyHeader();
  else showOnlineStatus();
  refreshAvatarDots();
  refreshListView();
  refreshFakeList();
  if (onlineModal && !onlineModal.classList.contains("hide")) renderOnlineList();
  if (typeof syncProfilePage === "function") syncProfilePage();
  if (isAdmin() && adminSide && !adminSide.classList.contains("hide")) {
    asOnlineUsersCache = (asOnlineUsersCache || []).filter(
      (u) => !(u && String(u.name || "").toLowerCase() === low)
    );
    syncAdminOverview();
    renderAdminUsers();
  }
}
async function kickPerson(peer) {
  if (!peer || /^admin$/i.test(peer) || isNsfwBotName(peer)) return;
  if (!socket || socket.readyState !== 1) return;
  if (!isAdmin() && !(verifiedSet.has(myName) && canModerateTarget(peer))) return;
  try {
    const r = await socket.rpc.kickUser(JSON.stringify({ name: peer }));
    if (r === "ok") {
      applyKickedUserLocal(peer);
      toast("Kicked " + peer);
    } else {
      toast("Kick failed: " + r);
    }
  } catch (e) {}
}

function personRow(peer, info) {
  const row = el("div", "pRow");
  row.dataset.peer = peer;
  if (convo.mode === "dm" && convo.peer === peer) row.classList.add("active");
  const av = el("div", "pAvatar");
  if (peer === "admin") av.classList.add("adminAvatar");
  paintAvatar(av, peer);
  if (onlineNames.has(peer)) av.appendChild(el("span", "pOnlineDot"));
  row.appendChild(av);
  const main = el("div", "pMain");
  const top = el("div", "pTop");
  top.appendChild(el("span", "pName", peer));
  if (senderIsBanned(peer)) top.appendChild(el("span", "bannedChip", "banned"));
  if (peer === "admin") top.appendChild(el("span", "olTag", "ADMIN"));
  else if (verifiedSet.has(peer)) top.appendChild(verifiedBadgeEl());
  if (isSoundMuted()) {
    const mute = el("span", "pMuteIco");
    mute.innerHTML = MUTE_SVG;
    top.appendChild(mute);
  }
  const unread = Number(dmUnreadMap[peer]) || 0;
  if (unread) row.classList.add("hasUnread");
  if (info && info.ts) {
    const meta = el("span", "pMeta");
    if (info.from === myName) {
      const tick = el("span", "pTick");
      tick.innerHTML = LIST_TICK_SVG;
      meta.appendChild(tick);
    }
    meta.appendChild(el("span", "pTime", fmtTimeShort(info.ts)));
    top.appendChild(meta);
  }
  main.appendChild(top);
  const bottom = el("div", "pBottom");
  const hasText = info && info.preview;
  if (hasText) {
    const senderLabel = info.from === myName ? "You" : (info.from || "");
    bottom.appendChild(buildPreviewEl(senderLabel, info.preview));
  } else {
    bottom.appendChild(buildPreviewEl("", onlineNames.has(peer) ? "online" : "offline"));
  }
  if (unread) bottom.appendChild(el("span", "pBadge", unread > 99 ? "99+" : String(unread)));
  main.appendChild(bottom);
  row.appendChild(main);
  const del = el("button", "pDel");
  del.type = "button";
  del.title = "Delete conversation";
  del.setAttribute("aria-label", "Delete conversation with " + peer);
  del.innerHTML = DEL_SVG;
  del.addEventListener("click", (e) => { e.stopPropagation(); askDeleteDm(peer); });
  row.appendChild(del);
  row.addEventListener("click", () => openDm(peer));
  return row;
}

/* The room's row in the chat list: pinned at the top like Telegram's Saved
   Messages card on both PC and mobile. Clicking it opens the main group chat. */
function roomRow() {
  const row = el("div", "pRow roomRow");
  row.dataset.room = "1";
  if (convo.mode === "room" && !peopleOpen) row.classList.add("active");
  else if (convo.mode === "room" && isDesk()) row.classList.add("active");
  const av = el("div", "pAvatar roomAv");
  if (currentIconUrl) {
    const img = el("img", "avImg");
    img.src = currentIconUrl;
    av.appendChild(img);
  } else {
    av.innerHTML = ROOM_BOOKMARK_SVG;
  }
  row.appendChild(av);
  const main = el("div", "pMain");
  const top = el("div", "pTop");
  top.appendChild(el("span", "pName", roomTitleText));
  if (isSoundMuted()) {
    const mute = el("span", "pMuteIco");
    mute.innerHTML = MUTE_SVG;
    top.appendChild(mute);
  }
  const last = roomLastMsg();
  if (last.ts) {
    const meta = el("span", "pMeta");
    meta.appendChild(el("span", "pTime", fmtTimeShort(last.ts)));
    top.appendChild(meta);
  }
  main.appendChild(top);
  const bottom = el("div", "pBottom");
  bottom.appendChild(buildPreviewEl(last.sender, last.text || (onlineCount ? (onlineCount === 1 ? "1 online" : onlineCount + " online") : "No messages yet")));
  if (unreadCount) {
    row.classList.add("hasUnread", "unreadAccent");
    bottom.appendChild(el("span", "pBadge", unreadCount > 99 ? "99+" : String(unreadCount)));
  } else {
    const pin = el("span", "pPin");
    pin.innerHTML = LIST_PIN_SVG;
    bottom.appendChild(pin);
  }
  main.appendChild(bottom);
  row.appendChild(main);
  row.addEventListener("click", () => showRoom());
  return row;
}
function roomLastMsg() {
  let n = roomMessagesEl.lastElementChild;
  while (n && !(n.classList && n.classList.contains("msg"))) n = n.previousElementSibling;
  if (!n) return { sender: "", text: "", ts: 0 };
  const from = n.dataset.from || "";
  const text = n.querySelector(".imgBubble") ? "Photo"
    : n.querySelector(".voiceBubble") ? "Voice message"
    : ((n.querySelector(".btext") || {}).textContent || "");
  const sender = from && from !== myName ? from : (from === myName ? "You" : "");
  return { sender, text, ts: Number(n.dataset.ts) || 0 };
}

function sanitizeFilter() {
  if (!filterUserTyped && peopleSearchInput.value) peopleSearchInput.value = "";
}
function renderPeopleList(animateTabs) {
  sanitizeFilter();
  syncChatPromo();
  peopleHead.classList.remove("hide");
  const q = filterUserTyped ? peopleSearchInput.value.trim().toLowerCase() : "";
  const byPeer = new Map(dmThreads.map((t) => [t.peer, t]));
  const names = new Set();
  for (const t of dmThreads) if (t.peer) names.add(t.peer);
  for (const n of onlineNames) names.add(n);
  names.delete(myName);
  // Only verified people appear - and only they can be chatted with privately.
  const allDmCandidates = [...names].filter(canDm);
  const match = (n) => !q || n.toLowerCase().indexOf(q) !== -1;
  const shown = allDmCandidates.filter(match);
  const chats = shown.filter((n) => byPeer.has(n)).sort((a, b) => (Number(byPeer.get(b).ts) || 0) - (Number(byPeer.get(a).ts) || 0));
  const fresh = shown.filter((n) => !byPeer.has(n) && onlineNames.has(n)).sort((a, b) => a.localeCompare(b));
  // The admin also gets to see who is waiting to be verified - the only place
  // verification can be granted without them having to speak first.
  const pending = isAdmin() ? [...names].filter((n) => onlineNames.has(n) && !canDm(n)).filter(match).sort((a, b) => a.localeCompare(b)) : [];

  // Update live folder notification badges (unread notification counts only).
  const allowed = dmAllowed();
  updateFolderBadges();
  if (animateTabs) {
    syncFolderIndicator(true);
    syncFolderPager(true);
  } else {
    syncFolderPager(false);
    requestAnimationFrame(() => syncFolderIndicator(false));
  }

  if (isDesk()) {
    peopleTitleEl.textContent = "Chats";
    peopleSubEl.textContent = onlineCount === 1 ? "1 online" : onlineCount + " online";
  } else {
    peopleTitleEl.textContent = "People";
    peopleSubEl.textContent = "Tap someone to chat privately";
  }

  const roomMatches = !q || roomTitleText.toLowerCase().indexOf(q) !== -1;
  const panes = ensureFolderPanes();
  if (!panes) return;

  // 1. "all" folder pane: pinned Room card at top, followed by chats & online verified contacts
  const fragAll = document.createDocumentFragment();
  if (roomMatches) {
    fragAll.appendChild(roomRow());
  }
  if (!allowed) {
    if (!q) fragAll.appendChild(el("div", "pEmpty", myName ? "Private chats are available for verified users." : "Connecting…"));
    else if (!roomMatches) fragAll.appendChild(el("div", "pEmpty", "No chats match that search"));
  } else {
    for (const peer of chats) fragAll.appendChild(personRow(peer, byPeer.get(peer)));
    for (const peer of fresh) fragAll.appendChild(personRow(peer, null));
    if (pending.length) {
      fragAll.appendChild(el("div", "pSection", "Not verified"));
      for (const peer of pending) fragAll.appendChild(pendingRow(peer));
    }
    if (!roomMatches && !chats.length && !fresh.length && !pending.length) {
      fragAll.appendChild(el("div", "pEmpty", q ? "No chats match that search" : "No one else is here right now.\nPeople appear the moment they join."));
    }
  }
  const stAll = panes.all.scrollTop;
  panes.all.replaceChildren(fragAll);
  panes.all.scrollTop = stAll;

  // 2. "private" folder pane
  const fragPrivate = document.createDocumentFragment();
  if (!allowed) {
    fragPrivate.appendChild(el("div", "pEmpty", myName ? "Private chat is for verified users only." : "Connecting…"));
  } else {
    for (const peer of chats) fragPrivate.appendChild(personRow(peer, byPeer.get(peer)));
    for (const peer of fresh) fragPrivate.appendChild(personRow(peer, null));
    if (!chats.length && !fresh.length) {
      fragPrivate.appendChild(el("div", "pEmpty", q ? "No private chats match that search" : "No private chats yet.\nVerified people appear here when online."));
    }
  }
  const stPrivate = panes.private.scrollTop;
  panes.private.replaceChildren(fragPrivate);
  panes.private.scrollTop = stPrivate;

  // 3. "room" folder pane
  const fragRoom = document.createDocumentFragment();
  if (roomMatches) {
    fragRoom.appendChild(roomRow());
  } else {
    fragRoom.appendChild(el("div", "pEmpty", "No room matches that search"));
  }
  const stRoom = panes.room.scrollTop;
  panes.room.replaceChildren(fragRoom);
  panes.room.scrollTop = stRoom;
}

let _refreshPeopleBusy = false;
async function refreshPeople() {
  if (!socket || socket.readyState !== 1) return;
  if (document.hidden || _refreshPeopleBusy) return;
  _refreshPeopleBusy = true;
  try {
    const [dmRes, onRes] = await Promise.all([
      socket.rpc.getDmThreads("").catch(() => null),
      socket.rpc.getOnline("").catch(() => null)
    ]);
    try {
      const r = dmRes ? JSON.parse(dmRes) : null;
      if (Array.isArray(r)) {
        dmThreads = r.filter((t) => t && t.peer);
        const nowMs = Date.now();
        for (const t of dmThreads) {
          if (!canDm(t.peer)) {
            delete dmUnreadMap[t.peer];
            delete dmUnreadBumpAt[t.peer];
            t.unread = 0;
            continue;
          }
          const viewingThisDm = convo.mode === "dm" && convo.peer === t.peer && document.visibilityState !== "hidden" && isNearBottom();
          let u = viewingThisDm ? 0 : Math.max(0, Number(t.unread) || 0);
          // Preserve a just-arrived realtime DM notification while its row finishes persisting.
          if (!viewingThisDm && dmUnreadBumpAt[t.peer] && (nowMs - dmUnreadBumpAt[t.peer]) < 6000) {
            u = Math.max(u, Math.max(0, Number(dmUnreadMap[t.peer]) || 0));
          }
          if (u) dmUnreadMap[t.peer] = u; else delete dmUnreadMap[t.peer];
          t.unread = u;
        }
        // Drop read marks whose conversation no longer exists (deleted on the
        // other side, wiped by a clear, or a peer who was un-verified), so a
        // stale badge can never sit on a row with no thread behind it.
        const live = new Set(dmThreads.filter((t) => canDm(t.peer)).map((t) => t.peer));
        for (const k of Object.keys(dmUnreadMap)) {
          const recentBump = dmUnreadBumpAt[k] && (nowMs - dmUnreadBumpAt[k]) < 6000;
          if (!canDm(k) || (!live.has(k) && !recentBump)) {
            delete dmUnreadMap[k];
            delete dmUnreadBumpAt[k];
          }
        }
        saveDmUnread();
        updateBackBadge();
      }
    } catch (e) {}
    try {
      const o = onRes ? JSON.parse(onRes) : null;
      if (Array.isArray(o)) {
        onlineNames = new Set(o.filter((u) => u && u.online !== 0).map((u) => String(u.name || "")).filter(Boolean));
      }
    } catch (e) {}
    refreshAvatarDots();
    syncPfpsFromServer(false);
    refreshListView();
    if (convo.mode === "dm") applyHeader();
  } finally {
    _refreshPeopleBusy = false;
  }
}

function openPeople() {
  const prevMode = convo.mode;
  const prevPeer = convo.peer;
  if (prevMode === "dm" && prevPeer) {
    lastMobileChat = { mode: "dm", peer: prevPeer };
  } else if (prevMode === "room") {
    lastMobileChat = { mode: "room", peer: "" };
  }
  stickyHideNow();
  if (typeof closeMsgSearch === "function") closeMsgSearch();
  if (selectionMode) endSelection();
  if (editingMsg) cancelEdit();
  if (replyToMsg) clearReply();
  if (isDesk()) leaveDm();
  convo = { mode: "people", peer: "" };
  peopleOpen = true;
  messagesEl = roomMessagesEl;
  scrollCtnEl = roomScrollCtn;
  retargetTailObserver();
  setPeopleScreenVisible(true);
  if (isDesk() || (!dmMessagesEl.dataset.peer && prevMode !== "dm")) {
    dmScrollEl.classList.add("hide");
    roomScrollCtn.classList.remove("hide");
  }
  composeBar.classList.remove("hide");
  unreadChipBtn.classList.add("hide");
  scrollDownBtn.classList.add("hide");
  closeEmojiPanel();
  closeGifPanel();
  applyHeader();
  renderPeopleList();
  requestAnimationFrame(() => syncFolderIndicator(false));
  refreshPeople();
  startPeopleTimer();
}

async function showRoom() {
  lastMobileChat = { mode: "room", peer: "" };
  stickyHideNow();
  if (typeof closeMsgSearch === "function") closeMsgSearch();
  if (selectionMode) endSelection();
  if (convo.mode !== "room") {
    if (editingMsg) cancelEdit();
    if (replyToMsg) clearReply();
  }
  leaveDm();
  peopleOpen = false;
  if (!isDesk()) clearInterval(peopleTimer);
  convo = { mode: "room", peer: "" };
  messagesEl = roomMessagesEl;
  scrollCtnEl = roomScrollCtn;
  setPeopleScreenVisible(false);
  dmScrollEl.classList.add("hide");
  roomScrollCtn.classList.remove("hide");
  composeBar.classList.remove("hide");
  syncComposeH();
  retargetTailObserver();
  applyHeader();
  if (roomHistoryStale) { roomHistoryStale = false; await reloadChatHistory(); }
  if (convo.mode !== "room") return;
  updateBubbleTails();
  scheduleDaySeps();
  scheduleReplyCounts();
  const computedUnread = addNewMsgsBanner();
  if (computedUnread > 0 || lastSeenAt > 0) unreadCount = computedUnread;
  if (unreadCount) {
    bannerJumpUntil = Date.now() + 900;
    showUnreadChip(unreadCount);
    if (!scrollToNewBanner(false)) scrollBottom(true);
    requestAnimationFrame(syncUnreadChipArrow);
    setTimeout(() => {
      if (convo.mode === "room" && document.visibilityState !== "hidden" && isNearBottom() && unreadCount) {
        clearUnreadState();
      }
    }, 950);
  } else {
    unreadChipBtn.classList.add("hide");
    scrollBottom(true);
  }
  updateBackBadge();
  refreshListView();
  if (interactionReady() && isDesktopPointer()) msgInput.focus();
}

// Park the open thread (DOM included) so coming back is instant and keeps its
// reactions, scroll position and buttons wired.
function leaveDm() {
  const peer = (convo.mode === "dm" && convo.peer) ? convo.peer : (dmMessagesEl && dmMessagesEl.dataset.peer ? dmMessagesEl.dataset.peer : "");
  if (!peer) return;
  dmScrollTops.set(peer, dmScrollEl.scrollTop);
  const hold = dmHostFor(peer);
  while (dmMessagesEl.firstChild) hold.appendChild(dmMessagesEl.firstChild);
  delete dmMessagesEl.dataset.peer;
}

const DM_INITIAL_PAGE = 150;
const DM_OLDER_PAGE = 50;
const dmFullMsgsByPeer = new Map();
const dmRenderedStartByPeer = new Map();
const dmRenderedEndByPeer = new Map();

function dmIsWindowed(peer) {
  if (!peer) return false;
  const full = dmFullMsgsByPeer.get(peer);
  const end = dmRenderedEndByPeer.get(peer);
  return !!(full && typeof end === "number" && end < full.length);
}

function firstRealDmNode() {
  for (const n of dmMessagesEl.children) {
    if (n.id === "stickyDateWrap") continue;
    if (n.classList.contains("sep") || n.classList.contains("unreadBanner") || n.classList.contains("pEmpty")) continue;
    return n;
  }
  return null;
}

function renderDmWindow(peer, startIdx, endIdx, snapBottom) {
  const full = dmFullMsgsByPeer.get(peer) || [];
  const sIdx = Math.max(0, Math.min(full.length, startIdx));
  const eIdx = Math.max(sIdx, Math.min(full.length, endIdx));
  msgByWrapCleanup(dmMessagesEl);
  if (peer) {
    dmRenderedStartByPeer.set(peer, sIdx);
    dmRenderedEndByPeer.set(peer, eIdx);
  }
  const frag = document.createDocumentFragment();
  const newBubbles = [];
  let prevFrom = null;
  for (let i = sIdx; i < eIdx; i++) {
    const m = enrichReply(full[i]);
    if (!m || !m.t) continue;
    if (m.t === "system") {
      const s = sysDom(m);
      s.classList.add("noAnim");
      frag.appendChild(s);
      prevFrom = null;
    } else {
      const grouped = !!(prevFrom && m.from && prevFrom === m.from);
      const wrap = buildMessageDom(m, grouped);
      wrap.classList.add("noAnim");
      frag.appendChild(wrap);
      const b = wrap && wrap.querySelector ? wrap.querySelector(".bubble") : null;
      if (b) newBubbles.push(b);
      prevFrom = m.from || null;
    }
  }
  if (!frag.childNodes.length) frag.appendChild(el("div", "pEmpty", "No messages yet \u2014 say hi."));
  dmMessagesEl.replaceChildren(frag);
  updateBubbleTails();
  refreshDaySeps();
  scheduleReplyCounts();
  scheduleLongSyncBatch(newBubbles);
  applyDmSeen();
  if (translateOn) translateViewport();
  if (snapBottom) scrollBottom(true);
  updateScrollBtn();
}

function renderDmThread(msgs, peer) {
  const targetPeer = peer || (convo.mode === "dm" ? convo.peer : "") || "";
  const full = Array.isArray(msgs) ? msgs.filter((raw) => raw && raw.t) : [];
  if (targetPeer) dmFullMsgsByPeer.set(targetPeer, full.slice());
  const startIdx = Math.max(0, full.length - DM_INITIAL_PAGE);
  renderDmWindow(targetPeer, startIdx, full.length, true);
}

function returnDmToLatest(peer) {
  const targetPeer = peer || (convo.mode === "dm" ? convo.peer : "") || "";
  const full = dmFullMsgsByPeer.get(targetPeer);
  if (!full) return;
  const startIdx = Math.max(0, full.length - DM_INITIAL_PAGE);
  renderDmWindow(targetPeer, startIdx, full.length, true);
}

let dmPrepending = false;
function prependOlderDmMessages(peer, targetStartIdx) {
  if (dmPrepending || !peer || convo.mode !== "dm" || convo.peer !== peer) return 0;
  const full = dmFullMsgsByPeer.get(peer);
  const curStart = dmRenderedStartByPeer.get(peer);
  if (!full || typeof curStart !== "number" || curStart <= 0) return 0;
  const nextStart = typeof targetStartIdx === "number"
    ? Math.max(0, Math.min(curStart, targetStartIdx))
    : Math.max(0, curStart - DM_OLDER_PAGE);
  if (nextStart >= curStart) return 0;
  dmPrepending = true;
  try {
    const anchor = firstRealDmNode();
    const prevScrollHeight = dmScrollEl ? dmScrollEl.scrollHeight : 0;
    const prevScrollTop = dmScrollEl ? dmScrollEl.scrollTop : 0;
    const refMsg = (anchor && anchor.classList.contains("msg")) ? (msgByWrap.get(anchor) || null) : null;
    const frag = document.createDocumentFragment();
    const newBubbles = [];
    let prevFrom = null;
    let added = 0;
    for (let i = nextStart; i < curStart; i++) {
      const m = enrichReply(full[i]);
      if (!m || !m.t) continue;
      if (m.t === "system") {
        const s = sysDom(m);
        s.classList.add("noAnim");
        frag.appendChild(s);
        prevFrom = null;
      } else {
        const grouped = !!(prevFrom && m.from && prevFrom === m.from);
        const wrap = buildMessageDom(m, grouped);
        wrap.classList.add("noAnim");
        frag.appendChild(wrap);
        const b = wrap && wrap.querySelector ? wrap.querySelector(".bubble") : null;
        if (b) newBubbles.push(b);
        prevFrom = m.from || null;
        added++;
      }
    }
    dmRenderedStartByPeer.set(peer, nextStart);
    if (added > 0) {
      if (anchor) {
        dmMessagesEl.insertBefore(frag, anchor);
        if (prevFrom && refMsg && prevFrom === refMsg.from) {
          anchor.classList.add("grouped");
          const refSn = anchor.querySelector(".bubble > .senderName");
          if (refSn) refSn.remove();
        }
      } else {
        dmMessagesEl.appendChild(frag);
      }
      syncPrependedNodes(dmMessagesEl, added + 2);
      if (dmScrollEl) {
        const delta = dmScrollEl.scrollHeight - prevScrollHeight;
        dmScrollEl.scrollTop = Math.max(16, prevScrollTop + delta);
      }
      applyDmSeen();
      scheduleDaySeps();
      scheduleReplyCounts();
      scheduleLongSyncBatch(newBubbles);
      if (translateOn) translateViewport();
    }
    return added;
  } finally {
    dmPrepending = false;
  }
}

let dmAppending = false;
function appendNewerDmMessages(peer) {
  if (dmAppending || !peer || convo.mode !== "dm" || convo.peer !== peer) return 0;
  const full = dmFullMsgsByPeer.get(peer);
  const curEnd = dmRenderedEndByPeer.get(peer);
  if (!full || typeof curEnd !== "number" || curEnd >= full.length) return 0;
  const nextEnd = Math.min(full.length, curEnd + DM_OLDER_PAGE);
  dmAppending = true;
  try {
    const frag = document.createDocumentFragment();
    const newBubbles = [];
    let prevFrom = withMsgHost(dmMessagesEl, () => lastMessageFrom());
    let added = 0;
    for (let i = curEnd; i < nextEnd; i++) {
      const m = enrichReply(full[i]);
      if (!m || !m.t) continue;
      if (m.t === "system") {
        const s = sysDom(m);
        s.classList.add("noAnim");
        frag.appendChild(s);
        prevFrom = null;
      } else {
        const grouped = !!(prevFrom && m.from && prevFrom === m.from);
        const wrap = buildMessageDom(m, grouped);
        wrap.classList.add("noAnim");
        frag.appendChild(wrap);
        const b = wrap && wrap.querySelector ? wrap.querySelector(".bubble") : null;
        if (b) newBubbles.push(b);
        prevFrom = m.from || null;
        added++;
      }
    }
    dmRenderedEndByPeer.set(peer, nextEnd);
    if (added > 0) {
      dmMessagesEl.appendChild(frag);
      updateBubbleTails();
      applyDmSeen();
      scheduleDaySeps();
      scheduleReplyCounts();
      scheduleLongSyncBatch(newBubbles);
      if (translateOn) translateViewport();
      updateScrollBtn();
    }
    return added;
  } finally {
    dmAppending = false;
  }
}

function maybeLoadOlderDm() {
  if (convo.mode !== "dm" || dmPrepending) return;
  const curStart = dmRenderedStartByPeer.get(convo.peer);
  if (typeof curStart !== "number" || curStart <= 0) return;
  if (dmScrollEl.scrollTop < OLDER_TRIGGER_PX) {
    prependOlderDmMessages(convo.peer);
  }
}

function maybeLoadNewerDm() {
  if (convo.mode !== "dm" || dmAppending || !dmIsWindowed(convo.peer)) return;
  if (dmScrollEl.scrollHeight - dmScrollEl.scrollTop - dmScrollEl.clientHeight < OLDER_TRIGGER_PX) {
    appendNewerDmMessages(convo.peer);
  }
}

async function openDm(name) {
  const peer = String(name || "");
  if (!peer || peer === myName) return;
  if (!canDm(peer)) return;
  if (convo.mode === "dm" && convo.peer === peer) return;
  lastMobileChat = { mode: "dm", peer };
  stickyHideNow();
  if (typeof closeMsgSearch === "function") closeMsgSearch();
  if (selectionMode) endSelection();
  if (editingMsg) cancelEdit();
  if (replyToMsg) clearReply();
  leaveDm();
  peopleOpen = false;
  if (!isDesk()) clearInterval(peopleTimer);
  convo = { mode: "dm", peer };
  messagesEl = dmMessagesEl;
  // Ownership inside this thread is decided by the peer (see dmContextPeer).
  dmMessagesEl.dataset.peer = peer;
  scrollCtnEl = dmScrollEl;
  setPeopleScreenVisible(false);
  roomScrollCtn.classList.add("hide");
  dmScrollEl.classList.remove("hide");
  composeBar.classList.remove("hide");
  unreadChipBtn.classList.add("hide");
  syncComposeH();
  retargetTailObserver();
  const knownThread = dmThreads.find((x) => x.peer === peer);
  dmPeerRead = Number((knownThread && knownThread.read) || 0);
  applyHeader();
  syncPfpsFromServer(!pfpFor(peer));
  const hold = dmDom.get(peer);
  const cached = !!(hold && hold.childNodes.length);
  dmMessagesEl.textContent = "";
  if (cached) {
    while (hold.firstChild) dmMessagesEl.appendChild(hold.firstChild);
    reclassifyOwnership();
    updateBubbleTails();
    scheduleDaySeps();
    scheduleReplyCounts();
    scrollCtnEl.scrollTop = dmScrollTops.get(peer) || 0;
    updateScrollBtn();
  } else {
    dmMessagesEl.appendChild(el("div", "pEmpty", "Loading\u2026"));
  }
  delete dmUnreadMap[peer];
  delete dmUnreadBumpAt[peer];
  for (const t of dmThreads) if (t.peer === peer) t.unread = 0;
  saveDmUnread();
  updateBackBadge();
  // After the unread bookkeeping, so the list shows the row as active and
  // badge-free in the same pass.
  refreshListView();
  markDmRead(true);
  dmLoadingPeer = peer;
  if (msgSearchOpen) updateMsgSearchUi();
  try {
    let r = null;
    try { r = JSON.parse(await socket.rpc.getDm(JSON.stringify({ peer }))); } catch (e) {}
    if (convo.mode !== "dm" || convo.peer !== peer) return;
    const msgs = (r && Array.isArray(r.msgs)) ? r.msgs : [];
    dmPeerRead = Math.max(dmPeerRead, Number((r && r.read) || 0));
    // The server only hands back the newest DM_MSGS_MAX messages; the Supabase
    // mirror holds everything, so merge the older half back in front of them.
    const full = await dmHistoryWithSupabase(peer, msgs);
    if (convo.mode !== "dm" || convo.peer !== peer) return;
    for (const mm of full) {
      if (mm && mm.from === peer) dmPeerRead = Math.max(dmPeerRead, Number(mm.ts) || 0);
    }
    if (knownThread) knownThread.read = Math.max(Number(knownThread.read) || 0, dmPeerRead);
    sbDmBackfill(peer, msgs);
    const prevFull = dmFullMsgsByPeer.get(peer);
    const lastPrev = prevFull && prevFull.length ? prevFull[prevFull.length - 1] : null;
    const lastNew = full.length ? full[full.length - 1] : null;
    const sameFull = !!(cached && prevFull && prevFull.length === full.length &&
      ((!lastPrev && !lastNew) || (lastPrev && lastNew && lastPrev.ts === lastNew.ts && lastPrev.id === lastNew.id)));
    if (!sameFull) renderDmThread(full, peer);
    else { dmMessagesEl.querySelectorAll(".pEmpty").forEach((n) => n.remove()); scrollBottom(true); }
    applyDmSeen();
    markDmRead(true);
    // Translate the just-opened thread (with translation on, the loaded history
    // would otherwise stay untranslated until the next scroll).
    if (translateOn) translateViewport();
    if (interactionReady() && isDesktopPointer() && !msgSearchOpen) msgInput.focus();
  } finally {
    if (dmLoadingPeer === peer) dmLoadingPeer = null;
    if (msgSearchOpen && convo.mode === "dm" && convo.peer === peer) {
      const q = msgSearchInput ? msgSearchInput.value.trim() : "";
      if (q) runMsgSearch({ smooth: true });
      else updateMsgSearchUi();
    }
  }
}

// "Seen" is derived, never stored on the bubble: the other side's read mark is
// compared against each of your own messages' timestamps whenever it moves.
function applyDmSeen() {
  if (convo.mode !== "dm") return;
  for (const n of dmMessagesEl.children) {
    if (!n.classList || !n.classList.contains("out")) continue;
    paintDmTick(n);
  }
}
// One tick until the peer's read mark passes the message, two after that. The
// span is created on the message's first paint and then only re-drawn when the
// state actually flips, so a read mark arriving mid-scroll cannot churn the DOM.
function paintDmTick(wrap, readMark) {
  const row = wrap.querySelector(".tsrow");
  const ts = Number(wrap.dataset.ts) || 0;
  if (!row || !ts) return;                      // upload placeholders have neither
  const seen = (readMark === undefined ? dmPeerRead : readMark) >= ts;
  let tick = row.querySelector(".dmSeenTick");
  if (!tick) { tick = el("span", "dmSeenTick"); row.appendChild(tick); }
  const state = seen ? "seen" : "sent";
  if (tick.dataset.state === state) return;
  tick.dataset.state = state;
  tick.classList.toggle("seen", seen);
  tick.innerHTML = seen ? DM_TICK_SEEN_SVG : DM_TICK_SENT_SVG;
  tick.title = seen ? "Read" : "Sent";
}

function markDmRead(force) {
  if (convo.mode !== "dm") return;
  if (dmUnreadMap[convo.peer]) {
    delete dmUnreadMap[convo.peer];
    delete dmUnreadBumpAt[convo.peer];
    for (const t of dmThreads) if (t.peer === convo.peer) t.unread = 0;
    saveDmUnread();
    updateBackBadge();
    refreshListView();
  }
  if (!socket || socket.readyState !== 1) return;
  const now = Math.max(Date.now(), maxMsgTsIn(dmMessagesEl));
  if (!force && Date.now() - dmReadSentAt < 1500) return;
  dmReadSentAt = Date.now();
  try { socket.send(JSON.stringify({ t: "dm", to: convo.peer, ev: "read", ts: now })); } catch (e) {}
}

function updateDmThreadPreview(peer, m) {
  const prev = m.t === "img" ? (m.caption || "Photo") : m.t === "voice" ? "Voice message" : String(m.text || "");
  const ts = Number(m.ts) || Date.now();
  let t = dmThreads.find((x) => x.peer === peer);
  if (t) { t.ts = ts; t.preview = prev; t.from = m.from || ""; t.unread = Number(dmUnreadMap[peer]) || 0; }
  else { dmThreads.push({ peer, ts, preview: prev, from: m.from || "", unread: Number(dmUnreadMap[peer]) || 0, read: 0 }); }
  dmThreads.sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
  refreshListView();
}

function bumpDmUnread(peer, m) {
  dmUnreadMap[peer] = (Number(dmUnreadMap[peer]) || 0) + 1;
  dmUnreadBumpAt[peer] = Date.now();
  saveDmUnread();
  updateBackBadge();
  updateDmThreadPreview(peer, m);
  refreshListView();
}

function applyDmEditDom(host, m) {
  const n = findMsgDomIn(host, String(m.id || ""), m.from || null, m.mts != null ? Number(m.mts) : null);
  if (!n) return;
  const editedObj = msgByWrap.get(n);
  if (editedObj && typeof m.text === "string") {
    if (editedObj.t === "img") editedObj.caption = m.text;
    else editedObj.text = m.text;
  }
  const bubble = n.querySelector(".bubble");
  if (!bubble) return;
  if (bubble.classList.contains("imgBubble")) {
    let cap = bubble.querySelector(".caption");
    if (m.text) {
      if (cap) cap.innerHTML = linkifyHtml(m.text);
      else {
        cap = el("div", "caption");
        cap.innerHTML = linkifyHtml(m.text);
        bubble.insertBefore(cap, bubble.querySelector(".tsrow"));
      }
    } else if (cap) {
      cap.remove();
    }
  } else {
    const bt = bubble.querySelector(".btext");
    if (bt) {
      removeTogFor(bt);
      bt.classList.remove("translated");
      delete bt.dataset.tOrig;
      delete bt.dataset.tTrans;
      delete bt.dataset.tBusy;
      delete bt.dataset.tSkip;
      bt.innerHTML = linkifyHtml(m.text);
      syncEmojiClass(bubble, m.text);
      if (translateOn && !n.classList.contains("out")) scheduleRealtimeTranslation(bt);
    }
  }
  const ts = bubble.querySelector(".tsrow");
  if (ts && !ts.querySelector(".editedMark")) ts.insertBefore(el("span", "editedMark", "edited"), ts.firstChild);
  if (editedObj) updateQuotesForTarget(editedObj);
}

function handleDm(m) {
  const peer = String(m.peer || "");
  if (!peer) return;
  // Private chat is a verified-user feature on both ends; the server refuses to
  // relay anything else, and this keeps the client's own state consistent.
  if (!canDm(peer)) return;
  if (m.ev === "read") {
    const rts = Number(m.ts) || 0;
    const th = dmThreads.find((x) => x.peer === peer);
    if (th && rts > (Number(th.read) || 0)) { th.read = rts; refreshListView(); }
    if (convo.mode === "dm" && convo.peer === peer) {
      dmPeerRead = Math.max(dmPeerRead, rts);
      applyDmSeen();
    }
    return;
  }
  if (m.ev === "typing") {
    if (convo.mode === "dm" && convo.peer === peer) noteTyping(peer);
    return;
  }
  if (m.ev === "delete") { dropDmLocal(peer); return; }
  const active = convo.mode === "dm" && convo.peer === peer;
  const host = (active || (dmMessagesEl && dmMessagesEl.dataset.peer === peer)) ? dmMessagesEl : (dmDom.get(peer) || null);
  if (m.ev === "del") {
    const mts = m.mts != null ? Number(m.mts) : null;
    const n = host ? findMsgDomIn(host, String(m.id || ""), m.from || null, mts) : null;
    if (n) { msgByWrapCleanup(host); n.remove(); if (active) updateBubbleTails(); }
    const cached = dmFullMsgsByPeer.get(peer);
    if (cached && cached.length) {
      const idx = cached.findIndex((x) => x && ((m.id && String(x.id || "") === String(m.id)) || (m.from && mts != null && x.from === m.from && Number(x.ts) === mts)));
      if (idx !== -1) {
        cached.splice(idx, 1);
        const sIdx = dmRenderedStartByPeer.get(peer);
        const eIdx = dmRenderedEndByPeer.get(peer);
        if (typeof sIdx === "number" && idx < sIdx) dmRenderedStartByPeer.set(peer, Math.max(0, sIdx - 1));
        if (typeof eIdx === "number" && idx < eIdx) dmRenderedEndByPeer.set(peer, Math.max(0, eIdx - 1));
      }
    }
    return;
  }
  if (m.ev === "edit") {
    if (host) applyDmEditDom(host, m);
    const mts = m.mts != null ? Number(m.mts) : null;
    const cached = dmFullMsgsByPeer.get(peer);
    if (cached && cached.length && typeof m.text === "string") {
      const item = cached.find((x) => x && ((m.id && String(x.id || "") === String(m.id)) || (m.from && mts != null && x.from === m.from && Number(x.ts) === mts)));
      if (item) {
        if (item.t === "img") item.caption = m.text;
        else item.text = m.text;
      }
    }
    return;
  }
  if (m.ev === "react") {
    rxRememberNames(m.nm);
    rxSet(String(m.from || ""), m.mts, m.rx);
    rxApply({ id: m.id || null, from: m.from || null, ts: m.mts });
    return;
  }
  // The envelope says "dm" so it routes here; the content kind (chat/img/voice)
  // travels in `sub`. Restore it before the renderers see the message.
  if (!m.ev) m.t = m.sub === "img" ? "img" : m.sub === "voice" ? "voice" : "chat";
  if (alreadyRendered(host, m)) return;
  const cachedArr = dmFullMsgsByPeer.get(peer);
  const wasWindowed = dmIsWindowed(peer);
  if (cachedArr) {
    cachedArr.push(m);
    if (!wasWindowed) dmRenderedEndByPeer.set(peer, cachedArr.length);
  }
  const mine = isMine(m);
  const wasNearBottom = active && !wasWindowed && isNearBottom();
  const tabVisible = document.visibilityState !== "hidden";
  if (m.replyTo && m.replyTo.from) replyKvNote(m.replyTo);
  if (active) {
    if (wasWindowed) {
      if (mine) {
        removeUploadPlaceholderForHost(dmMessagesEl, m);
        returnDmToLatest(peer);
      } else {
        stopTyping(peer);
        if (tabVisible) playNotify();
        showMessageNotification(m);
        updateScrollBtn();
      }
    } else {
      if (mine) removeUploadPlaceholderForHost(dmMessagesEl, m);
      const wrap = addMessageDom(m);
      translateRealtimeMessage(m, wrap);
      if (!mine && m.t === "img" && m.url && typeof nsfwModerateMessage === "function") {
        nsfwModerateMessage({ mode: "dm", peer, id: m.id, ts: m.ts, from: m.from || peer, url: m.url, blob: null });
      }
      if (!mine) stopTyping(peer);
      if (!mine && tabVisible) playNotify();
      showMessageNotification(m);
      if (mine) { scrollBottom(true); applyDmSeen(); }
      else if (wasNearBottom && tabVisible) { scrollBottom(true); markDmRead(true); }
      else updateScrollBtn();
    }
  } else if (host && !wasWindowed) {
    withMsgHost(host, () => {
      stripEmptyHint(host);
      if (mine) removeUploadPlaceholderForHost(host, m);
      addMessageDom(m);
      updateBubbleTails();
    });
  }
  const viewingNow = active && tabVisible && wasNearBottom;
  if (!mine) {
    const mts = Number(m.ts) || 0;
    const th = dmThreads.find((x) => x.peer === peer);
    if (th && mts > (Number(th.read) || 0)) th.read = mts;
    if (active && mts > dmPeerRead) { dmPeerRead = mts; applyDmSeen(); }
    if (!active) playNotify();
    if (viewingNow) updateDmThreadPreview(peer, m);
    else bumpDmUnread(peer, m);
  } else updateDmThreadPreview(peer, m);
}

function askDeleteDm(peer) {
  dmDelTarget = peer;
  dmDelDesc.textContent = "The whole conversation with " + peer + " disappears for both of you. This can't be undone.";
  dmDelModal.classList.remove("hide");
}
function dropDmLocal(peer) {
  const active = convo.mode === "dm" && convo.peer === peer;
  const mounted = dmMessagesEl && dmMessagesEl.dataset.peer === peer;
  if (active || mounted) {
    msgByWrapCleanup(dmMessagesEl);
    dmMessagesEl.textContent = "";
    delete dmMessagesEl.dataset.peer;
    if (lastMobileChat.mode === "dm" && lastMobileChat.peer === peer) {
      lastMobileChat = { mode: "room", peer: "" };
    }
    dmScrollEl.classList.add("hide");
    roomScrollCtn.classList.remove("hide");
    if (active) {
      convo = { mode: "people", peer: "" };
      if (selectionMode) endSelection();
    } else {
      applyHeader();
    }
  }
  const hold = dmDom.get(peer);
  if (hold) { msgByWrapCleanup(hold); hold.textContent = ""; }
  dmDom.delete(peer);
  dmScrollTops.delete(peer);
  dmFullMsgsByPeer.delete(peer);
  dmRenderedStartByPeer.delete(peer);
  dmRenderedEndByPeer.delete(peer);
  delete dmUnreadMap[peer];
  delete dmUnreadBumpAt[peer];
  saveDmUnread();
  updateBackBadge();
  dmThreads = dmThreads.filter((t) => t.peer !== peer);
  if (active) { peopleOpen = false; openPeople(); }
  else refreshListView();
}

/* Verification decides who has private chats at all and who may be reached
   through them, so the list, the badges and any open thread follow it at once. */
function pruneDmToVerified() {
  let changed = false;
  const kept = dmThreads.filter((t) => canDm(t.peer));
  if (kept.length !== dmThreads.length) { dmThreads = kept; changed = true; }
  for (const k of Object.keys(dmUnreadMap)) if (!canDm(k)) { delete dmUnreadMap[k]; changed = true; }
  if (changed) { saveDmUnread(); updateBackBadge(); }
  if (lastMobileChat.mode === "dm" && !canDm(lastMobileChat.peer)) {
    lastMobileChat = { mode: "room", peer: "" };
  }
  if (dmMessagesEl && dmMessagesEl.dataset.peer && !canDm(dmMessagesEl.dataset.peer) && convo.mode !== "dm") {
    leaveDm();
    dmScrollEl.classList.add("hide");
    roomScrollCtn.classList.remove("hide");
    applyHeader();
  }
  // A private chat that is open right now and just lost its verification is
  // closed rather than left sitting on screen.
  if (convo.mode === "dm" && !canDm(convo.peer)) { convo = { mode: "room", peer: "" }; openPeople(); }
  refreshListView();
}

/* Wide layouts show the conversation list permanently, so there is no People
   screen to visit and nothing to click "back" from - the pane beside the list
   holds a conversation instead. This mirrors the CSS breakpoint in JS. */
function applyLayoutMode() {
  const desk = isDesk();
  // A pre-filled filter (browser autofill, restored form state) would hide every
  // row and look like an empty chat list, so it always starts empty.
  peopleSearchInput.value = "";
  filterUserTyped = false;
  peopleSearchInput.readOnly = true;
  // Autofill lands a moment after load, so wipe it again once the dust settles.
  setTimeout(sanitizeFilter, 1200);
  document.body.classList.toggle("desk", desk);
  if (desk) {
    if (convo.mode === "people") { showRoom(); }
    appHost.classList.remove("peopleMode");
    peopleScreen.classList.remove("hide");
    startPeopleTimer();
  } else {
    clearInterval(peopleTimer);
    peopleTimer = null;
    setPeopleScreenVisible(peopleOpen);
    if (peopleOpen) startPeopleTimer();
  }
  refreshListView();
  if (typeof syncVisualViewport === "function") syncVisualViewport();
  requestAnimationFrame(() => syncFolderIndicator(false));
  if (typeof syncBottomMenu === "function") syncBottomMenu();
}
deskMQ.addEventListener("change", applyLayoutMode);

/* The back button's shape is a state, not just a tap effect: on the chat list it
   is the cross ("you're in the list, tap to close it"), everywhere else the
   arrow. Every tap in the handler below moves between those modes, so the morph
   in the stylesheet doubles as the tap feedback - and the shape then *stays*
   put instead of springing back. Driven from applyHeader, so any path that
   changes `convo.mode` keeps the icon in step. */
function syncBackIcon() {
  backBtn.classList.remove("cross");
}
backBtn.addEventListener("click", () => {
  if (convo.mode === "dm") { openPeople(); return; }
  if (convo.mode === "people") { showRoom(); return; }
  openPeople();
});
peopleSearchInput.addEventListener("input", () => {
  if (document.activeElement === peopleSearchInput && !peopleSearchInput.readOnly) {
    filterUserTyped = true;
  } else if (!filterUserTyped) {
    peopleSearchInput.value = "";
  }
  renderPeopleList();
});
dmDelCancelBtn.addEventListener("click", () => { dmDelModal.classList.add("hide"); dmDelTarget = ""; });
dmDelOkBtn.addEventListener("click", async () => {
  const peer = dmDelTarget;
  dmDelModal.classList.add("hide");
  dmDelTarget = "";
  if (!peer) return;
  try { await socket.rpc.dmDelete(JSON.stringify({ peer })); } catch (e) {}
  sbDmMirrorClear(peer);
  dropDmLocal(peer);
  toast("Conversation deleted");
});
// The private container needs the same scroll courtesies the room has (the
// unread chip is a room-only concept, so it is left out here).
let _dmScrollRaf = 0;
dmScrollEl.addEventListener("scroll", () => {
  if (rxBarOpen()) closeReactionBar();
  if (rxWhoOpen()) closeReactionWho();
  if (rxPickOpen()) closeEmojiPicker();
  if (!_dmScrollRaf) {
    _dmScrollRaf = requestAnimationFrame(() => {
      _dmScrollRaf = 0;
      updateScrollBtn();
      if (convo.mode === "dm") {
        const nb = isNearBottom();
        stickToBottom = !dmIsWindowed(convo.peer) && nb;
        if (nb && !dmIsWindowed(convo.peer)) markDmRead();
        maybeLoadOlderDm();
        maybeLoadNewerDm();
      }
    });
  }
  if (translateOn) {
    clearTimeout(transDebounce);
    transDebounce = setTimeout(() => translateViewport(), 220);
  }
}, { passive: true });
updateBackBadge();
syncBackIcon();

const CHECK_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="m1.75 9.75 2.5 2.5m3.5-4 2.5-2.5m-4.5 4 2.5 2.5 6-6.5"/></svg>';
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.3"/><rect x="13.5" y="5" width="4" height="14" rx="1.3"/></svg>';
const DEL_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10 11v6M14 11v6"/></svg>';
const DELNOTE_SVG = '<svg fill="currentColor" viewBox="0 0 1920 1920" xmlns="http://www.w3.org/2000/svg"><path d="M213.333 960c0-167.36 56-321.707 149.44-446.4L1406.4 1557.227c-124.693 93.44-279.04 149.44-446.4 149.44-411.627 0-746.667-335.04-746.667-746.667m1493.334 0c0 167.36-56 321.707-149.44 446.4L513.6 362.773c124.693-93.44 279.04-149.44 446.4-149.44 411.627 0 746.667 335.04 746.667 746.667M960 0C429.76 0 0 429.76 0 960s429.76 960 960 960 960-429.76 960-960S1490.24 0 960 0" fill-rule="evenodd"></path></svg>';
const REPLY_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 19l-7-7 7-7M2 12h13a7 7 0 0 1 7 7v1"/></svg>';
const REPLY_COUNT_SVG = '<svg viewBox="1.4 1.9 16.4 13.3" width="10" height="8" fill="currentColor" aria-hidden="true"><path d="M8.5 5.2V2.6a.6.6 0 0 0-1-.45L1.75 7.45a.7.7 0 0 0 0 1.04l5.75 5.3a.6.6 0 0 0 1-.44v-2.7c3.95 0 6.55 1.25 8.4 4.1.2.32.7.15.65-.23-.55-4.8-3.4-9.32-9.05-9.32z"/></svg>';
const EDIT_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>';
const PIN_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l1 7 3 3v2H5v-2l3-3z"/><path d="M12 16v5"/></svg>';
const FLAG_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 21V3.5"/><path d="M5.5 3.5h11l-2.2 4.2L16.5 12H5.5"/></svg>';
const COPY_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const BAN_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>';
const UNBAN_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5.5-5.5"/></svg>';
const SAVE_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M10.5004 11.9998H5.00043M4.91577 12.2913L2.58085 19.266C2.39742 19.8139 2.3057 20.0879 2.37152 20.2566C2.42868 20.4031 2.55144 20.5142 2.70292 20.5565C2.87736 20.6052 3.14083 20.4866 3.66776 20.2495L20.3792 12.7293C20.8936 12.4979 21.1507 12.3822 21.2302 12.2214C21.2993 12.0817 21.2993 11.9179 21.2302 11.7782C21.1507 11.6174 20.8936 11.5017 20.3792 11.2703L3.66193 3.74751C3.13659 3.51111 2.87392 3.39291 2.69966 3.4414C2.54832 3.48351 2.42556 3.59429 2.36821 3.74054C2.30216 3.90893 2.3929 4.18231 2.57437 4.72906L4.91642 11.7853C4.94759 11.8792 4.96317 11.9262 4.96933 11.9742C4.97479 12.0168 4.97473 12.0599 4.96916 12.1025C4.96289 12.1506 4.94718 12.1975 4.91577 12.2913Z" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ADMIN_BADGE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="14" height="14"> <defs> <image width="1081" height="1080" id="agBg" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAABDkAAAQ4AQMAAAA5HJXyAAAAAXNSR0IB2cksfwAAAAZQTFRFQ6Pc0683aUOsKgAAAAJ0Uk5TAP9bkSK1AAARrUlEQVR4nO2dW5IjuQ1FS7YjPH+eHQx3Yu/MMzuzdzLcgefPE2G7XCmlUnyAmcSFCKCjwY9ulbqSOl3CPUSqJObtQzx++vW/f5LPcpPP8L+Pj99+dADyl3+9ZRr5DJ/bH/IfiRjkz/9+zzziCf76j/tf//ybMchWqtsQB0cKci/Vd0wkPX5/Zj4+cpJNJAR5PjMfH7//YAqyZ+ZrfP7BFOSnX4+bv/xsCXKUiLhIhCCfr5tCucpA/vif121htcpAXrUqVpoMpKhVaWxkIEWtSqeSHf1ZfiFb90QgL69uIyczkDI00vyKQMrQSPMrAilDI82vCKQKjTC/IpC///y+uUQHf9ZfitZfCUidXqFIJCB1eoX5lYDU6TUEOTr4fYjyKwGpNSLMrwSk1ohwMsmxn+0dkvwKQNr0yvIrAGnTK2sE3goiya8ApE2vrBEQgLTplYlEANKlVyQSAUjTBAhnExzaaUQkEhyk14hIJDhIn16RSHCQtgnYhkAkOEivEZFIcJBeIyKR4CC9RkTT4UcSGpHkFwchNGICQmlEkl8YhNKIJL8wCKURSX5hEEojkvzCIJRGJI0ADEJqRFL86IGkRgT5hUFIjQgaARSE1ohAJCgIrRGBSFAQOr0CkaAgdHoFIkFBBunFRYKCDNIrqH7wuEF6cZGAIKP04iIBQUbpxUUCgtBNwDZQkbwdBBUJCDLSCC4SEGSkEVwkIMhQI3gO3w4CigQEGfoMFgkGMtYILBIMZJxeWCQYyKgb2QYokveDgCLBQMYagafEjjpJL5rfBSBYfjGQE42g+YVAzjSC5hcCOdMIml8I5Cy9aH4XgGCNAAQybovwOaGDTtMLigQCOU0vKBIEZHxS8xg5KYGcawQUCQJyrhFQJAjIeXpBkSAgF+nFRIKAnHYj6KTIMRcawUSCgFxoBBMJAHKlEUwkAMiVRjCRACBXGsHyC4BcaUQN5Eoj2KzAIZcagfILgFxqBMovAHKpESi/fJBrjUD55YNcawRqBPgg1xqB8ssHudYI1AjwQSbSC5Ue+4iJ9CIi4YNMpBcRCRtkJr2ISNggM+lFRMIGmUkvkl82yEx6kfyyQabSi9Qe94Cp9AKxYYNMpReIDRdkLr3AsscFmQsNEBsuyETDik3M/f7JWuVXKxNktkT4bmWCzJYIv0iYIJM6A2ZmfvukRbaRE2tmHsj8M8N+bnggjGeGOzXru+czs42cloGwfiDMxpUBwvt5bIOz4MyCzPVDxJj9sUyATFt9PHK6/JZTEPjHQI6cMBB+SVyPkwVoCDJ32sAdObFBphsP1hh390OQN5QoNYYhGoFwVhXOGFbJCGTNM3OyFI5AFj0z4+dmALIiu4+REwvkvSorx2j9GYCsKpFxgAcgy0pkXAz0vctKZHjCQ4Osssg2BiahQdbV6rBaaZB1tTqsVhqE2ZzyxqAsyXsZ51H8QVcrCbIyNCO3kiBrmqLnoGNDgqxM7yg2JMjK9I46ARJkZXpH+SVBlqZ3FBDqzqXpHeTXNcja9A7y6xpkbXoHIrEAIUVCgazVyEAkFMhijdAPSt23sHN+DOokiwJZrBFaJATI2m7EFUhOUyCrfUYbjQBZ2xZtgzIaAbLaZ45AKLUSIKvFSquVAFkuVj8gpDT6u5YbnnS8Z5DlSw3p+B5kveFJx3/nIMRi04OsX/McgRCLTQ+yfvF1BEKsej3I+sU3QPpBLL89yPp25FsDUWhHSKEHyOU9Cn0R1RkFyDcEotCyUk1rgASIU5Cc2nv8gmic1gRIgARIgARIgARIgATINwmi8Xov9dJzgARIgARIgARIgARIgARIgARIgARIgARIgATItwKi8Q7BAAmQAOGP/i2+ARIgARIgARIgARIgARIgARIgARIgARIgARIgARIgARIgAaIMorGjQ4AESIAESIAESIDog/RbOwVIgARIgARIgHy/IBp79wVIgARIgATI+0e/L2qABAgbRGWf2ADpR/e4fkFU9okNkH50e+f6BVHZjJTYoNUtiM6eW8SuWwFyBaLzUU7iY2kBcgWi89YA4tcTbkF0XjAiTmzcguj0zkSv6BZEqVMklO4VRKkv6jujFkSpHekbEq8gWl1A3wc0IFprXr/qmYG0i00DorXm9Y5vQLSWmksQLcP3jm9A1MTa59UMpFFrA6Jm+M5oDYiaWDuj1SB6Yu2MVoPo+awzWg2i57MLED2fdSKpQfR8dgGiqJEuJ9VXihppjVaDKGqkNVoFoqmR1mgViKZGWqMZgtQiqUA0NdK2RoYgtUgqEE2ftY9dfaHqs0YkFYiqzxqRVCCqPmtEUoLo+uwERFcjjdFKEM22aBuV0UoQXY00RitBlDVSG60EUdZIk5TitrJGaqOVIMoaqY1WgGhrpBZJAaKtkVokBYi2RmqRFCDaGqlFUoBoa6QWSQGirpE6Kq+b6hqpRFKAqGukEskLRF8jlUheIPoaqURiC1KI5AWir5FKJC8QfY1UIrEFKbNy3DLQSCmSF4iBRkqRHCAWGilFYgzyEskBot+NbOMlkgPEQiOlSA4Qk/QWIvEHYtAWbeMQyQFi4rNCJAeIic8KkTxBbDRCgFh0I9s4jPYEsfFZYbQniI3PCqM9QWw0UojkCWKkkSIt+99GGnkZ7QlipJGX0XYQK428RLKDWGnkJZIdxEojL5HsIFYaeYlkB7HSyEskO4iZRl5xefxlppFDJDuImUYOkTxA7DRyiOQBYqeRQyQPEDuNHCJ5gNhp5BDJA8ROI4dIHiCGGjnycv/TUCNPkTxADDVSgVhq5Gm0O4ilRp4iuYNYauQpEl8glhp5Gs0ByMNodxBTnz2Tu/1h6rNdJHcQU5/tItlAbH22t0YbiK3PdqNtILYa2UWygVi2Rdu4i2QDsdXILpINxFgje2I+zDXyEMkGYqyRh0g8gVj77GG0m73PHka72fvsYbSbvc8eRnMBshntZi/Wj0dkHIj1brSbA7E+Qcx9djfazYHP7kZzBGIv1rtabw7EelerIxB7sd4d7wjEgeG3xcYRiIOlZlvyHIE4WPO2Vc8RiIPFd1t+A6QeXyAeuoCtD/AD4qEd2RqSAKmHG5Dff7h5aNACpB9fIB46xa1XDJB6eALx0Dtv3XOA1MMTiIuzia/ziQBpRoC043ZzcaL3daoXIM0IkHYESDsCpB0B0o4AaUeAtCNA2uEIxEmrGCDtcNTFuwHxcRIeIO3w9PqIGxAfryq6AfH0OquPXwq4AfH0axI3v0oLkGr89qOT34QHSDtycvK2DVcgLs6wtnfUBEg5tndduTifcAXiomm9OXn35h3EQ694fxupGxAPLdr9rcYeQO7vAvfQGbkBuX9SwENDcgfx0Afk5ArEwfJ7/6CPh1Xv8dEnByA3Xx+Ps19s9g8M2oPsH6G0X2z2D5XaO37/mK2943Py9VFse5Dnp+TNHf/cN8BarcdOCtZqPUCsjXZscmFttGP/EWuj5fThY2uYY48aa5G8QNxsH+RmQyU3W0zZiqTYdMvNNmS2IMUOcbZGy+kAcbN5n5vtDG2NVu40aWm0au9NS6NVu5FaGq3an9VSJNWOtZYiyakAsRRJtauxpUjqfZ4NRVLvfO1mC247kTS7o7vZpt3NxvV2IsmpArETSXOVBTeXe/BzAQw3lwRxc5EUN5eNcXMhHSuQ7tJCVkbLqQGxMpqb62C5uTLYrbthYzQ3V48jrqdnYzTiCoM2IiGuufidX4WSuC6nmwuE2uT3RtxyA+LmsroW+SWveOwGxM3FqN1cntvNBcv9XMLdzUXt9UVSaKQE0e9IiuuVlyD6Iik0UoLoi6TQSFUu6iLJiQTRF0mhkQpEXSSFRioQdZHcBre1RVJqpALRFkmpkQpEWySlRioQbZGUGqnrRVkkOQ1AtEVSaqQGURZJqZEaRFkkt+EXuiKpNFKD6Iqk0kgNoiuSSiM1iK5I3IBUPqtBdEWSU/lVDaIqkspnliCVzxoQVaPdTr7SNFrtswZE02i1zxoQTaPVGmlANEVSa6StGMXWKKcTEE2j1RppQRRFUmukBVEUye30SzcgekZrfNaC6Bmt8VkLome0xmduQfTU2oi1q101teb0bYDoOb4xfAei5vjG8H5B1BzfPrAVSGv4DkRrsbkE0Vps3IC0a55fEK1Vr13z/IJoLb/t4usXRGv5zSlAmCBaDUnbjjgGUWpI3IC0fZFjEKXOyA1I97gBcnmHUtMaIM3oeucACZAACZD3g+ic/AZIO7oXAwIkQAIkQAIkQAIkQAIkQAIkQAIkQNRAdH7x2/3aN0ACJEACJEACJEACJEACJEACJEACJEACJEACJEACJEACJEACJEC8geh8Pi5AAiRAAiRAAuS7Aek+Eh4gARIgARIgARIgARIgARIgARIgARIgZiA6+5AFSIAECHfkFCABEiABEiABYg6is0FrtytqgASIV5Bun1gCRGXv3ABBQFS2rO0fNkCu79HYarLfVtEziMZ2G/1mG55BNN5H6gakf2cPAaLxsqIbkP51GsosCt2zG5CcJkA0OqOcurtsQPpOkQJRaEj6doQCUVh+3YAQj0rcpbD8egEhugAKZP3yOwmyftUjFl8bEGLNo0DWr3qTIOsXG2LNo0DWOz6n/j4TEGKpIUGWLzazIMsdTyw1JMhytVIPagFCiZUEWe14SqwkyGq1Uj4jQVarlfIZXTeL1ZrTJMhqo1EaoUEWG43SCA2y2GjkY5J3rhUJqREaZK1ISI3QIGtFQqaXBlkrkpymQdaKhEwvDbJWJGR6ByAr80uHZgCyMr90aAYgK2NDrr0jkJWxyYkBsrJa6dCMQBZW6+ARB3evq9ZBrY5A1hUJLfghyLoiGZTIEGRZkYwecHT/qk5gVCJjwEXrXk5MkFV96/Dxhv+wJsCjzJyArAnw8OFO/mVFueYEgGzjzTY54bgAOYa8Ys4gtjEJsg2gaq4eHQNhR3rQAr0BhPkzYc3N+mbej2TsDDkIK9L0acN7QDgr0HB5ewcI57nJiTUzE4ThE94zwwWZP+FhPjNckPki4WWGDTJfJMxnhg0yWySDU+33gcwWCbdE2CCzlueWCBtktkUZnb68D2SyWrm1ygeZPPNiz8s+YC427Frlg8zFhtUTYSBzsWGHBngupySf03KQufyyQwOATOWXPy3/iJn8slcaBGQmv/z0AiAz+eWnFwCZyS8/vYtAclIAmckve+2FQCbyy9cIAnKdXyC9CMh1foH0IiDXJ8BAehGQa5EA6UVArvObkwrIdSMApBcBuRYJkF4I5FIkyKTIMVciQTQCgVyJBNEIBHIlEkQjEMiVSBCNQCBXIslJCeRKJIhGIJArkSAawUAuRALNCR10LhJIIxjIuUggjWAg5yKBNIKBnIsE0ggGci6SnNRAzkUCaQQDORcJpBEQ5FQk2JTYUWciwTQCgpyJBNMICHImEkwjIMiZSDCNgCBnIslJEeRMJJhGQJAzkWAaQUHG+QXTi4KM86sMMs4vqBEUZJxfUCMoyDi/OamCjPMLphcFGecXTC8MMmwE0AnR40YiQdMLg4xEog4yEgmaXhhkJBKwCcBBRiLJSRlkJBJUIzDISCSoRnCQgUjg+eADaZHA6cVBaJGgTYAAhBYJrBEchBYJrBEchBZJTuogtEhgjeAgtEhgjQhASJHg0+FHUiLBNSIAoUSCa0QAQokE14gAhBIJrhEBCCWSnAxAKJHgGhGAUPnFNSIBIfIrmE1waJ9fgUYkIH1+BRqRgPT5FWhEAtLnV6ARUXl1+c3JBKRvBAQaEYF0IpFMJjm2E4kVSCsSSXpFIK1IzEBakUjSK3tam/zmZATS5leSXhlIk19BEyAEafIrmkt0cJ1fSRMgBKnzK0qvDKTOr6QJEILUjYBII8ICq0SSkxlInV9ReoUgVX4tQcr8ytIrBCnzK0uvEKSMjSy9QpAyNrL0CkHK2IjWXjFIUa3CmYSHvyQvDI34/3EUibBEpCCvIhGWiBjkKBLpRNLjn0UitIgc5NlA5yScRwyyPzfiecQTPCwvzcwbQB65kbUA7wHZylX+A3kDyFe9voHj4/9cM/yi+9UsywAAAABJRU5ErkJggg=="/> </defs> <g id="Background"> <use id="Path 1" href="#agBg" x="-1" y="0"/> <path id="Path 2" fill="#ffffff" d="m698.06 378.95c-2.03 0.6-6.68 3.09-10.33 5.55-3.65 2.46-9.74 8.06-13.53 12.44-3.78 4.39-10.09 12.07-14.02 17.08-3.92 5-11.78 14.97-17.46 22.14-5.68 7.18-17.64 21.89-26.57 32.7-8.93 10.81-17.88 21.77-19.9 24.35-2.02 2.58-18.89 23.94-37.47 47.48-18.59 23.54-36.61 45.79-40.05 49.44-3.43 3.66-11.88 14.28-18.77 23.62-6.89 9.33-14.61 18.79-17.16 21.03-3.72 3.25-5.22 3.76-7.59 2.58-1.62-0.81-20.88-19.08-42.8-40.59-28.82-28.29-41.78-40.01-46.85-42.37-5.51-2.57-9.7-3.27-19.56-3.27-9.42 0-14.19 0.74-19.18 2.99-3.66 1.64-9.55 5.6-13.1 8.8-3.55 3.2-8.37 9.63-10.7 14.3-3.65 7.3-4.24 10.19-4.23 20.66 0.01 9.59 0.74 13.74 3.43 19.56 1.99 4.3 9.18 13.53 17.23 22.13 7.6 8.12 25.82 26.94 40.48 41.83 14.66 14.88 37.62 37.43 51.01 50.09 16.54 15.65 26.72 24.12 31.73 26.42 4.06 1.86 11.69 3.83 16.97 4.37 8.86 0.9 10.42 0.59 20.47-4.05 7.79-3.59 13.03-7.33 18.45-13.15 4.16-4.47 11.88-13.43 17.16-19.92 5.28-6.49 14.24-17.8 19.92-25.14 5.69-7.34 27.93-35.16 49.44-61.82 21.51-26.67 45.75-56.93 53.87-67.26 8.12-10.32 26.76-33.64 41.43-51.81 14.68-18.17 32.85-41.01 40.4-50.75 7.54-9.74 15.29-20.87 17.23-24.72 1.93-3.86 3.92-9.5 4.43-12.55 0.52-3.15-0.11-10.29-1.46-16.6-1.37-6.4-4.18-13.87-6.66-17.71-2.36-3.65-6.85-8.59-9.98-10.98-3.13-2.39-7.85-5.21-10.49-6.27-2.85-1.15-10.34-1.88-18.45-1.81-7.51 0.07-15.31 0.62-17.34 1.21z"/> </g> </svg>';
const VERIFIED_BADGE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="14" height="14"> <g id="Background"> <path id="Path 1" fill="#43a3dc" d="m530.1 0.9c-1.87 0.49-7.85 2.19-13.28 3.79-5.43 1.6-12.87 4.4-16.52 6.22-3.65 1.82-10.29 6.17-14.76 9.67-4.46 3.5-28.7 26.71-53.86 51.59-39.67 39.21-47.03 45.85-55.35 49.86-5.27 2.55-13.57 5.73-18.44 7.07-7.33 2.01-21.13 2.63-79.7 3.61-38.96 0.65-73.83 1.84-77.48 2.65-3.65 0.8-10.29 2.9-14.76 4.67-4.46 1.76-11.1 5.39-14.75 8.06-3.66 2.67-10.65 9.09-15.54 14.25-5.18 5.47-10.81 13.42-13.46 18.99-2.51 5.28-5.4 13.25-6.42 17.71-1.23 5.41-2.22 31.04-2.98 76.75-0.63 37.74-1.85 72.61-2.72 77.48-0.87 4.87-3.03 12.17-4.79 16.23-1.77 4.06-5.24 10.37-7.72 14.02-2.47 3.65-20.5 22.91-40.07 42.8-19.56 19.89-41.51 42.52-48.78 50.3-7.27 7.77-15.34 18.07-17.93 22.87-2.59 4.8-6.08 14.38-7.74 21.28-1.67 6.9-3.04 15.2-3.05 18.45-0.02 3.24 1.3 11.21 2.94 17.71 1.63 6.49 5.23 16.45 8.01 22.13 3.14 6.44 9.34 15.06 16.44 22.88 6.27 6.9 25.49 26.82 42.72 44.27 17.23 17.46 35.06 35.88 39.64 40.96 4.57 5.07 10.41 13.37 12.96 18.45 2.56 5.07 5.61 12.54 6.78 16.6 1.63 5.69 2.39 24.13 3.3 80.43 0.88 54.48 1.69 74.93 3.21 80.43 1.12 4.06 4.97 12.36 8.55 18.45 3.58 6.09 10.54 15.27 15.47 20.4 6.6 6.86 12.08 10.83 20.77 15.03 6.49 3.14 14.46 6.5 17.71 7.47 4.04 1.2 27.26 1.94 73.79 2.35 37.34 0.33 72.53 1.27 78.22 2.09 6.6 0.95 14.72 3.59 22.5 7.33 11.64 5.58 14.37 7.99 61.99 54.73 28.51 27.99 53.59 51.36 58.66 54.65 4.87 3.16 14.17 7.56 20.66 9.77 9.82 3.34 14.17 3.99 25.83 3.86 11-0.13 16.72-1.04 26.56-4.24 6.9-2.25 15.54-6.1 19.19-8.57 3.65-2.46 23.57-21.2 44.27-41.65 20.7-20.44 43.28-42.42 50.18-48.85 6.9-6.42 15.53-13.38 19.19-15.45 3.65-2.07 10.79-5.22 15.86-6.99 5.07-1.78 13.71-3.88 19.19-4.68 5.48-0.79 35.19-1.46 66.04-1.48 31.1-0.01 62-0.75 69.36-1.64 7.94-0.96 17.44-3.3 23.61-5.82 7-2.85 14.14-7.47 22.14-14.33 7.93-6.78 13.88-13.48 18.13-20.37 3.47-5.64 7.7-14.57 9.38-19.84 2.87-8.95 3.15-14.49 4.2-81.91 0.95-60.71 1.53-73.74 3.6-81.17 1.36-4.87 4.08-12.18 6.05-16.24 1.96-4.05 7.07-11.43 11.36-16.39 4.28-4.95 25.84-27.53 47.9-50.18 22.06-22.64 42.82-44.48 46.14-48.54 3.31-4.06 7.92-12.36 10.24-18.45 2.32-6.08 5.07-15.71 6.11-21.4 1.48-8.07 1.52-12.67 0.19-21.03-0.93-5.88-3.38-15.18-5.44-20.66-2.06-5.48-5.94-13.28-8.63-17.34-2.68-4.06-26.41-29.29-52.73-56.08-32.04-32.62-49.38-51.38-52.5-56.82-2.55-4.46-6.15-12.43-7.98-17.71-3.23-9.27-3.38-12.01-4.38-81.17-0.58-39.76-1.73-74.85-2.59-78.95-0.85-4.06-2.92-11.03-4.61-15.5-1.68-4.46-6.71-12.6-11.17-18.08-4.45-5.48-11.59-12.72-15.85-16.09-4.26-3.37-11.9-8.02-16.97-10.33-5.08-2.31-12.05-4.92-15.5-5.79-3.69-0.94-35.78-2.1-77.85-2.82-53.88-0.91-73.58-1.74-79.69-3.32-4.47-1.16-11.77-3.95-16.24-6.22-4.46-2.26-11.1-6.52-14.75-9.46-3.66-2.94-28.06-26.11-54.24-51.48-26.18-25.37-50.08-47.7-53.13-49.62-3.04-1.92-11.18-5.3-18.08-7.5-7.05-2.25-17.06-4.22-22.87-4.51-5.68-0.28-11.87-0.12-13.74 0.36z"/> <path id="Path 2" fill="#ffffff" d="m698.06 378.95c-2.03 0.6-6.68 3.09-10.33 5.55-3.65 2.46-9.74 8.06-13.53 12.44-3.78 4.39-10.09 12.07-14.02 17.08-3.92 5-11.78 14.97-17.46 22.14-5.68 7.18-17.64 21.89-26.57 32.7-8.93 10.81-17.88 21.77-19.9 24.35-2.02 2.58-18.89 23.94-37.47 47.48-18.59 23.54-36.61 45.79-40.05 49.44-3.43 3.66-11.88 14.28-18.77 23.62-6.89 9.33-14.61 18.79-17.16 21.03-3.72 3.25-5.22 3.76-7.59 2.58-1.62-0.81-20.88-19.08-42.8-40.59-28.82-28.29-41.78-40.01-46.85-42.37-5.51-2.57-9.7-3.27-19.56-3.27-9.42 0-14.19 0.74-19.18 2.99-3.66 1.64-9.55 5.6-13.1 8.8-3.55 3.2-8.37 9.63-10.7 14.3-3.65 7.3-4.24 10.19-4.23 20.66 0.01 9.59 0.74 13.74 3.43 19.56 1.99 4.3 9.18 13.53 17.23 22.13 7.6 8.12 25.82 26.94 40.48 41.83 14.66 14.88 37.62 37.43 51.01 50.09 16.54 15.65 26.72 24.12 31.73 26.42 4.06 1.86 11.69 3.83 16.97 4.37 8.86 0.9 10.42 0.59 20.47-4.05 7.79-3.59 13.03-7.33 18.45-13.15 4.16-4.47 11.88-13.43 17.16-19.92 5.28-6.49 14.24-17.8 19.92-25.14 5.69-7.34 27.93-35.16 49.44-61.82 21.51-26.67 45.75-56.93 53.87-67.26 8.12-10.32 26.76-33.64 41.43-51.81 14.68-18.17 32.85-41.01 40.4-50.75 7.54-9.74 15.29-20.87 17.23-24.72 1.93-3.86 3.92-9.5 4.43-12.55 0.52-3.15-0.11-10.29-1.46-16.6-1.37-6.4-4.18-13.87-6.66-17.71-2.36-3.65-6.85-8.59-9.98-10.98-3.13-2.39-7.85-5.21-10.49-6.27-2.85-1.15-10.34-1.88-18.45-1.81-7.51 0.07-15.31 0.62-17.34 1.21z"/> </g> </svg>';
const BOT_BADGE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="14" height="14"><path fill="#43a3dc" d="M45.2 9.8 C48.2 8.4 51.8 8.4 54.8 9.8 L80.5 18.2 C85 19.7 88 23.9 88 28.7 V45.5 C88 66.8 73.2 83.4 53.8 90.8 C51.3 91.8 48.7 91.8 46.2 90.8 C26.8 83.4 12 66.8 12 45.5 V28.7 C12 23.9 15 19.7 19.5 18.2 Z"/><path fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" d="M36.5 50.5 L46.2 60.2 L67.2 39.2"/></svg>';

const VERIFIED_BADGE_WHITE_SVG = (() => {
  const ds = [...VERIFIED_BADGE_SVG.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1].replace(/^m/, "M"));
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="13" height="13"><path fill="currentColor" fill-rule="evenodd" d="' + ds.join(" ") + '"/></svg>';
})();

const NAME_COLORS = ["#e17076", "#faa774", "#a695e7", "#7bc862", "#6ec9cb", "#65aadd", "#ee7aae", "#f5c542"];

function nameColor(name) {
  name = String(name || "");
  if (isNsfwBotName(name)) return "#a695e7";
  let h = 5381;
  for (let i = 0; i < name.length; i++) h = ((h * 33) ^ name.charCodeAt(i)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}
function lightenHex(hex, t) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const mix = (c) => Math.round(c + (255 - c) * t);
  return "#" + ((1 << 24) + (mix((n >> 16) & 255) << 16) + (mix((n >> 8) & 255) << 8) + mix(n & 255)).toString(16).slice(1);
}
function glossBg(hex) {
  return "radial-gradient(circle at 30% 25%, " + lightenHex(hex, 0.38) + ", " + hex + ")";
}
function avatarBg(name) {
  return glossBg(nameColor(name));
}

// Reply quotes tint their background with the quoted author's colour. The CSS
// does that by washing an rgba() of it over an opaque base (see .replyQuote),
// which needs the colour as an "r, g, b" triplet as well as a hex string.
function setAccentVars(node, color) {
  if (!node || !node.style) return;
  const hex = String(color || "");
  node.style.setProperty("--rqaccent", hex);
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return;
  const n = parseInt(m[1], 16);
  node.style.setProperty("--rqaccent-rgb", ((n >> 16) & 255) + ", " + ((n >> 8) & 255) + ", " + (n & 255));
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const PROF_MASK_CHARS = (() => {
  const a = [];
  for (let c = 0x282d; c <= 0x28ff; c++) a.push(String.fromCharCode(c));
  return a;
})();
function profRandomMask(n) {
  n = Number(n) || 0;
  let s = "";
  for (let i = 0; i < n; i++) s += PROF_MASK_CHARS[(Math.random() * PROF_MASK_CHARS.length) | 0];
  return s;
}
function profEscRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function profEscAttr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
let PROF_RE = null;
function profRegex() {
  if (PROF_RE) return PROF_RE;
  let words = [];
  try {
    words = (root.profanity ? root.profanity.selectAll : []).map((n) => String(n.evaluateItem).trim()).filter(Boolean);
  } catch (e) { words = []; }
  words = [...new Set(words)];
  const isAlnum = /[a-z0-9]/i;
  const parts = words.map((w) => {
    const cs = [...w];
    const sep = cs.length >= 4 ? "[\\s._*\\-]*" : "[._*\\-]*";
    let p = "";
    for (let i = 0; i < cs.length; i++) {
      if (i > 0 && isAlnum.test(cs[i - 1]) && isAlnum.test(cs[i])) p += sep;
      p += isAlnum.test(cs[i]) ? profEscRe(cs[i]) + "+" : profEscRe(cs[i]);
    }
    return p;
  }).sort((a, b) => b.length - a.length);
  PROF_RE = parts.length ? new RegExp("\\b(?:" + parts.join("|") + ")\\b", "gi") : null;
  return PROF_RE;
}
function nameHasBlacklisted(name) {
  const re = profRegex();
  if (!re) return false;
  re.lastIndex = 0;
  return re.test(String(name || ""));
}
function maskProfanity(html) {
  const re = profRegex();
  if (!re || !html) return html;
  return String(html).replace(/(<[^>]*>)|([^<]+)/g, (m, tag, text) => {
    if (tag || !text) return m;
    return text.replace(re, (w) => {
      const len = [...w].length;
      return '<span class="profMask" role="button" tabindex="0" data-word="' + profEscAttr(w) + '" data-len="' + len + '">' + profRandomMask(len) + "</span>";
    });
  });
}
function profMaskLen(el) {
  const n = Number(el.dataset.len);
  return n || [...(el.dataset.word || "")].length || 4;
}
function profToggle(el) {
  if (el.classList.contains("revealed")) {
    el.classList.remove("revealed");
    el.textContent = profRandomMask(profMaskLen(el));
  } else {
    el.classList.add("revealed");
    el.textContent = el.dataset.word || "";
  }
}
const _profMaskLive = document.getElementsByClassName("profMask");
setInterval(() => {
  if (document.hidden || !_profMaskLive.length) return;
  for (let i = 0; i < _profMaskLive.length; i++) {
    const n = _profMaskLive[i];
    if (!n.classList.contains("revealed")) n.textContent = profRandomMask(profMaskLen(n));
  }
}, 500);
const profMaskFrom = (e) => (e.target && e.target.closest ? e.target.closest(".profMask") : null);
document.addEventListener("click", (e) => {
  const el = profMaskFrom(e);
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  profToggle(el);
}, true);
document.addEventListener("pointerdown", (e) => { if (profMaskFrom(e)) e.stopPropagation(); }, true);
document.addEventListener("contextmenu", (e) => { if (profMaskFrom(e)) e.stopPropagation(); }, true);

function linkifyHtml(text) {
  let esc = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const codes = [];
  esc = esc.replace(/`([^`\n]{1,200})`/g, (m, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
  esc = esc.replace(/\*\*([^*]{1,500}?)\*\*/g, "<b>$1</b>");
  esc = esc.replace(/~~([^~]{1,500}?)~~/g, "<s>$1</s>");
  esc = esc.replace(/\*([^*\n]{1,500}?)\*/g, "<i>$1</i>");
  esc = esc
    .replace(/(@[\w\u00c0-\uffff]+)/g, (m) => `<span class="mention" data-mention="${m.slice(1)}">${m}</span>`)
    .replace(/(https?:\/\/[^\s<]+)/g, (m) => {
      const url = m.replace(/[.,;:!?)]+$/, "");
      if (!url) return m;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
    });
  esc = esc.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[Number(i)]}</code>`);
  return maskProfanity(esc);
}

/* ---------- YouTube links ----------
   A message containing a YouTube link gets an inline player instead of the
   generic link card. We render a click-to-play facade first (thumbnail + play
   button) so a busy chat doesn't spawn a dozen YouTube players at once - the
   real youtube-nocookie iframe is only created when someone taps it. */
function youTubeId(url) {
  let u;
  try { u = new URL(url); } catch (e) { return ""; }
  const host = u.hostname.toLowerCase().split(".").slice(-2).join(".");
  const ok = (id) => (/^[A-Za-z0-9_-]{11}$/.test(id) ? id : "");
  if (host === "youtu.be") return ok((u.pathname.replace(/^\/+/, "").split("/")[0]) || "");
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") return "";
  if (u.pathname === "/watch" || u.pathname === "/watch/") return ok(u.searchParams.get("v") || "");
  const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
  return m ? ok(m[1]) : "";
}

function ytThumbEl(id) {
  const img = document.createElement("img");
  img.className = "ytThumb";
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.src = "https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg";
  img.addEventListener("error", () => { img.src = "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg"; }, { once: true });
  return img;
}

function buildYouTubeEmbed(bubble, id) {
  if (!bubble.classList.contains("imgBubble")) bubble.classList.add("ytBubble");
  const card = el("div", "ytCard");
  const head = el("div", "ytHead");
  const logo = el("div", "ytLogo");
  logo.innerHTML = '<svg viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg>';
  head.appendChild(logo);
  const title = el("div", "ytTitle", "YouTube");
  head.appendChild(title);
  card.appendChild(head);

  const wrap = el("div", "ytEmbedWrap");
  wrap.appendChild(ytThumbEl(id));
  const play = el("div", "ytPlay");
  play.innerHTML = '<svg viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg>';
  wrap.appendChild(play);
  wrap.addEventListener("click", (e) => {
    e.stopPropagation();
    if (wrap.classList.contains("playing")) return;
    const app = document.getElementById("app");
    if (app && app.classList.contains("selMode")) return;
    wrap.classList.add("playing");
    const iframe = document.createElement("iframe");
    iframe.src = "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&rel=0&modestbranding=1";
    iframe.title = title.textContent || "YouTube video player";
    iframe.setAttribute("allow", "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share");
    iframe.setAttribute("allowfullscreen", "");
    iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    wrap.innerHTML = "";
    wrap.appendChild(iframe);
  });
  card.appendChild(wrap);
  bubble.appendChild(card);

  root.superFetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id))
    .then((r) => r.text())
    .then((t) => {
      let o = null;
      try { o = JSON.parse(t); } catch (e) {}
      if (o && o.title) title.textContent = String(o.title).slice(0, 160);
    })
    .catch(() => {});
}

async function addLinkPreview(bubble, text) {
  const m = String(text || "").match(/(https?:\/\/[^\s<]+)/);
  if (!m) return;
  const url = m[0].replace(/[.,;:!?)]+$/, "");
  let host = url;
  try { host = new URL(url).host; } catch (e) {}
  const ytId = youTubeId(url);
  if (ytId) { buildYouTubeEmbed(bubble, ytId); return; }
  const card = el("div", "linkPreview");
  const img = el("div", "lpImg");
  const body = el("div", "lpBody");
  body.appendChild(el("div", "lpTitle", host || url));
  card.appendChild(img);
  card.appendChild(body);
  bubble.appendChild(card);
  card.addEventListener("click", (e) => { e.stopPropagation(); window.open(url, "_blank", "noopener"); });
  try {
    const html = await root.superFetch(url).then(r => r.text());
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    const og = (p) => (doc.querySelector('meta[property="' + p + '"]') || {}).content || (doc.querySelector('meta[name="' + p + '"]') || {}).content || "";
    const title = og("og:title") || (doc.querySelector("title") || {}).textContent || "";
    if (title) {
      const desc = og("og:description");
      const imgsrc = og("og:image") || og("twitter:image") || "";
      body.innerHTML = "";
      body.appendChild(el("div", "lpTitle", title.trim().slice(0, 160)));
      if (desc) body.appendChild(el("div", "lpDesc", desc.trim().slice(0, 200)));
      body.appendChild(el("div", "lpHost", host));
      if (imgsrc) img.style.backgroundImage = "url('" + String(imgsrc).replace(/'/g, "") + "')";
    }
  } catch (e) {}
}

function tsrowEl(m, mine) {
  const ts = el("span", "tsrow");
  if (m.edited) {
    ts.appendChild(el("span", "editedMark", "edited"));
  }
  const time = el("span", "tsTime");
  time.textContent = new Date(m.ts).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  ts.appendChild(time);
  if (mine) {
    const check = el("span", "tsCheck");
    check.innerHTML = CHECK_SVG;
    ts.appendChild(check);
  }
  return ts;
}

function adminBadgeEl() {
  const b = el("span", "verifiedBadgeWrap adminBadgeWrap");
  b.innerHTML = ADMIN_BADGE_SVG;
  b.title = "Admin";
  return b;
}
function verifiedBadgeEl() {
  const b = el("span", "verifiedBadgeWrap");
  b.innerHTML = VERIFIED_BADGE_SVG;
  b.title = "Verified account";
  return b;
}
function sysVerifiedBadgeEl(isAdminUser) {
  const b = el("span", "verifiedBadgeWrap sysVerifiedBadge");
  b.innerHTML = VERIFIED_BADGE_WHITE_SVG;
  b.title = isAdminUser ? "Admin" : "Verified account";
  return b;
}
function applyVerifiedToSys(wrap) {
  if (!wrap || !wrap.dataset) return;
  const who = wrap.dataset.sysWho;
  const action = wrap.dataset.sysAction;
  if (!who || !action) return;
  const pill = wrap.firstElementChild;
  if (!pill) return;
  const show = who === "admin" || verifiedSet.has(who);
  const existing = pill.querySelector(".sysVerifiedBadge");
  if (show) {
    if (!existing) {
      pill.textContent = "";
      pill.appendChild(document.createTextNode(who));
      pill.appendChild(sysVerifiedBadgeEl(who === "admin"));
      pill.appendChild(document.createTextNode(" " + action));
    }
  } else if (existing) {
    pill.textContent = who + " " + action;
  }
}
function applyAuthorOutline(bubble, name) {
  if (!bubble) return;
  bubble.dataset.author = name || "";
  bubble.classList.toggle("adminMsg", name === "admin");
  bubble.classList.toggle("verifiedMsg", !!name && name !== "admin" && verifiedSet.has(name));
}
function botBadgeEl() {
  const b = el("span", "verifiedBadgeWrap botBadgeWrap");
  b.innerHTML = BOT_BADGE_SVG;
  b.title = "Automated moderation bot";
  return b;
}
function applyVerifiedToSender(sender) {
  const name = sender.getAttribute("data-vname");
  const existing = sender.querySelector(".verifiedBadgeWrap");
  const existingBot = sender.querySelector(".botBadgeWrap");
  if (name === "admin") {
    if (existing && !existing.classList.contains("adminBadgeWrap")) existing.remove();
    if (!sender.querySelector(".adminBadgeWrap")) sender.appendChild(adminBadgeEl());
    return;
  }
  if (isNsfwBotName(name)) {
    if (existing && !existing.classList.contains("botBadgeWrap")) existing.remove();
    if (!existingBot) sender.appendChild(botBadgeEl());
    return;
  }
  if (existingBot) existingBot.remove();
  if (verifiedSet.has(name)) {
    if (existing && existing.classList.contains("adminBadgeWrap")) existing.remove();
    if (!sender.querySelector(".verifiedBadgeWrap")) sender.appendChild(verifiedBadgeEl());
  } else if (existing) existing.remove();
}
function refreshVerifiedUI() {
  try { if (pinnedMsg) renderPinned(pinnedMsg); } catch (e) {}
  for (const s of document.querySelectorAll(".senderName")) applyVerifiedToSender(s);
  for (const s of document.querySelectorAll(".sys[data-sys-who]")) applyVerifiedToSys(s);
  for (const b of document.querySelectorAll(".bubble[data-author]")) applyAuthorOutline(b, b.dataset.author);
  const tr = document.getElementById("typingRow");
  if (tr) typingOutline(tr.querySelector(":scope > .bubble"), typingNames());
  ensureOnlineClickable();
  if (!onlineModal.classList.contains("hide")) renderOnlineList();
  // Verification is what grants private chat, and what puts a name in the list.
  pruneDmToVerified();
  if (typeof syncMenuProfileItem === "function") syncMenuProfileItem();
}
function senderNameEl(m, mine, grouped) {
  if (mine || grouped) return null;
  const s = el("div", "senderName");
  s.setAttribute("data-vname", m.from);
  s.textContent = m.from;
  s.style.color = nameColor(m.from);
  applyVerifiedToSender(s);
  if (senderIsBanned(m.from)) s.appendChild(el("span", "bannedChip", "banned"));
  return s;
}

function lastMessageFrom() {
  const kids = [...messagesEl.children];
  for (let i = kids.length - 1; i >= 0; i--) {
    const n = kids[i];
    if (n.dataset && n.dataset.placeholder === "1") continue;
    if (n.classList.contains("msg")) return n.dataset.from || null;
    if (n.classList.contains("sys") || n.classList.contains("sep")) return null;
  }
  return null;
}

// Ownership read straight off a rendered message (private-thread peer first,
// then uid, then the sent ledger, then the nickname) so it can be re-evaluated
// after our identity becomes known - e.g. when a nickname is entered after
// history was rendered.
function wrapIsMine(wrap) {
  if (wrap && wrap.dataset && isNsfwBotName(wrap.dataset.from)) return false;
  const host = wrap.parentElement;
  const peer = (host && host.dataset && host.dataset.peer) || "";
  if (peer && wrap.dataset.from) return wrap.dataset.from !== peer;
  const uid = wrap.dataset.uid;
  if (uid) return myUids.has(uid);
  const ts = wrap.dataset.ts;
  if (ts && mySentTs.has(String(ts))) return true;
  return !!myName && wrap.dataset.from === myName;
}
function reclassifyOwnership() {
  for (const host of msgContainers()) {
    const peer = (host.dataset && host.dataset.peer) || "";
    for (const wrap of [...host.children]) {
      if (!wrap.classList || !wrap.classList.contains("msg")) continue;
      const mine = peer && wrap.dataset.from ? wrap.dataset.from !== peer : wrapIsMine(wrap);
      wrap.classList.toggle("out", mine);
      wrap.classList.toggle("in", !mine);
      const bubble = wrap.querySelector(".bubble");
      if (!bubble) continue;
      const prev = wrap.previousElementSibling;
      const grouped = !!(prev && prev.classList && prev.classList.contains("msg") && prev.dataset.from && prev.dataset.from === wrap.dataset.from);
      const sn = bubble.querySelector(".senderName");
      if (!mine && !grouped) {
        if (!sn) {
          const fresh = senderNameEl(msgByWrap.get(wrap) || { from: wrap.dataset.from }, false, false);
          if (fresh) bubble.insertBefore(fresh, bubble.firstChild);
        }
      } else if (sn) sn.remove();
      const ts = bubble.querySelector(".tsrow");
      if (ts) {
        const chk = ts.querySelector(".tsCheck");
        if (mine && !chk) {
          const c = el("span", "tsCheck");
          c.innerHTML = CHECK_SVG;
          ts.appendChild(c);
        } else if (!mine && chk) chk.remove();
      }
    }
  }
  updateBubbleTails();
  // A message that only became "mine" now (nickname applied late) needs its
  // private-chat tick, which is painted from ownership rather than at build time.
  if (convo.mode === "dm") applyDmSeen();
  if (typeof rxRefreshAll === "function") rxRefreshAll();
}

let pendingDelIds = [];
const uploadPlaceholders = [];
const bannedNames = new Set();

function isAdmin() { return myName === "admin" || !!adminImpersonating; }

// Verified users may delete any message except the admin's or another verified
// user's (the server enforces the same rule, so this only drives the UI).
function canModerateTarget(name) { return !!name && name !== "admin" && !isNsfwBotName(name) && !verifiedSet.has(name); }
function isExemptFromBan(name) {
  const n = String(name || "").trim();
  if (!n) return true;
  if (n.toLowerCase() === "admin" || isNsfwBotName(n)) return true;
  if (verifiedSet.has(n)) return true;
  const low = n.toLowerCase();
  for (const v of verifiedSet) {
    if (String(v || "").toLowerCase() === low) return true;
  }
  return false;
}
function canDeleteMsg(m) {
  if (!m) return false;
  if (m.t === "delnote") return isAdmin();
  if (!m.from) return false;
  if (isMine(m)) return true;
  if (isAdmin()) return true;
  return verifiedSet.has(myName) && canModerateTarget(m.from);
}
function nodeDeletable(n) {
  if (!n || !n.dataset) return false;
  const m = msgByWrap.get(n);
  if ((m && m.t === "delnote") || n.querySelector(".delnoteText")) return isAdmin();
  if (!n.dataset.from) return false;
  if (wrapIsMine(n)) return true;
  if (isAdmin()) return true;
  return verifiedSet.has(myName) && canModerateTarget(n.dataset.from);
}

function showBannedModal() {
  if (myName && isExemptFromBan(myName)) {
    bannedModal.classList.add("hide");
    return;
  }
  if (adminImpersonating) {
    toast("Simulated user \u201C" + (myName || "user") + "\u201D was banned — returning to Admin");
    if (typeof returnToAdminSession === "function") returnToAdminSession();
    return;
  }
  bannedModal.classList.remove("hide");
}
bannedOkBtn.addEventListener("click", () => {
  bannedModal.classList.add("hide");
  if (adminImpersonating && typeof returnToAdminSession === "function") returnToAdminSession();
});

const plogoutModal = document.getElementById("plogoutModal");
const plogoutDesc = document.getElementById("plogoutDesc");
const plogoutOkBtn = document.getElementById("plogoutOkBtn");
let pendingProtectedName = "";
function showProtectedLogoutModal(name) {
  pendingProtectedName = name || "";
  plogoutDesc.textContent = name
    ? "You were logged out of \u201C" + name + "\u201D. Please log in with the password."
    : "You were logged out. Please log in with the password.";
  plogoutModal.classList.remove("hide");
}
plogoutOkBtn.addEventListener("click", () => {
  plogoutModal.classList.add("hide");
  promptProtectedLogin(pendingProtectedName || savedNick || myName);
  pendingProtectedName = "";
});

function openTermsModal(viewOnly) {
  const ro = !!viewOnly;
  tacModal.classList.toggle("viewOnly", ro);
  tacAgreeBtn.classList.toggle("hide", ro);
  tacDeclineBtn.classList.toggle("hide", ro);
  if (tacCloseBtn) tacCloseBtn.classList.toggle("hide", !ro);
  tacModal.classList.remove("hide");
}
tacAgreeBtn.addEventListener("click", () => {
  tacAgreed = true;
  lsSet(tacKey, "1");
  tacModal.classList.add("hide");
  tacModal.classList.remove("viewOnly");
  updateGate();
  showNextOnboarding();
});
tacDeclineBtn.addEventListener("click", () => {
  toast("You must accept the terms and conditions to use this chat");
});
if (tacCloseBtn) {
  tacCloseBtn.addEventListener("click", () => {
    tacModal.classList.add("hide");
    tacModal.classList.remove("viewOnly");
  });
}
tacModal.addEventListener("click", (e) => {
  if (e.target === tacModal && tacModal.classList.contains("viewOnly")) {
    tacModal.classList.add("hide");
    tacModal.classList.remove("viewOnly");
  }
});

const soundKey = "tgSound_" + (window.generatorName || "chat");
let soundOn = lsGet(soundKey) !== "off";
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
  }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
}
document.addEventListener("pointerdown", ensureAudio, { once: true });
document.addEventListener("keydown", ensureAudio, { once: true });
function playNotify() {
  if (!soundOn || !audioCtx || audioCtx.state !== "running") return;
  const t = audioCtx.currentTime;
  const note = (freq, start, dur, vol) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t + start);
    g.gain.exponentialRampToValueAtTime(vol, t + start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
    o.connect(g);
    g.connect(audioCtx.destination);
    o.start(t + start);
    o.stop(t + start + dur + 0.05);
  };
  note(880, 0, 0.2, 0.2);
  note(1318.51, 0.1, 0.28, 0.16);
}
function updateSoundItem() {
  const label = soundItem.querySelector(".popLabel");
  if (label) label.textContent = "Sound & notifications: " + (soundOn ? "On" : "Off");
  if (typeof syncSettingsPage === "function") syncSettingsPage();
}
updateSoundItem();
const notifyKey = "tgNotify_" + (window.generatorName || "chat");
let notifyOn = lsGet(notifyKey) === "on";
let notifyGranted = null;
async function ensureNotifyPermission() {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try {
    if (notifyGranted === null) {
      notifyGranted = Notification.requestPermission ? Notification.requestPermission() : Promise.resolve(Notification.permission);
    }
    const p = await notifyGranted;
    return p === "granted";
  } catch (e) { return false; }
}
soundItem.addEventListener("click", async () => {
  menuPop.classList.add("hide");
  const turnOn = !soundOn;
  if (turnOn) {
    let notifOk = false;
    if (!("Notification" in window)) {
      notifOk = false;
    } else if (Notification.permission === "denied") {
      notifOk = false;
      toast("Notifications are blocked by your browser — sound is on");
    } else {
      notifOk = await ensureNotifyPermission();
      if (!notifOk) toast("Notifications not allowed — sound is on");
    }
    soundOn = true;
    notifyOn = notifOk;
    lsSet(soundKey, "on");
    lsSet(notifyKey, notifyOn ? "on" : "off");
    updateSoundItem();
    ensureAudio();
    playNotify();
    if (notifOk) {
      try { new Notification("Chat Room", { body: "You'll get notifications when this tab isn't focused." }); } catch (e) {}
    }
  } else {
    soundOn = false;
    notifyOn = false;
    lsSet(soundKey, "off");
    lsSet(notifyKey, "off");
    updateSoundItem();
  }
  refreshListView();
});
function showMessageNotification(m) {
  if (!notifyOn || !document.hidden) return;
  if (m.t !== "chat" && m.t !== "img" && m.t !== "voice") return;
  if (!m.from || isMine(m)) return;
  ensureNotifyPermission().then((ok) => {
    if (!ok) return;
    const body = m.t === "chat" ? String(m.text || "") : m.t === "img" ? (m.caption ? "📷 " + m.caption : "📷 Photo") : m.t === "voice" ? "🎤 Voice message" : "";
    try {
      const n = new Notification(m.from, { body, tag: "chat-notify" });
      n.onclick = () => { window.focus(); n.close(); };
      setTimeout(() => n.close(), 10000);
    } catch (e) {}
  });
}

/* ---------- translate ---------- */
const translateItem = document.getElementById("translateItem");
const translateKey = "tgTrans_";
const langKey = "tgLang_";
let translateOn = lsGet(translateKey) === "on";
let translateLang = lsGet(langKey) || "en";


const LANG_LIST = [
  ["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"],
  ["pt", "Portuguese"], ["it", "Italian"], ["ru", "Russian"], ["uk", "Ukrainian"],
  ["pl", "Polish"], ["nl", "Dutch"], ["tr", "Turkish"], ["ar", "Arabic"],
  ["hi", "Hindi"], ["bn", "Bengali"], ["ur", "Urdu"], ["zh", "Chinese"],
  ["ja", "Japanese"], ["ko", "Korean"], ["vi", "Vietnamese"], ["th", "Thai"],
  ["id", "Indonesian"], ["ms", "Malay"], ["fil", "Filipino"], ["sw", "Swahili"],
  ["ml", "Malayalam"], ["ta", "Tamil"]
];

translateItem.addEventListener("click", (e) => {
  e.stopPropagation();
  const fromList = menuPop.classList.contains("fromList");
  menuPop.classList.add("hide");
  textSizePop.classList.add("hide");
  translatePop.classList.toggle("fromList", fromList);
  openTranslatePop();
});

/* ---------- text size ---------- */
const textSizeItem = document.getElementById("textSizeItem");
const textSizePop = document.getElementById("textSizePop");
const textSizeKey = "tgTextSize_" + (window.generatorName || "chat");
let textSize = lsGet(textSizeKey) || "m";
const TEXT_SIZES = { s: "Small", m: "Medium", l: "Large" };
const SIZE_ORDER = ["s", "m", "l"];
function applyTextSize() {
  const app = document.getElementById("app");
  app.classList.remove("ts-s", "ts-m", "ts-l");
  app.classList.add("ts-" + textSize);
  const tsl = textSizeItem.querySelector(".popLabel");
  if (tsl) tsl.textContent = "Text size: " + (TEXT_SIZES[textSize] || "Medium");
  for (const b of textSizePop.querySelectorAll(".tsizeGrid button")) {
    b.classList.toggle("active", b.dataset.size === textSize);
  }
  if (typeof syncSettingsPage === "function") syncSettingsPage();
}
textSizeItem.addEventListener("click", (e) => {
  e.stopPropagation();
  const fromList = menuPop.classList.contains("fromList");
  translatePop.classList.add("hide");
  menuPop.classList.add("hide");
  textSizePop.classList.toggle("fromList", fromList);
  textSizePop.classList.toggle("hide");
});
textSizePop.querySelectorAll(".tsizeGrid button").forEach((b) => {
  b.addEventListener("click", () => {
    textSize = b.dataset.size;
    lsSet(textSizeKey, textSize);
    applyTextSize();
    textSizePop.classList.add("hide");
  });
});
let tszSwipeX = 0, tszSwipeY = 0;
textSizeItem.addEventListener("touchstart", (e) => {
  const t = e.changedTouches[0];
  tszSwipeX = t.clientX;
  tszSwipeY = t.clientY;
}, { passive: true });
textSizeItem.addEventListener("touchend", (e) => {
  const t = e.changedTouches[0];
  const dx = t.clientX - tszSwipeX;
  const dy = t.clientY - tszSwipeY;
  if (Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    let i = SIZE_ORDER.indexOf(textSize);
    i = (i + (dx < 0 ? 1 : -1) + SIZE_ORDER.length) % SIZE_ORDER.length;
    textSize = SIZE_ORDER[i];
    lsSet(textSizeKey, textSize);
    applyTextSize();
    toast("Text size: " + TEXT_SIZES[textSize]);
  }
}, { passive: true });
applyTextSize();

/* ---------- theme (system-first, manual override second) ---------- */
const themeItem = document.getElementById("themeItem");
const themeKey = "tgTheme_" + (window.generatorName || "chat");
const sysDark = window.matchMedia("(prefers-color-scheme: dark)");
let themeOverride = lsGet(themeKey);
function effectiveDark() {
  if (themeOverride === "dark" || themeOverride === "light") return themeOverride === "dark";
  return sysDark.matches;
}
const SUN_SVG_PATHS = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
const MOON_SVG_PATHS = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>';
function applyTheme() {
  const dark = effectiveDark();
  document.body.classList.toggle("dark", dark);
  const thl = themeItem.querySelector(".popLabel");
  if (thl) thl.textContent = "Theme: " + (dark ? "Dark" : "Light");
  const thSvg = themeItem.querySelector("svg");
  if (thSvg) thSvg.innerHTML = dark ? MOON_SVG_PATHS : SUN_SVG_PATHS;
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.content = dark ? "#1f1f21" : "#ffffff";
  if (typeof syncSettingsPage === "function") syncSettingsPage();
}
themeItem.addEventListener("click", () => {
  menuPop.classList.add("hide");
  const next = !effectiveDark();
  if (next === sysDark.matches) {
    themeOverride = "";
    lsSet(themeKey, "");
  } else {
    themeOverride = next ? "dark" : "light";
    lsSet(themeKey, themeOverride);
  }
  applyTheme();
  toast("Theme: " + (next ? "Dark" : "Light"));
});
sysDark.addEventListener("change", () => {
  if (!themeOverride) applyTheme();
});
applyTheme();

const translateHeaderBtn = document.getElementById("translateHeaderBtn");
const translatePop = document.getElementById("translatePop");
const tpopToggle = document.getElementById("tpopToggle");
const tpopGrid = translatePop.querySelector(".tpopGrid");
function renderTpopToggle() {
  tpopToggle.classList.toggle("on", translateOn);
  if (typeof syncSettingsPage === "function") syncSettingsPage();
}
function renderTpopGrid() {
  tpopGrid.textContent = "";
  for (const [code, name] of LANG_LIST) {
    const b = document.createElement("button");
    b.textContent = name;
    if (code === translateLang) b.classList.add("active");
    b.addEventListener("click", () => {
      translateLang = code;
      lsSet(langKey, code);
      renderTpopGrid();
      retranslateAll();
    });
    tpopGrid.appendChild(b);
  }
}
function openTranslatePop() {
  renderTpopToggle();
  renderTpopGrid();
  translatePop.classList.toggle("hide");
}
translateHeaderBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  menuPop.classList.add("hide");
  textSizePop.classList.add("hide");
  translatePop.classList.remove("fromList");
  openTranslatePop();
});
tpopToggle.addEventListener("click", (e) => {
  e.stopPropagation();
  translateOn = !translateOn;
  lsSet(translateKey, translateOn ? "on" : "off");
  renderTpopToggle();
  if (translateOn) retranslateAll();
  else restoreAllOriginal();
});

/* ---------- "is this already in my language?" ----------
   A message already in the target language is left alone: no request, no
   toggle. A non-Latin alphabet answers that question on its own (Cyrillic for
   a ru/uk target, Han for zh, ...), but the Latin-script languages share one
   alphabet, so "hola chich" - Spanish, no accents - used to look exactly like
   English and was silently never translated. The English test below therefore
   goes by evidence in the words rather than by the absence of accents:

     1. an English-only word ("the", "you", "don't") -> English, leave it;
     2. a word of a language this app translates (Spanish "hola", French
        "merci", ...) -> not English, translate it;
     3. neither, and it is short plain-Latin text -> leave it (a bare "ok" or
        "lol" isn't worth a request);
     4. neither, and the message is longer -> translate it (with no English
        evidence at all, another language is the likelier reading).

   Only words that are unambiguous *between* these languages go in the lists: a
   word that is both English and foreign evidence ("no", "ok", "cool") proves
   nothing and belongs in neither. English evidence also wins ties (see the
   filter below), so nothing here can stop an English line from being skipped.
   If a message ever slips through untranslated, add its most telling word to
   FOREIGN_RAW and it will translate from then on. */
const EN_RAW = [
  "the","and","you","your","yours","that","this","these","those","there","they","their",
  "them","with","what","when","where","why","how","which","from","but","because","about",
  "would","could","should","going","know","think","thanks","thank","please","sorry",
  "hello","hey","yeah","yep","maybe","sure","something","anything","nothing","everything",
  "someone","somebody","everyone","people","really","always","never","again","only","very",
  "much","many","some","any","here","back","first","last","next","night","today","tomorrow",
  "yesterday","life","help","name","things","girl","boy","woman","money","friend","welcome",
  "morning","afternoon","evening","week","month","year","hour","now","then","before","after",
  "while","until","since","even","just","anyway","though","although","whether","instead",
  "besides","however","myself","yourself","himself","herself","itself","themselves","anyone",
  "anybody","nobody","somewhere","anywhere","nowhere","tonight","look","looks","looking",
  "better","best","pretty","cute","great","funny","crazy","serious","way","honestly",
  "literally","actually","basically","obviously","probably","definitely","right","wrong",
  "true","false","same","different","another","both","most","little","enough","more","less",
  "we","our","ours","gonna","wanna","gotta","kinda","lol","lmao","omg","tbh","idk","btw",
  "ngl","dont","doesnt","didnt","isnt","arent","cant","wont","don't","doesn't","didn't",
  "isn't","aren't","can't","won't","couldn't","shouldn't","wouldn't","i'm","i've","i'll",
  "i'd","you're","you've","you'll","we're","we've","they're","they've","it's","that's",
  "what's","there's","let's","he's","she's","who's","how's","y'all"
];
const FOREIGN_RAW = [
  /* Spanish */
  "hola","gracias","porque","tambien","también","como","cómo","esta","está","estas","estás",
  "estoy","estan","están","bueno","buena","buenos","buenas","dias","días","noches","senor",
  "señor","amigo","amiga","tengo","tienes","tiene","tenemos","quiero","quieres","quiere",
  "puedo","puedes","puede","hacer","hace","donde","dónde","cuando","cuándo","ahora","siempre",
  "nunca","mucho","mucha","muy","nada","todo","todos","bien","con","por","para","pero","mas",
  "más","tú","él","ella","nosotros","ellos","ellas","ustedes","del","al","es","son","era",
  "algo","alguien","nadie","adios","adiós","casa","agua","comida","amor","vida","tiempo",
  "trabajo","dinero","año","que","qué","quien","quién","solamente","tampoco","aunque",
  /* Portuguese */
  "voce","você","obrigado","obrigada","nao","não","muito","muita","tambem","bom","noite",
  "tudo","eu","ele","sou","estou","foi","ser","estar","entre","mais","sem","dia","coisa",
  /* French */
  "bonjour","bonsoir","salut","merci","beaucoup","toujours","jamais","aussi","encore","tres",
  "très","avec","sans","mais","oui","non","pourquoi","comment","quand","il","elle","ils",
  "elles","est","sont","cest","c'est","d'accord","bien","mal","fait","faire","veux","peut",
  "suis","avez","etait","était","etre","être","avoir","mon","ton","mes","tes","ses","notre",
  "votre","leur","je","tu","nous","vous","et","ou","où","deja","déjà","rien","tout","trop",
  /* German */
  "danke","bitte","nicht","auch","immer","nie","wieder","sehr","und","aber","oder","ich","du",
  "wir","sie","dich","mich","schoen","schön","guten","morgen","abend","ist","sind","haben",
  "ein","eine","einen","dem","den","der","die","das","mit","fuer","für","auf","aus","bei",
  "nach","noch","schon","nur","wie","wer","wo","wann","warum","weil","kann","muss","willst",
  "moechte","möchte","geht","hallo","tschuess","tschüss","ja",
  /* Italian */
  "ciao","grazie","perche","perché","anche","sempre","mai","molto","bene","buongiorno",
  "buonasera","quando","sono","sei","siamo","siete","essere","avere","hai","questo","questa",
  "quello","quella","tanto","poco","niente","pero","però","per","ma","il","lo","gli","che",
  "piu","più","dove",
  /* Dutch */
  "dankjewel","alsjeblieft","niet","ook","nooit","weer","heel","maar","ik","jij","wij","zij",
  "waar","waarom","goed","het","een","zijn","heeft","heb","kan","moet","wil","dit","dat",
  "deze","van","voor","naar","bij","uit","om","onder","tussen","geen","nog","toch",
  /* Polish */
  "dziekuje","dziękuję","prosze","proszę","bardzo","zawsze","nigdy","takze","także","tak",
  "jak","gdzie","kiedy","dlaczego","jest","sa","są","mam","masz","chce","chcę","można",
  "dobrze","zle","źle","czesc","cześć","sie","się","przez","dla","bez","ona","oni","wy",
  /* Turkish */
  "tesekkur","teşekkür","merhaba","nasilsin","nasılsın","lutfen","lütfen","cok","çok","bir",
  "icin","için","degil","değil","ben","sen","biz","siz","onlar","bu","su","ne","neden",
  "nasil","nasıl","nerede","var","yok","tamam","iyi","kotu","kötü","evet","hayir","hayır",
  /* Vietnamese */
  "xin","chao","chào","cam","cảm","ơn","khong","không","toi","tôi","ban","bạn","va","và",
  "cua","của","duoc","được","rat","rất","nhieu","nhiều","mot","một","gi","gì","sao","nay",
  "này","vang","vâng","anh","chi","chị","em",
  /* Indonesian / Malay */
  "terima","kasih","tolong","salam","apa","kabar","tidak","saya","kamu","kami","kita",
  "mereka","bagaimana","kenapa","mengapa","dari","dan","atau","tapi","juga","sudah","belum",
  "sangat","banyak","sedikit","bagus","baik","buruk","iya","makan","minum",
  /* Filipino */
  "salamat","kumusta","mahal","ako","ikaw","siya","tayo","kayo","sila","hindi","opo","oo",
  "ano","bakit","paano","saan","kailan","mga","din","rin","lang","naman",
  /* Swahili */
  "asante","habari","jambo","karibu","ndiyo","hapana","kwa","nini","vipi","sana","kama",
  "lakini","mimi","wewe","yeye","sisi","nyinyi","wao"
];
const EN_WORDS = new Set(EN_RAW);
const FOREIGN_WORDS = new Set(FOREIGN_RAW.filter((w) => !EN_WORDS.has(w)));
function wordTokens(text) {
  return String(text).toLowerCase().normalize("NFC").replace(/[’‘`]/g, "'")
    .split(/[^\p{L}\p{N}']+/u).filter(Boolean);
}
function looksEnglish(text) {
  const toks = wordTokens(text);
  if (!toks.length) return true;
  let enHits = 0;
  let foreignHits = 0;
  for (const t of toks) {
    if (EN_WORDS.has(t)) enHits++;
    else if (FOREIGN_WORDS.has(t)) foreignHits++;
  }
  if (foreignHits > 0 && enHits < foreignHits * 3) return false;
  if (enHits > 0) return true;
  // Single ultra-short ASCII token (e.g. "ok", "hm", "yo") is not worth a call;
  // longer unknown Latin text (e.g. Romanized Hindi/Russian/etc.) still translates.
  return toks.length === 1 && toks[0].length <= 3 && /^[\x00-\x7F\s]*$/.test(String(text));
}

const _graphemeSeg = (typeof Intl !== "undefined" && Intl.Segmenter)
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;
function segmentGraphemes(s) {
  const str = String(s == null ? "" : s);
  if (!str) return [];
  if (_graphemeSeg) {
    try { return [..._graphemeSeg.segment(str)].map((x) => x.segment); } catch (e) {}
  }
  return Array.from(str);
}

/* Split a message into:
   - lead / trail: leading & trailing emoji (+ surrounding spaces) that never need
     to be sent to the translator and are re-attached verbatim after translation.
   - core: middle text with inline emojis, URLs, and @mentions replaced by stable
     numeric placeholders [[0]], [[1]], ... so translators never corrupt or drop them.
   - skip: true if no translatable letters remain (emoji-only, numbers, punctuation,
     pure URLs, pure @mentions, bare image links, etc.). */
function prepareTextForTranslation(raw) {
  const s = String(raw == null ? "" : raw);
  const trimmed = s.trim();
  if (!trimmed || isEmojiOnlyText(trimmed)) return { skip: true, raw: s };

  const gs = segmentGraphemes(s);
  let start = 0;
  let end = gs.length;

  // Peel leading emojis and whitespace, only keeping spaces attached to a leading emoji.
  let leadEnd = 0;
  while (start < end) {
    const g = gs[start];
    if (g.trim() === "") { start++; continue; }
    if (hasEmoji(g)) { start++; leadEnd = start; continue; }
    break;
  }
  // Include any spaces right after the last leading emoji so spacing is preserved.
  let lead = "";
  if (leadEnd > 0) {
    let sp = leadEnd;
    while (sp < end && gs[sp].trim() === "" && gs[sp] !== "\n") sp++;
    lead = gs.slice(0, sp).join("");
    start = sp;
  } else {
    start = 0;
    while (start < end && gs[start].trim() === "") start++;
  }

  // Peel trailing emojis and whitespace.
  let trailStart = end;
  let scan = end - 1;
  while (scan >= start) {
    const g = gs[scan];
    if (g.trim() === "") { scan--; continue; }
    if (hasEmoji(g)) { trailStart = scan; scan--; continue; }
    break;
  }
  let trail = "";
  if (trailStart < end) {
    let sp = trailStart - 1;
    while (sp >= start && gs[sp].trim() === "" && gs[sp] !== "\n") sp--;
    trail = gs.slice(sp + 1, end).join("");
    end = sp + 1;
  } else {
    while (end > start && gs[end - 1].trim() === "") end--;
  }

  const middle = gs.slice(start, end).join("");
  if (!middle.trim()) return { skip: true, raw: s };

  const tokens = [];
  const addToken = (val) => {
    const idx = tokens.length;
    tokens.push(val);
    return "[[" + idx + "]]";
  };

  // Protect URLs and @mentions first.
  let masked = middle.replace(/https?:\/\/[^\s<>]+|www\.[^\s<>]+/gi, (m) => addToken(m));
  masked = masked.replace(/(^|\s)(@[A-Za-z0-9_-]{2,24})(?=$|[\s.,!?;:)])/g, (all, pre, handle) => pre + addToken(handle));

  // Protect inline emoji runs so emojis stay in place and are never translated or stripped.
  const mgs = segmentGraphemes(masked);
  let core = "";
  let emojiBuf = "";
  for (let i = 0; i < mgs.length; i++) {
    const g = mgs[i];
    if (hasEmoji(g)) {
      emojiBuf += g;
    } else {
      if (emojiBuf) { core += addToken(emojiBuf); emojiBuf = ""; }
      core += g;
    }
  }
  if (emojiBuf) core += addToken(emojiBuf);

  const lettersOnly = core.replace(/\[\[\d+\]\]/g, " ").trim();
  // Skip if there are no letters in any script (pure numbers, symbols, URLs, mentions, emoticons).
  if (!lettersOnly || !/\p{L}/u.test(lettersOnly)) {
    return { skip: true, raw: s };
  }

  return { skip: false, raw: s, lead, trail, core: core.trim(), tokens, lettersOnly };
}

function restoreTranslatedText(prep, translatedCore) {
  let out = String(translatedCore || "").trim();
  if (!out) return prep.raw;
  const used = new Set();
  if (prep.tokens.length) {
    out = out.replace(/(?:\[\s*\[\s*(\d+)\s*\]\s*\]|【\s*(\d+)\s*】|［\s*［\s*(\d+)\s*］\s*］)/g, (m, a, b, c) => {
      const idx = parseInt(a != null ? a : (b != null ? b : c), 10);
      if (!Number.isNaN(idx) && idx >= 0 && idx < prep.tokens.length) {
        used.add(idx);
        return prep.tokens[idx];
      }
      return m;
    });
    // Safety net: never lose an emoji, URL, or @mention if an engine dropped its placeholder.
    const missing = [];
    for (let i = 0; i < prep.tokens.length; i++) {
      if (!used.has(i)) missing.push(prep.tokens[i]);
    }
    if (missing.length) out = out + " " + missing.join(" ");
  }
  out = out.replace(/[ \t]{2,}/g, " ").trim();
  const full = (prep.lead || "") + out + (prep.trail || "");
  return full.trim();
}

function normTransCompare(s) {
  return String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function alreadyInTargetLang(text) {
  if (!translateOn || !text || !String(text).trim()) return false;
  const lang = translateLang;
  const s = String(text);
  // Distinguish Ukrainian vs Russian accurately: only short-circuit on language-unique Cyrillic letters.
  if (lang === "uk") return /[іїєґІЇЄҐ]/.test(s) && !/[ыэъёЫЭЪЁ]/.test(s);
  if (lang === "ru") return /[ыэъёЫЭЪЁ]/.test(s) && !/[іїєґІЇЄҐ]/.test(s);
  if (lang === "zh") return /[\u4e00-\u9fff]/.test(s) && !/[\u3040-\u30ff\uac00-\ud7af]/.test(s);
  if (lang === "ja") return /[\u3040-\u30ff]/.test(s);
  if (lang === "ko") return /[\uac00-\ud7af]/.test(s);
  if (lang === "ar") return /[\u0600-\u06ff]/.test(s) && !/[پچژگٹڈڑںےھ]/.test(s);
  if (lang === "ur") return /[پچژگٹڈڑںےھ]/.test(s);
  if (lang === "th") return /[\u0e00-\u0e7f]/.test(s);
  if (lang === "hi") return /[\u0900-\u097f]/.test(s);
  if (lang === "bn") return /[\u0980-\u09ff]/.test(s);
  if (lang === "ta") return /[\u0b80-\u0bff]/.test(s);
  if (lang === "ml") return /[\u0d00-\u0d7f]/.test(s);
  if (lang === "he") return /[\u0590-\u05ff]/.test(s);
  if (lang === "en") return looksEnglish(s);
  return false;
}

const TRANS_CACHE_MAX = 600;
const transCache = new Map();
function transCacheGet(lang, core) {
  const key = lang + "\0" + core;
  if (!transCache.has(key)) return null;
  const val = transCache.get(key);
  // Refresh LRU order.
  transCache.delete(key);
  transCache.set(key, val);
  return val;
}
function transCacheSet(lang, core, val) {
  const key = lang + "\0" + core;
  if (transCache.has(key)) transCache.delete(key);
  transCache.set(key, val);
  if (transCache.size > TRANS_CACHE_MAX) {
    const oldest = transCache.keys().next().value;
    if (oldest !== undefined) transCache.delete(oldest);
  }
}

let translateGen = 0;

async function translateCoreBatch(cores, lang) {
  if (!cores.length) return { translations: [], sameLang: [] };
  if (root && typeof root.translateTexts === "function") {
    try {
      const res = await root.translateTexts(cores, lang);
      if (res && Array.isArray(res.translations) && res.translations.length === cores.length) {
        return {
          translations: res.translations,
          sameLang: Array.isArray(res.sameLang) ? res.sameLang : cores.map(() => false)
        };
      }
    } catch (e) {}
  }
  return { translations: cores.slice(), sameLang: cores.map(() => false) };
}

function removeTogFor(el) {
  const bubble = el.closest(".bubble");
  if (bubble) {
    const tog = bubble.querySelector(".transTog");
    if (tog) tog.remove();
    bubble.classList.remove("has-tog");
  }
  // A plain element outside a bubble (e.g. archive cards) has its toggle as a
  // sibling, so it is cleaned up here - otherwise a stale "Translating…" would
  // sit under the text forever.
  const sib = el.nextElementSibling;
  if (sib && sib.classList && sib.classList.contains("transTog")) sib.remove();
}
function setTransResult(el, tog, trans, orig, lang) {
  if (!trans || normTransCompare(trans) === normTransCompare(orig)) {
    removeTogFor(el);
    if (lang) el.dataset.tSkip = lang;
    return;
  }
  delete el.dataset.tSkip;
  el.dataset.tOrig = orig;
  el.dataset.tTrans = trans;
  el.innerHTML = linkifyHtml(trans);
  el.classList.add("translated");
  const t = tog || makeTog(el);
  if (t) { t.hidden = false; t.textContent = "Show original"; }
}
function makeTog(el) {
  removeTogFor(el);
  const tog = document.createElement("span");
  tog.className = "transTog";
  tog.hidden = false;
  tog.textContent = "Translating\u2026";
  const bubble = el.closest(".bubble");
  const ts = bubble ? bubble.querySelector(".tsrow") : null;
  if (ts) {
    ts.insertBefore(tog, ts.firstChild);
    bubble.classList.add("has-tog");
  } else el.after(tog);
  tog.addEventListener("click", () => {
    if (el.dataset.tTrans === undefined || el.dataset.tOrig === undefined) return;
    if (tog.textContent === "Show original") {
      el.innerHTML = linkifyHtml(el.dataset.tOrig);
      tog.textContent = "Show translated";
    } else {
      el.innerHTML = linkifyHtml(el.dataset.tTrans);
      tog.textContent = "Show original";
    }
  });
  return tog;
}

function origTextForEl(el) {
  const wrap = el.closest(".msg");
  const m = wrap ? msgByWrap.get(wrap) : null;
  if (m) {
    if (m.t === "img") return "";
    return String(m.text != null ? m.text : (el.textContent || "")).trim();
  }
  return String(el.textContent || "").trim();
}

async function translateElementsBatch(els) {
  const reqLang = translateLang;
  const reqGen = translateGen;
  if (!translateOn) return;

  const toFetch = [];
  for (const el of els) {
    if (!el || !el.isConnected) continue;
    if (el.closest(".imgBubble") || el.closest(".msg.out")) continue;
    if (el.dataset.tOrig !== undefined || el.dataset.tBusy !== undefined) continue;
    if (el.dataset.tSkip === reqLang) continue;

    const orig = origTextForEl(el);
    const prep = prepareTextForTranslation(orig);
    if (prep.skip || alreadyInTargetLang(prep.lettersOnly)) {
      removeTogFor(el);
      el.dataset.tSkip = reqLang;
      continue;
    }

    const cached = transCacheGet(reqLang, prep.core);
    if (cached) {
      if (cached.sameLang) {
        removeTogFor(el);
        el.dataset.tSkip = reqLang;
      } else {
        const finalText = restoreTranslatedText(prep, cached.trans);
        setTransResult(el, null, finalText, orig, reqLang);
      }
      continue;
    }

    toFetch.push({ el, orig, prep, tog: null });
  }

  if (!toFetch.length) return;

  for (const item of toFetch) {
    item.el.dataset.tBusy = "1";
    item.tog = makeTog(item.el);
  }

  const CHUNK = 12;
  try {
    for (let i = 0; i < toFetch.length; i += CHUNK) {
      if (!translateOn || translateGen !== reqGen || translateLang !== reqLang) {
        for (let k = i; k < toFetch.length; k++) removeTogFor(toFetch[k].el);
        return;
      }
      const chunk = toFetch.slice(i, i + CHUNK);
      const cores = chunk.map((x) => x.prep.core);
      const res = await translateCoreBatch(cores, reqLang);

      if (!translateOn || translateGen !== reqGen || translateLang !== reqLang) {
        for (const item of chunk) removeTogFor(item.el);
        return;
      }

      for (let j = 0; j < chunk.length; j++) {
        const item = chunk[j];
        const rawOut = String((res.translations && res.translations[j]) || "").trim();
        const isSame = !!(res.sameLang && res.sameLang[j]) || !rawOut || normTransCompare(rawOut) === normTransCompare(item.prep.core);
        if (isSame) {
          transCacheSet(reqLang, item.prep.core, { trans: item.prep.core, sameLang: true });
          removeTogFor(item.el);
          item.el.dataset.tSkip = reqLang;
        } else {
          transCacheSet(reqLang, item.prep.core, { trans: rawOut, sameLang: false });
          const finalText = restoreTranslatedText(item.prep, rawOut);
          setTransResult(item.el, item.tog, finalText, item.orig, reqLang);
        }
      }
    }
  } finally {
    for (const item of toFetch) delete item.el.dataset.tBusy;
  }
}

let translateLock = Promise.resolve();
function withTranslateLock(fn) {
  const p = translateLock.then(() => fn());
  translateLock = p.catch(() => {});
  return p;
}
const rtPending = new Set();
let rtTimer = null;
function scheduleRealtimeTranslation(el) {
  if (!translateOn || !el || el.closest(".imgBubble") || el.closest(".msg.out")) return;
  if (el.dataset.tOrig !== undefined || el.dataset.tBusy !== undefined) return;
  if (el.dataset.tSkip === translateLang) return;

  const orig = origTextForEl(el);
  const prep = prepareTextForTranslation(orig);
  if (prep.skip || alreadyInTargetLang(prep.lettersOnly)) {
    removeTogFor(el);
    el.dataset.tSkip = translateLang;
    return;
  }

  // Instant 0ms path if already cached.
  const cached = transCacheGet(translateLang, prep.core);
  if (cached) {
    if (cached.sameLang) {
      removeTogFor(el);
      el.dataset.tSkip = translateLang;
    } else {
      const finalText = restoreTranslatedText(prep, cached.trans);
      setTransResult(el, null, finalText, orig, translateLang);
    }
    return;
  }

  el.dataset.tBusy = "1";
  makeTog(el);
  rtPending.add(el);
  if (rtTimer) clearTimeout(rtTimer);
  rtTimer = setTimeout(() => { rtTimer = null; flushRealtimeTranslation(); }, 250);
}
async function flushRealtimeTranslation() {
  const els = [...rtPending];
  rtPending.clear();
  if (rtTimer) { clearTimeout(rtTimer); rtTimer = null; }
  if (!translateOn) {
    for (const el of els) { delete el.dataset.tBusy; removeTogFor(el); }
    return;
  }
  for (const el of els) delete el.dataset.tBusy;
  await withTranslateLock(() => translateElementsBatch(els));
}
function elInViewport(el) {
  const c = scrollCtnEl.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > c.top && r.top < c.bottom;
}
/* Translatable text elements only (never image bubbles or deleted-message chrome). */
const TRANS_SEL = ".btext:not(.delnoteText), .delOrigText, .asDelText";
/* What translation touches right now: visible incoming text bubbles in the active view. */
function translationTargets() {
  const roots = [];
  if (convo.mode === "dm") roots.push(dmMessagesEl);
  else if (convo.mode === "room") roots.push(roomMessagesEl);
  if (typeof adminSide !== "undefined" && adminSide && !adminSide.classList.contains("hide")) roots.push(adminSide);
  const out = [];
  for (const rootEl of roots) {
    if (!rootEl) continue;
    for (const el of rootEl.querySelectorAll(TRANS_SEL)) {
      if (el.closest(".imgBubble") || el.closest(".msg.out")) continue;
      if (el.dataset.tOrig !== undefined || el.dataset.tBusy !== undefined) continue;
      if (el.dataset.tSkip === translateLang) continue;
      if (rootEl === adminSide || elInViewport(el)) out.push(el);
    }
  }
  return out;
}

async function translateViewport() {
  if (!translateOn) return;
  await withTranslateLock(async () => {
    const targets = translationTargets();
    if (!targets.length) return;
    await translateElementsBatch(targets);
  });
}
function retranslateAll() {
  translateGen++;
  if (rtTimer) { clearTimeout(rtTimer); rtTimer = null; }
  rtPending.clear();
  for (const b of document.querySelectorAll(TRANS_SEL)) {
    if (b.closest(".msg.out")) continue;
    removeTogFor(b);
    b.classList.remove("translated");
    const orig = b.dataset.tOrig !== undefined ? b.dataset.tOrig : b.textContent;
    delete b.dataset.tOrig;
    delete b.dataset.tTrans;
    delete b.dataset.tBusy;
    delete b.dataset.tSkip;
    b.innerHTML = linkifyHtml(orig);
  }
  if (translateOn) translateViewport();
}
function restoreAllOriginal() {
  translateGen++;
  if (rtTimer) { clearTimeout(rtTimer); rtTimer = null; }
  rtPending.clear();
  for (const b of document.querySelectorAll(TRANS_SEL)) {
    removeTogFor(b);
    delete b.dataset.tBusy;
    delete b.dataset.tSkip;
    if (b.dataset.tOrig !== undefined) {
      b.innerHTML = linkifyHtml(b.dataset.tOrig);
      b.classList.remove("translated");
      delete b.dataset.tOrig;
      delete b.dataset.tTrans;
    }
  }
}

/* ---------- pinned message (admin + verified) ---------- */
let pinnedMsg = null;
const pinnedBar = document.getElementById("pinnedBar");
const pinFromEl = document.getElementById("pinFrom");
const pinPreviewEl = document.getElementById("pinPreview");
const pinUnpinBtn = document.getElementById("pinUnpinBtn");
function pinPreviewText(p) {
  if (!p) return "";
  if (p.text) return String(p.text).slice(0, 120);
  if (p.url) return "[photo]";
  return "";
}
function renderPinned(p) {
  pinnedMsg = p || null;
  if (!pinnedBar) return;
  if (!p) { pinnedBar.classList.add("hide"); return; }
  pinnedBar.classList.remove("hide");
  if (pinFromEl) pinFromEl.textContent = (p.from || "Pinned message") + (p.by ? " • pinned by " + p.by : "");
  if (pinPreviewEl) pinPreviewEl.textContent = pinPreviewText(p);
  const canUnpin = isAdmin() || verifiedSet.has(myName);
  if (pinUnpinBtn) pinUnpinBtn.style.display = canUnpin ? "" : "none";
}
if (pinnedBar) pinnedBar.addEventListener("click", (e) => {
  if (e.target && e.target.closest && e.target.closest("#pinUnpinBtn")) return;
  if (!pinnedMsg || !pinnedMsg.id) return;
  const n = findMsgDom(String(pinnedMsg.id || ""), pinnedMsg.from || null, pinnedMsg.ts != null ? Number(pinnedMsg.ts) : null);
  if (n) {
    n.scrollIntoView({ behavior: "smooth", block: "center" });
    n.classList.add("flash");
    setTimeout(() => n.classList.remove("flash"), 1200);
  }
});
if (pinUnpinBtn) pinUnpinBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  try {
    if (socket && socket.rpc && socket.rpc.unpinMessage) await socket.rpc.unpinMessage("");
    else if (socket) socket.send(JSON.stringify({ t: "unpin" }));
  } catch (err) {}
  renderPinned(null);
});
const _pinBtn = document.getElementById("actPinBtn");
if (_pinBtn) _pinBtn.addEventListener("click", async () => {
  const list = [...selItems.values()];
  const m = list.length === 1 ? list[0] : null;
  if (!m) return;
  const payload = { id: m.id || "", from: m.from || "", ts: m.ts != null ? Number(m.ts) : Date.now(), text: String(m.text || m.caption || "").slice(0, 300), url: String(m.url || "") };
  try {
    let r = "ok";
    if (socket && socket.rpc && socket.rpc.pinMessage) r = await socket.rpc.pinMessage(JSON.stringify(payload));
    else if (socket) { socket.send(JSON.stringify({ t: "pin", id: payload.id, from: payload.from, mts: payload.ts, text: payload.text, url: payload.url })); }
    else r = "no socket";
    if (r === "ok") { renderPinned(Object.assign({}, payload, { by: myName, at: Date.now() })); toast("Message pinned"); }
    else toast("Couldn't pin: " + r);
  } catch (err) {}
  endSelection();
});
async function loadPinned() {
  try {
    if (!socket || !socket.rpc || !socket.rpc.getPinned) return;
    const r = await socket.rpc.getPinned("");
    const p = JSON.parse(r || "null");
    renderPinned(p);
  } catch (err) {}
}
async function renderOnlineList() {
  try {
    if (!socket || !socket.rpc || !socket.rpc.getOnline) {
      onlineBody.textContent = "Connecting…";
      return;
    }
    const r = await socket.rpc.getOnline("");
    let list;
    try { list = JSON.parse(r); } catch (e) { list = null; }
    if (!list || !list.length) {
      onlineNames = new Set();
      onlineTitle.textContent = "0 online";
      onlineBody.textContent = "No one is online";
      return;
    }
    const online = list.filter((u) => u && u.online !== 0);
    onlineNames = new Set(online.map((u) => String(u.name || "")).filter(Boolean));
    const offline = list.length - online.length;
    onlineTitle.textContent = (online.length === 1 ? "1 online" : online.length + " online") + (offline ? " · " + offline + " offline" : "");
    onlineBody.textContent = "";
    for (const u of list) {
      const name = u.name;
      const row = el("div", "onlineUser");
      const av = el("div", "olAvatar");
      if (name === "admin") av.classList.add("adminAvatar");
      paintAvatar(av, name);
      av.addEventListener("click", (e) => {
        e.stopPropagation();
        const url = pfpFor(name);
        if (url) {
          openLightbox(url, { profileName: name });
        } else if (typeof openProfilePage === "function") {
          onlineModal.classList.add("hide");
          clearInterval(onlineTimer);
          openProfilePage(name);
        }
      });
      row.appendChild(av);
      const left = el("div", "olMain");
      const top = el("div", "olTop");
      top.appendChild(el("span", "olName", u.count > 1 && name !== "admin" ? name + " (" + u.count + ")" : name));
      if (name === "admin") top.appendChild(el("span", "olTag", "ADMIN"));
      else if (verifiedSet.has(name)) top.appendChild(verifiedBadgeEl());
      if (u.online === 0) {
        const off = el("span", "olBadge", "offline");
        off.style.background = "#eef1f4";
        off.style.color = "#90a4ae";
        top.appendChild(off);
      }
      left.appendChild(top);
      row.appendChild(left);
      // Tapping someone here opens a private chat (or their profile if tapping yourself / DM disabled).
      row.addEventListener("click", () => {
        onlineModal.classList.add("hide");
        clearInterval(onlineTimer);
        if (name === myName || !canDm(name)) {
          if (typeof openProfilePage === "function") openProfilePage(name);
        } else {
          openDm(name);
        }
      });
      onlineBody.appendChild(row);
    }
  } catch (e) {
    onlineBody.textContent = "couldn't load online list";
  }
}

function openOnlineList() {
  onlineTitle.textContent = "Online";
  onlineBody.textContent = "Loading…";
  onlineModal.classList.remove("hide");
  renderOnlineList();
  clearInterval(onlineTimer);
  onlineTimer = setInterval(renderOnlineList, 5000);
}
onlineCloseBtn.addEventListener("click", () => {
  onlineModal.classList.add("hide");
  clearInterval(onlineTimer);
});
onlineModal.addEventListener("click", (e) => {
  if (e.target === onlineModal) {
    onlineModal.classList.add("hide");
    clearInterval(onlineTimer);
  }
});
let onlineClickable = false;
function ensureOnlineClickable() {
  if (onlineClickable) return;
  onlineClickable = true;
  onlineSub.classList.add("adminOn");
  onlineSub.addEventListener("click", (e) => {
    e.stopPropagation();
    if (convo.mode === "dm" && convo.peer && typeof openProfilePage === "function") {
      openProfilePage(convo.peer);
    } else {
      openOnlineList();
    }
  });
}
ensureOnlineClickable();

/* ---------- reply / mention ---------- */
let replyToMsg = null;
let pendingImgBlob = null;
let pendingGifUrl = null;
let editingMsg = null;
let editDraftBackup = null;

function replySnippetParts(r) {
  if (r.t === "delnote") {
    const lbl = (r.by ? delNoteLabelText(r.by) : String(r.text || "").trim()) || delNoteLabelText(NSFW_BOT_NAME);
    return { label: lbl, thumb: null, isDelNote: true };
  }
  if (r.t === "img") return { label: String(r.text || "") || "Photo", thumb: r.url || null };
  if (r.t === "voice") return { label: "Voice message", thumb: null };
  return { label: String(r.text || "") || "Message", thumb: null };
}

function paintReplyQuoteEl(q, r, accent) {
  const color = accent || nameColor(r.from || "");
  setAccentVars(q, color);
  q.textContent = "";
  const name = el("div", "rqName");
  name.textContent = r.from || "";
  name.style.color = color;
  if (r.from === "admin") name.appendChild(adminBadgeEl());
  else if (isNsfwBotName(r.from)) name.appendChild(botBadgeEl());
  const txt = el("div", "rqText");
  const p = replySnippetParts(r);
  if (p.isDelNote) {
    txt.classList.add("rqDelnote");
    txt.innerHTML = DELNOTE_SVG + "<span></span>";
    const sp = txt.querySelector("span");
    if (sp) sp.textContent = p.label;
  } else if (p.thumb) {
    const t = document.createElement("img");
    t.src = p.thumb;
    t.className = "rqImg";
    t.alt = "";
    t.loading = "lazy";
    txt.appendChild(t);
    txt.appendChild(document.createTextNode(p.label));
  } else {
    txt.innerHTML = linkifyHtml(p.label);
  }
  q.appendChild(name);
  q.appendChild(txt);
}

function replyQuoteEl(r, accent) {
  const q = el("div", "replyQuote");
  paintReplyQuoteEl(q, r, accent);
  q.addEventListener("click", (e) => { e.stopPropagation(); scrollToMsgId(r); });
  return q;
}

function setReplyTo(m) {
  if (editingMsg) cancelEdit();
  const isDn = m.t === "delnote";
  replyToMsg = {
    id: String(m.id || ""),
    from: String(m.from || ""),
    t: m.t || "chat",
    by: isDn ? (m.by || "") : undefined,
    text: isDn ? delNoteLabelText(m.by) : (m.t === "chat" ? String(m.text || "") : (m.t === "img" ? String(m.caption || "") : "")),
    url: isDn ? "" : (m.url || ""),
    dur: m.dur || 0,
    size: m.size || 0,
    ts: Number(m.ts) || 0,
  };
  replyKvNote(replyToMsg);
  replyNameEl.textContent = replyToMsg.from;
  const rqAccent = nameColor(replyToMsg.from);
  replyNameEl.style.color = rqAccent;
  setAccentVars(replyQuoteBox, rqAccent);
  if (replyToMsg.from === "admin") replyNameEl.appendChild(adminBadgeEl());
  else if (isNsfwBotName(replyToMsg.from)) replyNameEl.appendChild(botBadgeEl());
  const p = replySnippetParts(replyToMsg);
  replySnippetEl.textContent = p.label;
  composeBar.classList.add("bar-open");
  replyBar.classList.remove("hide");
  msgInput.focus();
}

function clearReply() {
  replyToMsg = null;
  replyBar.classList.add("hide");
  composeBar.classList.remove("bar-open");
}

/* ---------- edit message ---------- */
var editingConvo = null;
function startEdit(m) {
  clearReply();
  editDraftBackup = msgInput.textContent;
  editingMsg = m;
  editingConvo = { mode: convo.mode, peer: convo.peer };
  editSnippet.textContent = m.t === "img" ? (m.caption || "Photo") : (m.text || "");
  composeBar.classList.add("bar-open");
  editBar.classList.remove("hide");
  msgInput.textContent = m.t === "img" ? (m.caption || "") : (m.text || "");
  sendBtn.innerHTML = SAVE_SVG;
  updateSendBtn();
  msgInput.focus();
  setCaretInInput(msgInput.textContent.length);
}

function cancelEdit() {
  editingMsg = null;
  editingConvo = null;
  editBar.classList.add("hide");
  composeBar.classList.remove("bar-open");
  msgInput.textContent = editDraftBackup || "";
  editDraftBackup = null;
  sendBtn.innerHTML = SEND_BTN_HTML;
  updateSendBtn();
}


editCloseBtn.addEventListener("click", cancelEdit);

function scrollToMsgId(ref) {
  if (!ref) return;
  const id = typeof ref === "object" ? String(ref.id || "") : String(ref);
  const resolvedId = typeof ref === "object" ? String(ref.resolvedId || "") : "";
  const from = typeof ref === "object" ? String(ref.from || "") : "";
  const ts = typeof ref === "object" ? (Number(ref.ts) || 0) : 0;
  let target = null;
  let bestDiff = Infinity;
  for (const n of messagesEl.children) {
    if (!n.dataset) continue;
    if ((id && n.dataset.id === id) || (resolvedId && n.dataset.id === resolvedId)) {
      target = n;
      break;
    }
    if (ts && n.dataset.ts) {
      const nTs = Number(n.dataset.ts) || 0;
      const diff = Math.abs(nTs - ts);
      const sameAuthor = !from || n.dataset.from === from || n.dataset.from === "Deleted Account" || from === "Deleted Account";
      if (sameAuthor && diff === 0) { target = n; bestDiff = 0; }
      else if (sameAuthor && diff <= 2000 && diff < bestDiff) { target = n; bestDiff = diff; }
    }
  }
  if (!target) return;
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  target.classList.add("flash");
  setTimeout(() => target.classList.remove("flash"), 1300);
}

function wireReply(wrap, bubble, m) {
  let startX = 0, startY = 0, swiping = false, claimed = false, dx = 0;
  wrap.addEventListener("touchstart", (e) => {
    if (selectionMode) return;
    const t0 = e.touches && e.touches[0];
    if (!t0) return;
    if (!isDesk() && (t0.clientX <= 44 || !(e.target && e.target.closest && e.target.closest(".bubble")))) return;
    startX = t0.clientX;
    startY = t0.clientY;
    swiping = true;
    claimed = false;
    dx = 0;
  }, { passive: true });
  wrap.addEventListener("touchmove", (e) => {
    if (!swiping) return;
    dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!claimed) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { swiping = false; return; }
      if (dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) claimed = true;
      else return;
    }
    e.preventDefault();
    wrap.style.transition = "none";
    wrap.style.transform = "translateX(" + Math.min(dx, 60) + "px)";
  }, { passive: false });
  wrap.addEventListener("touchend", () => {
    swiping = false;
    wrap.style.transition = "transform 0.18s ease-out";
    if (claimed && dx >= 52) setReplyTo(m);
    wrap.style.transform = "";
  });
  wrap.addEventListener("touchcancel", () => {
    swiping = false;
    wrap.style.transition = "transform 0.18s ease-out";
    wrap.style.transform = "";
  });
}

(function wireMobilePageSwipe() {
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let tracking = false;
  let claimed = false;
  let dir = ""; // "toPeople" | "toChat" | "folder"
  let inFolderArea = false;
  let startFolderIdx = 0;
  let lastDx = 0;

  function canSwipePage(target, x) {
    if (selectionMode) return "";
    if (!interactionReady()) return "";
    if (settingsPage && !settingsPage.classList.contains("hide") && !settingsPage.classList.contains("pageExiting")) return "";
    if (profilePage && !profilePage.classList.contains("hide") && !profilePage.classList.contains("pageExiting")) return "";
    if (adminSide && adminSide.classList.contains("open")) return "";
    if (lightbox && !lightbox.classList.contains("hide")) return "";
    if (target && target.closest && target.closest(".modal, #ctxMenu, #rxBar, #rxFullPicker, #emojiPanel, #gifPanel, #adminSide")) return "";
    const onFolderScroll = !!(target && target.closest && target.closest("#peopleScroll"));
    if (isDesk()) {
      return onFolderScroll ? "folder" : "";
    }
    if (convo.mode === "room" || convo.mode === "dm") {
      if (x > 44 && target && target.closest && target.closest(".bubble, #composeBar, #pinnedBar, #msgSearchBar")) return "";
      return "toPeople";
    }
    if (convo.mode === "people") {
      if (target && target.closest && target.closest("#chatFolders, #convoFilter, #bottomMenu")) return "";
      return onFolderScroll ? "peopleArea" : "toChat";
    }
    return "";
  }

  function clearInlineSwipeVars() {
    appHost.classList.remove("swipingPage");
    appHost.style.removeProperty("--people-tx");
    appHost.style.removeProperty("--chat-tx");
    appHost.style.removeProperty("--people-bt-tx");
    if (peopleListEl) peopleListEl.classList.remove("noAnim");
    if (cfIndicator) cfIndicator.classList.remove("noAnim");
  }

  function updateFolderIndicatorDrag(fractionalIdx) {
    if (!chatFoldersEl || !cfIndicator) return;
    const tabs = chatFoldersEl.querySelectorAll(".cfTab");
    if (!tabs || tabs.length < 3) return;
    const clamped = Math.max(0, Math.min(tabs.length - 1, fractionalIdx));
    const i0 = Math.floor(clamped);
    const i1 = Math.min(tabs.length - 1, i0 + 1);
    const t = clamped - i0;
    const tab0 = tabs[i0];
    const tab1 = tabs[i1];
    if (!tab0 || !tab1 || !tab0.offsetWidth) return;
    const left = tab0.offsetLeft + (tab1.offsetLeft - tab0.offsetLeft) * t;
    const width = tab0.offsetWidth + (tab1.offsetWidth - tab0.offsetWidth) * t;
    cfIndicator.classList.add("noAnim");
    cfIndicator.style.width = width.toFixed(1) + "px";
    cfIndicator.style.transform = "translateX(" + left.toFixed(1) + "px)";
    cfIndicator.style.opacity = "1";
  }

  appHost.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length !== 1) {
      tracking = false;
      return;
    }
    const t0 = e.touches[0];
    const modeDir = canSwipePage(e.target, t0.clientX);
    if (!modeDir) {
      tracking = false;
      return;
    }
    startX = t0.clientX;
    startY = t0.clientY;
    startTime = Date.now();
    tracking = true;
    claimed = false;
    dir = modeDir;
    inFolderArea = modeDir === "peopleArea" || modeDir === "folder";
    startFolderIdx = folderIndex(activeFolder);
    lastDx = 0;
  }, { passive: true });

  appHost.addEventListener("touchmove", (e) => {
    if (!tracking || !e.touches || !e.touches[0]) return;
    const t0 = e.touches[0];
    const dx = t0.clientX - startX;
    const dy = t0.clientY - startY;
    if (!claimed) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        tracking = false;
        return;
      }
      if (Math.abs(dx) <= 12 || Math.abs(dx) <= Math.abs(dy) * 1.2) {
        return;
      }
      if (dir === "toPeople" && dx > 12) {
        claimed = true;
        appHost.classList.add("swipingPage");
        renderPeopleList();
      } else if (dir === "toChat" && dx < -12) {
        claimed = true;
        appHost.classList.add("swipingPage");
      } else if (inFolderArea) {
        if (dx < 0 && startFolderIdx < FOLDER_ORDER.length - 1) {
          dir = "folder";
          claimed = true;
          if (peopleListEl) peopleListEl.classList.add("noAnim");
        } else if (dx > 0 && startFolderIdx > 0) {
          dir = "folder";
          claimed = true;
          if (peopleListEl) peopleListEl.classList.add("noAnim");
        } else if (dx < 0 && startFolderIdx === FOLDER_ORDER.length - 1 && !isDesk()) {
          dir = "toChat";
          claimed = true;
          appHost.classList.add("swipingPage");
        } else {
          tracking = false;
          return;
        }
      } else {
        return;
      }
    }
    if (e.cancelable) e.preventDefault();
    lastDx = dx;
    const vw = Math.max(1, appHost.clientWidth || window.innerWidth || 360);
    if (dir === "toPeople") {
      const clamped = Math.max(0, Math.min(vw, dx));
      const p = clamped / vw;
      appHost.style.setProperty("--chat-tx", (p * 100).toFixed(2) + "%");
      appHost.style.setProperty("--people-tx", ((p - 1) * 100).toFixed(2) + "%");
      appHost.style.setProperty("--people-bt-tx", ((p - 1) * vw).toFixed(1) + "px");
    } else if (dir === "toChat") {
      const clamped = Math.max(-vw, Math.min(0, dx));
      const p = (-clamped) / vw;
      appHost.style.setProperty("--people-tx", (-p * 100).toFixed(2) + "%");
      appHost.style.setProperty("--chat-tx", ((1 - p) * 100).toFixed(2) + "%");
      appHost.style.setProperty("--people-bt-tx", (-p * vw).toFixed(1) + "px");
    } else if (dir === "folder" && peopleListEl) {
      const pw = Math.max(1, peopleListEl.clientWidth || vw);
      const fracIdx = Math.max(0, Math.min(FOLDER_ORDER.length - 1, startFolderIdx - dx / pw));
      peopleListEl.style.setProperty("--folder-tx", (-fracIdx * 100).toFixed(2) + "%");
      updateFolderIndicatorDrag(fracIdx);
    }
  }, { passive: false });

  function finishSwipe(cancelled) {
    if (!tracking) return;
    const wasClaimed = claimed;
    const curDir = dir;
    const dx = lastDx;
    const elapsed = Math.max(1, Date.now() - startTime);
    tracking = false;
    claimed = false;
    if (!wasClaimed) return;
    const vw = Math.max(1, appHost.clientWidth || window.innerWidth || 360);
    const velocity = Math.abs(dx) / elapsed;
    clearInlineSwipeVars();
    if (curDir === "folder") {
      const pw = Math.max(1, (peopleListEl && peopleListEl.clientWidth) || vw);
      let nextIdx = startFolderIdx;
      if (!cancelled && (Math.abs(dx) > pw * 0.18 || (Math.abs(dx) > 24 && velocity > 0.3))) {
        nextIdx = dx < 0
          ? Math.min(FOLDER_ORDER.length - 1, startFolderIdx + 1)
          : Math.max(0, startFolderIdx - 1);
      }
      setActiveFolder(FOLDER_ORDER[nextIdx], true);
      return;
    }
    if (cancelled) return;
    if (curDir === "toPeople") {
      if (dx > vw * 0.22 || (dx > 28 && velocity > 0.35)) {
        openPeople();
      }
    } else if (curDir === "toChat") {
      if (-dx > vw * 0.22 || (-dx > 28 && velocity > 0.35)) {
        if (lastMobileChat.mode === "dm" && lastMobileChat.peer && canDm(lastMobileChat.peer)) {
          openDm(lastMobileChat.peer);
        } else {
          showRoom();
        }
      }
    }
  }

  appHost.addEventListener("touchend", () => finishSwipe(false));
  appHost.addEventListener("touchcancel", () => finishSwipe(true));
})();

replyCloseBtn.addEventListener("click", clearReply);
replyQuoteBox.addEventListener("click", () => scrollToMsgId(replyToMsg));

function addUploadPlaceholder(kind, payload) {
  const opts = payload || {};
  const host = opts.host || messagesEl;
  const wrap = el("div", "msg out");
  wrap.dataset.placeholder = "1";
  const bubble = el("div", "bubble uploadBubble");
  if (kind === "text") {
    bubble.classList.remove("uploadBubble");
    if (opts.replyTo) bubble.appendChild(replyQuoteEl(opts.replyTo, nameColor(opts.replyTo.from)));
    const text = el("div", "btext");
    text.textContent = opts.text || "";
    bubble.appendChild(text);
    try { syncEmojiClass(bubble, opts.text || ""); } catch (e) {}
    const ts = el("span", "tsrow");
    const time = el("span", "tsTime");
    time.textContent = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    ts.appendChild(time);
    const clock = el("span", "tsClock");
    clock.innerHTML = CLOCK_SVG;
    clock.title = "Sending";
    ts.appendChild(clock);
    bubble.appendChild(ts);
    try { applyAuthorOutline(bubble, myName); } catch (e) {}
    wrap.appendChild(bubble);
    stripEmptyHint(host);
    host.appendChild(wrap);
    if (host === messagesEl) scrollBottom(true);
    const tph = { wrap, host, kind: "text", ts: Number(opts.ts) || 0, done: false };
    uploadPlaceholders.push(tph);
    setTimeout(() => removeUploadPlaceholder(tph), 8000);
    return tph;
  }
  if (kind === "img") {
    const box = el("div", "uploadImgBox");
    box.appendChild(el("div", "spinner"));
    bubble.appendChild(box);
  } else if (kind === "voice") {
    const row = el("div", "uploadVoiceRow");
    const circle = el("div", "upPlaceholderCircle");
    circle.appendChild(el("div", "spinner"));
    const bars = el("div", "upBars");
    for (let i = 0; i < 18; i++) {
      const b = document.createElement("span");
      b.style.height = (6 + ((i * 53) % 16)) + "px";
      b.style.animationDelay = (i % 6) * 0.1 + "s";
      bars.appendChild(b);
    }
    row.appendChild(circle);
    row.appendChild(bars);
    bubble.appendChild(row);
  } else {
    if (opts.replyTo) bubble.appendChild(replyQuoteEl(opts.replyTo, nameColor(opts.replyTo.from)));
    const text = el("div", "btext");
    text.textContent = opts.text || "";
    bubble.appendChild(text);
  }
  const up = el("div", "upText");
  const spinner = el("div", "miniSpinner");
  up.appendChild(spinner);
  up.appendChild(document.createTextNode(kind === "text" ? "Sending…" : "Uploading…"));
  bubble.appendChild(up);
  wrap.appendChild(bubble);
  stripEmptyHint(host);
  host.appendChild(wrap);
  if (host === messagesEl) scrollBottom(true);
  const ph = { wrap, host, kind: kind || "text", ts: Number(opts.ts) || 0, done: false };
  uploadPlaceholders.push(ph);
  if (kind === "text") {
    setTimeout(() => removeUploadPlaceholder(ph), 8000);
  }
  return ph;
}

function removeUploadPlaceholder(ph) {
  if (!ph || ph.done) return;
  ph.done = true;
  const i = uploadPlaceholders.indexOf(ph);
  if (i !== -1) uploadPlaceholders.splice(i, 1);
  ph.wrap.remove();
}
function removeUploadPlaceholderForHost(host, msg) {
  // Prune detached placeholders (e.g., cleared by a windowed history jump)
  for (let i = uploadPlaceholders.length - 1; i >= 0; i--) {
    const p = uploadPlaceholders[i];
    if (!p || p.done || !p.wrap.parentNode) {
      if (p) p.done = true;
      uploadPlaceholders.splice(i, 1);
    }
  }
  const msgTs = msg && msg.ts ? Number(msg.ts) : 0;
  if (msgTs) {
    const exact = uploadPlaceholders.find((p) => !p.done && p.ts === msgTs);
    if (exact) { removeUploadPlaceholder(exact); return; }
  }
  const wantKind = msg ? (msg.t === "img" ? "img" : msg.t === "voice" ? "voice" : "text") : null;
  let ph = null;
  if (wantKind) {
    ph = uploadPlaceholders.find((p) => !p.done && (!host || !p.host || p.host === host) && p.kind === wantKind);
  }
  if (!ph) {
    ph = uploadPlaceholders.find((p) => !p.done && (!host || !p.host || p.host === host));
  }
  if (ph) removeUploadPlaceholder(ph);
}

async function downloadImage(url, name) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const ext = (blob.type || "").split("/")[1] || "jpg";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "chat-image-" + name + "." + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) {
    window.open(url, "_blank", "noopener");
  }
}



function refreshBanUI(name) {
  const banned = senderIsBanned(name);
  for (const host of msgContainers()) {
    for (const wrap of [...host.children]) {
      if (!wrap.classList.contains("msg")) continue;
      if (wrap.dataset.from !== name && !(banned && isDeletedName(wrap.dataset.from))) continue;
      const bubble = wrap.querySelector(".bubble");
      if (!bubble) continue;
      const sn = bubble.querySelector(".senderName");
      const chip = bubble.querySelector(".bannedChip");
      if (banned) {
        if (sn && !chip) sn.appendChild(el("span", "bannedChip", "banned"));
      } else if (chip) {
        chip.remove();
      }
    }
  }
}

function addAdminActionButtons() {
  titleEditBtn.classList.remove("hide");
  iconBtn.classList.remove("hide");
  ensureOnlineClickable();
  adminItem.classList.remove("hide");
  loadFakeUsers();
  // In a private chat the header buttons stay hidden, but the admin's own
  // reveal of them must not add more than the header shows anyway.
  applyHeader();
  for (const host of msgContainers()) {
    for (const wrap of [...host.children]) {
      if (!wrap.classList.contains("msg")) continue;
      const bubble = wrap.querySelector(".bubble");
      if (!bubble) continue;
      if (wrap.dataset.flagged === "1") bubble.classList.add("flagged");
    }
  }
}

const adminSide = document.getElementById("adminSide");
const adminItem = document.getElementById("adminItem");
const asCloseBtn = document.getElementById("asCloseBtn");
const asRefreshAllBtn = document.getElementById("asRefreshAllBtn");
const asLiveSub = document.getElementById("asLiveSub");
const asTabs = document.getElementById("asTabs");
const asDelTabCount = document.getElementById("asDelTabCount");

const asStatOnline = document.getElementById("asStatOnline");
const asStatVerified = document.getElementById("asStatVerified");
const asStatBanned = document.getElementById("asStatBanned");
const asStatDeleted = document.getElementById("asStatDeleted");

const asAnnounceInput = document.getElementById("asAnnounceInput");
const asAnnounceBtn = document.getElementById("asAnnounceBtn");
const asPinNoticeBtn = document.getElementById("asPinNoticeBtn");
const asRoomTitleInput = document.getElementById("asRoomTitleInput");
const asRoomTitleSaveBtn = document.getElementById("asRoomTitleSaveBtn");
const asRoomIconBtn = document.getElementById("asRoomIconBtn");
const asPinStatus = document.getElementById("asPinStatus");
const asUnpinBtn = document.getElementById("asUnpinBtn");
const asClearRoomBtn = document.getElementById("asClearRoomBtn");

const asModName = document.getElementById("asModName");
const asModVerifyBtn = document.getElementById("asModVerifyBtn");
const asModKickBtn = document.getElementById("asModKickBtn");
const asModBanBtn = document.getElementById("asModBanBtn");
const asModUnbanBtn = document.getElementById("asModUnbanBtn");
const asUserSearch = document.getElementById("asUserSearch");
const asUserChips = document.getElementById("asUserChips");
const asUserList = document.getElementById("asUserList");

const asDelList = document.getElementById("asDelList");
const asDelRefreshBtn = document.getElementById("asDelRefreshBtn");
const asDelExportBtn = document.getElementById("asDelExportBtn");
const asDelClearBtn = document.getElementById("asDelClearBtn");
const asDelSearch = document.getElementById("asDelSearch");
const asDelFilter = document.getElementById("asDelFilter");
const asDelMeta = document.getElementById("asDelMeta");

const asName = document.getElementById("asName");
const asFakeName = document.getElementById("asFakeName");
const asFakeCreateBtn = document.getElementById("asFakeCreateBtn");
const asFakeClearAllBtn = document.getElementById("asFakeClearAllBtn");
const asFakeList = document.getElementById("asFakeList");

let asActiveTab = "overview";
let asUserFilter = "all";
let asOnlineUsersCache = [];
let asDeletedCache = [];
let asDelBackfilled = false;
let asDelClearArmed = false;
let asDelClearTimer = null;
let asClearRoomArmed = false;
let asClearRoomTimer = null;
const fakeUsers = new Set();
let selectedFake = null;

function isSafeAdminMediaUrl(u) {
  const s = String(u || "").trim();
  return /^https?:\/\//i.test(s) || (s.startsWith("/") && !s.startsWith("//"));
}

function setAdminTab(tabName) {
  asActiveTab = tabName || "overview";
  if (asTabs) {
    for (const btn of asTabs.querySelectorAll(".asTab")) {
      const on = btn.dataset.astab === asActiveTab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    }
  }
  if (adminSide) {
    for (const pane of adminSide.querySelectorAll(".asPane")) {
      pane.classList.toggle("active", pane.dataset.aspane === asActiveTab);
    }
  }
  const bodyEl = document.getElementById("asBody");
  if (bodyEl) bodyEl.scrollTop = 0;
}

function setAdminUserFilter(filter) {
  asUserFilter = filter || "all";
  if (asUserChips) {
    for (const chip of asUserChips.querySelectorAll(".asChip")) {
      chip.classList.toggle("active", chip.dataset.asfilter === asUserFilter);
    }
  }
  renderAdminUsers();
}

function syncAdminOverview() {
  const onCount = asOnlineUsersCache.filter((u) => u && u.online !== 0).length;
  if (asStatOnline) asStatOnline.textContent = String(onCount);
  if (asStatVerified) asStatVerified.textContent = String(verifiedSet.size);
  if (asStatBanned) asStatBanned.textContent = String(bannedNames.size);
  if (asStatDeleted) asStatDeleted.textContent = String(asDeletedCache.length);
  if (asDelTabCount) {
    asDelTabCount.textContent = asDeletedCache.length > 99 ? "99+" : String(asDeletedCache.length);
    asDelTabCount.classList.toggle("hide", asDeletedCache.length === 0);
  }
  if (asLiveSub) {
    asLiveSub.textContent = onCount + " online · " + verifiedSet.size + " verified · " + bannedNames.size + " banned";
  }
  if (asRoomTitleInput && document.activeElement !== asRoomTitleInput) {
    asRoomTitleInput.value = chatTitle ? chatTitle.textContent.trim() : "";
  }
  if (asPinStatus && asUnpinBtn) {
    if (pinnedMsg && (pinnedMsg.text || pinnedMsg.url)) {
      const label = (pinnedMsg.from ? pinnedMsg.from + ": " : "") + pinPreviewText(pinnedMsg);
      asPinStatus.textContent = label;
      asUnpinBtn.classList.remove("hide");
    } else {
      asPinStatus.textContent = "No message pinned";
      asUnpinBtn.classList.add("hide");
    }
  }
}

async function loadAdminUsers() {
  if (!isAdmin() || !socket || socket.readyState !== 1) return;
  try {
    const [onRaw, verRaw, banRaw] = await Promise.all([
      socket.rpc.getOnline("").catch(() => "[]"),
      socket.rpc.getVerified("").catch(() => null),
      socket.rpc.getBanned("").catch(() => null)
    ]);
    try {
      const parsed = JSON.parse(onRaw || "[]");
      asOnlineUsersCache = Array.isArray(parsed) ? parsed : [];
    } catch (e) { asOnlineUsersCache = []; }
    if (verRaw != null) {
      try {
        const varr = JSON.parse(verRaw);
        if (Array.isArray(varr)) {
          verifiedSet.clear();
          for (const n of varr) verifiedSet.add(n);
          refreshVerifiedUI();
        }
      } catch (e) {}
    }
    if (banRaw != null) {
      try {
        const barr = JSON.parse(banRaw);
        if (Array.isArray(barr)) {
          bannedNames.clear();
          for (const n of barr) bannedNames.add(n);
        }
      } catch (e) {}
    }
  } catch (e) {}
  syncAdminOverview();
  renderAdminUsers();
}

function renderAdminUsers() {
  if (!asUserList) return;
  const q = asUserSearch ? asUserSearch.value.trim().toLowerCase() : "";
  const map = new Map();
  const upsert = (name) => {
    const clean = String(name || "").trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    let entry = map.get(key);
    if (!entry) {
      entry = { name: clean, online: false, verified: false, banned: false, fake: false, isAdminUser: clean.toLowerCase() === "admin" };
      map.set(key, entry);
    }
    return entry;
  };
  for (const u of asOnlineUsersCache) {
    if (!u || !u.name) continue;
    const e = upsert(u.name);
    if (e && u.online !== 0) e.online = true;
  }
  for (const n of verifiedSet) {
    const e = upsert(n);
    if (e) e.verified = true;
  }
  for (const n of bannedNames) {
    const e = upsert(n);
    if (e) e.banned = true;
  }
  for (const n of fakeUsers) {
    const e = upsert(n);
    if (e) e.fake = true;
  }
  let list = [...map.values()];
  if (asUserFilter === "online") list = list.filter((u) => u.online);
  else if (asUserFilter === "verified") list = list.filter((u) => u.verified);
  else if (asUserFilter === "banned") list = list.filter((u) => u.banned);
  if (q) list = list.filter((u) => u.name.toLowerCase().includes(q));

  list.sort((a, b) => {
    if (a.isAdminUser !== b.isAdminUser) return a.isAdminUser ? -1 : 1;
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (a.banned !== b.banned) return a.banned ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  asUserList.textContent = "";
  if (!list.length) {
    asUserList.appendChild(el("div", "asEmpty", q ? "No users match \"" + q + "\"" : "No users in this view."));
    return;
  }
  for (const u of list) {
    const row = el("div", "asUserItem");
    const av = el("span", "asAvatar" + (u.isAdminUser ? " adminAvatar" : ""));
    paintAvatar(av, u.name);
    av.removeAttribute("title");
    if (u.online && !u.banned) av.appendChild(el("span", "asOnlineDot"));
    row.appendChild(av);

    const main = el("div", "asUserMain");
    const top = el("div", "asUserTop");
    top.appendChild(el("span", "asUserName", u.name));
    if (u.isAdminUser) top.appendChild(adminBadgeEl());
    else if (u.verified) top.appendChild(verifiedBadgeEl());
    main.appendChild(top);

    const metaParts = [];
    if (u.isAdminUser) metaParts.push("Admin");
    if (u.banned) metaParts.push("Banned");
    else metaParts.push(u.online ? "Online" : "Offline");
    if (u.verified && !u.isAdminUser) metaParts.push("Verified");
    if (u.fake) metaParts.push("Simulated");
    const metaEl = el("div", "asUserMeta" + (u.banned ? " isBanned" : u.online ? " isOnline" : ""), metaParts.join(" · "));
    main.appendChild(metaEl);

    if (!u.fake && typeof openProfilePage === "function") {
      const openProf = () => {
        adminSide.classList.add("hide");
        openProfilePage(u.name);
      };
      av.classList.add("asTap");
      main.classList.add("asTap");
      av.addEventListener("click", openProf);
      main.addEventListener("click", openProf);
    }
    row.appendChild(main);

    if (!u.isAdminUser) {
      const acts = el("div", "asUserActs");
      if (!u.banned && !u.fake) {
        const dmBtn = el("button", "asTextAct", "Message");
        dmBtn.type = "button";
        dmBtn.addEventListener("click", () => {
          adminSide.classList.add("hide");
          openDm(u.name);
        });
        acts.appendChild(dmBtn);
      }
      if (!u.banned) {
        const verBtn = el("button", "asTextAct" + (u.verified ? " muted" : ""), u.verified ? "Unverify" : "Verify");
        verBtn.type = "button";
        verBtn.addEventListener("click", async () => {
          if (!socket || socket.readyState !== 1) return;
          verBtn.disabled = true;
          try {
            const r = await (u.verified ? socket.rpc.unverifyUser : socket.rpc.verifyUser)(JSON.stringify({ name: u.name }));
            if (r === "ok" || r === "already") {
              if (u.verified) verifiedSet.delete(u.name);
              else verifiedSet.add(u.name);
              refreshVerifiedUI();
              toast(u.verified ? "Removed verification from " + u.name : "Verified " + u.name);
              await loadAdminUsers();
            } else {
              toast("Action failed: " + r);
            }
          } catch (e) {}
          verBtn.disabled = false;
        });
        acts.appendChild(verBtn);
      }
      if (!u.banned && u.online) {
        const kickBtn = el("button", "asTextAct", "Kick");
        kickBtn.type = "button";
        kickBtn.addEventListener("click", async () => {
          if (!socket || socket.readyState !== 1) return;
          kickBtn.disabled = true;
          try {
            await kickPerson(u.name);
            await loadAdminUsers();
          } catch (e) {}
          kickBtn.disabled = false;
        });
        acts.appendChild(kickBtn);
      }
      if (!u.verified) {
        const banBtn = el("button", "asTextAct " + (u.banned ? "" : "danger"), u.banned ? "Unban" : "Ban");
        banBtn.type = "button";
        banBtn.addEventListener("click", async () => {
          if (!socket || socket.readyState !== 1) return;
          banBtn.disabled = true;
          try {
            const r = await (u.banned ? socket.rpc.unbanUser : socket.rpc.banUser)(JSON.stringify({ name: u.name }));
            if (r === "ok" || r === "already banned") {
              if (u.banned) {
                bannedNames.delete(u.name);
              } else {
                bannedNames.add(u.name);
                fakeUsers.delete(u.name);
                applyRename(u.name, "Deleted Account", "");
              }
              toast(u.banned ? "Unbanned " + u.name : "Banned " + u.name);
              refreshFakeList();
              await loadAdminUsers();
            } else {
              toast("Action failed: " + r);
            }
          } catch (e) {}
          banBtn.disabled = false;
        });
        acts.appendChild(banBtn);
      }
      row.appendChild(acts);
    }
    asUserList.appendChild(row);
  }
}

async function refreshAdminPanelAll() {
  if (!isAdmin()) return;
  if (asRefreshAllBtn) asRefreshAllBtn.classList.add("spinning");
  try {
    await Promise.all([
      loadAdminUsers(),
      loadFakeUsers(),
      loadDeletedMessages(),
      loadPinned()
    ]);
    syncAdminOverview();
  } finally {
    if (asRefreshAllBtn) asRefreshAllBtn.classList.remove("spinning");
  }
}

function openAdminPanel() {
  if (!isAdmin()) return;
  adminSide.classList.remove("hide");
  if (asName && !asName.value.trim()) asName.value = myName;
  syncAdminOverview();
  refreshAdminPanelAll();
}

adminItem.addEventListener("click", () => {
  menuPop.classList.add("hide");
  openAdminPanel();
});
asCloseBtn.addEventListener("click", () => adminSide.classList.add("hide"));
adminSide.addEventListener("click", (e) => { if (e.target === adminSide) adminSide.classList.add("hide"); });
if (asRefreshAllBtn) asRefreshAllBtn.addEventListener("click", () => refreshAdminPanelAll());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && adminSide && !adminSide.classList.contains("hide")) {
    adminSide.classList.add("hide");
  }
});

if (asTabs) {
  asTabs.addEventListener("click", (e) => {
    const tab = e.target && e.target.closest ? e.target.closest(".asTab") : null;
    if (!tab || !tab.dataset.astab) return;
    setAdminTab(tab.dataset.astab);
  });
}
if (adminSide) {
  adminSide.addEventListener("click", (e) => {
    const stat = e.target && e.target.closest ? e.target.closest(".asStatCard") : null;
    if (!stat || !stat.dataset.asjump) return;
    const parts = stat.dataset.asjump.split(":");
    setAdminTab(parts[0]);
    if (parts[0] === "users" && parts[1]) setAdminUserFilter(parts[1]);
  });
}

/* ---------- admin overview: announcements & room controls ---------- */
if (asAnnounceBtn) {
  asAnnounceBtn.addEventListener("click", () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) { toast("Not connected"); return; }
    const txt = asAnnounceInput ? asAnnounceInput.value.trim().slice(0, 240) : "";
    if (!txt) { toast("Write an announcement first"); return; }
    socket.send(JSON.stringify({ t: "sysmsg", text: txt, ts: Date.now() }));
    asAnnounceInput.value = "";
    toast("Announcement sent to room");
  });
}
if (asPinNoticeBtn) {
  asPinNoticeBtn.addEventListener("click", async () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) { toast("Not connected"); return; }
    const txt = asAnnounceInput ? asAnnounceInput.value.trim().slice(0, 240) : "";
    if (!txt) { toast("Write an announcement to pin"); return; }
    const payload = { id: "notice-" + Date.now(), from: "Announcement", ts: Date.now(), text: txt, url: "" };
    try {
      let r = "ok";
      if (socket.rpc && socket.rpc.pinMessage) r = await socket.rpc.pinMessage(JSON.stringify(payload));
      else socket.send(JSON.stringify({ t: "pin", id: payload.id, from: payload.from, mts: payload.ts, text: payload.text, url: "" }));
      if (r === "ok") {
        renderPinned(Object.assign({}, payload, { by: myName, at: Date.now() }));
        asAnnounceInput.value = "";
        syncAdminOverview();
        toast("Announcement pinned to room");
      } else {
        toast("Couldn't pin: " + r);
      }
    } catch (e) {}
  });
}
if (asAnnounceInput) {
  asAnnounceInput.addEventListener("keydown", (e) => { if (e.key === "Enter" && asAnnounceBtn) asAnnounceBtn.click(); });
}

if (asRoomTitleSaveBtn) {
  asRoomTitleSaveBtn.addEventListener("click", async () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) { toast("Not connected"); return; }
    const v = asRoomTitleInput ? asRoomTitleInput.value.trim().slice(0, 60) : "";
    if (!v) { toast("Enter a room title"); return; }
    try {
      const r = await socket.rpc.setTitle(v);
      if (r === "ok") {
        setRoomTitle(v);
        toast("Room title updated");
      } else {
        toast("Couldn't change title: " + r);
      }
    } catch (e) {}
  });
}
if (asRoomTitleInput) {
  asRoomTitleInput.addEventListener("keydown", (e) => { if (e.key === "Enter" && asRoomTitleSaveBtn) asRoomTitleSaveBtn.click(); });
}
if (asRoomIconBtn) {
  asRoomIconBtn.addEventListener("click", () => {
    adminSide.classList.add("hide");
    iconModal.classList.remove("hide");
  });
}
if (asUnpinBtn) {
  asUnpinBtn.addEventListener("click", async () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) return;
    try {
      if (socket.rpc && socket.rpc.unpinMessage) await socket.rpc.unpinMessage("");
      else socket.send(JSON.stringify({ t: "unpin" }));
      renderPinned(null);
      syncAdminOverview();
      toast("Pinned message removed");
    } catch (e) {}
  });
}
if (asClearRoomBtn) {
  const clearLbl = document.getElementById("asClearRoomLabel");
  asClearRoomBtn.addEventListener("click", async () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) { toast("Not connected"); return; }
    if (!asClearRoomArmed) {
      asClearRoomArmed = true;
      if (clearLbl) clearLbl.textContent = "Tap again to clear room chat";
      else asClearRoomBtn.textContent = "Tap again to clear room chat";
      clearTimeout(asClearRoomTimer);
      asClearRoomTimer = setTimeout(() => {
        asClearRoomArmed = false;
        if (clearLbl) clearLbl.textContent = "Clear room chat";
        else asClearRoomBtn.textContent = "Clear room chat";
      }, 4000);
      return;
    }
    asClearRoomArmed = false;
    clearTimeout(asClearRoomTimer);
    if (clearLbl) clearLbl.textContent = "Clear room chat";
    else asClearRoomBtn.textContent = "Clear room chat";
    try {
      const r = await socket.rpc.clearAll("");
      if (r === "ok") toast("Room chat history cleared for everyone");
      else toast("Clear failed: " + r);
    } catch (e) {}
  });
}

/* ---------- admin users: quick moderation & search ---------- */
async function runQuickMod(action) {
  if (!isAdmin() || !socket || socket.readyState !== 1) { toast("Not connected"); return; }
  const target = asModName ? asModName.value.trim().slice(0, 20) : "";
  if (!target) { toast("Enter a username"); return; }
  if (/^admin$/i.test(target)) { toast("Can't modify the admin account"); return; }
  try {
    let r = "";
    if (action === "verify") {
      r = await socket.rpc.verifyUser(JSON.stringify({ name: target }));
      if (r === "ok" || r === "already") {
        verifiedSet.add(target);
        refreshVerifiedUI();
        toast(r === "already" ? target + " is already verified" : "Verified " + target);
        asModName.value = "";
        await loadAdminUsers();
      } else toast("Failed: " + r);
    } else if (action === "kick") {
      r = await socket.rpc.kickUser(JSON.stringify({ name: target }));
      if (r === "ok") {
        applyKickedUserLocal(target);
        toast("Kicked " + target);
        asModName.value = "";
        await loadAdminUsers();
      } else toast("Failed: " + r);
    } else if (action === "ban") {
      r = await socket.rpc.banUser(JSON.stringify({ name: target }));
      if (r === "ok" || r === "already banned") {
        bannedNames.add(target);
        fakeUsers.delete(target);
        applyRename(target, "Deleted Account", "");
        toast(r === "already banned" ? target + " is already banned" : "Banned " + target);
        asModName.value = "";
        refreshFakeList();
        await loadAdminUsers();
      } else toast("Failed: " + r);
    } else if (action === "unban") {
      r = await socket.rpc.unbanUser(JSON.stringify({ name: target }));
      if (r === "ok") {
        bannedNames.delete(target);
        toast("Unbanned " + target);
        asModName.value = "";
        await loadAdminUsers();
      } else toast("Failed: " + r);
    }
  } catch (e) {}
}
if (asModVerifyBtn) asModVerifyBtn.addEventListener("click", () => runQuickMod("verify"));
if (asModKickBtn) asModKickBtn.addEventListener("click", () => runQuickMod("kick"));
if (asModBanBtn) asModBanBtn.addEventListener("click", () => runQuickMod("ban"));
if (asModUnbanBtn) asModUnbanBtn.addEventListener("click", () => runQuickMod("unban"));
if (asUserSearch) asUserSearch.addEventListener("input", () => renderAdminUsers());
if (asUserChips) {
  asUserChips.addEventListener("click", (e) => {
    const chip = e.target && e.target.closest ? e.target.closest(".asChip") : null;
    if (!chip || !chip.dataset.asfilter) return;
    setAdminUserFilter(chip.dataset.asfilter);
  });
}

/* ---------- admin: deleted-message archive ---------- */
function delRecKind(rec) {
  return rec.t === "img" ? "photo" : rec.t === "voice" ? "voice" : "text";
}
function buildDeletedRow(rec) {
  const row = el("div", "asDelItem");
  const head = el("div", "asDelHead");
  const senderName = String(rec.from || "unknown");
  const av = el("span", "asAvatar" + (senderName.toLowerCase() === "admin" ? " adminAvatar" : ""));
  paintAvatar(av, senderName);
  av.removeAttribute("title");
  head.appendChild(av);

  const info = el("div", "asDelHeadInfo");
  const topRow = el("div", "asDelTopRow");
  topRow.appendChild(el("span", "asDelWho", senderName));
  topRow.appendChild(el("span", "asDelKind", "· " + delRecKind(rec)));
  topRow.appendChild(el("span", "asDelWhen", fmtTimeShort(rec.ts || rec.at)));
  info.appendChild(topRow);
  const by = el("div", "asDelBy");
  by.textContent = rec.self
    ? "Unsent by " + senderName
    : "Deleted by " + (rec.by || "moderator");
  info.appendChild(by);
  head.appendChild(info);
  row.appendChild(head);

  const body = el("div", "asDelBody");
  const safeUrl = isSafeAdminMediaUrl(rec.url) ? rec.url : "";
  if (rec.t === "img" && safeUrl) {
    const im = el("img", "asDelImg");
    im.src = safeUrl;
    im.loading = "lazy";
    im.referrerPolicy = "no-referrer";
    im.alt = "";
    im.addEventListener("click", () => openLightbox(safeUrl));
    body.appendChild(im);
    if (rec.caption) body.appendChild(el("div", "asDelText", rec.caption));
  } else if (rec.t === "voice" && safeUrl) {
    const au = el("audio", "asDelAudio");
    au.src = safeUrl;
    au.controls = true;
    au.preload = "none";
    body.appendChild(au);
  } else if (rec.text) {
    body.appendChild(el("div", "asDelText", rec.text));
  } else {
    body.appendChild(el("div", "asDelText asDelMissing", "(content unavailable)"));
  }
  row.appendChild(body);

  const foot = el("div", "asDelFoot");
  const copyVal = String(rec.text || rec.caption || "");
  if (copyVal) {
    const copyB = el("button", "asTextAct muted", "Copy");
    copyB.type = "button";
    copyB.addEventListener("click", () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(copyVal).then(() => toast("Copied")).catch(() => copyFallback(copyVal));
      } else {
        copyFallback(copyVal);
      }
    });
    foot.appendChild(copyB);
  }
  if (senderName && senderName !== "unknown" && senderName.toLowerCase() !== "admin" && !isDeletedName(senderName)) {
    const isB = bannedNames.has(senderName);
    const modB = el("button", "asTextAct" + (isB ? "" : " danger"), isB ? "Unban" : "Ban user");
    modB.type = "button";
    modB.addEventListener("click", async () => {
      if (!socket || socket.readyState !== 1) return;
      modB.disabled = true;
      try {
        const r = await (isB ? socket.rpc.unbanUser : socket.rpc.banUser)(JSON.stringify({ name: senderName }));
        if (r === "ok" || r === "already banned") {
          if (isB) {
            bannedNames.delete(senderName);
          } else {
            bannedNames.add(senderName);
            fakeUsers.delete(senderName);
            applyRename(senderName, "Deleted Account", "");
          }
          toast(isB ? "Unbanned " + senderName : "Banned " + senderName);
          renderDeletedArchive();
          refreshFakeList();
          loadAdminUsers();
        }
      } catch (e) {}
      modB.disabled = false;
    });
    foot.appendChild(modB);
  }
  if (foot.childNodes.length) row.appendChild(foot);
  return row;
}

function renderDeletedArchive() {
  if (!asDelList) return;
  const q = asDelSearch ? asDelSearch.value.trim().toLowerCase() : "";
  const flt = asDelFilter ? asDelFilter.value : "all";
  let list = asDeletedCache;
  if (flt === "chat") list = list.filter((r) => !r.t || r.t === "chat");
  else if (flt === "img") list = list.filter((r) => r.t === "img");
  else if (flt === "voice") list = list.filter((r) => r.t === "voice");
  else if (flt === "self") list = list.filter((r) => !!r.self);
  else if (flt === "mod") list = list.filter((r) => !r.self);
  if (q) {
    list = list.filter((r) => {
      const who = String(r.from || "").toLowerCase();
      const txt = String(r.text || r.caption || "").toLowerCase();
      const by = String(r.by || "").toLowerCase();
      return who.includes(q) || txt.includes(q) || by.includes(q);
    });
  }
  if (asDelMeta) {
    asDelMeta.textContent = list.length === asDeletedCache.length
      ? asDeletedCache.length + (asDeletedCache.length === 1 ? " message" : " messages")
      : list.length + " of " + asDeletedCache.length + " messages";
  }
  asDelList.textContent = "";
  if (!list.length) {
    asDelList.appendChild(el("div", "asEmpty", asDeletedCache.length ? "No matching deleted messages." : "No deleted messages recorded yet."));
    return;
  }
  const shown = list.slice(0, 150);
  for (const rec of shown) asDelList.appendChild(buildDeletedRow(rec));
}

async function importOldDeleted() {
  let rows = [];
  try {
    rows = await sbFetchRows(SB_URL + "/rest/v1/messages?select=ts,sender,type,text,url,dur,size&type=eq.delnote&order=ts.desc&limit=200");
  } catch (e) { return; }
  const out = [];
  for (const row of rows) {
    const raw = row && row.text ? String(row.text) : "";
    if (raw.indexOf("__deln__") !== 0) continue;
    let p = null;
    try { p = JSON.parse(raw.slice(8)); } catch (e) { continue; }
    const orig = (p && typeof p === "object" && ("o" in p || "b" in p)) ? (p.o || {}) : (p || {});
    const realFrom = (p && typeof p === "object" && p.f) ? String(p.f) : row.sender;
    const rec = {
      ts: Number(row.ts) || 0,
      from: realFrom,
      t: (orig && orig.t) || "chat",
      text: (orig && orig.text) || "",
      url: (orig && orig.url) || "",
      caption: (orig && orig.caption) || "",
      dur: (orig && orig.dur) || 0,
      size: (orig && orig.size) || 0
    };
    if (p && typeof p === "object" && p.b) rec.by = String(p.b);
    out.push(rec);
  }
  if (!out.length) return;
  try { await socket.rpc.importDeleted(JSON.stringify(out)); } catch (e) {}
}

async function loadDeletedMessages() {
  if (!asDelList || !isAdmin()) return;
  if (!socket || socket.readyState !== 1) {
    asDelList.textContent = "";
    asDelList.appendChild(el("div", "asEmpty", "Not connected."));
    return;
  }
  await importOldDeleted();
  let arr = [];
  try { arr = JSON.parse(await socket.rpc.getDeleted("")); } catch (e) { arr = []; }
  asDeletedCache = Array.isArray(arr) ? arr : [];
  syncAdminOverview();
  renderDeletedArchive();
}

if (asDelSearch) asDelSearch.addEventListener("input", () => renderDeletedArchive());
if (asDelFilter) asDelFilter.addEventListener("change", () => renderDeletedArchive());
if (asDelRefreshBtn) asDelRefreshBtn.addEventListener("click", () => loadDeletedMessages());
if (asDelExportBtn) {
  asDelExportBtn.addEventListener("click", () => {
    if (!asDeletedCache.length) { toast("Archive is empty"); return; }
    try {
      const blob = new Blob([JSON.stringify(asDeletedCache, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "deleted-messages-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Archive exported");
    } catch (e) {
      toast("Couldn't export archive");
    }
  });
}
if (asDelClearBtn) {
  asDelClearBtn.addEventListener("click", async () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) { toast("Not connected"); return; }
    if (!asDelClearArmed) {
      asDelClearArmed = true;
      asDelClearBtn.textContent = "Confirm clear";
      clearTimeout(asDelClearTimer);
      asDelClearTimer = setTimeout(() => { asDelClearArmed = false; asDelClearBtn.textContent = "Clear"; }, 4000);
      return;
    }
    asDelClearArmed = false;
    clearTimeout(asDelClearTimer);
    asDelClearBtn.textContent = "Clear";
    try { await socket.rpc.clearDeleted(""); toast("Deleted-message archive erased"); } catch (e) {}
    loadDeletedMessages();
  });
}

/* ---------- simulator: fake presence & fake users ---------- */
function sendFakeSys(suffix) {
  if (!socket || socket.readyState !== 1) { toast("Not connected yet"); return; }
  const name = (asName.value || "").trim().slice(0, 20) || myName;
  socket.send(JSON.stringify({ t: "sysmsg", text: name + suffix, presence: suffix.trim() === "joined" ? "join" : "left", ts: Date.now() }));
  toast("Sent \"" + name + suffix + "\"");
}
document.getElementById("asJoinBtn").addEventListener("click", () => sendFakeSys(" joined"));
document.getElementById("asLeftBtn").addEventListener("click", () => sendFakeSys(" left"));

var adminImpBar = document.getElementById("adminImpBar");
var adminImpName = document.getElementById("adminImpName");
var adminImpBackBtn = document.getElementById("adminImpBackBtn");

function syncAdminImpBar() {
  if (!adminImpBar) return;
  const active = !!(adminImpersonating && myName && myName !== "admin");
  adminImpBar.classList.toggle("hide", !active);
  if (active && adminImpName) adminImpName.textContent = myName;
}

async function loginAsFakeUser(name) {
  if (!isAdmin() || !socket || socket.readyState !== 1) return;
  const target = String(name || "").trim().slice(0, 20);
  if (!target) return;
  try {
    const r = socket.rpc && socket.rpc.loginAsFake
      ? await socket.rpc.loginAsFake(JSON.stringify({ name: target }))
      : "error";
    if (r !== "ok") {
      toast("Couldn't switch to " + target);
      return;
    }
    adminImpersonating = true;
    myName = target;
    savedNickApplied = true;
    joinedOnce = true;
    reclassifyOwnership();
    updateGate();
    applyHeader();
    syncAdminImpBar();
    refreshFakeList();
    if (typeof syncProfilePage === "function") syncProfilePage();
    if (typeof syncSettingsPage === "function") syncSettingsPage();
    if (typeof syncBottomMenu === "function") syncBottomMenu();
    if (typeof closeAdminPanel === "function") closeAdminPanel();
    else adminSide.classList.add("hide");
    toast("Now logged in as " + target + " (admin session preserved)");
  } catch (e) {
    toast("Couldn't switch user");
  }
}

async function returnToAdminSession() {
  if (!socket || socket.readyState !== 1) {
    adminImpersonating = false;
    myName = "admin";
    syncAdminImpBar();
    return;
  }
  try {
    if (socket.rpc && socket.rpc.returnToAdmin) {
      await socket.rpc.returnToAdmin("");
    }
  } catch (e) {}
  adminImpersonating = false;
  myName = "admin";
  savedNick = "admin";
  savedNickApplied = true;
  joinedOnce = true;
  bannedModal.classList.add("hide");
  addAdminActionButtons();
  reclassifyOwnership();
  updateGate();
  applyHeader();
  syncAdminImpBar();
  refreshFakeList();
  if (typeof syncProfilePage === "function") syncProfilePage();
  if (typeof syncSettingsPage === "function") syncSettingsPage();
  if (typeof syncBottomMenu === "function") syncBottomMenu();
  toast("Returned to Admin");
}

if (adminImpBackBtn) {
  adminImpBackBtn.addEventListener("click", () => returnToAdminSession());
}

function refreshFakeList() {
  asFakeList.textContent = "";
  if (asFakeClearAllBtn) asFakeClearAllBtn.classList.toggle("hide", fakeUsers.size === 0);
  if (!fakeUsers.size) {
    asFakeList.appendChild(el("div", "asEmpty", "No fake users yet. Create one above to test messaging."));
    return;
  }
  for (const n of [...fakeUsers].sort()) {
    const isLoggedAsThis = adminImpersonating && myName === n;
    const row = el("div", "asFakeItem" + (isLoggedAsThis ? " active" : ""));
    const left = el("div", "asFakeLeft");
    const av = el("span", "asAvatar");
    paintAvatar(av, n);
    av.removeAttribute("title");
    left.appendChild(av);
    left.appendChild(el("span", "asFakeNameTxt", n));
    row.appendChild(left);

    const btns = el("div", "asFakeItemBtns");
    const loginB = el("button", "asTextAct", isLoggedAsThis ? "Back to Admin" : "Log in as");
    loginB.type = "button";
    loginB.title = isLoggedAsThis ? "Return to your Admin account" : "Switch into this simulated user to test sending photos, DMs, or bans";
    loginB.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isLoggedAsThis) returnToAdminSession();
      else loginAsFakeUser(n);
    });
    const delB = el("button", "asTextAct danger", "Remove");
    delB.type = "button";
    delB.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!socket || socket.readyState !== 1) return;
      if (adminImpersonating && myName === n) {
        await returnToAdminSession();
      }
      fakeUsers.delete(n);
      asOnlineUsersCache = asOnlineUsersCache.filter((u) => !(u && u.name === n && u.fake));
      if (selectedFake === n) selectedFake = null;
      refreshFakeList();
      renderAdminUsers();
      if (socket.rpc && typeof socket.rpc.removeFakeUser === "function") {
        try {
          await socket.rpc.removeFakeUser(JSON.stringify({ name: n }));
        } catch (err) {}
      } else {
        socket.send(JSON.stringify({ t: "sysmsg", text: n + " left", presence: "left", ts: Date.now() }));
      }
      await loadAdminUsers();
    });
    btns.appendChild(loginB);
    btns.appendChild(delB);
    row.appendChild(btns);
    asFakeList.appendChild(row);
  }
}

asFakeCreateBtn.addEventListener("click", () => {
  const name = asFakeName.value.trim().slice(0, 20);
  if (!name) { toast("Enter a fake user name"); return; }
  const fakeRule = nameRuleMsg(name);
  if (fakeRule) { toast(fakeRule); return; }
  if (/^admin$/i.test(name)) { toast("Can't create the admin account"); return; }
  if (nameHasBlacklisted(name)) { toast("That name contains a blocked word — please pick another"); return; }
  if (fakeUsers.has(name)) { toast("That fake user already exists"); return; }
  if (!socket || socket.readyState !== 1) { toast("Not connected yet"); return; }
  socket.send(JSON.stringify({ t: "sysmsg", text: name + " joined", presence: "join", persistFake: true, ts: Date.now() }));
  fakeUsers.add(name);
  asFakeName.value = "";
  refreshFakeList();
  renderAdminUsers();
});

if (asFakeClearAllBtn) {
  asFakeClearAllBtn.addEventListener("click", async () => {
    if (!isAdmin() || !socket || socket.readyState !== 1) return;
    try {
      const r = await socket.rpc.clearFakeUsers("");
      if (r === "ok") {
        fakeUsers.clear();
        selectedFake = null;
        refreshFakeList();
        await loadAdminUsers();
        toast("All fake users removed");
      }
    } catch (e) {}
  });
}

asFakeName.addEventListener("keydown", (e) => { if (e.key === "Enter") asFakeCreateBtn.click(); });

async function loadFakeUsers() {
  if (!socket || socket.readyState !== 1) return;
  try {
    const arr = JSON.parse(await socket.rpc.getFakeUsers(""));
    fakeUsers.clear();
    if (Array.isArray(arr)) for (const n of arr) fakeUsers.add(n);
    if (selectedFake && !fakeUsers.has(selectedFake)) selectedFake = null;
    refreshFakeList();
  } catch (e) {}
}

function fmtDur(s) {
  s = Math.max(0, Math.round(Number(s) || 0));
  const m = Math.floor(s / 60);
  return String(m).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

function fmtSize(bytes) {
  bytes = Number(bytes) || 0;
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

function genBars(seed, n) {
  let h = 0x811c9dc5;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  const rand = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  const peaks = [];
  const np = 2 + Math.floor(rand() * 2);
  for (let k = 0; k < np; k++) peaks.push({ p: 0.15 + rand() * 0.7, w: 0.14 + rand() * 0.2, a: 0.5 + rand() * 0.5 });
  const bars = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    let env = 0.15;
    for (const pk of peaks) env += pk.a * Math.exp(-Math.pow((t - pk.p) / pk.w, 2));
    env = Math.min(1, env);
    bars.push(Math.max(0.16, Math.min(1, (0.35 + 0.65 * rand()) * (0.45 + 0.55 * env))));
  }
  return bars;
}

let activeVoiceAudio = null;

function wirePlayback(bubble, playBtn, waveEl, durEl, url, dur, dot) {
  let audio = null;
  let totalDur = Math.max(0, Number(dur) || 0);
  let rafId = null;
  const bars = [...waveEl.children];

  const setPlayed = (p) => {
    const frac = Math.max(0, Math.min(1, Number(p) || 0));
    const lit = frac > 0 ? Math.max(1, Math.round(frac * bars.length)) : 0;
    for (let i = 0; i < bars.length; i++) {
      bars[i].classList.toggle("played", i < lit);
    }
  };

  const syncDurText = (showCurrent) => {
    if (!durEl) return;
    if (showCurrent && audio && audio.currentTime > 0) {
      const tot = totalDur > 0 ? totalDur : (Number.isFinite(audio.duration) ? audio.duration : 0);
      durEl.textContent = tot > 0 ? fmtDur(audio.currentTime) + " / " + fmtDur(tot) : fmtDur(audio.currentTime);
    } else {
      durEl.textContent = fmtDur(totalDur);
    }
  };

  const stopRaf = () => {
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const tick = () => {
    rafId = null;
    if (!audio || audio.paused || audio.ended) return;
    if (!bubble.isConnected) {
      try { audio.pause(); } catch (e) {}
      return;
    }
    const d = (Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : totalDur;
    if (d > 0) setPlayed(audio.currentTime / d);
    syncDurText(true);
    rafId = requestAnimationFrame(tick);
  };

  const setPlayingUi = (playing) => {
    playBtn.classList.toggle("playing", playing);
    bubble.classList.toggle("is-playing", playing);
    playBtn.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
    playBtn.setAttribute("aria-label", playing ? "Pause voice message" : "Play voice message");
  };

  const ensureAudio = () => {
    if (audio) return audio;
    audio = new Audio(url);
    audio.preload = "metadata";
    audio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        totalDur = audio.duration;
        if (audio.paused && audio.currentTime === 0) syncDurText(false);
      }
    });
    audio.addEventListener("play", () => {
      if (activeVoiceAudio && activeVoiceAudio !== audio) {
        try { activeVoiceAudio.pause(); } catch (e) {}
      }
      activeVoiceAudio = audio;
      if (dot && dot.parentNode) dot.remove();
      bubble.classList.add("is-active");
      setPlayingUi(true);
      stopRaf();
      rafId = requestAnimationFrame(tick);
    });
    audio.addEventListener("pause", () => {
      stopRaf();
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlayingUi(false);
      if (!audio.ended && audio.currentTime > 0) {
        const d = (Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : totalDur;
        if (d > 0) setPlayed(audio.currentTime / d);
        syncDurText(true);
      }
    });
    audio.addEventListener("timeupdate", () => {
      if (!audio) return;
      const d = (Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : totalDur;
      if (d > 0) setPlayed(audio.currentTime / d);
      syncDurText(audio.currentTime > 0 && !audio.ended);
    });
    audio.addEventListener("ended", () => {
      stopRaf();
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlayed(0);
      bubble.classList.remove("is-active");
      setPlayingUi(false);
      syncDurText(false);
      if (dot && dot.parentNode) dot.remove();
    });
    audio.addEventListener("error", () => {
      stopRaf();
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlayed(0);
      bubble.classList.remove("is-active");
      setPlayingUi(false);
      syncDurText(false);
      toast("Couldn't play voice message");
    });
    return audio;
  };

  playBtn.addEventListener("click", (e) => {
    if (selectionMode) return;
    e.stopPropagation();
    const a = ensureAudio();
    if (!a.paused) {
      a.pause();
      return;
    }
    if (activeVoiceAudio && activeVoiceAudio !== a) {
      try { activeVoiceAudio.pause(); } catch (err) {}
    }
    a.play().catch(() => {
      setPlayingUi(false);
      toast("Couldn't play voice message");
    });
  });

  waveEl.addEventListener("click", (e) => {
    if (selectionMode) return;
    e.stopPropagation();
    const rect = waveEl.getBoundingClientRect();
    if (!rect.width) return;
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const a = ensureAudio();
    const applySeek = () => {
      const d = (Number.isFinite(a.duration) && a.duration > 0) ? a.duration : totalDur;
      if (d > 0) {
        try { a.currentTime = frac * d; } catch (err) {}
        setPlayed(frac);
        bubble.classList.add("is-active");
        syncDurText(true);
      }
    };
    if (a.readyState >= 1) {
      applySeek();
      if (a.paused) a.play().catch(() => {});
    } else {
      a.addEventListener("loadedmetadata", applySeek, { once: true });
      a.play().catch(() => {});
    }
  });
}

function buildVoiceBubble(m, grouped) {
  const mine = isMine(m);
  const wrap = el("div", "msg " + (mine ? "out" : "in") + (grouped ? " grouped" : ""));
  const bubble = el("div", "bubble voiceBubble");
  applyAuthorOutline(bubble, m.from);
  wrap.dataset.ts = m.ts || "";
  wrap.dataset.from = m.from || "";
  const sn = senderNameEl(m, mine, grouped);
  if (sn) bubble.appendChild(sn);
  if (m.replyTo) bubble.appendChild(replyQuoteEl(m.replyTo, nameColor(m.replyTo.from)));
  const top = el("div", "voiceTop");
  const play = document.createElement("button");
  play.type = "button";
  play.className = "playBtn";
  play.setAttribute("aria-label", "Play voice message");
  play.innerHTML = PLAY_SVG;
  const track = el("div", "voiceTrack");
  const wave = el("div", "wave");
  const bars = genBars(m.url, 28);
  bars.forEach((h, idx) => {
    const b = document.createElement("span");
    b.style.height = Math.max(4, Math.round(h * 22)) + "px";
    b.style.animationDelay = ((idx % 5) * 0.09).toFixed(2) + "s";
    wave.appendChild(b);
  });
  const foot = el("div", "voiceFoot");
  const meta = el("div", "voiceMeta");
  const durEl = el("span", "voiceDur", fmtDur(m.dur));
  meta.appendChild(durEl);
  if (Number(m.size) > 0) {
    meta.appendChild(el("span", "voiceSize", " · " + fmtSize(m.size)));
  }
  const dot = !mine ? el("span", "unreadDot") : null;
  if (dot) meta.appendChild(dot);
  foot.appendChild(meta);
  foot.appendChild(tsrowEl(m, mine));
  track.appendChild(wave);
  track.appendChild(foot);
  top.appendChild(play);
  top.appendChild(track);
  bubble.appendChild(top);
  rxRender(bubble, m);
  wrap.appendChild(bubble);
  wireSelection(wrap, bubble, m);
  wireReply(wrap, bubble, m);
  if (m.flagged) bubble.classList.add("flagged");
  wirePlayback(bubble, play, wave, durEl, m.url, m.dur, dot);
  return wrap;
}
function addVoiceBubble(m) {
  const w = buildVoiceBubble(m, lastMessageFrom() === m.from);
  hostEl().appendChild(w);
  return w;
}

/* ---------- fast bounded GIF playback ----------
   - Giphy GIFs play via hardware-decoded <video> (.mp4, ~10-15x smaller than .gif)
     with instant static poster, bounded GIF_LOOPS passes, click-to-replay,
     double-click lightbox, and automatic fallback to <img>/ImageDecoder on error.
   - Other animated GIFs/WebPs decode each frame once into GPU ImageBitmaps (when
     within budget) and animate on a vsync requestAnimationFrame loop.
   - All GIFs (video + canvas) automatically pause when scrolled off-screen or when
     the tab is hidden, using zero CPU/GPU in the background. */
const GIF_LOOPS = 4;
const GIF_ZERO_DELAY = 100;
const GIF_MIN_DELAY = 20;
const GIF_MAX_DELAY = 8000;
const GIF_MAX_DIM = 480;
const GIF_CACHE_MAX = 8;
const GIF_BITMAP_MAX_FRAMES = 120;
const GIF_BITMAP_MAX_PIXELS = 18000000;
const GIF_BADGE_SVG = `<svg viewBox="0 0 46 46" width="46" height="46" xmlns="http://www.w3.org/2000/svg"><circle cx="23" cy="23" r="23" fill="rgba(232,232,236,0.78)"/><text x="23" y="27" text-anchor="middle" font-family="Inter,sans-serif" font-size="11" font-weight="700" letter-spacing="0.5" fill="#5b5b60">GIF</text></svg>`;
const gifDecodeCache = new Map();
const gifActiveCtrls = new Set();

function giphyMediaUrls(url) {
  if (!url || typeof url !== "string") return null;
  const m = url.match(/^(https:\/\/media[0-9]*\.giphy\.com\/media\/.+\/)((?:giphy(?:-(?:downsized(?:-(?:medium|large|small))?|preview))?|200w?(?:_d)?|100w?))\.(gif|webp)(\?.*)?$/i);
  if (!m) return null;
  const base = m[1], variant = m[2].toLowerCase(), qs = m[4] || "";
  const isSmall = variant.startsWith("200") || variant.startsWith("100");
  return {
    mp4: base + (isSmall ? "200.mp4" : "giphy.mp4") + qs,
    poster: base + "giphy_s.gif" + qs,
    webp: base + "giphy.webp" + qs,
  };
}

function gifVisibleNow(elNode) {
  if (document.hidden || !elNode || !elNode.isConnected) return false;
  if (elNode.offsetParent === null) return false;
  return true;
}

const gifVisObs = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((entries) => {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const target = entry.target;
        if (!target.isConnected) {
          unregisterGifCtrl(target);
          continue;
        }
        const ctrl = target.__gifCtrl;
        if (!ctrl) continue;
        ctrl.inView = entry.isIntersecting;
        if (entry.isIntersecting && !document.hidden) ctrl.onVisible();
        else ctrl.onHidden();
      }
    }, { rootMargin: "180px 0px", threshold: 0.01 })
  : null;

document.addEventListener("visibilitychange", () => {
  for (const ctrl of gifActiveCtrls) {
    if (!ctrl.el || !ctrl.el.isConnected) {
      if (gifVisObs && ctrl.el) gifVisObs.unobserve(ctrl.el);
      gifActiveCtrls.delete(ctrl);
      continue;
    }
    if (document.hidden) ctrl.onHidden();
    else if (ctrl.inView) ctrl.onVisible();
  }
});

function registerGifCtrl(elNode, ctrl) {
  ctrl.el = elNode;
  ctrl.inView = !gifVisObs;
  elNode.__gifCtrl = ctrl;
  gifActiveCtrls.add(ctrl);
  if (gifVisObs) gifVisObs.observe(elNode);
  else if (!document.hidden) ctrl.onVisible();
}

function unregisterGifCtrl(elNode) {
  const ctrl = elNode && elNode.__gifCtrl;
  if (!ctrl) return;
  if (gifVisObs) gifVisObs.unobserve(elNode);
  gifActiveCtrls.delete(ctrl);
  delete elNode.__gifCtrl;
}

function gifFrameMs(us) {
  const ms = Number(us) / 1000;
  if (!ms || ms < GIF_MIN_DELAY) return GIF_ZERO_DELAY;
  return Math.min(ms, GIF_MAX_DELAY);
}

async function gifBytes(url) {
  try {
    const r = await fetch(url, { mode: "cors", cache: "force-cache" });
    if (r.ok) {
      const b = await r.arrayBuffer();
      if (b && b.byteLength) return b;
    }
  } catch (e) {}
  return null;
}

function closeGifInfo(infoPromise) {
  if (!infoPromise) return;
  Promise.resolve(infoPromise).then((info) => {
    if (!info) return;
    if (info.bitmaps) {
      for (let i = 0; i < info.bitmaps.length; i++) {
        const b = info.bitmaps[i];
        if (b && b.bmp) { try { b.bmp.close(); } catch (e) {} }
      }
      info.bitmaps = null;
    }
    if (info.decoder) { try { info.decoder.close(); } catch (e) {} info.decoder = null; }
  }).catch(() => {});
}

function gifDecode(url) {
  const hit = gifDecodeCache.get(url);
  if (hit) {
    gifDecodeCache.delete(url);
    gifDecodeCache.set(url, hit);
    return hit;
  }
  const p = (async () => {
    if (typeof ImageDecoder === "undefined") return null;
    const bytes = await gifBytes(url);
    if (!bytes) return null;
    const type = /\.webp(\?|#|$)/i.test(url) ? "image/webp" : "image/gif";
    let dec = null;
    try {
      dec = new ImageDecoder({ data: bytes, type });
      await dec.completed;
      await dec.tracks.ready;
      const track = dec.tracks[0];
      if (!track || !track.animated || track.frameCount < 2) {
        try { dec.close(); } catch (e2) {}
        return null;
      }
      const first = await dec.decode({ frameIndex: 0 });
      const w = first.image.displayWidth || 0;
      const h = first.image.displayHeight || 0;
      const d0 = gifFrameMs(first.image.duration);
      if (!w || !h) {
        first.image.close();
        try { dec.close(); } catch (e2) {}
        return null;
      }
      const scale = Math.min(1, GIF_MAX_DIM / Math.max(w, h));
      const dw = Math.max(1, Math.round(w * scale));
      const dh = Math.max(1, Math.round(h * scale));
      const frames = track.frameCount;
      const canCache = typeof createImageBitmap === "function"
        && frames <= GIF_BITMAP_MAX_FRAMES
        && (dw * dh * frames) <= GIF_BITMAP_MAX_PIXELS;
      const bitmaps = canCache ? new Array(frames) : null;
      if (canCache) {
        try {
          const bmp0 = await createImageBitmap(first.image, { resizeWidth: dw, resizeHeight: dh, resizeQuality: "medium" });
          bitmaps[0] = { bmp: bmp0, ms: d0 };
        } catch (e3) {}
      }
      first.image.close();
      return {
        decoder: dec,
        frames,
        w,
        h,
        dw,
        dh,
        canCache,
        bitmaps,
        decodedCount: (bitmaps && bitmaps[0]) ? 1 : 0,
        pending: new Map(),
      };
    } catch (e) {
      try { if (dec) dec.close(); } catch (e2) {}
      return null;
    }
  })();
  gifDecodeCache.set(url, p);
  while (gifDecodeCache.size > GIF_CACHE_MAX) {
    const oldestKey = gifDecodeCache.keys().next().value;
    const oldestVal = gifDecodeCache.get(oldestKey);
    gifDecodeCache.delete(oldestKey);
    closeGifInfo(oldestVal);
  }
  return p;
}

function gifGetFrame(info, idx) {
  if (info.bitmaps && info.bitmaps[idx]) return Promise.resolve(info.bitmaps[idx]);
  if (info.pending && info.pending.has(idx)) return info.pending.get(idx);
  if (!info.decoder) return Promise.resolve(null);
  const pr = info.decoder.decode({ frameIndex: idx }).then(async (f) => {
    const ms = gifFrameMs(f.image.duration);
    if (info.canCache && info.bitmaps) {
      try {
        const bmp = await createImageBitmap(f.image, { resizeWidth: info.dw, resizeHeight: info.dh, resizeQuality: "medium" });
        f.image.close();
        const entry = { bmp, ms };
        if (!info.bitmaps[idx]) {
          info.bitmaps[idx] = entry;
          info.decodedCount++;
          if (info.decodedCount >= info.frames && info.decoder) {
            try { info.decoder.close(); } catch (e) {}
            info.decoder = null;
          }
        }
        return entry;
      } catch (e) {
        return { frame: f.image, ms };
      }
    }
    return { frame: f.image, ms };
  }).catch(() => null).finally(() => {
    if (info.pending) info.pending.delete(idx);
  });
  if (info.pending) info.pending.set(idx, pr);
  return pr;
}

function gifPlay(canvas, badge, info) {
  const st = canvas.__gif || (canvas.__gif = {
    token: 0,
    raf: 0,
    step: 0,
    finished: false,
    paused: false,
    nextDue: 0,
    curEntry: null,
  });
  const total = GIF_LOOPS * info.frames;
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;

  const stopRaf = () => {
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
  };

  const startLoop = (reset) => {
    stopRaf();
    if (reset) {
      st.step = 0;
      st.finished = false;
      badge.hidden = true;
    }
    if (st.finished) return;
    st.paused = false;
    const token = ++st.token;
    const alive = () => st.token === token && !st.paused && canvas.isConnected;
    st.nextDue = 0;
    let inFlight = null;

    const kickDecode = (stepIdx) => {
      if (stepIdx >= total) return null;
      return gifGetFrame(info, stepIdx % info.frames);
    };
    inFlight = kickDecode(st.step);

    const drawAndAdvance = (now, entry) => {
      if (!alive()) {
        if (entry && entry.frame) { try { entry.frame.close(); } catch (e) {} }
        return;
      }
      if (!entry) {
        st.finished = true;
        badge.hidden = false;
        return;
      }
      try {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(entry.bmp || entry.frame, 0, 0, W, H);
      } catch (e) {}
      if (entry.frame) { try { entry.frame.close(); } catch (e) {} }
      st.step++;
      if (st.step >= total) {
        st.finished = true;
        badge.hidden = false;
        return;
      }
      st.nextDue = now + entry.ms;
      inFlight = kickDecode(st.step);
      st.raf = requestAnimationFrame(tick);
    };

    const tick = (now) => {
      st.raf = 0;
      if (!alive()) return;
      if (st.nextDue && now < st.nextDue - 4) {
        st.raf = requestAnimationFrame(tick);
        return;
      }
      const pending = inFlight;
      inFlight = null;
      if (!pending) return;
      pending.then((entry) => {
        if (!alive()) {
          if (entry && entry.frame) { try { entry.frame.close(); } catch (e) {} }
          return;
        }
        drawAndAdvance(performance.now(), entry);
      });
    };

    st.raf = requestAnimationFrame(tick);
  };

  st.startLoop = startLoop;
  st.pause = () => {
    st.paused = true;
    st.token++;
    stopRaf();
  };
  st.resume = () => {
    if (!st.finished && st.paused && canvas.isConnected) startLoop(false);
  };

  if (gifVisibleNow(canvas) && (!canvas.__gifCtrl || canvas.__gifCtrl.inView)) {
    startLoop(true);
  } else {
    st.step = 0;
    st.finished = false;
    st.paused = true;
    badge.hidden = true;
    // Draw frame 0 once so the bubble isn't blank while offscreen.
    gifGetFrame(info, 0).then((entry) => {
      if (!entry || !canvas.isConnected) return;
      try { ctx.clearRect(0, 0, W, H); ctx.drawImage(entry.bmp || entry.frame, 0, 0, W, H); } catch (e) {}
      if (entry.frame) { try { entry.frame.close(); } catch (e) {} }
    });
  }
}

async function setupGifBubble(img, url) {
  const info = await gifDecode(url);
  if (!info || !img.isConnected) return;
  const parentBubble = img.closest(".imgBubble");
  if (parentBubble) applyImgBubbleSizing(parentBubble, info.w || info.dw, info.h || info.dh);
  const canvas = document.createElement("canvas");
  canvas.className = "gifCanvas";
  canvas.width = info.dw;
  canvas.height = info.dh;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "GIF");
  const badge = el("div", "gifPauseBadge");
  badge.innerHTML = GIF_BADGE_SVG;
  badge.hidden = true;
  const wrap = el("div", "gifWrap");
  wrap.appendChild(canvas);
  wrap.appendChild(badge);
  img.replaceWith(wrap);
  const inSelMode = () => document.getElementById("app").classList.contains("selMode");
  canvas.addEventListener("click", (e) => {
    e.stopPropagation();
    if (inSelMode()) return;
    if (canvas.__gif && canvas.__gif.startLoop) canvas.__gif.startLoop(true);
    else gifPlay(canvas, badge, info);
  });
  canvas.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    if (inSelMode()) return;
    openLightbox(url);
  });
  registerGifCtrl(canvas, {
    onVisible() { if (canvas.__gif && canvas.__gif.resume) canvas.__gif.resume(); },
    onHidden() { if (canvas.__gif && canvas.__gif.pause) canvas.__gif.pause(); },
  });
  gifPlay(canvas, badge, info);
}

const gifLazyDecodeObs = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((entries) => {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry.isIntersecting) continue;
        const img = entry.target;
        gifLazyDecodeObs.unobserve(img);
        const url = img.__gifUrl;
        delete img.__gifUrl;
        if (url && img.isConnected) {
          const start = () => { setupGifBubble(img, url).catch(() => {}); };
          if (img.complete && img.naturalWidth) start();
          else img.addEventListener("load", start, { once: true });
        }
      }
    }, { rootMargin: "220px 0px", threshold: 0.01 })
  : null;

function wireGifPlayback(bubble, img, url, isGif) {
  if (!isGif || !url || typeof ImageDecoder === "undefined") return;
  if (gifLazyDecodeObs) {
    img.__gifUrl = url;
    gifLazyDecodeObs.observe(img);
  } else {
    const start = () => { setupGifBubble(img, url).catch(() => {}); };
    if (img.complete && img.naturalWidth) start();
    else img.addEventListener("load", start, { once: true });
  }
}

function applyImgBubbleSizing(bubble, nw, nh, m) {
  if (!bubble || !(nw > 0) || !(nh > 0)) return;
  bubble.dataset.imgW = String(nw);
  bubble.dataset.imgH = String(nh);
  const isGif = bubble.classList.contains("gifMsg");
  const hasMeta = !!(
    (m && (m.caption || m.replyTo)) ||
    bubble.querySelector(".caption, .replyQuote")
  );
  const ar = nw / nh;

  let pcMaxW, pcMaxH;
  if (isGif) {
    pcMaxW = ar >= 1.25 ? 310 : ar < 0.85 ? 230 : 270;
    pcMaxH = 280;
  } else if (ar >= 1.35) {
    pcMaxW = 360;
    pcMaxH = 270;
  } else if (ar >= 1.12) {
    pcMaxW = 330;
    pcMaxH = 275;
  } else if (ar >= 0.88) {
    pcMaxW = 285;
    pcMaxH = 285;
  } else if (ar >= 0.65) {
    pcMaxW = 255;
    pcMaxH = 330;
  } else {
    pcMaxW = 225;
    pcMaxH = 350;
  }
  const pcScale = Math.min(pcMaxW / nw, pcMaxH / nh, 1.15);
  const pcMinW = hasMeta ? 220 : 168;
  const pcW = Math.round(Math.max(pcMinW, Math.min(pcMaxW, nw * pcScale)));

  let mobMaxW, mobMaxH;
  if (isGif) {
    mobMaxW = ar >= 1.2 ? 260 : 220;
    mobMaxH = 250;
  } else if (ar >= 1.15) {
    mobMaxW = 290;
    mobMaxH = 240;
  } else if (ar >= 0.88) {
    mobMaxW = 255;
    mobMaxH = 255;
  } else {
    mobMaxW = 230;
    mobMaxH = 310;
  }
  const mobScale = Math.min(mobMaxW / nw, mobMaxH / nh, 1.15);
  const mobMinW = hasMeta ? 196 : 152;
  const mobW = Math.round(Math.max(mobMinW, Math.min(mobMaxW, nw * mobScale)));

  bubble.style.setProperty("--img-pc-w", pcW + "px");
  bubble.style.setProperty("--img-mob-w", mobW + "px");
}

function wireImgBubbleLoadSizing(bubble, img, m) {
  if (!bubble || !img) return;
  const syncSize = () => {
    if (img.naturalWidth && img.naturalHeight) {
      applyImgBubbleSizing(bubble, img.naturalWidth, img.naturalHeight, m);
    }
  };
  if (img.complete && img.naturalWidth) syncSize();
  else img.addEventListener("load", syncSize, { once: true });
}

function buildGiphyVideoWrap(bubble, url, giphy) {
  const wrap = el("div", "gifWrap");
  const video = document.createElement("video");
  video.className = "gifCanvas";
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.disablePictureInPicture = true;
  video.disableRemotePlayback = true;
  video.preload = "none";
  if (giphy.poster) video.poster = giphy.poster;
  video.src = giphy.mp4;
  video.setAttribute("aria-label", "GIF");
  video.addEventListener("loadedmetadata", () => {
    if (video.videoWidth && video.videoHeight) {
      applyImgBubbleSizing(bubble, video.videoWidth, video.videoHeight);
    }
  }, { once: true });

  const badge = el("div", "gifPauseBadge");
  badge.innerHTML = GIF_BADGE_SVG;
  badge.hidden = true;
  wrap.appendChild(video);
  wrap.appendChild(badge);

  let loops = 0;
  let finished = false;
  let fellBack = false;

  const tryPlay = () => {
    if (fellBack || finished || !video.isConnected || document.hidden) return;
    if (video.preload === "none") video.preload = "auto";
    const p = video.play();
    if (p && typeof p.catch === "function") {
      p.catch((err) => {
        if (fellBack) return;
        if (err && err.name === "NotAllowedError") {
          finished = true;
          badge.hidden = false;
        }
      });
    }
  };

  video.addEventListener("ended", () => {
    if (fellBack) return;
    loops++;
    if (loops < GIF_LOOPS) {
      try { video.currentTime = 0; } catch (e) {}
      tryPlay();
    } else {
      finished = true;
      badge.hidden = false;
    }
  });

  video.addEventListener("error", () => {
    if (fellBack || !wrap.isConnected) return;
    fellBack = true;
    unregisterGifCtrl(video);
    const img = document.createElement("img");
    img.src = url;
    img.alt = "GIF";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("click", (e) => {
      e.stopPropagation();
      if (document.getElementById("app").classList.contains("selMode")) return;
      openLightbox(url);
    });
    wrap.replaceWith(img);
    wireImgBubbleLoadSizing(bubble, img);
    wireGifPlayback(bubble, img, url, true);
  }, { once: true });

  const inSelMode = () => document.getElementById("app").classList.contains("selMode");
  video.addEventListener("click", (e) => {
    e.stopPropagation();
    if (inSelMode()) return;
    loops = 0;
    finished = false;
    badge.hidden = true;
    try { video.currentTime = 0; } catch (e2) {}
    tryPlay();
  });
  video.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    if (inSelMode()) return;
    openLightbox(url);
  });

  registerGifCtrl(video, {
    onVisible() { if (!finished) tryPlay(); },
    onHidden() { try { if (!video.paused) video.pause(); } catch (e) {} },
  });

  return wrap;
}

function buildImgBubble(m, grouped) {
  const mine = isMine(m);
  const wrap = el("div", "msg " + (mine ? "out" : "in") + (grouped ? " grouped" : ""));
  const bubble = el("div", "bubble imgBubble");
  applyAuthorOutline(bubble, m.from);
  const isGif = /(^|\.)gif($|\?)|giphy\.com|tenor\.com/i.test(m.url || "");
  if (isGif) bubble.classList.add("gifMsg");
  wrap.dataset.ts = m.ts || "";
  const sn = senderNameEl(m, mine, grouped);
  if (sn) bubble.appendChild(sn);
  if (m.replyTo) bubble.appendChild(replyQuoteEl(m.replyTo, nameColor(m.replyTo.from)));
  const giphy = isGif ? giphyMediaUrls(m.url) : null;
  if (giphy) {
    bubble.appendChild(buildGiphyVideoWrap(bubble, m.url, giphy));
  } else {
    const img = document.createElement("img");
    img.src = m.url;
    img.alt = "Image";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("click", (e) => {
      e.stopPropagation();
      if (document.getElementById("app").classList.contains("selMode")) return;
      openLightbox(m.url);
    });
    bubble.appendChild(img);
    wireImgBubbleLoadSizing(bubble, img, m);
    wireGifPlayback(bubble, img, m.url, isGif);
  }
  if (m.caption) {
    const cap = el("div", "caption");
    cap.innerHTML = linkifyHtml(m.caption);
    bubble.appendChild(cap);
    if (cap.querySelector("a")) addLinkPreview(bubble, m.caption);
  }
  const ts = tsrowEl(m, mine);
  if (m.caption) ts.classList.add("tsrow-flat");
  bubble.appendChild(ts);
  rxRender(bubble, m);
  wrap.appendChild(bubble);
  wireSelection(wrap, bubble, m);
  wireReply(wrap, bubble, m);
  if (m.flagged) bubble.classList.add("flagged");
  return wrap;
}
function addImgBubble(m) {
  const w = buildImgBubble(m, lastMessageFrom() === m.from);
  hostEl().appendChild(w);
  return w;
}

const lightbox = document.getElementById("lightbox");
const lbImg = document.getElementById("lbImg");
const lbTitle = document.getElementById("lbTitle");
const lbProfileBtn = document.getElementById("lbProfileBtn");
let lbOrigUrl = "";
let lbProfileTarget = "";
function openLightbox(url, opts) {
  const o = (opts && typeof opts === "object") ? opts : {};
  lbOrigUrl = url || "";
  lbProfileTarget = String(o.profileName || "").trim();
  const displayTitle = String(
    o.title || (lbProfileTarget === "__room__" ? (roomTitleText || "Chat Room") : lbProfileTarget)
  ).trim();
  if (lbTitle) {
    lbTitle.textContent = displayTitle;
    lbTitle.classList.toggle("hide", !displayTitle);
  }
  if (lbProfileBtn) {
    lbProfileBtn.classList.toggle("hide", !lbProfileTarget);
  }
  const giphy = giphyMediaUrls(url);
  lbImg.onerror = () => {
    lbImg.onerror = null;
    if (lbOrigUrl && lbImg.src !== lbOrigUrl) lbImg.src = lbOrigUrl;
  };
  lbImg.src = (giphy && giphy.webp) ? giphy.webp : url;
  lightbox.classList.remove("hide");
  lbImg.onload = () => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const nw = lbImg.naturalWidth, nh = lbImg.naturalHeight;
    if (!nw || !nh) { lbImg.style.width = ""; lbImg.style.height = ""; return; }
    const fit = Math.min((vw * 0.94) / nw, (vh * 0.94) / nh);
    const want = Math.max(1, (vw * 0.6) / nw);
    const s = Math.min(fit, want);
    lbImg.style.width = Math.round(nw * s) + "px";
    lbImg.style.height = Math.round(nh * s) + "px";
  };
}
function closeLightbox() {
  lightbox.classList.add("hide");
  lbImg.onerror = null;
  lbImg.src = "";
  lbOrigUrl = "";
  lbProfileTarget = "";
  if (lbTitle) { lbTitle.textContent = ""; lbTitle.classList.add("hide"); }
  if (lbProfileBtn) lbProfileBtn.classList.add("hide");
}
document.getElementById("lbBackdrop").addEventListener("click", closeLightbox);
document.getElementById("lbImg").addEventListener("click", closeLightbox);
document.getElementById("lbCloseBtn").addEventListener("click", closeLightbox);
if (lbProfileBtn) {
  lbProfileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const target = lbProfileTarget;
    closeLightbox();
    if (target && typeof openProfilePage === "function") openProfilePage(target);
  });
}
document.getElementById("lbDlBtn").addEventListener("click", () => {
  downloadImage(lbOrigUrl || lbImg.src, "image");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !lightbox.classList.contains("hide")) closeLightbox();
});
document.addEventListener("click", (e) => {
  const av = e.target && e.target.closest ? e.target.closest(".msgAvatar:not(.spacer), .pAvatar") : null;
  if (!av || av.closest("#app.selMode")) return;
  const msgWrap = av.closest(".msg");
  const pRow = av.closest(".pRow");
  const isRoomAv = av.classList.contains("roomAv");
  const rawWho = isRoomAv ? "__room__" : String(
    (msgWrap && msgWrap.dataset && msgWrap.dataset.from) ||
    (pRow && pRow.dataset && pRow.dataset.peer) ||
    ""
  ).trim();
  const profileName = (rawWho && rawWho.toLowerCase() !== "deleted account") ? rawWho : "";
  const img = av.querySelector("img.avImg, img");
  const url = img && img.src ? img.src : "";
  if (url) {
    e.preventDefault();
    e.stopPropagation();
    openLightbox(url, { profileName });
  } else if (av.classList.contains("msgAvatar") && profileName && typeof openProfilePage === "function") {
    e.preventDefault();
    e.stopPropagation();
    openProfilePage(profileName);
  }
}, true);
function buildMessageDom(m, grouped) {
  if (m.t === "delnote") return buildDelNote(m, grouped);
  if (m.t === "voice") return buildVoiceBubble(m, grouped);
  if (m.t === "img") return buildImgBubble(m, grouped);
  return buildTextBubble(m, grouped);
}

function buildTextBubble(m, grouped) {
  const mine = isMine(m);
  const emojiOnly = isSingleEmoji(m.text);
  const wrap = el("div", "msg " + (mine ? "out" : "in") + (grouped ? " grouped" : "") + (emojiOnly ? " emojiOnly" : ""));
  const bubble = el("div", "bubble");
  applyAuthorOutline(bubble, m.from);
  wrap.dataset.ts = m.ts || "";
  wrap.dataset.from = m.from;
  const sn = senderNameEl(m, mine, grouped);
  if (sn) bubble.appendChild(sn);
  if (m.replyTo) bubble.appendChild(replyQuoteEl(m.replyTo, nameColor(m.replyTo.from)));
  const text = el("div", "btext" + (emojiOnly ? " emojiOnlyText" : ""));
  text.innerHTML = linkifyHtml(m.text);
  bubble.appendChild(text);
  addLinkPreview(bubble, m.text);
  bubble.appendChild(tsrowEl(m, mine));
  rxRender(bubble, m);
  wrap.appendChild(bubble);
  wireSelection(wrap, bubble, m);
  wireReply(wrap, bubble, m);
  if (m.flagged) bubble.classList.add("flagged");
  return wrap;
}
function addTextBubble(m) {
  const w = buildTextBubble(m, lastMessageFrom() === m.from);
  hostEl().appendChild(w);
  scheduleLongSync(w.querySelector(".bubble"));
  return w;
}
function syncBubblesLongBatch(bubbles) {
  const items = [];
  for (const bubble of bubbles) {
    if (!bubble || !bubble.isConnected) continue;
    const wrap = bubble.parentElement;
    if (wrap && wrap.classList && wrap.classList.contains("emojiOnly")) continue;
    if (bubble.classList.contains("imgBubble") || bubble.classList.contains("voiceBubble") || bubble.classList.contains("ytBubble") || bubble.classList.contains("has-tog")) {
      bubble.classList.remove("is-long");
      continue;
    }
    const bt = bubble.querySelector(".btext");
    const ts = bubble.querySelector(".tsrow");
    if (!bt || !ts) continue;
    items.push({ bubble, bt, ts, prev: ts.style.marginTop });
  }
  if (!items.length) return;
  // Write pass 1: reset marginTop on all bubbles together
  for (let i = 0; i < items.length; i++) items[i].ts.style.marginTop = "0px";
  // Read pass: measure all bubbles in ONE single browser layout pass (zero thrashing)
  const results = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const br = items[i].bt.getBoundingClientRect();
    const tr = items[i].ts.getBoundingClientRect();
    results[i] = (!br.width && !br.height && !tr.width && !tr.height) ? null : (tr.top >= br.bottom - 2);
  }
  // Write pass 2: restore marginTop and apply is-long in one batch
  for (let i = 0; i < items.length; i++) {
    items[i].ts.style.marginTop = items[i].prev;
    if (results[i] !== null) items[i].bubble.classList.toggle("is-long", results[i]);
  }
}
let longSyncChunkRaf = 0;
let longSyncChunkQueue = [];
function flushLongSyncChunk() {
  longSyncChunkRaf = 0;
  if (!longSyncChunkQueue.length) return;
  const slice = longSyncChunkQueue.splice(0, 100);
  syncBubblesLongBatch(slice);
  if (longSyncChunkQueue.length) {
    longSyncChunkRaf = requestAnimationFrame(flushLongSyncChunk);
  }
}
function syncBubblesLongChunked(bubbles) {
  const arr = Array.isArray(bubbles) ? bubbles : Array.from(bubbles || []);
  if (!arr.length) return;
  if (arr.length <= 140) {
    syncBubblesLongBatch(arr);
    return;
  }
  // Measure the newest 100 bubbles immediately; chunk older off-screen bubbles across rAF frames
  const immediate = arr.slice(-100);
  const deferred = arr.slice(0, -100);
  syncBubblesLongBatch(immediate);
  longSyncChunkQueue = deferred.concat(longSyncChunkQueue);
  if (!longSyncChunkRaf) longSyncChunkRaf = requestAnimationFrame(flushLongSyncChunk);
}
function syncAllBubbleLong() {
  const scope = messagesEl || document;
  longSyncChunkQueue = [];
  if (longSyncChunkRaf) { cancelAnimationFrame(longSyncChunkRaf); longSyncChunkRaf = 0; }
  syncBubblesLongChunked(scope.querySelectorAll(".msg .bubble"));
}
let longSyncQueued = false;
let longSyncAll = false;
const longSyncTargets = new Set();
function scheduleLongSyncBatch(bubbles) {
  if (!bubbles || !bubbles.length) return;
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    if (b && b.nodeType === 1) longSyncTargets.add(b);
  }
  if (longSyncQueued) return;
  longSyncQueued = true;
  requestAnimationFrame(() => {
    longSyncQueued = false;
    const doAll = longSyncAll;
    longSyncAll = false;
    if (doAll) {
      longSyncTargets.clear();
      syncAllBubbleLong();
    } else if (longSyncTargets.size) {
      const list = [...longSyncTargets];
      longSyncTargets.clear();
      syncBubblesLongChunked(list);
    }
  });
}
function scheduleLongSync(bubble) {
  if (bubble && bubble.nodeType === 1) longSyncTargets.add(bubble);
  else longSyncAll = true;
  if (longSyncQueued) return;
  longSyncQueued = true;
  requestAnimationFrame(() => {
    longSyncQueued = false;
    const doAll = longSyncAll;
    longSyncAll = false;
    if (doAll) {
      longSyncTargets.clear();
      syncAllBubbleLong();
    } else if (longSyncTargets.size) {
      const list = [...longSyncTargets];
      longSyncTargets.clear();
      syncBubblesLongChunked(list);
    }
  });
}
window.addEventListener("resize", () => scheduleLongSync());
window.addEventListener("orientationchange", () => scheduleLongSync());
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => scheduleLongSync()).catch(() => {});

/* ---------- day dividers ----------
   A pill showing the date sits above the first message of each day, styled the
   same as the join/left notices. It is derived from the timestamps already on
   the rendered nodes rather than tracked as messages are added, so it stays
   correct no matter what order history arrives in (appends, prepends, clears). */
function dayKey(ts) {
  const d = new Date(Number(ts) || 0);
  if (isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function refreshDaySeps() {
  // Which nodes start a new day?
  const anchors = new Map();
  let cur = "";
  for (const n of messagesEl.children) {
    if (!n.classList || n.classList.contains("sep") || n.classList.contains("unreadBanner")) continue;
    const ts = Number(n.dataset && n.dataset.ts) || 0;
    if (!ts) continue;
    const k = dayKey(ts);
    if (k === cur) continue;
    cur = k;
    anchors.set(n, fmtDatePill(new Date(ts)));
  }
  // Keep/fix/drop the pills that are already there …
  for (const n of [...messagesEl.children]) {
    if (!n.classList || !n.classList.contains("sep")) continue;
    n.classList.add("daySep");
    let next = n.nextElementSibling;
    while (next && next.classList.contains("unreadBanner")) next = next.nextElementSibling;
    const want = next && anchors.get(next);
    if (!want) n.remove();
    else if (n.textContent !== want) n.textContent = want;
  }
  // … then give every anchor one if it is missing.
  for (const [node, label] of anchors) {
    let target = node;
    let prev = target.previousElementSibling;
    while (prev && prev.classList.contains("unreadBanner")) {
      target = prev;
      prev = target.previousElementSibling;
    }
    if (prev && prev.classList.contains("sep")) continue;
    const s = el("div", "sep daySep");
    s.textContent = label;
    messagesEl.insertBefore(s, target);
  }
}

let daySepQueued = false;
function scheduleDaySeps() {
  if (daySepQueued) return;
  daySepQueued = true;
  queueMicrotask(() => { daySepQueued = false; refreshDaySeps(); });
}

/* ---------- reply count indicator (Telegram-style "N ↩" in .tsrow) ----------
   Counts how many rendered messages in the active conversation reply to each
   message and displays `N ↩` right before the timestamp whenever N >= 1.
   Clicking the badge cycles smoothly through those replies. */
function refreshReplyCounts(host) {
  const box = host || messagesEl;
  if (!box) return;
  const byId = new Map();
  const byFrom = new Map();
  const entries = [];
  for (const n of box.children) {
    if (!n.classList || !n.classList.contains("msg")) continue;
    const id = n.dataset && n.dataset.id ? String(n.dataset.id) : "";
    if (id) byId.set(id, n);
    const from = (n.dataset && n.dataset.from) || "";
    const entry = {
      wrap: n,
      from,
      ts: Number(n.dataset && n.dataset.ts) || 0,
      m: msgByWrap.get(n) || null
    };
    entries.push(entry);
    if (from) {
      let arr = byFrom.get(from);
      if (!arr) { arr = []; byFrom.set(from, arr); }
      arr.push(entry);
    }
  }
  const replyMap = new Map();
  for (const e of entries) {
    const r = e.m && e.m.replyTo;
    if (!r) continue;
    const rid = String(r.id || "");
    const resolvedId = String(r.resolvedId || "");
    let target = (rid && byId.get(rid)) || (resolvedId && byId.get(resolvedId)) || null;
    if (target === e.wrap) target = null;
    if (!target) {
      const rts = Number(r.ts) || 0;
      const rfrom = String(r.from || "");
      if (rts) {
        let pool = rfrom ? (byFrom.get(rfrom) || []) : entries;
        if (rfrom && rfrom !== "Deleted Account" && byFrom.has("Deleted Account")) {
          pool = pool.concat(byFrom.get("Deleted Account"));
        }
        let bestDiff = Infinity;
        for (const cand of pool) {
          if (cand.wrap === e.wrap || !cand.ts) continue;
          const diff = Math.abs(cand.ts - rts);
          if (rfrom && diff === 0) { target = cand.wrap; break; }
          if (rfrom && diff <= 2000 && diff < bestDiff) { target = cand.wrap; bestDiff = diff; }
          else if (!rfrom && diff <= 1500 && diff < bestDiff) { target = cand.wrap; bestDiff = diff; }
        }
        if (!target) {
          for (const cand of entries) {
            if (cand.wrap === e.wrap || !cand.ts) continue;
            if (cand.ts === rts) { target = cand.wrap; break; }
          }
        }
      }
    }
    if (!target) continue;
    let list = replyMap.get(target);
    if (!list) { list = []; replyMap.set(target, list); }
    list.push(e.wrap);
  }
  const changedBubbles = [];
  for (const e of entries) {
    const replies = replyMap.get(e.wrap);
    const count = replies ? replies.length : 0;
    const ts = e.wrap.querySelector(".tsrow");
    if (!ts) continue;
    let badge = ts.querySelector(".tsReplyCount");
    if (!count) {
      if (badge) { badge.remove(); changedBubbles.push(e.wrap.querySelector(".bubble")); }
      continue;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "tsReplyCount";
      badge.setAttribute("role", "button");
      badge.tabIndex = 0;
      const jump = (ev) => {
        if (selectionMode) return;
        ev.stopPropagation();
        const arr = (badge._replies || []).filter((node) => node && node.isConnected);
        if (!arr.length) return;
        const idx = Number(badge._idx) || 0;
        const nextNode = arr[idx % arr.length];
        badge._idx = (idx + 1) % arr.length;
        nextNode.scrollIntoView({ block: "center", behavior: "smooth" });
        nextNode.classList.add("flash");
        setTimeout(() => nextNode.classList.remove("flash"), 1300);
      };
      badge.addEventListener("click", jump);
      badge.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); jump(ev); }
      });
      const anchor = ts.querySelector(".editedMark") || ts.querySelector(".tsTime");
      if (anchor) ts.insertBefore(badge, anchor);
      else ts.appendChild(badge);
      changedBubbles.push(e.wrap.querySelector(".bubble"));
    }
    badge._replies = replies;
    if (badge.dataset.count !== String(count)) {
      badge.dataset.count = String(count);
      badge.innerHTML = '<span class="tsReplyNum">' + count + "</span>" + REPLY_COUNT_SVG;
      badge.title = count === 1 ? "1 reply" : count + " replies";
      badge.setAttribute("aria-label", badge.title);
      changedBubbles.push(e.wrap.querySelector(".bubble"));
    }
  }
  for (let i = 0; i < changedBubbles.length; i++) {
    if (changedBubbles[i]) scheduleLongSync(changedBubbles[i]);
  }
}
let replyCountsQueued = false;
function scheduleReplyCounts() {
  if (replyCountsQueued) return;
  replyCountsQueued = true;
  queueMicrotask(() => { replyCountsQueued = false; refreshReplyCounts(); });
}

function buildDelNote(m, grouped) {
  const mine = isMine(m);
  const isGrp = !!grouped;
  const msgId = m.id || ("dn-" + (m.ts || Date.now()) + "-" + Math.floor(Math.random() * 1000));
  const dnMsg = Object.assign({}, m, { id: msgId, t: "delnote" });
  const wrap = el("div", "msg " + (mine ? "out" : "in") + (isGrp ? " grouped" : ""));
  wrap.dataset.id = msgId;
  if (m.ts) wrap.dataset.ts = m.ts;
  if (m.from) wrap.dataset.from = m.from;
  wrap.dataset.uid = m.uid || "";
  const bubble = el("div", "bubble");
  applyAuthorOutline(bubble, m.from);
  const sn = senderNameEl(m, mine, isGrp);
  if (sn) bubble.appendChild(sn);
  const del = el("div", "btext delnoteText");
  const by = String(m.by || "").slice(0, 64);
  del.innerHTML = DELNOTE_SVG + '<span class="dnLabel"></span>';
  const dnLabel = del.querySelector(".dnLabel");
  dnLabel.textContent = delNoteLabelText(by);
  bubble.appendChild(del);
  bubble.appendChild(tsrowEl(m, mine));
  wrap.appendChild(bubble);
  wireSelection(wrap, bubble, dnMsg);
  wireReply(wrap, bubble, dnMsg);
  scheduleLongSync(bubble);
  return wrap;
}

function addMessageDom(m) {
  if (m.t === "system") {
    const wrap = sysDom(m);
    hostEl().appendChild(wrap);
    return wrap;
  }
  if (m.t === "delnote") {
    const w = buildDelNote(m, lastMessageFrom() === m.from);
    hostEl().appendChild(w);
    scheduleTailSync();
    return w;
  }
  if (m.t === "voice") return addVoiceBubble(m);
  if (m.t === "img") return addImgBubble(m);
  return addTextBubble(m);
}
function syncPrependedNodes(host, limit) {
  const box = host || messagesEl;
  if (!box) return;
  const kids = box.children;
  const end = Math.min(kids.length, Math.max(0, limit || 0) + 6);
  for (let i = 0; i < end; i++) {
    const m = kids[i];
    if (!m || !m.classList || !m.classList.contains("msg")) continue;
    const next = kids[i + 1];
    const same = !!(next && next.classList.contains("msg") && next.dataset.from && next.dataset.from === m.dataset.from);
    m.classList.toggle("no-tail", same);
    const incoming = !m.classList.contains("out") && !!m.dataset.from;
    syncMsgAvatar(m, incoming && !same, incoming && same);
  }
}
function updateBubbleTails() {
  keepTypingRowLast();
  const kids = messagesEl.children;
  let prevFrom = null;
  for (let i = 0; i < kids.length; i++) {
    const m = kids[i];
    if (!m.classList || !m.classList.contains("msg")) { prevFrom = null; continue; }
    const next = kids[i + 1];
    const same = !!(next && next.classList.contains("msg") && next.dataset.from && next.dataset.from === m.dataset.from);
    m.classList.toggle("no-tail", same);
    // Received messages all keep a left gutter for the sender avatar. The chip
    // itself rides the message that carries the bubble tail - the last of a run
    // - and sits level with the bubble's bottom edge, so the tail points at it
    // (and stays put while more messages from that sender arrive). The earlier
    // messages of the run get the same gutter as an invisible spacer, which is
    // what keeps every bubble of the run on one left edge.
    const incoming = !m.classList.contains("out") && !!m.dataset.from;
    syncMsgAvatar(m, incoming && !same, incoming && same);
    prevFrom = m.dataset.from || "";
  }
}
/* Keeps one `.msg` node's gutter in step with its sender: creates the letter
   chip, re-letters it after a rename, and swaps between avatar and spacer (or
   removes it entirely for own messages). Senders are opaque nicknames, so the
   chip is just their first letter over their name colour. */
function syncMsgAvatar(wrap, show, spacer) {
  const from = wrap.dataset.from || "";
  let av = wrap.querySelector(":scope > .msgAvatar");
  if (!show && !spacer) { if (av) av.remove(); return; }
  if (!av) {
    av = el("span", "msgAvatar");
    av.setAttribute("aria-hidden", "true");
    wrap.insertBefore(av, wrap.firstChild);
  }
  av.classList.toggle("spacer", !!spacer);
  if (!show) {
    const d = av.querySelector(":scope > .mOnlineDot");
    if (d) d.remove();
    return;
  }
  // Keyed on name *and* picture so a picture arriving later (or being removed)
  // repaints the chip even though the sender's name is unchanged.
  const key = from + "\u0000" + pfpFor(from);
  if (av.dataset.k !== key) {
    av.dataset.k = key;
    paintAvatar(av, from);
  }
  paintAvatarDot(av, from);
}
function paintAvatarDot(av, name) {
  let d = av.querySelector(":scope > .mOnlineDot");
  if (!onlineNames.has(name)) {
    if (d) d.remove();
    return;
  }
  if (!d) {
    d = el("span", "mOnlineDot");
    av.appendChild(d);
  }
  d.classList.remove("off");
}
function refreshAvatarDots() {
  for (const host of msgContainers()) {
    for (const av of host.querySelectorAll(".msgAvatar:not(.spacer)")) {
      if (av.closest("#typingRow")) continue;
      const wrap = av.parentElement;
      paintAvatarDot(av, (wrap && wrap.dataset && wrap.dataset.from) || "");
    }
  }
}
/* First letter or digit of a nickname (so "-=Sky=-" still shows an S), falling
   back to the first character for names with neither. */
function senderInitial(name) {
  const s = String(name == null ? "" : name).trim();
  const m = s.match(/[\p{L}\p{N}]/u);
  return (m ? m[0] : (Array.from(s)[0] || "?")).toUpperCase();
}
const GHOST_BODY = "m278.5 1c-6.1 0.5-13.5 1.3-16.5 1.9-3 0.6-7.8 1.4-10.5 2-2.8 0.5-10.4 2.5-17 4.4-6.6 1.9-16.1 5.1-21 7.2-5 2-12.6 5.5-17 7.7-4.4 2.2-10.7 5.6-14 7.6-3.3 2-9.2 5.9-13 8.6-3.9 2.8-10.8 8.2-15.5 12.2-4.7 3.9-11.7 10.5-15.5 14.5-3.9 4.1-7.9 8.7-9 10.3-1.1 1.6-3.8 5.2-6 8-2.2 2.8-5.7 7.8-7.7 11.1-2 3.3-5.4 9.6-7.6 14-2.2 4.4-5.6 12.3-7.5 17.5-1.9 5.2-4.2 12-5 15-0.9 3-2.1 8.2-2.7 11.5-0.7 3.3-1.6 8.5-2.1 11.5-0.5 3-1.3 30-1.8 60-0.5 30-1.4 59.4-2 65.5-0.7 6-1.6 14.8-2.1 19.5-0.5 4.7-2.1 14.1-3.5 21-1.4 6.9-2.9 14.1-3.4 16-0.6 1.9-1.7 6.2-2.5 9.5-0.9 3.3-2.5 8.9-3.7 12.5-1.1 3.6-2.9 8.7-3.9 11.5-1 2.7-3.5 9.3-5.6 14.5-2 5.2-6.7 16-10.3 24-3.7 8-9.6 19.7-13.3 26-3.6 6.3-7.5 13.3-8.7 15.5-1.2 2.2-4 6.7-6.2 10-2.1 3.3-4.2 6.7-4.6 7.5-0.3 0.8-2.1 3.5-3.9 6-1.8 2.5-3.3 4.8-3.4 5.2 0 0.5-1.5 3.2-3.3 6-1.9 2.9-4.3 6.9-5.5 8.8-1.2 1.9-2.4 5.5-2.8 8-0.4 3-0.1 6.1 0.9 9.5 0.9 2.7 3.1 7.7 4.9 11 1.8 3.2 5.5 7.8 8.3 10.2 2.7 2.4 6.3 5 8 5.8 1.6 0.9 6.6 2.3 11 3.2 5.8 1.1 10.9 1.4 18.5 1 5.8-0.3 12.7-1.1 15.5-1.8 2.7-0.7 9.5-2.5 15-4 5.5-1.5 17.4-5.5 26.5-8.9 9.1-3.4 23-8.3 31-10.9 8-2.7 16.7-5.3 19.5-5.9 2.7-0.7 8.6-1.5 13-1.8 5-0.4 10.6-0.2 15 0.6 3.8 0.7 9.2 2.3 12 3.5 2.7 1.2 8.4 4.4 12.5 7.1 4.1 2.6 10.2 6.9 13.5 9.4 3.3 2.5 9.4 6.2 13.5 8.2 4.1 2 10 4.5 13 5.6 3 1.1 7.6 2.4 10.2 3.1 2.7 0.6 9.2 1.6 14.5 2.2 5.8 0.7 16.5 0.9 26.3 0.6 9.1-0.3 20.1-1.3 24.5-2.2 4.4-0.8 10-2.2 12.5-2.9 2.5-0.8 7.9-2.9 12-4.8 4.1-1.9 12.6-7.1 18.7-11.6 6.2-4.5 14.1-9.7 17.5-11.6 3.5-1.9 8.5-4.1 11.3-4.9 2.7-0.8 8.1-1.8 12-2.2 4.2-0.4 10.2-0.2 15 0.5 4.4 0.6 12 2.2 17 3.6 4.9 1.3 11.5 3.3 14.5 4.5 3 1.2 9.1 3.5 13.5 5.1 4.4 1.6 12.9 4.7 19 6.9 6 2.2 14.6 5.1 19 6.5 4.4 1.4 11.6 3.2 16 4.1 4.8 1 13.2 1.7 21 1.7 8.3 0.1 14.6-0.4 17.5-1.3 2.5-0.7 6.1-2.2 8-3.2 1.9-1 5.9-4.2 8.8-7.1 2.9-2.9 5.3-5.9 5.2-6.6 0-0.6 0.3-1.2 0.7-1.2 0.5 0.1 1.9-2.3 3.2-5.2 1.3-2.9 2.6-7.8 2.9-10.8 0.3-3 0.2-6.6-0.1-8-0.3-1.4-2.9-6-5.7-10.3-2.7-4.2-5-7.9-5-8.2 0-0.3-2-3.5-4.4-7.3-2.4-3.7-8.5-13.7-13.6-22.2-5.1-8.5-12.3-21.4-15.9-28.5-3.7-7.2-9.3-19.3-12.5-27-3.3-7.7-6.5-15.4-7.2-17-0.7-1.7-2.8-7.8-4.8-13.8-2-5.9-4.6-14.2-5.7-18.5-1.2-4.2-3-11.5-4.1-16.2-1-4.7-2.5-12.1-3.3-16.5-0.8-4.4-2.2-14.5-3.1-22.5-1.1-10.4-1.8-30.2-2.4-70.5-0.5-30.8-1.4-59.2-1.9-63-0.6-3.9-1.6-9.5-2.2-12.5-0.6-3-2.2-9.6-3.5-14.5-1.4-5-3-10.1-3.6-11.5-0.6-1.4-1.4-3.4-1.8-4.5-0.4-1.1-2.8-6.4-5.3-11.8-2.6-5.3-4.7-9.9-4.7-10.2 0-0.3-1.2-2.4-2.8-4.8-1.5-2.3-2.9-4.7-3.2-5.2-0.3-0.6-3.7-5.3-7.7-10.5-4-5.2-11-13.4-15.5-18.1-4.6-4.8-12.4-11.9-17.3-15.9-5-4.1-12.6-9.7-17-12.6-4.4-2.9-14.3-8.4-22-12.3-7.7-3.9-14.3-7.1-14.8-7.1-0.4 0-2.2-0.7-4-1.5-1.7-0.8-6.6-2.5-10.7-3.9-4.1-1.3-13.1-3.8-20-5.5-6.9-1.6-16.1-3.5-20.5-4-4.4-0.5-14.5-1.2-22.5-1.4-8-0.3-19.5-0.1-25.5 0.3z";
const GHOST_EYES = "m375.5 144.9c-3.3 1.6-7.2 4.2-8.7 5.7-1.5 1.6-3.7 4-5 5.4-1.2 1.4-3.4 5-4.9 8-1.5 3-3.2 8.2-3.8 11.5-0.6 3.3-1.1 8.5-1.1 11.5 0.1 3 0.7 8 1.4 11 0.7 3 2.3 7.7 3.7 10.4 1.3 2.7 4.5 7.2 7 10 2.5 2.8 7 6.4 10 8.1 4.5 2.4 6.6 2.9 12.4 2.9 4.6 0.1 8.9-0.6 12.5-1.9 3.9-1.4 7.2-3.7 11.5-8 3.3-3.3 7.2-8.5 8.6-11.5 1.5-3 3.2-8 3.9-11 0.9-3.7 1.1-8.6 0.6-15-0.3-5.2-1.1-10-1.6-10.5-0.6-0.6-1-1.8-1-2.8 0-0.9-0.8-3.1-1.8-4.9-0.9-1.8-2.8-4.8-4.1-6.8-1.3-1.9-4.6-5.3-7.5-7.5-2.8-2.2-7.2-4.8-9.9-5.7-2.6-1-7.3-1.8-10.5-1.8-4.1 0.1-7.3 0.9-11.7 2.9zm-171.2-0.6c-1.8 0.7-6 3.2-9.4 5.7-3.3 2.5-7.6 6.7-9.4 9.5-1.8 2.7-4 7.2-4.9 10-1 2.7-2.1 7.9-2.5 11.5-0.5 3.6-0.5 9.3 0 12.7 0.5 3.5 1.8 8.5 2.9 11.3 1.1 2.7 3.2 6.9 4.6 9.2 1.5 2.4 4.1 5.6 5.8 7.2 1.7 1.6 4.8 4 6.8 5.3 2.1 1.2 6.8 2.8 10.5 3.4 5.1 0.8 7.9 0.8 11.3-0.1 2.5-0.6 6.3-2.1 8.5-3.2 2.2-1.2 6.2-4.4 8.8-7.2 2.7-2.8 5.9-7.4 7.2-10.1 1.3-2.8 2.9-7 3.6-9.5 0.7-2.5 1.2-8.3 1.2-13 0.1-5.3-0.6-10.8-1.7-14.5-1-3.3-3.3-8.5-5.1-11.5-1.8-3-5.1-7.2-7.4-9.3-2.3-2-5.1-4.2-6.4-4.8-1.2-0.7-4.2-1.8-6.7-2.5-2.5-0.8-6.8-1.3-9.5-1.3-2.8 0-6.4 0.6-8.2 1.2z";
let ghostSeq = 0;
function isDeletedName(n) { return String(n || "").trim().toLowerCase() === "deleted account"; }
function ghostSvg() {
  const id = "gm" + (++ghostSeq) + Date.now().toString(36);
  return '<svg class="ghostSvg" viewBox="0 0 593 561" width="48" height="45" aria-hidden="true"><defs><mask id="' + id + '"><path d="' + GHOST_BODY + '" fill="#fff"/><path d="' + GHOST_EYES + '" fill="#000"/></mask></defs><path d="' + GHOST_BODY + '" fill="#fcfcfc" mask="url(#' + id + ')"/></svg>';
}
function paintGhost(node) {
  if (!node) return;
  node.textContent = "";
  node.classList.add("hasGhost");
  node.insertAdjacentHTML("beforeend", ghostSvg());
}
let nsfwBotSeq = 0;
function nsfwBotSvg() {
  const id = "nbm" + (++nsfwBotSeq) + Date.now().toString(36);
  return '<svg class="ghostSvg nsfwBotSvg" viewBox="5 5 90 90" width="48" height="48" aria-hidden="true">' +
    '<defs><mask id="' + id + '">' +
      '<rect x="0" y="0" width="100" height="100" fill="#fff"/>' +
      '<line x1="78.2" y1="21.8" x2="21.8" y2="78.2" stroke="#000" stroke-width="13" stroke-linecap="round"/>' +
      '<path d="M34 52.2 Q41.5 54.8 49 51.8" fill="none" stroke="#000" stroke-width="2.2" stroke-linecap="round"/>' +
      '<path d="M43.2 53.2 C45.8 58.5 46.8 64.2 45.8 69.2" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M48.2 53.5 C51.2 58.2 55.2 61.5 59.2 62.8" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M37.8 27.5 C37.6 35 38.6 43 40.2 49.5" fill="none" stroke="#000" stroke-width="1.4" stroke-linecap="round" stroke-opacity="0.4"/>' +
      '<path d="M48 60.5 C52 65.2 57 68.5 62 70.2" fill="none" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-opacity="0.48"/>' +
    '</mask></defs>' +
    '<g mask="url(#' + id + ')">' +
      '<path d="M37.8 23.5 C34.2 23.5 32.6 27 33 34.5 C33.4 41.8 34.4 47.8 35.6 52.5 C39.5 54.2 44.5 54.2 48.2 52.2 C46.6 46 44.8 38.8 43.8 32 C42.8 26 41 23.5 37.8 23.5 Z" fill="#fcfcfc" fill-opacity="0.86"/>' +
      '<path d="M33.8 52 C33.2 50.5 34.8 49.5 36.5 50.3 C40.5 52.2 45 52.2 48.5 50.3 C50 49.5 51.4 50.4 51.8 52 C53.5 58.5 58.5 64.5 64.8 68.5 C66.8 69.8 67.2 72.2 65.6 73.6 C64.2 74.8 61.8 74.8 59.2 74.2 C48.5 71.8 39.8 64.2 34.5 54.5 C33.8 53.3 33.6 52.5 33.8 52 Z" fill="#fcfcfc"/>' +
      '<path d="M34.2 52.5 C38.5 52.5 42.2 53.8 44.2 57.5 C46.2 61.2 47.2 65.5 46.5 68.2 C45.9 70.4 43.2 70.8 41.2 69 C37.5 65.6 34.8 59.5 33.6 54.2 C33.3 53 33.6 52.5 34.2 52.5 Z" fill="#fcfcfc"/>' +
      '<path d="M48.5 51.8 C52.8 53.5 57.2 56.5 59.5 59.8 C60.9 61.8 59.6 64.2 57.2 63.8 C53.8 63.2 50.2 60.5 47.8 56.8 C46.8 55.2 47.2 52.5 48.5 51.8 Z" fill="#fcfcfc" fill-opacity="0.82"/>' +
    '</g>' +
    '<circle cx="50" cy="50" r="40" fill="none" stroke="#fcfcfc" stroke-width="8.5"/>' +
    '<line x1="78.2" y1="21.8" x2="21.8" y2="78.2" stroke="#fcfcfc" stroke-width="8.5" stroke-linecap="round"/>' +
  '</svg>';
}
function paintNsfwBot(node) {
  if (!node) return;
  node.textContent = "";
  node.classList.add("hasGhost");
  node.insertAdjacentHTML("beforeend", nsfwBotSvg());
}
function senderIsBanned(from) {
  if (!from) return false;
  if (bannedNames.has(from)) return true;
  if (!isDeletedName(from)) return false;
  for (const n of bannedNames) if (n && !isDeletedName(n)) return true;
  return false;
}
const CLOCK_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
let _tailSyncQueued = false;
function scheduleTailSync() {
  if (_tailSyncQueued) return;
  _tailSyncQueued = true;
  queueMicrotask(() => {
    _tailSyncQueued = false;
    updateBubbleTails();
    scheduleDaySeps();
    scheduleReplyCounts();
  });
}
const tailObserver = new MutationObserver(scheduleTailSync);
tailObserver.observe(messagesEl, { childList: true });
function translateRealtimeMessage(m, wrap) {
  if (!translateOn || !wrap) return;
  if (isMine(m)) return;
  if (m.t === "chat") {
    const el = wrap.querySelector(".btext");
    if (el && el.dataset.tOrig === undefined && el.dataset.tBusy === undefined) {
      scheduleRealtimeTranslation(el);
    }
  }
}

function showOnlineStatus() {
  onlineSub.textContent = onlineCount === 1 ? "online" : onlineCount + " online";
}

const typers = new Map();
function typingNames() { return [...typers.keys()]; }
function typingLabel(names) {
  if (names.length === 1) return names[0];
  if (names.length === 2) return names[0] + ", " + names[1];
  return names.slice(0, 2).join(", ") + " +" + (names.length - 2);
}
function renderTypingBubble() {
  const names = typingNames();
  const row = document.getElementById("typingRow");
  if (!names.length) {
    if (row) row.remove();
    return;
  }
  const label = typingLabel(names);
  if (!row) {
    const r = el("div", "typingRow");
    r.id = "typingRow";
    if (names.length > 1) {
      const stack = el("span", "typingAvStack");
      names.slice(0, 3).forEach((nm) => stack.appendChild(typingAvatarEl([nm])));
      stack.title = names.join(", ");
      r.appendChild(stack);
    } else {
      r.appendChild(typingAvatarEl(names));
    }
    const b = el("div", "bubble typingBubble");
    const d = el("div", "typingDots");
    for (let i = 0; i < 3; i++) d.appendChild(document.createElement("span"));
    if (names.length < 2) {
      const n = el("span", "typingName");
      const nt = el("span", "typingNameText", label);
      nt.style.color = nameColor(names[0]);
      n.appendChild(nt);
      const who = names[0];
      if (who === "admin") n.appendChild(adminBadgeEl());
      else if (verifiedSet.has(who)) n.appendChild(verifiedBadgeEl());
      b.appendChild(n);
    } else {
      b.title = label + " typing…";
      b.setAttribute("aria-label", label + " typing");
    }
    b.appendChild(d);
    typingOutline(b, names);
    r.appendChild(b);
    messagesEl.appendChild(r);
  } else {
    const b = row.querySelector(":scope > .bubble");
    let stack = row.querySelector(":scope > .typingAvStack");
    let singleAv = row.querySelector(":scope > .msgAvatar");
    if (names.length > 1) {
      if (singleAv) singleAv.remove();
      if (!stack) { stack = el("span", "typingAvStack"); row.insertBefore(stack, row.firstChild); }
      stack.innerHTML = "";
      names.slice(0, 3).forEach((nm) => stack.appendChild(typingAvatarEl([nm])));
      stack.title = names.join(", ");
      const oldName = b.querySelector(".typingName");
      if (oldName) oldName.remove();
      b.title = label + " typing…";
      b.setAttribute("aria-label", label + " typing");
    } else {
      if (stack) stack.remove();
      if (singleAv) singleAv.remove();
      row.insertBefore(typingAvatarEl(names), row.firstChild);
      b.removeAttribute("title");
      b.removeAttribute("aria-label");
      let n = b.querySelector(".typingName");
      if (!n) { n = el("span", "typingName"); b.insertBefore(n, b.firstChild); }
      n.innerHTML = "";
      const nt = el("span", "typingNameText", label);
      nt.style.color = nameColor(names[0]);
      n.appendChild(nt);
      const who = names[0];
      if (who === "admin") n.appendChild(adminBadgeEl());
      else if (verifiedSet.has(who)) n.appendChild(verifiedBadgeEl());
    }
    const nt = row.querySelector(".typingNameText");
    if (nt) { nt.textContent = label; nt.style.color = nameColor(names[0]); }
    const n = row.querySelector(".typingName");
    if (n) {
      const oldBadge = n.querySelector(".verifiedBadgeWrap");
      if (oldBadge) oldBadge.remove();
      if (names.length === 1) {
        const who = names[0];
        if (who === "admin") n.appendChild(adminBadgeEl());
        else if (verifiedSet.has(who)) n.appendChild(verifiedBadgeEl());
      }
    }
    typingOutline(row.querySelector(":scope > .bubble"), names);
  }
}
/* The typing bubble carries the same author stroke as a sent message: gold when
   the admin is typing, blue when a verified user is (admin wins a mixed group). */
function typingOutline(bubble, names) {
  if (!bubble) return;
  const admin = names.indexOf("admin") !== -1;
  const verified = !admin && names.some((n) => verifiedSet.has(n));
  bubble.classList.toggle("adminMsg", admin);
  bubble.classList.toggle("verifiedMsg", verified);
}
/* The typing bubble gets the same left gutter as a received message: the typer's
   own letter chip when one person is typing, a neutral ellipsis chip when
   several are (their names are already spelled out in the bubble). */
function typingAvatarEl(names) {
  const multi = names.length > 1;
  const av = el("span", "msgAvatar");
  av.setAttribute("aria-hidden", "true");
  if (multi) {
    av.textContent = "\u2026";
    av.style.background = glossBg("#9aa0a8");
    av.title = names.join(", ");
  } else {
    paintAvatar(av, names[0]);
  }
  if (!av.querySelector(":scope > .mOnlineDot")) av.appendChild(el("span", "mOnlineDot"));
  return av;
}
/* The typing bubble belongs under the conversation, never wedged between two
   messages - messages arriving after it was drawn would otherwise leave it
   stranded mid-list. Runs from the mutation observer (and therefore settles in
   one extra pass: the move itself queues another, which then finds it last). */
function keepTypingRowLast() {
  const row = document.getElementById("typingRow");
  if (row && row.nextElementSibling) messagesEl.appendChild(row);
}
function noteTyping(name) {
  const t = typers.get(name);
  if (t) clearTimeout(t);
  typers.set(name, setTimeout(() => { typers.delete(name); renderTypingBubble(); }, 6000));
  renderTypingBubble();
}
function stopTyping(name) {
  if (!typers.delete(name)) return;
  renderTypingBubble();
}

const UNREAD_CHEV = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';

function addNewMsgsBanner() {
  roomMessagesEl.querySelectorAll(".unreadBanner").forEach((b) => b.remove());
  if (!lastSeenAt) {
    const latest = maxMsgTsIn(roomMessagesEl);
    if (latest) {
      lastSeenAt = Math.max(Date.now(), latest);
      lsSet(lastSeenKey, String(lastSeenAt));
    }
    return 0;
  }
  let count = 0;
  let firstNew = null;
  for (const n of roomMessagesEl.children) {
    if (!n.classList || !n.classList.contains("msg") || n.classList.contains("out") || n.dataset.placeholder === "1") continue;
    if (n.dataset && n.dataset.ts && Number(n.dataset.ts) > lastSeenAt) {
      count++;
      if (!firstNew) firstNew = n;
    }
  }
  if (!firstNew) return 0;
  const banner = el("div", "unreadBanner");
  banner.appendChild(el("span", "unreadLabel", "Unread Messages"));
  const chev = document.createElement("span");
  chev.innerHTML = UNREAD_CHEV;
  banner.appendChild(chev);
  roomMessagesEl.insertBefore(banner, firstNew);
  return count;
}

function scrollToNewBanner(smooth) {
  const b = messagesEl.querySelector(".unreadBanner");
  if (!b) return false;
  const ct = scrollCtnEl.getBoundingClientRect();
  const r = b.getBoundingClientRect();
  const target = Math.max(0, scrollCtnEl.scrollTop + (r.top - ct.top) - scrollCtnEl.clientHeight / 2);
  if (smooth) animateScrollTo(target);
  else { scrollCtnEl.scrollTop = target; updateScrollBtn(); }
  return true;
}

function applyRename(from, to, uid) {
  if (!from || !to || (from === to && !uid)) return;
  if (uid ? uid === myUid : myName === from) myName = to;
  // Carry the cached picture over to the new name so avatars don't blink out
  // during a rename (the server re-publishes it separately).
  if (from !== to && pfpFor(from)) {
    const pic = pfpMap[from];
    delete pfpMap[from];
    pfpMap[to] = pic;
    savePfpMap();
  }
  const senderEls = [];
  for (const host of msgContainers()) {
    for (const wrap of [...host.children]) {
      if (!wrap.dataset) continue;
      const mm = msgByWrap.get(wrap);
      const target = (uid && mm && mm.uid) ? mm.uid === uid : wrap.dataset.from === from;
      if (!target) continue;
      if (mm) mm.from = to;
      wrap.dataset.from = to;
      applyAuthorOutline(wrap.querySelector(".bubble"), to);
      const sn = wrap.querySelector(".senderName");
      if (sn) senderEls.push(sn);
    }
  }
  for (const sn of senderEls) {
    sn.setAttribute("data-vname", to);
    sn.textContent = to;
    sn.style.color = nameColor(to);
    applyVerifiedToSender(sn);
    const chip = sn.querySelector(".bannedChip");
    if (senderIsBanned(to)) { if (!chip) sn.appendChild(el("span", "bannedChip", "banned")); }
    else if (chip) chip.remove();
  }
  for (const host of msgContainers()) {
    for (const q of host.querySelectorAll(".replyQuote")) {
      const nm = q.querySelector(".rqName");
      if (nm && nm.textContent === from) {
        nm.textContent = to;
        nm.style.color = nameColor(to);
        const bad = nm.querySelector(".adminBadgeWrap");
        if (to === "admin") { if (!bad) nm.appendChild(adminBadgeEl()); }
        else if (bad) bad.remove();
      }
    }
  }
  if (replyToMsg && replyToMsg.from === from) {
    replyToMsg.from = to;
    const nm = replyQuoteBox.querySelector(".rqName");
    if (nm) { nm.textContent = to; nm.style.color = nameColor(to); }
  }
  if (typers.has(from)) {
    const v = typers.get(from);
    typers.delete(from);
    typers.set(to, v);
    renderTypingBubble();
  }
  // A rename follows the person through their private chats too: the open
  // conversation, its stashed copy and its unread badge all move with them.
  if (from !== to) {
    if (dmDom.has(from)) {
      const moved = dmDom.get(from);
      moved.dataset.peer = to;
      dmDom.set(to, moved);
      dmDom.delete(from);
    }
    if (dmScrollTops.has(from)) { dmScrollTops.set(to, dmScrollTops.get(from)); dmScrollTops.delete(from); }
    if (dmFullMsgsByPeer.has(from)) { dmFullMsgsByPeer.set(to, dmFullMsgsByPeer.get(from)); dmFullMsgsByPeer.delete(from); }
    if (dmRenderedStartByPeer.has(from)) { dmRenderedStartByPeer.set(to, dmRenderedStartByPeer.get(from)); dmRenderedStartByPeer.delete(from); }
    if (dmRenderedEndByPeer.has(from)) { dmRenderedEndByPeer.set(to, dmRenderedEndByPeer.get(from)); dmRenderedEndByPeer.delete(from); }
    if (dmUnreadMap[from] != null) { dmUnreadMap[to] = dmUnreadMap[from]; delete dmUnreadMap[from]; saveDmUnread(); }
    for (const t of dmThreads) if (t.peer === from) t.peer = to;
    if (convo.mode === "dm" && convo.peer === from) {
      convo.peer = to;
      // Ownership in the open thread is read off the container's peer stamp, so
      // it has to follow the rename along with the header.
      dmMessagesEl.dataset.peer = to;
      applyHeader();
    }
    updateBackBadge();
    if (peopleOpen) renderPeopleList();
  }
  reclassifyOwnership();
  updateBubbleTails();
}

/* ---- one message, one bubble ----------------------------------------------
   Delivery is at-least-once, and it has to be treated that way: a replayed or
   repeated envelope, a resend after a reconnect, or a message that arrives live
   and then comes back with the room history (a Supabase row - a different id,
   but the sender and the timestamp the sender stamped are the same). Each of
   those used to draw a second bubble: "the same message shows twice, but only
   for new messages". So an arriving message is checked against what is already
   in its container before it is drawn - on id first (the very same envelope),
   then on sender + timestamp (a live copy and its history row). Timestamps are
   unique per message - the sender stamps one per message and the server's send
   rate limit is 200ms - so a match can only ever be the same message. */
function alreadyRendered(host, m) {
  if (!host || !m) return false;
  if (m.t === "system") {
    const txt = String(m.text || "").trim();
    if (!txt) return true;
    const ts = Number(m.ts) || Date.now();
    const kids = host.children;
    let lastSys = null;
    for (let i = kids.length - 1; i >= 0 && i >= kids.length - 12; i--) {
      const n = kids[i];
      if (!n.classList || !n.classList.contains("sys")) continue;
      if (!lastSys) lastSys = n;
      const nTxt = String(n.textContent || "").trim();
      const nTs = Number(n.dataset && n.dataset.ts) || 0;
      if (nTxt === txt && (!nTs || Math.abs(ts - nTs) < 10000)) return true;
    }
    if (lastSys && String(lastSys.textContent || "").trim() === txt) {
      const lTs = Number(lastSys.dataset && lastSys.dataset.ts) || 0;
      if (!lTs || Math.abs(ts - lTs) < 30000) return true;
    }
    return false;
  }
  if (!m.from) return false;
  const id = m.id == null ? "" : String(m.id);
  const ts = Number(m.ts) || 0;
  for (const n of host.children) {
    if (!n.classList || !n.classList.contains("msg")) continue;
    if (id && n.dataset.id === id) return true;
    if (ts && (Number(n.dataset.ts) || 0) === ts && n.dataset.from === m.from) return true;
  }
  return false;
}

function handleMessage(m) {
  if (m.t === "dm") {
    handleDm(m);
  } else if (m.t === "chat" || m.t === "system" || m.t === "img" || m.t === "voice") {
    if (m.t === "system") {
      const stxt = String(m.text || "").trim();
      if (!stxt) return;
      const lm = stxt.match(/^(.+?)\s+left$/i);
      if (lm && lm[1]) stopTyping(lm[1].trim());
    }
    if (historyLoading || !historyLoaded || roomWindowedJump) {
      if (historyBuffer.length >= 200) historyBuffer.shift();
      historyBuffer.push(m);
      if (roomWindowedJump && m.t !== "system") {
        const mine = isMine(m);
        if (mine) {
          removeUploadPlaceholderForHost(roomMessagesEl, m);
          returnRoomToLatest();
        } else {
          if (convo.mode === "room" && m.from) playNotify();
          showMessageNotification(m);
          unreadCount++;
          updateBackBadge();
          updateScrollBtn();
          if (typeof refreshListView === "function") refreshListView();
        }
      }
      return;
    }
    if (m.t === "chat" && (isNsfwBotName(m.from) || String(m.id || "").indexOf("nsfw-bot-") === 0)) {
      if (m.id) _nsfwBotNotifiedKeys.add(String(m.id));
      if (m.ts) _nsfwBotNotifiedKeys.add(String(Number(m.ts) - 1));
      if (m.replyTo) {
        if (m.replyTo.id) _nsfwBotNotifiedKeys.add(String(m.replyTo.id));
        if (m.replyTo.ts) _nsfwBotNotifiedKeys.add(String(Number(m.replyTo.ts)));
      }
    }
    if (alreadyRendered(roomMessagesEl, m)) return;
    if (m.t === "img" && (_nsfwPurgedKeys.has(String(m.id || "")) || _nsfwPurgedKeys.has((m.from || "") + "|" + Number(m.ts)))) {
      removeUploadPlaceholderForHost(roomMessagesEl, m);
      const origSnap = { t: "img", text: "", url: m.url || "", caption: m.caption || "" };
      const dnText = "__deln__" + JSON.stringify({ o: origSnap, b: NSFW_BOT_NAME, f: m.from || "" });
      const effSender = (m.from && bannedNames.has(m.from)) ? "Deleted Account" : (m.from || "");
      if (m.ts && m.from) {
        sbDeleteBy(m.ts, m.from)
          .then(() => sbDeleteBy(m.ts, "Deleted Account"))
          .then(() => sbDeleteDelnoteByTs(m.ts))
          .then(() => sbInsert({ ts: Number(m.ts), sender: effSender, type: "delnote", text: dnText }));
      }
      m = {
        t: "delnote",
        id: m.id,
        from: effSender,
        ts: m.ts,
        orig: origSnap,
        by: NSFW_BOT_NAME
      };
    }
    // Room traffic keeps rendering into the room, even when a private chat is
    // covering it - the room's DOM is never left stale, and its own unread
    // machinery only runs while it is the one on screen.
    const atRoom = convo.mode === "room";
    const wasNearBottom = atRoom && isNearBottom();
    const tabVisible = document.visibilityState !== "hidden";
    const mine = isMine(m);
    if (m.t !== "system" && m.replyTo && m.replyTo.from) replyKvNote(m.replyTo);
    if ((m.t === "chat" || m.t === "img" || m.t === "voice") && mine) {
      removeUploadPlaceholderForHost(roomMessagesEl, m);
    }
    const wrap = atRoom ? addMessageDom(m) : withMsgHost(roomMessagesEl, () => addMessageDom(m));
    if (m.t === "system" && m.text) {
      const presMatch = String(m.text).trim().match(/^(.+?)\s+(joined|left)$/i);
      if (presMatch && presMatch[1]) {
        const targetRaw = presMatch[1].trim();
        const targetLow = targetRaw.toLowerCase();
        const action = presMatch[2].toLowerCase();
        if (action === "left") {
          for (const existing of [...onlineNames]) {
            if (String(existing || "").trim().toLowerCase() === targetLow) {
              onlineNames.delete(existing);
            }
          }
        } else if (action === "joined") {
          let hasMatch = false;
          for (const existing of onlineNames) {
            if (String(existing || "").trim().toLowerCase() === targetLow) {
              hasMatch = true;
              break;
            }
          }
          if (!hasMatch && targetRaw) onlineNames.add(targetRaw);
        }
        refreshAvatarDots();
        if (convo.mode === "dm") applyHeader();
        if (!onlineModal.classList.contains("hide")) renderOnlineList();
        if (typeof syncProfilePage === "function") syncProfilePage();
      }
    }
    if (m.t !== "system" && wrap) translateRealtimeMessage(m, wrap);
    if (m.t === "img" && m.url && typeof nsfwModerateMessage === "function") {
      nsfwModerateMessage({ mode: "room", peer: "", id: m.id, ts: m.ts, from: m.from, url: m.url, caption: m.caption || "", blob: null });
    }
    if (m.t !== "system" && m.from && !mine && atRoom) playNotify();
    showMessageNotification(m);
    if (m.t === "chat" || m.t === "img" || m.t === "voice") stopTyping(m.from);
    if (m.t === "chat" || m.t === "img" || m.t === "voice") {
      if (!atRoom) {
        if (!mine) {
          unreadCount++;
          ensureUnreadBanner(wrap);
          updateBackBadge();
        }
        updateScrollBtn();
      } else if (mine) {
        scrollBottom(true);
        clearUnreadState();
      } else if (wasNearBottom && tabVisible) {
        scrollBottom(true);
        clearUnreadState();
      } else {
        unreadCount++;
        ensureUnreadBanner(wrap);
        showUnreadChip(unreadCount);
        updateBackBadge();
        updateScrollBtn();
      }
    } else if (atRoom) {
      if (wasNearBottom) scrollBottom(true);
      else updateScrollBtn();
    }
    // Keeps the room's row in a wide layout (preview + unread count) current.
    refreshListView();
  } else if (m.t === "rename") {
    applyRename(String(m.from || ""), String(m.to || ""), m.uid || "");
  } else if (m.t === "presence") {
    onlineCount = m.count;
    if (convo.mode !== "dm") showOnlineStatus();
    if (!onlineModal.classList.contains("hide")) renderOnlineList();
    if (socket && socket.rpc && typeof socket.rpc.getOnline === "function") {
      socket.rpc.getOnline("").then((raw) => {
        let list = [];
        try { list = JSON.parse(raw); } catch {}
        if (Array.isArray(list)) {
          onlineNames = new Set(list.map((u) => u && u.name).filter(Boolean));
          onlineCount = onlineNames.size;
          if (convo.mode !== "dm") showOnlineStatus();
          refreshAvatarDots();
          refreshListView();
          if (convo.mode === "dm") applyHeader();
          if (typeof syncProfilePage === "function") syncProfilePage();
          if (isAdmin() && adminSide && !adminSide.classList.contains("hide")) {
            asOnlineUsersCache = list;
            syncAdminOverview();
            renderAdminUsers();
          }
        }
      }).catch(() => {});
    }
  } else if (m.t === "typing") {
    if (convo.mode !== "room") return;
    if (m.uid && myUid ? m.uid === myUid : m.from === myName) return;
    noteTyping(m.from);
  } else if (m.t === "clear") {
    sbClearAll();
    clearedAt = Date.now();
    lsSet(clearedKey, String(clearedAt));
    seenMsgIds.clear();
    // The room is wiped; private chats go too (the server cleared its own
    // region), so any open one is closed rather than left on screen.
    msgByWrapCleanup(roomMessagesEl);
    roomMessagesEl.textContent = "";
    unreadCount = 0;
    unreadChipBtn.classList.add("hide");
    for (const peer of [...dmDom.keys()]) {
      const hold = dmDom.get(peer);
      if (hold) { msgByWrapCleanup(hold); hold.textContent = ""; }
    }
    dmDom.clear();
    dmScrollTops.clear();
    dmFullMsgsByPeer.clear();
    dmRenderedStartByPeer.clear();
    dmRenderedEndByPeer.clear();
    for (const k of Object.keys(dmUnreadMap)) delete dmUnreadMap[k];
    for (const k of Object.keys(dmUnreadBumpAt)) delete dmUnreadBumpAt[k];
    saveDmUnread();
    updateBackBadge();
    dmThreads = [];
    typers.clear();
    if (convo.mode === "dm") { convo = { mode: "people", peer: "" }; openPeople(); }
    else refreshListView();
    scrollBottom();
  } else if (m.t === "del") {
    const n = findMsgDom(String(m.id || ""), m.from || null, m.mts != null ? Number(m.mts) : null);
    if (n) {
      const wasUnread = unreadCount > 0 && !n.classList.contains("out") && Number(n.dataset.ts) > lastSeenAt;
      const wasDelNote = !!n.querySelector(".delnoteText");
      if (n.dataset.ts && n.dataset.from) { sbDeleteBy(n.dataset.ts, n.dataset.from); rxKvDrop(n.dataset.from, n.dataset.ts); }
      if (n.dataset.ts && (wasDelNote || n.dataset.from === "Deleted Account")) sbDeleteDelnoteByTs(n.dataset.ts);
      n.remove();
      scheduleTailSync();
      scheduleReplyCounts();
      if (wasUnread) {
        unreadCount = Math.max(0, unreadCount - 1);
        if (!unreadCount) {
          unreadChipBtn.classList.add("hide");
          roomMessagesEl.querySelectorAll(".unreadBanner").forEach((b) => b.remove());
        } else if (convo.mode === "room") {
          showUnreadChip(unreadCount);
        }
        updateBackBadge();
        refreshListView();
      }
    }
    // Keep an open admin panel's archive list current.
    if (isAdmin() && !adminSide.classList.contains("hide")) loadDeletedMessages();
  } else if (m.t === "delnote") {
    if (isNsfwBotName(m.by)) {
      if (m.id) _nsfwPurgedKeys.add(String(m.id));
      const dts = Number(m.mts) || Number(m.ts) || 0;
      if (m.from && dts) _nsfwPurgedKeys.add(m.from + "|" + dts);
    }
    const n = findMsgDom(String(m.id || ""), m.from || null, m.mts != null ? Number(m.mts) : null);
    if (n) {
      const alreadyDn = !!n.querySelector(".dnLabel");
      const ts = n.dataset.ts;
      const from = n.dataset.from;
      const wasGrouped = n.classList.contains("grouped");
      const dnObj = Object.assign({}, m, { t: "delnote", from: m.from || from || "", ts: Number(ts) || Number(m.mts) || 0 });
      if (!alreadyDn) {
        if (ts && from) {
          if (!isNsfwBotName(m.by) && (m.by === myName || wrapIsMine(n) || isAdmin())) {
            const dnText = (m.orig || m.by) ? "__deln__" + JSON.stringify({ o: m.orig || null, b: m.by || null, f: from }) : null;
            sbDeleteBy(ts, from)
              .then(() => sbDeleteDelnoteByTs(ts))
              .then(() => sbInsert({ ts: Number(ts), sender: from, type: "delnote", text: dnText }));
          }
          rxKvDrop(from, ts);
        }
        n.replaceWith(buildDelNote(dnObj, wasGrouped));
        scheduleTailSync();
        scheduleReplyCounts();
        refreshListView();
      }
      updateQuotesForTarget(dnObj);
    }
    scrollBottom();
    if (isAdmin() && !adminSide.classList.contains("hide")) loadDeletedMessages();
  } else if (m.t === "edit") {
    const n = findMsgDom(String(m.id || ""), m.from || null, m.mts != null ? Number(m.mts) : null);
    if (n) {
      if (n.dataset.ts && n.dataset.from && typeof m.text === "string" && (wrapIsMine(n) || m.from === myName)) sbPatchText(n.dataset.ts, n.dataset.from, m.text);
      const editedObj = msgByWrap.get(n);
      if (editedObj && typeof m.text === "string") {
        if (editedObj.t === "img") editedObj.caption = m.text;
        else editedObj.text = m.text;
      }
      const bubble = n.querySelector(".bubble");
      if (bubble) {
        if (bubble.classList.contains("imgBubble")) {
          let cap = bubble.querySelector(".caption");
          if (m.text) {
            if (cap) cap.innerHTML = linkifyHtml(m.text);
            else {
              cap = el("div", "caption");
              cap.innerHTML = linkifyHtml(m.text);
              bubble.insertBefore(cap, bubble.querySelector(".tsrow"));
            }
          } else if (cap) cap.remove();
          if (bubble.dataset.imgW && bubble.dataset.imgH) {
            applyImgBubbleSizing(bubble, Number(bubble.dataset.imgW), Number(bubble.dataset.imgH), editedObj);
          }
        } else {
          const bt = bubble.querySelector(".btext");
          if (bt) {
            removeTogFor(bt);
            bt.classList.remove("translated");
            delete bt.dataset.tOrig;
            delete bt.dataset.tTrans;
            delete bt.dataset.tBusy;
            delete bt.dataset.tSkip;
            bt.innerHTML = linkifyHtml(m.text);
            syncEmojiClass(bubble, m.text);
            if (translateOn && !n.classList.contains("out")) scheduleRealtimeTranslation(bt);
          }
        }
        const ts = bubble.querySelector(".tsrow");
        if (ts && !ts.querySelector(".editedMark")) {
          ts.insertBefore(el("span", "editedMark", "edited"), ts.firstChild);
        }
      }
      if (editedObj) updateQuotesForTarget(editedObj);
    }
    scrollBottom();
  } else if (m.t === "flag") {
    const n = findMsgDom(String(m.id || ""), m.from || null, m.mts != null ? Number(m.mts) : null);
    if (n) {
      const bubble = n.querySelector(".bubble");
      if (bubble) bubble.classList.toggle("flagged", !!m.flagged);
      n.dataset.flagged = m.flagged ? "1" : "0";
      if (n.dataset.ts && n.dataset.from) sbSetFlag(n.dataset.ts, n.dataset.from, !!m.flagged);
    } else if (m.t === "pin") {
    if (m.pin) renderPinned(m.pin);
  } else if (m.t === "unpin") {
    renderPinned(null);
  }
  } else if (m.t === "react") {
    const ref = { id: m.id || null, from: m.from || null, ts: m.mts != null ? m.mts : m.ts };
    rxRememberNames(m.nm);
    rxSet(ref.from, ref.ts, m.rx);
    rxApply(ref);
  } else if (m.t === "rx_fail") {
    toast("Can't react to that one — it's too old");
    loadReactions();
  } else if (m.t === "ban") {
    const name = String(m.name || "");
    if (!name || isExemptFromBan(name)) return;
    bannedNames.add(name);
    refreshBanUI(name);
    if (name === myName) showBannedModal();
  } else if (m.t === "kick") {
    const name = String(m.name || "").trim();
    if (!name || /^admin$/i.test(name) || isNsfwBotName(name)) return;
    applyKickedUserLocal(name);
    const low = name.toLowerCase();
    if (myName && myName.toLowerCase() === low) {
      if (adminImpersonating) {
        toast("Simulated user \u201C" + myName + "\u201D was kicked \u2014 returning to Admin");
        if (typeof returnToAdminSession === "function") returnToAdminSession();
      } else {
        const kickedName = myName;
        myName = null;
        savedNick = "";
        savedNickApplied = false;
        joinedOnce = false;
        savedLoginAt = 0;
        lsSet(nickKvKey, "");
        lsSet(loginAtKey, "");
        if (root.kv && root.kv.identity) root.kv.identity.delete(nickKvKey).catch(() => {});
        clearSavedPass();
        try { if (socket && socket._room && socket._room.untrack) socket._room.untrack(); } catch (e) {}
        if (typeof clearSel === "function" && selectionMode) clearSel();
        if (typeof closeProfilePage === "function") closeProfilePage(false, { instant: true });
        if (typeof closeSettingsPage === "function") closeSettingsPage({ instant: true });
        updateGate();
        forceNick();
        if (kickedName) {
          nickInput.value = kickedName;
          nickInput.dispatchEvent(new Event("input"));
          nickPassInput.focus();
        }
        const remSec = m.until && Number(m.until) > Date.now() ? Math.ceil((Number(m.until) - Date.now()) / 1000) : 0;
        toast(formatKickMsg(remSec));
      }
    }
  } else if (m.t === "unban") {
    const name = String(m.name || "");
    if (!name) return;
    bannedNames.delete(name);
    refreshBanUI(name);
  } else if (m.t === "you_banned") {
    if (myName && isExemptFromBan(myName)) return;
    showBannedModal();
  } else if (m.t === "protected_logout") {
    const oldName = String(m.name || "");
    myName = null;
    savedNickApplied = false;
    joinedOnce = false;
    clearSavedPass();
    updateGate();
    showProtectedLogoutModal(oldName);
  } else if (m.t === "title") {
    setRoomTitle(m.title);
  } else if (m.t === "icon") {
    applyIcon(m.url);
  } else if (m.t === "pfp") {
    setPfpLocal(String(m.name || ""), String(m.url || ""));
    if (typeof syncProfilePage === "function") syncProfilePage();
  } else if (m.t === "profile") {
    const pname = String(m.name || "").trim();
    if (pname && typeof setProfileLocal === "function") {
      setProfileLocal(pname, String(m.bio || ""), String(m.color || ""));
    }
  } else if (m.t === "verified") {
    const vname = String(m.name || "");
    if (!vname) return;
    verifiedSet.add(vname);
    refreshVerifiedUI();
    if (typeof syncProfilePage === "function") syncProfilePage();
  } else if (m.t === "unverified") {
    const vname = String(m.name || "");
    if (!vname) return;
    verifiedSet.delete(vname);
    refreshVerifiedUI();
    if (typeof syncProfilePage === "function") syncProfilePage();
  }
}

let SB_URL = (typeof window !== "undefined" && window.__SB_API_URL) ||
  (typeof window !== "undefined" && window.location && /^https?:$/i.test(window.location.protocol)
    ? window.location.origin + "/sb"
    : "https://yvqndfyiwkegxkeolvoh.supabase.co");
let SB_KEY = (typeof window !== "undefined" && window.__SB_KEY) || "sb_publishable_AVPKoEterodpUPjlLCn3RA_d6q3ZJNn";
const SB_H = { apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "Content-Type": "application/json", Prefer: "return=minimal" };
const sbReadyP = (typeof window !== "undefined" && window.__sbConfigReady)
  ? window.__sbConfigReady.then(() => {
      if (window.__SB_API_URL) SB_URL = window.__SB_API_URL;
      if (window.__SB_KEY) {
        SB_KEY = window.__SB_KEY;
        SB_H.apikey = SB_KEY;
        SB_H.Authorization = "Bearer " + SB_KEY;
      }
    }).catch(() => {})
  : Promise.resolve();
async function sbInsert(row) { try { await sbReadyP; await fetch(SB_URL + "/rest/v1/messages", { method: "POST", headers: SB_H, body: JSON.stringify(row) }); } catch (e) {} }
async function sbDeleteBy(ts, sender) { try { await sbReadyP; await fetch(SB_URL + "/rest/v1/messages?ts=eq." + encodeURIComponent(ts) + "&sender=eq." + encodeURIComponent(sender), { method: "DELETE", headers: SB_H }); } catch (e) {} }
async function sbDeleteDelnoteByTs(ts) { try { await sbReadyP; await fetch(SB_URL + "/rest/v1/messages?ts=eq." + encodeURIComponent(ts) + "&type=eq.delnote", { method: "DELETE", headers: SB_H }); } catch (e) {} }
async function sbPatchText(ts, sender, text) { try { await sbReadyP; await fetch(SB_URL + "/rest/v1/messages?ts=eq." + encodeURIComponent(ts) + "&sender=eq." + encodeURIComponent(sender), { method: "PATCH", headers: SB_H, body: JSON.stringify({ text }) }); } catch (e) {} }
async function sbSetFlag(ts, sender, flagged) { try { await sbReadyP; await fetch(SB_URL + "/rest/v1/messages?ts=eq." + encodeURIComponent(ts) + "&sender=eq." + encodeURIComponent(sender), { method: "PATCH", headers: SB_H, body: JSON.stringify({ flagged }) }); } catch (e) {} }
async function sbRenameMyRows(oldName, newName) {
  // Own rows are recognised by the sent-timestamp ledger, plus anything the
  // chat is currently rendering as ours (covers messages sent before the
  // ledger existed / from another tab). Never matched on name alone - that
  // used to relabel other people's history.
  const set = new Set([...mySentTs]);
  // Room rows only - the private-chat mirror is keyed on the pair, not on a
  // sender/ts pair, so a rename re-keys it separately (sbRenameDmMirror).
  for (const wrap of roomMessagesEl.children) {
    if (wrap.dataset && wrap.dataset.ts && wrapIsMine(wrap)) set.add(String(wrap.dataset.ts));
  }
  const ts = [...set];
  if (!ts.length) return;
  for (let i = 0; i < ts.length; i += 40) {
    const list = ts.slice(i, i + 40).map((t) => encodeURIComponent(t)).join(",");
    let q = SB_URL + "/rest/v1/messages?ts=in.(" + list + ")";
    if (oldName) q += "&sender=eq." + encodeURIComponent(oldName);
    try { await fetch(q, { method: "PATCH", headers: SB_H, body: JSON.stringify({ sender: newName }) }); } catch (e) {}
  }
}
function renameMyDomMessages(newName) {
  for (const host of msgContainers()) {
    for (const wrap of [...host.children]) {
      if (!wrap.dataset || !wrap.classList.contains("msg")) continue;
      if (!wrapIsMine(wrap)) continue;
      wrap.dataset.from = newName;
      const mm = msgByWrap.get(wrap);
      if (mm) mm.from = newName;
    }
  }
}
/* ---- private chats, mirrored into the Supabase history table --------------
   Room history has always been mirrored here (sbInsert), but private chats
   lived only in the server's DM region, which caps each thread at
   DM_MSGS_MAX (150) messages and evicts whole threads once the region fills -
   so a busy conversation lost its oldest messages. Every DM message is now
   written here too, in the same `messages` table (the only table this
   generator has), under a `type` of "dm." + a hash of the two names. That one
   trick keeps the row out of every room query (they all filter
   `type=not.like.dm.*`) while still letting a single conversation - and only
   that conversation - be fetched back by key. The content kind, the message id
   and any reply context ride in `reply_to` as JSON, which also keeps the two
   names readable there for later diagnosis.
   This is a mirror, never the source of truth: every write is best-effort and
   swallows its own errors, and the server's DM region still drives the live
   thread. When a thread is opened, whatever Supabase holds for that pair is
   merged in behind the server's copy, so the scrollback outlives the cap. */
const SB_DM_ON = true;
async function dmThreadKey(a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x + "\u0000" + y));
  let h = "";
  for (const byte of new Uint8Array(digest)) h += byte.toString(16).padStart(2, "0");
  return "dm." + h.slice(0, 32);
}
function sbDmMeta(peer, payload) {
  const [a, b] = myName < peer ? [myName, peer] : [peer, myName];
  const meta = { a, b, s: payload.sub || "chat" };
  if (payload.id) meta.id = String(payload.id);
  if (payload.replyTo) meta.rp = payload.replyTo;
  return meta;
}
// A sent message: one row. `sender` is the author, `text` doubles as the image
// caption (exactly as the room's img rows do), and the pair/hash keep the row
// addressable without a dedicated table.
async function sbDmMirrorSend(peer, payload) {
  if (!SB_DM_ON || !peer || !payload || !payload.sub || !payload.ts) return;
  try {
    await sbReadyP;
    const row = {
      ts: Number(payload.ts), sender: myName, type: await dmThreadKey(myName, peer),
      text: null, url: null, dur: null, size: null,
      reply_to: JSON.stringify(sbDmMeta(peer, payload)), flagged: false
    };
    if (payload.sub === "img") { row.url = String(payload.url || ""); if (payload.caption) row.text = String(payload.caption); }
    else if (payload.sub === "voice") { row.url = String(payload.url || ""); row.dur = Number(payload.dur) || 0; row.size = Number(payload.size) || 0; }
    else row.text = String(payload.text || "");
    await fetch(SB_URL + "/rest/v1/messages", { method: "POST", headers: SB_H, body: JSON.stringify(row) });
  } catch (e) {}
}
// An edit: only the author can make one, so the key is always the author's own
// pair and (type, ts) pinpoints the row.
async function sbDmMirrorEdit(peer, payload) {
  if (!SB_DM_ON || !peer || !payload || !payload.ts) return;
  try {
    await sbReadyP;
    const q = SB_URL + "/rest/v1/messages?type=eq." + (await dmThreadKey(myName, peer)) + "&ts=eq." + Number(payload.ts);
    await fetch(q, { method: "PATCH", headers: SB_H, body: JSON.stringify({ text: String(payload.text || "") }) });
  } catch (e) {}
}
// An unsend: same addressing. The message is dropped from the mirror too, so
// Supabase matches the thread - the deleted-message archive on the server is
// still the only record of it (see the DEL region).
async function sbDmMirrorDelete(peer, msg) {
  if (!SB_DM_ON || !peer || !msg || !msg.ts) return;
  try {
    await sbReadyP;
    const q = SB_URL + "/rest/v1/messages?type=eq." + (await dmThreadKey(myName, peer)) + "&ts=eq." + Number(msg.ts);
    await fetch(q, { method: "DELETE", headers: SB_H });
  } catch (e) {}
}
// "Delete the whole conversation for both of you" removes its mirror as well.
async function sbDmMirrorClear(peer) {
  if (!SB_DM_ON || !peer) return;
  try {
    await sbReadyP;
    await fetch(SB_URL + "/rest/v1/messages?type=eq." + (await dmThreadKey(myName, peer)), { method: "DELETE", headers: SB_H });
  } catch (e) {}
}
// Everything Supabase holds for one pair, oldest first (paginated past PostgREST row caps). `owner` defaults to you.
async function sbDmFetch(peer, owner) {
  const key = await dmThreadKey(owner || myName, peer);
  const all = [];
  const batchSize = 500;
  let cursorTs = 0;
  for (let page = 0; page < 200; page++) {
    let url = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&type=eq." + key + "&order=ts.asc&limit=" + batchSize;
    if (cursorTs > 0) url += "&ts=gt." + cursorTs;
    const rows = await sbFetchRows(url);
    if (!rows.length) break;
    all.push(...rows);
    const maxTs = Number(rows[rows.length - 1] && rows[rows.length - 1].ts) || 0;
    if (rows.length < batchSize || !maxTs || maxTs <= cursorTs) break;
    cursorTs = maxTs;
  }
  return all;
}
function sbDmRowToMsg(row) {
  let meta = {};
  try { meta = JSON.parse(row.reply_to || "{}"); } catch (e) {}
  const kind = meta.s === "img" || meta.s === "voice" ? meta.s : "chat";
  const m = { t: kind, from: row.sender, ts: Number(row.ts) || 0, sb: true, id: meta.id ? "sb-" + meta.id : "sb-dm-" + row.id };
  if (kind === "chat") m.text = row.text || "";
  else if (kind === "img") { m.url = row.url || ""; if (row.text) m.caption = row.text; }
  else { m.url = row.url || ""; m.dur = Number(row.dur) || 0; m.size = Number(row.size) || 0; }
  if (meta.rp) m.replyTo = meta.rp;
  return m;
}
async function sbDmFetchMsgs(peer, owner) {
  let rows = [];
  try { rows = await sbDmFetch(peer, owner); } catch (e) { rows = []; }
  return rows.map(sbDmRowToMsg).filter(Boolean);
}
// Stitch the mirror's messages into the server's copy. Server copies win on a
// shared timestamp because they carry the uid, caption and reply fields the
// mirror does not, and the whole thing comes back in chronological order.
function mergeDmMsgs(msgs, extra) {
  const list = Array.isArray(msgs) ? msgs.slice() : [];
  if (!Array.isArray(extra) || !extra.length) return list;
  const seen = new Set(list.map((m) => Number(m && m.ts) || 0));
  for (const m of extra) {
    if (!m || seen.has(Number(m.ts) || 0)) continue;
    seen.add(Number(m.ts) || 0);
    list.push(m);
  }
  return list.sort((x, y) => (Number(x.ts) || 0) - (Number(y.ts) || 0));
}
// The server hands over the newest DM_MSGS_MAX messages; this bolts the rest of
// the conversation on in front of them.
async function dmHistoryWithSupabase(peer, msgs, owner) {
  if (!SB_DM_ON) return Array.isArray(msgs) ? msgs.slice() : [];
  return mergeDmMsgs(msgs, await sbDmFetchMsgs(peer, owner));
}
// A rename changes the hash the mirror is keyed on, so the pair's rows have to
// be re-keyed or that conversation's scrollback is orphaned. Both sides' rows
// carry the same key, so patching by (type, author) moves the whole pair. Only
// the peers in the thread list are handled - those are the conversations this
// client can see and open.
async function sbRenameDmMirror(oldName, newName) {
  if (!SB_DM_ON || !oldName || !newName || oldName === newName) return;
  const peers = [...new Set((dmThreads || []).map((t) => t && t.peer).filter(Boolean))];
  for (const peer of peers) {
    const oldKey = await dmThreadKey(oldName, peer);
    const newKey = await dmThreadKey(newName, peer);
    if (oldKey === newKey) continue;
    try {
      await fetch(SB_URL + "/rest/v1/messages?type=eq." + oldKey + "&sender=eq." + encodeURIComponent(oldName), { method: "PATCH", headers: SB_H, body: JSON.stringify({ sender: newName }) });
      await fetch(SB_URL + "/rest/v1/messages?type=eq." + oldKey, { method: "PATCH", headers: SB_H, body: JSON.stringify({ type: newKey }) });
    } catch (e) {}
  }
}
// Self-healing backfill: a message sent before the mirror existed (or while it
// was briefly unreachable) is written the first time its author opens the
// thread. Only the author's own messages are written - the peer's client mirrors
// theirs - so this can never double-write a message that arrived from the other
// side. Best-effort like every other mirror write.
async function sbDmBackfill(peer, msgs, owner) {
  if (!SB_DM_ON || !peer || !Array.isArray(msgs) || !msgs.length) return;
  const me = owner || myName;
  let have = new Set();
  try { have = new Set((await sbDmFetchMsgs(peer, me)).map((m) => Number(m.ts) || 0)); } catch (e) { have = new Set(); }
  const key = await dmThreadKey(me, peer);
  const rows = [];
  for (const m of msgs) {
    if (!m || m.from !== me) continue;
    const ts = Number(m.ts) || 0;
    if (!ts || have.has(ts)) continue;
    have.add(ts);
    const sub = m.t === "img" || m.t === "voice" ? m.t : "chat";
    const row = {
      ts, sender: me, type: key, text: null, url: null, dur: null, size: null,
      reply_to: JSON.stringify(sbDmMeta(peer, { sub, id: m.id, replyTo: m.replyTo })), flagged: false
    };
    if (sub === "chat") row.text = String(m.text || "");
    else if (sub === "img") { row.url = String(m.url || ""); if (m.caption) row.text = String(m.caption); }
    else { row.url = String(m.url || ""); row.dur = Number(m.dur) || 0; row.size = Number(m.size) || 0; }
    rows.push(row);
  }
  if (!rows.length) return;
  try { await fetch(SB_URL + "/rest/v1/messages", { method: "POST", headers: SB_H, body: JSON.stringify(rows) }); } catch (e) {}
}
function sbDeleteDom(id) {
  for (const host of msgContainers()) {
    for (const n of [...host.children]) {
      if (n.dataset && n.dataset.id === id) {
        if (n.dataset.from && !wrapIsMine(n) && !isAdmin()) return false;
        const wasDelNote = !!n.querySelector(".delnoteText");
        if (n.dataset.ts && n.dataset.from) sbDeleteBy(n.dataset.ts, n.dataset.from);
        if (n.dataset.ts && (wasDelNote || n.dataset.from === "Deleted Account")) sbDeleteDelnoteByTs(n.dataset.ts);
        n.remove();
        scheduleTailSync();
        scheduleReplyCounts();
        return true;
      }
    }
  }
  return false;
}
function flagMsgDom(id) {
  for (const host of msgContainers()) {
    for (const n of [...host.children]) {
      if (n.dataset && n.dataset.id === id) {
        const bubble = n.querySelector(".bubble");
        const newState = bubble ? !bubble.classList.contains("flagged") : true;
        if (bubble) bubble.classList.toggle("flagged", newState);
        n.dataset.flagged = newState ? "1" : "0";
        if (n.dataset.ts && n.dataset.from) sbSetFlag(n.dataset.ts, n.dataset.from, newState);
        return newState;
      }
    }
  }
  return null;
}
// Clearing the room history must not touch the private-chat mirror: a clear is
// a room action, and the server's own clearAll preserves DMs too.
async function sbClearAll() { try { await fetch(SB_URL + "/rest/v1/messages?type=not.like.dm.*", { method: "DELETE", headers: SB_H }); } catch (e) {} }
function serializeRoomReply(r) {
  if (!r || (!r.id && !r.from && !r.text && !r.url)) return null;
  return JSON.stringify({
    id: String(r.id || ""),
    from: String(r.from || "").slice(0, 40),
    t: r.t || "chat",
    by: r.by ? String(r.by).slice(0, 40) : undefined,
    text: String(r.text || "").slice(0, 500),
    url: String(r.url || "").slice(0, 500),
    dur: Number(r.dur) || 0,
    size: Number(r.size) || 0,
    ts: Number(r.ts) || 0,
  });
}
function parseRoomReply(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (s.charAt(0) === "{") {
    try {
      let rp = JSON.parse(s);
      if (rp && rp.rp && typeof rp.rp === "object") rp = rp.rp;
      if (rp && typeof rp === "object" && (rp.id || rp.from || rp.text || rp.url)) {
        const out = {
          id: String(rp.id || ""),
          from: String(rp.from || ""),
          t: rp.t || "chat",
          by: rp.by ? String(rp.by) : undefined,
          text: String(rp.text || ""),
          url: String(rp.url || ""),
          dur: Number(rp.dur) || 0,
          size: Number(rp.size) || 0,
          ts: Number(rp.ts) || 0,
        };
        if (!out.ts && out.id) {
          const lm = out.id.match(/^(\d{12,15})-\d+$/);
          if (lm) out.ts = Number(lm[1]) || 0;
        }
        return out;
      }
    } catch (e) {}
  }
  const out = { id: s };
  const lm = s.match(/^(\d{12,15})-\d+$/);
  if (lm) out.ts = Number(lm[1]) || 0;
  return out;
}
function isReplyIncomplete(r) {
  if (!r) return false;
  if (!r.from) return true;
  if (r.t === "img" || r.t === "voice" || r.t === "delnote") return false;
  return !String(r.text || "").trim();
}
function applyTargetToReply(r, t) {
  if (!r || !t) return false;
  if (t.t === "delnote") {
    r.from = String(t.from || r.from || "");
    r.t = "delnote";
    if (t.by) r.by = String(t.by);
    r.text = delNoteLabelText(t.by || r.by);
    r.url = "";
    r.dur = 0;
    r.size = 0;
    if (t.ts) r.ts = Number(t.ts) || r.ts || 0;
    if (t.id) r.resolvedId = String(t.id);
    return true;
  }
  r.from = String(t.from || r.from || "");
  r.t = t.t || "chat";
  r.text = t.t === "img" ? String(t.caption || t.text || "") : String(t.text || "");
  r.url = String(t.url || "");
  r.dur = Number(t.dur) || 0;
  r.size = Number(t.size) || 0;
  if (t.ts) r.ts = Number(t.ts) || r.ts || 0;
  if (t.id) r.resolvedId = String(t.id);
  return true;
}
function findMsgById(id, from, ts) {
  const sid = id ? String(id) : "";
  const nts = Number(ts) || 0;
  let best = null;
  let bestDiff = Infinity;
  for (const [, mm] of msgByWrap) {
    if (!mm) continue;
    if (sid && String(mm.id) === sid) return mm;
    if (nts && mm.ts) {
      const diff = Math.abs((Number(mm.ts) || 0) - nts);
      const sameAuthor = !from || mm.from === from || mm.from === "Deleted Account" || from === "Deleted Account";
      if (sameAuthor && diff === 0) return mm;
      if (sameAuthor && diff <= 2000 && diff < bestDiff) { best = mm; bestDiff = diff; }
    }
  }
  return best;
}
function findMsgDom(id, from, mts) {
  // Every conversation's rendered DOM, so a room-side delete still lands while
  // a private chat is covering the room (and vice versa).
  for (const host of msgContainers()) {
    for (const n of [...host.children]) {
      if (!n.dataset) continue;
      if (id && n.dataset.id === id) return n;
      if (mts != null && n.dataset.ts && Number(n.dataset.ts) === Number(mts) && (!from || n.dataset.from === from || n.dataset.from === "Deleted Account" || from === "Deleted Account")) return n;
    }
  }
  return null;
}
function enrichReply(m) {
  if (m && m.replyTo && (m.replyTo.id || m.replyTo.ts)) {
    const r = m.replyTo;
    const t = findMsgById(r.id, r.from, r.ts);
    if (t) {
      applyTargetToReply(r, t);
    } else if (isReplyIncomplete(r)) {
      // The quoted message isn't loaded (its row is on another page, or it was
      // only ever seen live) - fall back to the snapshot this browser kept in kv.
      const s = replyKvGet(r.id, r.ts);
      if (s) applyTargetToReply(r, s);
    }
  }
  return m;
}
function updateQuotesForTarget(target) {
  if (!target) return;
  const tid = String(target.id || "");
  const tfrom = String(target.from || "");
  const tts = Number(target.ts) || 0;
  for (const host of msgContainers()) {
    for (const n of host.children) {
      const mm = msgByWrap.get(n);
      if (!mm || !mm.replyTo) continue;
      const r = mm.replyTo;
      const match = (tid && (r.id === tid || r.resolvedId === tid))
        || (tts && r.ts && Math.abs(r.ts - tts) <= 1500 && (!r.from || r.from === tfrom));
      if (!match) continue;
      if (applyTargetToReply(r, target)) {
        const q = n.querySelector(".replyQuote");
        if (q) paintReplyQuoteEl(q, r, nameColor(r.from));
        replyKvNote(r);
      }
    }
  }
}
function rehydrateReplyQuotesInDom(host, maxNodes) {
  const box = host || roomMessagesEl;
  if (!box) return;
  const kids = box.children;
  const limit = maxNodes ? Math.min(kids.length, maxNodes) : kids.length;
  for (let i = 0; i < limit; i++) {
    const n = kids[i];
    const mm = msgByWrap.get(n);
    if (!mm || !mm.replyTo || !isReplyIncomplete(mm.replyTo)) continue;
    enrichReply(mm);
    if (!isReplyIncomplete(mm.replyTo)) {
      const q = n.querySelector(".replyQuote");
      if (q) paintReplyQuoteEl(q, mm.replyTo, nameColor(mm.replyTo.from));
    }
  }
}
const replyFetchTried = new Set();
async function resolveMissingReplies(host, maxNodes) {
  const box = host || roomMessagesEl;
  if (!box) return;
  const sbTargets = new Map();
  const liveTargets = [];
  const kids = box.children;
  const limit = maxNodes ? Math.min(kids.length, maxNodes) : kids.length;
  for (let i = 0; i < limit; i++) {
    const n = kids[i];
    const mm = msgByWrap.get(n);
    if (!mm || !mm.replyTo || !isReplyIncomplete(mm.replyTo)) continue;
    const r = mm.replyTo;
    const key = String(r.id || "");
    if (!key || replyFetchTried.has(key)) continue;
    const sbM = key.match(/^sb-(\d+)$/);
    if (sbM) {
      const numId = sbM[1];
      if (!sbTargets.has(numId)) sbTargets.set(numId, []);
      sbTargets.get(numId).push({ wrap: n, msg: mm });
      continue;
    }
    const liveM = key.match(/^(\d{12,15})-\d+$/);
    if (liveM) {
      liveTargets.push({ wrap: n, msg: mm, key, tsHint: Number(liveM[1]) || 0 });
    }
  }
  const resolved = [];
  if (sbTargets.size) {
    const ids = [...sbTargets.keys()];
    for (const numId of ids) replyFetchTried.add("sb-" + numId);
    for (let i = 0; i < ids.length; i += 40) {
      const chunk = ids.slice(i, i + 40);
      const url = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&id=in.(" + chunk.join(",") + ")";
      const rows = await sbFetchRows(url);
      for (const row of rows) {
        const targetMsg = sbRowToMsg(row);
        if (!targetMsg) continue;
        const waiters = sbTargets.get(String(row.id)) || [];
        for (const w of waiters) resolved.push({ wrap: w.wrap, msg: w.msg, target: targetMsg });
      }
    }
  }
  if (liveTargets.length) {
    const byKey = new Map();
    for (const item of liveTargets) {
      replyFetchTried.add(item.key);
      if (!byKey.has(item.key)) byKey.set(item.key, { tsHint: item.tsHint, items: [] });
      byKey.get(item.key).items.push(item);
    }
    const entries = [...byKey.values()];
    for (let i = 0; i < entries.length; i += 10) {
      const chunk = entries.slice(i, i + 10);
      const clauses = chunk.map((e) => "and(ts.gte." + (e.tsHint - 3000) + ",ts.lte." + (e.tsHint + 3000) + ")");
      const url = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&" + SB_ROOM_ONLY + "&or=(" + clauses.join(",") + ")&limit=100";
      const rows = await sbFetchRows(url);
      const parsed = rows.map(sbRowToMsg).filter(Boolean);
      for (const e of chunk) {
        for (const item of e.items) {
          let best = null;
          let bestDiff = Infinity;
          for (const cand of parsed) {
            if (cand.id === item.msg.id) continue;
            if (cand.ts && item.msg.ts && Number(cand.ts) === Number(item.msg.ts) && cand.from === item.msg.from) continue;
            const diff = Math.abs((Number(cand.ts) || 0) - e.tsHint);
            if (diff <= 3000 && diff < bestDiff) { best = cand; bestDiff = diff; }
          }
          if (best) resolved.push({ wrap: item.wrap, msg: item.msg, target: best });
        }
      }
    }
  }
  for (const hit of resolved) {
    const r = hit.msg.replyTo;
    if (applyTargetToReply(r, hit.target)) {
      const q = hit.wrap.querySelector(".replyQuote");
      if (q) paintReplyQuoteEl(q, r, nameColor(r.from));
      replyKvNote(r);
    }
  }
}
function sbRowToMsg(row) {
  const base = { id: "sb-" + row.id, from: row.sender, ts: row.ts, flagged: !!row.flagged };
  const parsedRp = parseRoomReply(row.reply_to);
  if (parsedRp) base.replyTo = parsedRp;
  if (row.type === "delnote") {
    const out = Object.assign(base, { t: "delnote" });
    if (row.text && String(row.text).indexOf("__deln__") === 0) {
      try {
        const p = JSON.parse(String(row.text).slice(8));
        // Newer rows wrap the original with the deleter's name; older ones are
        // the bare original.
        if (p && typeof p === "object" && ("o" in p || "b" in p)) {
          if (p.o) out.orig = p.o;
          if (p.b) out.by = String(p.b);
        } else if (p) out.orig = p;
      } catch (e) {}
    }
    return out;
  }
  if (row.type === "chat") return Object.assign(base, { t: "chat", text: row.text || "" });
  if (row.type === "img") return Object.assign(base, { t: "img", url: row.url || "", caption: row.text || undefined });
  if (row.type === "voice") return Object.assign(base, { t: "voice", url: row.url || "", dur: row.dur || 0, size: row.size || 0 });
  return null;
}

// ---------- incremental history loading ----------
// Only a few recent messages load on open (all unread ones plus the newest page),
// and older messages load progressively when the user scrolls up to the top.
const HISTORY_SEL = "id,ts,sender,type,text,url,dur,size,reply_to,flagged";
// Private-chat rows share this table, tagged "dm.<hash>" (see SB_DM_ON). Room
// queries must exclude them or a busy DM could starve the room's paging: a page
// of 25 rows would come back all-DM, leave nothing to render, and end the
// scrollback early.
const SB_ROOM_ONLY = "type=not.like.dm.*";
async function sbFetchRows(url) {
  await sbReadyP;
  const resolvedUrl = url.replace("https://yvqndfyiwkegxkeolvoh.supabase.co", SB_URL);
  let r = await fetch(resolvedUrl, { headers: SB_H }).then(r => r.json()).catch(() => null);
  if (!Array.isArray(r)) {
    r = await fetch(resolvedUrl.replace(HISTORY_SEL, "id,ts,sender,type,text,url,dur,size,reply_to"), { headers: SB_H }).then(r => r.json()).catch(() => null);
  }
  return Array.isArray(r) ? r : [];
}
function sbFetchOlder(cursorTs, limit) {
  let q = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&" + SB_ROOM_ONLY + "&order=ts.desc&limit=" + limit;
  if (cursorTs) q += "&ts=lt." + cursorTs;
  return sbFetchRows(q);
}
function rowTs(row) { return Number(row && row.ts) || 0; }
function rowDomWorth(row) {
  if (row.type === "delnote") return true;
  if (row.type === "chat" && row.text && String(row.text).trim()) return true;
  if (row.type === "img" && row.url) return true;
  if (row.type === "voice" && row.url) return true;
  return false;
}
function showOlderLoader(on) {
  if (!olderLoader) return;
  olderLoader.classList.toggle("hide", !on);
}
function firstRealNode() {
  for (const n of roomMessagesEl.children) {
    if (n.id === "stickyDateWrap") continue;
    if (n.classList.contains("sep") || n.classList.contains("unreadBanner")) continue;
    return n;
  }
  return null;
}
function renderRowsInto(rows) {
  let count = 0;
  const frag = document.createDocumentFragment();
  const newBubbles = [];
  let prevFrom = withMsgHost(roomMessagesEl, () => lastMessageFrom());
  for (const row of rows) {
    try {
      const id = "sb-" + row.id;
      if (seenMsgIds.has(id)) continue;
      seenMsgIds.add(id);
      if (clearedAt && rowTs(row) <= clearedAt) continue;
      const m = enrichReply(sbRowToMsg(row));
      if (!m) continue;
      // A live copy of this message may already be on screen (it arrived while
      // the fetch was in flight, or it was drawn from the buffer). The row is
      // remembered above either way, so it can never be drawn twice.
      if (alreadyRendered(roomMessagesEl, m)) continue;
      const grouped = !!(prevFrom && m.from && prevFrom === m.from);
      const wrap = withMsgHost(roomMessagesEl, () => buildMessageDom(m, grouped));
      wrap.classList.add("noAnim");
      frag.appendChild(wrap);
      const b = wrap && wrap.querySelector ? wrap.querySelector(".bubble") : null;
      if (b) newBubbles.push(b);
      prevFrom = m.from || null;
      count++;
    } catch (e) { console.error("render-sb-row", row.id, e); }
  }
  if (count) {
    roomMessagesEl.appendChild(frag);
    scheduleLongSyncBatch(newBubbles);
  }
  return count;
}
function prependRows(rows) {
  const frag = document.createDocumentFragment();
  const newBubbles = [];
  const ref = firstRealNode();
  const refMsg = (ref && ref.classList.contains("msg")) ? (msgByWrap.get(ref) || null) : null;
  let prev = null;
  let count = 0;
  for (const row of rows) {
    const id = "sb-" + row.id;
    if (seenMsgIds.has(id)) continue;
    seenMsgIds.add(id);
    if (clearedAt && rowTs(row) <= clearedAt) continue;
    const m = enrichReply(sbRowToMsg(row));
    if (!m) continue;
    const grouped = !!(prev && prev.from === m.from);
    const wrap = withMsgHost(roomMessagesEl, () => buildMessageDom(m, grouped));
    wrap.classList.add("noAnim");
    frag.appendChild(wrap);
    const b = wrap && wrap.querySelector ? wrap.querySelector(".bubble") : null;
    if (b) newBubbles.push(b);
    prev = m;
    count++;
  }
  if (!count) return 0;
  if (ref) {
    roomMessagesEl.insertBefore(frag, ref);
    if (prev && refMsg && prev.from && prev.from === refMsg.from) {
      ref.classList.add("grouped");
      const refSn = ref.querySelector(".bubble > .senderName");
      if (refSn) refSn.remove();
    }
  } else {
    roomMessagesEl.appendChild(frag);
  }
  scheduleLongSyncBatch(newBubbles);
  return count;
}
function maybeLoadOlder() {
  if (convo.mode !== "room") return;
  if (loadingOlder || allOlderLoaded || !oldestLoadedTs) return;
  if (scrollCtnEl.scrollTop < OLDER_TRIGGER_PX) loadOlder();
}
let olderFailures = 0;
async function loadOlder() {
  if (loadingOlder || allOlderLoaded) return;
  loadingOlder = true;
  showOlderLoader(true);
  let added = 0;
  try {
    const prevOldest = oldestLoadedTs;
    const rows = await sbFetchOlder(oldestLoadedTs, OLDER_PAGE);
    if (!rows.length) { allOlderLoaded = true; return; }
    const minTs = Math.min.apply(null, rows.map(rowTs).filter((t) => t > 0));
    if (isFinite(minTs)) oldestLoadedTs = Math.min(oldestLoadedTs || Infinity, minTs);
    const real = rows.filter(rowDomWorth).reverse();
    if (real.length) {
      // Measure scroll right BEFORE inserting (not before the async network await)
      const prevScrollHeight = roomScrollCtn.scrollHeight;
      const prevScrollTop = roomScrollCtn.scrollTop;
      showOlderLoader(false);
      added = prependRows(real);
      if (added > 0) {
        syncPrependedNodes(roomMessagesEl, added + 2);
        const delta = roomScrollCtn.scrollHeight - prevScrollHeight;
        roomScrollCtn.scrollTop = Math.max(16, prevScrollTop + delta);
        const scopeLimit = added + 25;
        rehydrateReplyQuotesInDom(roomMessagesEl, scopeLimit);
        resolveMissingReplies(roomMessagesEl, scopeLimit);
        scheduleDaySeps();
        scheduleReplyCounts();
        if (translateOn) translateViewport();
      }
    }
    if (rows.length < OLDER_PAGE || !isFinite(minTs) || (prevOldest && oldestLoadedTs >= prevOldest) || (clearedAt && minTs <= clearedAt)) {
      allOlderLoaded = true;
    }
    olderFailures = 0;
  } catch (e) {
    console.error("load-older", e);
    olderFailures++;
    if (olderFailures >= 3) allOlderLoaded = true;
  } finally {
    showOlderLoader(false);
    loadingOlder = false;
  }
}
function flushHistoryBuffer() {
  if (!historyBuffer.length) return;
  const pending = historyBuffer;
  historyBuffer = [];
  // Anything that arrived live while the history was loading is drawn here -
  // unless the history render already drew it (`alreadyRendered`), which is the
  // normal case for a message the room's history store also has. The check is
  // made per message against the container as it is now, so it dedupes the
  // buffer against both the history rows and an earlier buffered copy, and it
  // only ever matches the same message (sender + timestamp), never a different
  // one that merely looks similar.
  for (const m of pending) {
    if (m.t !== "chat" && m.t !== "img" && m.t !== "voice" && m.t !== "system") continue;
    if (alreadyRendered(roomMessagesEl, m)) continue;
    if (m.t !== "system") {
      if (isMine(m)) removeUploadPlaceholderForHost(roomMessagesEl, m);
      stopTyping(m.from);
    }
    const wrap = addRoomMessageDom(m);
    if (m.t !== "system" && wrap) translateRealtimeMessage(m, wrap);
  }
}
async function loadHistoryCore() {
  historyLoading = true;
  showOlderLoader(true);
  try {
    // 1) all unread messages (newest-first fetch, reversed to render oldest→newest)
    let unread = [];
    if (lastSeenAt) {
      let q = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&" + SB_ROOM_ONLY + "&order=ts.desc&limit=2000&ts=gt." + lastSeenAt;
      unread = (await sbFetchRows(q)).filter(rowDomWorth).reverse();
    }
    // 2) the newest page (covers unread too). Render whichever set spans further back in time
    //    so the DOM stays in chronological order (oldest at top, newest at bottom).
    const latest = await sbFetchOlder(null, INITIAL_HISTORY_PAGE);
    if (latest.length) {
      const realLatest = latest.filter(rowDomWorth).reverse();
      const real = unread.length > realLatest.length ? unread : realLatest;
      renderRowsInto(real);
      const spanRows = unread.length > realLatest.length ? unread : latest;
      const firstTs = spanRows.map(rowTs).filter((t) => t > 0);
      if (!firstTs.length) { allOlderLoaded = true; }
      else oldestLoadedTs = Math.min.apply(null, firstTs);
      if (latest.length < INITIAL_HISTORY_PAGE && unread.length <= realLatest.length) {
        allOlderLoaded = true;
      }
      let totalRendered = roomMessagesEl.querySelectorAll(".msg").length;
      while (!allOlderLoaded && totalRendered < INITIAL_HISTORY_PAGE && oldestLoadedTs) {
        const prevOldest = oldestLoadedTs;
        const need = Math.max(40, INITIAL_HISTORY_PAGE - totalRendered);
        const more = await sbFetchOlder(oldestLoadedTs, need);
        if (!more.length) { allOlderLoaded = true; break; }
        const moreMinTs = Math.min.apply(null, more.map(rowTs).filter((t) => t > 0));
        if (isFinite(moreMinTs)) oldestLoadedTs = Math.min(oldestLoadedTs, moreMinTs);
        const realMore = more.filter(rowDomWorth).reverse();
        if (realMore.length) prependRows(realMore);
        totalRendered = roomMessagesEl.querySelectorAll(".msg").length;
        if (more.length < need || !isFinite(moreMinTs) || oldestLoadedTs >= prevOldest || (clearedAt && moreMinTs <= clearedAt)) {
          allOlderLoaded = true;
          break;
        }
      }
    } else {
      allOlderLoaded = true;
    }
  } catch (e) {
    allOlderLoaded = true;
    console.error("load-initial-history", e);
  }
  historyLoading = false;
  historyLoaded = true;
  showOlderLoader(false);
  flushHistoryBuffer();
  rehydrateReplyQuotesInDom(roomMessagesEl);
  resolveMissingReplies(roomMessagesEl);
  reclassifyOwnership();
  if (translateOn) translateViewport();
  // The room row in a wide layout previews the newest room message.
  refreshListView();
}

function reloadChatHistory() {
  return reloadChatHistoryAsync();
}
// A reconnect must not look like a reload: when messages are already on
// screen the old DOM is kept and only genuinely new rows are appended (the
// renderers skip ids they have already drawn), instead of blanking the whole
// chat, and the user's scroll position is left alone.
let historySoftRejoin = false;
async function reloadChatHistoryAsync() {
  if (historyLoading) return;
  // History renders into the room's container; if a private chat (or the people
  // screen) is up right now, remember to do it when the room comes back.
  if (convo.mode !== "room") { roomHistoryStale = true; return; }
  const soft = !!roomMessagesEl.querySelector(".msg");
  historySoftRejoin = soft;
  const prevTop = soft ? scroller.scrollTop : 0;
  const wasBottom = soft ? isNearBottom() : true;
  historyLoading = true;
  if (!soft) {
    msgByWrapCleanup(roomMessagesEl);
    roomMessagesEl.textContent = "";
    seenMsgIds.clear();
    typers.clear();
    unreadCount = 0;
    unreadChipBtn.classList.add("hide");
    updateBackBadge();
    endSelection();
    historyLoaded = false;
    allOlderLoaded = false;
    oldestLoadedTs = null;
  }
  await loadHistoryCore();
  if (soft && !wasBottom) { try { scroller.scrollTop = prevTop; } catch (e) {} }
}

var lastSendTs = 0;
function nextSendTs() {
  lastSendTs = Math.max(Date.now(), (lastSendTs || 0) + 1);
  return lastSendTs;
}
function isSocketReadyToSend() {
  return !!(socket && socket.readyState === 1 && socket._named !== false);
}
function canSendInCurrentConvo() {
  return convo.mode === "room" || (convo.mode === "dm" && !!convo.peer);
}

function dmSendTo(peer, payload) {
  if (!interactionReady() || !isSocketReadyToSend() || !peer || !canDm(peer)) return false;
  const out = Object.assign({ t: "dm", to: peer }, payload);
  if (out.sub && !out.id) {
    out.id = "d" + (Number(out.ts) || Date.now()) + "-" + Math.random().toString(36).slice(2, 6);
  }
  socket.send(JSON.stringify(out));
  // Every outgoing private message is also mirrored to Supabase, so the thread
  // survives the server's 150-message cap (see SB_DM_ON). Edits and unsends are
  // mirrored from their own call sites; read/typing notices are not content and
  // are never stored anywhere.
  if (out.sub) sbDmMirrorSend(peer, out);
  return true;
}

function dmSend(payload) {
  if (convo.mode !== "dm") return false;
  return dmSendTo(convo.peer, payload);
}

let sendBtnHadFocus = false;
function sendChat() {
  if (!interactionReady()) { showNextOnboarding(); return; }
  if (!canSendInCurrentConvo()) return;
  const keepFocus = isDesktopPointer() || document.activeElement === msgInput || sendBtnHadFocus;
  sendBtnHadFocus = false;
  const text = msgInput.textContent.trim().slice(0, MAX_TEXT);
  if (!isSocketReadyToSend()) {
    toast("Connecting… try again in a moment");
    return;
  }
  const dm = convo.mode === "dm";
  if (editingMsg) {
    if (editingConvo && (editingConvo.mode !== convo.mode || (convo.mode === "dm" && editingConvo.peer !== convo.peer))) {
      cancelEdit();
      return;
    }
    if (!text && editingMsg.t !== "img") { cancelEdit(); return; }
    // In a private chat the same edit goes to the thread instead of the room.
    if (dm) {
      dmSend({ ev: "edit", id: editingMsg.id, text, ts: editingMsg.ts || null, from: editingMsg.from || null });
      sbDmMirrorEdit(convo.peer, { ts: editingMsg.ts, text });
    } else {
      socket.send(JSON.stringify({ t: "edit", id: editingMsg.id, text, ts: editingMsg.ts || null, from: editingMsg.from || null }));
      if (editingMsg.ts && editingMsg.from) sbPatchText(editingMsg.ts, editingMsg.from, text);
    }
    cancelEdit();
    if (keepFocus) msgInput.focus();
    return;
  }
  if (!text) return;
  dismissFirstMsgGuide();
  const ts = nextSendTs();
  const replySnap = replyToMsg ? Object.assign({}, replyToMsg) : null;
  rememberSentTs(ts);
  addUploadPlaceholder("text", { text, replyTo: replySnap, ts });
  if (dm) {
    dmSend({ sub: "chat", text, replyTo: replySnap, ts });
  } else {
    socket.send(JSON.stringify({ t: "chat", text, replyTo: replySnap, ts }));
    // A room row is written with a room `type`. Private messages are mirrored
    // too, but under a "dm."-tagged row that the room's queries exclude (see
    // SB_DM_ON) - never as a room row.
    sbInsert({ ts, sender: myName, type: "chat", text, reply_to: serializeRoomReply(replySnap) });
  }
  clearReply();
  hideMentionPop();
  msgInput.textContent = "";
  msgSelRange = null;
  updateSendBtn();
  closeEmojiPanel();
  closeGifPanel();
  if (keepFocus) msgInput.focus();
}

function sendTyping() {
  if (!interactionReady()) return;
  const now = Date.now();
  if (now - lastTypingSent > 1500 && isSocketReadyToSend()) {
    lastTypingSent = now;
    if (convo.mode === "dm") dmSend({ ev: "typing" });
    else if (convo.mode === "room") socket.send(JSON.stringify({ t: "typing" }));
  }
}

function updateSendBtn() {
  const has = msgInput.textContent.trim().length > 0 || !!(editingMsg && editingMsg.t === "img");
  sendBtn.classList.toggle("hide", !has);
  micBtn.classList.toggle("hide", has);
}

// ---------- voice recording ----------
let recording = false;
let mr = null;
let recStream = null;
let recChunks = [];
let recStart = 0;
let recTimer = null;
let recElapsed = 0;

function fmtRec(sec) {
  sec = Math.max(0, sec);
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenth = Math.floor((sec % 1) * 10);
  return m + ":" + String(s).padStart(2, "0") + "," + tenth;
}

function setComposeState() {
  field.classList.toggle("hide", recording);
  recBar.classList.toggle("hide", !recording);
  const showSend = recording || msgInput.textContent.trim().length > 0 || !!(editingMsg && editingMsg.t === "img");
  sendBtn.classList.toggle("hide", !showSend);
  micBtn.classList.toggle("hide", showSend);
}

async function startRecording() {
  if (!interactionReady()) { showNextOnboarding(); return; }
  closeEmojiPanel();
  closeGifPanel();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast("Voice recording isn't supported in this browser");
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    toast("Microphone access was denied");
    return;
  }
  recStream = stream;
  recChunks = [];
  let mrOpts;
  if (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function") {
    const candidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];
    const picked = candidates.find((t) => MediaRecorder.isTypeSupported(t));
    if (picked) mrOpts = { mimeType: picked };
  }
  mr = mrOpts ? new MediaRecorder(stream, mrOpts) : new MediaRecorder(stream);
  mr.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  mr.start();
  recStart = Date.now();
  recording = true;
  setComposeState();
  recTime.textContent = "0:00,0";
  recTimer = setInterval(() => {
    recTime.textContent = fmtRec((Date.now() - recStart) / 1000);
  }, 100);
}

function stopRecording() {
  clearInterval(recTimer);
  recTimer = null;
  recElapsed = (Date.now() - recStart) / 1000;
  recording = false;
  setComposeState();
  const m = mr;
  mr = null;
  const tracks = recStream ? recStream.getTracks() : [];
  recStream = null;
  const stopTracks = () => tracks.forEach((t) => { try { t.stop(); } catch (e) {} });
  if (m && m.state !== "inactive") {
    return new Promise((resolve) => {
      m.onstop = () => {
        stopTracks();
        const blob = new Blob(recChunks, { type: String(m.mimeType || "audio/webm").split(";")[0] });
        recChunks = [];
        resolve(blob);
      };
      try { m.stop(); } catch (e) { stopTracks(); resolve(null); }
    });
  }
  stopTracks();
  return Promise.resolve(null);
}

async function sendVoice() {
  const targetMode = convo.mode;
  const targetPeer = convo.peer;
  const targetHost = targetMode === "dm" ? dmMessagesEl : roomMessagesEl;
  const blob = await stopRecording();
  if (!interactionReady() || !blob || !blob.size) return;
  if (targetMode !== "room" && !(targetMode === "dm" && targetPeer)) return;
  if (!isSocketReadyToSend()) {
    toast("Not connected yet — voice message wasn't sent");
    return;
  }
  const dur = Math.round(recElapsed * 10) / 10;
  const replySnap = replyToMsg ? Object.assign({}, replyToMsg) : null;
  clearReply();
  const ph = addUploadPlaceholder("voice", { host: targetHost });
  try {
    const { url, error } = await Promise.race([
      root.uploadPlugin(blob),
      new Promise((_, reject) => setTimeout(() => reject(new Error("upload timeout")), 30000))
    ]);
    if (error || !url || !String(url).startsWith("https://")) {
      removeUploadPlaceholder(ph);
      toast("Upload failed: " + (error || "invalid media URL"));
      return;
    }
    if (!isSocketReadyToSend()) {
      removeUploadPlaceholder(ph);
      toast("Disconnected while uploading — please try again");
      return;
    }
    const vts = nextSendTs();
    ph.ts = vts;
    rememberSentTs(vts);
    if (targetMode === "dm") {
      if (!dmSendTo(targetPeer, { sub: "voice", url, dur, size: blob.size, replyTo: replySnap, ts: vts })) {
        removeUploadPlaceholder(ph);
        toast("Couldn't send voice message");
        return;
      }
    } else {
      socket.send(JSON.stringify({ t: "voice", url, dur, size: blob.size, replyTo: replySnap, ts: vts }));
      sbInsert({ ts: vts, sender: myName, type: "voice", url, dur, size: blob.size, reply_to: serializeRoomReply(replySnap) });
    }
  } catch (e) {
    removeUploadPlaceholder(ph);
    toast("Upload failed. Check your connection and try again.");
  }
}

// ---------- image sending ----------
function resizeImage(file, maxDim = 1280, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      cv.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      cv.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("load")); };
    img.src = url;
  });
}

function scheduleReconnect(s) {
  if (s._reconnectDone) return;
  s._reconnectDone = true;
  setTimeout(connect, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 15000);
}

function forceCleanReconnect() {
  if (!socket) return;
  if (socket.readyState === 1) { try { socket.close(); } catch (e) {} }
  setTimeout(() => {
    if (socket && socket.readyState !== 1 && !socket._reconnectDone) scheduleReconnect(socket);
  }, 700);
}

function silentAutoLoginRetry(s, delay) {
  const d = delay || 4000;
  setTimeout(async () => {
    if (savedNickApplied || !savedNick) return;
    if (false) return; // persistence: protected names stay logged in with saved password
    if (needsPass(savedNick) && !savedAdminPass) { promptNickReentry(); return; }
    if (!s || s !== socket || s.readyState !== 1) return;
    let r = null;
    try {
      const payload = JSON.stringify({ name: savedNick, uid: myUid, auto: true, loginAt: savedLoginAt, ...(needsPass(savedNick) && savedAdminPass ? { password: savedAdminPass } : {}) });
      r = await claimSavedName(s, payload, 8000);
    } catch (e) { r = null; }
    if (r === "ok") {
      myName = savedNick;
      savedNickApplied = true;
      joinedOnce = true;
      reclassifyOwnership();
      updateGate();
      persistNick(savedNick, needsPass(savedNick) ? savedAdminPass : "");
      if (savedNick === "admin") addAdminActionButtons();
      return;
    }
    if (r === "banned") { showBannedModal(); return; }
    if (r === "kicked" || String(r || "").startsWith("kicked:")) {
      const kn = savedNick;
      savedNick = "";
      savedLoginAt = 0;
      lsSet(nickKvKey, "");
      lsSet(loginAtKey, "");
      if (root.kv && root.kv.identity) root.kv.identity.delete(nickKvKey).catch(() => {});
      clearSavedPass();
      updateGate();
      forceNick();
      if (kn) { nickInput.value = kn; nickInput.dispatchEvent(new Event("input")); }
      toast(formatKickMsg(r));
      return;
    }
    if (r === "name_taken") { const taken = savedNick; savedNick = ""; lsSet(nickKvKey, ""); showNameTaken(taken); return; }
    if (r === "wrong_password") { if (needsPass(savedNick)) promptNickReentry(); return; }

    silentAutoLoginRetry(s, Math.min(d * 1.7, 30000));
  }, d);
}
window.addEventListener("pageshow", (e) => { if (e.persisted) forceCleanReconnect(); });
window.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (socket && socket.readyState !== 1 && !socket._reconnectDone) scheduleReconnect(socket);
    if (convo.mode === "dm" && isNearBottom()) markDmRead(true);
    else if (convo.mode === "room" && unreadCount) {
      bannerJumpUntil = Date.now() + 1500;
      syncUnreadChipArrow();
      setTimeout(() => {
        if (convo.mode === "room" && document.visibilityState !== "hidden" && isNearBottom() && unreadCount) {
          clearUnreadState();
        }
      }, 1550);
    }
  }
});

// Clear any previously cached IP-geolocation entry from older sessions.
try { localStorage.removeItem("tgGeo_" + (window.generatorName || "chat")); } catch (e) {}

let historyLoaded = false;
let historyLoading = false;
let historyBuffer = [];
const INITIAL_HISTORY_PAGE = 120;
const OLDER_PAGE = 50;
const OLDER_TRIGGER_PX = 650;
const olderLoader = document.getElementById("olderLoader");
var loadingOlder = false;
var loadingNewer = false;
var allOlderLoaded = false;
var roomWindowedJump = false;
var oldestLoadedTs = null;
var newestLoadedTs = null;
const seenMsgIds = new Set();

// Reclaim our own saved nickname after a (re)connect. Our own stale presence
// row can make the server answer "name_taken" for a few seconds, so that
// answer is retried instead of treated as final - wiping the saved nick over
// it would log the user out and pop the join screen for no reason.
async function claimSavedName(s, payload, maxWaitMs) {
  const t0 = Date.now();
  let r = null;
  for (;;) {
    try { r = await s.rpc.setName(payload); } catch (err) { r = null; }
    if (r === "ok" || r === "banned" || r === "wrong_password" || r === "kicked" || String(r || "").startsWith("kicked:")) return r;
    if (Date.now() - t0 > (maxWaitMs || 8000)) return r;
    await new Promise((res) => setTimeout(res, r === "name_taken" ? 1500 : 500));
  }
}
// Our own link state: "connecting…" (shown after a short grace so sub-second
// blips never flicker), never a bare "offline" while a reconnect is in flight.
let linkDownTimer = null;
function showLinkDown() {
  try { clearTimeout(linkDownTimer); } catch (e) {}
  linkDownTimer = setTimeout(() => {
    try { if (socket && socket.readyState !== 1) onlineSub.textContent = "connecting…"; } catch (e) {}
  }, 1200);
}
function connect() {  // Exactly one live socket at a time. A reconnect replaces the previous socket
  // rather than leaving it behind - and silences it first, so its own close
  // handler cannot schedule yet another connection. Two live sockets would both
  // be subscribed to the room, so every new message would be delivered (and
  // drawn) twice.
  const previous = socket;
  if (previous) {
    previous._reconnectDone = true;
    try { if (previous.readyState === 0 || previous.readyState === 1) previous.close(1000, "replaced"); } catch (e) {}
  }
  const s = root.createServerSocket();
  socket = s;
  // Lets the new socket tell our own handover gap (old session gone, new one
  // not yet named) apart from a real leave, and stay quiet about rejoining.
  s._expectName = savedNick || myName || "";
  s._quietJoin = !!(previous && previous._named);
  savedNickApplied = false;
  let currentApplied = false;
  let bannedOnConnect = false;

  s.addEventListener("open", async () => {
    reconnectDelay = 500;
    try { clearTimeout(linkDownTimer); } catch (e) {}
    try {
      // Kick off independent room metadata & reply KV fetches in parallel
      // immediately so they finish alongside login instead of serially.
      const replyKvP = replyKvEnsure().catch(() => {});
      const pfpsP = s.rpc.getPfps("").then((raw) => {
        try {
          const pf = JSON.parse(raw);
          if (pf && typeof pf === "object") {
            for (const k of Object.keys(pf)) {
              const u = String(pf[k] || "");
              if (k && u) pfpMap[k] = u;
            }
            savePfpMap();
            refreshAvatars();
          }
        } catch (e) {}
      }).catch(() => {});
      const metaRestP = Promise.all([
        s.rpc.getBanned("").then((raw) => {
          try {
            const b = JSON.parse(raw);
            if (Array.isArray(b)) for (const n of b) bannedNames.add(n);
          } catch (e) {}
        }).catch(() => {}),
        s.rpc.getTitle("").then((t) => { if (t) setRoomTitle(t); }).catch(() => {}),
        s.rpc.getIcon("").then((ic) => { if (ic) applyIcon(ic); }).catch(() => {}),
        s.rpc.getVerified("").then((v) => {
          try {
            const varr = JSON.parse(v);
            if (Array.isArray(varr)) { verifiedSet.clear(); for (const n of varr) verifiedSet.add(n); refreshVerifiedUI(); }
          } catch (e) {}
        }).catch(() => {}),
        (s.rpc.getProfiles ? s.rpc.getProfiles("") : Promise.resolve("{}")).then((raw) => {
          try {
            const pm = JSON.parse(raw);
            if (pm && typeof pm === "object" && typeof mergeProfilesRemote === "function") {
              mergeProfilesRemote(pm);
            }
          } catch (e) {}
        }).catch(() => {})
      ]);

      await ensureKvNick();
      if (savedNick && needsPass(savedNick) && !savedAdminPass) promptNickReentry();
      const loginP = (async () => {
        if (savedNick && !currentApplied && !(needsPass(savedNick) && !savedAdminPass)) {
          currentApplied = true;
          let r = null;
          try {
            const payload = JSON.stringify({ name: savedNick, uid: myUid, auto: true, loginAt: savedLoginAt, ...(needsPass(savedNick) && savedAdminPass ? { password: savedAdminPass } : {}) });
            r = await claimSavedName(s, payload, 8000);
          } catch (err) { r = null; }
          if (r === "ok") {
            myName = savedNick;
            savedNickApplied = true;
            joinedOnce = true;
            reclassifyOwnership();
            updateGate();
            persistNick(savedNick, needsPass(savedNick) ? savedAdminPass : "");
            if (savedNick === "admin") addAdminActionButtons();
          }
          if (r === "banned") { bannedOnConnect = true; showBannedModal(); }
          else if (r === "kicked" || String(r || "").startsWith("kicked:")) {
            const kn = savedNick;
            savedNick = "";
            savedLoginAt = 0;
            lsSet(nickKvKey, "");
            lsSet(loginAtKey, "");
            if (root.kv && root.kv.identity) root.kv.identity.delete(nickKvKey).catch(() => {});
            clearSavedPass();
            updateGate();
            forceNick();
            if (kn) { nickInput.value = kn; nickInput.dispatchEvent(new Event("input")); }
            toast(formatKickMsg(r));
          }
          else if (r === "wrong_password") { if (needsPass(savedNick)) promptNickReentry(); }
          else if (r === "name_taken") { const taken = savedNick; savedNick = ""; lsSet(nickKvKey, ""); showNameTaken(taken); }
          else if (savedNick && r !== "ok" && !savedNickApplied) silentAutoLoginRetry(s);
        }
        if (!savedNickApplied && !savedNick && !joinedOnce && tacAgreed && ageApproved && !bannedOnConnect) forceNick();
      })();

      // Wait for reply KV + PFPs (already in flight) then render history in parallel with login.
      const historyP = Promise.all([replyKvP, pfpsP]).then(() => reloadChatHistory());
      await Promise.all([loginP, historyP, metaRestP]);
      loadReactions();
      loadPinned();
      if (translateOn) retranslateAll();
      if (isAdmin()) addAdminActionButtons();
      // Seed the private-chat list and its unread badge straight away, rather
      // than waiting for the people screen to be opened.
      refreshPeople();
      applyHeader();
    } catch (e) {}
    unreadCount = addNewMsgsBanner();
    if (unreadCount) {
      bannerJumpUntil = Date.now() + 1200;
      if (convo.mode === "room") {
        showUnreadChip(unreadCount);
        if (!historySoftRejoin && !scrollToNewBanner(false)) scrollBottom(true);
        requestAnimationFrame(syncUnreadChipArrow);
      }
    } else if (!historySoftRejoin && convo.mode === "room") {
      scrollBottom(true);
    }
    updateBackBadge();
    refreshListView();
    historySoftRejoin = false;
    if (interactionReady() && isDesktopPointer()) msgInput.focus();
  });

  s.addEventListener("message", (e) => {
    try { handleMessage(JSON.parse(e.data)); } catch (e) {}
  });

  s.addEventListener("close", (ev) => {
    showLinkDown();
    if (ev.code === 4403) return;
    scheduleReconnect(s);
  });

  s.opened.catch(() => {
    showLinkDown();
    scheduleReconnect(s);
  });
}

sendBtn.addEventListener("pointerdown", () => {
  sendBtnHadFocus = document.activeElement === msgInput;
});
sendBtn.addEventListener("mousedown", (e) => {
  if (document.activeElement === msgInput) e.preventDefault();
});
sendBtn.addEventListener("click", () => { if (recording) sendVoice(); else sendChat(); });
msgInput.addEventListener("keydown", (e) => {
  if (e.isComposing || isMsgComposing || e.keyCode === 229) return;
  if (!mentionPop.classList.contains("hide")) {
    if (e.key === "ArrowDown") { e.preventDefault(); if (mentionFiltered.length) { mentionIdx = (mentionIdx + 1) % mentionFiltered.length; highlightMentionRow(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (mentionFiltered.length) { mentionIdx = (mentionIdx - 1 + mentionFiltered.length) % mentionFiltered.length; highlightMentionRow(); } }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); if (mentionFiltered[mentionIdx]) selectMention(mentionFiltered[mentionIdx]); }
    else if (e.key === "Escape") { e.preventDefault(); hideMentionPop(); }
    return;
  }
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); }
  else if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); insertTextAtCaret("\n"); }
});
let isMsgComposing = false;
msgInput.addEventListener("compositionstart", () => { isMsgComposing = true; });
msgInput.addEventListener("compositionend", () => {
  isMsgComposing = false;
  normalizeMsgInput();
  updateSendBtn();
  updateMentionPopup();
});
msgInput.addEventListener("input", () => { if (!isMsgComposing) normalizeMsgInput(); updateSendBtn(); sendTyping(); updateMentionPopup(); });
msgInput.addEventListener("keyup", saveMsgSelection);
msgInput.addEventListener("click", saveMsgSelection);
document.addEventListener("selectionchange", saveMsgSelection);
function isGifUrlText(url) {
  return /^https?:\/\/.+\.(gif|webp)(\?|$)/i.test(url) || /(tenor\.com|giphy\.com|media[0-9]*\.giphy|cataas\.com)/i.test(url);
}
msgInput.addEventListener("paste", (e) => {
  const cd = e.clipboardData;
  if (!cd) return;
  const hasImage = [...cd.items].some((i) => i.type && i.type.startsWith("image/"));
  if (hasImage) return;
  const text = cd.getData("text/plain") || "";
  const url = text.trim().split(/\s+/)[0] || "";
  if (isGifUrlText(url)) {
    e.preventDefault();
    openGifUrlForSend(url);
    return;
  }
  if (!text) return;
  e.preventDefault();
  insertTextAtCaret(text);
});
micBtn.addEventListener("click", startRecording);
recCancelBtn.addEventListener("click", () => { stopRecording(); });

async function openImageForSend(file) {
  if (!file) return;
  let blob;
  if (file.type === "image/gif") {
    if (file.size > 4.5 * 1024 * 1024) { toast("GIF too large (max 4.5 MB)"); return; }
    blob = file;
  } else {
    try {
      blob = await resizeImage(file);
    } catch (e) {
      toast("Couldn't read that image.");
      return;
    }
  }
  pendingImgBlob = blob;
  pendingGifUrl = null;
  capImg.src = URL.createObjectURL(blob);
  capInput.value = "";
  captionModal.classList.remove("hide");
  if (isDesktopPointer()) capInput.focus();
}

function openGifUrlForSend(url, previewUrl) {
  if (!url) return;
  pendingGifUrl = String(url).trim().slice(0, 500);
  pendingImgBlob = null;
  const giphy = giphyMediaUrls(pendingGifUrl);
  capImg.onerror = () => {
    capImg.onerror = null;
    if (pendingGifUrl && capImg.src !== pendingGifUrl) capImg.src = pendingGifUrl;
  };
  capImg.src = previewUrl || (giphy && giphy.webp) || pendingGifUrl;
  capInput.value = "";
  captionModal.classList.remove("hide");
  if (isDesktopPointer()) capInput.focus();
}

attachBtn.addEventListener("click", () => imgInput.click());
imgInput.addEventListener("change", () => {
  const file = imgInput.files[0];
  imgInput.value = "";
  openImageForSend(file);
});
document.addEventListener("paste", (e) => {
  if (!e.clipboardData) return;
  if (!captionModal.classList.contains("hide") || !nickModal.classList.contains("hide")) return;
  const imageItem = [...e.clipboardData.items].find((i) => i.type && i.type.startsWith("image/"));
  if (imageItem) {
    e.preventDefault();
    const file = imageItem.getAsFile();
    if (file) openImageForSend(file);
    return;
  }
  const text = e.clipboardData.getData("text/uri-list") || e.clipboardData.getData("text/plain") || "";
  const url = text.trim().split(/\s+/)[0] || "";
  if (url && isGifUrlText(url)) {
    e.preventDefault();
    openGifUrlForSend(url);
    return;
  }
});
capCancelBtn.addEventListener("click", () => {
  if (pendingImgBlob) { URL.revokeObjectURL(capImg.src); pendingImgBlob = null; }
  pendingGifUrl = null;
  capImg.src = "";
  captionModal.classList.add("hide");
});
capInput.addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); capSendBtn.click(); }
});
capSendBtn.addEventListener("click", async () => {
  if (!interactionReady()) { showNextOnboarding(); return; }
  if (!canSendInCurrentConvo()) return;
  const blob = pendingImgBlob;
  const gifUrl = pendingGifUrl;
  if (!blob && !gifUrl) return;
  if (!isSocketReadyToSend()) {
    toast("Not connected yet — try again in a moment");
    return;
  }
  const targetMode = convo.mode;
  const targetPeer = convo.peer;
  const targetHost = targetMode === "dm" ? dmMessagesEl : roomMessagesEl;
  const caption = capInput.value.trim().slice(0, 300);
  let safeGifUrl = gifUrl ? String(gifUrl).trim().slice(0, 500) : "";
  if (safeGifUrl && /^http:\/\//i.test(safeGifUrl)) safeGifUrl = "https://" + safeGifUrl.slice(7);
  if (gifUrl && !safeGifUrl.startsWith("https://")) {
    toast("Only HTTPS image/GIF links can be sent");
    return;
  }
  pendingImgBlob = null;
  pendingGifUrl = null;
  if (blob && capImg.src && capImg.src.startsWith("blob:")) URL.revokeObjectURL(capImg.src);
  capImg.src = "";
  captionModal.classList.add("hide");
  const replySnap = replyToMsg ? Object.assign({}, replyToMsg) : null;
  clearReply();
  if (safeGifUrl) {
    const m = { t: "img", url: safeGifUrl, replyTo: replySnap };
    if (caption) m.caption = caption;
    m.ts = nextSendTs();
    m.id = (targetMode === "dm" ? "d" : "") + m.ts + "-" + Math.random().toString(36).slice(2, 6);
    rememberSentTs(m.ts);
    const senderAtSend = myName;
    if (targetMode === "dm") {
      dmSendTo(targetPeer, { id: m.id, sub: "img", url: safeGifUrl, caption: caption || undefined, replyTo: replySnap, ts: m.ts });
    } else {
      socket.send(JSON.stringify(m));
      sbInsert({ ts: m.ts, sender: senderAtSend, type: "img", url: safeGifUrl, text: caption || null, reply_to: serializeRoomReply(replySnap) }).then(() => {
        if (_nsfwPurgedKeys.has(String(m.id || "")) || _nsfwPurgedKeys.has((senderAtSend || "") + "|" + Number(m.ts))) {
          const origSnap = { t: "img", text: "", url: safeGifUrl, caption: caption || "" };
          const dnText = "__deln__" + JSON.stringify({ o: origSnap, b: NSFW_BOT_NAME });
          const effSender = (senderAtSend && bannedNames.has(senderAtSend)) ? "Deleted Account" : senderAtSend;
          sbDeleteBy(m.ts, senderAtSend)
            .then(() => sbDeleteBy(m.ts, "Deleted Account"))
            .then(() => sbInsert({ ts: Number(m.ts), sender: effSender, type: "delnote", text: dnText }));
        }
      });
    }
    if (typeof nsfwModerateMessage === "function") {
      nsfwModerateMessage({ mode: targetMode, peer: targetPeer, id: m.id, ts: m.ts, from: senderAtSend, url: safeGifUrl, caption: caption || "", blob: null });
    }
    updateSendBtn();
    return;
  }
  const ph = addUploadPlaceholder("img", { host: targetHost });
  try {
    const { url, error } = await Promise.race([
      root.uploadPlugin(blob),
      new Promise((_, reject) => setTimeout(() => reject(new Error("upload timeout")), 30000))
    ]);
    if (error || !url || !String(url).startsWith("https://")) {
      removeUploadPlaceholder(ph);
      toast("Upload failed: " + (error || "invalid media URL"));
      return;
    }
    if (!isSocketReadyToSend()) {
      removeUploadPlaceholder(ph);
      toast("Disconnected while uploading — please try again");
      return;
    }
    const senderAtSend = myName;
    const m = { t: "img", url, replyTo: replySnap };
    if (caption) m.caption = caption;
    m.ts = nextSendTs();
    m.id = (targetMode === "dm" ? "d" : "") + m.ts + "-" + Math.random().toString(36).slice(2, 6);
    ph.ts = m.ts;
    rememberSentTs(m.ts);
    if (targetMode === "dm") {
      if (!dmSendTo(targetPeer, { id: m.id, sub: "img", url, caption: caption || undefined, replyTo: replySnap, ts: m.ts })) {
        removeUploadPlaceholder(ph);
        toast("Couldn't send image");
        return;
      }
    } else {
      socket.send(JSON.stringify(m));
      sbInsert({ ts: m.ts, sender: senderAtSend, type: "img", url, text: caption || null, reply_to: serializeRoomReply(replySnap) }).then(() => {
        if (_nsfwPurgedKeys.has(String(m.id || "")) || _nsfwPurgedKeys.has((senderAtSend || "") + "|" + Number(m.ts))) {
          const origSnap = { t: "img", text: "", url, caption: caption || "" };
          const dnText = "__deln__" + JSON.stringify({ o: origSnap, b: NSFW_BOT_NAME });
          const effSender = (senderAtSend && bannedNames.has(senderAtSend)) ? "Deleted Account" : senderAtSend;
          sbDeleteBy(m.ts, senderAtSend)
            .then(() => sbDeleteBy(m.ts, "Deleted Account"))
            .then(() => sbInsert({ ts: Number(m.ts), sender: effSender, type: "delnote", text: dnText }));
        }
      });
    }
    if (typeof nsfwModerateMessage === "function") {
      nsfwModerateMessage({ mode: targetMode, peer: targetPeer, id: m.id, ts: m.ts, from: senderAtSend, url, caption: caption || "", blob });
    }
  } catch (e) {
    removeUploadPlaceholder(ph);
    toast("Upload failed. Check your connection and try again.");
  }
});

/* ================= custom emoji keyboard ================= */
const emojiPanel = document.getElementById("emojiPanel");
const emojiTabsEl = document.getElementById("emojiTabs");
const emojiGridEl = document.getElementById("emojiGrid");
const emojiScroll = document.getElementById("emojiScroll");

const EMOJI_CATS = [
  { id: "recents", icon: "🕘", name: "Recents" },
  { id: "smileys", icon: "😀", name: "Smileys & Emotion" },
  { id: "people", icon: "🧑", name: "People & Body" },
  { id: "animals", icon: "🐶", name: "Animals & Nature" },
  { id: "food", icon: "🍕", name: "Food & Drink" },
  { id: "activity", icon: "⚽", name: "Activities" },
  { id: "travel", icon: "✈️", name: "Travel & Places" },
  { id: "objects", icon: "💡", name: "Objects" },
  { id: "symbols", icon: "❤️", name: "Symbols" },
  { id: "flags", icon: "🏁", name: "Flags" }
];

const EMOJI_MAP = {
  smileys: "😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗☺️😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😶‍🌫️😏😒🙄😬😮‍💨🤥🫨🙂‍↔️🙂‍↕️😌😔😪🤤😴🫩😷🤒🤕🤢🤮🤧🥵🥶🥴😵😵‍💫🤯🤠🥳🥸😎🤓🧐😕🫤😟🙁☹️😮😯😲😳🫪🥺🥹😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠️💩🤡👹👺👻👽👾🤖😺😸😹😻😼😽🙀😿😾🙈🙉🙊💌💘💝💖💗💓💞💕💟❣️💔❤️‍🔥❤️‍🩹❤️🩷🧡💛💚💙🩵💜🤎🖤🩶🤍💋💯💢🫯💥💫💦💨🕳️💬👁️‍🗨️🗨️🗯️💭💤",
  people: "👋🤚🖐️✋🖖🫱🫲🫳🫴🫷🫸👌🤌🤏✌️🤞🫰🤟🤘🤙👈👉👆🖕👇☝️🫵👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏✍️💅🤳💪🦾🦿🦵🦶👂🦻👃🧠🫀🫁🦷🦴👀👁️👅👄🫦👶🧒👦👧🧑👱👨🧔🧔‍♂️🧔‍♀️👨‍🦰👨‍🦱👨‍🦳👨‍🦲👩👩‍🦰🧑‍🦰👩‍🦱🧑‍🦱👩‍🦳🧑‍🦳👩‍🦲🧑‍🦲👱‍♀️👱‍♂️🧓👴👵🙍🙍‍♂️🙍‍♀️🙎🙎‍♂️🙎‍♀️🙅🙅‍♂️🙅‍♀️🙆🙆‍♂️🙆‍♀️💁💁‍♂️💁‍♀️🙋🙋‍♂️🙋‍♀️🧏🧏‍♂️🧏‍♀️🙇🙇‍♂️🙇‍♀️🤦🤦‍♂️🤦‍♀️🤷🤷‍♂️🤷‍♀️🧑‍⚕️👨‍⚕️👩‍⚕️🧑‍🎓👨‍🎓👩‍🎓🧑‍🏫👨‍🏫👩‍🏫🧑‍⚖️👨‍⚖️👩‍⚖️🧑‍🌾👨‍🌾👩‍🌾🧑‍🍳👨‍🍳👩‍🍳🧑‍🔧👨‍🔧👩‍🔧🧑‍🏭👨‍🏭👩‍🏭🧑‍💼👨‍💼👩‍💼🧑‍🔬👨‍🔬👩‍🔬🧑‍💻👨‍💻👩‍💻🧑‍🎤👨‍🎤👩‍🎤🧑‍🎨👨‍🎨👩‍🎨🧑‍✈️👨‍✈️👩‍✈️🧑‍🚀👨‍🚀👩‍🚀🧑‍🚒👨‍🚒👩‍🚒👮👮‍♂️👮‍♀️🕵️🕵️‍♂️🕵️‍♀️💂💂‍♂️💂‍♀️🥷👷👷‍♂️👷‍♀️🫅🤴👸👳👳‍♂️👳‍♀️👲🧕🤵🤵‍♂️🤵‍♀️👰👰‍♂️👰‍♀️🤰🫃🫄🤱👩‍🍼👨‍🍼🧑‍🍼👼🎅🤶🧑‍🎄🦸🦸‍♂️🦸‍♀️🦹🦹‍♂️🦹‍♀️🧙🧙‍♂️🧙‍♀️🧚🧚‍♂️🧚‍♀️🧛🧛‍♂️🧛‍♀️🧜🧜‍♂️🧜‍♀️🧝🧝‍♂️🧝‍♀️🧞🧞‍♂️🧞‍♀️🧟🧟‍♂️🧟‍♀️🧌🫈💆💆‍♂️💆‍♀️💇💇‍♂️💇‍♀️🚶🚶‍♂️🚶‍♀️🚶‍➡️🚶‍♀️‍➡️🚶‍♂️‍➡️🧍🧍‍♂️🧍‍♀️🧎🧎‍♂️🧎‍♀️🧎‍➡️🧎‍♀️‍➡️🧎‍♂️‍➡️🧑‍🦯🧑‍🦯‍➡️👨‍🦯👨‍🦯‍➡️👩‍🦯👩‍🦯‍➡️🧑‍🦼🧑‍🦼‍➡️👨‍🦼👨‍🦼‍➡️👩‍🦼👩‍🦼‍➡️🧑‍🦽🧑‍🦽‍➡️👨‍🦽👨‍🦽‍➡️👩‍🦽👩‍🦽‍➡️🏃🏃‍♂️🏃‍♀️🏃‍➡️🏃‍♀️‍➡️🏃‍♂️‍➡️🧑‍🩰💃🕺🕴️👯👯‍♂️👯‍♀️🧖🧖‍♂️🧖‍♀️🧗🧗‍♂️🧗‍♀️🤺🏇⛷️🏂🏌️🏌️‍♂️🏌️‍♀️🏄🏄‍♂️🏄‍♀️🚣🚣‍♂️🚣‍♀️🏊🏊‍♂️🏊‍♀️⛹️⛹️‍♂️⛹️‍♀️🏋️🏋️‍♂️🏋️‍♀️🚴🚴‍♂️🚴‍♀️🚵🚵‍♂️🚵‍♀️🤸🤸‍♂️🤸‍♀️🤼🤼‍♂️🤼‍♀️🤽🤽‍♂️🤽‍♀️🤾🤾‍♂️🤾‍♀️🤹🤹‍♂️🤹‍♀️🧘🧘‍♂️🧘‍♀️🛀🛌🧑‍🤝‍🧑👭👫👬💏👩‍❤️‍💋‍👨👨‍❤️‍💋‍👨👩‍❤️‍💋‍👩💑👩‍❤️‍👨👨‍❤️‍👨👩‍❤️‍👩👨‍👩‍👦👨‍👩‍👧👨‍👩‍👧‍👦👨‍👩‍👦‍👦👨‍👩‍👧‍👧👨‍👨‍👦👨‍👨‍👧👨‍👨‍👧‍👦👨‍👨‍👦‍👦👨‍👨‍👧‍👧👩‍👩‍👦👩‍👩‍👧👩‍👩‍👧‍👦👩‍👩‍👦‍👦👩‍👩‍👧‍👧👨‍👦👨‍👦‍👦👨‍👧👨‍👧‍👦👨‍👧‍👧👩‍👦👩‍👦‍👦👩‍👧👩‍👧‍👦👩‍👧‍👧🗣️👤👥🫂👪🧑‍🧑‍🧒🧑‍🧑‍🧒‍🧒🧑‍🧒🧑‍🧒‍🧒👣🫆",
  animals: "🐵🐒🦍🦧🐶🐕🦮🐕‍🦺🐩🐺🦊🦝🐱🐈🐈‍⬛🦁🐯🐅🐆🐴🫎🫏🐎🦄🦓🦌🦬🐮🐂🐃🐄🐷🐖🐗🐽🐏🐑🐐🐪🐫🦙🦒🐘🦣🦏🦛🐭🐁🐀🐹🐰🐇🐿️🦫🦔🦇🐻🐻‍❄️🐨🐼🦥🦦🦨🦘🦡🐾🦃🐔🐓🐣🐤🐥🐦🐧🕊️🦅🦆🦢🦉🦤🪶🦩🦚🦜🪽🐦‍⬛🪿🐦‍🔥🐸🐊🐢🦎🐍🐲🐉🦕🦖🐳🐋🐬🫍🦭🐟🐠🐡🦈🐙🐚🪸🪼🦀🦞🦐🦑🦪🐌🦋🐛🐜🐝🪲🐞🦗🪳🕷️🕸️🦂🦟🪰🪱🦠💐🌸💮🪷🏵️🌹🥀🌺🌻🌼🌷🪻🌱🪴🌲🌳🌴🌵🌾🌿☘️🍀🍁🍂🍃🪹🪺🍄🪾",
  food: "🍇🍈🍉🍊🍋🍋‍🟩🍌🍍🥭🍎🍏🍐🍑🍒🍓🫐🥝🍅🫒🥥🥑🍆🥔🥕🌽🌶️🫑🥒🥬🥦🧄🧅🥜🫘🌰🫚🫛🍄‍🟫🫜🍞🥐🥖🫓🥨🥯🥞🧇🧀🍖🍗🥩🥓🍔🍟🍕🌭🥪🌮🌯🫔🥙🧆🥚🍳🥘🍲🫕🥣🥗🍿🧈🧂🥫🍱🍘🍙🍚🍛🍜🍝🍠🍢🍣🍤🍥🥮🍡🥟🥠🥡🍦🍧🍨🍩🍪🎂🍰🧁🥧🍫🍬🍭🍮🍯🍼🥛☕🫖🍵🍶🍾🍷🍸🍹🍺🍻🥂🥃🫗🥤🧋🧃🧉🧊🥢🍽️🍴🥄🔪🫙🏺",
  activity: "🎃🎄🎆🎇🧨✨🎈🎉🎊🎋🎍🎎🎏🎐🎑🧧🎀🎁🎗️🎟️🎫🎖️🏆🏅🥇🥈🥉⚽⚾🥎🏀🏐🏈🏉🎾🥏🎳🏏🏑🏒🥍🏓🏸🥊🥋🥅⛳⛸️🎣🤿🎽🎿🛷🥌🎯🪀🪁🔫🎱🔮🪄🎮🕹️🎰🎲🧩🧸🪅🪩🪆♠️♥️♦️♣️♟️🃏🀄🎴🎭🖼️🎨🧵🪡🧶🪢",
  travel: "🌍🌎🌏🌐🗺️🗾🧭🏔️⛰️🛘🌋🗻🏕️🏖️🏜️🏝️🏞️🏟️🏛️🏗️🧱🪨🪵🛖🏘️🏚️🏠🏡🏢🏣🏤🏥🏦🏨🏩🏪🏫🏬🏭🏯🏰💒🗼🗽⛪🕌🛕🕍⛩️🕋⛲⛺🌁🌃🏙️🌄🌅🌆🌇🌉♨️🎠🛝🎡🎢💈🎪🚂🚃🚄🚅🚆🚇🚈🚉🚊🚝🚞🚋🚌🚍🚎🚐🚑🚒🚓🚔🚕🚖🚗🚘🚙🛻🚚🚛🚜🏎️🏍️🛵🦽🦼🛺🚲🛴🛹🛼🚏🛣️🛤️🛢️⛽🛞🚨🚥🚦🛑🚧⚓🛟⛵🛶🚤🛳️⛴️🛥️🚢✈️🛩️🛫🛬🪂💺🚁🚟🚠🚡🛰️🚀🛸🛎️🧳⌛⏳⌚⏰⏱️⏲️🕰️🕛🕧🕐🕜🕑🕝🕒🕞🕓🕟🕔🕠🕕🕡🕖🕢🕗🕣🕘🕤🕙🕥🕚🕦🌑🌒🌓🌔🌕🌖🌗🌘🌙🌚🌛🌜🌡️☀️🌝🌞🪐⭐🌟🌠🌌☁️⛅⛈️🌤️🌥️🌦️🌧️🌨️🌩️🌪️🌫️🌬️🌀🌈🌂☂️☔⛱️⚡❄️☃️⛄☄️🔥💧🌊",
  objects: "👓🕶️🥽🥼🦺👔👕👖🧣🧤🧥🧦👗👘🥻🩱🩲🩳👙👚🪭👛👜👝🛍️🎒🩴👞👟🥾🥿👠👡🩰👢🪮👑👒🎩🎓🧢🪖⛑️📿💄💍💎🔇🔈🔉🔊📢📣📯🔔🔕🎼🎵🎶🎙️🎚️🎛️🎤🎧📻🎷🎺🪊🪗🎸🎹🎻🪕🥁🪘🪇🪈🪉📱📲☎️📞📟📠🔋🪫🔌💻🖥️🖨️⌨️🖱️🖲️💽💾💿📀🧮🎥🎞️📽️🎬📺📷📸📹📼🔍🔎🕯️💡🔦🏮🪔📔📕📖📗📘📙📚📓📒📃📜📄📰🗞️📑🔖🏷️🪙💰🪎💴💵💶💷💸💳🧾💹✉️📧📨📩📤📥📦📫📪📬📭📮🗳️✏️✒️🖋️🖊️🖌️🖍️📝💼📁📂🗂️📅📆🗒️🗓️📇📈📉📊📋📌📍📎🖇️📏📐✂️🗃️🗄️🗑️🔒🔓🔏🔐🔑🗝️🔨🪓⛏️⚒️🛠️🗡️⚔️💣🪃🏹🛡️🪚🔧🪛🔩⚙️🗜️⚖️🦯🔗⛓️‍💥⛓️🪝🧰🧲🪜🪏⚗️🧪🧫🧬🔬🔭📡💉🩸💊🩹🩼🩺🩻🚪🛗🪞🪟🛏️🛋️🪑🚽🪠🚿🛁🪤🪒🧴🧷🧹🧺🧻🪣🧼🫧🪥🧽🧯🛒🚬⚰️🪦⚱️🧿🪬🗿🪧🪪",
  symbols: "🏧🚮🚰♿🚹🚺🚻🚼🚾🛂🛃🛄🛅⚠️🚸⛔🚫🚳🚭🚯🚱🚷📵🔞☢️☣️⬆️↗️➡️↘️⬇️↙️⬅️↖️↕️↔️↩️↪️⤴️⤵️🔃🔄🔙🔚🔛🔜🔝🛐⚛️🕉️✡️☸️☯️✝️☦️☪️☮️🕎🔯🪯♈♉♊♋♌♍♎♏♐♑♒♓⛎🔀🔁🔂▶️⏩⏭️⏯️◀️⏪⏮️🔼⏫🔽⏬⏸️⏹️⏺️⏏️🎦🔅🔆📶🛜📳📴♀️♂️⚧️✖️➕➖➗🟰♾️‼️⁉️❓❔❕❗〰️💱💲⚕️♻️⚜️🔱📛🔰⭕✅☑️✔️❌❎➰➿〽️✳️✴️❇️©️®️™️🫟#️⃣*️⃣0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔟🔠🔡🔢🔣🔤🅰️🆎🅱️🆑🆒🆓ℹ️🆔Ⓜ️🆕🆖🅾️🆗🅿️🆘🆙🆚🈁🈂️🈷️🈶🈯🉐🈹🈚🈲🉑🈸🈴🈳㊗️㊙️🈺🈵🔴🟠🟡🟢🔵🟣🟤⚫⚪🟥🟧🟨🟩🟦🟪🟫⬛⬜◼️◻️◾◽▪️▫️🔶🔷🔸🔹🔺🔻💠🔘🔳🔲",
  flags: "🏁🚩🎌🏴🏳️🏳️‍🌈🏳️‍⚧️🏴‍☠️🇦🇨🇦🇩🇦🇪🇦🇫🇦🇬🇦🇮🇦🇱🇦🇲🇦🇴🇦🇶🇦🇷🇦🇸🇦🇹🇦🇺🇦🇼🇦🇽🇦🇿🇧🇦🇧🇧🇧🇩🇧🇪🇧🇫🇧🇬🇧🇭🇧🇮🇧🇯🇧🇱🇧🇲🇧🇳🇧🇴🇧🇶🇧🇷🇧🇸🇧🇹🇧🇻🇧🇼🇧🇾🇧🇿🇨🇦🇨🇨🇨🇩🇨🇫🇨🇬🇨🇭🇨🇮🇨🇰🇨🇱🇨🇲🇨🇳🇨🇴🇨🇵🇨🇶🇨🇷🇨🇺🇨🇻🇨🇼🇨🇽🇨🇾🇨🇿🇩🇪🇩🇬🇩🇯🇩🇰🇩🇲🇩🇴🇩🇿🇪🇦🇪🇨🇪🇪🇪🇬🇪🇭🇪🇷🇪🇸🇪🇹🇪🇺🇫🇮🇫🇯🇫🇰🇫🇲🇫🇴🇫🇷🇬🇦🇬🇧🇬🇩🇬🇪🇬🇫🇬🇬🇬🇭🇬🇮🇬🇱🇬🇲🇬🇳🇬🇵🇬🇶🇬🇷🇬🇸🇬🇹🇬🇺🇬🇼🇬🇾🇭🇰🇭🇲🇭🇳🇭🇷🇭🇹🇭🇺🇮🇨🇮🇩🇮🇪🇮🇱🇮🇲🇮🇳🇮🇴🇮🇶🇮🇷🇮🇸🇮🇹🇯🇪🇯🇲🇯🇴🇯🇵🇰🇪🇰🇬🇰🇭🇰🇮🇰🇲🇰🇳🇰🇵🇰🇷🇰🇼🇰🇾🇰🇿🇱🇦🇱🇧🇱🇨🇱🇮🇱🇰🇱🇷🇱🇸🇱🇹🇱🇺🇱🇻🇱🇾🇲🇦🇲🇨🇲🇩🇲🇪🇲🇫🇲🇬🇲🇭🇲🇰🇲🇱🇲🇲🇲🇳🇲🇴🇲🇵🇲🇶🇲🇷🇲🇸🇲🇹🇲🇺🇲🇻🇲🇼🇲🇽🇲🇾🇲🇿🇳🇦🇳🇨🇳🇪🇳🇫🇳🇬🇳🇮🇳🇱🇳🇴🇳🇵🇳🇷🇳🇺🇳🇿🇴🇲🇵🇦🇵🇪🇵🇫🇵🇬🇵🇭🇵🇰🇵🇱🇵🇲🇵🇳🇵🇷🇵🇸🇵🇹🇵🇼🇵🇾🇶🇦🇷🇪🇷🇴🇷🇸🇷🇺🇷🇼🇸🇦🇸🇧🇸🇨🇸🇩🇸🇪🇸🇬🇸🇭🇸🇮🇸🇯🇸🇰🇸🇱🇸🇲🇸🇳🇸🇴🇸🇷🇸🇸🇸🇹🇸🇻🇸🇽🇸🇾🇸🇿🇹🇦🇹🇨🇹🇩🇹🇫🇹🇬🇹🇭🇹🇯🇹🇰🇹🇱🇹🇲🇹🇳🇹🇴🇹🇷🇹🇹🇹🇻🇹🇼🇹🇿🇺🇦🇺🇬🇺🇲🇺🇳🇺🇸🇺🇾🇺🇿🇻🇦🇻🇨🇻🇪🇻🇬🇻🇮🇻🇳🇻🇺🇼🇫🇼🇸🇽🇰🇾🇪🇾🇹🇿🇦🇿🇲🇿🇼🏴󠁧󠁢󠁥󠁮󠁧󠁿🏴󠁧󠁢󠁳󠁣󠁴󠁿🏴󠁧󠁢󠁷󠁬󠁳󠁿",
};

const EMOJI_POPULAR = "😂😊😍🥰😘😉😁😅😆🤣🙂😎🤩🥳😇😌😴🤤😭😢🥺😳😬😱🤔🤗🤭😒🙄😤😡👀👍👎🙏👏💪🤝✌️🤞💯🔥✨🎉❤️💕";

const recentsKey = "tgEmojiRecents_" + (window.generatorName || "chat");
let emojiRecents = [];
try { emojiRecents = JSON.parse(lsGet(recentsKey) || "[]"); } catch (e) { emojiRecents = []; }
function saveRecents() { try { lsSet(recentsKey, JSON.stringify(emojiRecents)); } catch (e) {} }

let activeCat = emojiRecents.length ? "recents" : "smileys";

let emojiTabListEl = null;
let emojiBackTimer = null;
let emojiBackInterval = null;
function stopEmojiBackRepeat() {
  if (emojiBackTimer) { clearTimeout(emojiBackTimer); emojiBackTimer = null; }
  if (emojiBackInterval) { clearInterval(emojiBackInterval); emojiBackInterval = null; }
}

function renderEmojiTabs() {
  emojiTabsEl.innerHTML = "";
  emojiTabListEl = document.createElement("div");
  emojiTabListEl.id = "emojiTabList";
  for (const cat of EMOJI_CATS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "emojiTab" + (cat.id === "recents" ? " recentsTab" : "");
    b.dataset.cat = cat.id;
    b.title = cat.name;
    b.textContent = cat.icon;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => { e.stopPropagation(); switchEmojiCat(cat.id); });
    emojiTabListEl.appendChild(b);
  }
  emojiTabsEl.appendChild(emojiTabListEl);
  const bb = document.createElement("button");
  bb.type = "button";
  bb.id = "emojiBackBtn";
  bb.className = "emojiBack";
  bb.title = "Backspace";
  bb.setAttribute("aria-label", "Backspace");
  bb.innerHTML = BACKSPACE_SVG;
  bb.addEventListener("mousedown", (e) => e.preventDefault());
  bb.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    stopEmojiBackRepeat();
    backspaceEmoji();
    emojiBackTimer = setTimeout(() => {
      emojiBackInterval = setInterval(backspaceEmoji, 65);
    }, 380);
  });
  bb.addEventListener("pointerup", stopEmojiBackRepeat);
  bb.addEventListener("pointerleave", stopEmojiBackRepeat);
  bb.addEventListener("pointercancel", stopEmojiBackRepeat);
  bb.addEventListener("contextmenu", (e) => e.preventDefault());
  bb.addEventListener("click", (e) => e.stopPropagation());
  emojiTabsEl.appendChild(bb);
}

let _emojiSeg = null;
const _emojiSplitCache = new Map();
function splitEmojis(str) {
  const s = String(str || "");
  if (!s) return [];
  const cached = _emojiSplitCache.get(s);
  if (cached) return cached;
  let out;
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    if (!_emojiSeg) _emojiSeg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    out = Array.from(_emojiSeg.segment(s), seg => seg.segment);
  } else {
    out = Array.from(s);
  }
  if (_emojiSplitCache.size < 32) _emojiSplitCache.set(s, out);
  return out;
}

const BACKSPACE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/></svg>';

// Delegated listeners on emojiGridEl replace hundreds of per-button closures.
emojiGridEl.addEventListener("mousedown", (e) => {
  if (e.target && e.target.closest && e.target.closest(".emojiCell")) e.preventDefault();
});
emojiGridEl.addEventListener("click", (e) => {
  const cell = e.target && e.target.closest ? e.target.closest(".emojiCell") : null;
  if (!cell) return;
  e.stopPropagation();
  insertEmoji(cell.textContent);
});

function addEmojiSection(frag, title, ems, empty) {
  const head = document.createElement("div");
  head.className = "emojiCatHead";
  const t = document.createElement("span");
  t.className = "emojiCatTitle";
  t.textContent = title;
  head.appendChild(t);
  frag.appendChild(head);
  if (empty) {
    const e = document.createElement("div");
    e.className = "emojiEmpty";
    e.textContent = "Tap emojis and they'll show up here";
    frag.appendChild(e);
    return;
  }
  for (let i = 0; i < ems.length; i++) {
    const c = document.createElement("button");
    c.type = "button";
    c.className = "emojiCell";
    c.textContent = ems[i];
    frag.appendChild(c);
  }
}

function renderEmojiGrid(catId) {
  const frag = document.createDocumentFragment();
  if (catId === "recents") {
    if (emojiRecents.length) addEmojiSection(frag, "Recents", emojiRecents);
    else addEmojiSection(frag, "Recents", [], true);
    if (emojiRecents.length < 24) {
      addEmojiSection(frag, "Popular", splitEmojis(EMOJI_POPULAR).filter(e => !emojiRecents.includes(e)));
    }
    emojiGridEl.replaceChildren(frag);
    return;
  }
  const cat = EMOJI_CATS.find(c => c.id === catId);
  addEmojiSection(frag, cat ? cat.name : "", splitEmojis(EMOJI_MAP[catId] || ""));
  emojiGridEl.replaceChildren(frag);
}

function switchEmojiCat(catId) {
  activeCat = catId;
  const list = emojiTabListEl ? emojiTabListEl.children : emojiTabsEl.children;
  let activeBtn = null;
  for (const t of list) {
    const on = t.dataset.cat === catId;
    t.classList.toggle("active", on);
    if (on) activeBtn = t;
  }
  if (activeBtn && activeBtn.scrollIntoView) {
    activeBtn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }
  renderEmojiGrid(catId);
  emojiScroll.scrollTop = 0;
}

let msgSelRange = null;

function saveMsgSelection() {
  if (document.activeElement !== msgInput) return;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const r = sel.getRangeAt(0);
  if (msgInput.contains(r.startContainer) && msgInput.contains(r.endContainer)) {
    msgSelRange = r.cloneRange();
  }
}

function normalizeMsgInput() {
  if (isMsgComposing) return;
  // Collapse any browser-injected <br>/<div> blocks into plain text newlines so
  // caret offset math, formatting, and sendChat() never drop line breaks.
  if (msgInput.querySelector("br, div, p")) {
    const raw = (msgInput.innerText || "").replace(/\r\n?/g, "\n");
    if (!raw.trim()) {
      msgInput.textContent = "";
      msgSelRange = null;
      return;
    }
    const clean = raw.slice(0, MAX_TEXT);
    msgInput.textContent = clean;
    if (document.activeElement === msgInput) setCaretInInput(clean.length);
    else msgSelRange = null;
    return;
  }
  const t = msgInput.textContent;
  if (!t.trim()) {
    if (msgInput.childNodes.length) msgInput.textContent = "";
    msgSelRange = null;
    return;
  }
  if (t.length > MAX_TEXT) {
    msgInput.textContent = t.slice(0, MAX_TEXT);
    const range = document.createRange();
    range.selectNodeContents(msgInput);
    range.collapse(false);
    if (document.activeElement === msgInput) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    msgSelRange = range.cloneRange();
  }
}

function currentInputOffsets() {
  const focused = document.activeElement === msgInput;
  const sel = window.getSelection();
  let range = null;
  if (focused && sel && sel.rangeCount) {
    const r = sel.getRangeAt(0);
    if (msgInput.contains(r.startContainer) && msgInput.contains(r.endContainer)) range = r;
  }
  if (!range && msgSelRange && msgInput.contains(msgSelRange.startContainer) && msgInput.contains(msgSelRange.endContainer)) {
    range = msgSelRange.cloneRange();
  }
  const full = msgInput.textContent;
  if (!range) return { start: full.length, end: full.length, focused };
  const pre = document.createRange();
  pre.selectNodeContents(msgInput);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const endRange = document.createRange();
  endRange.selectNodeContents(msgInput);
  endRange.setEnd(range.endContainer, range.endOffset);
  const end = endRange.toString().length;
  return { start: Math.min(start, full.length), end: Math.min(Math.max(start, end), full.length), focused };
}

function setMsgCaretOffset(offset, keepFocus) {
  const full = msgInput.textContent;
  const clamped = Math.max(0, Math.min(offset, full.length));
  const range = document.createRange();
  const node = msgInput.firstChild;
  if (node && node.nodeType === 3) {
    range.setStart(node, Math.min(clamped, node.data.length));
    range.collapse(true);
  } else {
    range.selectNodeContents(msgInput);
    range.collapse(false);
  }
  msgSelRange = range.cloneRange();
  if (keepFocus || document.activeElement === msgInput) {
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
}

function insertTextAtCaret(text) {
  if (!text) return;
  const { start, end, focused } = currentInputOffsets();
  const full = msgInput.textContent;
  const avail = Math.max(0, MAX_TEXT - (full.length - (end - start)));
  if (avail <= 0) return;
  const ins = String(text).replace(/\r\n?/g, "\n").slice(0, avail);
  if (!ins) return;
  const next = full.slice(0, start) + ins + full.slice(end);
  msgInput.textContent = next;
  const newOff = start + ins.length;
  setMsgCaretOffset(newOff, focused);
  if (newOff >= next.length - 1) msgInput.scrollTop = msgInput.scrollHeight;
  normalizeMsgInput();
  msgInput.dispatchEvent(new Event("input", { bubbles: true }));
}

/* ---------- text format toolbar (bold / italic / strike / code) ---------- */
const fmtBar = document.getElementById("fmtBar");
const FMT_MARK = { bold: ["**", "**"], italic: ["*", "*"], strike: ["~~", "~~"], code: ["`", "`"] };
let fmtSavedRange = null;

function fmtRangeInInput() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!msgInput.contains(r.startContainer) || !msgInput.contains(r.endContainer)) return null;
  if (!r.toString().trim()) return null;
  return r.cloneRange();
}

document.addEventListener("selectionchange", () => {
  const r = fmtRangeInInput();
  if (r) {
    fmtSavedRange = r;
    fmtBar.classList.remove("hide");
  } else {
    fmtBar.classList.add("hide");
  }
});

function fmtOffsets(range, el) {
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  return { start, end: start + range.toString().length };
}

function setCaretInInput(offset) {
  const walker = document.createTreeWalker(msgInput, NodeFilter.SHOW_TEXT);
  let n, acc = 0, node = null, off = 0;
  while ((n = walker.nextNode())) {
    if (acc + n.data.length >= offset) { node = n; off = offset - acc; break; }
    acc += n.data.length;
  }
  const sel = window.getSelection();
  const range = document.createRange();
  if (!node) { range.selectNodeContents(msgInput); range.collapse(false); }
  else { range.setStart(node, off); range.collapse(true); }
  sel.removeAllRanges();
  sel.addRange(range);
  msgSelRange = range.cloneRange();
}

function applyFormat(fmt) {
  const pair = FMT_MARK[fmt];
  if (!pair) return;
  let range = fmtSavedRange ? fmtSavedRange.cloneRange() : fmtRangeInInput();
  if (!range) return;
  const full = msgInput.textContent;
  const { start, end } = fmtOffsets(range, msgInput);
  if (end <= start) return;
  const text = full.slice(start, end);
  const [o, c] = pair;
  let wrapped;
  if (text.length >= o.length + c.length && text.startsWith(o) && text.endsWith(c)) {
    wrapped = text.slice(o.length, text.length - c.length);
  } else {
    wrapped = o + text + c;
  }
  msgInput.textContent = full.slice(0, start) + wrapped + full.slice(end);
  normalizeMsgInput();
  fmtSavedRange = null;
  fmtBar.classList.add("hide");
  setCaretInInput(start + wrapped.length);
  msgInput.dispatchEvent(new Event("input", { bubbles: true }));
  updateSendBtn();
  msgInput.focus();
}
document.querySelectorAll("#fmtBar .fmtBtn").forEach((btn) => {
  const fmt = btn.dataset.fmt;
  let lastTouchApply = 0;
  btn.addEventListener("pointerdown", (e) => {
    const r = fmtRangeInInput();
    if (r) fmtSavedRange = r;
    if (e.pointerType !== "touch") e.preventDefault();
  });
  btn.addEventListener("touchend", (e) => {
    e.preventDefault();
    lastTouchApply = Date.now();
    applyFormat(fmt);
  }, { passive: false });
  btn.addEventListener("click", () => {
    if (Date.now() - lastTouchApply < 450) return;
    applyFormat(fmt);
  });
});
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest("#fmtBar") || e.target.closest("#msgInput")) return;
  fmtSavedRange = null;
  fmtBar.classList.add("hide");
});


/* ---------- @mention ---------- */
const mentionPop = document.getElementById("mentionPop");
let mentionUsersCache = null;
let mentionUsersCacheT = 0;
let mentionFiltered = [];
let mentionIdx = 0;
let mentionGen = 0;
async function getMentionUsers() {
  const now = Date.now();
  if (mentionUsersCache && now - mentionUsersCacheT < 15000) return mentionUsersCache;
  try {
    const r = await socket.rpc.getOnline("");
    const list = JSON.parse(r);
    const names = (list || []).map((u) => u.name).filter((n) => n && n !== myName);
    mentionUsersCache = [...new Set(names)];
    mentionUsersCacheT = now;
  } catch (e) { if (!mentionUsersCache) mentionUsersCache = []; }
  return mentionUsersCache;
}
function hideMentionPop() {
  mentionGen++;
  mentionPop.classList.add("hide");
  mentionPop.textContent = "";
  mentionFiltered = [];
  mentionIdx = 0;
}
function highlightMentionRow() {
  [...mentionPop.children].forEach((r, i) => r.classList.toggle("sel", i === mentionIdx));
}
function updateMentionPop(users, partial) {
  const lower = partial.toLowerCase();
  let matches = users.filter((n) => n.toLowerCase().includes(lower));
  matches.sort((a, b) => {
    const ap = a.toLowerCase().startsWith(lower) ? 0 : 1;
    const bp = b.toLowerCase().startsWith(lower) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return a.localeCompare(b);
  });
  mentionFiltered = matches.slice(0, 8);
  mentionPop.textContent = "";
  if (!mentionFiltered.length) { mentionPop.classList.add("hide"); return; }
  mentionPop.classList.remove("hide");
  mentionFiltered.forEach((name, i) => {
    const row = el("div", "mRow" + (i === 0 ? " sel" : ""));
    const av = el("div", "mAv");
    if (name === "admin") av.classList.add("adminAvatar");
    paintAvatar(av, name);
    row.appendChild(av);
    row.appendChild(el("div", "mName", name));
    row.dataset.name = name;
    row.addEventListener("click", () => selectMention(name));
    row.addEventListener("mousemove", () => { mentionIdx = i; highlightMentionRow(); });
    mentionPop.appendChild(row);
  });
}
function textOffsetUpTo(range) {
  const walker = document.createTreeWalker(msgInput, NodeFilter.SHOW_TEXT);
  let count = 0;
  let node = walker.nextNode();
  while (node) {
    if (node === range.startContainer) { count += range.startOffset; break; }
    count += node.data.length;
    node = walker.nextNode();
  }
  return count;
}
function currentMentionToken() {
  const sel = window.getSelection();
  let range = null;
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0);
    if (msgInput.contains(r.startContainer)) range = r;
  }
  if (!range && msgSelRange && msgInput.contains(msgSelRange.startContainer)) range = msgSelRange.cloneRange();
  if (!range) return null;
  const caretPos = textOffsetUpTo(range);
  const preText = msgInput.textContent.slice(0, caretPos);
  const m = /(?:^|\s)(@[\w\u00c0-\uffff]*)$/.exec(preText);
  if (!m) return null;
  return { token: m[1], caretPos };
}
function updateMentionPopup() {
  mentionGen++;
  const myGen = mentionGen;
  const tok = currentMentionToken();
  if (!tok) { hideMentionPop(); return; }
  getMentionUsers().then((users) => {
    if (myGen !== mentionGen) return;
    const tok2 = currentMentionToken();
    if (!tok2 || tok2.token !== tok.token) { hideMentionPop(); return; }
    updateMentionPop(users, tok.token.slice(1));
  });
}
function selectMention(name) {
  const tok = currentMentionToken();
  if (!tok) return;
  const full = msgInput.textContent;
  const caretPos = tok.caretPos;
  const tokenStart = caretPos - tok.token.length;
  const replaced = full.slice(0, tokenStart) + "@" + name + " " + full.slice(caretPos);
  msgInput.textContent = replaced;
  hideMentionPop();
  const off = Math.min(tokenStart + 1 + name.length + 1, replaced.length);
  const range = document.createRange();
  range.selectNodeContents(msgInput);
  range.collapse(false);
  const node = msgInput.firstChild;
  range.setStart(node && node.nodeType === 3 ? node : msgInput, node && node.nodeType === 3 ? off : 0);
  range.collapse(true);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(range);
  msgSelRange = range.cloneRange();
  normalizeMsgInput();
  msgInput.dispatchEvent(new Event("input", { bubbles: true }));
}
function insertMentionIntoInput(name) {
  const cur = msgInput.textContent;
  const sep = cur && !/[\s]$/.test(cur) ? " " : "";
  msgInput.textContent = cur + sep + "@" + name + " ";
  msgInput.focus();
  const r = document.createRange();
  r.selectNodeContents(msgInput);
  r.collapse(false);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
  msgSelRange = r.cloneRange();
  msgInput.dispatchEvent(new Event("input", { bubbles: true }));
}

function backspaceEmoji() {
  const full = msgInput.textContent;
  if (!full) return;
  const { start, end, focused } = currentInputOffsets();
  let next, newOff;
  if (end > start) {
    next = full.slice(0, start) + full.slice(end);
    newOff = start;
  } else {
    if (start <= 0) return;
    const gs = splitEmojis(full.slice(0, start));
    const last = gs[gs.length - 1];
    if (!last) return;
    newOff = start - last.length;
    next = full.slice(0, newOff) + full.slice(start);
  }
  msgInput.textContent = next;
  if (next.trim()) setMsgCaretOffset(newOff, focused);
  else msgSelRange = null;
  normalizeMsgInput();
  msgInput.dispatchEvent(new Event("input", { bubbles: true }));
}

function insertEmoji(em) {
  insertTextAtCaret(em);
  emojiRecents = [em, ...emojiRecents.filter(e => e !== em)].slice(0, 40);
  saveRecents();
  // Do not reshuffle the Recents grid mid-tap so repeated taps on the same emoji
  // stay on the exact same cell; Recents refreshes on next tab switch or reopen.
}

function isDesktopPointer() {
  return window.matchMedia && window.matchMedia("(min-width: 820px) and (pointer: fine)").matches;
}

function syncPanelRaise() {
  const openPanel = !emojiPanel.classList.contains("hide")
    ? emojiPanel
    : (!gifPanel.classList.contains("hide") ? gifPanel : null);
  appHost.classList.toggle("panel-open", !!openPanel);
  if (openPanel) {
    const cs = getComputedStyle(openPanel);
    const total = openPanel.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
    if (total > 0) appHost.style.setProperty("--panel-h", Math.round(total) + "px");
  } else {
    appHost.style.removeProperty("--panel-h");
  }
}

function isNearScrollBottom() {
  if (!scrollCtnEl) return false;
  return scrollCtnEl.scrollHeight - scrollCtnEl.scrollTop - scrollCtnEl.clientHeight < 64;
}

function openEmojiPanel() {
  if (!emojiPanel.classList.contains("hide")) return;
  const keepBottom = isNearScrollBottom();
  if (!gifPanel.classList.contains("hide")) closeGifPanel();
  emojiPanel.classList.remove("hide");
  emojiBtn.classList.add("active");
  renderEmojiTabs();
  switchEmojiCat(activeCat);
  if (!isDesktopPointer() && document.activeElement === msgInput) msgInput.blur();
  syncPanelRaise();
  if (keepBottom) requestAnimationFrame(() => scrollBottom(true));
}
function closeEmojiPanel() {
  stopEmojiBackRepeat();
  if (emojiPanel.classList.contains("hide")) return;
  emojiPanel.classList.add("hide");
  emojiBtn.classList.remove("active");
  syncPanelRaise();
}
function toggleEmojiPanel() {
  if (emojiPanel.classList.contains("hide")) openEmojiPanel();
  else closeEmojiPanel();
}

emojiPanel.addEventListener("click", (e) => e.stopPropagation());
emojiBtn.addEventListener("mousedown", (e) => { if (isDesktopPointer()) e.preventDefault(); });
emojiBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleEmojiPanel();
});

msgInput.addEventListener("focus", () => {
  if (!isDesktopPointer() && !emojiPanel.classList.contains("hide")) closeEmojiPanel();
  if (!isDesktopPointer() && !gifPanel.classList.contains("hide")) closeGifPanel();
});

/* ================= GIF search ================= */
const gifPanel = document.getElementById("gifPanel");
if (typeof ResizeObserver !== "undefined") {
  const panelRO = new ResizeObserver(() => {
    if (appHost.classList.contains("panel-open")) syncPanelRaise();
  });
  panelRO.observe(emojiPanel);
  panelRO.observe(gifPanel);
}
const gifSearchInput = document.getElementById("gifSearchInput");
const gifSearchBtn = document.getElementById("gifSearchBtn");
const gifChipsEl = document.getElementById("gifChips");
const gifGridEl = document.getElementById("gifGrid");
const gifScroll = document.getElementById("gifScroll");
const gifBtn = document.getElementById("gifBtn");

const GIF_CHIPS = ["funny", "cat", "dog", "dancing", "cute", "wow", "surprised", "laughing", "applause", "party", "thinking", "sleepy"];
let _gifChipsBuilt = false;
function renderGifChips() {
  if (_gifChipsBuilt) return;
  _gifChipsBuilt = true;
  const frag = document.createDocumentFragment();
  for (const c of GIF_CHIPS) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = c;
    b.dataset.q = c;
    frag.appendChild(b);
  }
  gifChipsEl.replaceChildren(frag);
}
gifChipsEl.addEventListener("click", (e) => {
  const b = e.target && e.target.closest ? e.target.closest("button[data-q]") : null;
  if (!b) return;
  const c = b.dataset.q;
  gifSearchInput.value = c;
  runGifSearch(c);
});

const GIPHY_API_KEY = "0LY9G7vJ6CPe7pF1rD2N5xpPiiRjDoNz";

const GIF_PER_PAGE = 30;
const GIF_QUERY_CACHE_TTL = 5 * 60 * 1000;
const gifQueryCache = new Map();
const GIF_BAD_WORDS = [
  /\bsex\b/i, /porn/i, /naked/i, /nude/i, /nudity/i, /boob/i, /boobie/i, /titt/i,
  /\bass\b/i, /\bbooty\b/i, /\bthong\b/i, /lingerie/i, /milf/i, /\bslut\b/i, /\bwhore\b/i,
  /\bfuck/i, /\bbitch/i, /\bdick\b/i, /\bpenis\b/i, /\bvagina/i, /blowjob/i, /handjob/i,
  /orgasm/i, /hentai/i, /nsfw/i, /seduct/i, /striptease/i, /sexy/i, /\bstrip\b/i, /\bhorny\b/i,
  /\bboner/i, /busty/i, /jiggl/i, /pantie/i, /panty/i, /thicc/i, /\bjerk\b/i, /wank/i
];
function gifOk(r) {
  if (!r || !r.images) return false;
  if (r.rating && r.rating !== "g") return false;
  const s = ((r.title || "") + " " + (r.slug || "") + " " + (r.username || "")).toLowerCase();
  return !GIF_BAD_WORDS.some((re) => re.test(s));
}
async function gifFetchPage(query, offset) {
  const key = query.toLowerCase() + ":" + offset;
  const cached = gifQueryCache.get(key);
  if (cached && (Date.now() - cached.ts) < GIF_QUERY_CACHE_TTL) {
    return { items: cached.items, done: cached.done };
  }
  const j = await root.superFetch("https://api.giphy.com/v1/gifs/search?api_key=" + GIPHY_API_KEY + "&q=" + encodeURIComponent(query) + "&limit=" + GIF_PER_PAGE + "&offset=" + offset + "&rating=g").then((r) => r.json());
  const raw = (j && j.data) || [];
  const total = (j && j.pagination && j.pagination.total_count) || 0;
  const items = [];
  for (const r of raw) {
    if (!gifOk(r)) continue;
    const im = r.images;
    const url = (im.downsized && im.downsized.url) || (im.original && im.original.url) || "";
    if (!url) continue;
    const thumb = (im.preview_webp && im.preview_webp.url)
      || (im.fixed_width_downsampled && im.fixed_width_downsampled.webp)
      || (im.fixed_height_small && im.fixed_height_small.webp)
      || (im.preview_gif && im.preview_gif.url)
      || (im.fixed_height_small && im.fixed_height_small.url)
      || url;
    const still = (im.fixed_width_small_still && im.fixed_width_small_still.url)
      || (im.fixed_height_small_still && im.fixed_height_small_still.url)
      || (im.downsized_still && im.downsized_still.url)
      || "";
    const preview = (im.fixed_height && im.fixed_height.webp)
      || (im.original && im.original.webp)
      || thumb;
    items.push({ url, thumb, still, preview });
  }
  const done = raw.length === 0 || (total > 0 && offset + raw.length >= total);
  gifQueryCache.set(key, { items, done, ts: Date.now() });
  while (gifQueryCache.size > 40) gifQueryCache.delete(gifQueryCache.keys().next().value);
  return { items, done };
}
let gifSearchBusy = false;
let gifSearchSeq = 0;
let gifState = { q: "", offset: 0, done: false, waiting: false };

const gifPickerObs = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((entries) => {
      const panelClosed = gifPanel.classList.contains("hide");
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const img = entry.target.firstElementChild;
        if (!img) continue;
        const thumb = img.dataset.thumb;
        const still = img.dataset.still;
        if (!panelClosed && entry.isIntersecting) {
          if (thumb && img.getAttribute("src") !== thumb) img.src = thumb;
        } else if (still && img.getAttribute("src")) {
          if (img.getAttribute("src") !== still) img.src = still;
        }
      }
    }, { root: gifScroll, rootMargin: "180px 0px", threshold: 0.01 })
  : null;

function setGifGridAnimationsActive(active) {
  const cells = gifGridEl.children;
  const scrollTop = gifScroll.scrollTop;
  const viewTop = scrollTop - 180;
  const viewBottom = scrollTop + gifScroll.clientHeight + 180;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (!cell.classList || !cell.classList.contains("gifCell")) continue;
    const img = cell.firstElementChild;
    if (!img) continue;
    const thumb = img.dataset.thumb;
    const still = img.dataset.still;
    if (active) {
      const top = cell.offsetTop;
      const bot = top + cell.offsetHeight;
      if (bot >= viewTop && top <= viewBottom) {
        if (thumb && img.getAttribute("src") !== thumb) img.src = thumb;
      }
    } else if (still && img.getAttribute("src")) {
      if (img.getAttribute("src") !== still) img.src = still;
    }
  }
}

function gifCellEl(r) {
  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = "gifCell";
  cell.dataset.url = r.url;
  if (r.preview) cell.dataset.preview = r.preview;
  const img = document.createElement("img");
  img.loading = "lazy";
  img.decoding = "async";
  img.dataset.thumb = r.thumb;
  if (r.still) img.dataset.still = r.still;
  if (!gifPickerObs) img.src = r.thumb;
  img.alt = "GIF";
  img.onerror = () => {
    if (img.dataset.thumb && img.getAttribute("src") !== img.dataset.thumb) {
      img.src = img.dataset.thumb;
      return;
    }
    img.remove();
  };
  cell.appendChild(img);
  if (gifPickerObs) gifPickerObs.observe(cell);
  return cell;
}
gifGridEl.addEventListener("click", (e) => {
  const cell = e.target && e.target.closest ? e.target.closest(".gifCell[data-url]") : null;
  if (!cell) return;
  closeGifPanel();
  openGifUrlForSend(cell.dataset.url, cell.dataset.preview || "");
});

function appendGifItems(items) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < items.length; i++) frag.appendChild(gifCellEl(items[i]));
  gifGridEl.appendChild(frag);
}
function showGifLoader(show) {
  const l = gifGridEl.querySelector(".gifLoad.more");
  if (show) {
    if (!l) gifGridEl.appendChild(el("div", "gifLoad more", "Loading more…"));
  } else if (l) l.remove();
}
async function gifLoadMore() {
  if (gifSearchBusy || gifState.waiting || gifState.done) return;
  const seq = gifSearchSeq;
  gifState.waiting = true;
  showGifLoader(true);
  try {
    const { items, done } = await gifFetchPage(gifState.q, gifState.offset);
    if (seq !== gifSearchSeq) return;
    gifState.offset += GIF_PER_PAGE;
    gifState.done = done;
    showGifLoader(false);
    appendGifItems(items);
    if (!gifState.done) checkGifScroll();
  } catch (e) {
    if (seq !== gifSearchSeq) return;
    showGifLoader(false);
    gifState.done = true;
    gifGridEl.appendChild(el("div", "gifErr", "Couldn't load more GIFs."));
  } finally {
    if (seq === gifSearchSeq) gifState.waiting = false;
  }
}
function checkGifScroll() {
  if (gifSearchBusy || gifState.waiting || gifState.done) return;
  if (gifScroll.scrollTop + gifScroll.clientHeight >= gifScroll.scrollHeight - 220) gifLoadMore();
}
async function runGifSearch(query) {
  const q = (query || gifSearchInput.value || "").trim();
  if (!q) return;
  const seq = ++gifSearchSeq;
  gifSearchBusy = true;
  gifState = { q, offset: 0, done: false, waiting: false };
  const cached = gifQueryCache.get(q.toLowerCase() + ":0");
  if (!cached || (Date.now() - cached.ts) >= GIF_QUERY_CACHE_TTL) {
    gifGridEl.innerHTML = "<div class='gifLoad'><span class='miniSpinner'></span> Loading…</div>";
  }
  try {
    const { items, done } = await gifFetchPage(q, 0);
    if (seq !== gifSearchSeq) return;
    gifState.offset = GIF_PER_PAGE;
    gifState.done = done;
    if (gifPickerObs) gifPickerObs.disconnect();
    gifGridEl.innerHTML = "";
    gifScroll.scrollTop = 0;
    if (!items.length) {
      if (done) gifGridEl.appendChild(el("div", "gifLoad", "No GIFs found — try another search."));
      else { gifSearchBusy = false; gifLoadMore(); }
      return;
    }
    appendGifItems(items);
    gifSearchBusy = false;
    checkGifScroll();
  } catch (e) {
    if (seq !== gifSearchSeq) return;
    gifGridEl.innerHTML = "<div class='gifErr'>Couldn't load GIFs. Check your connection and try again.</div>";
  } finally {
    if (seq === gifSearchSeq) gifSearchBusy = false;
  }
}
let _gifScrollRaf = 0;
gifScroll.addEventListener("scroll", () => {
  if (_gifScrollRaf) return;
  _gifScrollRaf = requestAnimationFrame(() => {
    _gifScrollRaf = 0;
    checkGifScroll();
  });
}, { passive: true });

function openGifPanel() {
  if (!gifPanel.classList.contains("hide")) return;
  const keepBottom = isNearScrollBottom();
  if (!emojiPanel.classList.contains("hide")) closeEmojiPanel();
  gifPanel.classList.remove("hide");
  gifBtn.classList.add("active");
  renderGifChips();
  if (!gifGridEl.children.length) runGifSearch("funny");
  else requestAnimationFrame(() => setGifGridAnimationsActive(true));
  if (document.activeElement === msgInput) msgInput.blur();
  if (isDesktopPointer()) setTimeout(() => gifSearchInput.focus(), 60);
  syncPanelRaise();
  if (keepBottom) requestAnimationFrame(() => scrollBottom(true));
}
function closeGifPanel() {
  if (gifPanel.classList.contains("hide")) return;
  gifPanel.classList.add("hide");
  gifBtn.classList.remove("active");
  setGifGridAnimationsActive(false);
  syncPanelRaise();
}
function toggleGifPanel() {
  if (gifPanel.classList.contains("hide")) openGifPanel();
  else closeGifPanel();
}

gifPanel.addEventListener("click", (e) => e.stopPropagation());
gifBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleGifPanel();
});
gifSearchBtn.addEventListener("click", () => runGifSearch());
gifSearchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); runGifSearch(); }
});
msgInput.addEventListener("focus", () => {
  if (!gifPanel.classList.contains("hide")) closeGifPanel();
});

menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  translatePop.classList.add("hide");
  textSizePop.classList.add("hide");
  const wasFromList = menuPop.classList.contains("fromList");
  menuPop.classList.remove("fromList");
  if (wasFromList && !menuPop.classList.contains("hide")) return;
  menuPop.classList.toggle("hide");
});
if (peopleMenuBtn) {
  peopleMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    translatePop.classList.add("hide");
    textSizePop.classList.add("hide");
    if (typeof syncMenuProfileItem === "function") syncMenuProfileItem();
    const wasFromList = menuPop.classList.contains("fromList");
    menuPop.classList.add("fromList");
    if (!wasFromList && !menuPop.classList.contains("hide")) return;
    menuPop.classList.toggle("hide");
  });
}
document.addEventListener("click", (e) => {
  menuPop.classList.add("hide");
  translatePop.classList.add("hide");
  textSizePop.classList.add("hide");
  if (!e.target.closest("#emojiPanel") && !e.target.closest("#composeBar")) closeEmojiPanel();
  if (!e.target.closest("#gifPanel") && !e.target.closest("#composeBar")) closeGifPanel();
  if (!e.target.closest("#mentionPop") && !e.target.closest("#composeBar")) hideMentionPop();
});

nickItem.addEventListener("click", () => {
  menuPop.classList.add("hide");
  nickModal.classList.remove("force");
  nickModal.classList.remove("nopfp");
  nickModal.querySelector(".cardTitle").textContent = "Edit profile";
  nickModal.querySelector("#nickOkBtn").textContent = "Save";
  nickInput.value = myName || "";
  // A reserved nickname (admin / protected) is re-verified server-side, so the
  // saved password is offered again instead of demanding a retype.
  nickPassInput.classList.add("hide");
  nickPassInput.value = needsPass(nickInput.value.trim()) ? savedAdminPass : "";
  if (needsPass(nickInput.value.trim())) nickPassInput.classList.remove("hide");
  if (changePassBtn) changePassBtn.classList.toggle("hide", !myName);
  pfpDraft = null;
  renderPfpPreview();
  nickModal.classList.remove("hide");
  nickInput.focus();
});
nickCancelBtn.addEventListener("click", () => {
  // Drop any picture that was uploaded but never saved, so reopening the modal
  // starts from what the room actually has.
  pfpDraft = null;
  nickModal.classList.add("hide");
});

/* ---------- add to home screen ---------- */
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; });
function stepNum(n, txt) {
  const row = el("div", "istep");
  row.appendChild(el("div", "num", String(n)));
  const t = el("div", "txt");
  t.innerHTML = txt;
  row.appendChild(t);
  return row;
}
function buildInstallBody() {
  installBody.innerHTML = "";
  if (window.matchMedia("(display-mode: standalone)").matches) {
    installBody.appendChild(el("div", "ibHead", "Already installed"));
    installBody.appendChild(el("div", null, "You're using Chat Room as an installed app."));
    return;
  }
  if (deferredPrompt) {
    installBody.appendChild(el("div", "ibHead", "Install Chat Room"));
    installBody.appendChild(el("div", null, "Add it to your home screen so it opens like a real app, with its own icon."));
    installBtn.classList.remove("hide");
    return;
  }
  installBtn.classList.add("hide");
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) {
    installBody.appendChild(el("div", "ibHead", "Install on iPhone / iPad"));
    installBody.appendChild(stepNum(1, "Tap the <b>Share</b> button (square with an up arrow) in Safari's toolbar."));
    installBody.appendChild(stepNum(2, "Scroll down and tap <b>Add to Home Screen</b>."));
    installBody.appendChild(stepNum(3, "Tap <b>Add</b> in the top right."));
  } else if (/android/i.test(ua)) {
    installBody.appendChild(el("div", "ibHead", "Install on Android"));
    installBody.appendChild(stepNum(1, "Tap the <b>⋮</b> menu (three dots) in your browser."));
    installBody.appendChild(stepNum(2, "Tap <b>Add to Home screen</b> or <b>Install app</b>."));
    installBody.appendChild(stepNum(3, "Tap <b>Install</b> / <b>Add</b> to confirm."));
  } else {
    installBody.appendChild(el("div", "ibHead", "Install on this computer"));
    installBody.appendChild(stepNum(1, "Click the <b>install icon</b> in the address bar (or <b>⋮</b> menu → <b>Install Chat Room</b>)."));
  }
}
const installItem = document.getElementById("installItem");
if (installItem) installItem.addEventListener("click", () => {
  menuPop.classList.add("hide");
  if (deferredPrompt) {
    const p = deferredPrompt;
    deferredPrompt = null;
    p.prompt();
    p.userChoice.catch(() => {});
    return;
  }
  buildInstallBody();
  installModal.classList.remove("hide");
});
installBtn.addEventListener("click", async () => {
  if (!deferredPrompt) return;
  const p = deferredPrompt;
  deferredPrompt = null;
  installBtn.classList.add("hide");
  p.prompt();
  try { await p.userChoice; } catch (e) {}
  installBody.appendChild(el("div", "ibHead", "Added"));
  installBody.appendChild(el("div", null, "Check your home screen for the new Chat Room icon. If it didn't appear, follow the manual steps below."));
});
installCancelBtn.addEventListener("click", () => installModal.classList.add("hide"));
installModal.addEventListener("click", (e) => { if (e.target === installModal) installModal.classList.add("hide"); });

function forceNick() {
  nickModal.classList.add("force");
  nickModal.classList.remove("nopfp");
  nickModal.querySelector(".cardTitle").textContent = "Create your profile";
  nickModal.querySelector("#nickOkBtn").textContent = "Join";
  nickInput.value = savedNick || "";
  nickPassInput.value = "";
  pfpDraft = null;
  renderPfpPreview();
  nickInput.dispatchEvent(new Event("input"));
  nickModal.classList.remove("hide");
  nickInput.focus();
}
// Force a protected account (or admin) offline so they must re-enter the
// password. Used when the server logs them out, and on reload so a saved
// password never silently keeps a reserved name signed in.
function promptProtectedLogin(name) {
  // persistence: keep saved password so reload restores the session; explicit logouts call clearSavedPass() first
  savedNickApplied = false;
  joinedOnce = false;
  forceNick();
  nickModal.classList.add("nopfp");
  const nm = name || savedNick || "";
  nickModal.querySelector(".cardTitle").textContent = "Log in with your password";
  nickModal.querySelector("#nickOkBtn").textContent = "Log in";
  nickInput.value = nm;
  nickInput.dispatchEvent(new Event("input"));
  nickPassInput.focus();
  toast("Please log in with your password");
}
nickInput.addEventListener("input", () => {
  const v = nickInput.value.trim();
  const wantsAdmin = /^admin$/i.test(v);
  const protName = wantsAdmin ? null : protectedNameFor(v);
  nickPassInput.classList.toggle("hide", !(wantsAdmin || protName || v !== ""));
  if (wantsAdmin) nickPassInput.placeholder = "Admin password";
  else if (protName) nickPassInput.placeholder = "Password for " + protName;
  else if (v !== "") nickPassInput.placeholder = "Password";
  renderPfpPreview();
});
nickOkBtn.addEventListener("click", async () => {
  const prevName = myName;
  const rawName = nickInput.value.trim();
  let name = rawName.slice(0, 20);
  if (!name) {
    if (nickModal.classList.contains("force")) toast("Enter a name to join the chat");
    return;
  }
  const ruleMsg = nameRuleMsg(name);
  if (ruleMsg) {
    toast(ruleMsg);
    nickInput.focus();
    return;
  }
  if (nameHasBlacklisted(name)) {
    toast("That name contains a blocked word — please pick another");
    nickInput.focus();
    return;
  }
  const wantsAdmin = /^admin$/i.test(name);
  const protName = wantsAdmin ? null : protectedNameFor(name);
  const needsPassword = wantsAdmin || !!protName || nickPassInput.value !== "";
  if (wantsAdmin) name = "admin";
  else if (protName) name = protName;
  if (needsPassword && !nickPassInput.value) {
    nickPassInput.classList.remove("hide");
    nickPassInput.placeholder = wantsAdmin ? "Admin password" : "Password for " + protName;
    nickPassInput.focus();
    toast(wantsAdmin ? "Enter the admin password" : "Enter the password for " + protName);
    return;
  }
  for (let i = 0; i < 50 && !(socket && socket.readyState === 1); i++) await new Promise((r) => setTimeout(r, 200));
  if (!socket || socket.readyState !== 1) return;
  if (pfpBusy) { toast("Wait for the photo to finish uploading"); return; }
  try {
    const payload = { name, uid: myUid, ...(needsPassword ? { password: nickPassInput.value } : {}) };
    // Only sent when this visit actually changed the picture, so an ordinary
    // rename never clears it.
    if (pfpDraft !== null) payload.pfp = pfpDraft;
    const r = await socket.rpc.setName(JSON.stringify(payload));
    if (r === "ok") {
      if (prevName && prevName !== name) {
        renameMyDomMessages(name);
        sbRenameMyRows(prevName, name);
        sbRenameDmMirror(prevName, name);
      }
      myName = name;
      savedNickApplied = true;
      joinedOnce = true;
      if (pfpDraft !== null) { setPfpLocal(name, pfpDraft); pfpDraft = null; }
      reclassifyOwnership();
      updateGate();
      persistNick(name, needsPassword ? nickPassInput.value : "", true);
      if (name === "admin") toast("Admin mode: golden badge enabled");
      else if (protName) toast("Signed in as " + protName);
      nickModal.classList.remove("force");
      nickModal.classList.add("hide");
      if (name === "admin") {
        addAdminActionButtons();
      }
    } else if (r === "kicked" || String(r || "").startsWith("kicked:")) {
      toast(formatKickMsg(r));
    } else if (r === "wrong_password") {
      toast(wantsAdmin ? "Wrong admin password" : "Wrong password for " + name);
      nickPassInput.value = "";
      nickPassInput.focus();
    } else if (r === "password_required") {
      nickPassInput.classList.remove("hide");
      nickPassInput.placeholder = wantsAdmin ? "Admin password" : "Password for " + name;
      nickPassInput.focus();
      toast(wantsAdmin ? "Enter the admin password" : "Enter the password for " + name);
    } else if (r === "password_setup") {
      nickPassInput.classList.remove("hide");
      nickPassInput.placeholder = "Create a password for " + name;
      nickPassInput.focus();
      toast("New username — create a password for " + name);
    } else if (r === "weak_password") {
      toast("Password must be at least 4 characters");
      nickPassInput.value = "";
      nickPassInput.focus();
    } else if (r === "db_error") {
      toast("Accounts update needed — ask admin to run supabase.sql");
    } else if (r === "too_many_attempts") {
      toast("Too many attempts. Try again later.");
    } else if (r === "name_taken") {
      toast("\u201C" + name + "\u201D is already in use \u2014 please pick another name");
      nickInput.focus();
    } else if (r === "banned") {
      showBannedModal();
      toast("That name is banned in this chat");
    } else if (r === "blocked_word") {
      toast("That name contains a blocked word — please pick another");
      nickInput.focus();
    } else if (r === "invalid") {
      toast("Use at least 4 letters — only letters, numbers, - and _ allowed");
    }
  } catch (e) {}
});
nickInput.addEventListener("keydown", (e) => { if (e.key === "Enter") nickOkBtn.click(); });
const changePassBtn = document.getElementById("changePassBtn");
const changePassModal = document.getElementById("changePassModal");
const cpCurrentInput = document.getElementById("cpCurrentInput");
const cpNewInput = document.getElementById("cpNewInput");
const cpConfirmInput = document.getElementById("cpConfirmInput");
const cpCancelBtn = document.getElementById("cpCancelBtn");
const cpOkBtn = document.getElementById("cpOkBtn");
if (changePassBtn && changePassModal) {
  let cpBusy = false;
  function closeChangePassModal() {
    if (cpBusy) return;
    cpCurrentInput.value = "";
    cpNewInput.value = "";
    cpConfirmInput.value = "";
    changePassModal.classList.add("hide");
  }
  changePassBtn.addEventListener("click", () => {
    if (!myName) { toast("Join first to change your password"); return; }
    cpCurrentInput.value = "";
    cpNewInput.value = "";
    cpConfirmInput.value = "";
    changePassModal.classList.remove("hide");
    cpCurrentInput.focus();
  });
  cpCancelBtn.addEventListener("click", closeChangePassModal);
  changePassModal.addEventListener("click", (e) => { if (e.target === changePassModal) closeChangePassModal(); });
  cpCurrentInput.addEventListener("keydown", (e) => { if (e.key === "Enter") cpNewInput.focus(); });
  cpNewInput.addEventListener("keydown", (e) => { if (e.key === "Enter") cpConfirmInput.focus(); });
  cpConfirmInput.addEventListener("keydown", (e) => { if (e.key === "Enter") cpOkBtn.click(); });
  cpOkBtn.addEventListener("click", async () => {
    if (cpBusy || !myName) return;
    const curPass = cpCurrentInput.value;
    const newPass = cpNewInput.value;
    const confirmPass = cpConfirmInput.value;
    if (!curPass) {
      toast("Enter your current password");
      cpCurrentInput.focus();
      return;
    }
    if (newPass.length < 4) {
      toast("New password must be at least 4 characters");
      cpNewInput.focus();
      return;
    }
    if (newPass !== confirmPass) {
      toast("New passwords don't match");
      cpConfirmInput.value = "";
      cpConfirmInput.focus();
      return;
    }
    if (newPass === curPass) {
      toast("New password must be different from current password");
      cpNewInput.focus();
      return;
    }
    for (let i = 0; i < 25 && !(socket && socket.readyState === 1); i++) await new Promise((r) => setTimeout(r, 200));
    if (!socket || socket.readyState !== 1) { toast("Not connected — try again"); return; }
    cpBusy = true;
    cpOkBtn.disabled = true;
    cpOkBtn.textContent = "Updating\u2026";
    try {
      const r = await socket.rpc.changePassword(JSON.stringify({ currentPassword: curPass, newPassword: newPass }));
      if (r === "ok") {
        persistNick(myName, newPass);
        if (nickInput.value.trim().toLowerCase() === myName.toLowerCase()) {
          nickPassInput.value = newPass;
        }
        cpBusy = false;
        cpOkBtn.disabled = false;
        cpOkBtn.textContent = "Update";
        closeChangePassModal();
        toast("Password updated");
        return;
      }
      if (r === "wrong_password" || r === "password_required") {
        toast("Current password is incorrect");
        cpCurrentInput.value = "";
        cpCurrentInput.focus();
      } else if (r === "weak_password") {
        toast("New password must be at least 4 characters");
        cpNewInput.focus();
      } else if (r === "same_password") {
        toast("New password must be different from current password");
        cpNewInput.focus();
      } else if (r === "too_many_attempts") {
        toast("Too many attempts. Try again later.");
      } else if (r === "admin_unsupported") {
        toast("Admin password cannot be changed here");
      } else {
        toast("Couldn't update password");
      }
    } catch (e) {
      toast("Couldn't update password");
    }
    cpBusy = false;
    cpOkBtn.disabled = false;
    cpOkBtn.textContent = "Update";
  });
}
const delAccountBtn = document.getElementById("delAccountBtn");
const delAccModal = document.getElementById("delAccModal");
const delAccPassInput = document.getElementById("delAccPassInput");
const delAccCancelBtn = document.getElementById("delAccCancelBtn");
const delAccOkBtn = document.getElementById("delAccOkBtn");
if (delAccountBtn && delAccModal) {
  delAccountBtn.addEventListener("click", () => {
    if (!myName) { toast("Join first, then you can delete that account"); return; }
    delAccPassInput.value = "";
    delAccModal.classList.remove("hide");
    delAccPassInput.focus();
  });
  delAccCancelBtn.addEventListener("click", () => delAccModal.classList.add("hide"));
  delAccPassInput.addEventListener("keydown", (e) => { if (e.key === "Enter") delAccOkBtn.click(); });
  let delAccBusy = false;
  const delAccArm = { armed: false };
  delAccOkBtn.addEventListener("click", async () => {
    if (delAccBusy || !myName) return;
    if (!delAccArm.armed) {
      delAccArm.armed = true;
      delAccOkBtn.textContent = "Tap again to confirm";
      setTimeout(() => { delAccArm.armed = false; try { delAccOkBtn.textContent = "Delete"; } catch (e) {} }, 4000);
      return;
    }
    const pass = delAccPassInput.value;
    delAccBusy = true;
    delAccOkBtn.disabled = true;
    try {
      const deletingName = myName;
      const wasImpersonating = adminImpersonating;
      const r = await socket.rpc.deleteMyAccount(JSON.stringify({ password: pass }));
      if (r === "ok") {
        fakeUsers.delete(deletingName);
        applyRename(deletingName, "Deleted Account", "");
        if (wasImpersonating) {
          delAccModal.classList.add("hide");
          await returnToAdminSession();
          refreshFakeList();
          await loadAdminUsers();
          delAccBusy = false;
          delAccArm.armed = false;
          delAccOkBtn.disabled = false;
          delAccOkBtn.textContent = "Delete";
          toast("Deleted simulated account " + deletingName);
          return;
        }
        try {
          const drop = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (/nick|pass|pfp|uid|dm_|unread|thread|mention|draft|myname|savednick/i.test(k || "")) drop.push(k);
          }
          drop.forEach((k) => localStorage.removeItem(k));
        } catch (e) {}
        location.reload();
        return;
      }
      if (r === "password_required") { toast("Enter your password to delete your account"); delAccPassInput.focus(); }
      else if (r === "wrong_password") { toast("Wrong password"); delAccPassInput.focus(); }
      else toast("Couldn't delete account: " + r);
    } catch (e) { toast("Couldn't delete account"); }
    delAccBusy = false;
    delAccArm.armed = false;
    delAccOkBtn.disabled = false;
    delAccOkBtn.textContent = "Delete";
  });
}
nickPassInput.addEventListener("keydown", (e) => { if (e.key === "Enter") nickOkBtn.click(); });

titleEditBtn.addEventListener("click", () => {
  titleInput.value = chatTitle.textContent;
  titleModal.classList.remove("hide");
  titleInput.focus();
});
titleCancelBtn.addEventListener("click", () => titleModal.classList.add("hide"));
titleOkBtn.addEventListener("click", async () => {
  const v = titleInput.value.trim().slice(0, 60);
  if (!v) { toast("Enter a title"); return; }
  titleModal.classList.add("hide");
  try {
    const r = await socket.rpc.setTitle(v);
    if (r !== "ok") toast("Couldn't change title: " + r);
  } catch (e) {}
});
titleInput.addEventListener("keydown", (e) => { if (e.key === "Enter") titleOkBtn.click(); });

iconBtn.addEventListener("click", () => {
  iconModal.classList.remove("hide");
});
iconCancelBtn.addEventListener("click", () => iconModal.classList.add("hide"));
iconUploadBtn.addEventListener("click", () => iconInput.click());
iconInput.addEventListener("change", async () => {
  const file = iconInput.files[0];
  iconInput.value = "";
  if (!file) return;
  let blob;
  try {
    blob = await resizeImage(file, 512, 0.9);
  } catch (e) {
    toast("Couldn't read that image.");
    return;
  }
  iconDesc.textContent = "Uploading…";
  iconUploadBtn.disabled = true;
  iconRemoveBtn.disabled = true;
  try {
    const up2 = await root.uploadPlugin(blob);
    const url = String(up2.url || "");
    if (up2.error || !url) { toast("Upload failed: " + (up2.error || "unknown error")); return; }
    const r = await socket.rpc.setIcon(url);
    if (r === "ok") {
      toast("Group icon updated");
      if (typeof nsfwModerateGroupIcon === "function") nsfwModerateGroupIcon(url, blob);
    }
    else toast("Couldn't set icon: " + r);
  } catch (e) {
    toast("Upload failed.");
  } finally {
    iconDesc.textContent = "Upload a new icon for this chat.";
    iconUploadBtn.disabled = false;
    iconRemoveBtn.disabled = false;
    iconModal.classList.add("hide");
  }
});
iconRemoveBtn.addEventListener("click", async () => {
  try {
    const r = await socket.rpc.setIcon("");
    if (r === "ok") toast("Group icon removed");
  } catch (e) {}
  iconModal.classList.add("hide");
});

clearItem.addEventListener("click", () => {
  menuPop.classList.add("hide");
  const desc = clearModal.querySelector(".cardDesc");
  desc.textContent = isAdmin()
    ? "This permanently deletes the conversation for everyone from the server."
    : "This clears the chat from your view only. Other users can still see the history.";
  clearModal.classList.remove("hide");
});
clearCancelBtn.addEventListener("click", () => clearModal.classList.add("hide"));
clearOkBtn.addEventListener("click", async () => {
  clearModal.classList.add("hide");
  if (isAdmin()) {
    try {
      const r = await socket.rpc.clearAll("");
      if (r === "ok") toast("Chat history cleared for everyone");
      else toast("Clear failed: " + r);
    } catch (e) {}
  } else {
    clearedAt = Date.now();
    lsSet(clearedKey, String(clearedAt));
    seenMsgIds.clear();
    msgByWrapCleanup(roomMessagesEl);
    roomMessagesEl.textContent = "";
    toast("Chat cleared (your view)");
  }
});

delCancelBtn.addEventListener("click", () => {
  delModal.classList.add("hide");
  pendingDelIds = [];
});
const delSilentBtn = document.getElementById("delSilentBtn");
// Deleting a message in a private chat means "unsend": it goes to the thread,
// never to the room's moderation path, and only your own messages qualify.
function performDelete(id, forceSilent) {
  if (!id) return;
  const n = [...messagesEl.children].find((c) => c.dataset && c.dataset.id === id);
  if (n && !nodeDeletable(n)) return;
  if (convo.mode === "dm") {
    const isDmDelNote = !!(n && n.querySelector(".delnoteText"));
    if (!n || (!wrapIsMine(n) && !(isAdmin() && isDmDelNote))) return;
    const delTs = Number(n.dataset.ts) || null;
    const delFrom = n.dataset.from || null;
    sbDmMirrorDelete(convo.peer, { ts: delTs, from: delFrom });
    n.remove();
    updateBubbleTails();
    const cached = dmFullMsgsByPeer.get(convo.peer);
    if (cached && cached.length) {
      const idx = cached.findIndex((x) => x && ((id && String(x.id || "") === String(id)) || (delFrom && delTs != null && x.from === delFrom && Number(x.ts) === delTs)));
      if (idx !== -1) {
        cached.splice(idx, 1);
        const sIdx = dmRenderedStartByPeer.get(convo.peer);
        const eIdx = dmRenderedEndByPeer.get(convo.peer);
        if (typeof sIdx === "number" && idx < sIdx) dmRenderedStartByPeer.set(convo.peer, Math.max(0, sIdx - 1));
        if (typeof eIdx === "number" && idx < eIdx) dmRenderedEndByPeer.set(convo.peer, Math.max(0, eIdx - 1));
      }
    }
    dmSend({ ev: "del", id, ts: delTs, from: delFrom });
    return;
  }
  const isOwn = !!(n && n.dataset.from && wrapIsMine(n));
  // The audit archive lives on the server, which may not hold this message at
  // all (old rows exist only in the history store), so ship a snapshot of what
  // is being deleted along with the request.
  const mm = findMsgById(id) || (n ? msgByWrap.get(n) : null);
  const isDelNote = !!(mm && mm.t === "delnote") || !!(n && n.querySelector(".delnoteText"));
  const effSilent = forceSilent || isDelNote;
  const snap = (mm && !isDelNote) ? { t: mm.t, text: mm.text || "", url: mm.url || "", caption: mm.caption || "", dur: mm.dur || 0, size: mm.size || 0 } : null;
  // A moderator deleting someone else's message leaves a note, so the row stays
  // put for the server's delnote broadcast to replace it.
  const keepForDelNote = !effSilent && !isOwn && (isAdmin() || verifiedSet.has(myName)) && n && n.dataset.from && socket && socket.readyState === 1;
  if (!keepForDelNote) sbDeleteDom(id);
  if (socket && socket.readyState === 1) {
    socket.send(JSON.stringify({
      t: "del", id, snap,
      silent: effSilent ? true : (isOwn ? true : undefined),
      ts: n ? Number(n.dataset.ts) || null : null,
      from: n ? n.dataset.from || null : null,
      uid: n ? n.dataset.uid || null : null
    }));
  }
}
delSilentBtn.addEventListener("click", () => {
  delModal.classList.add("hide");
  const ids = pendingDelIds;
  pendingDelIds = [];
  for (const id of ids) performDelete(id, true);
  endSelection();
});
delOkBtn.addEventListener("click", () => {
  delModal.classList.add("hide");
  const ids = pendingDelIds;
  pendingDelIds = [];
  for (const id of ids) performDelete(id, false);
  endSelection();
});

// ---------- multi-select toolbar (long-press a message, tools in header) ----------
const appEl = document.getElementById("app");
const selBar = document.getElementById("selBar");
const selCount = document.getElementById("selCount");
const actReplyBtn = document.getElementById("actReplyBtn");
const actCopyBtn = document.getElementById("actCopyBtn");
const actEditBtn = document.getElementById("actEditBtn");
const actVerBtn = document.getElementById("actVerBtn");
const actFlagBtn = document.getElementById("actFlagBtn");
const actKickBtn = document.getElementById("actKickBtn");
const actBanBtn = document.getElementById("actBanBtn");
const actDelBtn = document.getElementById("actDelBtn");
const actPinBtn = document.getElementById("actPinBtn");
const selCloseBtn = document.getElementById("selCloseBtn");
const selActionBar = document.getElementById("selActionBar");
actReplyBtn.innerHTML = REPLY_SVG;
actCopyBtn.innerHTML = COPY_SVG;
actEditBtn.innerHTML = EDIT_SVG;
actPinBtn.innerHTML = PIN_SVG;
actDelBtn.innerHTML = DEL_SVG;
actFlagBtn.innerHTML = FLAG_SVG;
if (actKickBtn) actKickBtn.innerHTML = KICK_SVG;
actBanBtn.innerHTML = BAN_SVG;
actVerBtn.innerHTML = VERIFY_SVG;

const msgByWrap = new Map();
const selItems = new Map();
let selectionMode = false;

function selectedMsgs() { return [...selItems.values()]; }
function distinctSelUsers() { const s = new Set(); for (const m of selItems.values()) if (m.from) s.add(m.from); return [...s]; }

function updateSelBar() {
  const n = selItems.size;
  selCount.textContent = n ? (n === 1 ? "1 selected" : n + " selected") : "select messages";
  const admin = isAdmin();
  const users = distinctSelUsers();
  const target = users[0];
  const protectedSel = users.some((u) => u === "admin" || verifiedSet.has(u));
  const mod = admin || (verifiedSet.has(myName) && !protectedSel);
  // A private chat has no moderation tools: nobody can be verified, flagged,
  // inspected or banned from inside a one-to-one conversation.
  const dm = convo.mode === "dm";
  actVerBtn.classList.toggle("hide", !admin || dm);
  actFlagBtn.classList.toggle("hide", !mod || dm);
  if (actKickBtn) {
    actKickBtn.classList.toggle("hide", !mod || dm);
    actKickBtn.title = "Kick " + (target || "user");
  }
  actBanBtn.classList.toggle("hide", !mod || dm);
  const ver = target && verifiedSet.has(target);
  actVerBtn.title = ver ? "Remove verification badge" : "Give verification badge to " + (target || "user");
  actVerBtn.innerHTML = ver ? VERIFIED_BADGE_SVG : VERIFY_SVG;
  const banned = target && bannedNames.has(target);
  actBanBtn.title = banned ? "Unban " + target : "Ban " + target + " (permanent)";
  actBanBtn.innerHTML = banned ? UNBAN_SVG : BAN_SVG;
  const selAll = [...selItems.values()];
  const _pinSingle = selAll.length === 1 ? selAll[0] : null;
  const canPin = (isAdmin() || verifiedSet.has(myName)) && !dm && !!_pinSingle && (_pinSingle.t === "chat" || _pinSingle.t === "img");
  const _pb = document.getElementById("actPinBtn");
  if (_pb) _pb.classList.toggle("hide", !canPin);
  const canDel = dm ? selAll.every((x) => isMine(x) || (admin && x.t === "delnote")) : (admin || selAll.every((x) => isMine(x)) || (verifiedSet.has(myName) && selAll.every(canDeleteMsg)));
  actDelBtn.classList.toggle("hide", !canDel);
  const selList = [...selItems.values()];
  const single = selList.length === 1 ? selList[0] : null;
  actEditBtn.classList.toggle("hide", !(single && isMine(single) && (single.t === "chat" || single.t === "img")));
  const btmTools = [actVerBtn, actFlagBtn, actKickBtn, actBanBtn].filter(Boolean);
  const btmEmpty = btmTools.every((b) => b.classList.contains("hide"));
  selActionBar.classList.toggle("empty", btmEmpty);
  appEl.classList.toggle("selModeNoComposer", selectionMode && !btmEmpty);
}

function withScrollPinned(fn, anchorEl) {
  const sc = scrollCtnEl;
  const prevTop = sc.scrollTop;
  const prevStick = stickToBottom;
  const sct = sc.getBoundingClientRect();
  let anchor = null;
  if (anchorEl && anchorEl.isConnected) {
    anchor = { el: anchorEl, off: anchorEl.getBoundingClientRect().top - sct.top };
  } else {
    const minTop = sct.top + (isDesk() ? 76 : 1);
    for (const child of messagesEl.children) {
      const r = child.getBoundingClientRect();
      if (r.bottom > minTop) { anchor = { el: child, off: r.top - sct.top }; break; }
    }
  }
  selSuppressResyncUntil = Date.now() + 220;
  fn();
  if (!anchor || !anchor.el.isConnected) {
    if (Math.abs(sc.scrollTop - prevTop) >= 1) sc.scrollTop = prevTop;
    stickToBottom = prevStick;
    return;
  }
  const cr = sc.getBoundingClientRect();
  const ar = anchor.el.getBoundingClientRect();
  const delta = (ar.top - cr.top) - anchor.off;
  if (Math.abs(delta) >= 1) {
    sc.scrollTop += delta;
  } else if (Math.abs(sc.scrollTop - prevTop) >= 1) {
    sc.scrollTop = prevTop;
  }
  stickToBottom = prevStick;
}

function beginSelection(wrap, m) {
  if (typeof closeMsgSearch === "function") closeMsgSearch();
  selectionMode = true;
  closeReactionBar();
  closeEmojiPicker();
  closeEmojiPanel();
  closeGifPanel();
  withScrollPinned(() => {
    appEl.classList.add("selMode");
    selItems.set(wrap, m);
    wrap.classList.add("selected");
    updateSelBar();
  }, wrap);
}
function toggleSelect(wrap, m) {
  if (!selectionMode) { beginSelection(wrap, m); return; }
  if (selItems.has(wrap)) {
    selItems.delete(wrap);
    wrap.classList.remove("selected");
    if (selItems.size === 0) { endSelection(wrap); return; }
  }
  else { selItems.set(wrap, m); wrap.classList.add("selected"); }
  updateSelBar();
}
function endSelection(anchorEl) {
  const anchor = (anchorEl && anchorEl.nodeType === 1) ? anchorEl : (selItems.size ? selItems.keys().next().value : null);
  selectionMode = false;
  withScrollPinned(() => {
    appEl.classList.remove("selMode");
    appEl.classList.remove("selModeNoComposer");
    for (const w of selItems.keys()) w.classList.remove("selected");
    selItems.clear();
    updateSelBar();
  }, anchor);
}

/* ================= message reactions =================
   Tap a message to pop up a short emoji bar; picking one toggles your reaction
   on that message. The server holds the canonical map (stored on the message
   itself, so it's durable and dies with the message); this mirrors it in rxMap
   keyed by author+timestamp, which lines up with rows rendered from the history
   store as well as live ones. */
const RX_EMOJIS = ["\u2764\uFE0F", "\uD83D\uDC4D", "\uD83D\uDC4E", "\uD83D\uDD25", "\uD83D\uDE02", "\uD83D\uDC4F", "\uD83D\uDE01"];

/* Generated from Unicode emoji-test.txt (fully-qualified, base forms; skin-tone variants omitted).
   Groups are [name, "emoji name\u0001emoji name\u0001..."]. */
const EMOJI_GROUPS = [
["Smileys & Emotion","😀 grinning face\u0001😃 grinning face with big eyes\u0001😄 grinning face with smiling eyes\u0001😁 beaming face with smiling eyes\u0001😆 grinning squinting face\u0001😅 grinning face with sweat\u0001🤣 rolling on the floor laughing\u0001😂 face with tears of joy\u0001🙂 slightly smiling face\u0001🙃 upside-down face\u0001🫠 melting face\u0001🫫 cracking face\u0001😉 winking face\u0001😊 smiling face with smiling eyes\u0001😇 smiling face with halo\u0001🥰 smiling face with hearts\u0001😍 smiling face with heart-eyes\u0001🤩 star-struck\u0001😘 face blowing a kiss\u0001😗 kissing face\u0001☺️ smiling face\u0001😚 kissing face with closed eyes\u0001😙 kissing face with smiling eyes\u0001🥲 smiling face with tear\u0001😋 face savoring food\u0001😛 face with tongue\u0001😜 winking face with tongue\u0001🤪 zany face\u0001😝 squinting face with tongue\u0001🤑 money-mouth face\u0001🤗 smiling face with open hands\u0001🤭 face with hand over mouth\u0001🫢 face with open eyes and hand over mouth\u0001🫣 face with peeking eye\u0001🤫 shushing face\u0001🤔 thinking face\u0001🫡 saluting face\u0001🤐 zipper-mouth face\u0001🤨 face with raised eyebrow\u0001😐 neutral face\u0001😑 expressionless face\u0001😶 face without mouth\u0001🫥 dotted line face\u0001😶‍🌫️ face in clouds\u0001😏 smirking face\u0001😒 unamused face\u0001🙄 face with rolling eyes\u0001😬 grimacing face\u0001😮‍💨 face exhaling\u0001🤥 lying face\u0001🫨 shaking face\u0001🙂‍↔️ head shaking horizontally\u0001🙂‍↕️ head shaking vertically\u0001😌 relieved face\u0001😔 pensive face\u0001😪 sleepy face\u0001🤤 drooling face\u0001😴 sleeping face\u0001🫩 face with bags under eyes\u0001😷 face with medical mask\u0001🤒 face with thermometer\u0001🤕 face with head-bandage\u0001🤢 nauseated face\u0001🤮 face vomiting\u0001🤧 sneezing face\u0001🥵 hot face\u0001🥶 cold face\u0001🥴 woozy face\u0001😵 face with crossed-out eyes\u0001😵‍💫 face with spiral eyes\u0001🤯 exploding head\u0001🤠 cowboy hat face\u0001🥳 partying face\u0001🥸 disguised face\u0001😎 smiling face with sunglasses\u0001🤓 nerd face\u0001🧐 face with monocle\u0001😕 confused face\u0001🫤 face with diagonal mouth\u0001😟 worried face\u0001🙁 slightly frowning face\u0001☹️ frowning face\u0001😮 face with open mouth\u0001😯 hushed face\u0001😲 astonished face\u0001😳 flushed face\u0001🫪 distorted face\u0001🥺 pleading face\u0001🥹 face holding back tears\u0001😦 frowning face with open mouth\u0001😧 anguished face\u0001😨 fearful face\u0001😰 anxious face with sweat\u0001😥 sad but relieved face\u0001😢 crying face\u0001😭 loudly crying face\u0001😱 face screaming in fear\u0001😖 confounded face\u0001😣 persevering face\u0001😞 disappointed face\u0001😓 downcast face with sweat\u0001😩 weary face\u0001😫 tired face\u0001🥱 yawning face\u0001😤 face with steam from nose\u0001😡 enraged face\u0001😠 angry face\u0001🤬 face with symbols on mouth\u0001😈 smiling face with horns\u0001👿 angry face with horns\u0001💀 skull\u0001☠️ skull and crossbones\u0001💩 pile of poo\u0001🤡 clown face\u0001👹 ogre\u0001👺 goblin\u0001👻 ghost\u0001👽 alien\u0001👾 alien monster\u0001🤖 robot\u0001😺 grinning cat\u0001😸 grinning cat with smiling eyes\u0001😹 cat with tears of joy\u0001😻 smiling cat with heart-eyes\u0001😼 cat with wry smile\u0001😽 kissing cat\u0001🙀 weary cat\u0001😿 crying cat\u0001😾 pouting cat\u0001🙈 see-no-evil monkey\u0001🙉 hear-no-evil monkey\u0001🙊 speak-no-evil monkey\u0001💌 love letter\u0001💘 heart with arrow\u0001💝 heart with ribbon\u0001💖 sparkling heart\u0001💗 growing heart\u0001💓 beating heart\u0001💞 revolving hearts\u0001💕 two hearts\u0001💟 heart decoration\u0001❣️ heart exclamation\u0001💔 broken heart\u0001❤️‍🔥 heart on fire\u0001❤️‍🩹 mending heart\u0001❤️ red heart\u0001🩷 pink heart\u0001🧡 orange heart\u0001💛 yellow heart\u0001💚 green heart\u0001💙 blue heart\u0001🩵 light blue heart\u0001💜 purple heart\u0001🤎 brown heart\u0001🖤 black heart\u0001🩶 grey heart\u0001🤍 white heart\u0001💋 kiss mark\u0001💯 hundred points\u0001💢 anger symbol\u0001🫯 fight cloud\u0001💥 collision\u0001💫 dizzy\u0001💦 sweat droplets\u0001💨 dashing away\u0001🕳️ hole\u0001💬 speech balloon\u0001👁️‍🗨️ eye in speech bubble\u0001🗨️ left speech bubble\u0001🗯️ right anger bubble\u0001💭 thought balloon\u0001💤 ZZZ"],
["People & Body","👋 waving hand\u0001🤚 raised back of hand\u0001🖐️ hand with fingers splayed\u0001✋ raised hand\u0001🖖 vulcan salute\u0001🫱 rightwards hand\u0001🫲 leftwards hand\u0001🫳 palm down hand\u0001🫴 palm up hand\u0001🫷 leftwards pushing hand\u0001🫸 rightwards pushing hand\u0001👌 OK hand\u0001🤌 pinched fingers\u0001🤏 pinching hand\u0001✌️ victory hand\u0001🤞 crossed fingers\u0001🫰 hand with index finger and thumb crossed\u0001🤟 love-you gesture\u0001🤘 sign of the horns\u0001🤙 call me hand\u0001👈 backhand index pointing left\u0001👉 backhand index pointing right\u0001👆 backhand index pointing up\u0001🖕 middle finger\u0001👇 backhand index pointing down\u0001☝️ index pointing up\u0001🫵 index pointing at the viewer\u0001👍 thumbs up\u0001👎 thumbs down\u0001🫹 leftwards thumb sign\u0001🫺 rightwards thumb sign\u0001✊ raised fist\u0001👊 oncoming fist\u0001🤛 left-facing fist\u0001🤜 right-facing fist\u0001👏 clapping hands\u0001🙌 raising hands\u0001🫶 heart hands\u0001👐 open hands\u0001🤲 palms up together\u0001🤝 handshake\u0001🙏 folded hands\u0001✍️ writing hand\u0001💅 nail polish\u0001🤳 selfie\u0001💪 flexed biceps\u0001🦾 mechanical arm\u0001🦿 mechanical leg\u0001🦵 leg\u0001🦶 foot\u0001👂 ear\u0001🦻 ear with hearing aid\u0001👃 nose\u0001🧠 brain\u0001🫀 anatomical heart\u0001🫁 lungs\u0001🦷 tooth\u0001🦴 bone\u0001👀 eyes\u0001👁️ eye\u0001👅 tongue\u0001👄 mouth\u0001🫦 biting lip\u0001👶 baby\u0001🧒 child\u0001👦 boy\u0001👧 girl\u0001🧑 person\u0001👱 person: blond hair\u0001👨 man\u0001🧔 person: beard\u0001🧔‍♂️ man: beard\u0001🧔‍♀️ woman: beard\u0001👨‍🦰 man: red hair\u0001👨‍🦱 man: curly hair\u0001👨‍🦳 man: white hair\u0001👨‍🦲 man: bald\u0001👩 woman\u0001👩‍🦰 woman: red hair\u0001🧑‍🦰 person: red hair\u0001👩‍🦱 woman: curly hair\u0001🧑‍🦱 person: curly hair\u0001👩‍🦳 woman: white hair\u0001🧑‍🦳 person: white hair\u0001👩‍🦲 woman: bald\u0001🧑‍🦲 person: bald\u0001👱‍♀️ woman: blond hair\u0001👱‍♂️ man: blond hair\u0001🧓 older person\u0001👴 old man\u0001👵 old woman\u0001🙍 person frowning\u0001🙍‍♂️ man frowning\u0001🙍‍♀️ woman frowning\u0001🙎 person pouting\u0001🙎‍♂️ man pouting\u0001🙎‍♀️ woman pouting\u0001🙅 person gesturing NO\u0001🙅‍♂️ man gesturing NO\u0001🙅‍♀️ woman gesturing NO\u0001🙆 person gesturing OK\u0001🙆‍♂️ man gesturing OK\u0001🙆‍♀️ woman gesturing OK\u0001💁 person tipping hand\u0001💁‍♂️ man tipping hand\u0001💁‍♀️ woman tipping hand\u0001🙋 person raising hand\u0001🙋‍♂️ man raising hand\u0001🙋‍♀️ woman raising hand\u0001🧏 deaf person\u0001🧏‍♂️ deaf man\u0001🧏‍♀️ deaf woman\u0001🙇 person bowing\u0001🙇‍♂️ man bowing\u0001🙇‍♀️ woman bowing\u0001🤦 person facepalming\u0001🤦‍♂️ man facepalming\u0001🤦‍♀️ woman facepalming\u0001🤷 person shrugging\u0001🤷‍♂️ man shrugging\u0001🤷‍♀️ woman shrugging\u0001🧑‍⚕️ health worker\u0001👨‍⚕️ man health worker\u0001👩‍⚕️ woman health worker\u0001🧑‍🎓 student\u0001👨‍🎓 man student\u0001👩‍🎓 woman student\u0001🧑‍🏫 teacher\u0001👨‍🏫 man teacher\u0001👩‍🏫 woman teacher\u0001🧑‍⚖️ judge\u0001👨‍⚖️ man judge\u0001👩‍⚖️ woman judge\u0001🧑‍🌾 farmer\u0001👨‍🌾 man farmer\u0001👩‍🌾 woman farmer\u0001🧑‍🍳 cook\u0001👨‍🍳 man cook\u0001👩‍🍳 woman cook\u0001🧑‍🔧 mechanic\u0001👨‍🔧 man mechanic\u0001👩‍🔧 woman mechanic\u0001🧑‍🏭 factory worker\u0001👨‍🏭 man factory worker\u0001👩‍🏭 woman factory worker\u0001🧑‍💼 office worker\u0001👨‍💼 man office worker\u0001👩‍💼 woman office worker\u0001🧑‍🔬 scientist\u0001👨‍🔬 man scientist\u0001👩‍🔬 woman scientist\u0001🧑‍💻 technologist\u0001👨‍💻 man technologist\u0001👩‍💻 woman technologist\u0001🧑‍🎤 singer\u0001👨‍🎤 man singer\u0001👩‍🎤 woman singer\u0001🧑‍🎨 artist\u0001👨‍🎨 man artist\u0001👩‍🎨 woman artist\u0001🧑‍✈️ pilot\u0001👨‍✈️ man pilot\u0001👩‍✈️ woman pilot\u0001🧑‍🚀 astronaut\u0001👨‍🚀 man astronaut\u0001👩‍🚀 woman astronaut\u0001🧑‍🚒 firefighter\u0001👨‍🚒 man firefighter\u0001👩‍🚒 woman firefighter\u0001👮 police officer\u0001👮‍♂️ man police officer\u0001👮‍♀️ woman police officer\u0001🕵️ detective\u0001🕵️‍♂️ man detective\u0001🕵️‍♀️ woman detective\u0001💂 guard\u0001💂‍♂️ man guard\u0001💂‍♀️ woman guard\u0001🥷 ninja\u0001👷 construction worker\u0001👷‍♂️ man construction worker\u0001👷‍♀️ woman construction worker\u0001🫅 person with crown\u0001🤴 prince\u0001👸 princess\u0001👳 person wearing turban\u0001👳‍♂️ man wearing turban\u0001👳‍♀️ woman wearing turban\u0001👲 person with skullcap\u0001🧕 woman with headscarf\u0001🤵 person in tuxedo\u0001🤵‍♂️ man in tuxedo\u0001🤵‍♀️ woman in tuxedo\u0001👰 person with veil\u0001👰‍♂️ man with veil\u0001👰‍♀️ woman with veil\u0001🤰 pregnant woman\u0001🫃 pregnant man\u0001🫄 pregnant person\u0001🤱 breast-feeding\u0001👩‍🍼 woman feeding baby\u0001👨‍🍼 man feeding baby\u0001🧑‍🍼 person feeding baby\u0001👼 baby angel\u0001🎅 Santa Claus\u0001🤶 Mrs. Claus\u0001🧑‍🎄 Mx Claus\u0001🦸 superhero\u0001🦸‍♂️ man superhero\u0001🦸‍♀️ woman superhero\u0001🦹 supervillain\u0001🦹‍♂️ man supervillain\u0001🦹‍♀️ woman supervillain\u0001🧙 mage\u0001🧙‍♂️ man mage\u0001🧙‍♀️ woman mage\u0001🧚 fairy\u0001🧚‍♂️ man fairy\u0001🧚‍♀️ woman fairy\u0001🧛 vampire\u0001🧛‍♂️ man vampire\u0001🧛‍♀️ woman vampire\u0001🧜 merperson\u0001🧜‍♂️ merman\u0001🧜‍♀️ mermaid\u0001🧝 elf\u0001🧝‍♂️ man elf\u0001🧝‍♀️ woman elf\u0001🧞 genie\u0001🧞‍♂️ man genie\u0001🧞‍♀️ woman genie\u0001🧟 zombie\u0001🧟‍♂️ man zombie\u0001🧟‍♀️ woman zombie\u0001🧌 troll\u0001🫈 hairy creature\u0001💆 person getting massage\u0001💆‍♂️ man getting massage\u0001💆‍♀️ woman getting massage\u0001💇 person getting haircut\u0001💇‍♂️ man getting haircut\u0001💇‍♀️ woman getting haircut\u0001🚶 person walking\u0001🚶‍♂️ man walking\u0001🚶‍♀️ woman walking\u0001🚶‍➡️ person walking facing right\u0001🚶‍♀️‍➡️ woman walking facing right\u0001🚶‍♂️‍➡️ man walking facing right\u0001🧍 person standing\u0001🧍‍♂️ man standing\u0001🧍‍♀️ woman standing\u0001🧎 person kneeling\u0001🧎‍♂️ man kneeling\u0001🧎‍♀️ woman kneeling\u0001🧎‍➡️ person kneeling facing right\u0001🧎‍♀️‍➡️ woman kneeling facing right\u0001🧎‍♂️‍➡️ man kneeling facing right\u0001🧑‍🦯 person with white cane\u0001🧑‍🦯‍➡️ person with white cane facing right\u0001👨‍🦯 man with white cane\u0001👨‍🦯‍➡️ man with white cane facing right\u0001👩‍🦯 woman with white cane\u0001👩‍🦯‍➡️ woman with white cane facing right\u0001🧑‍🦼 person in motorized wheelchair\u0001🧑‍🦼‍➡️ person in motorized wheelchair facing right\u0001👨‍🦼 man in motorized wheelchair\u0001👨‍🦼‍➡️ man in motorized wheelchair facing right\u0001👩‍🦼 woman in motorized wheelchair\u0001👩‍🦼‍➡️ woman in motorized wheelchair facing right\u0001🧑‍🦽 person in manual wheelchair\u0001🧑‍🦽‍➡️ person in manual wheelchair facing right\u0001👨‍🦽 man in manual wheelchair\u0001👨‍🦽‍➡️ man in manual wheelchair facing right\u0001👩‍🦽 woman in manual wheelchair\u0001👩‍🦽‍➡️ woman in manual wheelchair facing right\u0001🏃 person running\u0001🏃‍♂️ man running\u0001🏃‍♀️ woman running\u0001🏃‍➡️ person running facing right\u0001🏃‍♀️‍➡️ woman running facing right\u0001🏃‍♂️‍➡️ man running facing right\u0001🧑‍🩰 ballet dancer\u0001💃 woman dancing\u0001🕺 man dancing\u0001🕴️ person in suit levitating\u0001👯 people with bunny ears\u0001👯‍♂️ men with bunny ears\u0001👯‍♀️ women with bunny ears\u0001🧖 person in steamy room\u0001🧖‍♂️ man in steamy room\u0001🧖‍♀️ woman in steamy room\u0001🧗 person climbing\u0001🧗‍♂️ man climbing\u0001🧗‍♀️ woman climbing\u0001🤺 person fencing\u0001🏇 horse racing\u0001⛷️ skier\u0001🏂 snowboarder\u0001🏌️ person golfing\u0001🏌️‍♂️ man golfing\u0001🏌️‍♀️ woman golfing\u0001🏄 person surfing\u0001🏄‍♂️ man surfing\u0001🏄‍♀️ woman surfing\u0001🚣 person rowing boat\u0001🚣‍♂️ man rowing boat\u0001🚣‍♀️ woman rowing boat\u0001🏊 person swimming\u0001🏊‍♂️ man swimming\u0001🏊‍♀️ woman swimming\u0001⛹️ person bouncing ball\u0001⛹️‍♂️ man bouncing ball\u0001⛹️‍♀️ woman bouncing ball\u0001🏋️ person lifting weights\u0001🏋️‍♂️ man lifting weights\u0001🏋️‍♀️ woman lifting weights\u0001🚴 person biking\u0001🚴‍♂️ man biking\u0001🚴‍♀️ woman biking\u0001🚵 person mountain biking\u0001🚵‍♂️ man mountain biking\u0001🚵‍♀️ woman mountain biking\u0001🤸 person cartwheeling\u0001🤸‍♂️ man cartwheeling\u0001🤸‍♀️ woman cartwheeling\u0001🤼 people wrestling\u0001🤼‍♂️ men wrestling\u0001🤼‍♀️ women wrestling\u0001🤽 person playing water polo\u0001🤽‍♂️ man playing water polo\u0001🤽‍♀️ woman playing water polo\u0001🤾 person playing handball\u0001🤾‍♂️ man playing handball\u0001🤾‍♀️ woman playing handball\u0001🤹 person juggling\u0001🤹‍♂️ man juggling\u0001🤹‍♀️ woman juggling\u0001🧘 person in lotus position\u0001🧘‍♂️ man in lotus position\u0001🧘‍♀️ woman in lotus position\u0001🛀 person taking bath\u0001🛌 person in bed\u0001🧑‍🤝‍🧑 people holding hands\u0001👭 women holding hands\u0001👫 woman and man holding hands\u0001👬 men holding hands\u0001💏 kiss\u0001👩‍❤️‍💋‍👨 kiss: woman, man\u0001👨‍❤️‍💋‍👨 kiss: man, man\u0001👩‍❤️‍💋‍👩 kiss: woman, woman\u0001💑 couple with heart\u0001👩‍❤️‍👨 couple with heart: woman, man\u0001👨‍❤️‍👨 couple with heart: man, man\u0001👩‍❤️‍👩 couple with heart: woman, woman\u0001👨‍👩‍👦 family: man, woman, boy\u0001👨‍👩‍👧 family: man, woman, girl\u0001👨‍👩‍👧‍👦 family: man, woman, girl, boy\u0001👨‍👩‍👦‍👦 family: man, woman, boy, boy\u0001👨‍👩‍👧‍👧 family: man, woman, girl, girl\u0001👨‍👨‍👦 family: man, man, boy\u0001👨‍👨‍👧 family: man, man, girl\u0001👨‍👨‍👧‍👦 family: man, man, girl, boy\u0001👨‍👨‍👦‍👦 family: man, man, boy, boy\u0001👨‍👨‍👧‍👧 family: man, man, girl, girl\u0001👩‍👩‍👦 family: woman, woman, boy\u0001👩‍👩‍👧 family: woman, woman, girl\u0001👩‍👩‍👧‍👦 family: woman, woman, girl, boy\u0001👩‍👩‍👦‍👦 family: woman, woman, boy, boy\u0001👩‍👩‍👧‍👧 family: woman, woman, girl, girl\u0001👨‍👦 family: man, boy\u0001👨‍👦‍👦 family: man, boy, boy\u0001👨‍👧 family: man, girl\u0001👨‍👧‍👦 family: man, girl, boy\u0001👨‍👧‍👧 family: man, girl, girl\u0001👩‍👦 family: woman, boy\u0001👩‍👦‍👦 family: woman, boy, boy\u0001👩‍👧 family: woman, girl\u0001👩‍👧‍👦 family: woman, girl, boy\u0001👩‍👧‍👧 family: woman, girl, girl\u0001🗣️ speaking head\u0001👤 bust in silhouette\u0001👥 busts in silhouette\u0001🫂 people hugging\u0001👪 family\u0001🧑‍🧑‍🧒 family: adult, adult, child\u0001🧑‍🧑‍🧒‍🧒 family: adult, adult, child, child\u0001🧑‍🧒 family: adult, child\u0001🧑‍🧒‍🧒 family: adult, child, child\u0001👣 footprints\u0001🫆 fingerprint"],
["Animals & Nature","🐵 monkey face\u0001🐒 monkey\u0001🦍 gorilla\u0001🦧 orangutan\u0001🐶 dog face\u0001🐕 dog\u0001🦮 guide dog\u0001🐕‍🦺 service dog\u0001🐩 poodle\u0001🐺 wolf\u0001🦊 fox\u0001🦝 raccoon\u0001🐱 cat face\u0001🐈 cat\u0001🐈‍⬛ black cat\u0001🦁 lion\u0001🐯 tiger face\u0001🐅 tiger\u0001🐆 leopard\u0001🐴 horse face\u0001🫎 moose\u0001🫏 donkey\u0001🐎 horse\u0001🦄 unicorn\u0001🦓 zebra\u0001🦌 deer\u0001🦬 bison\u0001🐮 cow face\u0001🐂 ox\u0001🐃 water buffalo\u0001🐄 cow\u0001🐷 pig face\u0001🐖 pig\u0001🐗 boar\u0001🐽 pig nose\u0001🐏 ram\u0001🐑 ewe\u0001🐐 goat\u0001🐪 camel\u0001🐫 two-hump camel\u0001🦙 llama\u0001🦒 giraffe\u0001🐘 elephant\u0001🦣 mammoth\u0001🦏 rhinoceros\u0001🦛 hippopotamus\u0001🐭 mouse face\u0001🐁 mouse\u0001🐀 rat\u0001🐹 hamster\u0001🐰 rabbit face\u0001🐇 rabbit\u0001🐿️ chipmunk\u0001🦫 beaver\u0001🦔 hedgehog\u0001🦇 bat\u0001🐻 bear\u0001🐻‍❄️ polar bear\u0001🐨 koala\u0001🐼 panda\u0001🦥 sloth\u0001🦦 otter\u0001🦨 skunk\u0001🦘 kangaroo\u0001🦡 badger\u0001🐾 paw prints\u0001🦃 turkey\u0001🐔 chicken\u0001🐓 rooster\u0001🐣 hatching chick\u0001🐤 baby chick\u0001🐥 front-facing baby chick\u0001🐦 bird\u0001🐧 penguin\u0001🕊️ dove\u0001🦅 eagle\u0001🦆 duck\u0001🦢 swan\u0001🦉 owl\u0001🦤 dodo\u0001🪶 feather\u0001🦩 flamingo\u0001🦚 peacock\u0001🦜 parrot\u0001🪽 wing\u0001🐦‍⬛ black bird\u0001🪿 goose\u0001🐦‍🔥 phoenix\u0001🐸 frog\u0001🐊 crocodile\u0001🐢 turtle\u0001🦎 lizard\u0001🐍 snake\u0001🐲 dragon face\u0001🐉 dragon\u0001🦕 sauropod\u0001🦖 T-Rex\u0001🐳 spouting whale\u0001🐋 whale\u0001🐬 dolphin\u0001🫍 orca\u0001🦭 seal\u0001🐟 fish\u0001🐠 tropical fish\u0001🐡 blowfish\u0001🦈 shark\u0001🐙 octopus\u0001🐚 spiral shell\u0001🪸 coral\u0001🪼 jellyfish\u0001🦀 crab\u0001🦞 lobster\u0001🦐 shrimp\u0001🦑 squid\u0001🦪 oyster\u0001🐌 snail\u0001🦋 butterfly\u0001🫌 monarch butterfly\u0001🐛 bug\u0001🐜 ant\u0001🐝 honeybee\u0001🪲 beetle\u0001🐞 lady beetle\u0001🦗 cricket\u0001🪳 cockroach\u0001🕷️ spider\u0001🕸️ spider web\u0001🦂 scorpion\u0001🦟 mosquito\u0001🪰 fly\u0001🪱 worm\u0001🦠 microbe\u0001💐 bouquet\u0001🌸 cherry blossom\u0001💮 white flower\u0001🪷 lotus\u0001🏵️ rosette\u0001🌹 rose\u0001🥀 wilted flower\u0001🌺 hibiscus\u0001🌻 sunflower\u0001🌼 blossom\u0001🌷 tulip\u0001🪻 hyacinth\u0001🌱 seedling\u0001🪴 potted plant\u0001🌲 evergreen tree\u0001🌳 deciduous tree\u0001🌴 palm tree\u0001🌵 cactus\u0001🌾 sheaf of rice\u0001🌿 herb\u0001☘️ shamrock\u0001🍀 four leaf clover\u0001🍁 maple leaf\u0001🍂 fallen leaf\u0001🍃 leaf fluttering in wind\u0001🪹 empty nest\u0001🪺 nest with eggs\u0001🍄 mushroom\u0001🪾 leafless tree"],
["Food & Drink","🍇 grapes\u0001🍈 melon\u0001🍉 watermelon\u0001🍊 tangerine\u0001🍋 lemon\u0001🍋‍🟩 lime\u0001🍌 banana\u0001🍍 pineapple\u0001🥭 mango\u0001🍎 red apple\u0001🍏 green apple\u0001🍐 pear\u0001🍑 peach\u0001🍒 cherries\u0001🍓 strawberry\u0001🫐 blueberries\u0001🥝 kiwi fruit\u0001🍅 tomato\u0001🫒 olive\u0001🥥 coconut\u0001🥑 avocado\u0001🍆 eggplant\u0001🥔 potato\u0001🥕 carrot\u0001🌽 ear of corn\u0001🌶️ hot pepper\u0001🫑 bell pepper\u0001🥒 cucumber\u0001🫝 pickle\u0001🥬 leafy green\u0001🥦 broccoli\u0001🧄 garlic\u0001🧅 onion\u0001🥜 peanuts\u0001🫘 beans\u0001🌰 chestnut\u0001🫚 ginger root\u0001🫛 pea pod\u0001🍄‍🟫 brown mushroom\u0001🫜 root vegetable\u0001🍞 bread\u0001🥐 croissant\u0001🥖 baguette bread\u0001🫓 flatbread\u0001🥨 pretzel\u0001🥯 bagel\u0001🥞 pancakes\u0001🧇 waffle\u0001🧀 cheese wedge\u0001🍖 meat on bone\u0001🍗 poultry leg\u0001🥩 cut of meat\u0001🥓 bacon\u0001🍔 hamburger\u0001🍟 french fries\u0001🍕 pizza\u0001🌭 hot dog\u0001🥪 sandwich\u0001🌮 taco\u0001🌯 burrito\u0001🫔 tamale\u0001🥙 stuffed flatbread\u0001🧆 falafel\u0001🥚 egg\u0001🍳 cooking\u0001🥘 shallow pan of food\u0001🍲 pot of food\u0001🫕 fondue\u0001🥣 bowl with spoon\u0001🥗 green salad\u0001🍿 popcorn\u0001🧈 butter\u0001🧂 salt\u0001🥫 canned food\u0001🍱 bento box\u0001🍘 rice cracker\u0001🍙 rice ball\u0001🍚 cooked rice\u0001🍛 curry rice\u0001🍜 steaming bowl\u0001🍝 spaghetti\u0001🍠 roasted sweet potato\u0001🍢 oden\u0001🍣 sushi\u0001🍤 fried shrimp\u0001🍥 fish cake with swirl\u0001🥮 moon cake\u0001🍡 dango\u0001🥟 dumpling\u0001🥠 fortune cookie\u0001🥡 takeout box\u0001🍦 soft ice cream\u0001🍧 shaved ice\u0001🍨 ice cream\u0001🍩 doughnut\u0001🍪 cookie\u0001🎂 birthday cake\u0001🍰 shortcake\u0001🧁 cupcake\u0001🥧 pie\u0001🍫 chocolate bar\u0001🍬 candy\u0001🍭 lollipop\u0001🍮 custard\u0001🍯 honey pot\u0001🍼 baby bottle\u0001🥛 glass of milk\u0001☕ hot beverage\u0001🫖 teapot\u0001🍵 teacup without handle\u0001🍶 sake\u0001🍾 bottle with popping cork\u0001🍷 wine glass\u0001🍸 cocktail glass\u0001🍹 tropical drink\u0001🍺 beer mug\u0001🍻 clinking beer mugs\u0001🥂 clinking glasses\u0001🥃 tumbler glass\u0001🫗 pouring liquid\u0001🥤 cup with straw\u0001🧋 bubble tea\u0001🧃 beverage box\u0001🧉 mate\u0001🧊 ice\u0001🥢 chopsticks\u0001🍽️ fork and knife with plate\u0001🍴 fork and knife\u0001🥄 spoon\u0001🔪 kitchen knife\u0001🫙 jar\u0001🏺 amphora"],
["Travel & Places","🌍 globe showing Europe-Africa\u0001🌎 globe showing Americas\u0001🌏 globe showing Asia-Australia\u0001🌐 globe with meridians\u0001🗺️ world map\u0001🗾 map of Japan\u0001🧭 compass\u0001🏔️ snow-capped mountain\u0001⛰️ mountain\u0001🛘 landslide\u0001🌋 volcano\u0001🗻 mount fuji\u0001🏕️ camping\u0001🏖️ beach with umbrella\u0001🏜️ desert\u0001🏝️ desert island\u0001🏞️ national park\u0001🏟️ stadium\u0001🏛️ classical building\u0001🏗️ building construction\u0001🧱 brick\u0001🪨 rock\u0001🪵 wood\u0001🛖 hut\u0001🏘️ houses\u0001🏚️ derelict house\u0001🏠 house\u0001🏡 house with garden\u0001🏢 office building\u0001🏣 Japanese post office\u0001🏤 post office\u0001🏥 hospital\u0001🏦 bank\u0001🏨 hotel\u0001🏩 love hotel\u0001🏪 convenience store\u0001🏫 school\u0001🏬 department store\u0001🏭 factory\u0001🏯 Japanese castle\u0001🏰 castle\u0001💒 wedding\u0001🗼 Tokyo tower\u0001🗽 Statue of Liberty\u0001⛪ church\u0001🕌 mosque\u0001🛕 hindu temple\u0001🕍 synagogue\u0001⛩️ shinto shrine\u0001🕋 kaaba\u0001⛲ fountain\u0001⛺ tent\u0001🌁 foggy\u0001🌃 night with stars\u0001🏙️ cityscape\u0001🌄 sunrise over mountains\u0001🌅 sunrise\u0001🌆 cityscape at dusk\u0001🌇 sunset\u0001🌉 bridge at night\u0001♨️ hot springs\u0001🎠 carousel horse\u0001🛝 playground slide\u0001🎡 ferris wheel\u0001🎢 roller coaster\u0001💈 barber pole\u0001🎪 circus tent\u0001🚂 locomotive\u0001🚃 railway car\u0001🚄 high-speed train\u0001🚅 bullet train\u0001🚆 train\u0001🚇 metro\u0001🚈 light rail\u0001🚉 station\u0001🚊 tram\u0001🚝 monorail\u0001🚞 mountain railway\u0001🚋 tram car\u0001🚌 bus\u0001🚍 oncoming bus\u0001🚎 trolleybus\u0001🚐 minibus\u0001🚑 ambulance\u0001🚒 fire engine\u0001🚓 police car\u0001🚔 oncoming police car\u0001🚕 taxi\u0001🚖 oncoming taxi\u0001🚗 automobile\u0001🚘 oncoming automobile\u0001🚙 sport utility vehicle\u0001🛻 pickup truck\u0001🚚 delivery truck\u0001🚛 articulated lorry\u0001🚜 tractor\u0001🏎️ racing car\u0001🏍️ motorcycle\u0001🛵 motor scooter\u0001🦽 manual wheelchair\u0001🦼 motorized wheelchair\u0001🛺 auto rickshaw\u0001🚲 bicycle\u0001🛴 kick scooter\u0001🛹 skateboard\u0001🛼 roller skate\u0001🚏 bus stop\u0001🛣️ motorway\u0001🛤️ railway track\u0001🛢️ oil drum\u0001⛽ fuel pump\u0001🛞 wheel\u0001🚨 police car light\u0001🚥 horizontal traffic light\u0001🚦 vertical traffic light\u0001🛑 stop sign\u0001🚧 construction\u0001🛙 lighthouse\u0001⚓ anchor\u0001🛟 ring buoy\u0001⛵ sailboat\u0001🛶 canoe\u0001🚤 speedboat\u0001🛳️ passenger ship\u0001⛴️ ferry\u0001🛥️ motor boat\u0001🚢 ship\u0001✈️ airplane\u0001🛩️ small airplane\u0001🛫 airplane departure\u0001🛬 airplane arrival\u0001🪂 parachute\u0001💺 seat\u0001🚁 helicopter\u0001🚟 suspension railway\u0001🚠 mountain cableway\u0001🚡 aerial tramway\u0001🛰️ satellite\u0001🚀 rocket\u0001🛸 flying saucer\u0001🛎️ bellhop bell\u0001🧳 luggage\u0001⌛ hourglass done\u0001⏳ hourglass not done\u0001⌚ watch\u0001⏰ alarm clock\u0001⏱️ stopwatch\u0001⏲️ timer clock\u0001🕰️ mantelpiece clock\u0001🕛 twelve o’clock\u0001🕧 twelve-thirty\u0001🕐 one o’clock\u0001🕜 one-thirty\u0001🕑 two o’clock\u0001🕝 two-thirty\u0001🕒 three o’clock\u0001🕞 three-thirty\u0001🕓 four o’clock\u0001🕟 four-thirty\u0001🕔 five o’clock\u0001🕠 five-thirty\u0001🕕 six o’clock\u0001🕡 six-thirty\u0001🕖 seven o’clock\u0001🕢 seven-thirty\u0001🕗 eight o’clock\u0001🕣 eight-thirty\u0001🕘 nine o’clock\u0001🕤 nine-thirty\u0001🕙 ten o’clock\u0001🕥 ten-thirty\u0001🕚 eleven o’clock\u0001🕦 eleven-thirty\u0001🌑 new moon\u0001🌒 waxing crescent moon\u0001🌓 first quarter moon\u0001🌔 waxing gibbous moon\u0001🌕 full moon\u0001🌖 waning gibbous moon\u0001🌗 last quarter moon\u0001🌘 waning crescent moon\u0001🌙 crescent moon\u0001🌚 new moon face\u0001🌛 first quarter moon face\u0001🌜 last quarter moon face\u0001🌡️ thermometer\u0001☀️ sun\u0001🌝 full moon face\u0001🌞 sun with face\u0001🪐 ringed planet\u0001⭐ star\u0001🌟 glowing star\u0001🌠 shooting star\u0001🌌 milky way\u0001☁️ cloud\u0001⛅ sun behind cloud\u0001⛈️ cloud with lightning and rain\u0001🌤️ sun behind small cloud\u0001🌥️ sun behind large cloud\u0001🌦️ sun behind rain cloud\u0001🌧️ cloud with rain\u0001🌨️ cloud with snow\u0001🌩️ cloud with lightning\u0001🌪️ tornado\u0001🌫️ fog\u0001🌬️ wind face\u0001🌀 cyclone\u0001🌈 rainbow\u0001🌂 closed umbrella\u0001☂️ umbrella\u0001☔ umbrella with rain drops\u0001⛱️ umbrella on ground\u0001⚡ high voltage\u0001❄️ snowflake\u0001☃️ snowman\u0001⛄ snowman without snow\u0001☄️ comet\u0001🪋 meteor\u0001🔥 fire\u0001💧 droplet\u0001🌊 water wave"],
["Activities","🎃 jack-o-lantern\u0001🎄 Christmas tree\u0001🎆 fireworks\u0001🎇 sparkler\u0001🧨 firecracker\u0001✨ sparkles\u0001🎈 balloon\u0001🎉 party popper\u0001🎊 confetti ball\u0001🎋 tanabata tree\u0001🎍 pine decoration\u0001🎎 Japanese dolls\u0001🎏 carp streamer\u0001🎐 wind chime\u0001🎑 moon viewing ceremony\u0001🧧 red envelope\u0001🎀 ribbon\u0001🎁 wrapped gift\u0001🎗️ reminder ribbon\u0001🎟️ admission tickets\u0001🎫 ticket\u0001🎖️ military medal\u0001🏆 trophy\u0001🏅 sports medal\u0001🥇 1st place medal\u0001🥈 2nd place medal\u0001🥉 3rd place medal\u0001⚽ soccer ball\u0001⚾ baseball\u0001🥎 softball\u0001🏀 basketball\u0001🏐 volleyball\u0001🏈 american football\u0001🏉 rugby football\u0001🎾 tennis\u0001🥏 flying disc\u0001🎳 bowling\u0001🏏 cricket game\u0001🏑 field hockey\u0001🏒 ice hockey\u0001🥍 lacrosse\u0001🏓 ping pong\u0001🏸 badminton\u0001🥊 boxing glove\u0001🥋 martial arts uniform\u0001🥅 goal net\u0001⛳ flag in hole\u0001⛸️ ice skate\u0001🎣 fishing pole\u0001🤿 diving mask\u0001🎽 running shirt\u0001🎿 skis\u0001🛷 sled\u0001🥌 curling stone\u0001🎯 bullseye\u0001🪀 yo-yo\u0001🪁 kite\u0001🔫 water pistol\u0001🎱 pool 8 ball\u0001🔮 crystal ball\u0001🪄 magic wand\u0001🎮 video game\u0001🕹️ joystick\u0001🎰 slot machine\u0001🎲 game die\u0001🧩 puzzle piece\u0001🧸 teddy bear\u0001🪅 piñata\u0001🪩 mirror ball\u0001🪆 nesting dolls\u0001♠️ spade suit\u0001♥️ heart suit\u0001♦️ diamond suit\u0001♣️ club suit\u0001♟️ chess pawn\u0001🃏 joker\u0001🀄 mahjong red dragon\u0001🎴 flower playing cards\u0001🎭 performing arts\u0001🖼️ framed picture\u0001🎨 artist palette\u0001🧵 thread\u0001🪡 sewing needle\u0001🧶 yarn\u0001🪢 knot"],
["Objects","👓 glasses\u0001🕶️ sunglasses\u0001🥽 goggles\u0001🥼 lab coat\u0001🦺 safety vest\u0001👔 necktie\u0001👕 t-shirt\u0001👖 jeans\u0001🧣 scarf\u0001🧤 gloves\u0001🧥 coat\u0001🧦 socks\u0001👗 dress\u0001👘 kimono\u0001🥻 sari\u0001🩱 one-piece swimsuit\u0001🩲 briefs\u0001🩳 shorts\u0001👙 bikini\u0001👚 woman’s clothes\u0001🪭 folding hand fan\u0001👛 purse\u0001👜 handbag\u0001👝 clutch bag\u0001🛍️ shopping bags\u0001🎒 backpack\u0001🩴 thong sandal\u0001👞 man’s shoe\u0001👟 running shoe\u0001🥾 hiking boot\u0001🥿 flat shoe\u0001👠 high-heeled shoe\u0001👡 woman’s sandal\u0001🩰 ballet shoes\u0001👢 woman’s boot\u0001🪮 hair pick\u0001👑 crown\u0001👒 woman’s hat\u0001🎩 top hat\u0001🎓 graduation cap\u0001🧢 billed cap\u0001🪖 military helmet\u0001⛑️ rescue worker’s helmet\u0001📿 prayer beads\u0001💄 lipstick\u0001💍 ring\u0001💎 gem stone\u0001🔇 muted speaker\u0001🔈 speaker low volume\u0001🔉 speaker medium volume\u0001🔊 speaker high volume\u0001📢 loudspeaker\u0001📣 megaphone\u0001📯 postal horn\u0001🔔 bell\u0001🔕 bell with slash\u0001🎼 musical score\u0001🎵 musical note\u0001🎶 musical notes\u0001🎙️ studio microphone\u0001🎚️ level slider\u0001🎛️ control knobs\u0001🎤 microphone\u0001🎧 headphone\u0001📻 radio\u0001🎷 saxophone\u0001🎺 trumpet\u0001🪊 trombone\u0001🪗 accordion\u0001🎸 guitar\u0001🎹 musical keyboard\u0001🎻 violin\u0001🪕 banjo\u0001🥁 drum\u0001🪘 long drum\u0001🪇 maracas\u0001🪈 flute\u0001🪉 harp\u0001📱 mobile phone\u0001📲 mobile phone with arrow\u0001☎️ telephone\u0001📞 telephone receiver\u0001📟 pager\u0001📠 fax machine\u0001🔋 battery\u0001🪫 low battery\u0001🔌 electric plug\u0001💻 laptop\u0001🖥️ desktop computer\u0001🖨️ printer\u0001⌨️ keyboard\u0001🖱️ computer mouse\u0001🖲️ trackball\u0001💽 computer disk\u0001💾 floppy disk\u0001💿 optical disk\u0001📀 dvd\u0001🧮 abacus\u0001🎥 movie camera\u0001🎞️ film frames\u0001📽️ film projector\u0001🎬 clapper board\u0001📺 television\u0001📷 camera\u0001📸 camera with flash\u0001📹 video camera\u0001📼 videocassette\u0001🔍 magnifying glass tilted left\u0001🔎 magnifying glass tilted right\u0001🕯️ candle\u0001💡 light bulb\u0001🔦 flashlight\u0001🏮 red paper lantern\u0001🪔 diya lamp\u0001📔 notebook with decorative cover\u0001📕 closed book\u0001📖 open book\u0001📗 green book\u0001📘 blue book\u0001📙 orange book\u0001📚 books\u0001📓 notebook\u0001📒 ledger\u0001📃 page with curl\u0001📜 scroll\u0001📄 page facing up\u0001📰 newspaper\u0001🗞️ rolled-up newspaper\u0001📑 bookmark tabs\u0001🔖 bookmark\u0001🏷️ label\u0001🪙 coin\u0001💰 money bag\u0001🪎 treasure chest\u0001💴 yen banknote\u0001💵 dollar banknote\u0001💶 euro banknote\u0001💷 pound banknote\u0001💸 money with wings\u0001💳 credit card\u0001🧾 receipt\u0001💹 chart increasing with yen\u0001✉️ envelope\u0001📧 e-mail\u0001📨 incoming envelope\u0001📩 envelope with arrow\u0001📤 outbox tray\u0001📥 inbox tray\u0001📦 package\u0001📫 closed mailbox with raised flag\u0001📪 closed mailbox with lowered flag\u0001📬 open mailbox with raised flag\u0001📭 open mailbox with lowered flag\u0001📮 postbox\u0001🗳️ ballot box with ballot\u0001✏️ pencil\u0001✒️ black nib\u0001🖋️ fountain pen\u0001🖊️ pen\u0001🖌️ paintbrush\u0001🖍️ crayon\u0001📝 memo\u0001🪌 eraser\u0001💼 briefcase\u0001📁 file folder\u0001📂 open file folder\u0001🗂️ card index dividers\u0001📅 calendar\u0001📆 tear-off calendar\u0001🗒️ spiral notepad\u0001🗓️ spiral calendar\u0001📇 card index\u0001📈 chart increasing\u0001📉 chart decreasing\u0001📊 bar chart\u0001📋 clipboard\u0001📌 pushpin\u0001📍 round pushpin\u0001📎 paperclip\u0001🖇️ linked paperclips\u0001📏 straight ruler\u0001📐 triangular ruler\u0001✂️ scissors\u0001🗃️ card file box\u0001🗄️ file cabinet\u0001🗑️ wastebasket\u0001🔒 locked\u0001🔓 unlocked\u0001🔏 locked with pen\u0001🔐 locked with key\u0001🔑 key\u0001🗝️ old key\u0001🪍 net with handle\u0001🔨 hammer\u0001🪓 axe\u0001⛏️ pick\u0001⚒️ hammer and pick\u0001🛠️ hammer and wrench\u0001🗡️ dagger\u0001⚔️ crossed swords\u0001💣 bomb\u0001🪃 boomerang\u0001🏹 bow and arrow\u0001🛡️ shield\u0001🪚 carpentry saw\u0001🔧 wrench\u0001🪛 screwdriver\u0001🔩 nut and bolt\u0001⚙️ gear\u0001🗜️ clamp\u0001⚖️ balance scale\u0001🦯 white cane\u0001🔗 link\u0001⛓️‍💥 broken chain\u0001⛓️ chains\u0001🪝 hook\u0001🧰 toolbox\u0001🧲 magnet\u0001🪜 ladder\u0001🪏 shovel\u0001⚗️ alembic\u0001🧪 test tube\u0001🧫 petri dish\u0001🧬 dna\u0001🔬 microscope\u0001🔭 telescope\u0001📡 satellite antenna\u0001💉 syringe\u0001🩸 drop of blood\u0001💊 pill\u0001🩹 adhesive bandage\u0001🩼 crutch\u0001🩺 stethoscope\u0001🩻 x-ray\u0001🚪 door\u0001🛗 elevator\u0001🪞 mirror\u0001🪟 window\u0001🛏️ bed\u0001🛋️ couch and lamp\u0001🪑 chair\u0001🚽 toilet\u0001🪠 plunger\u0001🚿 shower\u0001🛁 bathtub\u0001🪤 mouse trap\u0001🪒 razor\u0001🧴 lotion bottle\u0001🧷 safety pin\u0001🧹 broom\u0001🧺 basket\u0001🧻 roll of paper\u0001🪣 bucket\u0001🧼 soap\u0001🫧 bubbles\u0001🪥 toothbrush\u0001🧽 sponge\u0001🧯 fire extinguisher\u0001🛒 shopping cart\u0001🚬 cigarette\u0001⚰️ coffin\u0001🪦 headstone\u0001⚱️ funeral urn\u0001🧿 nazar amulet\u0001🪬 hamsa\u0001🗿 moai\u0001🪧 placard\u0001🪪 identification card"],
["Symbols","🏧 ATM sign\u0001🚮 litter in bin sign\u0001🚰 potable water\u0001♿ wheelchair symbol\u0001🚹 men’s room\u0001🚺 women’s room\u0001🚻 restroom\u0001🚼 baby symbol\u0001🚾 water closet\u0001🛂 passport control\u0001🛃 customs\u0001🛄 baggage claim\u0001🛅 left luggage\u0001⚠️ warning\u0001🚸 children crossing\u0001⛔ no entry\u0001🚫 prohibited\u0001🚳 no bicycles\u0001🚭 no smoking\u0001🚯 no littering\u0001🚱 non-potable water\u0001🚷 no pedestrians\u0001📵 no mobile phones\u0001🔞 no one under eighteen\u0001☢️ radioactive\u0001☣️ biohazard\u0001⬆️ up arrow\u0001↗️ up-right arrow\u0001➡️ right arrow\u0001↘️ down-right arrow\u0001⬇️ down arrow\u0001↙️ down-left arrow\u0001⬅️ left arrow\u0001↖️ up-left arrow\u0001↕️ up-down arrow\u0001↔️ left-right arrow\u0001↩️ right arrow curving left\u0001↪️ left arrow curving right\u0001⤴️ right arrow curving up\u0001⤵️ right arrow curving down\u0001🔃 clockwise vertical arrows\u0001🔄 counterclockwise arrows button\u0001🔙 BACK arrow\u0001🔚 END arrow\u0001🔛 ON! arrow\u0001🔜 SOON arrow\u0001🔝 TOP arrow\u0001🛐 place of worship\u0001⚛️ atom symbol\u0001🕉️ om\u0001✡️ star of David\u0001☸️ wheel of dharma\u0001☯️ yin yang\u0001✝️ latin cross\u0001☦️ orthodox cross\u0001☪️ star and crescent\u0001☮️ peace symbol\u0001🕎 menorah\u0001🔯 dotted six-pointed star\u0001🪯 khanda\u0001♈ Aries\u0001♉ Taurus\u0001♊ Gemini\u0001♋ Cancer\u0001♌ Leo\u0001♍ Virgo\u0001♎ Libra\u0001♏ Scorpio\u0001♐ Sagittarius\u0001♑ Capricorn\u0001♒ Aquarius\u0001♓ Pisces\u0001⛎ Ophiuchus\u0001🔀 shuffle tracks button\u0001🔁 repeat button\u0001🔂 repeat single button\u0001▶️ play button\u0001⏩ fast-forward button\u0001⏭️ next track button\u0001⏯️ play or pause button\u0001◀️ reverse button\u0001⏪ fast reverse button\u0001⏮️ last track button\u0001🔼 upwards button\u0001⏫ fast up button\u0001🔽 downwards button\u0001⏬ fast down button\u0001⏸️ pause button\u0001⏹️ stop button\u0001⏺️ record button\u0001⏏️ eject button\u0001🎦 cinema\u0001🔅 dim button\u0001🔆 bright button\u0001📶 antenna bars\u0001🛜 wireless\u0001📳 vibration mode\u0001📴 mobile phone off\u0001♀️ female sign\u0001♂️ male sign\u0001⚧️ transgender symbol\u0001✖️ multiply\u0001➕ plus\u0001➖ minus\u0001➗ divide\u0001🟰 heavy equals sign\u0001♾️ infinity\u0001‼️ double exclamation mark\u0001⁉️ exclamation question mark\u0001❓ red question mark\u0001❔ white question mark\u0001❕ white exclamation mark\u0001❗ red exclamation mark\u0001〰️ wavy dash\u0001💱 currency exchange\u0001💲 heavy dollar sign\u0001⚕️ medical symbol\u0001♻️ recycling symbol\u0001⚜️ fleur-de-lis\u0001🔱 trident emblem\u0001📛 name badge\u0001🔰 Japanese symbol for beginner\u0001⭕ hollow red circle\u0001✅ check mark button\u0001☑️ check box with check\u0001✔️ check mark\u0001❌ cross mark\u0001❎ cross mark button\u0001➰ curly loop\u0001➿ double curly loop\u0001〽️ part alternation mark\u0001✳️ eight-spoked asterisk\u0001✴️ eight-pointed star\u0001❇️ sparkle\u0001©️ copyright\u0001®️ registered\u0001™️ trade mark\u0001🫟 splatter\u0001#️⃣ keycap: #\u0001*️⃣ keycap: *\u00010️⃣ keycap: 0\u00011️⃣ keycap: 1\u00012️⃣ keycap: 2\u00013️⃣ keycap: 3\u00014️⃣ keycap: 4\u00015️⃣ keycap: 5\u00016️⃣ keycap: 6\u00017️⃣ keycap: 7\u00018️⃣ keycap: 8\u00019️⃣ keycap: 9\u0001🔟 keycap: 10\u0001🔠 input latin uppercase\u0001🔡 input latin lowercase\u0001🔢 input numbers\u0001🔣 input symbols\u0001🔤 input latin letters\u0001🅰️ A button (blood type)\u0001🆎 AB button (blood type)\u0001🅱️ B button (blood type)\u0001🆑 CL button\u0001🆒 COOL button\u0001🆓 FREE button\u0001ℹ️ information\u0001🆔 ID button\u0001Ⓜ️ circled M\u0001🆕 NEW button\u0001🆖 NG button\u0001🅾️ O button (blood type)\u0001🆗 OK button\u0001🅿️ P button\u0001🆘 SOS button\u0001🆙 UP! button\u0001🆚 VS button\u0001🈁 Japanese “here” button\u0001🈂️ Japanese “service charge” button\u0001🈷️ Japanese “monthly amount” button\u0001🈶 Japanese “not free of charge” button\u0001🈯 Japanese “reserved” button\u0001🉐 Japanese “bargain” button\u0001🈹 Japanese “discount” button\u0001🈚 Japanese “free of charge” button\u0001🈲 Japanese “prohibited” button\u0001🉑 Japanese “acceptable” button\u0001🈸 Japanese “application” button\u0001🈴 Japanese “passing grade” button\u0001🈳 Japanese “vacancy” button\u0001㊗️ Japanese “congratulations” button\u0001㊙️ Japanese “secret” button\u0001🈺 Japanese “open for business” button\u0001🈵 Japanese “no vacancy” button\u0001🔴 red circle\u0001🟠 orange circle\u0001🟡 yellow circle\u0001🟢 green circle\u0001🔵 blue circle\u0001🟣 purple circle\u0001🟤 brown circle\u0001⚫ black circle\u0001⚪ white circle\u0001🟥 red square\u0001🟧 orange square\u0001🟨 yellow square\u0001🟩 green square\u0001🟦 blue square\u0001🟪 purple square\u0001🟫 brown square\u0001⬛ black large square\u0001⬜ white large square\u0001◼️ black medium square\u0001◻️ white medium square\u0001◾ black medium-small square\u0001◽ white medium-small square\u0001▪️ black small square\u0001▫️ white small square\u0001🔶 large orange diamond\u0001🔷 large blue diamond\u0001🔸 small orange diamond\u0001🔹 small blue diamond\u0001🔺 red triangle pointed up\u0001🔻 red triangle pointed down\u0001💠 diamond with a dot\u0001🔘 radio button\u0001🔳 white square button\u0001🔲 black square button"],
["Flags","🏁 chequered flag\u0001🚩 triangular flag\u0001🎌 crossed flags\u0001🏴 black flag\u0001🏳️ white flag\u0001🏳️‍🌈 rainbow flag\u0001🏳️‍⚧️ transgender flag\u0001🏴‍☠️ pirate flag\u0001🇦🇨 flag: Ascension Island\u0001🇦🇩 flag: Andorra\u0001🇦🇪 flag: United Arab Emirates\u0001🇦🇫 flag: Afghanistan\u0001🇦🇬 flag: Antigua & Barbuda\u0001🇦🇮 flag: Anguilla\u0001🇦🇱 flag: Albania\u0001🇦🇲 flag: Armenia\u0001🇦🇴 flag: Angola\u0001🇦🇶 flag: Antarctica\u0001🇦🇷 flag: Argentina\u0001🇦🇸 flag: American Samoa\u0001🇦🇹 flag: Austria\u0001🇦🇺 flag: Australia\u0001🇦🇼 flag: Aruba\u0001🇦🇽 flag: Åland Islands\u0001🇦🇿 flag: Azerbaijan\u0001🇧🇦 flag: Bosnia & Herzegovina\u0001🇧🇧 flag: Barbados\u0001🇧🇩 flag: Bangladesh\u0001🇧🇪 flag: Belgium\u0001🇧🇫 flag: Burkina Faso\u0001🇧🇬 flag: Bulgaria\u0001🇧🇭 flag: Bahrain\u0001🇧🇮 flag: Burundi\u0001🇧🇯 flag: Benin\u0001🇧🇱 flag: St. Barthélemy\u0001🇧🇲 flag: Bermuda\u0001🇧🇳 flag: Brunei\u0001🇧🇴 flag: Bolivia\u0001🇧🇶 flag: Caribbean Netherlands\u0001🇧🇷 flag: Brazil\u0001🇧🇸 flag: Bahamas\u0001🇧🇹 flag: Bhutan\u0001🇧🇻 flag: Bouvet Island\u0001🇧🇼 flag: Botswana\u0001🇧🇾 flag: Belarus\u0001🇧🇿 flag: Belize\u0001🇨🇦 flag: Canada\u0001🇨🇨 flag: Cocos (Keeling) Islands\u0001🇨🇩 flag: Congo - Kinshasa\u0001🇨🇫 flag: Central African Republic\u0001🇨🇬 flag: Congo - Brazzaville\u0001🇨🇭 flag: Switzerland\u0001🇨🇮 flag: Côte d’Ivoire\u0001🇨🇰 flag: Cook Islands\u0001🇨🇱 flag: Chile\u0001🇨🇲 flag: Cameroon\u0001🇨🇳 flag: China\u0001🇨🇴 flag: Colombia\u0001🇨🇵 flag: Clipperton Island\u0001🇨🇶 flag: Sark\u0001🇨🇷 flag: Costa Rica\u0001🇨🇺 flag: Cuba\u0001🇨🇻 flag: Cape Verde\u0001🇨🇼 flag: Curaçao\u0001🇨🇽 flag: Christmas Island\u0001🇨🇾 flag: Cyprus\u0001🇨🇿 flag: Czechia\u0001🇩🇪 flag: Germany\u0001🇩🇬 flag: Diego Garcia\u0001🇩🇯 flag: Djibouti\u0001🇩🇰 flag: Denmark\u0001🇩🇲 flag: Dominica\u0001🇩🇴 flag: Dominican Republic\u0001🇩🇿 flag: Algeria\u0001🇪🇦 flag: Ceuta & Melilla\u0001🇪🇨 flag: Ecuador\u0001🇪🇪 flag: Estonia\u0001🇪🇬 flag: Egypt\u0001🇪🇭 flag: Western Sahara\u0001🇪🇷 flag: Eritrea\u0001🇪🇸 flag: Spain\u0001🇪🇹 flag: Ethiopia\u0001🇪🇺 flag: European Union\u0001🇫🇮 flag: Finland\u0001🇫🇯 flag: Fiji\u0001🇫🇰 flag: Falkland Islands\u0001🇫🇲 flag: Micronesia\u0001🇫🇴 flag: Faroe Islands\u0001🇫🇷 flag: France\u0001🇬🇦 flag: Gabon\u0001🇬🇧 flag: United Kingdom\u0001🇬🇩 flag: Grenada\u0001🇬🇪 flag: Georgia\u0001🇬🇫 flag: French Guiana\u0001🇬🇬 flag: Guernsey\u0001🇬🇭 flag: Ghana\u0001🇬🇮 flag: Gibraltar\u0001🇬🇱 flag: Greenland\u0001🇬🇲 flag: Gambia\u0001🇬🇳 flag: Guinea\u0001🇬🇵 flag: Guadeloupe\u0001🇬🇶 flag: Equatorial Guinea\u0001🇬🇷 flag: Greece\u0001🇬🇸 flag: South Georgia & South Sandwich Islands\u0001🇬🇹 flag: Guatemala\u0001🇬🇺 flag: Guam\u0001🇬🇼 flag: Guinea-Bissau\u0001🇬🇾 flag: Guyana\u0001🇭🇰 flag: Hong Kong SAR China\u0001🇭🇲 flag: Heard Island & McDonald Islands\u0001🇭🇳 flag: Honduras\u0001🇭🇷 flag: Croatia\u0001🇭🇹 flag: Haiti\u0001🇭🇺 flag: Hungary\u0001🇮🇨 flag: Canary Islands\u0001🇮🇩 flag: Indonesia\u0001🇮🇪 flag: Ireland\u0001🇮🇱 flag: Israel\u0001🇮🇲 flag: Isle of Man\u0001🇮🇳 flag: India\u0001🇮🇴 flag: British Indian Ocean Territory\u0001🇮🇶 flag: Iraq\u0001🇮🇷 flag: Iran\u0001🇮🇸 flag: Iceland\u0001🇮🇹 flag: Italy\u0001🇯🇪 flag: Jersey\u0001🇯🇲 flag: Jamaica\u0001🇯🇴 flag: Jordan\u0001🇯🇵 flag: Japan\u0001🇰🇪 flag: Kenya\u0001🇰🇬 flag: Kyrgyzstan\u0001🇰🇭 flag: Cambodia\u0001🇰🇮 flag: Kiribati\u0001🇰🇲 flag: Comoros\u0001🇰🇳 flag: St. Kitts & Nevis\u0001🇰🇵 flag: North Korea\u0001🇰🇷 flag: South Korea\u0001🇰🇼 flag: Kuwait\u0001🇰🇾 flag: Cayman Islands\u0001🇰🇿 flag: Kazakhstan\u0001🇱🇦 flag: Laos\u0001🇱🇧 flag: Lebanon\u0001🇱🇨 flag: St. Lucia\u0001🇱🇮 flag: Liechtenstein\u0001🇱🇰 flag: Sri Lanka\u0001🇱🇷 flag: Liberia\u0001🇱🇸 flag: Lesotho\u0001🇱🇹 flag: Lithuania\u0001🇱🇺 flag: Luxembourg\u0001🇱🇻 flag: Latvia\u0001🇱🇾 flag: Libya\u0001🇲🇦 flag: Morocco\u0001🇲🇨 flag: Monaco\u0001🇲🇩 flag: Moldova\u0001🇲🇪 flag: Montenegro\u0001🇲🇫 flag: St. Martin\u0001🇲🇬 flag: Madagascar\u0001🇲🇭 flag: Marshall Islands\u0001🇲🇰 flag: North Macedonia\u0001🇲🇱 flag: Mali\u0001🇲🇲 flag: Myanmar (Burma)\u0001🇲🇳 flag: Mongolia\u0001🇲🇴 flag: Macao SAR China\u0001🇲🇵 flag: Northern Mariana Islands\u0001🇲🇶 flag: Martinique\u0001🇲🇷 flag: Mauritania\u0001🇲🇸 flag: Montserrat\u0001🇲🇹 flag: Malta\u0001🇲🇺 flag: Mauritius\u0001🇲🇻 flag: Maldives\u0001🇲🇼 flag: Malawi\u0001🇲🇽 flag: Mexico\u0001🇲🇾 flag: Malaysia\u0001🇲🇿 flag: Mozambique\u0001🇳🇦 flag: Namibia\u0001🇳🇨 flag: New Caledonia\u0001🇳🇪 flag: Niger\u0001🇳🇫 flag: Norfolk Island\u0001🇳🇬 flag: Nigeria\u0001🇳🇮 flag: Nicaragua\u0001🇳🇱 flag: Netherlands\u0001🇳🇴 flag: Norway\u0001🇳🇵 flag: Nepal\u0001🇳🇷 flag: Nauru\u0001🇳🇺 flag: Niue\u0001🇳🇿 flag: New Zealand\u0001🇴🇲 flag: Oman\u0001🇵🇦 flag: Panama\u0001🇵🇪 flag: Peru\u0001🇵🇫 flag: French Polynesia\u0001🇵🇬 flag: Papua New Guinea\u0001🇵🇭 flag: Philippines\u0001🇵🇰 flag: Pakistan\u0001🇵🇱 flag: Poland\u0001🇵🇲 flag: St. Pierre & Miquelon\u0001🇵🇳 flag: Pitcairn Islands\u0001🇵🇷 flag: Puerto Rico\u0001🇵🇸 flag: Palestinian Territories\u0001🇵🇹 flag: Portugal\u0001🇵🇼 flag: Palau\u0001🇵🇾 flag: Paraguay\u0001🇶🇦 flag: Qatar\u0001🇷🇪 flag: Réunion\u0001🇷🇴 flag: Romania\u0001🇷🇸 flag: Serbia\u0001🇷🇺 flag: Russia\u0001🇷🇼 flag: Rwanda\u0001🇸🇦 flag: Saudi Arabia\u0001🇸🇧 flag: Solomon Islands\u0001🇸🇨 flag: Seychelles\u0001🇸🇩 flag: Sudan\u0001🇸🇪 flag: Sweden\u0001🇸🇬 flag: Singapore\u0001🇸🇭 flag: St. Helena, Ascension & Tristan da Cunha\u0001🇸🇮 flag: Slovenia\u0001🇸🇯 flag: Svalbard & Jan Mayen\u0001🇸🇰 flag: Slovakia\u0001🇸🇱 flag: Sierra Leone\u0001🇸🇲 flag: San Marino\u0001🇸🇳 flag: Senegal\u0001🇸🇴 flag: Somalia\u0001🇸🇷 flag: Suriname\u0001🇸🇸 flag: South Sudan\u0001🇸🇹 flag: São Tomé & Príncipe\u0001🇸🇻 flag: El Salvador\u0001🇸🇽 flag: Sint Maarten\u0001🇸🇾 flag: Syria\u0001🇸🇿 flag: Eswatini\u0001🇹🇦 flag: Tristan da Cunha\u0001🇹🇨 flag: Turks & Caicos Islands\u0001🇹🇩 flag: Chad\u0001🇹🇫 flag: French Southern and Antarctic Lands\u0001🇹🇬 flag: Togo\u0001🇹🇭 flag: Thailand\u0001🇹🇯 flag: Tajikistan\u0001🇹🇰 flag: Tokelau\u0001🇹🇱 flag: Timor-Leste\u0001🇹🇲 flag: Turkmenistan\u0001🇹🇳 flag: Tunisia\u0001🇹🇴 flag: Tonga\u0001🇹🇷 flag: Türkiye\u0001🇹🇹 flag: Trinidad & Tobago\u0001🇹🇻 flag: Tuvalu\u0001🇹🇼 flag: Taiwan\u0001🇹🇿 flag: Tanzania\u0001🇺🇦 flag: Ukraine\u0001🇺🇬 flag: Uganda\u0001🇺🇲 flag: U.S. Outlying Islands\u0001🇺🇳 flag: United Nations\u0001🇺🇸 flag: United States\u0001🇺🇾 flag: Uruguay\u0001🇺🇿 flag: Uzbekistan\u0001🇻🇦 flag: Vatican City\u0001🇻🇨 flag: St. Vincent & Grenadines\u0001🇻🇪 flag: Venezuela\u0001🇻🇬 flag: British Virgin Islands\u0001🇻🇮 flag: U.S. Virgin Islands\u0001🇻🇳 flag: Vietnam\u0001🇻🇺 flag: Vanuatu\u0001🇼🇫 flag: Wallis & Futuna\u0001🇼🇸 flag: Samoa\u0001🇽🇰 flag: Kosovo\u0001🇾🇪 flag: Yemen\u0001🇾🇹 flag: Mayotte\u0001🇿🇦 flag: South Africa\u0001🇿🇲 flag: Zambia\u0001🇿🇼 flag: Zimbabwe\u0001🏴󠁧󠁢󠁥󠁮󠁧󠁿 flag: England\u0001🏴󠁧󠁢󠁳󠁣󠁴󠁿 flag: Scotland\u0001🏴󠁧󠁢󠁷󠁬󠁳󠁿 flag: Wales"]
];
const RX_MAX_KEYS = 400;
const rxMap = new Map();
const rxBar = document.getElementById("rxBar");
const rxBarInner = document.getElementById("rxBarInner");
const rxBarTail = document.getElementById("rxBarTail");
let rxBarWrap = null;
let rxBarMsg = null;
const rxWhoPop = document.getElementById("rxWhoPop");
const rxWhoEmojiEl = document.getElementById("rxWhoEmoji");
const rxWhoCountEl = document.getElementById("rxWhoCount");
const rxWhoListEl = document.getElementById("rxWhoList");
const rxWhoTail = document.getElementById("rxWhoTail");
// Identity -> display name, straight from the server (it records the name a
// reactor is using right now), so a list of "who reacted" needs no lookups.
const rxWhoMap = new Map();
let rxWhoPill = null;
let rxWhoMsg = null;
let rxWhoEmoji = "";
let rxLpTimer = null, rxLpX = 0, rxLpY = 0;

function rxKey(from, ts) { return String(from || "") + "|" + String(Number(ts) || 0); }
function myRxId() {
  const n = String(myName || "").trim();
  if (n) return "n:" + n.toLowerCase();
  return myUid ? "u:" + myUid : "";
}
function isMyRxEntry(who) {
  who = String(who || "");
  if (!who) return false;
  const me = myRxId();
  if (me && who === me) return true;
  const n = String(myName || "").trim().toLowerCase();
  if (n) {
    if (who.slice(0, 2) === "n:" && who.slice(2).trim().toLowerCase() === n) return true;
    const known = rxWhoMap.get(who);
    if (known && known.trim().toLowerCase() === n) return true;
  }
  if (who.slice(0, 2) === "u:" && myUids.has(who.slice(2))) return true;
  return false;
}
function rxGet(from, ts) { return rxMap.get(rxKey(from, ts)) || null; }

function rxRememberNames(nm) {
  if (!nm || typeof nm !== "object") return;
  for (const k of Object.keys(nm)) {
    if (!nm[k]) continue;
    rxWhoMap.delete(k);
    rxWhoMap.set(k, String(nm[k]));
  }
  while (rxWhoMap.size > 800) rxWhoMap.delete(rxWhoMap.keys().next().value);
}

function rxIdsFor(m, emoji) {
  const rx = m ? rxGet(m.from, m.ts) : null;
  return (rx && Array.isArray(rx[emoji])) ? rx[emoji].slice() : [];
}

function rxWhoName(who) {
  who = String(who || "");
  if (!who) return "";
  if (isMyRxEntry(who)) return myName || "You";
  const known = rxWhoMap.get(who);
  if (known) return known;
  if (who.slice(0, 2) === "n:") return who.slice(2);
  const uid = who.slice(2);
  for (const mm of msgByWrap.values()) if (mm && mm.uid === uid && mm.from) return String(mm.from);
  return "Someone";
}
// Insertion order doubles as recency, so trimming the oldest keys is a trim of
// the least-recently-touched entries.
function rxSet(from, ts, rx) {
  const k = rxKey(from, ts);
  if (k === "|0" || !rx || !Object.keys(rx).length) { rxMap.delete(k); return; }
  rxMap.delete(k);
  rxMap.set(k, rx);
  while (rxMap.size > RX_MAX_KEYS) rxMap.delete(rxMap.keys().next().value);
}

/* ---------- the reactions this browser remembers (kv) ----------
   The server owns the canonical map, but this browser also keeps its own
   reactions in kv (keyed like rxMap, by author+timestamp), so a reload brings
   them back even if the server's copy is gone, and re-asserts them to the
   server for the messages still on screen. */
const RX_KV_KEY = "tgRx_" + (window.generatorName || "chat");
const rxSaved = new Map();

function rxKvFolder() { return (root.kv && root.kv.reactions) ? root.kv.reactions : null; }

async function rxKvLoad() {
  const f = rxKvFolder();
  if (!f) return;
  try {
    const obj = await f.get(RX_KV_KEY);
    if (!obj || typeof obj !== "object") return;
    rxSaved.clear();
    for (const k of Object.keys(obj).slice(-RX_MAX_KEYS)) {
      const mine = (Array.isArray(obj[k]) ? obj[k] : []).filter((e) => typeof e === "string" && e.length > 0 && e.length <= 32);
      if (mine.length) rxSaved.set(k, mine);
    }
  } catch (e) {}
}

async function rxKvSave() {
  const f = rxKvFolder();
  if (!f) return;
  const obj = {};
  for (const [k, mine] of rxSaved) obj[k] = mine;
  try { await f.set(RX_KV_KEY, obj); } catch (e) {}
}

// Record what `m` currently says about *my* reactions (called on every toggle).
function rxKvNote(m) {
  const k = rxKey(m.from, m.ts);
  if (k === "|0") return;
  const rx = rxMap.get(k) || {};
  const mine = Object.keys(rx).filter((e) => Array.isArray(rx[e]) && rx[e].some(isMyRxEntry));
  rxSaved.delete(k);
  if (mine.length) rxSaved.set(k, mine.slice(-1));
  while (rxSaved.size > RX_MAX_KEYS) rxSaved.delete(rxSaved.keys().next().value);
  rxKvSave();
}

function rxMsgVisible(from, ts) {
  for (const mm of msgByWrap.values()) if (mm && mm.from === from && Number(mm.ts) === Number(ts)) return true;
  return false;
}

// Forget a message's saved reactions (it's gone).
function rxKvDrop(from, ts) {
  if (!from || ts == null) return;
  if (rxSaved.delete(rxKey(from, ts))) rxKvSave();
}

// Paint a message's remembered reactions into the local map.
function rxKvApply(m) {
  if (!m || !rxSaved.size) return;
  const k = rxKey(m.from, m.ts);
  const mine = rxSaved.get(k);
  if (!mine) return;
  const me = myRxId();
  if (!me) return;
  const cur = Object.assign({}, rxMap.get(k) || {});
  const alreadyHas = Object.keys(cur).some((em) => Array.isArray(cur[em]) && cur[em].some(isMyRxEntry));
  if (alreadyHas) return;
  const e = mine[mine.length - 1];
  if (!e) return;
  const list = Array.isArray(cur[e]) ? cur[e].slice() : [];
  if (!list.some(isMyRxEntry)) {
    list.push(me);
    cur[e] = list;
    rxSet(m.from, m.ts, cur);
  }
}

// Restore everything this browser remembers, and return the reactions the
// server's copy was missing (they get re-sent once the history has rendered).
function rxKvRestore(srv) {
  const push = [];
  for (const [k, mine] of rxSaved) {
    const i = k.lastIndexOf("|");
    if (i <= 0) continue;
    const from = k.slice(0, i);
    const ts = Number(k.slice(i + 1)) || 0;
    if (!from || !ts) continue;
    const before = (srv && srv.get(k)) || {};
    const alreadyOnSrv = Object.keys(before).some((em) => Array.isArray(before[em]) && before[em].some(isMyRxEntry));
    if (alreadyOnSrv) continue;
    rxKvApply({ from, ts });
    const lastEmoji = mine[mine.length - 1];
    if (lastEmoji) push.push({ from, ts, emojis: [lastEmoji] });
  }
  return push;
}

// Re-assert them only for messages the reader can actually see - a reaction to
// something deleted while they were away is never resurrected - and wait for
// the history to render, since this runs before the first rows exist.
function rxKvPush(list) {
  if (!list.length) return;
  let tries = 0;
  const attempt = () => {
    const ready = list.filter((p) => rxMsgVisible(p.from, p.ts));
    if (!ready.length) { if (++tries < 40) setTimeout(attempt, 300); return; }
    if (!socket || socket.readyState !== 1) return;
    const q = [];
    for (const p of ready) for (const emoji of p.emojis) q.push({ from: p.from, ts: p.ts, emoji });
    let i = 0;
    const step = () => {
      if (i >= q.length || i >= 80 || !socket || socket.readyState !== 1) return;
      const p = q[i++];
      socket.send(JSON.stringify({ t: "react", id: null, from: p.from, ts: p.ts, emoji: p.emoji }));
      // The server rate-limits reactions per connection, so space them out.
      if (i < q.length && i < 80) setTimeout(step, 120);
    };
    step();
  };
  attempt();
}

/* ---------- the reply quotes this browser keeps (kv) ----------
   History rows carry only the *id* of a replied-to message, and the server ids
   never match the history store's row ids, so the quoted message would vanish on
   reload. So this browser keeps a snapshot of every message it has seen quoted,
   in kv, so the quotes survive a reload. Join/left notices are *not* stored. */
const REPLY_KV_KEY = "tgReplies_" + (window.generatorName || "chat");
const REPLY_KV_MAX = 600;
const replySaved = new Map();
let replyKvLoadPromise = null;

function replyKvFolder() { return (root.kv && root.kv.replies) ? root.kv.replies : null; }

// Live events can arrive before the stored copy has been read back, so every
// writer waits for the load rather than saving on top of an empty map.
function replyKvEnsure() { if (!replyKvLoadPromise) replyKvLoadPromise = replyKvLoad(); return replyKvLoadPromise; }

function sysDom(m) {
  const wrap = el("div", "sys");
  const ts = Number(m && m.ts) || 0;
  if (ts) wrap.dataset.ts = String(ts);
  const txt = String((m && m.text) || "");
  const pill = el("span", null, txt);
  wrap.appendChild(pill);
  const jl = txt.match(/^(.+?)\s+(joined|logged in|left|was kicked|was banned)$/i);
  if (jl) {
    wrap.dataset.sysWho = jl[1].trim();
    wrap.dataset.sysAction = jl[2];
    applyVerifiedToSys(wrap);
  }
  return wrap;
}

async function replyKvLoad() {
  const f = replyKvFolder();
  if (!f) return;
  try {
    const obj = await f.get(REPLY_KV_KEY);
    if (!obj || typeof obj !== "object") return;
    replySaved.clear();
    for (const k of Object.keys(obj)) {
      const e = obj[k];
      if (e && typeof e === "object" && e.from) replySaved.set(k, e);
    }
    while (replySaved.size > REPLY_KV_MAX) replySaved.delete(replySaved.keys().next().value);
  } catch (e) {}
}

async function replyKvSave() {
  const f = replyKvFolder();
  if (!f) return;
  const obj = {};
  for (const [k, v] of replySaved) obj[k] = v;
  try { await f.set(REPLY_KV_KEY, obj); } catch (e) {}
}

// Remember what a quoted message said, keyed by the id a reply will carry.
async function replyKvNote(r) {
  if (!r || !r.id || !r.from) return;
  await replyKvEnsure();
  const id = String(r.id);
  const snap = {
    from: String(r.from).slice(0, 40),
    t: r.t || "chat",
    text: String(r.text || "").slice(0, 500),
    url: String(r.url || "").slice(0, 500),
    dur: Number(r.dur) || 0,
    size: Number(r.size) || 0,
    ts: Number(r.ts) || 0,
  };
  replySaved.delete(id);
  replySaved.set(id, snap);
  if (r.resolvedId && String(r.resolvedId) !== id) {
    const rid = String(r.resolvedId);
    replySaved.delete(rid);
    replySaved.set(rid, snap);
  }
  while (replySaved.size > REPLY_KV_MAX) replySaved.delete(replySaved.keys().next().value);
  replyKvSave();
}

function replyKvGet(id, ts) {
  if (id) {
    const exact = replySaved.get(String(id));
    if (exact) return exact;
  }
  const nts = Number(ts) || 0;
  if (nts) {
    let best = null;
    let bestDiff = Infinity;
    for (const [, v] of replySaved) {
      if (!v || !v.ts) continue;
      const diff = Math.abs(v.ts - nts);
      if (diff <= 1500 && diff < bestDiff) { best = v; bestDiff = diff; }
    }
    if (best) return best;
  }
  return null;
}

function rxRender(bubble, m) {
  if (!bubble || !m) return;
  rxKvApply(m);
  const rx = rxGet(m.from, m.ts);
  const keys = [];
  if (rx) {
    // The bar's own seven first, then whatever else arrived from the picker.
    for (const e of RX_EMOJIS) if (Array.isArray(rx[e]) && rx[e].length) keys.push(e);
    for (const e of Object.keys(rx)) if (RX_EMOJIS.indexOf(e) === -1 && Array.isArray(rx[e]) && rx[e].length) keys.push(e);
  }
  let row = bubble.querySelector(".rxRow");
  if (!keys.length) {
    if (row) {
      row.remove();
      if (typeof scheduleLongSync === "function") scheduleLongSync();
    }
    return;
  }
  if (!row) {
    row = el("div", "rxRow");
    bubble.appendChild(row);
  }
  row.textContent = "";
  for (const e of keys) {
    const ids = rx[e];
    const mineReaction = ids.some(isMyRxEntry);
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "rxPill" + (mineReaction ? " mine" : "");
    pill.dataset.emoji = e;
    pill.title = (mineReaction ? "Remove your reaction " : "React ") + e + " (hold to see who reacted)";
    pill.appendChild(el("span", "rxEmoji", e));
    if (ids.length > 1) pill.appendChild(el("span", "rxCount", String(ids.length)));
    wireReactionPill(pill, m, e);
    row.appendChild(pill);
  }
  if (typeof scheduleLongSync === "function") scheduleLongSync();
}

/* ---------- who reacted (hold / right-click a pill) ---------- */
function rxLpStop() {
  if (rxLpTimer) { clearTimeout(rxLpTimer); rxLpTimer = null; }
}
function wireReactionPill(pill, m, emoji) {
  // A hold (or a right-click) opens the reactor list; a plain tap still toggles
  // your own reaction, so the click that follows a hold is swallowed.
  pill.addEventListener("pointerdown", (ev) => {
    if (ev.isPrimary === false || ev.button) return;
    rxLpStop();
    // A fresh press always clears the previous hold's suppression, so only the
    // click that belongs to a hold itself is swallowed.
    pill.__rxHeld = false;
    rxLpX = ev.clientX;
    rxLpY = ev.clientY;
    rxLpTimer = setTimeout(() => {
      rxLpTimer = null;
      pill.__rxHeld = true;
      if (navigator.vibrate) navigator.vibrate(12);
      openReactionWho(pill, m, emoji);
    }, 430);
  });
  pill.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    rxLpStop();
    openReactionWho(pill, m, emoji);
  });
  pill.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    rxLpStop();
    if (pill.__rxHeld) { pill.__rxHeld = false; return; }
    if (rxWhoPill === pill) { closeReactionWho(); return; }
    toggleReaction(m, emoji);
  });
}
// One set of window listeners keeps any pending hold cancelled by a drag, a
// scroll or a released finger, without attaching listeners per rendered pill.
window.addEventListener("pointerup", rxLpStop);
window.addEventListener("pointercancel", rxLpStop);
window.addEventListener("pointermove", (ev) => {
  if (!rxLpTimer) return;
  if (Math.abs(ev.clientX - rxLpX) > 12 || Math.abs(ev.clientY - rxLpY) > 12) rxLpStop();
}, { passive: true });

function rxWhoOpen() { return !rxWhoPop.classList.contains("hide"); }
function closeReactionWho() {
  rxLpStop();
  rxWhoPill = null;
  rxWhoMsg = null;
  rxWhoEmoji = "";
  if (rxWhoOpen()) rxWhoPop.classList.add("hide");
}
function getViewportBounds() {
  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop : 0;
  const left = vv ? vv.offsetLeft : 0;
  const width = vv ? vv.width : window.innerWidth;
  const height = vv ? vv.height : window.innerHeight;
  const tb = document.getElementById("topbar");
  const tbBottom = tb ? Math.max(0, tb.getBoundingClientRect().bottom) : 0;
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    headerBottom: Math.max(top, tbBottom) + 6,
  };
}
function positionReactionWho() {
  if (!rxWhoPill || !rxWhoPill.isConnected) { closeReactionWho(); return; }
  const r = rxWhoPill.getBoundingClientRect();
  const w = rxWhoPop.offsetWidth, h = rxWhoPop.offsetHeight;
  if (!w || !h) return;
  const gap = 12;
  const vp = getViewportBounds();
  const limit = vp.headerBottom;
  const above = r.top - gap - h;
  let top, below = false;
  if (above >= limit) top = Math.min(above, vp.bottom - h - 6);
  else if (r.bottom + gap + h <= vp.bottom - 6) { top = r.bottom + gap; below = true; }
  else top = Math.max(limit, Math.min(above, vp.bottom - h - 6));
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(vp.left + 8, Math.min(left, vp.right - w - 8));
  rxWhoPop.style.left = Math.round(left) + "px";
  rxWhoPop.style.top = Math.round(top) + "px";
  rxWhoPop.classList.toggle("below", below);
  const cx = r.left + r.width / 2 - left;
  rxWhoTail.style.left = Math.round(Math.max(14, Math.min(cx, w - 14))) + "px";
}
function fillReactionWho(pill, ids) {
  rxWhoPill = pill;
  rxWhoEmojiEl.textContent = rxWhoEmoji;
  rxWhoCountEl.textContent = ids.length === 1 ? "1 reaction" : ids.length + " reactions";
  rxWhoListEl.textContent = "";
  for (const who of ids) {
    const mine = isMyRxEntry(who);
    const name = rxWhoName(who);
    const row = el("div", "rxWhoRow" + (mine ? " rxWhoMe" : ""));
    const ava = el("span", "rxWhoAva");
    if (name === "admin") ava.classList.add("adminAvatar");
    paintAvatar(ava, name);
    row.appendChild(ava);
    row.appendChild(el("span", "rxWhoName", name));
    if (mine) row.appendChild(el("span", "rxWhoYou", "you"));
    rxWhoListEl.appendChild(row);
  }
  rxWhoPop.style.left = "-9999px";
  rxWhoPop.style.top = "0px";
  rxWhoPop.classList.remove("hide");
  positionReactionWho();
}
function openReactionWho(pill, m, emoji) {
  closeEmojiPicker();
  const ids = rxIdsFor(m, emoji);
  if (!ids.length || !pill || !pill.isConnected) return;
  closeReactionBar();
  rxWhoMsg = m;
  rxWhoEmoji = emoji;
  fillReactionWho(pill, ids);
}
// The reactor list stays live: when the server relays a change for this same
// message the pills are rebuilt, so re-anchor to the freshly rendered pill.
function refreshReactionWho(bubble) {
  if (!rxWhoOpen() || !rxWhoMsg) return;
  if (!bubble) { closeReactionWho(); return; }
  const ids = rxIdsFor(rxWhoMsg, rxWhoEmoji);
  if (!ids.length) { closeReactionWho(); return; }
  const pill = [...bubble.querySelectorAll(".rxPill")].find((p) => p.dataset.emoji === rxWhoEmoji);
  if (!pill) { closeReactionWho(); return; }
  fillReactionWho(pill, ids);
}

// Paint every rendered bubble that belongs to the same message as `ref`.
function rxApply(ref) {
  if (!ref) return;
  for (const [w, mm] of msgByWrap) {
    if (!mm) continue;
    const sameId = ref.id && mm.id && String(mm.id) === String(ref.id);
    const sameMsg = ref.from && mm.from === ref.from && Number(mm.ts) === Number(ref.ts);
    if (sameId || sameMsg) {
      const bubble = w.querySelector(".bubble");
      rxRender(bubble, mm);
      if (rxWhoMsg && mm.from === rxWhoMsg.from && Number(mm.ts) === Number(rxWhoMsg.ts)) refreshReactionWho(bubble);
    }
  }
}

function rxRefreshAll() {
  for (const [w, mm] of msgByWrap) {
    if (!mm) continue;
    const bubble = w.querySelector(".bubble");
    if (bubble) rxRender(bubble, mm);
  }
  if (rxWhoOpen()) refreshReactionWho(rxWhoPill && rxWhoPill.closest(".bubble"));
}

function toggleReaction(m, emoji) {
  if (!m || !interactionReady()) return;
  if (!socket || socket.readyState !== 1) { toast("Not connected yet — try again in a moment"); return; }
  const me = myRxId();
  if (!me) return;
  const prev = rxGet(m.from, m.ts) || {};
  const hadEmoji = Array.isArray(prev[emoji]) && prev[emoji].some(isMyRxEntry);
  const rx = {};
  for (const k of Object.keys(prev)) {
    if (!Array.isArray(prev[k])) continue;
    const filtered = prev[k].filter((x) => !isMyRxEntry(x));
    if (filtered.length) rx[k] = filtered;
  }
  if (!hadEmoji) {
    const list = Array.isArray(rx[emoji]) ? rx[emoji].slice() : [];
    list.push(me);
    rx[emoji] = list;
  }
  if (myName) rxRememberNames({ [me]: myName });
  rxSet(m.from, m.ts, rx);
  rxKvNote(m);
  rxApply(m);
  if (navigator.vibrate) navigator.vibrate(8);
  // A private reaction is aimed at the thread's two participants instead of the
  // room, so nothing about it is broadcast to everyone else.
  if (convo.mode === "dm") {
    dmSend({ ev: "react", id: m.id || null, from: m.from || null, ts: m.ts != null ? Number(m.ts) : null, emoji });
  } else {
    socket.send(JSON.stringify({ t: "react", id: m.id || null, from: m.from || null, ts: m.ts != null ? Number(m.ts) : null, emoji }));
  }
}

async function loadReactions() {
  if (!socket || socket.readyState !== 1) return;
  try {
    await rxKvLoad();
    const arr = JSON.parse(await socket.rpc.getReactions(""));
    if (!Array.isArray(arr)) return;
    // The server's answer is authoritative: drop anything optimistic that it
    // didn't confirm (e.g. a reaction to a message it can no longer store)...
    const srv = new Map();
    for (const e of arr) if (e && e.from) srv.set(rxKey(e.from, e.ts), e.rx);
    rxMap.clear();
    for (const e of arr) if (e && e.from) { rxSet(e.from, e.ts, e.rx); rxRememberNames(e.nm); }
    // ...but the reactions this browser remembers (kv) are restored on top, and
    // re-sent to the server for the messages still on screen.
    const push = rxKvRestore(srv);
    rxKvSave();
    for (const [w, mm] of msgByWrap) rxRender(w.querySelector(".bubble"), mm);
    if (rxWhoOpen()) refreshReactionWho(rxWhoPill && rxWhoPill.closest(".bubble"));
    rxKvPush(push);
  } catch (e) {}
}

/* ---------- the tap-to-react bar ---------- */
for (const e of RX_EMOJIS) {
  const b = el("button", "rxBarBtn", e);
  b.type = "button";
  b.dataset.emoji = e;
  b.title = "React " + e;
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const m = rxBarMsg;
    closeReactionBar();
    if (m) toggleReaction(m, e);
  });
  rxBarInner.appendChild(b);
}

// A "+" ends the quick bar: it opens the full emoji picker (openEmojiPicker),
// so any emoji can be sent as a reaction, not just the seven in the bar.
const rxPlusBtn = el("button", "rxBarBtn rxPlus");
rxPlusBtn.type = "button";
rxPlusBtn.title = "More emoji";
rxPlusBtn.setAttribute("aria-label", "Choose another emoji");
rxPlusBtn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
rxPlusBtn.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); openEmojiPicker(); });
rxBarInner.appendChild(rxPlusBtn);

function rxBarOpen() { return !rxBar.classList.contains("hide"); }
function closeReactionBar() {
  rxBarWrap = null;
  rxBarMsg = null;
  if (rxBarOpen()) rxBar.classList.add("hide");
}
function positionReactionBar() {
  if (!rxBarWrap || !rxBarWrap.isConnected) { closeReactionBar(); return; }
  const bubble = rxBarWrap.querySelector(".bubble");
  if (!bubble) { closeReactionBar(); return; }
  const r = bubble.getBoundingClientRect();
  const w = rxBar.offsetWidth, h = rxBar.offsetHeight;
  if (!w || !h) return;
  const gap = 14;
  const vp = getViewportBounds();
  const limit = vp.headerBottom;
  const above = r.top - gap - h;
  let top, below = false;
  if (above >= limit) top = Math.min(above, vp.bottom - h - 6);
  else if (r.bottom + gap + h <= vp.bottom - 6) { top = r.bottom + gap; below = true; }
  else top = Math.max(limit, Math.min(above, vp.bottom - h - 6));
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(vp.left + 8, Math.min(left, vp.right - w - 8));
  rxBar.style.left = Math.round(left) + "px";
  rxBar.style.top = Math.round(top) + "px";
  rxBar.classList.toggle("below", below);
  const cx = r.left + r.width / 2 - left;
  rxBarTail.style.left = Math.round(Math.max(14, Math.min(cx, w - 14))) + "px";
}
function openReactionBar(wrap, m) {
  closeEmojiPicker();
  if (rxBarWrap === wrap) { closeReactionBar(); return; }
  if (!wrap.querySelector(".bubble")) return;
  rxBarWrap = wrap;
  rxBarMsg = m;
  rxBar.style.left = "-9999px";
  rxBar.style.top = "0px";
  rxBar.classList.remove("hide");
  positionReactionBar();
}

/* ---------- full emoji picker (the bar's "+") ----------
   A searchable grid built from the Unicode set in EMOJI_GROUPS, plus a short
   "Recently used" row. Picking an emoji reacts to the message the bar was opened
   for with that emoji, so *any* emoji can be sent - not just the bar's seven.
   The bar closes and the picker takes its place, anchored to the same bubble. */
const rxPick = document.getElementById("rxPick");
const rxPickBody = document.getElementById("rxPickBody");
const rxPickSearch = document.getElementById("rxPickSearch");
const rxPickTail = document.getElementById("rxPickTail");
const RX_RECENT_KEY = "tgEmojiRecent_" + (window.generatorName || "chat");
const RX_RECENT_MAX = 24;
let rxPickMsg = null;                     // the message the picker will react to
let rxPickWrap = null;                    // its wrap, so the picker anchors to the bubble

function rxRecents() {
  try {
    const a = JSON.parse(localStorage.getItem(RX_RECENT_KEY) || "[]");
    return Array.isArray(a) ? a.filter((x) => typeof x === "string" && x).slice(0, RX_RECENT_MAX) : [];
  } catch (e) { return []; }
}
function rxRecentAdd(emoji) {
  try {
    const a = rxRecents().filter((x) => x !== emoji);
    a.unshift(emoji);
    localStorage.setItem(RX_RECENT_KEY, JSON.stringify(a.slice(0, RX_RECENT_MAX)));
  } catch (e) {}
}

function rxPickOpen() { return !rxPick.classList.contains("hide"); }
function closeEmojiPicker() {
  rxPickMsg = null;
  rxPickWrap = null;
  if (rxPickOpen()) rxPick.classList.add("hide");
}
function openEmojiPicker() {
  const m = rxBarMsg, wrap = rxBarWrap;
  if (!m || !wrap || !wrap.querySelector(".bubble")) return;
  rxPickMsg = m;
  rxPickWrap = wrap;
  closeReactionBar();          // the picker takes the bar's place at the same anchor
  rxPick.classList.remove("hide");
  rxPickSearch.value = "";
  renderEmojiPicker("");
  positionEmojiPicker();
}
function positionEmojiPicker() {
  if (!rxPickWrap || !rxPickWrap.isConnected) { closeEmojiPicker(); return; }
  const bubble = rxPickWrap.querySelector(".bubble");
  if (!bubble) { closeEmojiPicker(); return; }
  const r = bubble.getBoundingClientRect();
  const w = rxPick.offsetWidth, h = rxPick.offsetHeight;
  if (!w || !h) return;
  const gap = 12;
  const vp = getViewportBounds();
  const limit = vp.headerBottom;
  const above = r.top - gap - h;
  let top, below = false;
  if (above >= limit) top = Math.min(above, vp.bottom - h - 6);
  else if (r.bottom + gap + h <= vp.bottom - 6) { top = r.bottom + gap; below = true; }
  else top = Math.max(limit, Math.min(above, vp.bottom - h - 6));
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(vp.left + 8, Math.min(left, vp.right - w - 8));
  rxPick.style.left = Math.round(left) + "px";
  rxPick.style.top = Math.round(top) + "px";
  rxPick.classList.toggle("below", below);
  const cx = r.left + r.width / 2 - left;
  rxPickTail.style.left = Math.round(Math.max(14, Math.min(cx, w - 14))) + "px";
}
let _rxParsedGroups = null;
function rxParsedGroups() {
  if (_rxParsedGroups) return _rxParsedGroups;
  _rxParsedGroups = EMOJI_GROUPS.map((grp) => {
    const raw = grp[1].split("\u0001");
    const items = new Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      const sp = item.indexOf(" ");
      const emoji = sp === -1 ? item : item.slice(0, sp);
      const name = sp === -1 ? "" : item.slice(sp + 1);
      items[i] = { emoji, name, low: name.toLowerCase() };
    }
    return { title: grp[0], items };
  });
  return _rxParsedGroups;
}
// Delegated listeners on rxPickBody replace ~3,600 per-button event listeners.
rxPickBody.addEventListener("pointerdown", (ev) => {
  if (ev.target && ev.target.closest && ev.target.closest(".rxPickBtn")) ev.stopPropagation();
});
rxPickBody.addEventListener("click", (ev) => {
  const b = ev.target && ev.target.closest ? ev.target.closest(".rxPickBtn") : null;
  if (!b) return;
  ev.preventDefault();
  ev.stopPropagation();
  rxPickChoose(b.textContent);
});
function rxPickBtn(emoji, name) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "rxPickBtn";
  b.textContent = emoji;
  b.title = name || emoji;
  b.setAttribute("aria-label", name || emoji);
  return b;
}
function rxPickSection(title) {
  const h = document.createElement("div");
  h.className = "rxPickHead";
  h.textContent = title;
  return h;
}
function rxPickGrid() {
  const g = document.createElement("div");
  g.className = "rxPickGrid";
  return g;
}
let _rxStaticNodes = null;
function rxStaticCatalog() {
  if (_rxStaticNodes) return _rxStaticNodes;
  const wrap = document.createElement("div");
  for (const grp of rxParsedGroups()) {
    const g = rxPickGrid();
    for (let i = 0; i < grp.items.length; i++) {
      const it = grp.items[i];
      g.appendChild(rxPickBtn(it.emoji, it.name));
    }
    wrap.appendChild(rxPickSection(grp.title));
    wrap.appendChild(g);
  }
  _rxStaticNodes = wrap;
  return wrap;
}
let _rxLastQuery = null;
let _rxLastRecentSig = null;
function renderEmojiPicker(q) {
  const low = String(q || "").trim().toLowerCase();
  if (!low) {
    const recent = rxRecents();
    const recentSig = recent.join("\u0001");
    if (_rxLastQuery === "" && _rxLastRecentSig === recentSig && rxPickBody.childNodes.length) {
      rxPickBody.scrollTop = 0;
      return;
    }
    _rxLastQuery = "";
    _rxLastRecentSig = recentSig;
    const frag = document.createDocumentFragment();
    if (recent.length) {
      const g = rxPickGrid();
      for (const e of recent) g.appendChild(rxPickBtn(e, e + " \u00b7 recent"));
      frag.appendChild(rxPickSection("Recently used"));
      frag.appendChild(g);
    }
    frag.appendChild(rxStaticCatalog());
    rxPickBody.replaceChildren(frag);
    rxPickBody.scrollTop = 0;
    return;
  }
  _rxLastQuery = low;
  const frag = document.createDocumentFragment();
  let any = false;
  for (const grp of rxParsedGroups()) {
    const g = rxPickGrid();
    let n = 0;
    for (let i = 0; i < grp.items.length; i++) {
      const it = grp.items[i];
      if (it.low.indexOf(low) === -1) continue;
      g.appendChild(rxPickBtn(it.emoji, it.name));
      n++;
    }
    if (!n) continue;
    frag.appendChild(rxPickSection(grp.title));
    frag.appendChild(g);
    any = true;
  }
  if (!any) {
    const empty = document.createElement("div");
    empty.className = "rxPickEmpty";
    empty.textContent = "No emoji match that search";
    frag.appendChild(empty);
  }
  rxPickBody.replaceChildren(frag);
  rxPickBody.scrollTop = 0;
}
function rxPickChoose(emoji) {
  const m = rxPickMsg;
  if (!emoji) { closeEmojiPicker(); return; }
  if (m) rxRecentAdd(emoji);
  closeEmojiPicker();
  if (m) toggleReaction(m, emoji);
}
let _rxSearchTimer = 0;
rxPickSearch.addEventListener("input", () => {
  clearTimeout(_rxSearchTimer);
  const v = rxPickSearch.value;
  if (!v.trim()) { renderEmojiPicker(""); return; }
  _rxSearchTimer = setTimeout(() => renderEmojiPicker(rxPickSearch.value), 60);
});
rxPickSearch.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeEmojiPicker(); });

// Tapping anywhere that isn't the bar or another message dismisses it; tapping
// another message re-anchors it there (see the click handler in wireSelection).
document.addEventListener("pointerdown", (e) => {
  if (!rxBarOpen()) return;
  const t = e.target;
  if (t && t.closest && (t.closest("#rxBar") || t.closest(".msg"))) return;
  closeReactionBar();
}, true);
// The reactor list is dismissed the same way, except that pressing a pill keeps
// it alive for the hold that may re-open it on that (or another) pill.
document.addEventListener("pointerdown", (e) => {
  if (!rxWhoOpen()) return;
  const t = e.target;
  if (t && t.closest && t.closest("#rxWhoPop")) return;
  closeReactionWho();
}, true);
// The emoji picker is dismissed the same way (a click inside it is ignored).
document.addEventListener("pointerdown", (e) => {
  if (!rxPickOpen()) return;
  const t = e.target;
  if (t && t.closest && t.closest("#rxPick")) return;
  closeEmojiPicker();
}, true);
scrollCtnEl.addEventListener("scroll", () => {
  rxLpStop();
  if (rxBarOpen()) closeReactionBar();
  if (rxWhoOpen()) closeReactionWho();
  if (rxPickOpen()) closeEmojiPicker();
}, { passive: true });
function syncVisualViewport() {
  if (!isDesk() && window.visualViewport) {
    document.documentElement.style.setProperty("--vvh", Math.round(window.visualViewport.height) + "px");
    if (window.scrollY !== 0) window.scrollTo(0, 0);
  } else {
    document.documentElement.style.removeProperty("--vvh");
  }
  if (rxBarOpen()) positionReactionBar();
  if (rxWhoOpen()) positionReactionWho();
  if (rxPickOpen()) positionEmojiPicker();
  if (appHost.classList.contains("panel-open")) syncPanelRaise();
  if (typeof stickyPlace === "function") stickyPlace(true);
}
window.addEventListener("resize", syncVisualViewport);
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncVisualViewport);
  window.visualViewport.addEventListener("scroll", syncVisualViewport);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (rxBarOpen()) closeReactionBar();
  if (rxWhoOpen()) closeReactionWho();
  if (rxPickOpen()) closeEmojiPicker();
  if (!emojiPanel.classList.contains("hide")) closeEmojiPanel();
  if (!gifPanel.classList.contains("hide")) closeGifPanel();
  if (changePassModal && !changePassModal.classList.contains("hide") && !cpOkBtn.disabled) {
    cpCurrentInput.value = "";
    cpNewInput.value = "";
    cpConfirmInput.value = "";
    changePassModal.classList.add("hide");
  }
});

function wireSelection(wrap, bubble, m) {
  msgByWrap.set(wrap, m);
  wrap.dataset.id = m.id || "";
  wrap.dataset.from = m.from;
  wrap.dataset.uid = m.uid || "";
  wrap.dataset.flagged = m.flagged ? "1" : "0";
  const chk = el("span", "selCheck");
  wrap.appendChild(chk);
  let timer = null, sx = 0, sy = 0, fired = false, moved = false;
  const isInteract = (t) => !!(t.closest && (t.closest("button") || t.closest("a")));
  const start = (x, y, t) => {
    if (isInteract(t)) return;
    sx = x; sy = y; fired = false; moved = false;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fired = true;
      if (selectionMode) { if (!selItems.has(wrap)) toggleSelect(wrap, m); }
      else beginSelection(wrap, m);
      if (navigator.vibrate) navigator.vibrate(12);
    }, 430);
  };
  const move = (x, y) => {
    if (Math.abs(x - sx) > 12 || Math.abs(y - sy) > 12) {
      moved = true;
      if (timer) { clearTimeout(timer); timer = null; }
    }
  };
  const up = () => { if (timer) { clearTimeout(timer); timer = null; } };
  wrap.addEventListener("contextmenu", (e) => {
    if (isInteract(e.target)) return;
    e.preventDefault();
    if (!selectionMode) beginSelection(wrap, m);
  });
  wrap.addEventListener("pointerdown", (e) => { if (e.isPrimary !== false) start(e.clientX, e.clientY, e.target); });
  window.addEventListener("pointermove", (e) => { if (e.isPrimary !== false) move(e.clientX, e.clientY); });
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  wrap.addEventListener("click", (e) => {
    if (isInteract(e.target)) { fired = false; return; }
    // A quick tap: react to it (or toggle selection while selecting). Long
    // presses and swipes never reach here with fired/moved clear.
    if (selectionMode) { if (!fired) toggleSelect(wrap, m); }
    else if (!fired && !moved && m.t !== "delnote") openReactionBar(wrap, m);
    fired = false;
  });
}

selCloseBtn.addEventListener("click", endSelection);
actCopyBtn.addEventListener("click", () => {
  const msgs = selectedMsgs();
  if (!msgs.length) return;
  const text = msgs.map((m) => {
    if (m.t === "chat") return m.text || "";
    if (m.t === "img") return m.caption || "[Photo]";
    if (m.t === "voice") return "[Voice message]";
    return "";
  }).join("\n");
  if (!text) { toast("Nothing to copy"); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast("Copied")).catch(() => { copyFallback(text); });
  } else { copyFallback(text); }
  endSelection();
});
actReplyBtn.addEventListener("click", () => {
  const msgs = selectedMsgs();
  if (msgs.length) setReplyTo(msgs[msgs.length - 1]);
  endSelection();
});
actEditBtn.addEventListener("click", () => {
  const msgs = selectedMsgs();
  const m = msgs.length === 1 ? msgs[0] : null;
  if (m && isMine(m) && (m.t === "chat" || m.t === "img")) {
    endSelection();
    startEdit(m);
  } else {
    toast("You can only edit your own messages");
  }
});
actDelBtn.addEventListener("click", () => {
  const dm = convo.mode === "dm";
  const msgs = selectedMsgs().filter((m) => (dm ? (isMine(m) || (isAdmin() && m.t === "delnote")) : canDeleteMsg(m)));
  if (!msgs.length) { toast(dm ? "You can only unsend your own messages" : "You can only delete your own messages"); return; }
  pendingDelIds = msgs.map((x) => x.id).filter(Boolean);
  const single = msgs.length === 1;
  const isOwn = single && isMine(msgs[0]);
  const allDelNotes = msgs.every((x) => x.t === "delnote");
  const anyOther = msgs.some((x) => !isMine(x) && x.t !== "delnote");
  delSilentBtn.classList.toggle("hide", !isAdmin() || !anyOther || dm || allDelNotes);
  delDesc.textContent = dm
    ? (single ? "This message will be unsent for both of you." : msgs.length + " messages will be unsent for both of you.")
    : allDelNotes
      ? (single ? "This deleted message label will be permanently removed from the chat." : msgs.length + " deleted message labels will be permanently removed from the chat.")
      : single
        ? (isOwn ? "This message will be deleted for everyone in the chat."
          : isAdmin() ? "Delete this message for everyone. With a label, a note is left; without a trace it vanishes."
            : "Delete this message for everyone. A note naming you will be left.")
        : msgs.length + " messages will be deleted for everyone.";
  delModal.classList.remove("hide");
});
actVerBtn.addEventListener("click", () => {
  const users = distinctSelUsers();
  if (!users.length || !socket || socket.readyState !== 1) return;
  const target = users[0];
  const ver = verifiedSet.has(target);
  endSelection();
  (ver ? socket.rpc.unverifyUser : socket.rpc.verifyUser)(JSON.stringify({ name: target }))
    .then((r) => {
      if (r === "ok" || r === "already") {
        if (ver) verifiedSet.delete(target); else verifiedSet.add(target);
        refreshVerifiedUI();
      }
    }).catch(() => {});
});
actFlagBtn.addEventListener("click", () => {
  const msgs = selectedMsgs();
  for (const x of msgs) if (x.id) {
    const ns = flagMsgDom(x.id);
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ t: "flag", id: x.id, ts: x.ts || null, from: x.from || null, to: ns }));
  }
  endSelection();
  toast("Message(s) flagged for review");
});
if (actKickBtn) {
  actKickBtn.addEventListener("click", () => {
    const users = distinctSelUsers();
    if (!users.length || !socket || socket.readyState !== 1) return;
    for (const name of users) {
      kickPerson(name);
    }
    endSelection();
  });
}
actBanBtn.addEventListener("click", () => {
  const users = distinctSelUsers();
  if (!users.length || !socket || socket.readyState !== 1) return;
  for (const name of users) {
    if (bannedNames.has(name)) {
      socket.rpc.unbanUser(JSON.stringify({ name })).catch(() => {});
    } else {
      bannedNames.add(name);
      fakeUsers.delete(name);
      applyRename(name, "Deleted Account", "");
      socket.rpc.banUser(JSON.stringify({ name })).catch(() => {});
    }
  }
  endSelection();
});

// ---------- 18+ age gate ----------
const ageKey = "tgAdult_" + (window.generatorName || "chat");
const ageModal = document.getElementById("ageModal");
const ageYesBtn = document.getElementById("ageYesBtn");
const ageNoBtn = document.getElementById("ageNoBtn");

const gateOverlay = document.getElementById("gateOverlay");
function interactionReady() { return ageApproved && tacAgreed && savedNickApplied && !!myName; }
function updateGate() {
  const ready = interactionReady();
  gateOverlay.classList.toggle("hide", ready);
  msgInput.setAttribute("contenteditable", ready ? "true" : "false");
  if (ready) maybeFirstMsgGuide();
}

// ---------- first message guide ----------
const firstMsgGuideKey = "tgFirstMsg_" + (window.generatorName || "chat");
let firstMsgGuided = lsGet(firstMsgGuideKey) === "1";
let firstMsgPrefilled = false;
const firstMsgGuide = document.createElement("div");
firstMsgGuide.id = "firstMsgGuide";
firstMsgGuide.textContent = "send your first message";
document.getElementById("composeBar").appendChild(firstMsgGuide);
function positionFirstMsgGuide() {
  const sr = sendBtn.getBoundingClientRect();
  const cr = composeBar.getBoundingClientRect();
  firstMsgGuide.style.right = Math.max(10, cr.right - sr.right) + "px";
  firstMsgGuide.style.bottom = (cr.bottom - sr.top + 8) + "px";
  const br = firstMsgGuide.getBoundingClientRect();
  firstMsgGuide.style.setProperty("--arrow-x", Math.max(14, Math.min(br.width - 14, sr.left + sr.width / 2 - br.left)) + "px");
}
function dismissFirstMsgGuide() {
  firstMsgGuide.classList.remove("show");
  firstMsgGuided = true;
  lsSet(firstMsgGuideKey, "1");
}
function maybeFirstMsgGuide() {
  if (firstMsgGuided || !interactionReady() || firstMsgGuide.classList.contains("show")) return;
  if (!firstMsgPrefilled) {
    firstMsgPrefilled = true;
    if (!msgInput.textContent.trim()) {
      msgInput.textContent = "hey guys";
      updateSendBtn();
    }
  }
  if (sendBtn.classList.contains("hide")) return;
  firstMsgGuide.classList.add("show");
  positionFirstMsgGuide();
}
firstMsgGuide.addEventListener("click", dismissFirstMsgGuide);
sendBtn.addEventListener("click", () => {
  if (firstMsgGuide.classList.contains("show")) dismissFirstMsgGuide();
});
msgInput.addEventListener("input", () => {
  if (firstMsgGuide.classList.contains("show") && msgInput.textContent.trim() !== "hey guys") dismissFirstMsgGuide();
});
window.addEventListener("resize", () => { if (firstMsgGuide.classList.contains("show")) positionFirstMsgGuide(); });

function showNextOnboarding() {
  if (!tacAgreed) { openTermsModal(false); return; }
  if (!ageApproved) { ageModal.classList.remove("hide"); return; }
  if (!savedNick && !savedNickApplied) { forceNick(); return; }
}
const agePreApprove = lsGet(ageKey) === "1" && lsGet(ageKey + "_blocked") !== "1";
const ageBlocked = lsGet(ageKey + "_blocked") === "1";
let ageApproved = agePreApprove;
if (ageBlocked) {
  ageYesBtn.classList.add("hide");
  ageModal.querySelector(".cardTitle").textContent = "18+ only";
  ageModal.querySelector(".cardDesc").textContent = "You must be 18 or older to use this chat. Sorry!";
  ageNoBtn.textContent = "OK";
  ageModal.classList.remove("hide");
} else {
  updateGate();
  connect();
  (async () => { await ensureKvNick(); showNextOnboarding(); })();
}
ageYesBtn.addEventListener("click", () => {
  ageApproved = true;
  lsSet(ageKey, "1");
  lsSet(ageKey + "_blocked", "");
  ageModal.classList.add("hide");
  updateGate();
  showNextOnboarding();
});
ageNoBtn.addEventListener("click", () => {
  lsSet(ageKey + "_blocked", "1");
  ageYesBtn.classList.add("hide");
  ageModal.querySelector(".cardTitle").textContent = "18+ only";
  ageModal.querySelector(".cardDesc").textContent = "You must be 18 or older to use this chat. Sorry!";
  ageNoBtn.textContent = "OK";
});

/* ---------- separate settings page ---------- */
const settingsItem = document.getElementById("settingsItem");
const settingsPage = document.getElementById("settingsPage");
const settingsBackBtn = document.getElementById("settingsBackBtn");
const setProfileCard = document.getElementById("setProfileCard");
const setAvatar = document.getElementById("setAvatar");
const setUserName = document.getElementById("setUserName");
const setUserSub = document.getElementById("setUserSub");
const setThemeRow = document.getElementById("setThemeRow");
const setThemeSub = document.getElementById("setThemeSub");
const setThemeToggle = document.getElementById("setThemeToggle");
const setSoundRow = document.getElementById("setSoundRow");
const setSoundSub = document.getElementById("setSoundSub");
const setSoundToggle = document.getElementById("setSoundToggle");
const setTextSizeSeg = document.getElementById("setTextSizeSeg");
const setTransRow = document.getElementById("setTransRow");
const setTransSub = document.getElementById("setTransSub");
const setTransToggle = document.getElementById("setTransToggle");
const setLangSelect = document.getElementById("setLangSelect");
const setEditProfileBtn = document.getElementById("setEditProfileBtn");
const setChangePassBtn = document.getElementById("setChangePassBtn");
const setInstallBtn = document.getElementById("setInstallBtn");
const setAdminBtn = document.getElementById("setAdminBtn");
const setShowTermsBtn = document.getElementById("setShowTermsBtn");
const setClearChatBtn = document.getElementById("setClearChatBtn");

if (setLangSelect && !setLangSelect.options.length) {
  for (const [code, label] of LANG_LIST) {
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = label;
    setLangSelect.appendChild(opt);
  }
}

// Paint Settings row icons with the exact same PFP glossBg / NAME_COLORS logic.
if (settingsPage) {
  const iconColors = {
    setThemeRow: NAME_COLORS[1],       // warm orange
    setSoundRow: NAME_COLORS[0],       // coral red
    setTransRow: NAME_COLORS[2],       // purple
    setLangRow: NAME_COLORS[5],        // sky blue
    setEditProfileBtn: NAME_COLORS[5], // sky blue
    setChangePassBtn: "#8b95a5",       // slate
    setInstallBtn: NAME_COLORS[3],     // green
    setAdminBtn: NAME_COLORS[7],       // gold
    setShowTermsBtn: NAME_COLORS[6],   // rose pink
    setClearChatBtn: "#e5484d"         // danger red
  };
  for (const row of settingsPage.querySelectorAll(".setRow")) {
    const ico = row.querySelector(".setIco");
    if (!ico) continue;
    const hex = (row.id && iconColors[row.id])
      ? iconColors[row.id]
      : (row.querySelector("#setTextSizeSeg") ? NAME_COLORS[4] : nameColor((row.querySelector(".setRowTitle") || {}).textContent || ""));
    ico.style.background = glossBg(hex);
  }
}

var settingsReady = false;
function syncSettingsPage() {
  if (!settingsReady || !settingsPage) return;
  const name = myName || savedNick || "";
  if (setUserName) setUserName.textContent = name || "Guest";
  if (setUserSub) setUserSub.textContent = name ? "Tap to edit profile & photo" : "Set a username and photo";
  if (setAvatar) {
    const url = name ? pfpFor(name) : "";
    setAvatar.textContent = "";
    setAvatar.style.background = "";
    if (url) {
      const img = document.createElement("img");
      img.className = "avImg";
      img.alt = "";
      img.src = url;
      img.addEventListener("error", () => {
        img.remove();
        setAvatar.textContent = senderInitial(name) || "?";
        setAvatar.style.background = name ? avatarBg(name) : "";
      }, { once: true });
      setAvatar.appendChild(img);
    } else {
      setAvatar.textContent = senderInitial(name) || "?";
      setAvatar.style.background = name ? avatarBg(name) : "";
    }
  }
  const dark = effectiveDark();
  if (setThemeToggle) setThemeToggle.classList.toggle("on", dark);
  if (setThemeSub) setThemeSub.textContent = dark ? "Dark" : "Light";
  const setThemeIcoSvg = document.querySelector("#setThemeIco svg");
  if (setThemeIcoSvg) setThemeIcoSvg.innerHTML = dark ? MOON_SVG_PATHS : SUN_SVG_PATHS;
  if (setSoundToggle) setSoundToggle.classList.toggle("on", soundOn);
  if (setSoundSub) setSoundSub.textContent = soundOn ? (notifyOn ? "Sound & notifications on" : "Sound on") : "Off";
  if (setTextSizeSeg) {
    for (const b of setTextSizeSeg.querySelectorAll("button")) {
      b.classList.toggle("active", b.dataset.size === textSize);
    }
  }
  if (setTransToggle) setTransToggle.classList.toggle("on", translateOn);
  if (setTransSub) setTransSub.textContent = translateOn ? "On" : "Off";
  if (setLangSelect) setLangSelect.value = translateLang;
  if (setChangePassBtn) setChangePassBtn.classList.toggle("hide", !myName);
  if (setAdminBtn) setAdminBtn.classList.toggle("hide", !isAdmin());
}

const _overlayAnimTimers = new WeakMap();
const _overlayAnimClasses = ["pageEntering", "pageExiting", "pageInRight", "pageInLeft", "pageOutRight", "pageOutLeft"];
function isOverlayActive(el) {
  return !!(el && !el.classList.contains("hide") && !el.classList.contains("pageExiting"));
}
function clearOverlayAnim(el) {
  if (!el) return;
  const tid = _overlayAnimTimers.get(el);
  if (tid) { clearTimeout(tid); _overlayAnimTimers.delete(el); }
  el.classList.remove(..._overlayAnimClasses);
}
function showOverlayAnimated(el, dir) {
  if (!el) return;
  clearOverlayAnim(el);
  el.classList.remove("hide");
  void el.offsetWidth;
  el.classList.add("pageEntering", dir === "left" ? "pageInLeft" : "pageInRight");
  const tid = setTimeout(() => {
    _overlayAnimTimers.delete(el);
    el.classList.remove("pageEntering", "pageInRight", "pageInLeft");
  }, 240);
  _overlayAnimTimers.set(el, tid);
}
function hideOverlayAnimated(el, dir, instant) {
  if (!el || el.classList.contains("hide")) return;
  clearOverlayAnim(el);
  if (instant) {
    el.classList.add("hide");
    return;
  }
  el.classList.add("pageExiting", dir === "left" ? "pageOutLeft" : "pageOutRight");
  const tid = setTimeout(() => {
    _overlayAnimTimers.delete(el);
    el.classList.remove(..._overlayAnimClasses);
    el.classList.add("hide");
  }, 190);
  _overlayAnimTimers.set(el, tid);
}
let _peopleRevealTimer = 0;
function revealPeopleFromLeft() {
  if (!peopleScreen || isDesk() || !peopleOpen) return;
  if (_peopleRevealTimer) { clearTimeout(_peopleRevealTimer); _peopleRevealTimer = 0; }
  peopleScreen.classList.remove("bmRevealLeft");
  void peopleScreen.offsetWidth;
  peopleScreen.classList.add("bmRevealLeft");
  _peopleRevealTimer = setTimeout(() => {
    _peopleRevealTimer = 0;
    peopleScreen.classList.remove("bmRevealLeft");
  }, 240);
}

function openSettingsPage(opts) {
  if (!settingsPage) return;
  const o = (opts && typeof opts === "object") ? opts : {};
  const fromProfile = isOverlayActive(profilePage);
  const alreadyOpen = isOverlayActive(settingsPage);
  const dir = o.dir || (fromProfile ? "left" : "right");
  if (fromProfile && typeof closeProfilePage === "function") {
    closeProfilePage(true, { dir: dir === "left" ? "right" : "left" });
  }
  if (typeof closeMsgSearch === "function") closeMsgSearch();
  menuPop.classList.add("hide");
  translatePop.classList.add("hide");
  textSizePop.classList.add("hide");
  syncSettingsPage();
  if (!alreadyOpen) {
    showOverlayAnimated(settingsPage, dir);
  }
  appHost.classList.add("settingsOpen");
  const sc = document.getElementById("settingsScroll");
  if (sc) sc.scrollTop = 0;
  syncBottomMenu();
}

function closeSettingsPage(opts) {
  if (!settingsPage) return;
  const o = (opts && typeof opts === "object") ? opts : {};
  const wasActive = isOverlayActive(settingsPage);
  hideOverlayAnimated(settingsPage, o.dir || "right", !!o.instant);
  appHost.classList.remove("settingsOpen");
  if (wasActive && !o.instant && !o.silent && (o.dir || "right") === "right") {
    revealPeopleFromLeft();
  }
  if (!o.silent) syncBottomMenu();
}

if (settingsItem) {
  settingsItem.addEventListener("click", (e) => {
    e.stopPropagation();
    openSettingsPage();
  });
}
if (settingsBackBtn) {
  settingsBackBtn.addEventListener("click", () => closeSettingsPage());
}
if (setProfileCard) {
  setProfileCard.addEventListener("click", () => {
    if (typeof openProfilePage === "function") openProfilePage();
    else nickItem.click();
  });
}
if (setEditProfileBtn) {
  setEditProfileBtn.addEventListener("click", () => nickItem.click());
}
if (setThemeToggle) {
  setThemeToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    themeItem.click();
  });
}
if (setThemeRow) {
  setThemeRow.addEventListener("click", () => themeItem.click());
}
if (setSoundToggle) {
  setSoundToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    soundItem.click();
  });
}
if (setSoundRow) {
  setSoundRow.addEventListener("click", () => soundItem.click());
}
if (setTextSizeSeg) {
  setTextSizeSeg.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => {
      textSize = b.dataset.size;
      lsSet(textSizeKey, textSize);
      applyTextSize();
    });
  });
}
const toggleTranslateFromSettings = () => {
  translateOn = !translateOn;
  lsSet(translateKey, translateOn ? "on" : "off");
  renderTpopToggle();
  if (translateOn) retranslateAll();
  else restoreAllOriginal();
};
if (setTransToggle) {
  setTransToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleTranslateFromSettings();
  });
}
if (setTransRow) {
  setTransRow.addEventListener("click", () => toggleTranslateFromSettings());
}
if (setLangSelect) {
  setLangSelect.addEventListener("change", () => {
    translateLang = setLangSelect.value || "en";
    lsSet(langKey, translateLang);
    renderTpopGrid();
    if (translateOn) retranslateAll();
  });
}
if (setChangePassBtn && changePassBtn) {
  setChangePassBtn.addEventListener("click", () => changePassBtn.click());
}
if (setInstallBtn && installItem) {
  setInstallBtn.addEventListener("click", () => installItem.click());
}
if (setAdminBtn && adminItem) {
  setAdminBtn.addEventListener("click", () => adminItem.click());
}
if (setShowTermsBtn) {
  setShowTermsBtn.addEventListener("click", () => openTermsModal(true));
}
if (setClearChatBtn && clearItem) {
  setClearChatBtn.addEventListener("click", () => clearItem.click());
}
if (nickOkBtn) {
  nickOkBtn.addEventListener("click", () => {
    setTimeout(() => {
      syncSettingsPage();
      if (typeof syncProfilePage === "function") syncProfilePage();
    }, 350);
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!tacModal.classList.contains("hide") && tacModal.classList.contains("viewOnly")) {
    tacModal.classList.add("hide");
    tacModal.classList.remove("viewOnly");
    return;
  }
  const anyModalOpen = !!document.querySelector(".modal:not(.hide)");
  if (anyModalOpen) return;
  if (profilePage && !profilePage.classList.contains("hide")) {
    closeProfilePage();
    return;
  }
  if (settingsPage && !settingsPage.classList.contains("hide")) {
    closeSettingsPage();
  }
});

/* ---------- Telegram-style profile page ---------- */
const PROFILE_META_LS_KEY = "tgProfiles_" + (window.generatorName || "chat");
let profileMap = (() => {
  try {
    const raw = lsGet(PROFILE_META_LS_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" ? p : {};
  } catch (e) { return {}; }
})();
function saveProfileMap() {
  try { lsSet(PROFILE_META_LS_KEY, JSON.stringify(profileMap)); } catch (e) {}
}
function getProfileMeta(name) {
  const n = String(name || "").trim();
  if (!n) return { bio: "", color: "" };
  if (profileMap[n] && typeof profileMap[n] === "object") {
    return { bio: String(profileMap[n].bio || ""), color: String(profileMap[n].color || "") };
  }
  const low = n.toLowerCase();
  for (const k of Object.keys(profileMap)) {
    if (k.toLowerCase() === low && profileMap[k] && typeof profileMap[k] === "object") {
      return { bio: String(profileMap[k].bio || ""), color: String(profileMap[k].color || "") };
    }
  }
  return { bio: "", color: "" };
}
function setProfileLocal(name, bio, color) {
  const n = String(name || "").trim();
  if (!n) return;
  const b = String(bio || "").trim().slice(0, 140);
  const c = String(color || "").trim().toLowerCase();
  if (!b && !c) delete profileMap[n];
  else profileMap[n] = { bio: b, color: c };
  saveProfileMap();
  if (typeof syncProfilePage === "function") syncProfilePage();
}
function mergeProfilesRemote(obj) {
  if (!obj || typeof obj !== "object") return;
  profileMap = {};
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (k && v && typeof v === "object") {
      profileMap[k] = { bio: String(v.bio || "").slice(0, 140), color: String(v.color || "") };
    }
  }
  saveProfileMap();
  if (typeof syncProfilePage === "function") syncProfilePage();
}

const profilePage = document.getElementById("profilePage");
const profBackBtn = document.getElementById("profBackBtn");
const profHeadTitle = document.getElementById("profHeadTitle");
const profEditBtn = document.getElementById("profEditBtn");
const profShareBtn = document.getElementById("profShareBtn");
const profScroll = document.getElementById("profScroll");
const profHero = document.getElementById("profHero");
const profAvatar = document.getElementById("profAvatar");
const profOnlineDot = document.getElementById("profOnlineDot");
const profPhotoBtn = document.getElementById("profPhotoBtn");
const profPhotoInput = document.getElementById("profPhotoInput");
const profNameEl = document.getElementById("profName");
const profBadgeEl = document.getElementById("profBadge");
const profStatusEl = document.getElementById("profStatus");
const profActionsEl = document.getElementById("profActions");
const profHandleRow = document.getElementById("profHandleRow");
const profHandleVal = document.getElementById("profHandleVal");
const profBioRow = document.getElementById("profBioRow");
const profBioVal = document.getElementById("profBioVal");
const profBioEditToggle = document.getElementById("profBioEditToggle");
const profBioEditor = document.getElementById("profBioEditor");
const profBioInput = document.getElementById("profBioInput");
const profBioCount = document.getElementById("profBioCount");
const profBioCancelBtn = document.getElementById("profBioCancelBtn");
const profBioSaveBtn = document.getElementById("profBioSaveBtn");
const profRoleVal = document.getElementById("profRoleVal");
const profStatsSub = document.getElementById("profStatsSub");
const profColorCard = document.getElementById("profColorCard");
const profSwatches = document.getElementById("profSwatches");
const profAccountCard = document.getElementById("profAccountCard");
const profEditAccountBtn = document.getElementById("profEditAccountBtn");
const profChangePassBtn = document.getElementById("profChangePassBtn");
const profOpenSettingsBtn = document.getElementById("profOpenSettingsBtn");
const profAdminBtn = document.getElementById("profAdminBtn");
const profTabsEl = document.getElementById("profTabs");
const profTabMembers = document.getElementById("profTabMembers");
const profTabMsgs = document.getElementById("profTabMsgs");
const profCountMembers = document.getElementById("profCountMembers");
const profCountMedia = document.getElementById("profCountMedia");
const profCountVoice = document.getElementById("profCountVoice");
const profCountLinks = document.getElementById("profCountLinks");
const profCountMsgs = document.getElementById("profCountMsgs");
const profMediaBody = document.getElementById("profMediaBody");

let profileTarget = "";
let profileReturnTarget = "";
let profileActiveTab = "media";
let profileContentReqId = 0;
let profileContentState = { target: "", loading: false, members: [], media: [], voice: [], links: [], messages: [], totalCount: 0, firstTs: 0 };
let profilePhotoBusy = false;

function isProfileRoomTarget(name) {
  return String(name || "") === "__room__";
}
function isProfileOwnTarget(name) {
  if (isProfileRoomTarget(name)) return false;
  const me = (myName || savedNick || "").trim();
  const target = String(name || "").trim();
  if (!target) return true;
  return !!me && me.toLowerCase() === target.toLowerCase();
}
function isSafeProfileUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("/")) return s;
  try {
    const u = new URL(s);
    if (u.protocol === "https:" || u.protocol === "http:") return u.href;
  } catch (e) {}
  return "";
}
function copyProfileText(text, label) {
  const str = String(text || "");
  if (!str) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(str).then(() => toast(label || "Copied")).catch(() => toast("Couldn't copy"));
  } else {
    toast(label || str);
  }
}
function defaultProfileColorFor(name) {
  if (isNsfwBotName(name)) return "violet";
  const palette = ["blue", "violet", "coral", "emerald", "amber", "rose", "cyan"];
  const s = String(name || "g");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return palette[Math.abs(h) % palette.length];
}
function setProfileBioEditorOpen(open) {
  if (!profBioEditor || !profBioInput) return;
  profBioEditor.classList.toggle("hide", !open);
  if (open) {
    const meta = getProfileMeta(profileTarget);
    profBioInput.value = meta.bio || "";
    if (profBioCount) profBioCount.textContent = profBioInput.value.length + " / 140";
    profBioInput.focus();
  }
}
function buildProfActionTile(label, svgMarkup, onClick, extraCls) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "profActionTile" + (extraCls ? " " + extraCls : "");
  const ico = document.createElement("span");
  ico.innerHTML = svgMarkup;
  ico.setAttribute("aria-hidden", "true");
  const txt = document.createElement("span");
  txt.textContent = label;
  btn.appendChild(ico);
  btn.appendChild(txt);
  btn.addEventListener("click", onClick);
  return btn;
}
function syncProfileActions(name, own, roomMode) {
  if (!profActionsEl) return;
  profActionsEl.textContent = "";
  const tiles = [];
  if (roomMode) {
    tiles.push(buildProfActionTile(
      "Search",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.8" cy="10.8" r="6.8"/><path d="M15.7 15.7L20.5 20.5"/></svg>',
      () => {
        closeProfilePage();
        if (convo.mode !== "room") showRoom();
        setTimeout(() => { if (typeof openMsgSearch === "function") openMsgSearch(); }, 40);
      }
    ));
    tiles.push(buildProfActionTile(
      soundOn ? "Mute" : "Unmute",
      soundOn
        ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8.5a6 6 0 0 0-12 0c0 6.5-2.8 8.5-2.8 8.5h17.6S18 15 18 8.5z"/><path d="M13.8 20.5a2 2 0 0 1-3.6 0"/></svg>'
        : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8.5a6 6 0 0 0-9.3-5M6.3 6.3A6 6 0 0 0 6 8.5c0 6.5-2.8 8.5-2.8 8.5h13.5"/><path d="M13.8 20.5a2 2 0 0 1-3.6 0"/><path d="M3 3l18 18"/></svg>',
      () => {
        if (soundItem) soundItem.click();
        syncProfilePage();
      }
    ));
    tiles.push(buildProfActionTile(
      "Share",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
      () => copyProfileText(window.location.href, "Group link copied")
    ));
    if (isAdmin()) {
      tiles.push(buildProfActionTile(
        "Admin",
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21.5s7.5-3.3 7.5-9.5V5.2L12 2.5 4.5 5.2V12c0 6.2 7.5 9.5 7.5 9.5z"/><path d="M9.2 12l2 2 3.8-4"/></svg>',
        () => { if (typeof openAdminPanel === "function") openAdminPanel(); }
      ));
    }
  } else if (own) {
    tiles.push(buildProfActionTile(
      "Photo",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3"/></svg>',
      () => { if (!myName) { if (nickItem) nickItem.click(); return; } if (profPhotoInput && !profilePhotoBusy) profPhotoInput.click(); }
    ));
    tiles.push(buildProfActionTile(
      "Edit Bio",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>',
      () => {
        if (!myName) { toast("Set a username first to add a bio"); if (nickItem) nickItem.click(); return; }
        setProfileBioEditorOpen(profBioEditor && profBioEditor.classList.contains("hide"));
      }
    ));
    tiles.push(buildProfActionTile(
      "Copy @",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/></svg>',
      () => copyProfileText("@" + (name || "guest"), "Copied @" + (name || "guest"))
    ));
    tiles.push(buildProfActionTile(
      "Settings",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
      () => openSettingsPage()
    ));
  } else {
    if (canDm(name)) {
      tiles.push(buildProfActionTile(
        "Message",
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 1 1 21 11.5z"/></svg>',
        () => {
          closeProfilePage();
          openDm(name);
        }
      ));
    }
    tiles.push(buildProfActionTile(
      "Mention",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/></svg>',
      () => {
        closeProfilePage();
        if (convo.mode !== "room" && !(convo.mode === "dm" && convo.peer === name)) {
          showRoom();
        }
        setTimeout(() => {
          insertMentionIntoInput(name);
          if (msgInput) msgInput.focus();
        }, 60);
      }
    ));
    tiles.push(buildProfActionTile(
      "Copy @",
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
      () => copyProfileText("@" + name, "Copied @" + name)
    ));
    if (isAdmin() && name !== "admin") {
      const isVer = verifiedSet.has(name);
      tiles.push(buildProfActionTile(
        isVer ? "Unverify" : "Verify",
        VERIFY_SVG.replace('width="17" height="17"', 'width="20" height="20"'),
        async () => {
          if (!socket || socket.readyState !== 1) return;
          try {
            const fn = isVer ? socket.rpc.unverifyUser : socket.rpc.verifyUser;
            const r = await fn.call(socket, JSON.stringify({ name }));
            if (r === "ok" || r === "already") {
              if (isVer) verifiedSet.delete(name); else verifiedSet.add(name);
              refreshVerifiedUI();
              syncProfilePage();
              toast(isVer ? "Removed verification" : "Verified " + name);
            }
          } catch (e) {}
        }
      ));
    }
    if ((isAdmin() || (verifiedSet.has(myName) && canModerateTarget(name))) && name !== "admin") {
      const isBan = bannedNames.has(name);
      if (!isBan) {
        tiles.push(buildProfActionTile(
          "Kick",
          KICK_SVG.replace('width="16" height="16"', 'width="20" height="20"'),
          async () => {
            await kickPerson(name);
          }
        ));
      }
      tiles.push(buildProfActionTile(
        isBan ? "Unban" : "Ban",
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
        async () => {
          if (!socket || socket.readyState !== 1) return;
          try {
            const fn = isBan ? socket.rpc.unbanUser : socket.rpc.banUser;
            const r = await fn.call(socket, JSON.stringify({ name }));
            if (r === "ok" || r === "already banned") {
              if (isBan) {
                bannedNames.delete(name);
              } else {
                bannedNames.add(name);
                fakeUsers.delete(name);
                applyRename(name, "Deleted Account", "");
              }
              syncProfilePage();
              toast(isBan ? "Unbanned " + name : "Banned " + name);
            }
          } catch (e) {}
        },
        isBan ? "" : "danger"
      ));
    }
  }
  profActionsEl.dataset.cols = String(Math.min(5, Math.max(2, tiles.length)));
  for (const t of tiles) profActionsEl.appendChild(t);
}
function syncProfilePage() {
  if (!profilePage || profilePage.classList.contains("hide")) return;
  const roomMode = isProfileRoomTarget(profileTarget);
  const own = isProfileOwnTarget(profileTarget);
  const name = roomMode ? (roomTitleText || "Chat Room") : (own ? (myName || savedNick || "") : profileTarget);
  const displayName = name || "Guest";
  const meta = roomMode ? { bio: "", color: "blue" } : getProfileMeta(name);
  const effectiveColor = meta.color || defaultProfileColorFor(displayName);

  profilePage.classList.toggle("otherUser", !own);
  if (profHero) profHero.dataset.color = effectiveColor;
  if (profHeadTitle) profHeadTitle.textContent = displayName;
  if (profNameEl) profNameEl.textContent = displayName;
  if (profTabMembers) profTabMembers.classList.toggle("hide", !roomMode);
  if (profTabMsgs) profTabMsgs.classList.toggle("hide", roomMode);
  if (profTabsEl) profTabsEl.classList.toggle("isRoom", roomMode);
  if (profEditBtn) profEditBtn.classList.toggle("hide", !(own || (roomMode && isAdmin())));
  if (profPhotoBtn) profPhotoBtn.classList.toggle("hide", !(own || (roomMode && isAdmin())));
  if (profBioEditToggle) profBioEditToggle.classList.toggle("hide", !own);
  if (profColorCard) profColorCard.classList.toggle("hide", !own || !myName);
  if (profAccountCard) profAccountCard.classList.toggle("hide", !own);
  if (profChangePassBtn) profChangePassBtn.classList.toggle("hide", !own || !myName);
  if (profAdminBtn) profAdminBtn.classList.toggle("hide", !own || !isAdmin());

  const handleLbl = profHandleRow && profHandleRow.querySelector(".profRowLbl");
  const bioLbl = profBioRow && profBioRow.querySelector(".profRowLbl");
  if (roomMode) {
    if (profHandleVal) profHandleVal.textContent = window.location.host + window.location.pathname;
    if (handleLbl) handleLbl.textContent = "Group invite link";
  } else {
    if (profHandleVal) profHandleVal.textContent = "@" + displayName.replace(/\s+/g, "_");
    if (handleLbl) handleLbl.textContent = "Username";
  }

  // Avatar
  if (profAvatar) {
    const url = roomMode ? (currentIconUrl || "") : (name ? pfpFor(name) : "");
    const key = (roomMode ? "__room__|" : "") + displayName + "|" + (url || "");
    if (profAvatar.dataset.k !== key) {
      profAvatar.dataset.k = key;
      profAvatar.textContent = "";
      profAvatar.style.background = "";
      profAvatar.classList.remove("hasGhost");
      if (!roomMode && isDeletedName(name)) {
        profAvatar.style.background = avatarBg(name);
        paintGhost(profAvatar);
      } else if (!roomMode && isNsfwBotName(name)) {
        profAvatar.style.background = avatarBg(name);
        paintNsfwBot(profAvatar);
      } else if (url) {
        const img = document.createElement("img");
        img.className = "avImg";
        img.alt = displayName;
        img.referrerPolicy = "no-referrer";
        img.src = url;
        img.addEventListener("error", () => {
          img.remove();
          profAvatar.textContent = senderInitial(displayName) || "C";
          profAvatar.style.background = roomMode ? "" : (name ? avatarBg(name) : "");
        }, { once: true });
        profAvatar.appendChild(img);
      } else {
        profAvatar.textContent = senderInitial(displayName) || (roomMode ? "C" : "?");
        profAvatar.style.background = roomMode ? "" : (name ? avatarBg(name) : "");
      }
    }
  }

  // Badge
  if (profBadgeEl) {
    const btype = roomMode ? "" : (name === "admin" ? "admin" : (isNsfwBotName(name) ? "bot" : (name && verifiedSet.has(name) ? "verified" : "")));
    if (profBadgeEl.dataset.b !== btype) {
      profBadgeEl.dataset.b = btype;
      profBadgeEl.textContent = "";
      if (btype === "admin") profBadgeEl.appendChild(adminBadgeEl());
      else if (btype === "bot") profBadgeEl.appendChild(botBadgeEl());
      else if (btype === "verified") profBadgeEl.appendChild(verifiedBadgeEl());
    }
  }

  // Status & role
  if (roomMode) {
    const onCount = onlineCount || (onlineNames ? onlineNames.size : 0);
    if (profOnlineDot) profOnlineDot.classList.add("hide");
    if (profStatusEl) profStatusEl.textContent = onCount + " online · Public group";
    const pinnedTxt = (pinnedMsg && (pinnedMsg.text || pinnedMsg.caption)) ? String(pinnedMsg.text || pinnedMsg.caption).trim() : "";
    if (profBioRow) profBioRow.classList.toggle("hide", !pinnedTxt);
    if (bioLbl) bioLbl.textContent = "Pinned message";
    if (profBioVal) {
      profBioVal.textContent = pinnedTxt;
      profBioVal.classList.remove("empty");
    }
    if (profRoleVal) profRoleVal.textContent = "Public group chat";
  } else {
    const isBot = isNsfwBotName(name);
    const isOnline = isBot || (!!name && (own ? (!!socket && socket.readyState === 1 && !!myName) : onlineNames.has(name)));
    const isBanned = !isBot && !!name && bannedNames.has(name);
    if (profOnlineDot) profOnlineDot.classList.toggle("hide", own || !isOnline || isBanned);
    if (profStatusEl) {
      if (isBot) profStatusEl.textContent = "Automated moderation bot · Always active";
      else if (isBanned) profStatusEl.textContent = "Account banned";
      else if (isOnline) profStatusEl.textContent = "online";
      else if (own && !myName) profStatusEl.textContent = "Tap Edit to create your profile";
      else profStatusEl.textContent = "last seen recently";
    }
    if (bioLbl) bioLbl.textContent = "Bio";
    const effBio = isBot ? "Automatically detects and removes NSFW media and bans offending accounts." : meta.bio;
    if (profBioVal) {
      if (effBio) {
        profBioVal.textContent = effBio;
        profBioVal.classList.remove("empty");
      } else {
        profBioVal.textContent = own ? "Add a few words about yourself" : "No bio added yet";
        profBioVal.classList.add("empty");
      }
    }
    if (profBioRow) {
      profBioRow.classList.toggle("hide", !own && !effBio);
    }
    if (profRoleVal) {
      if (isBot) profRoleVal.textContent = "System Moderation Bot";
      else if (isBanned) profRoleVal.textContent = "Banned account";
      else if (name === "admin") profRoleVal.textContent = "Administrator";
      else if (name && verifiedSet.has(name)) profRoleVal.textContent = "Verified member";
      else profRoleVal.textContent = name ? "Community member" : "Guest";
    }
  }

  // Color swatches active indicator
  if (profSwatches) {
    for (const sw of profSwatches.querySelectorAll(".profSwatch")) {
      sw.classList.toggle("active", (sw.dataset.color || "") === (meta.color || ""));
    }
  }

  syncProfileActions(name, own, roomMode);
  renderProfileStats();
}

function renderProfileStats() {
  if (!profStatsSub) return;
  const st = profileContentState;
  if (st.loading) {
    profStatsSub.textContent = "Loading activity…";
    return;
  }
  const parts = [];
  if (isProfileRoomTarget(profileTarget)) {
    parts.push((st.members ? st.members.length : 0) + " active members");
    parts.push(st.media.length + (st.media.length === 1 ? " photo" : " photos"));
    if (st.links.length) parts.push(st.links.length + (st.links.length === 1 ? " link" : " links"));
  } else {
    parts.push(st.totalCount + (st.totalCount === 1 ? " message" : " messages"));
    if (st.media.length) parts.push(st.media.length + (st.media.length === 1 ? " photo" : " photos"));
    if (st.firstTs) {
      const d = new Date(st.firstTs);
      if (!isNaN(d.getTime())) {
        parts.push("Active since " + d.toLocaleDateString(undefined, { month: "short", year: "numeric" }));
      }
    }
  }
  profStatsSub.textContent = parts.join(" · ");
}

function renderProfileContentTab() {
  if (!profMediaBody) return;
  const st = profileContentState;
  if (profCountMembers) profCountMembers.textContent = String((st.members || []).length);
  if (profCountMedia) profCountMedia.textContent = String(st.media.length);
  if (profCountVoice) profCountVoice.textContent = String(st.voice.length);
  if (profCountLinks) profCountLinks.textContent = String(st.links.length);
  if (profCountMsgs) profCountMsgs.textContent = String(st.messages.length);

  if (profTabsEl) {
    for (const b of profTabsEl.querySelectorAll(".profTab")) {
      const act = b.dataset.tab === profileActiveTab;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", act ? "true" : "false");
    }
  }

  profMediaBody.textContent = "";
  if (st.loading) {
    profMediaBody.appendChild(el("div", "profEmpty", "Loading shared content…"));
    return;
  }

  if (profileActiveTab === "members") {
    const members = st.members || [];
    if (!members.length) {
      profMediaBody.appendChild(el("div", "profEmpty", "No active members yet."));
      return;
    }
    const list = el("div", "profList");
    for (const m of members) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "profListItem";
      const av = el("div", "profMemberAv");
      const url = pfpFor(m.name);
      if (isDeletedName(m.name)) {
        av.style.background = avatarBg(m.name);
        paintGhost(av);
      } else if (isNsfwBotName(m.name)) {
        av.style.background = avatarBg(m.name);
        paintNsfwBot(av);
      } else if (url) {
        const im = document.createElement("img");
        im.className = "avImg";
        im.alt = m.name;
        im.referrerPolicy = "no-referrer";
        im.src = url;
        im.addEventListener("error", () => {
          im.remove();
          av.textContent = senderInitial(m.name) || "?";
          av.style.background = avatarBg(m.name);
        }, { once: true });
        av.appendChild(im);
      } else {
        av.textContent = senderInitial(m.name) || "?";
        av.style.background = avatarBg(m.name);
      }
      if (m.online) av.appendChild(el("span", "profMemberDot"));
      const body = el("div", "profListBody");
      const top = el("div", "profListTop");
      const nw = el("span", "profMemberNameWrap");
      nw.appendChild(el("span", "profListTitle", m.name));
      if (m.name === "admin") nw.appendChild(adminBadgeEl());
      else if (isNsfwBotName(m.name)) nw.appendChild(botBadgeEl());
      else if (verifiedSet.has(m.name)) nw.appendChild(verifiedBadgeEl());
      top.appendChild(nw);
      top.appendChild(el("div", "profListDate", m.online ? "online" : "recent"));
      body.appendChild(top);
      const mBio = getProfileMeta(m.name).bio;
      body.appendChild(el("div", "profListSub", mBio || (m.name === "admin" ? "Administrator" : (verifiedSet.has(m.name) ? "Verified member" : "Member"))));
      btn.appendChild(av);
      btn.appendChild(body);
      btn.addEventListener("click", () => {
        openProfilePage(m.name, { returnTo: "__room__" });
      });
      list.appendChild(btn);
    }
    profMediaBody.appendChild(list);
    return;
  }

  if (profileActiveTab === "media") {
    if (!st.media.length) {
      profMediaBody.appendChild(el("div", "profEmpty", "No photos shared yet."));
      return;
    }
    const grid = el("div", "profPhotoGrid");
    for (const item of st.media) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "profPhotoCell";
      cell.setAttribute("aria-label", item.caption || "Shared photo");
      const im = document.createElement("img");
      im.src = item.url;
      im.alt = item.caption || "Shared photo";
      im.loading = "lazy";
      im.referrerPolicy = "no-referrer";
      cell.appendChild(im);
      cell.addEventListener("click", () => openLightbox(item.url));
      grid.appendChild(cell);
    }
    profMediaBody.appendChild(grid);
    return;
  }

  if (profileActiveTab === "voice") {
    if (!st.voice.length) {
      profMediaBody.appendChild(el("div", "profEmpty", "No voice messages yet."));
      return;
    }
    const list = el("div", "profList");
    for (const item of st.voice) {
      const row = el("div", "profListItem");
      const ico = el("span", "profListIco");
      ico.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
      const body = el("div", "profListBody");
      const top = el("div", "profListTop");
      const durTxt = (item.from && isProfileRoomTarget(profileTarget) ? item.from + " · " : "") + (item.dur ? fmtDur(item.dur) : "Voice message");
      top.appendChild(el("div", "profListTitle", durTxt));
      top.appendChild(el("div", "profListDate", fmtSearchDate(item.ts)));
      body.appendChild(top);
      const au = document.createElement("audio");
      au.className = "profVoiceAudio";
      au.controls = true;
      au.preload = "none";
      au.src = item.url;
      body.appendChild(au);
      row.appendChild(ico);
      row.appendChild(body);
      list.appendChild(row);
    }
    profMediaBody.appendChild(list);
    return;
  }

  if (profileActiveTab === "links") {
    if (!st.links.length) {
      profMediaBody.appendChild(el("div", "profEmpty", "No shared links yet."));
      return;
    }
    const list = el("div", "profList");
    for (const item of st.links) {
      const a = document.createElement("a");
      a.className = "profListItem";
      a.href = item.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      const ico = el("span", "profListIco");
      ico.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
      const body = el("div", "profListBody");
      const top = el("div", "profListTop");
      top.appendChild(el("div", "profListTitle", item.host));
      top.appendChild(el("div", "profListDate", fmtSearchDate(item.ts)));
      body.appendChild(top);
      body.appendChild(el("div", "profListSub", item.snippet || item.href));
      a.appendChild(ico);
      a.appendChild(body);
      list.appendChild(a);
    }
    profMediaBody.appendChild(list);
    return;
  }

  // Messages tab
  if (!st.messages.length) {
    profMediaBody.appendChild(el("div", "profEmpty", "No messages found yet."));
    return;
  }
  const list = el("div", "profList");
  for (const item of st.messages) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "profListItem";
    const ico = el("span", "profListIco");
    ico.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 1 1 21 11.5z"/></svg>';
    const body = el("div", "profListBody");
    const top = el("div", "profListTop");
    top.appendChild(el("div", "profListTitle", item.source === "dm" ? "Private chat" : (roomTitleText || "Chat Room")));
    top.appendChild(el("div", "profListDate", fmtSearchDate(item.ts)));
    body.appendChild(top);
    body.appendChild(el("div", "profListSub", item.text));
    btn.appendChild(ico);
    btn.appendChild(body);
    btn.addEventListener("click", async () => {
      closeProfilePage();
      if (item.source === "room") {
        if (convo.mode !== "room" || peopleOpen) await showRoom();
        if (typeof jumpRoomToWindow === "function") {
          await jumpRoomToWindow({ ts: item.ts, id: item.id, from: item.from });
          const targetWrap = roomMessagesEl && roomMessagesEl.querySelector('.msg[data-ts="' + String(item.ts) + '"]');
          if (targetWrap) {
            targetWrap.scrollIntoView({ behavior: "instant", block: "center" });
            targetWrap.classList.add("msgSearchActive");
            setTimeout(() => targetWrap.classList.remove("msgSearchActive"), 1500);
          }
        }
      }
    });
    list.appendChild(btn);
  }
  profMediaBody.appendChild(list);
}

async function loadProfileContent(name) {
  const reqId = ++profileContentReqId;
  const target = String(name || "").trim();
  const roomMode = isProfileRoomTarget(target);
  profileContentState = { target, loading: true, members: [], media: [], voice: [], links: [], messages: [], totalCount: 0, firstTs: 0 };
  renderProfileStats();
  renderProfileContentTab();
  if (!target) {
    profileContentState.loading = false;
    renderProfileStats();
    renderProfileContentTab();
    return;
  }
  try {
    await sbReadyP;
    const q = roomMode
      ? (SB_URL + "/rest/v1/messages?select=id,ts,sender,type,text,url,dur&" + SB_ROOM_ONLY + "&order=ts.desc&limit=300")
      : (SB_URL + "/rest/v1/messages?select=id,ts,sender,type,text,url,dur&" + SB_ROOM_ONLY +
         "&sender=eq." + encodeURIComponent(target) + "&order=ts.desc&limit=250");
    const [rows, rawOnline] = await Promise.all([
      sbFetchRows(q),
      (roomMode && socket && socket.rpc && socket.rpc.getOnline)
        ? socket.rpc.getOnline("").catch(() => null)
        : Promise.resolve(null)
    ]);
    if (reqId !== profileContentReqId) return;
    if (roomMode && rawOnline) {
      try {
        const parsedOnline = JSON.parse(rawOnline);
        if (Array.isArray(parsedOnline)) {
          onlineNames = new Set(parsedOnline.filter((u) => u && u.online !== 0).map((u) => String(u.name || "")).filter(Boolean));
          if (typeof syncProfilePage === "function") syncProfilePage();
        }
      } catch (e) {}
    }
    const media = [];
    const voice = [];
    const links = [];
    const messages = [];
    const seenLinks = new Set();
    const memberMap = new Map();
    if (roomMode) {
      for (const n of onlineNames) {
        if (n && n.toLowerCase() !== "deleted account") memberMap.set(n.toLowerCase(), { name: n, online: true });
      }
      for (const n of verifiedSet) {
        if (n && n.toLowerCase() !== "deleted account" && !memberMap.has(n.toLowerCase())) {
          memberMap.set(n.toLowerCase(), { name: n, online: onlineNames.has(n) });
        }
      }
    }
    let firstTs = 0;
    const urlRx = /https?:\/\/[^\s<>()]+/gi;
    for (const r of (rows || [])) {
      const ts = Number(r.ts) || 0;
      if (ts && (!firstTs || ts < firstTs)) firstTs = ts;
      const sender = String(r.sender || "").trim();
      if (roomMode && sender && sender.toLowerCase() !== "deleted account" && !bannedNames.has(sender)) {
        const low = sender.toLowerCase();
        if (!memberMap.has(low)) memberMap.set(low, { name: sender, online: onlineNames.has(sender) });
      }
      const type = String(r.type || "");
      const safeUrl = isSafeProfileUrl(r.url);
      if (type === "img" && safeUrl) {
        media.push({ id: r.id, ts, url: safeUrl, caption: String(r.text || ""), from: sender });
      } else if (type === "voice" && safeUrl) {
        voice.push({ id: r.id, ts, url: safeUrl, dur: Number(r.dur) || 0, from: sender });
      }
      const txt = String(r.text || "").trim();
      if (txt && (type === "chat" || type === "img")) {
        if (!roomMode && messages.length < 60) {
          messages.push({ id: r.id, ts, from: target, text: txt, source: "room" });
        }
        const matches = txt.match(urlRx);
        if (matches) {
          for (const rawLink of matches) {
            const cleaned = rawLink.replace(/[.,!?;:)\]]+$/, "");
            const href = isSafeProfileUrl(cleaned);
            if (!href || seenLinks.has(href)) continue;
            seenLinks.add(href);
            let host = href;
            try { host = new URL(href).hostname.replace(/^www\./i, ""); } catch (e) {}
            links.push({ ts, href, host, snippet: txt });
          }
        }
      }
    }
    const members = [...memberMap.values()].sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.name === "admin") return -1;
      if (b.name === "admin") return 1;
      const av = verifiedSet.has(a.name) ? 1 : 0;
      const bv = verifiedSet.has(b.name) ? 1 : 0;
      if (av !== bv) return bv - av;
      return a.name.localeCompare(b.name);
    });
    profileContentState = {
      target,
      loading: false,
      members,
      media,
      voice,
      links,
      messages,
      totalCount: (rows || []).length,
      firstTs
    };
    renderProfileStats();
    renderProfileContentTab();
  } catch (e) {
    if (reqId !== profileContentReqId) return;
    profileContentState.loading = false;
    renderProfileStats();
    renderProfileContentTab();
  }
}

function openProfilePage(targetName, opts) {
  if (!profilePage) return;
  const o = (opts && typeof opts === "object") ? opts : {};
  const resolved = String(targetName || "").trim() || (myName || savedNick || "");
  const wasActive = isOverlayActive(profilePage);
  const fromSettings = isOverlayActive(settingsPage);
  const sameTarget = wasActive && profileTarget === resolved;
  profileTarget = resolved;
  profileReturnTarget = String(o.returnTo || "");
  const roomMode = isProfileRoomTarget(resolved);
  if (o.tab) profileActiveTab = o.tab;
  else if (roomMode) profileActiveTab = "members";
  else if (profileActiveTab === "members") profileActiveTab = "media";

  const dir = o.dir || "right";
  if (fromSettings) {
    closeSettingsPage({ dir: dir === "left" ? "right" : "left", silent: true });
  }
  if (typeof closeMsgSearch === "function") closeMsgSearch();
  menuPop.classList.add("hide");
  translatePop.classList.add("hide");
  textSizePop.classList.add("hide");
  setProfileBioEditorOpen(false);
  if (!sameTarget) {
    showOverlayAnimated(profilePage, dir);
  }
  profilePage.classList.remove("scrolled");
  appHost.classList.add("profileOpen");
  if (profScroll) profScroll.scrollTop = 0;
  syncProfilePage();
  syncBottomMenu();
  loadProfileContent(resolved);
}

function closeProfilePage(silent, opts) {
  if (!profilePage || profilePage.classList.contains("hide")) return;
  const o = (opts && typeof opts === "object") ? opts : {};
  if (!silent && profileReturnTarget) {
    const backTo = profileReturnTarget;
    profileReturnTarget = "";
    openProfilePage(backTo, { dir: "left" });
    return;
  }
  const wasActive = isOverlayActive(profilePage);
  profileReturnTarget = "";
  setProfileBioEditorOpen(false);
  hideOverlayAnimated(profilePage, o.dir || "right", !!o.instant);
  profilePage.classList.remove("scrolled");
  appHost.classList.remove("profileOpen");
  if (wasActive && !silent && !o.instant && (o.dir || "right") === "right") {
    revealPeopleFromLeft();
  }
  if (!silent) syncBottomMenu();
}

if (profBackBtn) profBackBtn.addEventListener("click", () => closeProfilePage());
if (profEditBtn) {
  profEditBtn.addEventListener("click", () => {
    if (isProfileRoomTarget(profileTarget)) {
      if (isAdmin() && titleEditBtn) titleEditBtn.click();
      return;
    }
    if (nickItem) nickItem.click();
  });
}
if (profShareBtn) {
  profShareBtn.addEventListener("click", () => {
    if (isProfileRoomTarget(profileTarget)) {
      copyProfileText(window.location.href, "Group link copied");
      return;
    }
    const own = isProfileOwnTarget(profileTarget);
    const name = own ? (myName || savedNick || "guest") : profileTarget;
    copyProfileText("@" + name.replace(/\s+/g, "_"), "Copied @" + name.replace(/\s+/g, "_"));
  });
}
if (profHandleRow) {
  profHandleRow.addEventListener("click", () => {
    if (isProfileRoomTarget(profileTarget)) {
      copyProfileText(window.location.href, "Group link copied");
      return;
    }
    const own = isProfileOwnTarget(profileTarget);
    const name = own ? (myName || savedNick || "guest") : profileTarget;
    copyProfileText("@" + name.replace(/\s+/g, "_"), "Copied @" + name.replace(/\s+/g, "_"));
  });
}
if (profScroll) {
  profScroll.addEventListener("scroll", () => {
    if (!profilePage) return;
    profilePage.classList.toggle("scrolled", profScroll.scrollTop > 130);
  }, { passive: true });
}
if (profAvatar) {
  const onProfAvTap = () => {
    const img = profAvatar.querySelector("img.avImg");
    const fallbackUrl = isProfileRoomTarget(profileTarget) ? currentIconUrl : pfpFor(profileTarget);
    const url = (img && img.src) ? img.src : fallbackUrl;
    if (url) {
      openLightbox(url, {
        title: isProfileRoomTarget(profileTarget)
          ? (roomTitleText || "Chat Room")
          : (isProfileOwnTarget(profileTarget) ? (myName || savedNick || "Profile") : profileTarget)
      });
    } else if (isProfileRoomTarget(profileTarget) && isAdmin() && iconBtn) {
      iconBtn.click();
    } else if (isProfileOwnTarget(profileTarget) && myName && profPhotoInput && !profilePhotoBusy) {
      profPhotoInput.click();
    }
  };
  profAvatar.addEventListener("click", onProfAvTap);
  profAvatar.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onProfAvTap(); }
  });
}
if (profPhotoBtn && profPhotoInput) {
  profPhotoBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (isProfileRoomTarget(profileTarget)) {
      if (isAdmin() && iconBtn) iconBtn.click();
      return;
    }
    if (!myName) { if (nickItem) nickItem.click(); return; }
    if (!profilePhotoBusy) profPhotoInput.click();
  });
  profPhotoInput.addEventListener("change", async () => {
    const file = profPhotoInput.files && profPhotoInput.files[0];
    profPhotoInput.value = "";
    if (!file || !myName) return;
    if (!/^image\//.test(file.type || "")) { toast("Please choose an image file"); return; }
    if (!socket || socket.readyState !== 1) { toast("Not connected"); return; }
    profilePhotoBusy = true;
    profPhotoBtn.classList.add("busy");
    toast("Uploading profile photo…");
    try {
      const blob = await resizeImage(file, 256, 0.85);
      const up = await root.uploadPlugin(blob);
      const url = String((up && up.url) || "");
      if (!up || up.error || !url) { toast("Upload failed"); return; }
      const payload = { name: myName, uid: myUid, pfp: url };
      if (needsPass(myName) && savedAdminPass) payload.password = savedAdminPass;
      const r = await socket.rpc.setName(JSON.stringify(payload));
      if (r === "ok") {
        setPfpLocal(myName, url);
        syncProfilePage();
        syncSettingsPage();
        syncBottomMenu();
        toast("Profile photo updated");
        if (typeof nsfwModeratePfp === "function") nsfwModeratePfp(myName, url, blob);
      } else {
        toast("Couldn't save photo");
      }
    } catch (e) {
      toast("Upload failed");
    } finally {
      profilePhotoBusy = false;
      profPhotoBtn.classList.remove("busy");
    }
  });
}
if (profBioEditToggle) {
  profBioEditToggle.addEventListener("click", () => {
    if (!myName) { toast("Set a username first"); if (nickItem) nickItem.click(); return; }
    setProfileBioEditorOpen(profBioEditor && profBioEditor.classList.contains("hide"));
  });
}
if (profBioInput) {
  profBioInput.addEventListener("input", () => {
    if (profBioCount) profBioCount.textContent = profBioInput.value.length + " / 140";
  });
}
if (profBioCancelBtn) {
  profBioCancelBtn.addEventListener("click", () => setProfileBioEditorOpen(false));
}
if (profBioSaveBtn) {
  profBioSaveBtn.addEventListener("click", async () => {
    if (!myName || !socket || socket.readyState !== 1 || !socket.rpc.setProfile) {
      toast("Connect with a username to save your bio");
      return;
    }
    const nextBio = String((profBioInput && profBioInput.value) || "").trim().slice(0, 140);
    profBioSaveBtn.disabled = true;
    try {
      const r = await socket.rpc.setProfile(JSON.stringify({ bio: nextBio }));
      if (r === "ok") {
        const cur = getProfileMeta(myName);
        setProfileLocal(myName, nextBio, cur.color);
        setProfileBioEditorOpen(false);
        toast(nextBio ? "Bio saved" : "Bio cleared");
      } else {
        toast("Couldn't save bio");
      }
    } catch (e) {
      toast("Couldn't save bio");
    } finally {
      profBioSaveBtn.disabled = false;
    }
  });
}
if (profSwatches) {
  profSwatches.addEventListener("click", async (e) => {
    const btn = e.target && e.target.closest ? e.target.closest(".profSwatch") : null;
    if (!btn || !myName || !socket || socket.readyState !== 1 || !socket.rpc.setProfile) return;
    const nextColor = String(btn.dataset.color || "");
    const cur = getProfileMeta(myName);
    setProfileLocal(myName, cur.bio, nextColor);
    try {
      const r = await socket.rpc.setProfile(JSON.stringify({ color: nextColor }));
      if (r === "ok") toast("Profile color updated");
    } catch (e) {}
  });
}
if (profEditAccountBtn) profEditAccountBtn.addEventListener("click", () => { if (nickItem) nickItem.click(); });
if (profChangePassBtn && changePassBtn) profChangePassBtn.addEventListener("click", () => changePassBtn.click());
if (profOpenSettingsBtn) profOpenSettingsBtn.addEventListener("click", () => openSettingsPage());
if (profAdminBtn && adminItem) profAdminBtn.addEventListener("click", () => adminItem.click());
if (profTabsEl) {
  profTabsEl.addEventListener("click", (e) => {
    const b = e.target && e.target.closest ? e.target.closest(".profTab") : null;
    if (!b || !b.dataset.tab) return;
    profileActiveTab = b.dataset.tab;
    renderProfileContentTab();
  });
}

/* ---------- floating 4-icon bottom menu ---------- */
const bottomMenu = document.getElementById("bottomMenu");
const bmChatsBtn = document.getElementById("bmChatsBtn");
const bmChatsBadge = document.getElementById("bmChatsBadge");
const bmSettingsBtn = document.getElementById("bmSettingsBtn");
const bmSearchBtn = document.getElementById("bmSearchBtn");
const bmProfileBtn = document.getElementById("bmProfileBtn");
const bmAvatar = document.getElementById("bmAvatar");

var bottomMenuReady = false;
function syncBottomMenu() {
  if (!bottomMenuReady || !bottomMenu) return;
  const settingsOn = isOverlayActive(settingsPage);
  const profileOn = isOverlayActive(profilePage);
  const profileOwn = profileOn && isProfileOwnTarget(profileTarget);
  const visible = profileOwn || (!profileOn && (settingsOn || isDesk() || peopleOpen));
  bottomMenu.classList.toggle("hide", !visible);
  appHost.classList.toggle("settingsOpen", settingsOn);
  appHost.classList.toggle("profileOpen", profileOwn);

  // Unread badge on Chats icon
  if (bmChatsBadge) {
    const total = roomUnreadTotal() + (dmAllowed() ? dmUnreadTotal() : 0);
    bmChatsBadge.textContent = total > 99 ? "99+" : String(total);
    bmChatsBadge.classList.toggle("hide", total <= 0);
  }

  // Own profile avatar on Profile icon
  if (bmAvatar) {
    const name = myName || savedNick || "";
    const url = name ? pfpFor(name) : "";
    const key = (name || "") + "|" + (url || "");
    if (bmAvatar.dataset.k !== key) {
      bmAvatar.dataset.k = key;
      bmAvatar.textContent = "";
      bmAvatar.style.background = "";
      if (url) {
        const img = document.createElement("img");
        img.className = "avImg";
        img.alt = "";
        img.src = url;
        img.addEventListener("error", () => {
          img.remove();
          bmAvatar.textContent = senderInitial(name) || "?";
          bmAvatar.style.background = name ? avatarBg(name) : "";
        }, { once: true });
        bmAvatar.appendChild(img);
      } else {
        bmAvatar.textContent = senderInitial(name) || "?";
        bmAvatar.style.background = name ? avatarBg(name) : "";
      }
    }
  }
  syncMenuProfileItem();

  // Active tab state (mutually exclusive): Chats (0) | Search (1) | Settings (2) | Profile (3)
  const profileActive = profileOwn || !!(nickModal && !nickModal.classList.contains("hide"));
  const searchActive = !settingsOn && !profileOn && !!(peopleSearchInput && (document.activeElement === peopleSearchInput || peopleSearchInput.value.trim()));
  const activeTab = profileActive ? "profile" : (settingsOn ? "settings" : (searchActive ? "search" : "chats"));
  if (bmChatsBtn) bmChatsBtn.classList.toggle("active", activeTab === "chats");
  if (bmSearchBtn) bmSearchBtn.classList.toggle("active", activeTab === "search");
  if (bmSettingsBtn) bmSettingsBtn.classList.toggle("active", activeTab === "settings");
  if (bmProfileBtn) bmProfileBtn.classList.toggle("active", activeTab === "profile");
}

if (bmChatsBtn) {
  bmChatsBtn.addEventListener("click", () => {
    const hadOverlay = isOverlayActive(profilePage) || isOverlayActive(settingsPage);
    if (!isDesk() && !peopleOpen) openPeople();
    if (isOverlayActive(profilePage)) closeProfilePage(true, { dir: "right" });
    if (isOverlayActive(settingsPage)) closeSettingsPage({ dir: "right", silent: true });
    if (hadOverlay) revealPeopleFromLeft();
    if (peopleSearchInput) {
      const hadVal = !!peopleSearchInput.value;
      peopleSearchInput.value = "";
      filterUserTyped = false;
      peopleSearchInput.readOnly = true;
      if (document.activeElement === peopleSearchInput) peopleSearchInput.blur();
      if (hadVal) renderPeopleList();
    }
    const activePane = peopleListEl && peopleListEl.querySelector('.peopleFolderPane[data-folder="' + activeFolder + '"]');
    if (activePane) activePane.scrollTo({ top: 0, behavior: "smooth" });
    syncBottomMenu();
  });
}

if (bmSearchBtn) {
  bmSearchBtn.addEventListener("click", () => {
    const hadOverlay = isOverlayActive(profilePage) || isOverlayActive(settingsPage);
    if (!isDesk() && !peopleOpen) openPeople();
    if (isOverlayActive(profilePage)) closeProfilePage(true, { dir: "right" });
    if (isOverlayActive(settingsPage)) closeSettingsPage({ dir: "right", silent: true });
    if (hadOverlay) revealPeopleFromLeft();
    const activePane = peopleListEl && peopleListEl.querySelector('.peopleFolderPane[data-folder="' + activeFolder + '"]');
    if (activePane) activePane.scrollTop = 0;
    if (peopleSearchInput) {
      peopleSearchInput.readOnly = false;
      filterUserTyped = true;
      peopleSearchInput.focus();
      if (peopleSearchInput.value) peopleSearchInput.select();
    }
    syncBottomMenu();
  });
}

if (bmSettingsBtn) {
  bmSettingsBtn.addEventListener("click", () => {
    openSettingsPage();
  });
}

if (bmProfileBtn) {
  bmProfileBtn.addEventListener("click", () => {
    openProfilePage();
  });
}

const menuProfileItem = document.getElementById("menuProfileItem");
const menuProfileAv = document.getElementById("menuProfileAv");
const menuProfileName = document.getElementById("menuProfileName");
const menuProfileBadge = document.getElementById("menuProfileBadge");

function syncMenuProfileItem() {
  if (!bottomMenuReady || !menuProfileItem) return;
  const name = myName || savedNick || "";
  if (menuProfileName) menuProfileName.textContent = name || "Guest";
  if (menuProfileAv) {
    const url = name ? pfpFor(name) : "";
    const key = (name || "") + "|" + (url || "");
    if (menuProfileAv.dataset.k !== key) {
      menuProfileAv.dataset.k = key;
      menuProfileAv.textContent = "";
      menuProfileAv.style.background = "";
      if (url) {
        const img = document.createElement("img");
        img.className = "avImg";
        img.alt = "";
        img.src = url;
        img.addEventListener("error", () => {
          img.remove();
          menuProfileAv.textContent = senderInitial(name) || "?";
          menuProfileAv.style.background = name ? avatarBg(name) : "";
        }, { once: true });
        menuProfileAv.appendChild(img);
      } else {
        menuProfileAv.textContent = senderInitial(name) || "?";
        menuProfileAv.style.background = name ? avatarBg(name) : "";
      }
    }
  }
  if (menuProfileBadge) {
    const badgeType = name === "admin" ? "admin" : (name && verifiedSet.has(name) ? "verified" : "");
    if (menuProfileBadge.dataset.b !== badgeType) {
      menuProfileBadge.dataset.b = badgeType;
      menuProfileBadge.textContent = "";
      if (badgeType === "admin") menuProfileBadge.appendChild(adminBadgeEl());
      else if (badgeType === "verified") menuProfileBadge.appendChild(verifiedBadgeEl());
    }
  }
}

if (menuProfileItem) {
  menuProfileItem.addEventListener("click", (e) => {
    e.stopPropagation();
    openProfilePage();
  });
  menuProfileItem.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      menuProfileItem.click();
    }
  });
}

if (peopleSearchInput) {
  peopleSearchInput.addEventListener("focus", () => syncBottomMenu());
  peopleSearchInput.addEventListener("blur", () => setTimeout(syncBottomMenu, 60));
  peopleSearchInput.addEventListener("input", () => syncBottomMenu());
}
if (nickCancelBtn) nickCancelBtn.addEventListener("click", () => setTimeout(syncBottomMenu, 30));
if (nickOkBtn) nickOkBtn.addEventListener("click", () => setTimeout(syncBottomMenu, 380));

function onChatAreaClick(e) {
  const m = e.target && e.target.closest ? e.target.closest(".mention") : null;
  if (m && m.dataset.mention) {
    e.stopImmediatePropagation();
    insertMentionIntoInput(m.dataset.mention);
    return;
  }
  if (!selectionMode) {
    const senderEl = e.target && e.target.closest ? e.target.closest(".msg .senderName") : null;
    if (senderEl) {
      const wrap = senderEl.closest(".msg");
      const from = String((wrap && wrap.dataset && wrap.dataset.from) || "").trim();
      if (from && from.toLowerCase() !== "deleted account") {
        e.stopImmediatePropagation();
        openProfilePage(from);
      }
    }
  }
}
messagesEl.addEventListener("click", onChatAreaClick);
dmMessagesEl.addEventListener("click", onChatAreaClick);

/* ---------- in-chat message search (Telegram-style card + instant windowed reload) ---------- */
const searchHeaderBtn = document.getElementById("searchHeaderBtn");
const searchMsgItem = document.getElementById("searchMsgItem");
const msgSearchCloseBtn = document.getElementById("msgSearchCloseBtn");
const msgSearchInput = document.getElementById("msgSearchInput");
const msgSearchCount = document.getElementById("msgSearchCount");
const msgSearchPrevBtn = document.getElementById("msgSearchPrevBtn");
const msgSearchNextBtn = document.getElementById("msgSearchNextBtn");
const msgSearchResultsEl = document.getElementById("msgSearchResults");
const msgSearchTopbarEl = document.getElementById("topbar");

var msgSearchOpen = false;
var msgSearchListOpen = false;
var msgSearchMatches = [];
var msgSearchIdx = -1;
var msgSearchActiveWrap = null;
var msgSearchRemotePending = false;
var msgSearchJumping = false;
var msgSearchAbortCtrl = null;
var msgSearchSeq = 0;
var msgSearchRenderedCount = 0;
var dmLoadingPeer = null;

function setMsgSearchListOpen(open) {
  const show = !!(open && msgSearchOpen && msgSearchInput && msgSearchInput.value.trim().length > 0);
  msgSearchListOpen = show;
  if (msgSearchResultsEl) msgSearchResultsEl.classList.toggle("hide", !show);
  if (msgSearchTopbarEl) msgSearchTopbarEl.classList.toggle("hasSearchResults", show);
}

function fmtSearchDate(ts) {
  const n = Number(ts) || 0;
  if (!n) return "";
  const d = new Date(n);
  if (isNaN(d.getTime())) return "";
  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function appendHighlightedText(parent, text, qLower, trimPrefix) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) return;
  let display = raw;
  if (trimPrefix && qLower) {
    const idx = raw.toLowerCase().indexOf(qLower);
    if (idx > 42) {
      display = "…" + raw.slice(Math.max(0, idx - 22)).trimStart();
    }
  }
  if (!qLower) {
    parent.appendChild(document.createTextNode(display));
    return;
  }
  const lower = display.toLowerCase();
  const qLen = qLower.length;
  let pos = 0;
  let hit = lower.indexOf(qLower, pos);
  while (hit !== -1) {
    if (hit > pos) parent.appendChild(document.createTextNode(display.slice(pos, hit)));
    const sp = document.createElement("span");
    sp.className = "msgSearchHit";
    sp.textContent = display.slice(hit, hit + qLen);
    parent.appendChild(sp);
    pos = hit + qLen;
    hit = lower.indexOf(qLower, pos);
  }
  if (pos < display.length) parent.appendChild(document.createTextNode(display.slice(pos)));
}

function buildSearchResultRow(item, idx, qLower) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "msgSearchRow" + (idx === msgSearchIdx ? " active" : "");
  row.setAttribute("role", "option");
  row.dataset.sidx = String(idx);

  const av = document.createElement("span");
  av.className = "msgSearchAv" + (item.from === "admin" ? " adminAvatar" : "");
  paintAvatar(av, item.from || "?");
  av.removeAttribute("title");
  row.appendChild(av);

  const body = document.createElement("span");
  body.className = "msgSearchBody";

  const top = document.createElement("span");
  top.className = "msgSearchTop";

  const senderWrap = document.createElement("span");
  senderWrap.className = "msgSearchSenderWrap";
  const senderEl = document.createElement("span");
  senderEl.className = "msgSearchSender";
  appendHighlightedText(senderEl, item.from || "Unknown", qLower, false);
  senderWrap.appendChild(senderEl);
  if (item.from === "admin") senderWrap.appendChild(adminBadgeEl());
  else if (item.from && isNsfwBotName(item.from)) senderWrap.appendChild(botBadgeEl());
  else if (item.from && verifiedSet.has(item.from)) senderWrap.appendChild(verifiedBadgeEl());
  top.appendChild(senderWrap);

  const dateEl = document.createElement("span");
  dateEl.className = "msgSearchDate";
  dateEl.textContent = fmtSearchDate(item.ts);
  top.appendChild(dateEl);
  body.appendChild(top);

  const preview = document.createElement("span");
  preview.className = "msgSearchPreview";
  const previewText = item.text || (item.kind === "img" ? "Photo" : item.kind === "voice" ? "Voice message" : "");
  appendHighlightedText(preview, previewText, qLower, true);
  body.appendChild(preview);

  row.appendChild(body);
  return row;
}

function appendMoreSearchResultRows(limit) {
  if (!msgSearchResultsEl) return;
  const qLower = msgSearchInput ? msgSearchInput.value.trim().toLowerCase() : "";
  const end = Math.min(msgSearchMatches.length, msgSearchRenderedCount + (limit || 60));
  if (end <= msgSearchRenderedCount) return;
  const frag = document.createDocumentFragment();
  for (let i = msgSearchRenderedCount; i < end; i++) {
    frag.appendChild(buildSearchResultRow(msgSearchMatches[i], i, qLower));
  }
  msgSearchResultsEl.appendChild(frag);
  msgSearchRenderedCount = end;
}

function renderMsgSearchResults() {
  if (!msgSearchResultsEl) return;
  const q = msgSearchInput ? msgSearchInput.value.trim() : "";
  if (!msgSearchOpen || !q) {
    msgSearchResultsEl.textContent = "";
    msgSearchRenderedCount = 0;
    setMsgSearchListOpen(false);
    return;
  }
  const isBusy = (convo.mode === "room" && msgSearchRemotePending) ||
    (convo.mode === "dm" && dmLoadingPeer === convo.peer);
  msgSearchResultsEl.textContent = "";
  msgSearchRenderedCount = 0;
  if (!msgSearchMatches.length) {
    const empty = document.createElement("div");
    empty.className = "msgSearchEmpty";
    empty.textContent = isBusy ? "Searching…" : "No messages found";
    msgSearchResultsEl.appendChild(empty);
    return;
  }
  appendMoreSearchResultRows(80);
}

function syncSearchActiveRow() {
  if (!msgSearchResultsEl) return;
  for (const prev of msgSearchResultsEl.querySelectorAll(".msgSearchRow.active")) {
    prev.classList.remove("active");
  }
  if (msgSearchIdx >= 0) {
    const cur = msgSearchResultsEl.querySelector('.msgSearchRow[data-sidx="' + msgSearchIdx + '"]');
    if (cur) cur.classList.add("active");
  }
}

function clearMsgSearchHighlights() {
  const wrap = msgSearchActiveWrap;
  msgSearchActiveWrap = null;
  if (!wrap) return;
  wrap.classList.remove("msgSearchActive");
  const marks = wrap.querySelectorAll("mark.msgSearchMark");
  if (!marks.length) return;
  const parents = new Set();
  for (const mk of marks) {
    const p = mk.parentNode;
    if (!p) continue;
    p.replaceChild(document.createTextNode(mk.textContent || ""), mk);
    parents.add(p);
  }
  for (const p of parents) p.normalize();
}

function highlightElementMatches(root, queryLower) {
  if (!root || !queryLower) return 0;
  const qLen = queryLower.length;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.parentElement) continue;
    if (node.parentElement.closest("mark.msgSearchMark")) continue;
    if (node.nodeValue.toLowerCase().includes(queryLower)) textNodes.push(node);
  }
  let count = 0;
  for (const tn of textNodes) {
    const val = tn.nodeValue;
    const lower = val.toLowerCase();
    const frag = document.createDocumentFragment();
    let pos = 0;
    let hit = lower.indexOf(queryLower, pos);
    while (hit !== -1) {
      if (hit > pos) frag.appendChild(document.createTextNode(val.slice(pos, hit)));
      const mk = document.createElement("mark");
      mk.className = "msgSearchMark current";
      mk.textContent = val.slice(hit, hit + qLen);
      frag.appendChild(mk);
      count++;
      pos = hit + qLen;
      hit = lower.indexOf(queryLower, pos);
    }
    if (pos < val.length) frag.appendChild(document.createTextNode(val.slice(pos)));
    if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
  }
  return count;
}

function updateMsgSearchUi() {
  const q = msgSearchInput ? msgSearchInput.value.trim() : "";
  const total = msgSearchMatches.length;
  const isBusy = msgSearchJumping ||
    (convo.mode === "room" && msgSearchRemotePending) ||
    (convo.mode === "dm" && dmLoadingPeer === convo.peer);
  if (msgSearchCount) {
    if (!q) {
      msgSearchCount.classList.add("hide");
      msgSearchCount.classList.remove("empty");
      msgSearchCount.textContent = "";
    } else if (isBusy) {
      msgSearchCount.classList.remove("hide", "empty");
      msgSearchCount.textContent = total > 0
        ? (msgSearchIdx >= 0 ? ((msgSearchIdx + 1) + " / " + total + "…") : (total + "…"))
        : "…";
    } else if (total === 0) {
      msgSearchCount.classList.remove("hide");
      msgSearchCount.classList.add("empty");
      msgSearchCount.textContent = "0 / 0";
    } else if (msgSearchIdx >= 0) {
      msgSearchCount.classList.remove("hide", "empty");
      msgSearchCount.textContent = (msgSearchIdx + 1) + " / " + total;
    } else {
      msgSearchCount.classList.remove("hide", "empty");
      msgSearchCount.textContent = String(total);
    }
  }
  if (msgSearchPrevBtn) msgSearchPrevBtn.disabled = msgSearchJumping || total === 0 || (msgSearchIdx >= total - 1);
  if (msgSearchNextBtn) msgSearchNextBtn.disabled = msgSearchJumping || total === 0 || (msgSearchIdx <= 0);
}

function findRenderedWrapForMatch(host, item) {
  if (!host || !item) return null;
  if (item.wrap && item.wrap.isConnected && item.wrap.parentNode === host) return item.wrap;
  const targetId = item.id ? String(item.id) : "";
  const targetTs = Number(item.ts) || 0;
  const targetFrom = String(item.from || "");
  let best = null;
  let bestDiff = Infinity;
  for (const n of host.children) {
    if (!n.classList || !n.classList.contains("msg")) continue;
    const nid = (n.dataset && n.dataset.id) || "";
    if (targetId && nid === targetId) {
      item.wrap = n;
      return n;
    }
    if (targetTs) {
      const nTs = Number(n.dataset && n.dataset.ts) || 0;
      const nFrom = (n.dataset && n.dataset.from) || "";
      const diff = Math.abs(nTs - targetTs);
      if (targetFrom && nFrom === targetFrom && diff === 0) {
        item.wrap = n;
        return n;
      }
      if (targetFrom && nFrom === targetFrom && diff <= 1500 && diff < bestDiff) {
        best = n;
        bestDiff = diff;
      }
    }
  }
  if (best) item.wrap = best;
  return best;
}

function paintActiveSearchWrap(wrap, queryLower) {
  clearMsgSearchHighlights();
  if (!wrap || !wrap.isConnected) return;
  msgSearchActiveWrap = wrap;
  wrap.classList.add("msgSearchActive");
  if (queryLower) {
    const bt = wrap.querySelector(".btext");
    const cap = wrap.querySelector(".caption");
    if (bt) highlightElementMatches(bt, queryLower);
    if (cap) highlightElementMatches(cap, queryLower);
  }
  // Instant reload jump — zero smooth scrolling
  wrap.scrollIntoView({ block: "center", behavior: "auto" });
  requestAnimationFrame(() => {
    if (wrap && wrap.isConnected && msgSearchActiveWrap === wrap) {
      wrap.scrollIntoView({ block: "center", behavior: "auto" });
      updateScrollBtn();
    }
  });
  wrap.classList.remove("flash");
  void wrap.offsetWidth;
  wrap.classList.add("flash");
  setTimeout(() => { if (wrap && wrap.isConnected) wrap.classList.remove("flash"); }, 1200);
}

// Server-side full-history room search via Supabase PostgREST ilike.
function buildPgIlikePattern(q) {
  const safe = String(q || "").replace(/[\\"%_*]/g, "*");
  return /[,().:\s]/.test(safe) ? '"*' + safe + '*"' : "*" + safe + "*";
}

async function sbSearchRoomMessages(query, signal) {
  const qLower = String(query || "").trim().toLowerCase();
  if (!qLower) return [];
  const pat = buildPgIlikePattern(query.trim());
  const safeFallback = "*" + String(query || "").trim().replace(/[\\"%_*]/g, "*") + "*";
  const all = [];
  const batchSize = 500;
  let cursorTs = 0;
  for (let page = 0; page < 10; page++) {
    let url = SB_URL + "/rest/v1/messages?select=id,ts,sender,type,text&" + SB_ROOM_ONLY +
      "&type=in.(chat,img)&or=(text.ilike." + encodeURIComponent(pat) + ",sender.ilike." + encodeURIComponent(pat) + ")" +
      "&order=ts.desc&limit=" + batchSize;
    if (clearedAt) url += "&ts=gt." + clearedAt;
    if (cursorTs > 0) url += "&ts=lt." + cursorTs;
    const res = await fetch(url, { headers: SB_H, signal });
    let rows = res.ok ? await res.json().catch(() => null) : null;
    if (!Array.isArray(rows)) {
      let fbUrl = SB_URL + "/rest/v1/messages?select=id,ts,sender,type,text&" + SB_ROOM_ONLY +
        "&type=in.(chat,img)&text=ilike." + encodeURIComponent(safeFallback) +
        "&order=ts.desc&limit=" + batchSize;
      if (clearedAt) fbUrl += "&ts=gt." + clearedAt;
      if (cursorTs > 0) fbUrl += "&ts=lt." + cursorTs;
      const fbRes = await fetch(fbUrl, { headers: SB_H, signal });
      rows = fbRes.ok ? await fbRes.json().catch(() => null) : null;
    }
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      if (!row) continue;
      if (row.type === "chat" && !(row.text && String(row.text).trim())) continue;
      const text = String(row.text || "");
      const sender = String(row.sender || "");
      if (text.toLowerCase().includes(qLower) || sender.toLowerCase().includes(qLower)) {
        all.push({
          wrap: null,
          id: "sb-" + row.id,
          ts: Number(row.ts) || 0,
          from: sender,
          text,
          kind: row.type || "chat"
        });
      }
    }
    const minTs = Math.min.apply(null, rows.map(rowTs).filter((t) => t > 0));
    if (rows.length < batchSize || !isFinite(minTs) || (cursorTs > 0 && minTs >= cursorTs)) break;
    cursorTs = minTs;
  }
  return all;
}

// Instant windowed reload for Room: replaces #roomMessages with ~80 messages centered on targetItem.ts.
// Zero intermediate messages fetched or rendered, zero scrolling lag.
async function jumpRoomToWindow(targetItem) {
  if (convo.mode !== "room" || !targetItem || !targetItem.ts) return;
  const targetTs = Number(targetItem.ts) || 0;
  if (!targetTs) return;
  loadingOlder = true;
  loadingNewer = true;
  showOlderLoader(false);
  try {
    const WINDOW_HALF = 40;
    let qBefore = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&" + SB_ROOM_ONLY +
      "&ts=lte." + targetTs + "&order=ts.desc&limit=" + WINDOW_HALF;
    if (clearedAt) qBefore += "&ts=gt." + clearedAt;
    const qAfter = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&" + SB_ROOM_ONLY +
      "&ts=gt." + targetTs + "&order=ts.asc&limit=" + WINDOW_HALF;
    const [beforeRows, afterRows] = await Promise.all([sbFetchRows(qBefore), sbFetchRows(qAfter)]);
    if (convo.mode !== "room") return;
    const combined = beforeRows.filter(rowDomWorth).reverse().concat(afterRows.filter(rowDomWorth));
    if (!combined.length) return;
    clearMsgSearchHighlights();
    msgByWrapCleanup(roomMessagesEl);
    seenMsgIds.clear();
    roomMessagesEl.textContent = "";
    renderRowsInto(combined);
    const allTs = combined.map(rowTs).filter((t) => t > 0);
    oldestLoadedTs = allTs.length ? Math.min.apply(null, allTs) : targetTs;
    newestLoadedTs = allTs.length ? Math.max.apply(null, allTs) : targetTs;
    allOlderLoaded = beforeRows.length < WINDOW_HALF || (clearedAt && oldestLoadedTs <= clearedAt);
    roomWindowedJump = afterRows.length >= WINDOW_HALF;
    if (!roomWindowedJump) {
      newestLoadedTs = null;
      flushHistoryBuffer();
    }
    syncPrependedNodes(roomMessagesEl, combined.length + 2);
    rehydrateReplyQuotesInDom(roomMessagesEl);
    resolveMissingReplies(roomMessagesEl);
    refreshDaySeps();
    scheduleReplyCounts();
    if (translateOn) translateViewport();
    updateScrollBtn();
  } catch (e) {
    console.error("search-jump-window", e);
  } finally {
    loadingOlder = false;
    loadingNewer = false;
  }
}

async function loadNewerRoom() {
  if (loadingNewer || !roomWindowedJump || !newestLoadedTs || convo.mode !== "room") return;
  loadingNewer = true;
  try {
    const q = SB_URL + "/rest/v1/messages?select=" + HISTORY_SEL + "&" + SB_ROOM_ONLY +
      "&ts=gt." + newestLoadedTs + "&order=ts.asc&limit=" + OLDER_PAGE;
    const rows = await sbFetchRows(q);
    if (convo.mode !== "room") return;
    if (!rows.length) {
      roomWindowedJump = false;
      newestLoadedTs = null;
      flushHistoryBuffer();
      updateScrollBtn();
      return;
    }
    const maxTs = Math.max.apply(null, rows.map(rowTs).filter((t) => t > 0));
    if (isFinite(maxTs) && maxTs > newestLoadedTs) newestLoadedTs = maxTs;
    const real = rows.filter(rowDomWorth);
    if (real.length) {
      renderRowsInto(real);
      updateBubbleTails();
      scheduleDaySeps();
      scheduleReplyCounts();
      if (translateOn) translateViewport();
    }
    if (rows.length < OLDER_PAGE) {
      roomWindowedJump = false;
      newestLoadedTs = null;
      flushHistoryBuffer();
    }
    updateScrollBtn();
  } catch (e) {
    console.error("load-newer-room", e);
  } finally {
    loadingNewer = false;
  }
}

function maybeLoadNewerRoom() {
  if (!roomWindowedJump || loadingNewer || convo.mode !== "room") return;
  if (roomScrollCtn.scrollHeight - roomScrollCtn.scrollTop - roomScrollCtn.clientHeight < OLDER_TRIGGER_PX) {
    loadNewerRoom();
  }
}

async function returnRoomToLatest() {
  if (loadingNewer || convo.mode !== "room") return;
  loadingNewer = true;
  loadingOlder = true;
  try {
    const latest = await sbFetchOlder(null, INITIAL_HISTORY_PAGE);
    if (convo.mode !== "room") return;
    clearMsgSearchHighlights();
    msgByWrapCleanup(roomMessagesEl);
    seenMsgIds.clear();
    roomMessagesEl.textContent = "";
    const realLatest = latest.filter(rowDomWorth).reverse();
    if (realLatest.length) renderRowsInto(realLatest);
    const firstTs = latest.map(rowTs).filter((t) => t > 0);
    oldestLoadedTs = firstTs.length ? Math.min.apply(null, firstTs) : null;
    allOlderLoaded = latest.length < INITIAL_HISTORY_PAGE || !firstTs.length;
    roomWindowedJump = false;
    newestLoadedTs = null;
    flushHistoryBuffer();
    updateBubbleTails();
    rehydrateReplyQuotesInDom(roomMessagesEl);
    resolveMissingReplies(roomMessagesEl);
    scheduleDaySeps();
    scheduleReplyCounts();
    if (translateOn) translateViewport();
    scrollBottom(true);
    clearUnreadState();
    updateScrollBtn();
  } catch (e) {
    console.error("return-room-latest", e);
  } finally {
    loadingNewer = false;
    loadingOlder = false;
  }
}

async function focusMsgSearchMatch(idx) {
  if (idx < 0 || idx >= msgSearchMatches.length) {
    clearMsgSearchHighlights();
    msgSearchIdx = -1;
    syncSearchActiveRow();
    updateMsgSearchUi();
    return;
  }
  const seq = msgSearchSeq;
  const qLower = msgSearchInput ? msgSearchInput.value.trim().toLowerCase() : "";
  msgSearchIdx = idx;
  syncSearchActiveRow();
  const item = msgSearchMatches[idx];
  const host = convo.mode === "dm" ? dmMessagesEl : roomMessagesEl;
  let wrap = findRenderedWrapForMatch(host, item);
  if (!wrap) {
    msgSearchJumping = true;
    updateMsgSearchUi();
    try {
      if (convo.mode === "dm" && typeof item.dmIndex === "number") {
        const full = dmFullMsgsByPeer.get(convo.peer) || [];
        const start = Math.max(0, item.dmIndex - 40);
        const end = Math.min(full.length, item.dmIndex + 40);
        renderDmWindow(convo.peer, start, end, false);
      } else if (convo.mode === "room" && item.ts) {
        await jumpRoomToWindow(item);
      }
    } finally {
      msgSearchJumping = false;
    }
    if (seq !== msgSearchSeq || !msgSearchOpen) {
      updateMsgSearchUi();
      return;
    }
    wrap = findRenderedWrapForMatch(host, item);
  }
  if (wrap && wrap.isConnected) {
    paintActiveSearchWrap(wrap, qLower);
  } else {
    clearMsgSearchHighlights();
  }
  updateMsgSearchUi();
}

function collectLocalMatches(qLower) {
  const out = [];
  if (convo.mode === "dm") {
    const full = dmFullMsgsByPeer.get(convo.peer);
    if (full && full.length) {
      for (let i = full.length - 1; i >= 0; i--) {
        const m = full[i];
        if (!m || m.t === "system") continue;
        const text = String(m.text || m.caption || "");
        const from = String(m.from || "");
        if (text.toLowerCase().includes(qLower) || from.toLowerCase().includes(qLower)) {
          out.push({
            wrap: null,
            id: m.id ? String(m.id) : "",
            ts: Number(m.ts) || 0,
            from,
            text,
            kind: m.t || "chat",
            dmIndex: i
          });
        }
      }
      return out;
    }
  }
  const host = convo.mode === "dm" ? dmMessagesEl : roomMessagesEl;
  if (!host) return out;
  const kids = host.children;
  for (let i = kids.length - 1; i >= 0; i--) {
    const wrap = kids[i];
    if (!wrap.classList || !wrap.classList.contains("msg")) continue;
    const m = msgByWrap.get(wrap);
    const rawText = (m && (m.text || m.caption)) ? String(m.text || m.caption) : "";
    const sender = (wrap.dataset && wrap.dataset.from) || (m && m.from) || "";
    let matched = rawText.toLowerCase().includes(qLower) || sender.toLowerCase().includes(qLower);
    if (!matched && translateOn) {
      const bt = wrap.querySelector(".btext");
      if (bt && bt.textContent && bt.textContent.toLowerCase().includes(qLower)) matched = true;
    }
    if (matched) {
      out.push({
        wrap,
        id: (wrap.dataset && wrap.dataset.id) || (m && m.id ? String(m.id) : ""),
        ts: Number((wrap.dataset && wrap.dataset.ts) || (m && m.ts) || 0),
        from: sender,
        text: rawText,
        kind: (m && m.t) || "chat"
      });
    }
  }
  return out;
}

function mergeSearchMatches(localList, remoteList) {
  const merged = localList.slice();
  const seenIds = new Set();
  for (const m of merged) {
    if (m.id) seenIds.add(m.id);
  }
  for (const r of remoteList) {
    if (r.id && seenIds.has(r.id)) continue;
    let dup = false;
    if (r.ts) {
      for (let i = 0; i < merged.length; i++) {
        const loc = merged[i];
        if (loc.from === r.from && loc.ts && Math.abs(loc.ts - r.ts) <= 1500) {
          dup = true;
          break;
        }
      }
    }
    if (!dup) {
      if (r.id) seenIds.add(r.id);
      merged.push(r);
    }
  }
  merged.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return merged;
}

function runMsgSearch(opts) {
  const options = opts || {};
  if (msgSearchAbortCtrl) {
    msgSearchAbortCtrl.abort();
    msgSearchAbortCtrl = null;
  }
  const seq = ++msgSearchSeq;
  msgSearchRemotePending = false;
  clearMsgSearchHighlights();
  msgSearchMatches = [];
  msgSearchIdx = -1;
  const q = msgSearchInput ? msgSearchInput.value.trim() : "";
  if (!q || !messagesEl) {
    renderMsgSearchResults();
    updateMsgSearchUi();
    return;
  }
  const qLower = q.toLowerCase();
  const localMatches = collectLocalMatches(qLower);
  msgSearchMatches = localMatches;
  setMsgSearchListOpen(true);
  renderMsgSearchResults();
  updateMsgSearchUi();
  if (options.autoJump && msgSearchMatches.length) {
    setMsgSearchListOpen(false);
    focusMsgSearchMatch(0);
  }
  // In Room mode, query Supabase server-side across ALL history (even when viewing a jumped window!)
  if (convo.mode === "room" && (!allOlderLoaded || roomWindowedJump)) {
    const ctrl = new AbortController();
    msgSearchAbortCtrl = ctrl;
    msgSearchRemotePending = true;
    renderMsgSearchResults();
    updateMsgSearchUi();
    sbSearchRoomMessages(q, ctrl.signal).then((remoteMatches) => {
      if (seq !== msgSearchSeq || !msgSearchOpen || convo.mode !== "room") return;
      msgSearchRemotePending = false;
      msgSearchAbortCtrl = null;
      const prevItem = msgSearchIdx >= 0 ? msgSearchMatches[msgSearchIdx] : null;
      msgSearchMatches = mergeSearchMatches(localMatches, remoteMatches);
      if (prevItem) {
        const keepIdx = msgSearchMatches.findIndex((it) =>
          (prevItem.wrap && it.wrap === prevItem.wrap) ||
          (prevItem.id && it.id === prevItem.id) ||
          (prevItem.ts && it.ts === prevItem.ts && it.from === prevItem.from)
        );
        msgSearchIdx = keepIdx;
      }
      renderMsgSearchResults();
      updateMsgSearchUi();
      if (options.autoJump && msgSearchIdx === -1 && msgSearchMatches.length) {
        setMsgSearchListOpen(false);
        focusMsgSearchMatch(0);
      }
    }).catch((err) => {
      if (err && err.name === "AbortError") return;
      if (seq !== msgSearchSeq) return;
      msgSearchRemotePending = false;
      msgSearchAbortCtrl = null;
      renderMsgSearchResults();
      updateMsgSearchUi();
    });
  }
}

function stepMsgSearch(delta) {
  const q = msgSearchInput ? msgSearchInput.value.trim() : "";
  if (!q || msgSearchJumping) return;
  const total = msgSearchMatches.length;
  if (!total) return;
  let next;
  if (msgSearchIdx === -1) {
    next = delta > 0 ? 0 : total - 1;
  } else {
    next = msgSearchIdx + delta;
  }
  if (next < 0 || next >= total) return;
  setMsgSearchListOpen(false);
  focusMsgSearchMatch(next);
}

function openMsgSearch() {
  if (!msgSearchInput) return;
  if (convo.mode !== "room" && convo.mode !== "dm") return;
  if (selectionMode) endSelection();
  menuPop.classList.add("hide");
  translatePop.classList.add("hide");
  textSizePop.classList.add("hide");
  closeEmojiPanel();
  closeGifPanel();
  msgSearchOpen = true;
  appHost.classList.add("searchMode");
  updateMsgSearchUi();
  requestAnimationFrame(() => {
    msgSearchInput.focus();
    if (msgSearchInput.value) msgSearchInput.select();
  });
  if (msgSearchInput.value.trim()) runMsgSearch();
}

function closeMsgSearch() {
  if (!msgSearchOpen && !appHost.classList.contains("searchMode")) return;
  if (msgSearchAbortCtrl) {
    msgSearchAbortCtrl.abort();
    msgSearchAbortCtrl = null;
  }
  msgSearchSeq++;
  msgSearchRemotePending = false;
  msgSearchJumping = false;
  msgSearchOpen = false;
  setMsgSearchListOpen(false);
  appHost.classList.remove("searchMode");
  clearMsgSearchHighlights();
  msgSearchMatches = [];
  msgSearchIdx = -1;
  if (msgSearchResultsEl) msgSearchResultsEl.textContent = "";
  msgSearchRenderedCount = 0;
  if (msgSearchInput) {
    msgSearchInput.value = "";
    msgSearchInput.blur();
  }
  updateMsgSearchUi();
}

if (searchHeaderBtn) {
  searchHeaderBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openMsgSearch();
  });
}
if (searchMsgItem) {
  searchMsgItem.addEventListener("click", (e) => {
    e.stopPropagation();
    openMsgSearch();
  });
}
if (msgSearchCloseBtn) {
  msgSearchCloseBtn.addEventListener("click", () => closeMsgSearch());
}
if (msgSearchResultsEl) {
  msgSearchResultsEl.addEventListener("click", (e) => {
    const row = e.target && e.target.closest ? e.target.closest(".msgSearchRow") : null;
    if (!row) return;
    const idx = Number(row.dataset.sidx);
    if (!isFinite(idx) || idx < 0 || idx >= msgSearchMatches.length) return;
    setMsgSearchListOpen(false);
    focusMsgSearchMatch(idx);
  });
  msgSearchResultsEl.addEventListener("scroll", () => {
    if (msgSearchRenderedCount >= msgSearchMatches.length) return;
    if (msgSearchResultsEl.scrollHeight - msgSearchResultsEl.scrollTop - msgSearchResultsEl.clientHeight < 200) {
      appendMoreSearchResultRows(60);
    }
  }, { passive: true });
}
let msgSearchTimer = null;
if (msgSearchInput) {
  msgSearchInput.addEventListener("focus", () => {
    if (msgSearchOpen && msgSearchInput.value.trim()) {
      setMsgSearchListOpen(true);
      if (!msgSearchResultsEl || !msgSearchResultsEl.childNodes.length) renderMsgSearchResults();
    }
  });
  msgSearchInput.addEventListener("click", () => {
    if (msgSearchOpen && msgSearchInput.value.trim()) {
      setMsgSearchListOpen(true);
    }
  });
  msgSearchInput.addEventListener("input", () => {
    clearTimeout(msgSearchTimer);
    if (!msgSearchInput.value.trim()) {
      runMsgSearch();
      return;
    }
    msgSearchTimer = setTimeout(() => runMsgSearch(), 180);
  });
  msgSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(msgSearchTimer);
      if (msgSearchMatches.length === 0 && msgSearchInput.value.trim()) {
        runMsgSearch({ autoJump: true });
      } else {
        stepMsgSearch(e.shiftKey ? -1 : 1);
      }
    } else if (e.key === "ArrowDown" && msgSearchMatches.length) {
      e.preventDefault();
      stepMsgSearch(1);
    } else if (e.key === "ArrowUp" && msgSearchMatches.length) {
      e.preventDefault();
      stepMsgSearch(-1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (msgSearchListOpen) setMsgSearchListOpen(false);
      else closeMsgSearch();
    }
  });
}
if (msgSearchPrevBtn) {
  msgSearchPrevBtn.addEventListener("click", () => stepMsgSearch(1));
}
if (msgSearchNextBtn) {
  msgSearchNextBtn.addEventListener("click", () => stepMsgSearch(-1));
}
document.addEventListener("click", (e) => {
  if (!msgSearchListOpen) return;
  if ((msgSearchTopbarEl && msgSearchTopbarEl.contains(e.target)) ||
      (msgSearchResultsEl && msgSearchResultsEl.contains(e.target))) return;
  setMsgSearchListOpen(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && msgSearchOpen) {
    if (msgSearchListOpen) setMsgSearchListOpen(false);
    else closeMsgSearch();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "f" || e.key === "F")) {
    const anyModal = !!document.querySelector(".modal:not(.hide)");
    const inSettings = !!(settingsPage && !settingsPage.classList.contains("hide"));
    const inProfile = !!(profilePage && !profilePage.classList.contains("hide"));
    if (!anyModal && !inSettings && !inProfile && (convo.mode === "room" || convo.mode === "dm")) {
      e.preventDefault();
      openMsgSearch();
    }
  }
});

/* ---------- Asynchronous Open-Source NSFW Moderation (NSFWJS + TensorFlow.js) ----------
   Media (photos, GIFs, profile pictures, group icons) is sent immediately with
   zero pre-send delay. Verification runs concurrently in the background using
   the free, unlimited, open-source NSFWJS classifier (MobileNetV2) and
   automatically deletes/reverts any flagged post or avatar once detected. */

function loadExternalScriptOnce(src, globalName, fallbackSrc) {
  if (globalName && window[globalName]) return Promise.resolve(window[globalName]);
  const tryLoad = (url) => new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-nsfw-src="' + url + '"]');
    if (existing) {
      if (globalName && window[globalName]) { resolve(window[globalName]); return; }
      existing.addEventListener("load", () => resolve(globalName ? window[globalName] : true), { once: true });
      existing.addEventListener("error", () => reject(new Error("script load failed: " + url)), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.async = true;
    s.crossOrigin = "anonymous";
    s.dataset.nsfwSrc = url;
    s.src = url;
    s.onload = () => resolve(globalName ? window[globalName] : true);
    s.onerror = () => {
      s.remove();
      reject(new Error("script load failed: " + url));
    };
    document.head.appendChild(s);
  });
  return tryLoad(src).catch((err) => {
    if (fallbackSrc) return tryLoad(fallbackSrc);
    throw err;
  });
}

function getNsfwModel() {
  if (_nsfwModelPromise) return _nsfwModelPromise;
  const tfCdn = NSFW_TF_CDN || "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
  const modelJsCdn = NSFW_MODEL_JS_CDN || "https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/models/mobilenet_v2/model.min.js";
  const shardJsCdn = NSFW_SHARD_JS_CDN || "https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/models/mobilenet_v2/group1-shard1of1.min.js";
  const libCdn = NSFW_LIB_CDN || "https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/browser/nsfwjs.min.js";
  _nsfwModelPromise = (async () => {
    await loadExternalScriptOnce(
      tfCdn,
      "tf",
      "https://unpkg.com/@tensorflow/tfjs@4.22.0/dist/tf.min.js"
    );
    await Promise.all([
      loadExternalScriptOnce(
        modelJsCdn,
        "model",
        "https://unpkg.com/nsfwjs@4.4.0/dist/models/mobilenet_v2/model.min.js"
      ),
      loadExternalScriptOnce(
        shardJsCdn,
        "group1_shard1of1",
        "https://unpkg.com/nsfwjs@4.4.0/dist/models/mobilenet_v2/group1-shard1of1.min.js"
      )
    ]);
    await loadExternalScriptOnce(
      libCdn,
      "nsfwjs",
      "https://unpkg.com/nsfwjs@4.4.0/dist/browser/nsfwjs.min.js"
    );
    if (!window.nsfwjs || typeof window.nsfwjs.load !== "function") {
      throw new Error("nsfwjs unavailable");
    }
    return await window.nsfwjs.load("MobileNetV2", { size: 224 });
  })().catch((err) => {
    _nsfwModelPromise = null;
    throw err;
  });
  return _nsfwModelPromise;
}

function isPredictionsNsfw(predictions) {
  if (!Array.isArray(predictions)) return false;
  const scores = {};
  for (const p of predictions) {
    if (p && p.className) scores[p.className] = Number(p.probability) || 0;
  }
  const porn = scores.Porn || 0;
  const hentai = scores.Hentai || 0;
  const sexy = scores.Sexy || 0;
  const neutral = scores.Neutral || 0;
  const drawing = scores.Drawing || 0;
  const safeScore = neutral + drawing;
  if (porn >= 0.30 || hentai >= 0.35) return true;
  if (porn + hentai >= 0.38) return true;
  if (sexy >= 0.58 && safeScore < 0.32) return true;
  if (porn + hentai + sexy >= 0.65 && (porn >= 0.16 || hentai >= 0.18 || sexy >= 0.48)) return true;
  return false;
}

function isUrlPatternNsfw(url) {
  if (!url) return false;
  const low = String(url).toLowerCase();
  return /(?:^|[\/_\-.?&=])(nsfw|xxx|porn|hentai|nude|nudes|boobs|tits|dick|cock|pussy|sex|fuck|blowjob|cumshot|onlyfans|rule34|xvideos|pornhub|redgifs)(?:$|[\/_\-.?&=])/i.test(low);
}

function loadImageForNsfw(srcUrl, isBlobUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!isBlobUrl) img.crossOrigin = "anonymous";
    const timer = setTimeout(() => {
      img.src = "";
      reject(new Error("image load timeout"));
    }, 15000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error("image load error"));
    };
    img.src = srcUrl;
  });
}

async function checkMediaNsfw(url, blob) {
  if (!_nsfwUrlCache) _nsfwUrlCache = new Map();
  if (!_nsfwInFlight) _nsfwInFlight = new Map();
  const key = String(url || "");
  if (key && _nsfwUrlCache.has(key)) return _nsfwUrlCache.get(key);
  if (key && isUrlPatternNsfw(key)) {
    _nsfwUrlCache.set(key, true);
    return true;
  }
  if (key && !blob && _nsfwInFlight.has(key)) return _nsfwInFlight.get(key);

  const task = (async () => {
    const model = await getNsfwModel();
    let objUrl = "";
    try {
      let targetSrc = key;
      let isBlob = false;
      if (blob instanceof Blob) {
        objUrl = URL.createObjectURL(blob);
        targetSrc = objUrl;
        isBlob = true;
      } else if (key) {
        const giphy = typeof giphyMediaUrls === "function" ? giphyMediaUrls(key) : null;
        if (giphy && giphy.webp) targetSrc = giphy.webp;
      }
      if (!targetSrc) return false;

      let img;
      try {
        img = await loadImageForNsfw(targetSrc, isBlob);
      } catch (err) {
        if (!isBlob && key && key.startsWith("https://")) {
          const proxied = "/api/media-proxy?url=" + encodeURIComponent(targetSrc);
          img = await loadImageForNsfw(proxied, false);
        } else {
          throw err;
        }
      }

      const cv = document.createElement("canvas");
      cv.width = 224;
      cv.height = 224;
      const ctx = cv.getContext("2d");
      ctx.drawImage(img, 0, 0, 224, 224);
      const predictions = await model.classify(cv);
      let flagged = isPredictionsNsfw(predictions);

      // Also check a center square crop for non-square images so NSFW content in tall/wide photos isn't diluted
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      if (!flagged && nw > 0 && nh > 0 && Math.abs(nw - nh) > Math.min(nw, nh) * 0.15) {
        const side = Math.min(nw, nh);
        const sx = Math.floor((nw - side) / 2);
        const sy = Math.floor((nh - side) / 2);
        ctx.clearRect(0, 0, 224, 224);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, 224, 224);
        const cropPreds = await model.classify(cv);
        flagged = isPredictionsNsfw(cropPreds);
      }

      if (key) {
        if (_nsfwUrlCache.size > 400) {
          const firstKey = _nsfwUrlCache.keys().next().value;
          if (firstKey) _nsfwUrlCache.delete(firstKey);
        }
        _nsfwUrlCache.set(key, flagged);
      }
      return flagged;
    } finally {
      if (objUrl) URL.revokeObjectURL(objUrl);
    }
  })().catch(() => false).finally(() => {
    if (key) _nsfwInFlight.delete(key);
  });

  if (key && !blob) _nsfwInFlight.set(key, task);
  return task;
}

function banNsfwOffender(targetName) {
  const target = String(targetName || "").trim();
  if (!target || target.toLowerCase() === "deleted account") return;
  if (isExemptFromBan(target)) {
    toast("NSFW detected — message deleted (" + (target.toLowerCase() === "admin" ? "admin" : "verified user") + " is not banned)");
    return;
  }
  const isMe = !!(myName && target === myName);
  bannedNames.add(target);
  fakeUsers.delete(target);
  asOnlineUsersCache = asOnlineUsersCache.filter((u) => !(u && u.name === target));
  delete pfpMap[target];
  pfpMap["Deleted Account"] = BANNED_AVATAR_URL;
  applyRename(target, "Deleted Account", "");
  refreshBanUI(target);
  refreshFakeList();
  renderAdminUsers();
  if (socket && socket.readyState === 1 && socket.rpc && typeof socket.rpc.banUser === "function") {
    socket.rpc.banUser(JSON.stringify({ name: target, autoNsfw: true })).then((r) => {
      if (r === "ok" || r === "already banned") {
        bannedNames.add(target);
        applyRename(target, "Deleted Account", "");
        refreshBanUI(target);
        if (isMe && !adminImpersonating) showBannedModal();
      }
    }).catch(() => {});
  } else if (isMe && !adminImpersonating) {
    showBannedModal();
  }
}

function sendNsfwBlockerBotReply({ id, ts, from }) {
  const sender = String(from || "").trim();
  const numTs = Number(ts) || Date.now();
  const strId = id ? String(id) : "";
  const botId = "nsfw-bot-" + numTs;
  const dedupKey = strId || (sender + "|" + numTs);
  if (!sender || _nsfwBotNotifiedKeys.has(dedupKey) || _nsfwBotNotifiedKeys.has(String(numTs)) || _nsfwBotNotifiedKeys.has(botId)) return;
  _nsfwBotNotifiedKeys.add(dedupKey);
  _nsfwBotNotifiedKeys.add(String(numTs));
  _nsfwBotNotifiedKeys.add(botId);

  const exempt = isExemptFromBan(sender);
  const quotedAuthor = exempt ? sender : "Deleted Account";
  const delLabel = delNoteLabelText(NSFW_BOT_NAME);
  const botReplyTo = {
    id: strId,
    from: quotedAuthor,
    t: "delnote",
    by: NSFW_BOT_NAME,
    text: delLabel,
    url: "",
    dur: 0,
    size: 0,
    ts: numTs
  };
  const botText = exempt
    ? "@" + sender + ", your message was deleted by the NSFW Blocker Bot for NSFW content."
    : "@" + sender + ", you have been banned from the chat for posting NSFW content.";
  const botTs = numTs + 1;
  const botMsg = {
    t: "chat",
    id: botId,
    from: NSFW_BOT_NAME,
    text: botText,
    replyTo: botReplyTo,
    ts: botTs
  };

  if (alreadyRendered(roomMessagesEl, botMsg)) return;
  handleMessage(botMsg);

  const isMyPost = !!(sender && myName && sender === myName);
  if (isMyPost || isAdmin() || verifiedSet.has(myName)) {
    sbDeleteBy(botTs, NSFW_BOT_NAME)
      .then(() => sbInsert({
        ts: botTs,
        sender: NSFW_BOT_NAME,
        type: "chat",
        text: botText,
        reply_to: serializeRoomReply(botReplyTo)
      }));
    if (isSocketReadyToSend()) {
      socket.send(JSON.stringify({
        t: "chat",
        asBot: true,
        from: NSFW_BOT_NAME,
        id: botId,
        text: botText,
        replyTo: botReplyTo,
        ts: botTs
      }));
    }
  }
}

function purgeNsfwMessageEverywhere(info) {
  const { mode, peer, id, ts, from, url, caption } = info || {};
  const sender = from || myName;
  const numTs = Number(ts) || null;
  const strId = id ? String(id) : "";
  const isMyPost = !!(sender && myName && sender === myName);
  const origSnap = { t: "img", text: "", url: String(url || ""), caption: String(caption || "") };
  const dnText = "__deln__" + JSON.stringify({ o: origSnap, b: NSFW_BOT_NAME, f: sender || "" });
  const willBan = !!(sender && !isExemptFromBan(sender));
  const targetAuthor = willBan ? "Deleted Account" : sender;

  if (strId) _nsfwPurgedKeys.add(strId);
  if (sender && numTs != null) _nsfwPurgedKeys.add(sender + "|" + numTs);

  for (let i = uploadPlaceholders.length - 1; i >= 0; i--) {
    if (numTs != null && uploadPlaceholders[i].ts === numTs) {
      removeUploadPlaceholder(uploadPlaceholders[i]);
    }
  }

  if (mode === "dm" && peer) {
    // Replace in open or stashed DM DOM with deleted label
    const hosts = [dmMessagesEl, dmDom.get(peer)].filter(Boolean);
    for (const h of hosts) {
      const n = findMsgDomIn(h, strId, sender, numTs) || findMsgDomIn(h, strId, "Deleted Account", numTs);
      if (n && !n.querySelector(".dnLabel")) {
        const wasGrouped = n.classList.contains("grouped");
        n.replaceWith(buildDelNote({
          id: strId,
          ts: numTs,
          from: targetAuthor,
          orig: origSnap,
          by: NSFW_BOT_NAME
        }, wasGrouped));
        updateQuotesForTarget({ id: strId, from: targetAuthor, ts: numTs, t: "delnote", by: NSFW_BOT_NAME });
        if (convo.mode === "dm" && convo.peer === peer) {
          scheduleTailSync();
          scheduleReplyCounts();
        }
      }
    }
    const cached = dmFullMsgsByPeer.get(peer);
    if (cached && cached.length) {
      const idx = cached.findIndex((x) => x && ((strId && String(x.id || "") === strId) || (sender && numTs != null && (x.from === sender || x.from === "Deleted Account") && Number(x.ts) === numTs)));
      if (idx !== -1) {
        cached.splice(idx, 1);
        const sIdx = dmRenderedStartByPeer.get(peer);
        const eIdx = dmRenderedEndByPeer.get(peer);
        if (typeof sIdx === "number" && idx < sIdx) dmRenderedStartByPeer.set(peer, Math.max(0, sIdx - 1));
        if (typeof eIdx === "number" && idx < eIdx) dmRenderedEndByPeer.set(peer, Math.max(0, eIdx - 1));
      }
    }
    if (isMyPost && numTs) sbDmMirrorDelete(peer, { ts: numTs, from: sender });
    if (isMyPost && isSocketReadyToSend()) {
      dmSendTo(peer, { ev: "del", id: strId, ts: numTs, from: sender });
    }
    refreshListView();
    if (sender) banNsfwOffender(sender);
    return;
  }

  // Room message replacement with deleted label (delnote)
  const tryReplaceRoomWithDelNote = () => {
    const n = findMsgDom(strId, sender, numTs) || findMsgDom(strId, "Deleted Account", numTs);
    if (n) {
      const nodeTs = Number(n.dataset.ts) || numTs;
      const nodeFrom = n.dataset.from || sender;
      const wasGrouped = n.classList.contains("grouped");
      const dnObj = {
        id: strId || n.dataset.id || "",
        ts: nodeTs,
        from: targetAuthor,
        orig: origSnap,
        by: NSFW_BOT_NAME,
        t: "delnote"
      };
      if (!n.querySelector(".dnLabel")) {
        if (nodeTs && nodeFrom) {
          rxKvDrop(nodeFrom, nodeTs);
        }
        n.replaceWith(buildDelNote(dnObj, wasGrouped));
        scheduleTailSync();
        scheduleReplyCounts();
        refreshListView();
      }
      updateQuotesForTarget(dnObj);
      return true;
    }
    return false;
  };

  if (!tryReplaceRoomWithDelNote()) {
    setTimeout(tryReplaceRoomWithDelNote, 300);
    setTimeout(tryReplaceRoomWithDelNote, 1100);
  }

  let dbReplaced = false;
  const writeDelNoteToDb = () => {
    if (dbReplaced) return;
    if (numTs && sender && (isMyPost || isAdmin() || verifiedSet.has(myName))) {
      dbReplaced = true;
      sbDeleteBy(numTs, sender)
        .then(() => sbDeleteBy(numTs, "Deleted Account"))
        .then(() => sbDeleteDelnoteByTs(numTs))
        .then(() => sbInsert({ ts: Number(numTs), sender: targetAuthor, type: "delnote", text: dnText }));
    }
  };

  const broadcastDelNote = () => {
    if (isSocketReadyToSend() && (isMyPost || isAdmin() || verifiedSet.has(myName))) {
      socket.send(JSON.stringify({
        t: "del",
        id: strId,
        snap: origSnap,
        silent: false,
        by: NSFW_BOT_NAME,
        ts: numTs,
        from: targetAuthor,
        realFrom: sender
      }));
    }
  };

  writeDelNoteToDb();
  broadcastDelNote();

  if (sender && (isMyPost || isAdmin() || verifiedSet.has(myName))) {
    sendNsfwBlockerBotReply({ id: strId, ts: numTs, from: sender });
    banNsfwOffender(sender);
  }
}

function nsfwModerateMessage(info) {
  if (!info || (!info.url && !info.blob)) return;
  const sender = info.from || myName;
  const canAct = (sender && myName && sender === myName) || isAdmin() || verifiedSet.has(myName);
  checkMediaNsfw(info.url, info.blob).then((flagged) => {
    if (!flagged) return;
    if (canAct) {
      purgeNsfwMessageEverywhere(info);
    } else {
      // Replace locally with deleted label even for non-moderators if an external NSFW image arrives
      const n = info.mode === "dm"
        ? findMsgDomIn(convo.mode === "dm" && convo.peer === info.peer ? dmMessagesEl : dmDom.get(info.peer), String(info.id || ""), sender, info.ts)
        : findMsgDom(String(info.id || ""), sender, info.ts);
      if (n && !n.querySelector(".dnLabel")) {
        const wasGrouped = n.classList.contains("grouped");
        const dnObj = {
          id: String(info.id || ""),
          ts: Number(info.ts) || null,
          from: sender,
          orig: { t: "img", text: "", url: String(info.url || ""), caption: String(info.caption || "") },
          by: NSFW_BOT_NAME,
          t: "delnote"
        };
        n.replaceWith(buildDelNote(dnObj, wasGrouped));
        scheduleTailSync();
        scheduleReplyCounts();
        updateQuotesForTarget(dnObj);
      }
    }
  }).catch(() => {});
}

function nsfwModeratePfpDraft(url, blob, expectedName) {
  if (!url) return;
  checkMediaNsfw(url, blob).then((flagged) => {
    if (!flagged) return;
    if (pfpDraft === url) {
      pfpDraft = "";
      renderPfpPreview();
    }
    const targetName = myName || expectedName || "";
    if (targetName && pfpFor(targetName) === url) {
      setPfpLocal(targetName, "");
      if (socket && socket.readyState === 1 && socket.rpc && typeof socket.rpc.removePfp === "function") {
        socket.rpc.removePfp(JSON.stringify({ name: targetName })).catch(() => {});
      }
      if (typeof syncProfilePage === "function") syncProfilePage();
      if (typeof syncSettingsPage === "function") syncSettingsPage();
      if (typeof syncBottomMenu === "function") syncBottomMenu();
    }
    if (myName) {
      banNsfwOffender(myName);
    } else {
      toast("NSFW profile photo detected and removed");
    }
  }).catch(() => {});
}

function nsfwModeratePfp(name, url, blob) {
  if (!name || !url || url === BANNED_AVATAR) return;
  checkMediaNsfw(url, blob).then((flagged) => {
    if (!flagged) return;
    if (pfpFor(name) !== url) return;
    setPfpLocal(name, "");
    const isMe = !!(myName && name.toLowerCase() === myName.toLowerCase());
    if ((isMe || isAdmin()) && socket && socket.readyState === 1 && socket.rpc && typeof socket.rpc.removePfp === "function") {
      socket.rpc.removePfp(JSON.stringify({ name })).catch(() => {});
    }
    if (typeof syncProfilePage === "function") syncProfilePage();
    if (typeof syncSettingsPage === "function") syncSettingsPage();
    if (typeof syncBottomMenu === "function") syncBottomMenu();
    if (isMe || isAdmin() || verifiedSet.has(myName)) {
      banNsfwOffender(name);
    }
  }).catch(() => {});
}

function nsfwModerateGroupIcon(url, blob) {
  if (!url) return;
  checkMediaNsfw(url, blob).then((flagged) => {
    if (!flagged) return;
    if (currentIconUrl !== url) return;
    applyIcon("");
    if (isAdmin() && socket && socket.readyState === 1 && socket.rpc && typeof socket.rpc.setIcon === "function") {
      socket.rpc.setIcon("").catch(() => {});
      toast("NSFW group icon detected and removed");
    }
    if (typeof syncProfilePage === "function") syncProfilePage();
  }).catch(() => {});
}

// Pre-warm the NSFW model on idle so background checks finish even faster
if (typeof window !== "undefined") {
  setTimeout(() => { getNsfwModel().catch(() => {}); }, 800);
}

// Last thing in the module: nothing above is in a temporal dead zone any more,
// so the first layout/list pass is safe to run (and it decides which layout the
// page starts in - phone-style or the desktop two-column one). It lives down
// here rather than next to its own definition for exactly that reason.
settingsReady = true;
bottomMenuReady = true;
applyLayoutMode();
syncSettingsPage();
syncBottomMenu();

