# ASI Integrated Relational Database (2015-16 → 2023-24)

One SQLite database that combines nine years of Annual Survey of Industries unit-level data
(blocks A–J) with the categorical code lists, using a single harmonised set of keys and codes.

**Web explorer: <https://harsh54pro.github.io/asi-explorer/>**: build a query with filters
(years, states, industry, unit status, block-specific items), see what it returns, and download a CSV.
Everything runs in the browser, so no server or install is needed.

| | |
|---|---|
| Survey years | 9 (2015-16 … 2023-24) |
| Factory-year records (block A) | 607,772 (≈ 65–69k factories per year) |
| Total fact rows (blocks A–J) | 26.76 million |
| NIC-2008 industries covered | 738 five-digit subclasses across 58 two-digit divisions (subclass → class → group → division → section) |
| States / UTs | 37 |
| Build time / size | ~2.5 min / 1.6 GB (`asi_relational.db`) |

## Files

| File | Purpose |
|---|---|
| `schema.sql` | DDL: 18 dimension tables, 1 crosswalk table, 10 fact tables, PK/FK constraints |
| `views.sql` | `v_factory_profile`, `v_factory_kpi`, `v_state_industry_year` |
| `build_database.py` | ETL: reads the 90 CSVs, harmonises them, loads them, indexes them, runs integrity checks |
| `queries.sql` | 10 example analyses (state GVA, industry employment trends, productivity, import dependence, …) |
| `build_log.txt` | Output of the last build, including the integrity-check results |
| `export_web_data.py` | Exports the database to Parquet files in `docs/data/` for the web explorer |
| `docs/` | The web explorer (GitHub Pages site): `index.html`, `app.js`, `style.css`, `data/` |
| `make_india_map.py` | Builds `docs/data/india_states.json`, the simplified state map, from DataMeet's boundary shapefile |
| `make_deflators.py` | Builds `docs/data/deflators.json` (WPI by financial year, all-commodity, manufactured products and per NIC division) from the OEA index file |
| `serve_local.py` | Serves `docs/` on http://localhost:8000 to preview the explorer locally |
| `ROADMAP.md` | Planned features for economics users (ratios, deflators, India map, Stata export, …) |

The 1.6 GB `asi_relational.db` is **not** in the repository: GitHub rejects files over 100 MB.
Rebuild it with `build_database.py`.

## Rebuild

```powershell
python sql_database/build_database.py
```
Run it from the `Data` folder. It needs `pandas`, `openpyxl` and `duckdb`.

Open the result with DB Browser for SQLite, DBeaver, or `sqlite3 sql_database/asi_relational.db`.

## Web explorer

`docs/` is a static website. GitHub Pages cannot run a database server, so the database is exported to
compressed Parquet files (one per table and survey year, 346 MB in total, largest file 12 MB). The page
queries them with [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview). The first query on a table
downloads the selected years' files whole (for example 7.5 MB for one year of factory data) and keeps them in
memory, so later queries on the same data are instant.

```powershell
python sql_database/export_web_data.py     # refresh docs/data after rebuilding the database (~2.5 min)
python sql_database/serve_local.py         # preview at http://localhost:8000
```

Features:

* **Query builder.** Pick a dataset (factory-level, or one of the line-item blocks C, D, E, H, I, J). Then filter
  by year, state, unit status, sector, organisation type, scheme, NIC at any level, line items and NPCMS
  product codes. Choose unit-level rows or weighted aggregate estimates, and pick the columns.
* **Know what you are fetching.** A plain-English summary of the selection, row counts, charts by year,
  state and industry, a 100-row preview with column definitions, and the exact SQL.
* **Downloads.** The CSV, plus a codebook (column definitions, filters, SQL and a link that reproduces the query).
* **SQL console** with example analyses, a **data dictionary**, and an **About** page with caveats.

### Publish on GitHub Pages

1. Push this folder to a GitHub repository.
2. Open the repository's **Settings → Pages**. Under *Build and deployment* pick **Deploy from a branch**,
   then branch `main` and folder `/docs`.
3. After about a minute the site is live at `https://<username>.github.io/<repo>/`.

## Data model

```mermaid
erDiagram
    dim_year ||--o{ fact_factory : year_id
    dim_state ||--o{ fact_factory : state_code
    dim_nic_subclass ||--o{ fact_factory : nic5_code
    dim_nic_class ||--o{ dim_nic_subclass : class_code
    dim_nic_group ||--o{ dim_nic_class : group_code
    dim_nic_division ||--o{ dim_nic_group : division_code
    dim_nic_section ||--o{ dim_nic_division : section_code
    dim_unit_status ||--o{ fact_factory : status_code
    fact_factory ||--|| fact_particulars : "year_id,dsl (B)"
    fact_factory ||--o{ fact_fixed_assets : "C"
    fact_factory ||--o{ fact_working_capital : "D"
    fact_factory ||--o{ fact_employment : "E"
    fact_factory ||--|| fact_expenses : "F"
    fact_factory ||--|| fact_other_receipts : "G"
    fact_factory ||--o{ fact_domestic_inputs : "H"
    fact_factory ||--o{ fact_imported_inputs : "I"
    fact_factory ||--o{ fact_products : "J"
    dim_employee_category ||--o{ fact_employment : emp_cat_code
    map_employee_category }o--|| dim_employee_category : crosswalk
    dim_npcms_product ||--o{ fact_products : item_code
```

* **Grain:** a factory-year is `(year_id, dsl)`. `year_id` is the ending year (2016 = 2015-16).
* **DSL is assigned within a year.** It does not identify the same factory across years, so the
  database supports cross-sections and aggregate trends, not a factory panel.
* **Weights:** `fact_factory.multiplier` is the sampling weight. `v_state_industry_year` gives
  multiplier-weighted estimates for operational units (`status_code = 1`).

## Harmonisation performed

| Issue in source files | Fix in the database |
|---|---|
| Year coded `2016` in 2015-16 but `17`…`24` afterwards | Single `year_id` + `dim_year.fiscal_year` |
| 2015-16 files named `Block-X-201516.csv`, later years named by content | Mapped to the same 10 fact tables |
| 6,947 NIC codes lost their leading zero (`1111` → `01111`) | Zero-padded to 5 digits; raw value kept in `nic5_raw` |
| NIC master typo: `20313` has no parent class (should be `20213`, plant growth regulators) | Corrected; recovers 74 factory-years |
| NIC `20120` used in the data but absent from the NIC-2008 list | Added under class 2012 with `in_nic2008_master = 0` |
| NIC list has no sections | Built the full section → division → group → class → subclass hierarchy |
| Block E has 9 rows in 2015-16…2022-23 but 10 in 2023-24 (children row inserted at 3) | `map_employee_category` crosswalk; `emp_cat_code` harmonised, `emp_cat_raw` kept. Verified: old 3 = 1+2, old 5 = 3+4, old 9 = 5+…+8 in 100% of factories |
| `Type_of_fixed_assets.csv` / `Type_of_wc_loans.csv` don't match the totals in the data | Descriptions rebuilt from subtotal identities (C: 8 = Σ2..7, 10 = 1+8+9; D: 4 = Σ1..3, 7 = Σ4..6, 11 = Σ7..10, 15 = Σ12..14, 16 = 11 − 15), each holding in ≥ 99.9% of factories |
| State 37 (Ladakh) missing from `State_code.csv` | Added |
| `Accounting_year_to` = `3` in most years, `32024` in 2023-24 | Both → month 3 |
| Fields not collected in early years (formal training before 2020-21, transport costs before 2019-20) | Stored as NULL, not 0 |
| Overflow serials in blocks H/I/J (e.g. H rows 25–165) | Added to the line dimensions as "additional item" |

## Integrity checks (every build)

* Row counts in the database equal the CSV row counts for every block and year.
* `PRAGMA foreign_key_check` returns **0 violations**: every B–J row has a parent factory, and every code resolves to a lookup.
* 100% of factory NIC codes resolve to the NIC hierarchy, and 100% of product item codes (J) match the NPCMS master.
* All-India weighted totals are in line with published ASI aggregates (2023-24: ~1.95 crore persons engaged, ~₹45.7 lakh crore fixed capital).

## Things to verify against the ASI schedule

* F column `Raw_material_expenses` sits in the slot the ASI schedule calls *non-operating expenses*.
* H line 24 (item code `9999999`) is labelled as a residual entry.
* `v_factory_kpi.total_output` / `total_input` follow ASI concepts in simplified form, so GVA is an approximation.

## Data source and terms

The unit-level data comes from the **Annual Survey of Industries (ASI), 2015-16 to 2023-24**,
conducted by the **National Statistics Office (NSO), Ministry of Statistics and Programme
Implementation (MoSPI), Government of India**. MoSPI owns the data, and it remains subject to
MoSPI's terms of use. This project harmonises and republishes it for research and teaching. It is
not an official MoSPI product, and MoSPI has not reviewed or endorsed it.

When you use the data, cite the source:

> Annual Survey of Industries 2015-16 to 2023-24, unit-level data. National Statistics Office,
> Ministry of Statistics and Programme Implementation, Government of India.

and, if this database or explorer helped, this project:

> Ranjan, H. *ASI Explorer: harmonised ASI database and interactive explorer.*
> https://github.com/Harsh54pro/asi-explorer

The state map in the explorer uses [DataMeet India state boundaries](https://github.com/datameet/maps)
(`States/Admin2`, CC BY 4.0), simplified by `make_india_map.py`. Borders are as of 2020; the boundaries of
Jammu & Kashmir and Ladakh follow the Survey of India map.

Constant-price values use the Wholesale Price Index (base 2011-12 = 100), financial-year averages published
by the Office of the Economic Adviser, Department for Promotion of Industry and Internal Trade
(https://eaindustry.nic.in), mapped to NIC 2-digit divisions by `make_deflators.py`.

## License

The code and documentation of this project are released under the [MIT License](LICENSE).
The license does not cover the ASI data in `docs/data/`, which stays under MoSPI's terms (see above).
