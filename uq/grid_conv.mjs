// Grid-convergence and steady-state checks for SmogLab.
// The app's own source fields at dx = 250 m are refined (each cell split into 4, weight/4) to 125 m and
// coarsened (2x2 sums) to 500 m, so all grids describe the same emissions; terrain and the city footprint
// are recomputed from the same analytic definitions at each resolution. Each grid: steady-state unit
// responses (72 h) for the nominal winter and summer weather, then the app's calibration and policies.
// Usage: node grid_conv.mjs [500,250,125] > out.json
import { Grid, Simulation } from "../js/model.js";
import { buildCity, foothill, METEO, meteoParams, calibrate, policyRates, NO_POLICY, OBSERVED } from "../js/almaty.js";

const km = (v) => v * 1000, LX = km(32), LY = km(26);
const app = buildCity();                       // dx = 250, 128 x 104
function masks(dx) {                           // same formulas as almaty.js buildCity()
  const nx = Math.round(LX / dx), ny = Math.round(LY / dx);
  const air = new Uint8Array(nx * ny), city = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i + 0.5) * dx, y = (j + 0.5) * dx, k = j * nx + i, f = foothill(x);
    air[k] = y > f ? 1 : 0;
    const north = km(21.5) + km(1.2) * Math.sin(x / km(3.1));
    const west = km(3.5) + km(0.8) * Math.sin(y / km(2.5));
    const east = km(28.5) - km(1.0) * Math.sin(y / km(3.7) + 0.7);
    city[k] = air[k] && y < north && x > west && x < east && y > f + km(0.3) ? 1 : 0;
  }
  return { nx, ny, air, city };
}
function remap(F, dx, m) {                     // move a 250 m field to resolution dx, keep sum = 1 over air
  const out = new Float64Array(m.nx * m.ny);
  if (dx === 250) out.set(F);
  else if (dx < 250) { const r = 250 / dx;
    for (let j = 0; j < m.ny; j++) for (let i = 0; i < m.nx; i++) out[j * m.nx + i] = F[Math.floor(j / r) * 128 + Math.floor(i / r)] / (r * r); }
  else { const r = dx / 250;
    for (let j = 0; j < 104; j++) for (let i = 0; i < 128; i++) out[Math.floor(j / r) * m.nx + Math.floor(i / r)] += F[j * 128 + i]; }
  let s = 0; for (let k = 0; k < out.length; k++) { if (!m.air[k]) out[k] = 0; s += out[k]; }
  for (let k = 0; k < out.length; k++) out[k] /= s;
  return out;
}
function responses(dx, meteo, hours = 72) {
  const m = masks(dx), grid = new Grid(m.nx, m.ny, dx, m.air);
  const groups = app.groups.map((g) => ({ key: g.key, field: remap(g.field, dx, m) }));
  const sim = new Simulation(grid, groups);
  sim.setRates(Object.fromEntries(groups.map((g) => [g.key, 1])));
  sim.advance(meteoParams(meteo), hours * 3600);
  const means = sim.meanOver(m.city);
  return Object.fromEntries(groups.map((g, i) => [g.key, means[i]]));
}
const mean = (r, rates, bg) => Object.keys(r).reduce((a, k) => a + r[k] * rates[k], 0) + bg;
const which = (process.argv[2] || "500,250,125").split(",").map(Number);
const out = { grids: {} };
for (const dx of which) {
  const t0 = Date.now();
  const w = responses(dx, METEO.winterTypical), s = responses(dx, METEO.summer);
  const b = calibrate(w);
  out.grids[dx] = { respWinter: w, respSummer: s,
    winter_chp2: mean(w, policyRates(b, "winter", { ...NO_POLICY, chp2Gas: true }), 5),
    winter_all: mean(w, policyRates(b, "winter", { chp2Gas: true, chp3Gas: true, stovesToGas: 0.5, trafficCut: 0.2 }), 5),
    summerPred: mean(s, policyRates(b, "summer", NO_POLICY), 5), seconds: (Date.now() - t0) / 1000 };
  console.error(dx, out.grids[dx].seconds, "s");
}
if (which.includes(250) && process.argv[3] === "extras") {
  // steady state: slowest-flushing corner of the sampled winter range, 72 h vs 144 h
  const slow = { H: 500, speed: 0.5, from: 160, K: 50, ve: 0.001, vd: 0.0005 };
  const r72 = responses(250, slow, 72), r144 = responses(250, slow, 144);
  out.steady = { r72, r144, maxRelDiff: Math.max(...Object.keys(r72).filter((k) => r144[k] > 1e-15).map((k) => Math.abs(r72[k] / r144[k] - 1))) };
  // wind from the north (daytime valley wind): does CHP-3 then reach the city?
  const north = responses(250, { ...METEO.winterTypical, from: 340 });
  out.northWind = { resp: north };
}
console.log(JSON.stringify(out));
