// Verification suite: checks the numerical core against exact or analytic solutions.
// The same functions run in the Node test suite and from the "Run verification" button in the app.
import { Grid, makeField, step, stableDt, totalMass } from "./model.js";

function run(grid, C, p, seconds, source = null) {
  const a = makeField(grid), b = makeField(grid);
  const dt0 = stableDt(grid, p);
  let t = 0, k = 0;
  while (t < seconds - 1e-9) {
    const dt = Math.min(dt0, seconds - t);
    step(grid, C, p, dt, source, a, b, k++);
    t += dt;
  }
  return C;
}

function gaussian(grid, x0, y0, sigma, mass) {
  const C = makeField(grid);
  const { nx, ny, dx } = grid;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i + 0.5) * dx, y = (j + 0.5) * dx;
    C[j * nx + i] = (mass / (2 * Math.PI * sigma * sigma)) * Math.exp(-((x - x0) ** 2 + (y - y0) ** 2) / (2 * sigma * sigma));
  }
  return C;
}

const relL2 = (a, b) => {
  let num = 0, den = 0;
  for (let k = 0; k < a.length; k++) { num += (a[k] - b[k]) ** 2; den += b[k] ** 2; }
  return Math.sqrt(num / den);
};

function centroid(grid, C) {
  let m = 0, mx = 0, my = 0;
  for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
    const c = C[j * grid.nx + i];
    m += c; mx += c * (i + 0.5) * grid.dx; my += c * (j + 0.5) * grid.dx;
  }
  return [mx / m, my / m];
}

// 1. Mass conservation in a closed box with a mountain inside, wind and diffusion on.
export function testMassConservation() {
  const g = new Grid(60, 40, 200);
  for (let j = 10; j < 22; j++) for (let i = 25; i < 35; i++) g.air[g.idx(i, j)] = 0; // a "mountain"
  const C = gaussian(g, 3000, 4000, 800, 1e9);
  for (let k = 0; k < g.n; k++) if (!g.air[k]) C[k] = 0;
  const p = { ux: 1.5, uy: 0.7, K: 60, H: 1, ve: 0, vd: 0, closed: true };
  const m0 = totalMass(g, C);
  run(g, C, p, 6 * 3600);
  const err = Math.abs(totalMass(g, C) - m0) / m0;
  return { name: "Mass is conserved (closed box, wind + diffusion + terrain, 6 h)", metric: "relative mass error", value: err, threshold: 1e-10, pass: err < 1e-10 };
}

// 2. Positivity: a sharp square of pollution advected diagonally must never go negative (TVD limiter).
export function testPositivity() {
  const g = new Grid(80, 80, 100);
  const C = makeField(g);
  for (let j = 10; j < 25; j++) for (let i = 10; i < 25; i++) C[g.idx(i, j)] = 100;
  const p = { ux: 3, uy: 2, K: 0, H: 1, ve: 0, vd: 0, closed: true };
  run(g, C, p, 1500);
  let min = Infinity, max = -Infinity;
  for (const c of C) { min = Math.min(min, c); max = Math.max(max, c); }
  const pass = min >= -1e-12 && max <= 100 + 1e-9;
  return { name: "No negative concentrations or new peaks (sharp front, pure advection)", metric: "minimum / maximum", value: `${min.toExponential(1)} / ${max.toFixed(2)}`, threshold: "≥ 0 and ≤ 100", pass };
}

// 3. Pure diffusion of a Gaussian puff vs the exact solution, and the order of convergence.
function diffusionError(dx) {
  const L = 20000, n = Math.round(L / dx);
  const g = new Grid(n, n, dx);
  const s0 = 1000, K = 100, T = 3 * 3600, M = 1e9;
  const C = gaussian(g, L / 2, L / 2, s0, M);
  run(g, C, { ux: 0, uy: 0, K, H: 1, ve: 0, vd: 0, closed: true, maxDt: Infinity }, T); // dt ∝ Δx², so the test sees the spatial order
  const exact = gaussian(g, L / 2, L / 2, Math.sqrt(s0 * s0 + 2 * K * T), M);
  return relL2(C, exact);
}
export function testDiffusion() {
  const e1 = diffusionError(250), e2 = diffusionError(125);
  const order = Math.log2(e1 / e2);
  const pass = e2 < 0.01 && order > 1.6;
  return { name: "Diffusion matches the exact Gaussian solution and converges at 2nd order", metric: "L2 error (Δx=125 m) / observed order", value: `${(e2 * 100).toFixed(3)}% / ${order.toFixed(2)}`, threshold: "< 1% and order > 1.6", pass, detail: { e250: e1, e125: e2 } };
}

// 4. Advection: a puff carried by a uniform wind must arrive where u·t says, without smearing away.
export function testAdvection() {
  const g = new Grid(160, 80, 100);
  const C = gaussian(g, 3000, 4000, 600, 1e9);
  const [x0, y0] = centroid(g, C);
  const peak0 = Math.max(...C);
  const ux = 2, uy = 0.5, T = 3600;
  run(g, C, { ux, uy, K: 0, H: 1, ve: 0, vd: 0, closed: true }, T);
  const [x1, y1] = centroid(g, C);
  const shiftErr = Math.hypot(x1 - x0 - ux * T, y1 - y0 - uy * T);
  const keep = Math.max(...C) / peak0;
  const pass = shiftErr < 0.1 * g.dx && keep > 0.85;
  return { name: "A puff moves exactly with the wind (7.4 km in 1 h) and keeps its peak", metric: "position error / peak kept", value: `${shiftErr.toFixed(2)} m / ${(keep * 100).toFixed(1)}%`, threshold: "< 10 m and > 85%", pass };
}

// 5. Steady plume from a point source vs the analytic slender-plume solution
//    C(x,y) = Q / (H √(4π K U x)) · exp(−U y² / (4 K x)).
export function testPlume() {
  const dx = 100, g = new Grid(140, 60, dx);
  const U = 2, K = 50, H = 300, Q = 1e6; // µg/s
  const src = makeField(g);
  const si = 10, sj = 30;
  src[g.idx(si, sj)] = Q / (dx * dx);
  const C = makeField(g);
  run(g, C, { ux: U, uy: 0, K, H, ve: 0, vd: 0, closed: false }, 3 * 3600, src);
  const xs = [2000, 4000, 6000, 8000, 10000];
  const errs = xs.map((x) => {
    const i = si + Math.round(x / dx);
    const xx = (i - si) * dx;
    const analytic = Q / (H * Math.sqrt(4 * Math.PI * K * U * xx));
    // depth-averaged cell value of the analytic profile across the centre cell
    const sigma = Math.sqrt((2 * K * xx) / U);
    const cellAvg = analytic * (sigma * Math.sqrt(2 * Math.PI) / dx) * erfDiff(dx / 2 / (sigma * Math.SQRT2));
    return Math.abs(C[g.idx(i, sj)] - cellAvg) / cellAvg;
  });
  const worst = Math.max(...errs);
  return { name: "Steady plume matches the analytic Gaussian plume 2–10 km downwind", metric: "largest centre-line error", value: `${(worst * 100).toFixed(2)}%`, threshold: "< 5%", pass: worst < 0.05, detail: errs };
}
function erfDiff(z) { return erf(z); } // ∫ over a centred cell of a unit Gaussian = erf(dx/(2σ√2)), times σ√(2π)/dx above
function erf(x) { // Abramowitz–Stegun 7.1.26, |error| < 1.5e-7
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

// 6. Box model: uniform emission with ventilation reaches the exact steady state C* = S / (v_e + v_d).
export function testBoxModel() {
  const g = new Grid(20, 20, 500);
  const S = 0.05, ve = 0.008, vd = 0.002, H = 400;
  const src = makeField(g).fill(S);
  const C = makeField(g);
  run(g, C, { ux: 0, uy: 0, K: 0, H, ve, vd, closed: true, maxDt: 120 }, 10 * 24 * 3600, src);
  const exact = S / (ve + vd);
  const err = Math.abs(C[0] - exact) / exact;
  return { name: "Mixed-layer box model reaches the exact steady state S/(vₑ+v_d)", metric: "relative error", value: `${(err * 100).toExponential(2)}%`, threshold: "< 0.01%", pass: err < 1e-4 };
}

export const NUMERICAL_TESTS = [testMassConservation, testPositivity, testDiffusion, testAdvection, testPlume, testBoxModel];

export function runAll() { return NUMERICAL_TESTS.map((f) => f()); }
