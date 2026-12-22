// Uncertainty tab: shows the precomputed Monte Carlo, sensitivity and grid-convergence results
// (docs/uq/uq.json, made by uq/analyse.py from runs of uq/uq_worker.mjs and uq/grid_conv.mjs).
const $ = (s) => document.querySelector(s);
const f1 = (v) => v.toFixed(1);
const range = (o, d = 1) => `${o.p5.toFixed(d)}–${o.p95.toFixed(d)}`;

let loaded = false;
export async function showUncertainty() {
  if (loaded) return;
  loaded = true;
  let u;
  try {
    u = await (await fetch(new URL("../docs/uq/uq.json", import.meta.url))).json();
  } catch (e) {
    $("#uq-stats").textContent = "Could not load the uncertainty results.";
    return;
  }
  $("#uq-n").textContent = `${u.n} versions, ${u.nInputs} inputs varied by Latin hypercube sampling.`;

  const o = u.outputs;
  const stat = (title, main, sub) => `<div class="uq-stat"><p class="small muted">${title}</p><p class="v">${main}</p><p class="r">${sub}</p></div>`;
  $("#uq-stats").innerHTML =
    stat("CHP-2 on gas, city winter mean", `−${f1(o.dCHP2pct.median)}%`, `90% range ${range(o.dCHP2pct)}% · −${f1(o.dCHP2.median)} µg/m³`) +
    stat("All policies together", `${f1(o.winter_all.median)} µg/m³`, `90% range ${range(o.winter_all)} µg/m³ (from 94)`) +
    stat("Summer mean, not fitted", `${f1(o.summerPred.median)} µg/m³`, `90% range ${range(o.summerPred)} · observed ${u.summer.observed}`);
  $("#uq-fig1").alt = u.figures.fig1.alt;
  $("#uq-cap1").textContent = u.figures.fig1.caption;
  $("#uq-fig2").alt = u.figures.fig2.alt;
  $("#uq-cap2").textContent = u.figures.fig2.caption;

  $("#uq-ladder tbody").innerHTML = u.ladder.map((r) =>
    `<tr${r.ours ? ' class="group"' : ""}><td>${r.label}</td><td>${f1(r.median)} [${range(r)}]</td><td>${r.verdict}</td></tr>`).join("");
  $("#uq-ladder-note").textContent = u.ladderNote;
  $("#uq-sens-note").textContent = u.sensNote;
  $("#uq-chp3").textContent = u.chp3Note;

  $("#uq-grid tbody").innerHTML = u.grid.rows.map((r) =>
    `<tr><td>${r.dx} m</td><td>${r.cells}</td><td>${r.winter_chp2.toFixed(2)}</td><td>${r.winter_all.toFixed(2)}</td><td>${r.summerPred.toFixed(3)}</td></tr>`).join("");
  $("#uq-grid-note").textContent = u.grid.note;
}
