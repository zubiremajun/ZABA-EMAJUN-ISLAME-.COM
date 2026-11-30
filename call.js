// call.js - JAVIISLAM own group call system
// WebRTC mesh (up to 4 people) + Firestore signaling.
// Rules: only the admin (host) starts a call. Members can join only while the host is in it.
// When the host leaves, the call ends for everyone and all call data is deleted.
import {
  collection, doc, addDoc, setDoc, getDoc, getDocs, deleteDoc, onSnapshot,
  query, where, orderBy, limit, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// TURN app name and API key are NOT stored here (this file is public).
// They are stored in Firestore: collection "config", document "turn", fields: app, key
const MAX_PEOPLE = 4;
const BEAT_MS = 8000;     // host sends a "still here" signal every 8 s
const STALE_MS = 28000;   // no signal for 28 s = host is gone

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
#ocPick{display:none;position:fixed;inset:0;z-index:500;background:rgba(0,0,0,.6);align-items:center;justify-content:center;padding:20px;font-family:'Segoe UI',Tahoma,Arial,sans-serif}
#ocPick .oc-card{background:#fff;color:#111b21;border-radius:16px;width:100%;max-width:320px;padding:18px;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.4)}
@media (prefers-color-scheme: dark){#ocPick .oc-card{background:#202c33;color:#e9edef}}
#ocPick h3{margin:0 0 4px;font-size:18px}
#ocPick p{margin:0 0 14px;font-size:13px;opacity:.7}
.oc-pbtn{display:flex;align-items:center;gap:14px;width:100%;border:none;border-radius:12px;padding:14px 16px;margin-bottom:10px;font-size:16px;font-weight:700;color:#fff;background:#00a884;cursor:pointer;text-align:left}
.oc-pbtn.audio{background:#128c7e}
.oc-pbtn svg{width:26px;height:26px;fill:#fff;flex-shrink:0}
.oc-pcancel{width:100%;border:none;background:transparent;color:#ea4335;font-weight:700;font-size:15px;padding:10px;cursor:pointer}
`;

const HTML = `
<div id="ocPick">
  <div class="oc-card">
    <h3>Start a call</h3>
    <p>Everyone in the group will get the call</p>
    <button class="oc-pbtn" id="ocPickVideo"><svg viewBox="0 0 24 24"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z"/></svg>Video call</button>
    <button class="oc-pbtn audio" id="ocPickAudio"><svg viewBox="0 0 24 24"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/></svg>Audio call</button>
    <button class="oc-pcancel" id="ocPickCancel">Cancel</button>
  </div>
</div>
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
  // host presence tracking (for the "Join" bar)
  let hostUnsub = null, hostAlive = false, hostBeat = null, hostBeatAt = 0, barTimer = null;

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
  function endedByHost() {
    if (!S) return;
    alert("The admin ended the call.");
    leave();
  }

  async function join(callId, mode, hostId, preStream) {
    if (S || joining) return;
    joining = true;
    try {
      const u = getUser();
      const isHost = hostId === u.uid;
      const callRef = doc(db, "calls", callId);

      if (!isHost) {
        const cs = await getDoc(callRef);
        if (!cs.exists() || cs.data().active === false) { alert("This call has ended."); return; }
      }
      const peersCol = collection(db, "calls", callId, "peers");
      const snap = await getDocs(peersCol);
      const others = snap.docs.filter(d => d.id !== u.uid);
      if (!isHost && !others.some(d => d.id === hostId)) { alert("The admin is not in this call."); return; }
      if (others.length >= MAX_PEOPLE - 1) { alert("Call is full (max " + MAX_PEOPLE + " people)."); return; }

      const stream = preStream || await getMedia(mode);
      if (!stream) return;
      iceServers = await loadIce();

      S = { callId, uid: u.uid, name: u.name, hostId, isHost, stream, pcs: {}, pend: {}, names: {},
            unsubs: [], timers: [], hostBeat: null, hostBeatAt: Date.now() };
      showRoom();
      const lt = ensureTile(u.uid, "You");
      const lv = lt.querySelector("video");
      lv.muted = true;
      lv.classList.add("mirror");
      lv.srcObject = stream;
      lv.style.opacity = stream.getVideoTracks().length ? "1" : "0";
      lv.play().catch(() => {});

      const myRef = doc(peersCol, u.uid);
      const beat = () => setDoc(myRef, { name: u.name, mode, joinedAt: serverTimestamp(), beat: Date.now() });
      await beat();

      if (isHost) {
        // keep telling everyone "the admin is still here"
        S.timers.push(setInterval(() => { beat().catch(() => {}); }, BEAT_MS));
      } else {
        // if the call document is deleted, or the host disappears, leave at once
        S.unsubs.push(onSnapshot(callRef, (s) => {
          if (S && (!s.exists() || s.data().active === false)) endedByHost();
        }, () => {}));
        S.timers.push(setInterval(() => {
          if (S && !S.isHost && Date.now() - S.hostBeatAt > STALE_MS) endedByHost();
        }, 5000));
      }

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
        if (!S.isHost && pid === S.hostId) {
          if (ch.type === "removed") { endedByHost(); return; }
          const b = ch.doc.data().beat || 0;
          if (b !== S.hostBeat) { S.hostBeat = b; S.hostBeatAt = Date.now(); }
        }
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
    s.timers.forEach(t => clearInterval(t));
    Object.values(s.pcs).forEach(pc => { try { pc.close(); } catch (e) {} });
    s.stream.getTracks().forEach(t => t.stop());
    hideRoom();
    try {
      if (s.isHost) {
        // host leaves = call is over for everyone, delete everything
        await deleteDoc(doc(db, "calls", s.callId));
        const all = await getDocs(collection(db, "calls", s.callId, "peers"));
        await Promise.all(all.docs.map(d => deleteDoc(d.ref)));
      } else {
        await deleteDoc(doc(db, "calls", s.callId, "peers", s.uid));
      }
    } catch (e) { console.warn(e); }
    renderBar();
  }

  let picking = false;
  function askMode() {
    return new Promise((resolve) => {
      const box = $("ocPick");
      box.style.display = "flex";
      const done = (v) => {
        box.style.display = "none";
        $("ocPickVideo").onclick = null;
        $("ocPickAudio").onclick = null;
        $("ocPickCancel").onclick = null;
        box.onclick = null;
        resolve(v);
      };
      $("ocPickVideo").onclick = () => done("video");
      $("ocPickAudio").onclick = () => done("audio");
      $("ocPickCancel").onclick = () => done(null);
      box.onclick = (e) => { if (e.target === box) done(null); };
    });
  }

  // admin only: remove leftovers of old calls (for example after a closed browser)
  async function cleanupOldCalls() {
    try {
      const all = await getDocs(collection(db, "calls"));
      for (const d of all.docs) {
        const ps = await getDocs(collection(db, "calls", d.id, "peers"));
        await Promise.all(ps.docs.map(x => deleteDoc(x.ref)));
        await deleteDoc(d.ref);
      }
    } catch (e) { console.warn("cleanup failed", e); }
  }

  async function start() {
    if (S || joining || picking) return;
    picking = true;
    const mode = await askMode();   // "video", "audio", or null (Cancel = no call)
    picking = false;
    if (!mode) return;
    let stream = null, ref = null;
    try {
      const u = getUser();
      // 1) open microphone/camera first. Nobody gets any call request yet.
      stream = await getMedia(mode);
      if (!stream) return;
      // 2) only now create the call, so members can see it only after the admin is really inside
      await cleanupOldCalls();
      ref = await addDoc(collection(db, "calls"), {
        callerId: u.uid, callerName: u.name, mode, active: true, createdAt: serverTimestamp()
      });
      await join(ref.id, mode, u.uid, stream);
    } catch (e) { alert("Call failed: " + e.message); }
    if (!S) {                       // could not enter the room: clean up
      if (stream) stream.getTracks().forEach(t => t.stop());
      if (ref) deleteDoc(ref).catch(() => {});
    }
  }

  /* ---------- "Join" bar for members ---------- */
  function untrackHost() {
    if (hostUnsub) { hostUnsub(); hostUnsub = null; }
    hostAlive = false; hostBeat = null; hostBeatAt = 0;
  }
  function trackHost(callId, hostId) {
    untrackHost();
    let first = true;
    hostUnsub = onSnapshot(doc(db, "calls", callId, "peers", hostId), (snap) => {
      if (!snap.exists()) { hostAlive = false; renderBar(); return; }
      const b = snap.data().beat || 0;
      if (first) {
        // first look: alive only if the host's last signal is fresh (a few seconds old)
        first = false;
        hostBeat = b;
        hostBeatAt = Date.now();
        hostAlive = Math.abs(Date.now() - b) < 15000;
      } else if (b !== hostBeat) {
        // a new signal arrived, so the host is really there
        hostBeat = b;
        hostBeatAt = Date.now();
        hostAlive = true;
      }
      renderBar();
    }, () => { hostAlive = false; renderBar(); });
  }

  function renderBar() {
    const bar = $("ocBar");
    if (S || !lastCall || !hostAlive) { bar.style.display = "none"; return; }
    const c = lastCall.data;
    const u = getUser();
    if (c.active === false || !c.createdAt || lastCall.id === dismissedId || c.callerId === (u && u.uid)) {
      bar.style.display = "none"; return;
    }
    $("ocBarText").textContent = "\u{1F4DE} " + (c.callerName || "Admin") + " - call in progress (" + (c.mode === "audio" ? "Audio" : "Video") + ")";
    bar.style.display = "flex";
  }

  function watch() {
    if (watchUnsub) return;
    const q = query(collection(db, "calls"), orderBy("createdAt", "desc"), limit(1));
    watchUnsub = onSnapshot(q, (snap) => {
      const prevId = lastCall && lastCall.id;
      lastCall = snap.empty ? null : { id: snap.docs[0].id, data: snap.docs[0].data() };
      if (lastCall && lastCall.data.active !== false && lastCall.data.callerId) {
        if (lastCall.id !== prevId || !hostUnsub) trackHost(lastCall.id, lastCall.data.callerId);
      } else {
        untrackHost();
      }
      renderBar();
    }, (err) => console.error(err));
    barTimer = setInterval(() => {
      if (hostAlive && Date.now() - hostBeatAt > STALE_MS) { hostAlive = false; renderBar(); }
    }, 5000);
  }

  /* ---------- Buttons ---------- */
  $("ocJoin").onclick = () => {
    if (!lastCall) return;
    const lc = lastCall;
    $("ocBar").style.display = "none";
    join(lc.id, lc.data.mode, lc.data.callerId);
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
