import {
  buildCity, METEO, DEFAULT_SHARES, OBSERVED, SOURCES, NX, NY, DX,
  calibrate, policyRates, NO_POLICY, meteoParams, windVector, foothill,
} from "./almaty.js";
import { Simulation, makeField } from "./model.js";
import { NUMERICAL_TESTS } from "./verify.js";
import { showUncertainty } from "./uq.js";

const $ = (s) => document.querySelector(s);
const model = buildCity();
const { grid, city, elevation, groups, monitors } = model;

const GROUP_COLORS = { traffic: "#4c6ef5", stoves: "#8d5a2b", chp2: "#c92a2a", chp3: "#e8590c", chp1: "#f08c00", other: "#868e96" };
const WHO = 15;

const state = {
  meteoKey: "winterTypical",
  custom: { ...METEO.winterTypical, label: "Custom weather" },
  policy: { ...NO_POLICY },
  shares: { ...DEFAULT_SHARES },
  cache: new Map(), // meteo json -> unit fields
  base: null,       // calibrated winter emission rates
  total: makeField(grid),
  probe: null,
  playing: false,
};

const meteoNow = () => (state.meteoKey === "custom" ? state.custom : METEO[state.meteoKey]);
const seasonNow = () => (state.meteoKey === "summer" ? "summer" : "winter");

// ------------------------------------------------------------------ worker: unit fields per weather

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
let reqId = 0;
const pending = new Map();
worker.onmessage = (e) => {
  const { id, progress, done, fields } = e.data;
  const job = pending.get(id);
  if (!job) return;
  if (progress !== undefined && !done) job.onProgress?.(progress);
  if (done) { pending.delete(id); job.resolve(fields); }
};

function unitFields(meteo, onProgress) {
  const key = JSON.stringify([meteo.H, meteo.speed, meteo.from, meteo.K, meteo.ve, meteo.vd]);
  if (state.cache.has(key)) return Promise.resolve(state.cache.get(key));
  const id = ++reqId;
  return new Promise((resolve) => {
    pending.set(id, { resolve: (f) => { state.cache.set(key, f); resolve(f); }, onProgress });
    worker.postMessage({ id, meteo, hours: 72 });
  });
}

const cityMean = (F) => { let s = 0, n = 0; for (let k = 0; k < grid.n; k++) if (city[k]) { s += F[k]; n++; } return s / n; };

async function recalibrate() {
  const f = await unitFields(METEO.winterTypical, status("Calibrating to observations"));
  const resp = {};
  for (const g of groups) resp[g.key] = cityMean(f[g.key]);
  state.base = calibrate(resp, normShares(state.shares));
}

function normShares(s) {
  const t = s.traffic + s.stoves + s.chp + s.other;
  return { traffic: s.traffic / t, stoves: s.stoves / t, chp: s.chp / t, other: s.other / t };
}

function status(label) {
  return (p) => { $("#map-status").textContent = `${label}… ${Math.round(p * 100)}%`; };
}

// ------------------------------------------------------------------ steady state

let fieldsNow = null;
let meteoShown = METEO.winterTypical;   // the weather the current fields belong to
let seasonShown = "winter";
async function update() {
  if (!state.base) await recalibrate();
  const m = meteoNow(), season = seasonNow();
  const key = JSON.stringify([m.H, m.speed, m.from, m.K, m.ve, m.vd]);
  state.solving = key; // only the newest request may write the status line
  const show = status("Solving for this weather");
  show(0);
  const f = await unitFields(m, (p) => { if (state.solving === key) show(p); });
  if (state.solving !== key) return; // the user picked something else meanwhile
  state.solving = null;
  fieldsNow = f; meteoShown = m; seasonShown = season;
  $("#map-status").textContent = "";
  render();
}

function combine(fields, rates, out, background) {
  out.fill(0);
  for (const g of groups) {
    const F = fields[g.key], r = rates[g.key];
    for (let k = 0; k < grid.n; k++) out[k] += r * F[k];
  }
  for (let k = 0; k < grid.n; k++) if (grid.air[k]) out[k] += background;
  return out;
}

function render() {
  if (!fieldsNow || state.playing) return;
  const m = meteoShown;
  const rates = policyRates(state.base, seasonShown, state.policy);
  combine(fieldsNow, rates, state.total, m.background);
  drawMap(state.total);
  const mean = cityMean(state.total);
  const noPolicy = combine(fieldsNow, policyRates(state.base, seasonShown, NO_POLICY), makeField(grid), m.background);
  const mean0 = cityMean(noPolicy);
  $("#city-mean").textContent = mean.toFixed(0);
  $("#who-x").textContent = `${(mean / WHO).toFixed(1)}× the WHO 24-hour guideline (15 µg/m³) · ${m.label}`;
  const d = (mean / mean0 - 1) * 100;
  const del = $("#delta");
  del.textContent = Math.abs(d) < 0.5 ? "No policy applied" : `${d.toFixed(0)}% vs. no policy (${mean0.toFixed(0)} µg/m³)`;
  del.className = `delta ${d < -0.5 ? "down" : d > 0.5 ? "up" : ""}`;
  $("#monitors").innerHTML = monitors.map((mo) => `<li><span>${mo.label}</span><b>${state.total[mo.k].toFixed(0)} µg/m³</b></li>`).join("");
  drawContrib(rates, m.background, state.probe);
  if (state.probe) showProbe(state.probe, rates, m.background);
}

function drawContrib(rates, background, probeK) {
  const vals = groups.map((g) => ({
    key: g.key, label: g.label,
    v: rates[g.key] * (probeK == null ? cityMean(fieldsNow[g.key]) : fieldsNow[g.key][probeK]),
  }));
  vals.push({ key: "bg", label: "Regional background", v: background });
  const max = Math.max(...vals.map((x) => x.v), 1);
  $("#contrib-where").textContent = probeK == null ? "City average, steady state" : "At the point you clicked, steady state";
  $("#contrib").innerHTML = vals.map((x) => `
    <div class="bar"><span>${x.label}</span>
      <span class="track" role="img" aria-label="${x.label}: ${x.v.toFixed(1)} µg/m³"><span class="fill" style="width:${(x.v / max) * 100}%;background:${GROUP_COLORS[x.key] || "#adb5bd"}"></span></span>
      <b>${x.v.toFixed(1)}</b></div>`).join("");
}

function showProbe(k, rates, background) {
  const box = $("#probe");
  const v = state.total[k];
  const i = k % NX, j = Math.floor(k / NX);
  if (!grid.air[k]) { box.innerHTML = "<h3>Mountains</h3><p>No city air here: the terrain blocks the flow.</p>"; box.hidden = false; return; }
  const parts = groups.map((g) => [g.label, rates[g.key] * fieldsNow[g.key][k]]).sort((a, b) => b[1] - a[1]);
  box.innerHTML = `<h3>${v.toFixed(0)} µg/m³ here</h3>
    <p class="small muted">${((i + 0.5) * DX / 1000).toFixed(1)} km E, ${((j + 0.5) * DX / 1000).toFixed(1)} km N · ${(v / WHO).toFixed(1)}× WHO</p>
    <p class="small">Largest source: <b>${parts[0][0]}</b> (${(100 * parts[0][1] / v).toFixed(0)}%)</p>`;
  box.hidden = false;
}

// ------------------------------------------------------------------ drawing

const map = $("#map"), ctx = map.getContext("2d");
const W = map.width, H = map.height, SX = W / NX, SY = H / NY;
const base = document.createElement("canvas");
base.width = W; base.height = H;

const STOPS = [[5, [240, 247, 236, 0]], [15, [199, 233, 180, 120]], [35, [254, 217, 118, 170]], [75, [253, 141, 60, 195]], [150, [227, 26, 28, 215]], [300, [103, 0, 13, 230]]];
function colour(v) {
  if (v <= STOPS[0][0]) return STOPS[0][1];
  for (let s = 1; s < STOPS.length; s++) {
    if (v <= STOPS[s][0]) {
      const [a, ca] = STOPS[s - 1], [b, cb] = STOPS[s];
      const t = Math.log(v / a) / Math.log(b / a);
      return ca.map((x, n) => x + (cb[n] - x) * t);
    }
  }
  return STOPS[STOPS.length - 1][1];
}
$(".legend-bar").style.background = `linear-gradient(90deg, ${[5, 15, 50, 75, 100, 150, 300].map((v) => { const c = colour(v); return `rgb(${c[0]},${c[1]},${c[2]})`; }).join(",")})`;

function drawBase() {
  const b = base.getContext("2d");
  const img = b.createImageData(NX, NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, o = ((NY - 1 - j) * NX + i) * 4;
    let c;
    if (!grid.air[k]) {
      // foothills brown → rock grey → snow
      const e = elevation[k];
      const lerp = (a, b, t) => a.map((x, n) => x + (b[n] - x) * t);
      c = e < 0.6 ? lerp([156, 142, 112], [140, 136, 128], (e - 0.35) / 0.25) : lerp([140, 136, 128], [246, 246, 244], Math.min(1, (e - 0.6) / 0.35));
    }
    else if (city[k]) c = [236, 232, 224];
    else c = [222, 226, 206];
    img.data.set([c[0], c[1], c[2], 255], o);
  }
  const tmp = document.createElement("canvas"); tmp.width = NX; tmp.height = NY;
  tmp.getContext("2d").putImageData(img, 0, 0);
  b.imageSmoothingEnabled = true;
  b.drawImage(tmp, 0, 0, W, H);
  // road grid
  b.strokeStyle = "rgba(120,120,120,.35)"; b.lineWidth = 1;
  for (let k = 0; k < grid.n; k++) {
    if (!city[k]) continue;
    const i = k % NX, j = Math.floor(k / NX);
    const x = (i + 0.5) * DX, y = (j + 0.5) * DX;
    const onX = Math.abs(((x - 1000) % 2000) - 1000) < DX * 0.6, onY = Math.abs(((y - 1000) % 2000) - 1000) < DX * 0.6;
    if (onX || onY) { b.fillStyle = "rgba(255,255,255,.55)"; b.fillRect(i * SX, (NY - 1 - j) * SY, SX, SY); }
  }
  b.fillStyle = "rgba(60,50,40,.75)"; b.font = "600 15px system-ui, sans-serif"; b.textAlign = "center";
  b.fillText("Ile Alatau mountains", W * 0.5, H - 18);
}

const toPx = (x, y) => [(x / DX) * SX, H - (y / DX) * SY];

function drawMap(F) {
  ctx.drawImage(base, 0, 0);
  const img = ctx.createImageData(NX, NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, o = ((NY - 1 - j) * NX + i) * 4;
    if (!grid.air[k]) continue;
    const c = colour(F[k]);
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = c[3];
  }
  const tmp = document.createElement("canvas"); tmp.width = NX; tmp.height = NY;
  tmp.getContext("2d").putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tmp, 0, 0, W, H);
  // sources
  for (const [key, s] of Object.entries(SOURCES)) {
    const [px, py] = toPx(s.x, s.y);
    const gas = (key === "chp2" && state.policy.chp2Gas) || (key === "chp3" && state.policy.chp3Gas) || key === "chp1";
    ctx.fillStyle = gas ? "#2b7a4b" : "#1b1f24";
    ctx.beginPath(); ctx.moveTo(px - 8, py + 8); ctx.lineTo(px - 8, py - 4); ctx.lineTo(px - 3, py - 4); ctx.lineTo(px - 3, py - 14); ctx.lineTo(px + 2, py - 14); ctx.lineTo(px + 2, py - 4); ctx.lineTo(px + 8, py - 4); ctx.lineTo(px + 8, py + 8); ctx.closePath(); ctx.fill();
    ctx.font = "700 13px system-ui, sans-serif"; ctx.textAlign = "left";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.9)";
    const label = `${s.label}${gas ? " (gas)" : " (coal)"}`;
    ctx.strokeText(label, px + 11, py + 4); ctx.fillStyle = "#1b1f24"; ctx.fillText(label, px + 11, py + 4);
  }
  // monitors
  for (const mo of monitors) {
    const [px, py] = toPx(mo.x, mo.y);
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "#1b1f24"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px, py, 6, 0, 7); ctx.fill(); ctx.stroke();
    ctx.font = "600 12px system-ui, sans-serif"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.9)";
    const t = `${mo.label}: ${F[mo.k].toFixed(0)}`;
    ctx.strokeText(t, px + 9, py - 7); ctx.fillStyle = "#1b1f24"; ctx.fillText(t, px + 9, py - 7);
  }
  // probe
  if (state.probe != null) {
    const i = state.probe % NX, j = Math.floor(state.probe / NX);
    const px = (i + 0.5) * SX, py = H - (j + 0.5) * SY;
    ctx.strokeStyle = "#1f5fbf"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(px, py, 10, 0, 7); ctx.stroke();
  }
  // scale bar + north arrow + wind
  ctx.fillStyle = "#1b1f24"; ctx.fillRect(16, H - 46, (5000 / DX) * SX, 4);
  ctx.font = "600 12px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillText("5 km", 16, H - 52);
  const m = state.playing ? meteoNow() : meteoShown;
  ctx.save(); ctx.translate(W - 56, H - 70); ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.beginPath(); ctx.arc(0, 0, 38, 0, 7); ctx.fill();
  ctx.fillStyle = "#1b1f24"; ctx.textAlign = "center"; ctx.font = "700 11px system-ui"; ctx.fillText("N", 0, -26);
  const { ux, uy } = windVector(1, m.from);
  ctx.rotate(Math.atan2(ux, uy)); ctx.fillStyle = "#1f5fbf";
  ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(7, 4); ctx.lineTo(2, 2); ctx.lineTo(2, 16); ctx.lineTo(-2, 16); ctx.lineTo(-2, 2); ctx.lineTo(-7, 4); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = "600 11px system-ui"; ctx.textAlign = "center"; ctx.fillStyle = "#1b1f24";
  ctx.fillText(`wind ${m.speed.toFixed(1)} m/s`, W - 56, H - 20);
}

// wind particles
const wind = $("#wind"), wctx = wind.getContext("2d");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const parts = Array.from({ length: 260 }, () => ({ x: Math.random() * NX * DX, y: Math.random() * NY * DX, age: Math.random() * 120 }));
function animateWind() {
  wctx.clearRect(0, 0, W, H);
  if (!reduceMotion) {
    const m = meteoNow();
    const { ux, uy } = windVector(m.speed, m.from);
    const dt = 40; // seconds of model time per frame (visual only)
    wctx.strokeStyle = "rgba(31,95,191,.45)"; wctx.lineWidth = 1.4;
    wctx.beginPath();
    for (const p of parts) {
      const [x0, y0] = toPx(p.x, p.y);
      p.x += ux * dt * 3; p.y += uy * dt * 3; p.age++;
      const out = p.x < 0 || p.y < 0 || p.x > NX * DX || p.y > NY * DX || p.y < foothill(p.x) || p.age > 140;
      if (out) { p.x = Math.random() * NX * DX; p.y = foothill(p.x) + Math.random() * (NY * DX - foothill(p.x)); p.age = 0; continue; }
      const [x1, y1] = toPx(p.x, p.y);
      wctx.moveTo(x0, y0); wctx.lineTo(x1, y1);
    }
    wctx.stroke();
  }
  requestAnimationFrame(animateWind);
}

map.addEventListener("click", (e) => {
  const r = map.getBoundingClientRect();
  const i = Math.floor(((e.clientX - r.left) / r.width) * NX);
  const j = NY - 1 - Math.floor(((e.clientY - r.top) / r.height) * NY);
  if (i < 0 || j < 0 || i >= NX || j >= NY) return;
  state.probe = j * NX + i;
  render();
});

// ------------------------------------------------------------------ live build-up

const series = $("#series"), sctx = series.getContext("2d");
function drawSeries(points, maxT) {
  const w = series.width, h = series.height, pad = 28;
  sctx.clearRect(0, 0, w, h);
  const maxV = Math.max(WHO * 2, ...points.map((p) => p[1])) * 1.1;
  sctx.strokeStyle = "#e1ddd5"; sctx.lineWidth = 1; sctx.font = "11px system-ui"; sctx.fillStyle = "#5b6270";
  const yW = h - pad - ((WHO / maxV) * (h - pad - 8));
  sctx.setLineDash([4, 4]); sctx.strokeStyle = "#2b7a4b"; sctx.beginPath(); sctx.moveTo(pad, yW); sctx.lineTo(w - 6, yW); sctx.stroke(); sctx.setLineDash([]);
  sctx.fillText("WHO 15", pad + 2, yW - 3);
  sctx.fillText(`${maxV.toFixed(0)}`, 2, 14); sctx.fillText("0", 12, h - pad);
  sctx.fillText("0 h", pad, h - 10); sctx.textAlign = "right"; sctx.fillText(`${maxT} h`, w - 6, h - 10); sctx.textAlign = "left";
  sctx.strokeStyle = "#b5481c"; sctx.lineWidth = 2.5; sctx.beginPath();
  points.forEach(([t, v], n) => {
    const x = pad + (t / maxT) * (w - pad - 6), y = h - pad - (v / maxV) * (h - pad - 8);
    n ? sctx.lineTo(x, y) : sctx.moveTo(x, y);
  });
  sctx.stroke();
}

$("#play").addEventListener("click", () => {
  if (state.playing || !state.base) return;
  state.playing = true;
  const btn = $("#play"); btn.disabled = true;
  const m = meteoNow();
  const p = meteoParams(m);
  const sim = new Simulation(grid, groups);
  sim.setRates(policyRates(state.base, seasonNow(), state.policy));
  const out = makeField(grid);
  const pts = [[0, m.background]];
  const hours = 48, perFrame = 600;
  const frame = () => {
    sim.advance(p, perFrame);
    sim.total(out, m.background);
    const th = sim.t / 3600;
    pts.push([th, cityMean(out)]);
    drawMap(out);
    $("#map-status").textContent = `Hour ${th.toFixed(1)} of ${hours}: ${cityMean(out).toFixed(0)} µg/m³ city average`;
    drawSeries(pts, hours);
    if (th < hours) requestAnimationFrame(frame);
    else {
      state.playing = false; btn.disabled = false;
      setTimeout(() => { $("#map-status").textContent = ""; render(); }, 1500);
    }
  };
  requestAnimationFrame(frame);
});

// ------------------------------------------------------------------ controls

const PRESET_NOTES = {
  winterTypical: "Mixing height 393 m, light wind (calibration case)",
  winterEpisode: "Inversion at 250 m, almost no wind",
  winterWindy: "Mixing height 700 m, 3.5 m/s from the west",
  summer: "Mixing height 1970 m, no stove heating",
};
$("#presets").innerHTML = Object.entries(METEO).map(([k, m]) =>
  `<button role="radio" aria-checked="${k === state.meteoKey}" data-k="${k}">${m.label}<small>${PRESET_NOTES[k]}</small></button>`).join("");
$("#presets").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.meteoKey = b.dataset.k;
  for (const x of $("#presets").children) x.setAttribute("aria-checked", String(x === b));
  Object.assign(state.custom, METEO[state.meteoKey], { label: "Custom weather" });
  syncWeatherSliders();
  update();
});

function syncWeatherSliders() {
  $("#h").value = state.custom.H; $("#ws").value = state.custom.speed; $("#wd").value = state.custom.from;
  $("#h-out").textContent = `${state.custom.H} m`;
  $("#ws-out").textContent = `${Number(state.custom.speed).toFixed(1)} m/s`;
  $("#wd-out").textContent = `${state.custom.from}° (${compass(state.custom.from)})`;
}
const compass = (d) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(d / 45) % 8];
for (const id of ["h", "ws", "wd"]) $(`#${id}`).addEventListener("input", () => {
  state.custom.H = Number($("#h").value); state.custom.speed = Number($("#ws").value); state.custom.from = Number($("#wd").value);
  syncWeatherSliders();
});
$("#apply-weather").addEventListener("click", () => {
  state.custom = { ...state.custom };
  state.meteoKey = "custom";
  for (const x of $("#presets").children) x.setAttribute("aria-checked", "false");
  update();
});

function readPolicy() {
  state.policy = {
    chp2Gas: $("#p-chp2").checked, chp3Gas: $("#p-chp3").checked,
    stovesToGas: Number($("#p-stoves").value) / 100, trafficCut: Number($("#p-traffic").value) / 100,
  };
  $("#stoves-out").textContent = `${$("#p-stoves").value}%`;
  $("#traffic-out").textContent = `${$("#p-traffic").value}%`;
  render();
}
for (const id of ["p-chp2", "p-chp3", "p-stoves", "p-traffic"]) $(`#${id}`).addEventListener("input", readPolicy);
$("#reset-policy").addEventListener("click", () => { $("#p-chp2").checked = $("#p-chp3").checked = false; $("#p-stoves").value = 0; $("#p-traffic").value = 0; readPolicy(); });
$("#all-policy").addEventListener("click", () => { $("#p-chp2").checked = $("#p-chp3").checked = true; $("#p-stoves").value = 100; $("#p-traffic").value = 30; readPolicy(); });

function syncShares() {
  const n = normShares(state.shares);
  for (const k of ["traffic", "stoves", "chp", "other"]) {
    $(`#sh-${k}`).value = Math.round(state.shares[k] * 100);
    $(`#sh-${k}-out`).textContent = `${Math.round(n[k] * 100)}%`;
  }
}
for (const k of ["traffic", "stoves", "chp", "other"]) $(`#sh-${k}`).addEventListener("input", async () => {
  state.shares[k] = Number($(`#sh-${k}`).value) / 100;
  syncShares();
  await recalibrate();
  render();
});

// tabs
const TABS = ["explore", "verify", "uq", "method"];
for (const t of TABS) $(`#tab-${t}`).addEventListener("click", () => {
  for (const u of TABS) { $(`#tab-${u}`).setAttribute("aria-selected", String(u === t)); $(`#panel-${u}`).hidden = u !== t; }
  if (t === "uq") showUncertainty();
});

// ------------------------------------------------------------------ verification tab

$("#run-verify").addEventListener("click", async () => {
  const btn = $("#run-verify"); btn.disabled = true;
  const body = $("#checks tbody");
  body.innerHTML = `<tr class="group"><td colspan="4">Numerical checks against exact solutions</td></tr>`;
  for (const test of NUMERICAL_TESTS) {
    await new Promise((r) => setTimeout(r, 20));
    const r = test();
    body.insertAdjacentHTML("beforeend", row(r.name, fmt(r.value), r.threshold, r.pass));
  }
  body.insertAdjacentHTML("beforeend", `<tr class="group"><td colspan="4">Checks against observations in Almaty (Tursumbayeva et al., 2022)</td></tr>`);
  const wf = await unitFields(METEO.winterTypical, () => {});
  const winter = cityMean(combine(wf, policyRates(calibrate(meanResp(wf), normShares(DEFAULT_SHARES)), "winter", NO_POLICY), makeField(grid), METEO.winterTypical.background));
  body.insertAdjacentHTML("beforeend", row("Winter calibration: typical winter day reproduces the observed mean (fitted)", `${winter.toFixed(1)} µg/m³`, `${OBSERVED.winter.pm25} µg/m³`, Math.abs(winter - OBSERVED.winter.pm25) < 0.5));
  const sf = await unitFields(METEO.summer, () => {});
  const summer = cityMean(combine(sf, policyRates(calibrate(meanResp(wf), normShares(DEFAULT_SHARES)), "summer", NO_POLICY), makeField(grid), METEO.summer.background));
  const err = (summer / OBSERVED.summer.pm25 - 1) * 100;
  body.insertAdjacentHTML("beforeend", row("Summer prediction, NOT fitted: deeper mixing (1970 m), no stove heating", `${summer.toFixed(1)} µg/m³ (${err > 0 ? "+" : ""}${err.toFixed(0)}%)`, `${OBSERVED.summer.pm25} µg/m³ ± 30%`, Math.abs(err) <= 30));
  btn.disabled = false;
});
const meanResp = (f) => Object.fromEntries(groups.map((g) => [g.key, cityMean(f[g.key])]));
const fmt = (v) => (typeof v === "number" ? (v < 1e-3 ? v.toExponential(1) : v.toFixed(3)) : v);
const row = (name, value, threshold, pass) =>
  `<tr><td>${name}</td><td>${value}</td><td>${typeof threshold === "number" ? fmt(threshold) : threshold}</td><td class="${pass ? "pass" : "fail"}">${pass ? "✓ pass" : "✗ fail"}</td></tr>`;

// ------------------------------------------------------------------ start

drawSeries([[0, 0]], 48);
drawBase();
ctx.drawImage(base, 0, 0);
syncWeatherSliders();
syncShares();
readPolicy();
animateWind();
update();
