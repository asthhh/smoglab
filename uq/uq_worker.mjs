// SmogLab uncertainty quantification worker.
// For each sampled input set: solve the app's own model (js/model.js, js/almaty.js) to steady state for the
// sampled winter and summer weather, re-calibrate emissions to the observed winter mean (94 ug/m3) with the
// sampled source shares, then evaluate policies and the (not fitted) summer prediction.
// Usage: node uq_worker.mjs samples.csv first last out.jsonl
import fs from "node:fs";
import { buildCity, unitResponses, OBSERVED, calibrate, policyRates, METEO, NO_POLICY } from "../js/almaty.js";

const [,, csv, first, last, outPath] = process.argv;
const lines = fs.readFileSync(csv, "utf8").trim().split("\n");
const head = lines[0].split(",");
const rows = lines.slice(1).map((l) => Object.fromEntries(l.split(",").map((v, i) => [head[i], Number(v)])));
const model = buildCity();
const KEYS = model.groups.map((g) => g.key);

function calib(resp, s) {            // same algebra as almaty.js calibrate(), with sampled CHP split
  const local = OBSERVED.winter.pm25 - s.background;
  const split = { chp2: s.chp2Split, chp3: (1 - s.chp2Split) * 0.75, chp1: (1 - s.chp2Split) * 0.25 };
  const r = { traffic: s.sTraffic * local / resp.traffic, stoves: s.sStoves * local / resp.stoves, other: s.sOther * local / resp.other };
  const unit = split.chp2 * resp.chp2 + split.chp3 * resp.chp3 + split.chp1 * resp.chp1;
  for (const k of ["chp1", "chp2", "chp3"]) r[k] = split[k] * s.sChp * local / unit;
  return r;
}
function pol(b, s, season, p) {      // same algebra as almaty.js policyRates(), with sampled factors
  const chpF = season === "summer" ? s.chpSummer : 1, stF = season === "summer" ? 0 : 1;
  return { traffic: b.traffic * (1 - (p.trafficCut || 0)), stoves: b.stoves * stF * (1 - (p.stovesToGas || 0)),
    chp1: b.chp1 * chpF, chp2: b.chp2 * chpF * (p.chp2Gas ? s.chp2Gas : 1), chp3: b.chp3 * chpF * (p.chp3Gas ? s.chp3Gas : 1), other: b.other };
}
const mean = (resp, rates, bg) => KEYS.reduce((a, k) => a + resp[k] * rates[k], 0) + bg;
const POLICIES = { chp2: { chp2Gas: true }, chp3: { chp3Gas: true }, chpBoth: { chp2Gas: true, chp3Gas: true },
  stoves50: { stovesToGas: 0.5 }, traffic20: { trafficCut: 0.2 },
  all: { chp2Gas: true, chp3Gas: true, stovesToGas: 0.5, trafficCut: 0.2 } };

const out = fs.openSync(outPath, "a");
for (const s of rows.filter((r) => r.id >= +first && r.id <= +last)) {
  const t0 = Date.now();
  const w = unitResponses(model, { H: s.H, speed: s.speed, from: s.from, K: s.K, ve: s.ve, vd: s.vd });
  const su = unitResponses(model, { H: s.Hs, speed: s.speeds, from: s.froms, K: s.Ks, ve: s.ves, vd: s.vd });
  const b = calib(w, s);
  const res = { id: s.id, winterBase: mean(w, pol(b, s, "winter", {}), s.background),
    summerPred: mean(su, pol(b, s, "summer", {}), s.background), respWinter: w, respSummer: su, seconds: (Date.now() - t0) / 1000 };
  for (const [k, p] of Object.entries(POLICIES)) res["winter_" + k] = mean(w, pol(b, s, "winter", p), s.background);
  if (s.id === 0) {                  // the nominal sample must reproduce the app's own functions exactly
    const appBase = calibrate(w);
    const app = mean(w, policyRates(appBase, "winter", { ...NO_POLICY, chp2Gas: true }), 5);
    const appS = mean(su, policyRates(appBase, "summer", NO_POLICY), 5);
    res.appCheck = { chp2: app, summer: appS, dChp2: app - res.winter_chp2, dSummer: appS - res.summerPred };
  }
  fs.writeSync(out, JSON.stringify(res) + "\n");
}
