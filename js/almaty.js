// A schematic Almaty: mountains to the south, the city on the sloping plain, three CHP plants,
// private-sector housing with coal stoves on the outskirts and a road grid.
// Positions are schematic (not survey-accurate): the model explores mechanisms and scenarios, it is not a forecast.
import { Grid, Simulation, makeField } from "./model.js";

export const DX = 250;          // m
export const NX = 128;          // 32 km west → east
export const NY = 104;          // 26 km south → north
const km = (v) => v * 1000;

/** Foothill line: south of it is mountain terrain (Ile Alatau). Returns y in metres. */
export const foothill = (x) => km(5.2) + km(0.9) * Math.sin(x / km(4.3)) + km(0.5) * Math.sin(x / km(1.7) + 1.3);

export const SOURCES = {
  chp1: { label: "CHP-1", x: km(14.2), y: km(14.6) },
  chp2: { label: "CHP-2", x: km(6.8), y: km(16.8) },
  chp3: { label: "CHP-3", x: km(17.5), y: km(24.2) },
};

export const MONITORS = [
  { key: "centre", label: "City centre", x: km(15.5), y: km(12.5) },
  { key: "north", label: "Lower city (north)", x: km(14), y: km(19.5) },
  { key: "foothills", label: "Upper city (foothills)", x: km(17.5), y: km(8) },
];

export function buildCity() {
  const air = new Uint8Array(NX * NY);
  const elevation = new Float32Array(NX * NY); // 0..1, only for drawing
  const city = new Uint8Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const x = (i + 0.5) * DX, y = (j + 0.5) * DX, k = j * NX + i;
      const f = foothill(x);
      air[k] = y > f ? 1 : 0;
      elevation[k] = y > f ? Math.max(0, 0.25 - (y - f) / km(60)) : Math.min(1, 0.35 + (f - y) / km(5));
      // city footprint: plain between the foothills and ~22 km north, with ragged edges
      const north = km(21.5) + km(1.2) * Math.sin(x / km(3.1));
      const west = km(3.5) + km(0.8) * Math.sin(y / km(2.5));
      const east = km(28.5) - km(1.0) * Math.sin(y / km(3.7) + 0.7);
      city[k] = air[k] && y < north && x > west && x < east && y > f + km(0.3) ? 1 : 0;
    }
  }
  const grid = new Grid(NX, NY, DX, air);

  const field = () => makeField(grid);
  const normalise = (F) => { let s = 0; for (const v of F) s += v; for (let k = 0; k < F.length; k++) F[k] /= s; return F; };
  const cellOf = (x, y) => Math.floor(y / DX) * NX + Math.floor(x / DX);

  // Traffic: main avenues every ~2 km, busier towards the centre
  const traffic = field();
  const cx = km(15.5), cy = km(13);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i;
    if (!city[k]) continue;
    const x = (i + 0.5) * DX, y = (j + 0.5) * DX;
    const onRoadX = Math.abs(((x - km(1)) % km(2)) - km(1)) < DX * 0.6;
    const onRoadY = Math.abs(((y - km(1)) % km(2)) - km(1)) < DX * 0.6;
    const centre = Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * km(6) ** 2));
    traffic[k] = (onRoadX || onRoadY ? 1 : 0.15) * (0.35 + centre);
  }
  normalise(traffic);

  // Private-sector housing heated with coal stoves: outskirts, mostly north and west
  const stoves = field();
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i;
    if (!city[k]) continue;
    const x = (i + 0.5) * DX, y = (j + 0.5) * DX;
    const r = Math.hypot((x - cx) / km(11), (y - cy) / km(8));
    const ring = Math.exp(-((r - 1) ** 2) / 0.05);
    const side = 0.4 + 0.6 * Math.max(0, (y - cy) / km(9)) + 0.5 * Math.max(0, (cx - x) / km(12));
    stoves[k] = ring * side;
  }
  normalise(stoves);

  // Other urban sources (small boilers, construction, road dust): spread over the city
  const other = field();
  for (let k = 0; k < grid.n; k++) other[k] = city[k];
  normalise(other);

  // Point sources (stacks). A stack's plume is assumed mixed into the boundary layer near the plant.
  const point = (s) => {
    const F = field();
    const i0 = Math.floor(s.x / DX), j0 = Math.floor(s.y / DX);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const k = (j0 + dj) * NX + (i0 + di);
      if (air[k]) F[k] = di === 0 && dj === 0 ? 4 : 1;
    }
    return normalise(F);
  };

  const groups = [
    { key: "traffic", label: "Traffic", field: traffic },
    { key: "stoves", label: "Coal stoves (private houses)", field: stoves },
    { key: "chp2", label: "CHP-2", field: point(SOURCES.chp2) },
    { key: "chp3", label: "CHP-3", field: point(SOURCES.chp3) },
    { key: "chp1", label: "CHP-1", field: point(SOURCES.chp1) },
    { key: "other", label: "Other urban sources", field: other },
  ];
  const monitors = MONITORS.map((m) => ({ ...m, k: cellOf(m.x, m.y) }));
  return { grid, air, city, elevation, groups, monitors, roadsField: traffic };
}

// ------------------------------------------------------------------ meteorology presets

/** Wind given as speed and the direction it blows FROM (meteorological, degrees). */
export function windVector(speed, fromDeg) {
  const r = (fromDeg * Math.PI) / 180;
  return { ux: -speed * Math.sin(r), uy: -speed * Math.cos(r) };
}

export const METEO = {
  winterTypical: { label: "Typical winter day", H: 393, speed: 0.8, from: 160, K: 100, ve: 0.002, vd: 0.001, background: 5 },
  winterEpisode: { label: "Smog episode: calm + strong inversion", H: 250, speed: 0.5, from: 160, K: 80, ve: 0.0015, vd: 0.001, background: 5 },
  winterWindy: { label: "Windy winter day", H: 700, speed: 3.5, from: 250, K: 150, ve: 0.004, vd: 0.001, background: 5 },
  summer: { label: "Summer day (no heating)", H: 1970, speed: 2.0, from: 160, K: 200, ve: 0.01, vd: 0.001, background: 5 },
};

export const SEASON_EMISSIONS = {
  winter: { traffic: 1, stoves: 1, chp1: 1, chp2: 1, chp3: 1, other: 1 },
  // Summer: no space heating (stoves off), CHPs only make hot water (assumed 30% of winter load)
  summer: { traffic: 1, stoves: 0, chp1: 0.3, chp2: 0.3, chp3: 0.3, other: 1 },
};

// ------------------------------------------------------------------ calibration

// Share of the locally produced winter PM2.5 at city scale, by source group.
// Published estimates differ (see README); these defaults sit between them and can be changed in the app.
export const DEFAULT_SHARES = { traffic: 0.45, stoves: 0.25, chp: 0.25, other: 0.05 };
// How CHP emissions split between plants: CHP-2 dominates the city's stationary-source emissions
// (about 38 of 46 thousand tonnes in 2021); CHP-1 has already been converted to gas.
export const CHP_SPLIT = { chp2: 0.8, chp3: 0.15, chp1: 0.05 };

// Observed winter mean PM2.5 and boundary-layer height (Tursumbayeva et al., 2022, Aerosol Air Qual. Res.)
export const OBSERVED = { winter: { pm25: 94.0, H: 393 }, summer: { pm25: 9.9, H: 1970 } };

export function meteoParams(m) {
  const { ux, uy } = windVector(m.speed, m.from);
  return { ux, uy, K: m.K, H: m.H, ve: m.ve, vd: m.vd, closed: false, maxDt: 120 };
}

/** City-mean steady-state concentration per group for an emission rate of 1 µg/s each. */
export function unitResponses(model, meteo, hours = 72) {
  const sim = new Simulation(model.grid, model.groups);
  const rates = {};
  model.groups.forEach((g) => { rates[g.key] = 1; });
  sim.setRates(rates);
  sim.advance(meteoParams(meteo), hours * 3600);
  const means = sim.meanOver(model.city);
  const out = {};
  model.groups.forEach((g, i) => { out[g.key] = means[i]; });
  return out;
}

/**
 * Emission rates [µg/s] such that, in the typical winter weather, the city mean equals the observed 94 µg/m³
 * and each source group contributes its share.
 */
export function calibrate(response, shares = DEFAULT_SHARES, target = OBSERVED.winter.pm25, background = METEO.winterTypical.background) {
  const local = target - background;
  const rates = {
    traffic: (shares.traffic * local) / response.traffic,
    stoves: (shares.stoves * local) / response.stoves,
    other: (shares.other * local) / response.other,
  };
  const chpUnit = CHP_SPLIT.chp2 * response.chp2 + CHP_SPLIT.chp3 * response.chp3 + CHP_SPLIT.chp1 * response.chp1;
  const chpScale = (shares.chp * local) / chpUnit;
  for (const key of ["chp1", "chp2", "chp3"]) rates[key] = CHP_SPLIT[key] * chpScale;
  return rates;
}

// ------------------------------------------------------------------ policies

// CHP-2 gas conversion: emissions expected to fall from 37.3 to 2.7 thousand tonnes a year (Samruk-Kazyna).
export const CHP2_GAS_FACTOR = 2.7 / 37.3;
// CHP-3 gas conversion: plant emissions reported to fall by 88%.
export const CHP3_GAS_FACTOR = 0.12;

/** Apply policy choices to calibrated winter rates. */
export function policyRates(base, season, policy) {
  const s = SEASON_EMISSIONS[season];
  return {
    traffic: base.traffic * s.traffic * (1 - policy.trafficCut),
    stoves: base.stoves * s.stoves * (1 - policy.stovesToGas),
    chp1: base.chp1 * s.chp1,
    chp2: base.chp2 * s.chp2 * (policy.chp2Gas ? CHP2_GAS_FACTOR : 1),
    chp3: base.chp3 * s.chp3 * (policy.chp3Gas ? CHP3_GAS_FACTOR : 1),
    other: base.other * s.other,
  };
}

export const NO_POLICY = { chp2Gas: false, chp3Gas: false, stovesToGas: 0, trafficCut: 0 };
