// SmogLab numerical core: depth-averaged PM2.5 in the atmospheric mixed layer.
//
//   ∂C/∂t + u·∇C = ∇·(K ∇C) + S(x,y)/H − (v_e + v_d)/H · C
//
// C  concentration in the mixed layer [µg/m³] (one field per source group, so contributions add up exactly)
// u  wind vector [m/s], blocked by terrain (no flux into mountain cells)
// K  horizontal eddy diffusivity [m²/s]
// S  surface emission flux [µg/(m²·s)], H mixed-layer (inversion) height [m]
// v_e ventilation through the inversion top, v_d dry deposition [m/s]
//
// Numerics: finite volumes on a uniform grid, dimension-split TVD advection (Lax–Wendroff flux with a
// van Leer limiter: second order, no new extrema, no negative concentrations), explicit 5-point diffusion,
// exact exponential loss. Every flux is shared by two cells, so mass is conserved to round-off.

export class Grid {
  /**
   * @param {number} nx cells in x (west → east)
   * @param {number} ny cells in y (south → north)
   * @param {number} dx cell size [m]
   * @param {Uint8Array} [air] 1 = air, 0 = terrain (mountain), row-major j*nx+i
   */
  constructor(nx, ny, dx, air) {
    this.nx = nx;
    this.ny = ny;
    this.dx = dx;
    this.n = nx * ny;
    this.air = air || new Uint8Array(this.n).fill(1);
  }
  idx(i, j) { return j * this.nx + i; }
}

export function makeField(grid) { return new Float64Array(grid.n); }

const vanLeer = (r) => (r + Math.abs(r)) / (1 + Math.abs(r));

/**
 * One advection sweep along x or y (flux form, TVD).
 * Domain edges: open (inflow carries 0, outflow leaves) unless closed = true (no flux).
 */
function advectSweep(grid, C, out, vel, dt, axis, closed) {
  const { nx, ny, dx, air } = grid;
  const lenA = axis === 0 ? nx : ny; // along the sweep
  const lenB = axis === 0 ? ny : nx; // across
  const c = (vel * dt) / dx;          // Courant number (signed)
  const ac = Math.abs(c);
  out.set(C);
  if (vel === 0) return;
  const at = (a, b) => (axis === 0 ? b * nx + a : a * nx + b);

  for (let b = 0; b < lenB; b++) {
    // faces f = 0..lenA, face f is between cells f-1 and f
    let prevFlux = 0;
    for (let f = 0; f <= lenA; f++) {
      const L = f - 1;
      const R = f;
      let flux = 0;
      const inL = L >= 0, inR = R < lenA;
      const airL = inL && air[at(L, b)];
      const airR = inR && air[at(R, b)];
      if ((!inL || !inR) && closed) flux = 0;
      else if ((inL && !airL) || (inR && !airR)) flux = 0; // terrain blocks the flow
      else if (vel > 0) {
        if (!inL) flux = 0; // inflow brings clean air (background is added separately)
        else {
          const up = C[at(L, b)];
          const down = inR ? C[at(R, b)] : up;
          const upup = L - 1 >= 0 && air[at(L - 1, b)] ? C[at(L - 1, b)] : up;
          const dd = down - up;
          const r = dd !== 0 ? (up - upup) / dd : 0;
          flux = up + 0.5 * (1 - ac) * vanLeer(r) * dd;
        }
      } else {
        if (!inR) flux = 0;
        else {
          const up = C[at(R, b)];
          const down = inL ? C[at(L, b)] : up;
          const upup = R + 1 < lenA && air[at(R + 1, b)] ? C[at(R + 1, b)] : up;
          const dd = down - up;
          const r = dd !== 0 ? (up - upup) / dd : 0;
          flux = up + 0.5 * (1 - ac) * vanLeer(r) * dd;
        }
      }
      flux *= c; // amount through the face per cell volume
      if (f > 0) {
        const k = at(f - 1, b);
        if (air[k]) out[k] += prevFlux - flux;
      }
      prevFlux = flux;
    }
  }
}

/** Explicit diffusion with no flux into terrain or across domain edges (zero gradient). */
function diffuse(grid, C, out, K, dt) {
  const { nx, ny, dx, air } = grid;
  const a = (K * dt) / (dx * dx);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!air[k]) { out[k] = 0; continue; }
      const c = C[k];
      let s = 0;
      if (i > 0 && air[k - 1]) s += C[k - 1] - c;
      if (i < nx - 1 && air[k + 1]) s += C[k + 1] - c;
      if (j > 0 && air[k - nx]) s += C[k - nx] - c;
      if (j < ny - 1 && air[k + nx]) s += C[k + nx] - c;
      out[k] = c + a * s;
    }
  }
}

/** Largest stable time step for the given wind and diffusivity. */
export function stableDt(grid, p) {
  const umax = Math.max(Math.abs(p.ux), Math.abs(p.uy), 1e-9);
  const dtA = (0.45 * grid.dx) / umax;
  const dtD = p.K > 0 ? (0.2 * grid.dx * grid.dx) / p.K : Infinity;
  return Math.min(dtA, dtD, p.maxDt ?? 120);
}

/**
 * Advance one field by dt seconds.
 * p = { ux, uy, K, H, ve, vd, closed }, source = Float64Array of emission flux [µg/(m²·s)] or null.
 * Two scratch buffers are passed in to avoid allocations in the hot loop.
 */
export function step(grid, C, p, dt, source, scratchA, scratchB, sweepOrder = 0) {
  // Strang-like alternation of the x/y order between steps keeps the splitting second order on average.
  if (sweepOrder % 2 === 0) {
    advectSweep(grid, C, scratchA, p.ux, dt, 0, p.closed);
    advectSweep(grid, scratchA, scratchB, p.uy, dt, 1, p.closed);
  } else {
    advectSweep(grid, C, scratchA, p.uy, dt, 1, p.closed);
    advectSweep(grid, scratchA, scratchB, p.ux, dt, 0, p.closed);
  }
  if (p.K > 0) diffuse(grid, scratchB, C, p.K, dt);
  else C.set(scratchB);
  // symmetric split: half the loss, the emission, the other half of the loss (second order in dt)
  const half = Math.exp((-(p.ve + p.vd) / p.H) * dt * 0.5);
  const air = grid.air;
  if (source) {
    const g = dt / p.H;
    for (let k = 0; k < grid.n; k++) if (air[k]) C[k] = (C[k] * half + g * source[k]) * half;
  } else if (half !== 1) {
    const loss = half * half;
    for (let k = 0; k < grid.n; k++) C[k] *= loss;
  }
}

export function totalMass(grid, C, H = 1) {
  let m = 0;
  for (let k = 0; k < grid.n; k++) if (grid.air[k]) m += C[k];
  return m * grid.dx * grid.dx * H;
}

/**
 * A multi-source simulation: one tracer per source group, all advanced together.
 * groups: [{ key, field: Float64Array (spatial weights, sum 1), rate: µg/s }]
 */
export class Simulation {
  constructor(grid, groups) {
    this.grid = grid;
    this.groups = groups;
    this.C = groups.map(() => makeField(grid));
    this.src = groups.map(() => makeField(grid));
    this.a = makeField(grid);
    this.b = makeField(grid);
    this.t = 0;
    this.k = 0;
  }

  setRates(rates) {
    const area = this.grid.dx * this.grid.dx;
    this.groups.forEach((g, gi) => {
      const r = rates[g.key] ?? 0;
      const s = this.src[gi];
      for (let k = 0; k < this.grid.n; k++) s[k] = (g.field[k] * r) / area;
    });
  }

  reset() { this.C.forEach((c) => c.fill(0)); this.t = 0; }

  advance(p, seconds) {
    const dt0 = stableDt(this.grid, p);
    let left = seconds;
    while (left > 1e-9) {
      const dt = Math.min(dt0, left);
      this.C.forEach((c, gi) => step(this.grid, c, p, dt, this.src[gi], this.a, this.b, this.k));
      this.k++;
      left -= dt;
      this.t += dt;
    }
  }

  /** Sum of all groups plus background, into out. */
  total(out, background = 0) {
    out.fill(0);
    for (const c of this.C) for (let k = 0; k < this.grid.n; k++) out[k] += c[k];
    for (let k = 0; k < this.grid.n; k++) if (this.grid.air[k]) out[k] += background;
    return out;
  }

  /** Mean over a mask, per group. */
  meanOver(mask) {
    let n = 0;
    for (let k = 0; k < this.grid.n; k++) if (mask[k]) n++;
    return this.C.map((c) => {
      let s = 0;
      for (let k = 0; k < this.grid.n; k++) if (mask[k]) s += c[k];
      return n ? s / n : 0;
    });
  }
}
