# SmogLab Almaty: How Sure Is the Smog Forecast?

## Inspiration

Almaty has some of the worst winter air of any city in Central Asia. In winter the average PM2.5 is **94 µg/m³** (Tursumbayeva et al., 2022), more than six times the WHO 24-hour guideline. Cold air gets trapped under a 393 m inversion against the mountains. The city is now converting its largest coal plant, CHP-2, to gas. Everyone wants to know how much cleaner the air will be. A single model run gives one number, but a decision needs to know **how wrong that number could be, and why**.

## What it does

SmogLab is an interactive model of PM2.5 over Almaty that runs in the browser. For this challenge I added an **Uncertainty** tab and a 5-page report. They answer three questions.

**1. How big is the effect, with error bars?** 200 versions of the model, each with 20 uncertain inputs changed at once and re-calibrated to the observed 94 µg/m³:

| Result | Median | 90% range |
|---|---|---|
| CHP-2 on gas: fall in winter city mean | **19.1%** (−17.9 µg/m³) | 10.7–29.6% |
| All four policies (both CHPs on gas, half the coal stoves on gas, traffic −20%) | **56.9 µg/m³** (from 94) | 49.7–62.7 |
| Summer mean, **never fitted** (observed 9.9) | **10.0 µg/m³** | 6.4–14.1 |

**2. Does it beat a simple baseline?** The summer mean is a true out-of-sample test. The same 200 input sets were run through three simpler models:

| Model of the summer mean | Median | Versions within ±30% of 9.9 |
|---|---|---|
| Emissions only (proportional rollback) | 56.4 | 0% |
| Box model: + mixing height | 16.1 | 8% |
| Box model: + mixing height × wind | 9.5 | 84% |
| **SmogLab (2D transport, terrain)** | **10.0** | **81%** |

So the seasonal contrast comes from ventilation, meaning mixing height and wind together. A box model gets the city average too, and I report that plainly. But it cannot say *where* the smoke goes, and that turns out to matter.

**3. What would change the recommendation?**
- **The CHP-2 result depends almost only on one number**, the CHPs' share of winter PM2.5 (rank regression coefficient 0.98, R² 0.99). Once the model is re-calibrated, weather hardly matters. **To narrow the forecast, Almaty needs better source apportionment, not better weather data.**
- **Where a plant stands matters as much as what it emits.** CHP-3 lies north of the city. Under the usual southerly winter wind, converting it to gas changes the city mean by at most **0.002 µg/m³** in all 200 versions. A location-blind box model would credit it with **2.9 µg/m³**, and with a steady north wind the same switch saves **11.8**. So the CHP-3 decision depends on the day–night wind cycle.
- **Even all four policies together** leave the winter mean above 45 µg/m³ in every version. That is still three times the WHO guideline.

## How I built it

**The model (built before this challenge).** The depth-averaged advection–diffusion equation in the winter mixed layer:

∂C/∂t + u·∇C = ∇·(K∇C) + S/H − (vₑ + v_d)·C/H

It is solved by finite volumes on 128 × 104 cells of 250 m. Advection uses a TVD van Leer scheme, diffusion is explicit, and loss is exact exponential decay. Mountains block the wind. There is one tracer per source group, and the equation is linear in emissions. It passes six checks against exact solutions: mass conservation to 10⁻¹⁵, second-order diffusion, and a Gaussian plume to within 0.18%.

**New during this challenge (22 December 2026):**
1. **Latin hypercube sample** (N = 200) of 20 inputs: winter and summer mixing height, wind speed and direction, eddy diffusivity, ventilation, deposition, background, the CHP split, the summer CHP load and the gas-conversion factors. Source shares come from a Dirichlet distribution, so they always sum to one.
2. **Re-calibration in every version** to the observed winter mean. Without it, an uncertain mixing height would just rescale every answer. A nominal version reproduces the app exactly, with a difference of 0.
3. **Three baseline models** run on the same samples, as an honest comparison.
4. **Sensitivity analysis** with standardised rank regression coefficients (R² 0.92–0.99) and bootstrap errors on the percentiles.
5. **Grid convergence** at 500, 250 and 125 m. Halving the cell changes results by less than 0.1%, and the summer value converges at observed order 2.4 (GCI 0.016%). A **steady-state check** (72 h vs 144 h) shows no change to machine precision.

The Monte Carlo uses the app's own JavaScript solver in Node.js, about 45 minutes on 2 cores. Statistics and figures were done in Python (NumPy, SciPy, Matplotlib).

## Challenges I ran into

- Making the uncertainty meaningful. A naive Monte Carlo without re-calibration gives huge, misleading ranges, because a lower mixing height makes everything dirtier. Re-calibrating every version to the observation is what turns it into a fair question.
- Being honest about the baseline. I expected the 2D model to clearly beat a box model on the city mean. It doesn't: the ventilation-coefficient box model is just as good. The real value of the 2D model showed up somewhere else, in the CHP-3 location effect.
- Grid convergence for the winter values is not monotonic: they change by less than 0.1% in both directions. So I report the bound and do not claim an order.

## Accomplishments that I'm proud of

- An out-of-sample check: the observed summer mean sits at the **48th percentile** of 200 predictions that were never fitted to it.
- A finding that changes a policy conclusion: CHP-3's benefit is invisible in the city under southerly winds.
- Everything is reproducible. Samples, outputs, scripts and a notebook are in the repository.

## What I learned

Uncertainty analysis tells you more than "± something". It tells you **which measurement would be worth making next**. Here that is the source apportionment, not more weather data.

## What's next

- Add the mountain–valley day–night wind cycle, which the CHP-3 result shows to matter.
- Replace my judgement-based input ranges with measured distributions as source-apportionment studies come out.
- Publish the analysis as a preprint.

## Earlier work

**Earlier work (before this challenge):** the SmogLab model, its numerics, the verification suite, the calibration and the interactive map.
**New during the challenge:** the whole uncertainty framework, the Monte Carlo, the baselines, the sensitivity and convergence studies, the CHP-3 finding, the Uncertainty tab and the report.

## Sources

1. Tursumbayeva M., Kerimray A., Karaca F., Permadi D.A. (2022). Aerosol and Air Quality Research 22(8), 210294. https://doi.org/10.4209/aaqr.210294
2. McKay, Beckman & Conover (1979), Technometrics 21(2), 239–245 (Latin hypercube sampling).
3. Saltelli et al. (2008), Global Sensitivity Analysis: The Primer.
4. Roache (1994), J. Fluids Eng. 116, 405–413 (grid convergence index).
5. Emission data: Samruk-Kazyna (CHP-2 37.3 → 2.7 kt/yr), Global Energy Monitor (CHP-3 −88%), Kyushu University (38 of 46 kt from CHP-2). Full list in the report.
