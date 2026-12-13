# ASI Explorer: roadmap

Planned improvements to the [ASI Explorer](https://harsh54pro.github.io/asi-explorer/), from the point of
view of economics students and researchers. Items are grouped by priority. Suggested order of work:
**1 → 2 → 3 → 4 → 9 → 10**, then the rest.

Status: ⬜ planned · 🟨 in progress · ✅ done

## 🔴 Priority 1: Trustworthy numbers

| # | Feature | What it adds | Why it matters | Status |
|---|---|---|---|---|
| 1 | **Standard economic ratios** | GVA per worker, output per worker, capital per worker, capital–output ratio, wage share of GVA, average wage, profit ratio, import intensity, female share, contract-worker share | Students need ratios, not only totals. They must be computed as Σw·x / Σw·y (ratio of weighted totals), never as an average of each factory's ratio. | ⬜ |
| 2 | **Sample-size warnings** | Flag groups built from very few sampled factories (for example fewer than 10). Later, add standard errors using the ASI strata. | Stops conclusions being drawn from a handful of factories. | ⬜ |
| 3 | **Real vs nominal values** | Deflate money values with WPI or GVA deflators, with a choice of base year | Trends over 2015–2024 are otherwise mostly inflation. | ⬜ |
| 4 | **Check against official figures** | Each year's all-India totals shown next to MoSPI's published ASI summary | Builds trust and settles the GVA and "F item 5" caveats. | ⬜ |

## 🟠 Priority 2: Analysis tools

| # | Feature | What it adds | Status |
|---|---|---|---|
| 5 | **Growth and trends** | Year-on-year growth, compound annual growth (CAGR), indexed series (2016 = 100) | ⬜ |
| 6 | **Distributions** | Firm-size classes (1–49, 50–199, 200+ persons engaged), percentiles, the "missing middle" | ⬜ |
| 7 | **Concentration and location** | HHI by industry, top-firm shares, state location quotients | ⬜ |
| 8 | **Comparisons** | Two years or two groups side by side, with the difference and % change | ⬜ |

## 🟢 Priority 3: Outputs and visuals

| # | Feature | What it adds | Status |
|---|---|---|---|
| 9 | **India map** | State choropleth of any estimate or ratio, with hover details | ✅ |
| 10 | **Stata and Excel export** | `.dta` with variable and value labels, `.xlsx` alongside the CSV | ⬜ |
| 11 | **Animations and polish** | Smooth chart transitions, loading progress, small interface touches | ✅ |

## 🔵 Priority 4: Research support

| # | Feature | What it adds | Status |
|---|---|---|---|
| 12 | **Industry concordance** | NIC-2008 ↔ ISIC rev.4 ↔ NPCMS/HS crosswalks for linking to trade and international data | ⬜ |
| 13 | **Citation and reproducibility** | A "How to cite" section, the data version on every export, a Zenodo DOI for use in theses | ⬜ |
| 14 | **Research-question presets** | One-click examples such as "How did labour productivity change after COVID?" that fill in the query builder | ⬜ |

## Notes

* Items 9 and 10 are fairly quick: a Stata `.dta` file can be written directly in the browser, and an
  India map needs only a state boundary file of about 1 MB.
* Suggestions are welcome: open an issue on the repository.
