const SB_URL = "https://rhjsvgyfrzxwkilqsghj.supabase.co";
const SB_KEY = "sb_publishable_mgXH_b7_EwI1JWlKjgzhvQ__yQnYJu8";
const GIPHY_KEY = "51TlBLGoCO8avcYpV5xml3Z1iEiyfVOD";
const VAPID_PUBLIC_KEY = "BL-lsgYhdq3b07nEP83QJeOj4TDE8FVZdC556WsvZxyK_n12grv0Ymj3yWNR4de_I4z0o_IefbXNjhUQQ3LNdQI";
const BROKER = "wss://broker.hivemq.com:8884/mqtt";
const USERS = ["Fatih", "Fettah", "Öbaspi", "Akçınar"];
const META_KEY = "aether_v2_meta";
const MAX_DB_FILE_CHARS = 500000;

const $ = (id) => document.getElementById(id);
let me = null, peerName = "Akçınar", mqttClient = null, peer = null, dbReady = false, idb = null, deferredPrompt = null;
let activeCall = null, pendingCall = null, localStream = null, camStream = null, screenTrack = null;
let recorder = null, audioChunks = [], replyRef = null, typingTimer = null, muted = false, camOff = false;
let ringTimer = null, callTimer = null, callSec = 0, audioCtx = null;
const msgs = new Map();

const roomOf = (a, b) => "dm:" + [a, b].map((x) => x.toLowerCase()).sort().join(":");
const peerIdOf = (name) => "aether-v2-" + name.toLowerCase().replace(/[^a-z0-9]/g, "") + "-991";

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $("installBtn").textContent = "PWA Yükle";
});

$("installBtn").onclick = async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $("installBtn").textContent = "Kuruldu";
    return;
  }
  showToast("PWA Kurulum", "Tarayıcı menüsünden 'Ana ekrana ekle / Uygulamayı yükle' seçebilirsin.");
};

function showToast(title, body) {
  const box = document.createElement("div");
  box.className = "toast";
  const st = document.createElement("strong"); st.textContent = title;
  const sp = document.createElement("span"); sp.textContent = body;
  box.append(st, sp);
  $("toastStack").appendChild(box);
  setTimeout(() => box.remove(), 4200);
}

function notifyEverywhere(title, body, room = "", kind = "message") {
  showToast(title, body);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  navigator.serviceWorker?.ready
    .then((reg) => reg.showNotification(title, { body, tag: room || "aether-live", renotify: true, data: { room, kind } }))
    .catch(() => { try { new Notification(title, { body }); } catch {} });
}

function openIDB() {
  return new Promise((resolve) => {
    if (!("indexedDB" in window)) return resolve(null);
    const req = indexedDB.open("aether_v2_db", 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("files")) req.result.createObjectStore("files"); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}
async function saveFileIDB(id, fileObj) { if (!idb || !fileObj?.data) return; try { idb.transaction("files", "readwrite").objectStore("files").put(fileObj, id); } catch {} }
function getFileIDB(id) {
  return new Promise((resolve) => {
    if (!idb) return resolve(null);
    try { const req = idb.transaction("files", "readonly").objectStore("files").get(id); req.onsuccess = () => resolve(req.result || null); req.onerror = () => resolve(null); } catch { resolve(null); }
  });
}

function status(t, cls = "") { const el = $("statusTxt"); el.textContent = t; el.className = "peer-sub " + cls; }
function saveMeta() { try { localStorage.setItem(META_KEY, JSON.stringify([...msgs.values()].slice(-400).map(({ file, ...rest }) => ({ ...rest, hasFile: Boolean(file?.data) })))); } catch {} }
async function loadMeta() {
  try { for (const m of JSON.parse(localStorage.getItem(META_KEY) || "[]")) msgs.set(m.id, { ...m, file: m.hasFile ? await getFileIDB(m.id) : null }); } catch {}
}

async function dbFetchRoom() {
  const room = roomOf(me, peerName);
  try {
    const res = await fetch(`${SB_URL}/rest/v1/messages?select=id,sender,room,text,reply_to,reactions,edited_at,deleted,pinned,ts&room=eq.${encodeURIComponent(room)}&order=ts.desc&limit=80`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } });
    if (!res.ok) return false;
    const rows = await res.json();
    for (const r of rows.reverse()) {
      const prev = msgs.get(r.id);
      const file = prev?.file || (await getFileIDB(r.id));
      msgs.set(r.id, { id: r.id, sender: r.sender, room: r.room, text: r.text || "", replyTo: r.reply_to || null, file, reactions: r.reactions || {}, editedAt: r.edited_at || null, deleted: Boolean(r.deleted), pinned: Boolean(r.pinned), receipt: prev?.receipt || "delivered", ts: Number(r.ts) || Date.now() });
    }
    dbReady = true; saveMeta(); return true;
  } catch { return false; }
}

async function dbInsert(m) {
  const safeFile = m.file?.data && m.file.data.length <= MAX_DB_FILE_CHARS ? m.file : null;
  try {
    const res = await fetch(`${SB_URL}/rest/v1/messages`, {
      method: "POST",
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ id: m.id, sender: m.sender, room: m.room, text: m.text, reply_to: m.replyTo, file_json: safeFile, reactions: m.reactions, edited_at: null, deleted: false, pinned: false, ts: m.ts })
    });
    if (res.ok) { dbReady = true; return true; }
    status(`DB ${res.status} • MQTT aktif`, "warn"); return false;
  } catch { status("DB ağ • MQTT aktif", "warn"); return false; }
}

async function dbPatch(id, patch) {
  try { await fetch(`${SB_URL}/rest/v1/messages?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(patch) }); } catch {}
}

async function triggerPush(to, title, body, room, kind = "message") {
  try { await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to, title, body, room, kind }) }); } catch {}
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function enableWebPush() {
  if (!("Notification" in window)) return;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
    await fetch(`${SB_URL}/rest/v1/push_subscriptions`, {
      method: "POST",
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ user_name: me, subscription: sub })
    });
    $("notifBtn").textContent = "Push Aktif";
    showToast("Bildirimler Açık", "Hem açıkken hem kapalıyken bildirim aktif.");
  } catch {
    $("notifBtn").textContent = "Bildirim Açık";
    showToast("Bildirim Açık", "Yerel bildirimler aktif.");
  }
}

async function searchGiphy(q = "") {
  const term = q.trim(); const grid = $("gifGrid");
  grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--sub);padding:14px;">Yükleniyor...</div>`;
  try {
    const url = term
      ? `https://api.giphy.com/v1/gifs/search?api_key=${GIPHY_KEY}&q=${encodeURIComponent(term)}&limit=24&rating=pg-13`
      : `https://api.giphy.com/v1/gifs/trending?api_key=${GIPHY_KEY}&limit=24&rating=pg-13`;
    const json = await (await fetch(url)).json();
    grid.replaceChildren();
    (json.data || []).forEach((g) => {
      const preview = g.images?.fixed_height_small?.url || g.images?.fixed_height?.url;
      const full = g.images?.downsized_medium?.url || g.images?.original?.url || preview;
      if (!full) return;
      const cell = document.createElement("div"); cell.className = "gif-cell";
      const img = document.createElement("img"); img.src = preview || full; img.loading = "lazy";
      cell.appendChild(img); cell.onclick = () => { sendMsg({ text: full }); $("gifPanel").classList.remove("open"); };
      grid.appendChild(cell);
    });
  } catch { grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--rose);padding:14px;">Giphy hatası</div>`; }
}

function openViewer(title, file) {
  $("viewerTitle").textContent = title || file.name || "Önizleme";
  const box = $("viewerBody"); box.replaceChildren();
  $("viewerDownload").href = file.data; $("viewerDownload").download = file.name || "dosya";
  if (file.type?.startsWith("image/")) { const i = document.createElement("img"); i.src = file.data; box.appendChild(i); }
  else if (file.type?.startsWith("video/")) { const v = document.createElement("video"); v.src = file.data; v.controls = true; v.autoplay = true; box.appendChild(v); }
  else if (file.type?.startsWith("audio/")) { const a = document.createElement("audio"); a.src = file.data; a.controls = true; a.autoplay = true; box.appendChild(a); }
  else if (file.type === "application/pdf") { const f = document.createElement("iframe"); f.src = file.data; box.appendChild(f); }
  else { const p = document.createElement("div"); p.style.padding = "24px"; p.textContent = "Önizleme desteklenmiyor; İndir butonunu kullan."; box.appendChild(p); }
  $("viewerModal").classList.add("open");
}

function ytId(t) { const m = (t || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/); return m ? m[1] : null; }
function isGif(t) { return /^https?:\/\/\S+\.(gif|webp)(\?\S*)?$/i.test((t || "").trim()); }

function renderContacts() {
  const wrap = $("contactList"); wrap.replaceChildren();
  USERS.filter((u) => u !== me).forEach((u) => {
    const b = document.createElement("button");
    b.className = "contact-btn" + (u === peerName ? " active" : "");
    const av = document.createElement("div"); av.className = "c-av"; av.textContent = u.slice(0, 2).toUpperCase();
    const sp = document.createElement("span"); sp.textContent = u;
    b.append(av, sp);
    b.onclick = () => { switchPeer(u); $("sidebar").classList.remove("open"); };
    wrap.appendChild(b);
  });
}

async function switchPeer(target) {
  peerName = target;
  $("peerName").textContent = peerName;
  $("peerAv").textContent = peerName.slice(0, 2).toUpperCase();
  renderContacts(); renderFeed();
  await dbFetchRoom(); renderFeed();
}

function updatePin() {
  const room = roomOf(me, peerName);
  const p = [...msgs.values()].filter((m) => m.room === room && m.pinned && !m.deleted).pop();
  if (!p) { $("pinBar").classList.remove("open"); return; }
  $("pinTxt").textContent = `📌 ${p.sender}: ${(p.text || p.file?.name || "Medya").slice(0, 80)}`;
  $("pinBar").classList.add("open");
}

function renderFeed(filter = "") {
  const room = roomOf(me, peerName);
  const q = filter.trim().toLowerCase();
  const stream = $("stream"); stream.replaceChildren();
  const list = [...msgs.values()].filter((m) => m.room === room).sort((a, b) => a.ts - b.ts);
  let hits = 0;

  for (const m of list) {
    if (q && !(m.text || "").toLowerCase().includes(q)) continue;
    hits++;
    const bubble = document.createElement("article"); bubble.className = "bubble" + (m.sender === me ? " me" : "");
    const menu = document.createElement("div"); menu.className = "hover-bar";
    const add = (lbl, fn) => { const b = document.createElement("button"); b.textContent = lbl; b.onclick = fn; menu.appendChild(b); };
    add("↩", () => { replyRef = `${m.sender}: ${(m.text || m.file?.name || "Medya").slice(0, 60)}`; $("replyTxt").textContent = replyRef; $("replyBar").classList.add("open"); $("composerInput").focus(); });
    ["👍", "😂", "❤️", "🔥"].forEach((emo) => add(emo, () => reactMsg(m.id, emo)));
    add("📌", () => pinMsg(m.id, !m.pinned));
    if (m.text && !m.deleted) add("Kopyala", () => navigator.clipboard?.writeText(m.text));
    if (m.sender === me && !m.deleted) { add("Düzenle", () => editMsg(m.id)); add("Sil", () => deleteMsg(m.id)); }
    bubble.appendChild(menu);

    const who = document.createElement("div"); who.className = "who-tag"; who.textContent = m.sender; bubble.appendChild(who);
    if (m.replyTo) { const qb = document.createElement("div"); qb.className = "quote"; qb.textContent = m.replyTo; bubble.appendChild(qb); }
    if (m.deleted) { const d = document.createElement("div"); d.className = "copy del"; d.textContent = "Bu mesaj silindi"; bubble.appendChild(d); }
    else {
      if (m.text) {
        if (isGif(m.text)) { const img = document.createElement("img"); img.className = "media-thumb"; img.src = m.text.trim(); img.onclick = () => openViewer("GIF", { name: "gif.gif", type: "image/gif", data: m.text.trim() }); bubble.appendChild(img); }
        else { const body = document.createElement("div"); body.className = "copy"; body.textContent = m.text; bubble.appendChild(body); }
        const vid = ytId(m.text);
        if (vid) { const wrap = document.createElement("div"); wrap.className = "yt"; const f = document.createElement("iframe"); f.src = `https://www.youtube.com/embed/${vid}`; f.loading = "lazy"; f.allowFullscreen = true; wrap.appendChild(f); bubble.appendChild(wrap); }
      }
      if (m.file?.data) {
        if (m.file.type?.startsWith("image/")) { const img = document.createElement("img"); img.className = "media-thumb"; img.src = m.file.data; img.onclick = () => openViewer(m.file.name, m.file); bubble.appendChild(img); }
        else { const card = document.createElement("div"); card.className = "media-card"; const n = document.createElement("span"); n.textContent = m.file.name || "Dosya"; const b = document.createElement("button"); b.textContent = "İzle / Aç"; b.onclick = () => openViewer(m.file.name, m.file); card.append(n, b); bubble.appendChild(card); }
      }
    }
    const rEntries = Object.entries(m.reactions || {}).filter(([, c]) => c > 0);
    if (rEntries.length) { const rb = document.createElement("div"); rb.className = "reacts"; rEntries.forEach(([emo, c]) => { const t = document.createElement("span"); t.className = "rpill"; t.textContent = `${emo} ${c}`; rb.appendChild(t); }); bubble.appendChild(rb); }

    const meta = document.createElement("div"); meta.className = "meta";
    const t = new Date(m.ts).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    meta.textContent = m.editedAt ? `${t} • düzenlendi` : t;
    if (m.sender === me) { const s = m.receipt || "sent"; const ticks = document.createElement("span"); ticks.className = `ticks ${s}`; ticks.textContent = s === "sent" ? "✓" : "✓✓"; meta.appendChild(ticks); }
    bubble.appendChild(meta);
    stream.appendChild(bubble);
  }
  $("searchCount").textContent = q ? `${hits} sonuç` : "";
  stream.scrollTop = stream.scrollHeight;
  updatePin();
}

async function sendMsg(payload) {
  const room = roomOf(me, peerName);
  const m = { id: crypto.randomUUID(), sender: me, room, text: payload.text || "", replyTo: replyRef || null, file: payload.file || null, reactions: {}, editedAt: null, deleted: false, pinned: false, receipt: "sent", ts: Date.now() };
  replyRef = null; $("replyBar").classList.remove("open");
  if (m.file?.data) await saveFileIDB(m.id, m.file);
  msgs.set(m.id, m); saveMeta(); renderFeed($("searchInput").value);
  mqttClient?.publish("aether-v2/chat", JSON.stringify(m));
  triggerPush(peerName, me, m.text || m.file?.name || "Yeni mesaj", room, "message");
  const ok = await dbInsert(m);
  if (ok) { m.receipt = "delivered"; saveMeta(); renderFeed($("searchInput").value); status("Senkron • Supabase + MQTT", "ok"); }
}

async function reactMsg(id, emo) { const m = msgs.get(id); if (!m) return; m.reactions[emo] = (m.reactions[emo] || 0) + 1; saveMeta(); renderFeed(); mqttClient?.publish("aether-v2/sync", JSON.stringify({ type: "react", id, reactions: m.reactions })); await dbPatch(id, { reactions: m.reactions }); }
async function editMsg(id) { const m = msgs.get(id); if (!m) return; const next = prompt("Düzenle:", m.text); if (!next?.trim()) return; m.text = next.trim(); m.editedAt = Date.now(); saveMeta(); renderFeed(); mqttClient?.publish("aether-v2/sync", JSON.stringify({ type: "edit", id, text: m.text, editedAt: m.editedAt })); await dbPatch(id, { text: m.text, edited_at: m.editedAt }); }
async function deleteMsg(id) { const m = msgs.get(id); if (!m) return; m.deleted = true; saveMeta(); renderFeed(); mqttClient?.publish("aether-v2/sync", JSON.stringify({ type: "delete", id })); await dbPatch(id, { deleted: true }); }
async function pinMsg(id, pinned) { const m = msgs.get(id); if (!m) return; m.pinned = pinned; saveMeta(); renderFeed(); mqttClient?.publish("aether-v2/sync", JSON.stringify({ type: "pin", id, pinned })); await dbPatch(id, { pinned }); }

function ring(on) {
  clearInterval(ringTimer); ringTimer = null; if (!on) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => { const o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.frequency.value = 780; g.gain.value = 0.06; o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.22); };
    beep(); ringTimer = setInterval(beep, 1050);
  } catch {}
}

function startCallTimer() {
  clearInterval(callTimer); callSec = 0; $("callTimer").textContent = "00:00";
  callTimer = setInterval(() => {
    callSec++;
    const mm = String(Math.floor(callSec / 60)).padStart(2, "0");
    const ss = String(callSec % 60).padStart(2, "0");
    $("callTimer").textContent = `${mm}:${ss}`;
  }, 1000);
}

function initPeer() {
  peer = new Peer(peerIdOf(me));
  peer.on("call", (call) => {
    pendingCall = call;
    const caller = call.metadata?.from || peerName;
    $("ringAv").textContent = caller.slice(0, 2).toUpperCase();
    $("ringTitle").textContent = call.metadata?.video ? "Gelen Görüntülü Arama" : "Gelen Sesli Arama";
    $("ringSub").textContent = `${caller} arıyor`;
    $("ringModal").classList.add("open"); ring(true);
    notifyEverywhere(caller, call.metadata?.video ? "Görüntülü arıyor..." : "Sesli arıyor...", roomOf(me, caller), "call");
  });
}

function openCall(stream, title) {
  localStream = stream; muted = false; camOff = false; screenTrack = null;
  $("muteBtn").textContent = "Mikrofon Kapat";
  $("camToggleBtn").textContent = "Kamera Kapat";
  $("shareBtn").textContent = "Ekran Paylaş";
  $("localVid").srcObject = stream;
  $("callTitle").textContent = title;
  $("callModal").classList.add("open");
  startCallTimer();
}

function hangup() {
  ring(false); clearInterval(callTimer);
  const c = activeCall; activeCall = null; c?.close();
  screenTrack?.stop(); screenTrack = null;
  localStream?.getTracks().forEach((t) => t.stop()); localStream = null;
  $("localVid").srcObject = null; $("remoteVid").srcObject = null;
  $("callModal").classList.remove("open");
}

async function callPeer(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video });
  openCall(stream, video ? `${peerName} • Görüntülü` : `${peerName} • Sesli`);
  triggerPush(peerName, me, video ? "Görüntülü arama başlatıldı" : "Sesli arama başlatıldı", roomOf(me, peerName), "call");
  const call = peer.call(peerIdOf(peerName), stream, { metadata: { video, from: me } });
  activeCall = call;
  call.on("stream", (remote) => { $("remoteVid").srcObject = remote; });
  call.on("close", () => { if (activeCall === call) hangup(); });
}

async function boot(who) {
  me = who;
  peerName = USERS.find((u) => u !== who) || "Akçınar";
  $("auth").style.display = "none"; $("app").style.display = "block";
  $("meName").textContent = me;
  $("peerName").textContent = peerName;
  $("peerAv").textContent = peerName.slice(0, 2).toUpperCase();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  idb = await openIDB(); await loadMeta(); renderContacts(); renderFeed(); initPeer();
  await dbFetchRoom(); renderFeed();

  if (window.supabase) {
    const sb = window.supabase.createClient(SB_URL, SB_KEY);
    sb.channel("aether-v2-rt").on("postgres_changes", { event: "*", schema: "public", table: "messages" }, async (p) => {
      const r = p.new; if (!r?.id) return;
      const prev = msgs.get(r.id);
      const file = prev?.file || (await getFileIDB(r.id));
      msgs.set(r.id, { id: r.id, sender: r.sender, room: r.room || roomOf(r.sender, me), text: r.text || "", replyTo: r.reply_to || null, file, reactions: r.reactions || {}, editedAt: r.edited_at || null, deleted: Boolean(r.deleted), pinned: Boolean(r.pinned), receipt: prev?.receipt || "read", ts: Number(r.ts) || Date.now() });
      saveMeta(); renderFeed($("searchInput").value);
    }).subscribe();
  }

  mqttClient = mqtt.connect(BROKER);
  mqttClient.on("connect", () => {
    status(dbReady ? "Senkron • Supabase + MQTT" : "Yerel + MQTT", dbReady ? "ok" : "warn");
    mqttClient.subscribe(["aether-v2/chat", "aether-v2/typing", "aether-v2/sync"]);
  });

  mqttClient.on("message", async (topic, raw) => {
    try {
      const d = JSON.parse(raw.toString());
      if (topic === "aether-v2/chat" && d?.id) {
        if (d.file?.data) await saveFileIDB(d.id, d.file);
        const isIncoming = d.sender !== me;
        msgs.set(d.id, { ...d, receipt: isIncoming ? "read" : (msgs.get(d.id)?.receipt || "delivered") });
        saveMeta(); renderFeed($("searchInput").value);
        if (isIncoming) {
          notifyEverywhere(d.sender, d.text || d.file?.name || "Yeni mesaj", d.room, "message");
          if (d.room === roomOf(me, peerName)) mqttClient?.publish("aether-v2/sync", JSON.stringify({ type: "read", by: me, ids: [d.id] }));
        }
      } else if (topic === "aether-v2/typing" && d.sender !== me && d.room === roomOf(me, peerName)) {
        status(`${d.sender} yazıyor...`, "ok"); clearTimeout(typingTimer);
        typingTimer = setTimeout(() => status(dbReady ? "Senkron • Supabase + MQTT" : "Yerel + MQTT", dbReady ? "ok" : "warn"), 1600);
      } else if (topic === "aether-v2/sync") {
        if (d.type === "read" && d.by !== me && Array.isArray(d.ids)) { d.ids.forEach((id) => { const m = msgs.get(id); if (m && m.sender === me) m.receipt = "read"; }); saveMeta(); renderFeed(); return; }
        const m = msgs.get(d.id); if (!m) return;
        if (d.type === "react") m.reactions = d.reactions;
        if (d.type === "edit") { m.text = d.text; m.editedAt = d.editedAt; }
        if (d.type === "delete") m.deleted = true;
        if (d.type === "pin") m.pinned = d.pinned;
        saveMeta(); renderFeed();
      }
    } catch {}
  });
}

document.querySelectorAll(".who-btn").forEach((b) => (b.onclick = () => boot(b.dataset.who)));
$("openSidebar").onclick = () => $("sidebar").classList.add("open");
$("closeSidebar").onclick = () => $("sidebar").classList.remove("open");
$("notifBtn").onclick = enableWebPush;
$("viewerClose").onclick = () => { $("viewerBody").replaceChildren(); $("viewerModal").classList.remove("open"); };
$("sendBtn").onclick = () => { const t = $("composerInput").value.trim(); if (!t) return; $("composerInput").value = ""; sendMsg({ text: t }); };
$("composerInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("sendBtn").click(); else mqttClient?.publish("aether-v2/typing", JSON.stringify({ sender: me, room: roomOf(me, peerName) })); });
$("cancelReply").onclick = () => { replyRef = null; $("replyBar").classList.remove("open"); };
$("unpinBtn").onclick = () => { const p = [...msgs.values()].filter((m) => m.pinned).pop(); if (p) pinMsg(p.id, false); };
$("searchBtn").onclick = () => { $("searchBar").classList.toggle("open"); $("searchInput").focus(); };
$("searchInput").oninput = (e) => renderFeed(e.target.value);
$("gifBtn").onclick = () => { $("gifPanel").classList.toggle("open"); if ($("gifPanel").classList.contains("open")) searchGiphy($("gifInput").value); };
$("gifClose").onclick = () => $("gifPanel").classList.remove("open");
let gifDeb = null; $("gifInput").oninput = (e) => { clearTimeout(gifDeb); gifDeb = setTimeout(() => searchGiphy(e.target.value), 280); };
$("fileBtn").onclick = () => $("fileInput").click();
$("fileInput").onchange = (e) => { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => sendMsg({ file: { name: f.name, type: f.type, data: r.result } }); r.readAsDataURL(f); e.target.value = ""; };
$("micBtn").onclick = async () => {
  if (recorder && recorder.state === "recording") { recorder.stop(); $("micBtn").classList.remove("rec"); $("micBtn").textContent = "Ses"; return; }
  const s = await navigator.mediaDevices.getUserMedia({ audio: true }); audioChunks = []; recorder = new MediaRecorder(s);
  recorder.ondataavailable = (e) => audioChunks.push(e.data);
  recorder.onstop = () => { const b = new Blob(audioChunks, { type: "audio/webm" }); const r = new FileReader(); r.onload = () => sendMsg({ file: { name: "ses.webm", type: "audio/webm", data: r.result } }); r.readAsDataURL(b); s.getTracks().forEach((t) => t.stop()); };
  recorder.start(); $("micBtn").classList.add("rec"); $("micBtn").textContent = "Durdur";
};
$("camBtn").onclick = async () => { camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); $("camVideo").srcObject = camStream; $("camModal").classList.add("open"); };
$("snapBtn").onclick = () => { const v = $("camVideo"), c = document.createElement("canvas"); c.width = v.videoWidth || 640; c.height = v.videoHeight || 480; c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); sendMsg({ file: { name: `foto-${Date.now()}.jpg`, type: "image/jpeg", data: c.toDataURL("image/jpeg", 0.78) } }); $("camClose").click(); };
$("camClose").onclick = () => { camStream?.getTracks().forEach((t) => t.stop()); camStream = null; $("camModal").classList.remove("open"); };
$("voiceBtn").onclick = () => callPeer(false);
$("vidBtn").onclick = () => callPeer(true);
$("acceptBtn").onclick = async () => {
  ring(false); if (!pendingCall) return;
  const call = pendingCall; pendingCall = null; $("ringModal").classList.remove("open");
  const video = Boolean(call.metadata?.video);
  const s = await navigator.mediaDevices.getUserMedia({ audio: true, video });
  openCall(s, video ? "Görüntülü Arama" : "Sesli Arama");
  call.answer(s); activeCall = call;
  call.on("stream", (r) => { $("remoteVid").srcObject = r; });
  call.on("close", () => { if (activeCall === call) hangup(); });
};
$("rejectBtn").onclick = () => { ring(false); pendingCall?.close(); pendingCall = null; $("ringModal").classList.remove("open"); };
$("muteBtn").onclick = () => { if (!localStream) return; muted = !muted; localStream.getAudioTracks().forEach((t) => (t.enabled = !muted)); $("muteBtn").textContent = muted ? "Mikrofon Aç" : "Mikrofon Kapat"; };
$("camToggleBtn").onclick = () => { if (!localStream) return; camOff = !camOff; localStream.getVideoTracks().forEach((t) => (t.enabled = !camOff)); $("camToggleBtn").textContent = camOff ? "Kamera Aç" : "Kamera Kapat"; };
$("shareBtn").onclick = async () => {
  if (!activeCall?.peerConnection) return;
  const sender = activeCall.peerConnection.getSenders().find((s) => s.track?.kind === "video");
  if (!sender) return;
  if (screenTrack) {
    const camS = await navigator.mediaDevices.getUserMedia({ video: true });
    const t = camS.getVideoTracks()[0]; await sender.replaceTrack(t);
    screenTrack.stop(); screenTrack = null; $("localVid").srcObject = camS; $("shareBtn").textContent = "Ekran Paylaş"; return;
  }
  const disp = await navigator.mediaDevices.getDisplayMedia({ video: true });
  screenTrack = disp.getVideoTracks()[0]; await sender.replaceTrack(screenTrack);
  $("localVid").srcObject = disp; $("shareBtn").textContent = "Kameraya Dön";
  screenTrack.onended = () => $("shareBtn").click();
};
$("hangupBtn").onclick = hangup;
$("wipeBtn").onclick = () => { localStorage.removeItem(META_KEY); msgs.clear(); renderFeed(); };
