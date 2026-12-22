# Uncertainty, sensitivity and convergence (added 22 December 2026)

Added for the GIL Global Mathematical Modeling & Innovation Challenge. The model in `js/` (equation, numerics,
verification, calibration) was built before; everything in this folder and in `docs/uq/` is new.

| File | What it is |
|---|---|
| `samples.csv` | 201 input sets: id 0 = the app's nominal settings, ids 1–200 = Latin hypercube sample of 20 inputs (seed 20261222) |
| `uq_worker.mjs` | Solves the app's own model for each sample (winter + summer steady state), re-calibrates to 94 µg/m³, evaluates policies and the summer mean |
| `mc_outputs.jsonl` | Output of the worker for all 201 samples (unit responses per source group included) |
| `grid_conv.mjs` | Grid convergence (500 / 250 / 125 m), 72 h vs 144 h steady-state check, north-wind CHP-3 check |
| `grid_A.json`, `grid_B.json` | Output of `grid_conv.mjs` |
| `analyse.ipynb` | Statistics, sensitivity (rank regression), figures, `docs/uq/uq.json`, PDF report |

Rerun (Node 18+, from the repository root):

```bash
node uq/uq_worker.mjs uq/samples.csv 0 200 out.jsonl        # ~90 min on one core; split the id range to use more
node uq/grid_conv.mjs 500,250 extras > grid_A.json
node uq/grid_conv.mjs 125 > grid_B.json                      # ~6 min
```

Main results (200 versions): CHP-2 on gas lowers the winter city mean by 19.1% (90% range 10.7–29.6%);
all policies give 56.9 µg/m³ (49.7–62.7); the summer mean, never fitted, is 10.0 µg/m³ (6.4–14.1) against 9.9 observed.
Report: `docs/uq/SmogLab-uncertainty-report.pdf`.
