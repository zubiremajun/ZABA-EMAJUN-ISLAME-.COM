// call.js - JAVIISLAM own group call system
// WebRTC mesh (up to 4 people, everyone can talk and hear) + Firestore signaling.
// Same file is used by dashboard.html and admin.html.
import {
  collection, doc, addDoc, setDoc, getDoc, getDocs, deleteDoc, onSnapshot,
  query, where, orderBy, limit, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

/* ================= SETTINGS ================= */
// TURN app name and API key are NOT stored here (this file is public).
// They are stored in Firestore: collection "config", document "turn", fields: app, key
const MAX_PEOPLE = 4;
const BAR_MAX_AGE_MS = 60 * 60 * 1000; // show "join" bar for calls newer than 1 hour
/* ============================================ */

const CSS = `
#ocRoom{display:none;position:fixed;inset:0;z-index:400;background:#0b0b12;flex-direction:column;color:#fff;font-family:'Segoe UI',Tahoma,Arial,sans-serif}
#ocRoom .oc-top{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:#1f2937;font-size:14px}
.oc-grid{flex:1;min-height:0;display:grid;gap:6px;padding:6px;grid-template-columns:1fr 1fr;grid-auto-rows:1fr}
.oc-grid.one{grid-template-columns:1fr}
.oc-tile{position:relative;background:#1b1b2b;border-radius:12px;overflow:hidden;min-height:0}
.oc-tile video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:transparent}
.oc-tile video.mirror{transform:scaleX(-1)}
.oc-av{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:48px;font-weight:800;color:#fff;background:linear-gradient(135deg,#6b21a8,#7f1d1d)}
.oc-name{position:absolute;left:8px;bottom:8px;background:rgba(0,0,0,.55);padding:3px 10px;border-radius:50px;font-size:12px}
.oc-ctl{display:flex;justify-content:center;gap:16px;padding:12px 10px calc(14px + env(safe-area-inset-bottom));background:#111827}
.oc-ctl button{width:56px;height:56px;border:none;border-radius:50%;font-size:24px;background:#374151;color:#fff;cursor:pointer}
.oc-ctl button.off{background:#92400e}
.oc-ctl button.end{background:#b91c3c}
#ocBar{display:none;position:fixed;top:0;left:0;right:0;z-index:300;background:#15803d;color:#fff;padding:12px 16px;align-items:center;justify-content:space-between;gap:10px;font-weight:700;font-size:14px;box-shadow:0 4px 14px rgba(0,0,0,.3)}
#ocBar button{border:none;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer}
`;

const HTML = `
<div id="ocBar">
  <span id="ocBarText"></span>
  <span><button id="ocJoin" style="background:#fff;color:#15803d">Join</button>
  <button id="ocX" style="background:#b91c3c;color:#fff">&#10005;</button></span>
</div>
<div id="ocRoom">
  <div class="oc-top"><b>&#128222; JAVIISLAM Call</b><span id="ocCount"></span></div>
  <div class="oc-grid" id="ocGrid"></div>
  <div class="oc-ctl">
    <button id="ocMic" title="Mute">&#127908;</button>
    <button id="ocCam" title="Camera">&#128247;</button>
    <button id="ocEnd" class="end" title="Leave">&#128245;</button>
  </div>
</div>`;

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const $ = (id) => document.getElementById(id);

export function initCalls({ db, getUser }) {
  if (!$("ocRoom")) {
    const st = document.createElement("style");
    st.textContent = CSS;
    document.head.appendChild(st);
    document.body.insertAdjacentHTML("beforeend", HTML);
  }

  let S = null;            // active call session
  let joining = false;
  let iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  let watchUnsub = null;
  let lastCall = null;     // { id, data }
  let dismissedId = null;

  async function loadIce() {
    let list = [{ urls: "stun:stun.l.google.com:19302" }];
    try {
      const cfg = await getDoc(doc(db, "config", "turn"));
      if (cfg.exists()) {
        const { app, key } = cfg.data();
        if (app && key) {
          const r = await fetch("https://" + app + ".metered.live/api/v1/turn/credentials?apiKey=" + encodeURIComponent(key));
          const t = await r.json();
          if (Array.isArray(t)) list = list.concat(t);
        }
      }
    } catch (e) { console.warn("TURN config failed, using STUN only", e); }
    return list;
  }

  async function getMedia(mode) {
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (mode === "video") {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio, video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 360 } } });
      } catch (e) { /* fall back to audio only */ }
    }
    try {
      return await navigator.mediaDevices.getUserMedia({ audio, video: false });
    } catch (e) {
      alert("Microphone permission is needed for calls. Please allow it and try again.");
      return null;
    }
  }

  /* ---------- UI ---------- */
  function layout() {
    const n = $("ocGrid").children.length;
    $("ocGrid").className = "oc-grid" + (n <= 2 ? " one" : "");
    $("ocCount").textContent = n + "/" + MAX_PEOPLE;
  }
  function ensureTile(uid, label) {
    let t = $("ocT_" + uid);
    if (t) return t;
    t = document.createElement("div");
    t.className = "oc-tile";
    t.id = "ocT_" + uid;
    t.innerHTML = '<div class="oc-av">' + esc((label || "?").trim().charAt(0).toUpperCase() || "?") + '</div>' +
      '<video autoplay playsinline></video><div class="oc-name">' + esc(label) + '</div>';
    $("ocGrid").appendChild(t);
    layout();
    return t;
  }
  function setTileStream(uid, stream, label) {
    const v = ensureTile(uid, label).querySelector("video");
    v.srcObject = stream;
    v.style.opacity = stream.getVideoTracks().length ? "1" : "0";
    v.play().catch(() => {});
  }
  function removeTile(uid) {
    const t = $("ocT_" + uid);
    if (t) t.remove();
    layout();
  }
  function showRoom() {
    $("ocRoom").style.display = "flex";
    $("ocMic").textContent = "\u{1F3A4}"; $("ocMic").classList.remove("off");
    $("ocCam").textContent = "\u{1F4F7}"; $("ocCam").classList.remove("off");
    $("ocCam").style.display = S.stream.getVideoTracks().length ? "" : "none";
    $("ocBar").style.display = "none";
  }
  function hideRoom() {
    $("ocRoom").style.display = "none";
    $("ocGrid").innerHTML = "";
  }

  /* ---------- Signaling ---------- */
  function sendSignal(to, type, data) {
    if (!S) return;
    return addDoc(collection(db, "calls", S.callId, "signals"), {
      from: S.uid, fromName: S.name, to, type, data: JSON.stringify(data), createdAt: serverTimestamp()
    }).catch(e => console.warn("signal failed", e));
  }

  function createPc(pid, label) {
    const pc = new RTCPeerConnection({ iceServers });
    S.pcs[pid] = pc;
    S.pend[pid] = [];
    S.stream.getTracks().forEach(t => pc.addTrack(t, S.stream));
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal(pid, "ice", e.candidate.toJSON()); };
    pc.ontrack = (e) => {
      const st = e.streams[0] || new MediaStream([e.track]);
      setTileStream(pid, st, S && S.names[pid] || label || "Member");
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" && S && S.uid > pid) {
        pc.createOffer({ iceRestart: true })
          .then(o => pc.setLocalDescription(o).then(() => sendSignal(pid, "offer", { type: o.type, sdp: o.sdp })))
          .catch(() => {});
      }
    };
    ensureTile(pid, label || "Member");
    return pc;
  }

  async function makeOffer(pid) {
    const pc = S && S.pcs[pid];
    if (!pc) return;
    try {
      const o = await pc.createOffer();
      await pc.setLocalDescription(o);
      sendSignal(pid, "offer", { type: o.type, sdp: o.sdp });
    } catch (e) { console.warn("offer failed", e); }
  }

  async function flushIce(pid) {
    const pc = S && S.pcs[pid];
    if (!pc) return;
    const list = S.pend[pid] || [];
    S.pend[pid] = [];
    for (const c of list) { try { await pc.addIceCandidate(c); } catch (e) {} }
  }

  async function handleSignal(sig) {
    if (!S) return;
    const callId = S.callId;
    try {
      const data = JSON.parse(sig.data);
      if (sig.fromName) S.names[sig.from] = sig.fromName;
      const pc = S.pcs[sig.from] || createPc(sig.from, sig.fromName);
      if (sig.type === "offer") {
        await pc.setRemoteDescription(data);
        await flushIce(sig.from);
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        sendSignal(sig.from, "answer", { type: ans.type, sdp: ans.sdp });
      } else if (sig.type === "answer") {
        await pc.setRemoteDescription(data);
        await flushIce(sig.from);
      } else if (sig.type === "ice") {
        if (pc.remoteDescription) { await pc.addIceCandidate(data); }
        else { (S.pend[sig.from] = S.pend[sig.from] || []).push(data); }
      }
    } catch (e) { console.warn("signal error", e); }
    deleteDoc(doc(db, "calls", callId, "signals", sig.id)).catch(() => {});
  }

  function closePeer(pid) {
    if (!S) return;
    const pc = S.pcs[pid];
    if (pc) { try { pc.close(); } catch (e) {} }
    delete S.pcs[pid];
    delete S.pend[pid];
    removeTile(pid);
  }

  /* ---------- Join / Leave ---------- */
  async function join(callId, mode) {
    if (S || joining) return;
    joining = true;
    try {
      const u = getUser();
      const peersCol = collection(db, "calls", callId, "peers");
      const snap = await getDocs(peersCol);
      const others = snap.docs.filter(d => d.id !== u.uid);
      if (others.length >= MAX_PEOPLE - 1) { alert("Call is full (max " + MAX_PEOPLE + " people)."); return; }

      const stream = await getMedia(mode);
      if (!stream) return;
      iceServers = await loadIce();

      S = { callId, uid: u.uid, name: u.name, stream, pcs: {}, pend: {}, names: {}, unsubs: [] };
      showRoom();
      const lt = ensureTile(u.uid, "You");
      const lv = lt.querySelector("video");
      lv.muted = true;
      lv.classList.add("mirror");
      lv.srcObject = stream;
      lv.style.opacity = stream.getVideoTracks().length ? "1" : "0";
      lv.play().catch(() => {});

      await setDoc(doc(peersCol, u.uid), { name: u.name, mode, joinedAt: serverTimestamp() });

      // messages sent to me
      S.unsubs.push(onSnapshot(
        query(collection(db, "calls", callId, "signals"), where("to", "==", u.uid)),
        (s) => s.docChanges().forEach(ch => {
          if (ch.type === "added") handleSignal({ id: ch.doc.id, ...ch.doc.data() });
        }),
        (err) => console.warn("signals listen error", err)
      ));

      // people in the call
      S.unsubs.push(onSnapshot(peersCol, (s) => s.docChanges().forEach(ch => {
        if (!S) return;
        const pid = ch.doc.id;
        if (pid === S.uid) return;
        if (ch.type === "removed") { closePeer(pid); return; }
        if (ch.type === "added") {
          const nm = ch.doc.data().name || "Member";
          S.names[pid] = nm;
          const fresh = !S.pcs[pid];
          if (fresh) createPc(pid, nm);
          // the person with the larger id starts the connection (no clash)
          if (fresh && S.uid > pid) makeOffer(pid);
        }
      }), (err) => console.warn("peers listen error", err)));
    } catch (e) {
      alert("Call error: " + e.message);
      if (S) leave();
    } finally {
      joining = false;
      renderBar();
    }
  }

  async function leave() {
    if (!S) return;
    const s = S;
    S = null;
    s.unsubs.forEach(f => { try { f(); } catch (e) {} });
    Object.values(s.pcs).forEach(pc => { try { pc.close(); } catch (e) {} });
    s.stream.getTracks().forEach(t => t.stop());
    hideRoom();
    try {
      await deleteDoc(doc(db, "calls", s.callId, "peers", s.uid));
      const left = await getDocs(collection(db, "calls", s.callId, "peers"));
      if (left.empty) await deleteDoc(doc(db, "calls", s.callId));
    } catch (e) { console.warn(e); }
    renderBar();
  }

  async function start() {
    if (S || joining) return;
    const mode = confirm("OK = Video call\nCancel = Audio call") ? "video" : "audio";
    try {
      const u = getUser();
      const ref = await addDoc(collection(db, "calls"), {
        callerId: u.uid, callerName: u.name, mode, active: true, createdAt: serverTimestamp()
      });
      await join(ref.id, mode);
    } catch (e) { alert("Call failed: " + e.message); }
  }

  /* ---------- Incoming call bar ---------- */
  function renderBar() {
    const bar = $("ocBar");
    if (S || !lastCall) { bar.style.display = "none"; return; }
    const c = lastCall.data;
    if (!c.createdAt || lastCall.id === dismissedId) { bar.style.display = "none"; return; }
    if (Date.now() - c.createdAt.seconds * 1000 > BAR_MAX_AGE_MS) { bar.style.display = "none"; return; }
    $("ocBarText").textContent = "\u{1F4DE} " + (c.callerName || "Member") + " - call in progress (" + (c.mode === "audio" ? "Audio" : "Video") + ")";
    bar.style.display = "flex";
  }

  function watch() {
    if (watchUnsub) return;
    const q = query(collection(db, "calls"), orderBy("createdAt", "desc"), limit(1));
    watchUnsub = onSnapshot(q, (snap) => {
      lastCall = snap.empty ? null : { id: snap.docs[0].id, data: snap.docs[0].data() };
      renderBar();
    }, (err) => console.error(err));
  }

  /* ---------- Buttons ---------- */
  $("ocJoin").onclick = () => {
    if (!lastCall) return;
    const lc = lastCall;
    $("ocBar").style.display = "none";
    join(lc.id, lc.data.mode);
  };
  $("ocX").onclick = () => { if (lastCall) dismissedId = lastCall.id; $("ocBar").style.display = "none"; };
  $("ocEnd").onclick = () => leave();
  $("ocMic").onclick = () => {
    if (!S) return;
    const t = S.stream.getAudioTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    $("ocMic").textContent = t.enabled ? "\u{1F3A4}" : "\u{1F507}";
    $("ocMic").classList.toggle("off", !t.enabled);
  };
  $("ocCam").onclick = () => {
    if (!S) return;
    const t = S.stream.getVideoTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    $("ocCam").classList.toggle("off", !t.enabled);
  };
  window.addEventListener("pagehide", () => { leave(); });

  return { start, watch, leave };
}
