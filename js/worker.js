// Runs the expensive steady-state computation off the main thread.
// For a given weather it returns one field per source group for an emission of 1 µg/s.
// Because the model is linear in emissions, any policy mix is then an instant weighted sum.
import { buildCity, meteoParams } from "./almaty.js";
import { Simulation } from "./model.js";

const model = buildCity();

self.onmessage = (e) => {
  const { id, meteo, hours } = e.data;
  const sim = new Simulation(model.grid, model.groups);
  const ones = {};
  model.groups.forEach((g) => { ones[g.key] = 1; });
  sim.setRates(ones);
  const p = meteoParams(meteo);
  const total = hours * 3600;
  const chunk = 2 * 3600;
  for (let t = 0; t < total; t += chunk) {
    sim.advance(p, Math.min(chunk, total - t));
    self.postMessage({ id, progress: Math.min(1, (t + chunk) / total) });
  }
  const fields = {};
  model.groups.forEach((g, i) => { fields[g.key] = sim.C[i]; });
  self.postMessage({ id, done: true, fields }, sim.C.map((c) => c.buffer));
};
