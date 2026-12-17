import { test } from "node:test";
import assert from "node:assert/strict";
import { NUMERICAL_TESTS } from "../js/verify.js";
import {
  buildCity, METEO, OBSERVED, DEFAULT_SHARES, NO_POLICY, unitResponses, calibrate, policyRates, meteoParams,
  CHP2_GAS_FACTOR, windVector,
} from "../js/almaty.js";
import { Simulation, makeField } from "../js/model.js";

for (const check of NUMERICAL_TESTS) {
  test(`numerics: ${check.name}`, () => {
    const r = check();
    assert.ok(r.pass, `${r.name}: got ${r.value}, need ${r.threshold}`);
  });
}

const model = buildCity();
const winter = unitResponses(model, METEO.winterTypical);
const base = calibrate(winter);
const cityMean = (resp, rates, bg) => bg + Object.keys(rates).reduce((s, k) => s + rates[k] * resp[k], 0);

test("calibration reproduces the observed winter mean (94.0 µg/m³)", () => {
  const v = cityMean(winter, policyRates(base, "winter", NO_POLICY), METEO.winterTypical.background);
  assert.ok(Math.abs(v - OBSERVED.winter.pm25) < 0.05, `got ${v}`);
});

test("source shares after calibration match the chosen shares", () => {
  const local = OBSERVED.winter.pm25 - METEO.winterTypical.background;
  assert.ok(Math.abs((base.traffic * winter.traffic) / local - DEFAULT_SHARES.traffic) < 1e-9);
  const chp = base.chp1 * winter.chp1 + base.chp2 * winter.chp2 + base.chp3 * winter.chp3;
  assert.ok(Math.abs(chp / local - DEFAULT_SHARES.chp) < 1e-9);
});

test("summer is predicted (not fitted) within 30% of the observed 9.9 µg/m³", () => {
  const summer = unitResponses(model, METEO.summer);
  const v = cityMean(summer, policyRates(base, "summer", NO_POLICY), METEO.summer.background);
  assert.ok(Math.abs(v / OBSERVED.summer.pm25 - 1) < 0.3, `got ${v}`);
});

test("steady state is reached: 72 h and 120 h give the same city mean", () => {
  const longer = unitResponses(model, METEO.winterTypical, 120);
  for (const k of Object.keys(winter)) {
    if (winter[k] < 1e-15) continue; // e.g. CHP-3 is downwind of the city in this weather
    assert.ok(Math.abs(longer[k] / winter[k] - 1) < 1e-3, k);
  }
});

test("linearity: a weighted sum of unit fields equals a direct simulation with those rates", () => {
  const p = meteoParams(METEO.winterWindy);
  const unit = new Simulation(model.grid, model.groups);
  unit.setRates(Object.fromEntries(model.groups.map((g) => [g.key, 1])));
  unit.advance(p, 6 * 3600);
  const rates = policyRates(base, "winter", { chp2Gas: true, chp3Gas: false, stovesToGas: 0.5, trafficCut: 0.2 });
  const direct = new Simulation(model.grid, model.groups);
  direct.setRates(rates);
  direct.advance(p, 6 * 3600);
  const a = direct.total(makeField(model.grid));
  const b = makeField(model.grid);
  model.groups.forEach((g, i) => { for (let k = 0; k < b.length; k++) b[k] += rates[g.key] * unit.C[i][k]; });
  let maxRel = 0;
  for (let k = 0; k < a.length; k++) if (a[k] > 1e-6) maxRel = Math.max(maxRel, Math.abs(a[k] - b[k]) / a[k]);
  assert.ok(maxRel < 1e-9, `max relative difference ${maxRel}`);
});

test("physics sanity: a lower inversion or weaker wind gives more smog", () => {
  const rates = policyRates(base, "winter", NO_POLICY);
  const low = unitResponses(model, { ...METEO.winterTypical, H: 250 }, 72);
  const windy = unitResponses(model, { ...METEO.winterTypical, speed: 2 }, 72);
  const ref = cityMean(winter, rates, 0);
  assert.ok(cityMean(low, rates, 0) > ref);
  assert.ok(cityMean(windy, rates, 0) < ref);
});

test("policies only ever reduce PM2.5, and CHP-2 on gas uses the published 37.3 → 2.7 kt factor", () => {
  assert.ok(Math.abs(CHP2_GAS_FACTOR - 2.7 / 37.3) < 1e-12);
  const none = cityMean(winter, policyRates(base, "winter", NO_POLICY), 0);
  const chp2 = cityMean(winter, policyRates(base, "winter", { ...NO_POLICY, chp2Gas: true }), 0);
  const all = cityMean(winter, policyRates(base, "winter", { chp2Gas: true, chp3Gas: true, stovesToGas: 1, trafficCut: 0.3 }), 0);
  assert.ok(chp2 < none && all < chp2);
});

test("wind direction convention: wind FROM the south blows north", () => {
  const { ux, uy } = windVector(2, 180);
  assert.ok(Math.abs(ux) < 1e-12 && Math.abs(uy - 2) < 1e-12);
});
