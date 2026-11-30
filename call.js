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
#ocRoom{display:none;position:fixed;inset:0;z-index:400;background:#0b141a;flex-direction:column;color:#e9edef;font-family:'Segoe UI',Tahoma,Arial,sans-serif}
#ocRoom .oc-top{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;font-size:14px}
#ocRoom .oc-top b{font-size:15px}
.oc-grid{flex:1;min-height:0;position:relative;display:grid;gap:6px;padding:6px;grid-template-columns:1fr 1fr;grid-auto-rows:1fr}
.oc-grid.one{grid-template-columns:1fr}
.oc-grid.pip{display:block;padding:0}
.oc-grid.pip .oc-tile{position:absolute;inset:6px}
.oc-grid.pip .oc-tile.me{inset:auto;top:14px;right:14px;width:104px;height:148px;z-index:3;border:2px solid rgba(255,255,255,.18);box-shadow:0 4px 14px rgba(0,0,0,.5)}
.oc-grid.pip .oc-tile.me .oc-av span{width:54px;height:54px;font-size:22px}
.oc-grid.pip .oc-tile.me .oc-name{display:none}
.oc-tile{position:relative;background:#111b21;border-radius:16px;overflow:hidden;min-height:0;transition:box-shadow .15s}
.oc-tile.speaking{box-shadow:0 0 0 3px #00e676,0 0 18px 2px rgba(0,230,118,.55)}
.oc-tile video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:transparent}
.oc-tile video.mirror{transform:scaleX(-1)}
.oc-av{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.oc-av span{width:110px;height:110px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:46px;font-weight:800;color:#fff;background:linear-gradient(135deg,#6b21a8,#7f1d1d)}
.oc-name{position:absolute;left:8px;bottom:8px;display:flex;align-items:center;gap:6px;background:rgba(0,0,0,.55);padding:3px 10px 3px 8px;border-radius:50px;font-size:12px;color:#fff}
.oc-mic{width:14px;height:14px;fill:#aebac1}
.oc-tile.speaking .oc-mic{fill:#00e676}
.oc-ctl{padding:8px 14px calc(14px + env(safe-area-inset-bottom))}
.oc-pill{display:flex;justify-content:center;gap:14px;background:#1f2c34;border-radius:36px;padding:12px 14px}
.oc-pill button{width:54px;height:54px;border:none;border-radius:50%;background:#2e3b44;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.oc-pill button svg{width:26px;height:26px;fill:#fff}
.oc-pill button.off{background:#fff}
.oc-pill button.off svg{fill:#111b21}
.oc-pill button.end{background:#ea0038}
.oc-pill button.speaking{box-shadow:0 0 0 4px rgba(0,230,118,.55)}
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
  <div class="oc-top"><b>JAVIISLAM Call</b><span id="ocCount"></span></div>
  <div class="oc-grid" id="ocGrid"></div>
  <div class="oc-ctl"><div class="oc-pill">
    <button id="ocMic" title="Mute"></button>
    <button id="ocCam" title="Camera"></button>
    <button id="ocFlip" title="Switch camera"></button>
    <button id="ocEnd" class="end" title="End call"></button>
  </div></div>
</div>`;

const ICON = {
  mic: "M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z",
  micOff: "M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28zm-4.02.17c0-.06.02-.11.02-.17V5c0-1.66-1.34-3-3-3S9 3.34 9 5v.18l5.98 5.99zM4.27 3L3 4.27l6.01 6.01V11c0 1.66 1.33 3 2.99 3 .22 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52-2.76 0-5.3-2.1-5.3-5.1H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c.91-.13 1.77-.45 2.54-.9L19.73 21 21 19.73 4.27 3z",
  cam: "M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z",
  camOff: "M21 6.5l-4 4V7c0-.55-.45-1-1-1H9.82L21 17.18V6.5zM3.27 2L2 3.27 4.73 6H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.21 0 .39-.08.54-.18L19.73 21 21 19.73 3.27 2z",
  flip: "M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z",
  end: "M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.956.956 0 0 1-.29-.7c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"
};
const ico = (d) => '<svg viewBox="0 0 24 24"><path d="' + d + '"/></svg>';
const MIC_SVG = '<svg class="oc-mic" viewBox="0 0 24 24"><path d="' + ICON.mic + '"/></svg>';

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
  function fmtTime(ms) {
    const t = Math.floor(ms / 1000), m = Math.floor(t / 60), sec = t % 60;
    return (m < 10 ? "0" : "") + m + ":" + (sec < 10 ? "0" : "") + sec;
  }
  function updateCount() {
    const n = $("ocGrid").children.length;
    $("ocCount").textContent = (S ? fmtTime(Date.now() - S.t0) + "  \u00B7  " : "") + n + "/" + MAX_PEOPLE;
  }
  function layout() {
    const g = $("ocGrid");
    const n = g.children.length;
    g.className = "oc-grid" + (n === 2 ? " pip" : n <= 1 ? " one" : "");
    for (const t of g.children) t.classList.toggle("me", !!S && t.id === "ocT_" + S.uid);
    updateCount();
  }
  function ensureTile(uid, label) {
    let t = $("ocT_" + uid);
    if (t) return t;
    t = document.createElement("div");
    t.className = "oc-tile";
    t.id = "ocT_" + uid;
    t.innerHTML = '<div class="oc-av"><span>' + esc((label || "?").trim().charAt(0).toUpperCase() || "?") + '</span></div>' +
      '<video autoplay playsinline></video><div class="oc-name">' + MIC_SVG + esc(label) + '</div>';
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
  function setMicBtn(on) {
    $("ocMic").innerHTML = ico(on ? ICON.mic : ICON.micOff);
    $("ocMic").classList.toggle("off", !on);
  }
  function setCamBtn(on) {
    $("ocCam").innerHTML = ico(on ? ICON.cam : ICON.camOff);
    $("ocCam").classList.toggle("off", !on);
  }
  function showRoom() {
    $("ocRoom").style.display = "flex";
    setMicBtn(true);
    setCamBtn(true);
    $("ocFlip").innerHTML = ico(ICON.flip);
    $("ocEnd").innerHTML = ico(ICON.end);
    const hasVideo = S.stream.getVideoTracks().length > 0;
    $("ocCam").style.display = hasVideo ? "" : "none";
    $("ocFlip").style.display = hasVideo ? "" : "none";
    $("ocBar").style.display = "none";
  }
  function hideRoom() {
    $("ocRoom").style.display = "none";
    $("ocGrid").innerHTML = "";
    $("ocMic").classList.remove("speaking");
  }

  /* ---------- Who is speaking (tile + mic light up) ---------- */
  function startMeter(uid, stream) {
    if (!S || S.meters[uid] || !stream.getAudioTracks().length) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!S.ac) S.ac = new AC();
      if (S.ac.state === "suspended") S.ac.resume().catch(() => {});
      const src = S.ac.createMediaStreamSource(stream);
      const an = S.ac.createAnalyser();
      an.fftSize = 512;
      src.connect(an);   // not connected to the speaker, only measured
      S.meters[uid] = { src, an, buf: new Uint8Array(an.fftSize), last: 0 };
    } catch (e) { console.warn("meter failed", e); }
  }
  function stopMeter(uid) {
    if (!S || !S.meters[uid]) return;
    try { S.meters[uid].src.disconnect(); } catch (e) {}
    delete S.meters[uid];
  }
  function meterTick() {
    if (!S) return;
    const now = Date.now();
    for (const uid in S.meters) {
      const m = S.meters[uid];
      m.an.getByteTimeDomainData(m.buf);
      let sum = 0;
      for (let i = 0; i < m.buf.length; i++) { const v = (m.buf[i] - 128) / 128; sum += v * v; }
      if (Math.sqrt(sum / m.buf.length) > 0.035) m.last = now;
      const speaking = now - m.last < 400;
      const t = $("ocT_" + uid);
      if (t) t.classList.toggle("speaking", speaking);
      if (uid === S.uid) $("ocMic").classList.toggle("speaking", speaking);
    }
  }

  /* ---------- Switch front / back camera ---------- */
  async function flipCamera() {
    if (!S || S.flipping) return;
    const old = S.stream.getVideoTracks()[0];
    if (!old) return;
    S.flipping = true;
    const s = S;
    const wasOn = old.enabled;
    let target = s.facing === "user" ? "environment" : "user";
    try {
      old.stop();   // many phones cannot open two cameras at once
      let ns;
      try {
        ns = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: target }, width: { ideal: 480 }, height: { ideal: 360 } } });
      } catch (e) {
        target = s.facing;   // could not switch: bring the old camera back
        ns = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: target } } });
        alert("This phone could not switch the camera.");
      }
      const nt = ns.getVideoTracks()[0];
      nt.enabled = wasOn;
      s.stream.removeTrack(old);
      s.stream.addTrack(nt);
      Object.values(s.pcs).forEach(pc => {
        const sender = pc.getSenders().find(x => x.track === old);
        if (sender) sender.replaceTrack(nt).catch(() => {});
      });
      s.facing = target;
      const t = $("ocT_" + s.uid);
      if (t) {
        const lv = t.querySelector("video");
        lv.srcObject = s.stream;
        lv.classList.toggle("mirror", target === "user");
        lv.play().catch(() => {});
      }
    } catch (e) { console.warn("flip failed", e); alert("Camera switch failed."); }
    s.flipping = false;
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
      startMeter(pid, st);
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
    stopMeter(pid);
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
            unsubs: [], timers: [], hostBeat: null, hostBeatAt: Date.now(),
            meters: {}, ac: null, facing: "user", flipping: false, t0: Date.now() };
      showRoom();
      const lt = ensureTile(u.uid, "You");
      const lv = lt.querySelector("video");
      lv.muted = true;
      lv.classList.add("mirror");
      lv.srcObject = stream;
      lv.style.opacity = stream.getVideoTracks().length ? "1" : "0";
      lv.play().catch(() => {});
      startMeter(S.uid, stream);
      S.timers.push(setInterval(meterTick, 150));
      S.timers.push(setInterval(updateCount, 1000));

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
    try { if (s.ac) s.ac.close(); } catch (e) {}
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
    setMicBtn(t.enabled);
  };
  $("ocCam").onclick = () => {
    if (!S) return;
    const t = S.stream.getVideoTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    setCamBtn(t.enabled);
  };
  $("ocFlip").onclick = () => flipCamera();
  window.addEventListener("pagehide", () => { leave(); });

  return { start, watch, leave };
}
