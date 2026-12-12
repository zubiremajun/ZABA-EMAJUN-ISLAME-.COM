/* idcard.js - JAVIISLAM TECH & LOGISTICS
   Put this file in the SAME folder as your html files (next to call.js and firebase-config.js). */

export const COMPANY = "JAVIISLAM TECH & LOGISTICS";
export const LOGO_URL = "https://i.postimg.cc/28NBQ4WH/1781359235072-removebg-preview.png";

const W = 648, H = 1028; // card ratio 54 x 85.6 mm
const C = { maroon: "#7f1d1d", purple: "#6b21a8", gold: "#c9a24b", text: "#1f2937", muted: "#6b7280" };

/* ---------- libraries (loaded only when needed) ---------- */
function loadScript(src, check) {
  return new Promise((res, rej) => {
    if (check()) return res();
    const s = document.createElement("script");
    s.src = src; s.onload = () => res();
    s.onerror = () => rej(new Error("Could not load " + src));
    document.head.appendChild(s);
  });
}
async function loadLibs() {
  await Promise.all([
    loadScript("https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js", () => window.qrcode),
    loadScript("https://cdnjs.cloudflare.com/ajax/libs/jsbarcode/3.11.6/JsBarcode.all.min.js", () => window.JsBarcode),
    loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf)
  ]);
}

/* ---------- 11 digit ID ---------- */
export function make11DigitId() {
  const b = new Uint8Array(11);
  crypto.getRandomValues(b);
  let s = String(1 + (b[0] % 9)); // never starts with 0
  for (let i = 1; i < 11; i++) s += String(b[i] % 10);
  return s;
}

/* ---------- photo: crop to 4:5 and shrink (small enough for Firestore) ---------- */
export function photoToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const tw = 480, th = 600;
      const c = document.createElement("canvas"); c.width = tw; c.height = th;
      const r = Math.max(tw / img.width, th / img.height);
      const sw = tw / r, sh = th / r;
      c.getContext("2d").drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, tw, th);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => reject(new Error("Invalid image"));
    img.src = url;
  });
}

/* ---------- drawing helpers ---------- */
function loadImage(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const i = new Image();
    if (!src.startsWith("data:")) i.crossOrigin = "anonymous";
    i.onload = () => res(i);
    i.onerror = () => res(null);
    i.src = src;
  });
}
function rr(x, px, py, w, h, r) {
  x.beginPath();
  x.moveTo(px + r, py);
  x.arcTo(px + w, py, px + w, py + h, r);
  x.arcTo(px + w, py + h, px, py + h, r);
  x.arcTo(px, py + h, px, py, r);
  x.arcTo(px, py, px + w, py, r);
  x.closePath();
}
function cover(x, img, px, py, w, h) {
  const r = Math.max(w / img.width, h / img.height);
  const sw = w / r, sh = h / r;
  x.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, px, py, w, h);
}
function fit(x, text, maxW, size, weight = "bold", min = 14) {
  let s = size;
  do { x.font = weight + " " + s + "px Arial"; if (x.measureText(text).width <= maxW) break; s -= 2; } while (s > min);
}
function wrap(x, text, maxW) {
  const words = String(text || "—").split(/\s+/);
  const lines = []; let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (x.measureText(t).width <= maxW) cur = t;
    else { if (cur) lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function fmtDate(v) {
  if (!v) return "—";
  const d = new Date(v + "T00:00:00");
  return isNaN(d) ? v : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
function mk() {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
  return [c, x];
}
function header(x, h) {
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, C.maroon); g.addColorStop(1, C.purple);
  x.fillStyle = g; x.fillRect(0, 0, W, h);
  x.fillStyle = C.gold; x.fillRect(0, h, W, 8);
}
function frame(x) {
  x.strokeStyle = C.gold; x.lineWidth = 6; x.strokeRect(3, 3, W - 6, H - 6);
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, C.maroon); g.addColorStop(1, C.purple);
  x.fillStyle = g; x.fillRect(0, H - 22, W, 22);
}

/* ---------- build front + back ---------- */
export async function renderCard(d) {
  await loadLibs();
  const [logo, photo] = await Promise.all([loadImage(LOGO_URL), loadImage(d.photo)]);
  const id = String(d.idNumber || "00000000000");

  /* ===== FRONT ===== */
  const [front, f] = mk();
  header(f, 175);

  // logo (left) + company name beside it
  f.beginPath(); f.arc(95, 88, 58, 0, Math.PI * 2); f.fillStyle = "#fff"; f.fill();
  if (logo) { f.save(); f.beginPath(); f.arc(95, 88, 54, 0, Math.PI * 2); f.clip(); cover(f, logo, 41, 34, 108, 108); f.restore(); }
  f.lineWidth = 5; f.strokeStyle = C.gold; f.beginPath(); f.arc(95, 88, 58, 0, Math.PI * 2); f.stroke();
  f.fillStyle = "#fff"; f.textAlign = "left";
  f.font = "bold 44px Arial"; f.fillText("JAVIISLAM", 175, 86);
  f.font = "bold 25px Arial"; f.fillText("TECH & LOGISTICS", 175, 124);

  // member photo
  const px = 189, py = 215, pw = 270, ph = 340;
  f.save(); rr(f, px, py, pw, ph, 18); f.clip();
  if (photo) cover(f, photo, px, py, pw, ph);
  else {
    f.fillStyle = "#e5e7eb"; f.fillRect(px, py, pw, ph);
    f.fillStyle = C.muted; f.font = "bold 110px Arial"; f.textAlign = "center";
    f.fillText((d.name || "?").charAt(0).toUpperCase(), px + pw / 2, py + ph / 2 + 40);
  }
  f.restore();
  f.lineWidth = 6; f.strokeStyle = C.gold; rr(f, px, py, pw, ph, 18); f.stroke();

  // company name (big) under photo, then member name
  f.textAlign = "center";
  f.fillStyle = C.maroon; fit(f, COMPANY, 580, 34); f.fillText(COMPANY, W / 2, 605);
  f.fillStyle = C.gold; f.fillRect(90, 622, W - 180, 4);
  f.fillStyle = C.text; const nm = String(d.name || "").toUpperCase(); fit(f, nm, 580, 44); f.fillText(nm, W / 2, 678);
  f.fillStyle = C.purple; f.font = "bold 32px 'Courier New', monospace"; f.fillText("ID: " + id, W / 2, 725);

  // date of birth + birth place
  f.textAlign = "left";
  f.fillStyle = C.muted; f.font = "bold 21px Arial"; f.fillText("DATE OF BIRTH", 60, 782);
  f.fillStyle = C.text; fit(f, fmtDate(d.dob), 300, 26); f.fillText(fmtDate(d.dob), 260, 782);
  f.fillStyle = C.muted; f.font = "bold 21px Arial"; f.fillText("BIRTH PLACE", 60, 830);
  f.fillStyle = C.text; fit(f, d.birthPlace || "—", 340, 26); f.fillText(d.birthPlace || "—", 260, 830);

   // NFC contactless logo (right of birth place, above barcode)
  (function nfcLogo(cx, cy, s) {
    f.save();
    f.strokeStyle = C.purple;
    f.fillStyle = C.purple;
    f.lineCap = "round";
    f.lineWidth = 5 * s;
    // 4 waves, small to large
    for (let i = 0; i < 4; i++) {
      const r = (10 + i * 12) * s;
      f.beginPath();
      f.arc(cx - 26 * s, cy, r, -Math.PI / 3.2, Math.PI / 3.2);
      f.stroke();
    }
    // small dot at the start
    f.beginPath();
    f.arc(cx - 26 * s, cy, 4 * s, 0, Math.PI * 2);
    f.fill();
    f.restore();
  })(560, 800, 1);
   // "NFC" text, left of the logo
  f.save();
  f.textAlign = "right";
  f.fillStyle = C.purple;
  f.font = "bold 30px Arial";
  f.fillText("NFC", 548, 808);
  f.restore();
   // QR (left) + barcode (right)
  const qr = window.qrcode(0, "M"); qr.addData("JAVIISLAM|" + id); qr.make();
  const n = qr.getModuleCount(), qs = 130, qx = 40, qy = 868, cell = qs / n;
  f.fillStyle = "#fff"; f.fillRect(qx - 4, qy - 4, qs + 8, qs + 8);
  f.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
    if (qr.isDark(r, c)) f.fillRect(qx + c * cell, qy + r * cell, cell + 0.6, cell + 0.6);

  const bc = document.createElement("canvas");
  window.JsBarcode(bc, id, { format: "CODE128", displayValue: false, margin: 0, width: 3, height: 80 });
  f.drawImage(bc, 200, 880, 408, 80);
  f.textAlign = "center"; f.fillStyle = C.muted; f.font = "20px 'Courier New', monospace"; f.fillText(id, 404, 992);
  frame(f);

  /* ===== BACK ===== */
  const [back, b] = mk();
  header(b, 110);
  b.fillStyle = "#fff"; b.textAlign = "center"; b.font = "bold 34px Arial"; b.fillText("MEMBER INFORMATION", W / 2, 68);

  const row = (label, value, y, single) => {
    b.textAlign = "left"; b.fillStyle = C.purple; b.font = "bold 19px Arial"; b.fillText(label.toUpperCase(), 50, y);
    b.fillStyle = C.text; value = value || "—";
    if (single) { fit(b, value, 548, 26, "bold", 15); b.fillText(value, 50, y + 32); return y + 68; }
    b.font = "bold 26px Arial";
    const lines = wrap(b, value, 548);
    lines.forEach((l, i) => b.fillText(l, 50, y + 32 + i * 32));
    return y + 34 + lines.length * 32 + 16;
  };
  let y = 175;
  y = row("Father's Name", d.fatherName, y, true);
  y = row("Mother's Name", d.motherName, y, true);
  y = row("Present Address", d.presentAddress, y);
  y = row("Permanent Address", d.permanentAddress, y);
  y = row("Phone", d.phone, y, true);
  y = row("Email", d.email, y, true);
  y = row("Member ID", id, y, true);

  b.textAlign = "center"; b.fillStyle = C.muted; b.font = "18px Arial";
  b.font = "18px Arial";
  const note = "This card is the property of " + COMPANY + ". If found, please return it to the company.";
  wrap(b, note, 540).forEach((l, i) => b.fillText(l, W / 2, 940 + i * 24));
  frame(b);

  return { front, back };
}

/* ---------- show both sides as images inside a container ---------- */
export async function renderCardPreview(data, container) {
  const { front, back } = await renderCard(data);
  container.innerHTML = "";
  [front, back].forEach((c) => {
    const im = new Image();
    im.src = c.toDataURL("image/jpeg", 0.9);
    im.style.cssText = "width:100%;border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.15);display:block";
    container.appendChild(im);
  });
}

/* ---------- PDF (page 1 = front, page 2 = back) ---------- */
export async function downloadCardPdf(data, fileName) {
  const { front, back } = await renderCard(data);
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: [54, 85.6] });
  pdf.addImage(front.toDataURL("image/jpeg", 0.95), "JPEG", 0, 0, 54, 85.6);
  pdf.addPage([54, 85.6], "portrait");
  pdf.addImage(back.toDataURL("image/jpeg", 0.95), "JPEG", 0, 0, 54, 85.6);
  pdf.save(fileName || "ID_" + data.idNumber + ".pdf");
}
