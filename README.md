# SmogLab Almaty 🏔️🌫️

**Why winter smog gets trapped over Almaty, and what actually clears it.**

SmogLab is an interactive, verified air-pollution model of Almaty that runs in the browser. It solves the advection–diffusion equation for PM2.5 in the winter inversion layer on a 32 × 26 km grid, is calibrated to measurements in Almaty, and lets anyone test policies such as **CHP-2's switch from coal to gas** (97% complete in November 2026).

**Live app:** https://asthhh.github.io/smoglab/

Built for the **Computational Science Challenge 2026** (Global Innovation League): tracks *Computational Physics* and *Engineering Simulations*.

---

## The problem

Almaty has some of the worst winter air in Central Asia. A Nazarbayev University study measured a **winter mean PM2.5 of 94.0 µg/m³**, more than 6× the WHO 24-hour guideline of 15 µg/m³, against **9.9 µg/m³ in summer**. Emissions are only part of the story. The city sits in a basin under the Ile Alatau mountains, and in winter a temperature inversion caps the air at a few hundred metres: the study found a mean boundary-layer height of **393 m in winter vs 1970 m in summer**. Pollution has nowhere to go.

The city is now spending hundreds of billions of tenge on fixes: CHP-2's conversion to gas, plans for CHP-3, and gas for private houses that burn coal. **How much will each one help, and in which weather?** SmogLab makes that question something anyone can explore.

## What it does

- **Live PM2.5 map** of a schematic Almaty: mountains, city, three CHP plants, coal-stove housing on the outskirts and a road grid, with wind shown as moving particles.
- **Weather scenarios:** typical winter day, smog episode (strong inversion, calm), windy day and summer, plus custom mixing height, wind speed and direction.
- **Policies:** CHP-2 on gas, CHP-3 on gas, % of private houses moved from coal to gas, % cut in traffic emissions, each updating the map instantly.
- **Source apportionment:** how many µg/m³ each source adds to the city average, or at any point you click.
- **Watch it build up:** start from clean air and watch smog accumulate over 48 hours under the inversion.
- **Verification tab:** runs 6 numerical checks and 2 observation checks live in the browser.
- **Method & sources tab:** the equations, numerics, assumptions, limitations and every source.

Example results (typical winter day): city mean **94 µg/m³**; CHP-2 on gas → **75 (−20%)**; all policies together (both CHPs on gas, all stoves on gas, traffic −30%) → **41 (−57%)**. In a smog episode the same city reaches **217 µg/m³**. The strongest lever depends on the weather, and even with every policy the winter air stays above the WHO guideline, because the inversion multiplies whatever is emitted.

## The model

Depth-averaged PM2.5 concentration *C* in the mixed layer of height *H*:

```
∂C/∂t + u·∇C = ∇·(K ∇C) + S(x,y)/H − (vₑ + v_d)/H · C
```

| Term | Meaning |
|---|---|
| u·∇C | wind transport, blocked by the mountains (no flux into terrain) |
| ∇·(K∇C) | turbulent horizontal mixing |
| S/H | emissions diluted into the mixed layer: a shallow inversion means a high concentration |
| (vₑ+v_d)/H·C | ventilation through the inversion top and dry deposition |

### Numerics

- Finite volumes, 128 × 104 cells of 250 m.
- **Advection:** dimension-split Lax–Wendroff flux with a **van Leer limiter** (TVD: second order, no negative values, no spurious peaks), alternating sweep order.
- **Diffusion:** explicit 5-point scheme, no flux into terrain.
- **Sources/loss:** exact exponential loss split symmetrically around the emission (second order in time).
- Automatic time step from the CFL and diffusion stability limits.
- **One tracer per source group:** contributions add up exactly.
- **Linearity trick:** the equation is linear in emissions, so for each weather the app computes one steady-state field per source once (72 simulated hours, in a Web Worker), and every policy combination after that is an instant weighted sum. A test checks that this equals a direct simulation to 10⁻⁹.

### Calibration

1. Source shares of winter PM2.5 (defaults: traffic 45%, coal stoves 25%, CHPs 25%, other 5%) are set between published estimates, which differ: the city administration put vehicles at about half and power plants at just over a quarter; the World Bank put household solid-fuel heating at about 25%. You can change the shares in the app.
2. CHP emissions are split CHP-2 80%, CHP-3 15%, CHP-1 5%. CHP-2 produced about 38 of the 46 thousand tonnes of Almaty's stationary-source emissions in 2021, and CHP-1 is already on gas.
3. Emission rates are scaled once so the **typical winter day** (H = 393 m, light wind) gives the observed **94.0 µg/m³**.
4. Policy factors come from published figures: CHP-2 on gas cuts emissions from **37.3 to 2.7 thousand tonnes a year**; CHP-3 on gas cuts **88%**.

### Verification

| Check | Result |
|---|---|
| Mass conservation (closed box, wind + diffusion + terrain, 6 h) | relative error 2 × 10⁻¹⁵ |
| Positivity and no new extrema (sharp front) | min 0, max 99.91 of 100 |
| Diffusion vs exact Gaussian solution | 0.033% L2 error, **observed order 2.00** |
| Advection of a puff 7.4 km in 1 h | position error 0.34 m, 91% of peak kept |
| Steady point-source plume vs analytic Gaussian plume (2–10 km) | max error **0.18%** |
| Box-model steady state S/(vₑ+v_d) | error 4 × 10⁻⁵ % |
| Winter calibration (fitted) | 94.0 µg/m³ vs 94.0 observed |
| **Summer prediction (not fitted)** | **9.2 µg/m³ vs 9.9 observed (−7%)** |

The summer check is the important one: with summer mixing height and wind, no stove heating and CHPs at 30% for hot water, the model predicts the observed summer mean without any further tuning.

## Uncertainty (added 22 December 2026)

200 versions of the model, each with 20 uncertain inputs changed at once (weather in both seasons, source shares, CHP split, gas-conversion factors) and re-calibrated to 94 µg/m³:

| Result | Median | 90% range |
|---|---|---|
| CHP-2 on gas, fall in winter city mean | 19.1% | 10.7–29.6% |
| All four policies, winter city mean | 56.9 µg/m³ | 49.7–62.7 |
| Summer mean (not fitted; observed 9.9) | 10.0 µg/m³ | 6.4–14.1 |

- The CHP-2 result depends almost only on the CHPs' share of winter PM2.5 (rank regression coefficient 0.98): better source apportionment, not better weather data, would narrow it.
- CHP-3 lies north of the city: under southerly winter winds its conversion changes the city mean by at most 0.002 µg/m³ in all 200 versions, while a location-blind box model would credit it with 2.9.
- Halving the grid cell (250 → 125 m) changes results by less than 0.1%.

See the app's **Uncertainty** tab, `docs/uq/SmogLab-uncertainty-report.pdf` and `uq/`.

## Limitations

- The map is schematic. Positions show the structure of the city, not exact addresses.
- One vertical layer: tall stacks can partly emit above a shallow inversion; here all emissions mix into the layer.
- Steady wind per scenario; real winds follow a daily mountain–valley cycle.
- PM2.5 is one linear pollutant; secondary aerosol chemistry is not modelled explicitly.
- Source shares are uncertain. The app is for understanding mechanisms and comparing scenarios, not for forecasting a particular day.

## Run it

Static site, no build step:

```bash
python -m http.server 8000   # then open http://localhost:8000
```

Tests (Node 18+), about 45 seconds:

```bash
node --test
```

14 tests: the 6 numerical checks, calibration, source shares, the summer out-of-sample check, steady-state convergence, linearity, physics sanity (lower inversion or weaker wind → more smog), policy monotonicity and the wind-direction convention.

## Files

```
js/model.js     numerical core (grid, TVD advection, diffusion, sources, Simulation)
js/verify.js    verification suite (used by tests and the Verification tab)
js/almaty.js    city geometry, sources, weather presets, calibration, policies
js/worker.js    steady-state solver in a Web Worker
js/app.js       interactive map and controls
js/uq.js        Uncertainty tab (reads docs/uq/uq.json)
uq/             Monte Carlo, sensitivity and grid-convergence scripts and data
docs/uq/        uncertainty figures, results file and PDF report
tests/          Node test suite
```

## Sources

1. Tursumbayeva M., Kerimray A., Karaca F., Permadi D.A. (2022). Planetary Boundary Layer and its Relationship with PM2.5 Concentrations in Almaty, Kazakhstan. *Aerosol and Air Quality Research* 22(8), 210294. https://doi.org/10.4209/aaqr.210294
2. Samruk-Kazyna: CHP-2 emissions from 37,300 to 2,700 tonnes a year after conversion. https://sk.kz/press-center/news/79337/?lang=en
3. Trend News Agency (28 Nov 2026): CHP-2 gas conversion 97% complete. https://www.trend.az/casia/kazakhstan/4251733.html
4. Kyushu University: Almaty stationary-source emissions in 2021, 38 of 46 thousand tonnes from CHP-2. https://catalog.lib.kyushu-u.ac.jp/opac_download_md/7172249/pp127-136.pdf
5. Global Energy Monitor: Almaty-3 (CHP-3) gas conversion, −88% emissions. https://www.gem.wiki/Almaty-3_power_station
6. *Urban Science* (2025) review, citing the World Bank on household heating (~25% of PM2.5). https://www.mdpi.com/2413-8851/9/11/464
7. AFP (2020), citing the Almaty city administration on emission shares. https://thenews.com.pk/print/616213-smog-veils-central-asia-cities-as-smoky-stoves-choke-locals
8. WHO Global Air Quality Guidelines (2021): PM2.5 24-hour guideline 15 µg/m³, interim targets 150/100/75/50 µg/m³.

## AI disclosure

I used Claude (Anthropic) as an AI coding assistant while building SmogLab. I reviewed and tested the code and can explain the model, the numerics and every check. The app itself uses no AI service.

## License

MIT © 2026 Asadulla Yarulin
