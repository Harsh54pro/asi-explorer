"""
Export asi_relational.db to compressed Parquet files for the web explorer (docs/).

    python export_web_data.py            # run from the sql_database folder

GitHub refuses files over 100 MB, and GitHub Pages cannot run a database server,
so the 1.6 GB SQLite file is not published. Instead every table is written as
Parquet (ZSTD), one file per survey year, and the browser queries those files
directly with DuckDB-WASM.

Output (docs/data/):
  factory/<year>.parquet          one row per factory-year: blocks A + B + F + G,
                                  NIC hierarchy codes and the KPIs of v_factory_kpi
  fixed_assets/<year>.parquet     block C   (factory x asset type)
  working_capital/<year>.parquet  block D   (factory x item)
  employment/<year>.parquet       block E   (factory x employee category)
  domestic_inputs/<year>.parquet  block H   (factory x input line)
  imported_inputs/<year>.parquet  block I   (factory x input line)
  products/<year>.parquet         block J   (factory x product line)
  dim/<table>.parquet             every lookup table
  meta.json                       code lists and row counts used by the page
"""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

import duckdb

HERE = Path(__file__).resolve().parent
SRC = HERE / "asi_relational.db"
OUT = HERE / "docs" / "data"

LINE_TABLES = {   # web name -> sqlite table
    "fixed_assets": "fact_fixed_assets",
    "working_capital": "fact_working_capital",
    "employment": "fact_employment",
    "domestic_inputs": "fact_domestic_inputs",
    "imported_inputs": "fact_imported_inputs",
    "products": "fact_products",
}
DIMS = ["dim_year", "dim_state", "dim_sector", "dim_scheme", "dim_unit_status", "dim_organisation_type",
        "dim_nic_section", "dim_nic_division", "dim_nic_group", "dim_nic_class", "dim_nic_subclass",
        "dim_fixed_asset_type", "dim_working_capital_item", "dim_employee_category", "map_employee_category",
        "dim_domestic_input_line", "dim_imported_input_line", "dim_product_line", "dim_npcms_product"]

# Same logic as v_factory_kpi in views.sql, plus gva = total_output - total_input.
FACTORY_SQL = """
WITH emp AS (
    SELECT year_id, dsl,
           MAX(CASE WHEN emp_cat_code = 6  THEN avg_persons_worked END) AS workers,
           MAX(CASE WHEN emp_cat_code = 10 THEN avg_persons_worked END) AS persons_total_reported,
           SUM(CASE WHEN emp_cat_code IN (6,7,8,9) THEN avg_persons_worked END) AS persons_total_derived,
           MAX(CASE WHEN emp_cat_code = 2  THEN avg_persons_worked END) AS female_workers,
           MAX(CASE WHEN emp_cat_code = 5  THEN avg_persons_worked END) AS contract_workers,
           SUM(CASE WHEN emp_cat_code IN (6,7,8) THEN wages_salaries END) AS wages_salaries
    FROM fact_employment GROUP BY year_id, dsl
), prod AS (SELECT year_id, dsl, ex_factory_value AS products_ex_factory FROM fact_products WHERE line_no = 12
), dom AS (SELECT year_id, dsl, purchase_value AS domestic_inputs FROM fact_domestic_inputs WHERE line_no = 23
), imp AS (SELECT year_id, dsl, purchase_value AS imported_inputs FROM fact_imported_inputs WHERE line_no = 7
), fa AS (SELECT year_id, dsl, net_closing AS fixed_capital, dep_during_year AS depreciation
          FROM fact_fixed_assets WHERE asset_type_code = 10
), wc AS (
    SELECT year_id, dsl,
           MAX(CASE WHEN wc_item_code = 7  THEN closing_balance END) AS physical_working_capital,
           MAX(CASE WHEN wc_item_code = 16 THEN closing_balance END) AS net_working_capital,
           MAX(CASE WHEN wc_item_code = 17 THEN closing_balance END) AS outstanding_loans
    FROM fact_working_capital GROUP BY year_id, dsl
), k AS (
    SELECT f.year_id, f.dsl,
           COALESCE(e.persons_total_reported, e.persons_total_derived) AS persons_engaged,
           e.workers, e.female_workers, e.contract_workers, e.wages_salaries,
           fa.fixed_capital, fa.depreciation,
           wc.physical_working_capital, wc.net_working_capital, wc.outstanding_loans,
           COALESCE(fa.fixed_capital,0) + COALESCE(wc.physical_working_capital,0) AS invested_capital,
           pr.products_ex_factory,
           COALESCE(pr.products_ex_factory,0)
             + COALESCE(g.receipts_mfg_services,0) + COALESCE(g.receipts_non_mfg_services,0)
             + COALESCE(g.electricity_sold,0) + COALESCE(g.own_construction,0)
             + COALESCE(g.net_balance_goods_resold,0) + COALESCE(g.rent_received_plant_machinery,0)
             + COALESCE(g.change_semi_finished_stock,0) + COALESCE(g.production_subsidies,0) AS total_output,
           d.domestic_inputs, i.imported_inputs,
           COALESCE(d.domestic_inputs,0) + COALESCE(i.imported_inputs,0)
             + COALESCE(x.work_done_by_others,0) + COALESCE(x.repair_maint_building,0)
             + COALESCE(x.repair_maint_other_fixed,0) + COALESCE(x.operating_expenses,0)
             + COALESCE(x.raw_material_expenses,0) + COALESCE(x.insurance_charges,0)
             + COALESCE(x.rent_plant_machinery,0) + COALESCE(x.rd_expenses,0) AS total_input
    FROM fact_factory f
    LEFT JOIN emp e   USING (year_id, dsl)
    LEFT JOIN prod pr USING (year_id, dsl)
    LEFT JOIN dom d   USING (year_id, dsl)
    LEFT JOIN imp i   USING (year_id, dsl)
    LEFT JOIN fa      USING (year_id, dsl)
    LEFT JOIN wc      USING (year_id, dsl)
    LEFT JOIN fact_other_receipts g USING (year_id, dsl)
    LEFT JOIN fact_expenses x       USING (year_id, dsl)
)
SELECT f.year_id, f.dsl,
       f.state_code, f.sector_code, f.scheme_code, f.status_code,
       n2.section_code, n3.division_code, n4.group_code, n5.class_code, f.nic5_code, f.nic5_raw,
       p.org_type_code, p.iso_certified, p.year_of_initial_production,
       p.accounting_from_month, p.accounting_to_month, p.months_in_operation,
       p.foreign_share_capital, p.rd_unit, p.formal_training,
       f.no_of_units, f.mfg_working_days, f.non_mfg_working_days, f.total_working_days,
       f.bonus, f.pf_contribution, f.welfare_expense, f.cost_of_production, f.export_share_pct,
       f.multiplier,
       k.persons_engaged, k.workers, k.female_workers, k.contract_workers, k.wages_salaries,
       k.fixed_capital, k.depreciation, k.physical_working_capital, k.net_working_capital,
       k.outstanding_loans, k.invested_capital, k.products_ex_factory,
       k.domestic_inputs, k.imported_inputs, k.total_output, k.total_input,
       k.total_output - k.total_input AS gva,
       x.work_done_by_others, x.repair_maint_building, x.repair_maint_other_fixed, x.operating_expenses,
       x.raw_material_expenses, x.insurance_charges, x.rent_plant_machinery, x.rd_expenses,
       x.rent_buildings, x.rent_land_leases, x.interest_paid, x.purchase_value_goods_resold,
       x.inward_transport_cost, x.outward_transport_cost,
       g.receipts_mfg_services, g.receipts_non_mfg_services, g.electricity_sold, g.own_construction,
       g.net_balance_goods_resold, g.rent_received_plant_machinery, g.change_semi_finished_stock,
       g.rent_received_buildings, g.rent_received_land, g.interest_received, g.sale_value_goods_resold,
       g.production_subsidies
FROM fact_factory f
LEFT JOIN dim_nic_subclass n5 ON n5.nic5_code = f.nic5_code
LEFT JOIN dim_nic_class    n4 ON n4.class_code = n5.class_code
LEFT JOIN dim_nic_group    n3 ON n3.group_code = n4.group_code
LEFT JOIN dim_nic_division n2 ON n2.division_code = n3.division_code
LEFT JOIN fact_particulars p  USING (year_id, dsl)
LEFT JOIN fact_expenses x     USING (year_id, dsl)
LEFT JOIN fact_other_receipts g USING (year_id, dsl)
LEFT JOIN k                   USING (year_id, dsl)
"""


def write_parquet(con: duckdb.DuckDBPyConnection, sql: str, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    con.execute(f"COPY ({sql}) TO '{path.as_posix()}' "
                "(FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19, ROW_GROUP_SIZE 50000)")


def main() -> None:
    t0 = time.time()
    if not SRC.exists():
        sys.exit(f"{SRC} not found - run build_database.py first")
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    tmp = Path(tempfile.mkdtemp()) / "work.duckdb"
    con = duckdb.connect(str(tmp))
    con.execute("INSTALL sqlite; LOAD sqlite")
    con.execute(f"ATTACH '{SRC.as_posix()}' AS s (TYPE sqlite, READ_ONLY)")
    tables = [r[0] for r in con.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_catalog='s' AND table_type='BASE TABLE'").fetchall()]
    for t in tables:   # copy into DuckDB once: much faster joins than scanning SQLite
        con.execute(f"CREATE TABLE {t} AS SELECT * FROM s.{t}")
    con.execute("DETACH s")
    print(f"copied {len(tables)} tables into DuckDB ({time.time() - t0:.0f}s)")

    years = [r[0] for r in con.execute("SELECT year_id FROM dim_year ORDER BY 1").fetchall()]
    counts: dict[str, dict[int, int]] = {}

    con.execute(f"CREATE TABLE factory AS {FACTORY_SQL}")
    sources = {"factory": "factory", **LINE_TABLES}
    for web, table in sources.items():
        counts[web] = {}
        for y in years:
            write_parquet(con, f"SELECT * FROM {table} WHERE year_id = {y} ORDER BY dsl", OUT / web / f"{y}.parquet")
            counts[web][y] = con.execute(f"SELECT COUNT(*) FROM {table} WHERE year_id = {y}").fetchone()[0]
        size = sum(p.stat().st_size for p in (OUT / web).glob("*.parquet")) / 1e6
        print(f"  {web:<16} {sum(counts[web].values()):>10,} rows  {size:7.1f} MB  ({time.time() - t0:.0f}s)")

    for d in DIMS:
        write_parquet(con, f"SELECT * FROM {d}", OUT / "dim" / f"{d}.parquet")

    def rows(sql: str) -> list:
        return [list(r) for r in con.execute(sql).fetchall()]

    meta = {
        "built": time.strftime("%Y-%m-%d"),
        "years": rows("SELECT year_id, fiscal_year FROM dim_year ORDER BY 1"),
        "counts": counts,
        "sizes": {web: {y: (OUT / web / f"{y}.parquet").stat().st_size for y in years} for web in sources},
        "dims": {
            "state": rows("SELECT state_code, state_name FROM dim_state ORDER BY state_name"),
            "sector": rows("SELECT * FROM dim_sector"),
            "scheme": rows("SELECT * FROM dim_scheme"),
            "status": rows("SELECT status_code, status_desc FROM dim_unit_status ORDER BY 1"),
            "org_type": rows("SELECT * FROM dim_organisation_type ORDER BY 1"),
            "section": rows("""SELECT s.section_code, s.section_desc FROM dim_nic_section s
                               WHERE EXISTS (SELECT 1 FROM factory f WHERE f.section_code = s.section_code)
                               ORDER BY 1"""),
            "division": rows("""SELECT division_code, division_desc, section_code FROM dim_nic_division
                                WHERE division_code IN (SELECT DISTINCT division_code FROM factory) ORDER BY 1"""),
            "group": rows("""SELECT group_code, group_desc, division_code FROM dim_nic_group
                             WHERE group_code IN (SELECT DISTINCT group_code FROM factory) ORDER BY 1"""),
            "class": rows("""SELECT class_code, class_desc, group_code FROM dim_nic_class
                             WHERE class_code IN (SELECT DISTINCT class_code FROM factory) ORDER BY 1"""),
            "subclass": rows("""SELECT nic5_code, nic5_desc, class_code FROM dim_nic_subclass
                                WHERE nic5_code IN (SELECT DISTINCT nic5_code FROM factory) ORDER BY 1"""),
            "asset_type": rows("SELECT * FROM dim_fixed_asset_type ORDER BY 1"),
            "wc_item": rows("SELECT * FROM dim_working_capital_item ORDER BY 1"),
            "emp_cat": rows("SELECT * FROM dim_employee_category ORDER BY 1"),
            "dom_line": rows("SELECT * FROM dim_domestic_input_line WHERE line_no <= 24 ORDER BY 1"),
            "imp_line": rows("SELECT * FROM dim_imported_input_line WHERE line_no <= 7 ORDER BY 1"),
            "prod_line": rows("SELECT * FROM dim_product_line WHERE line_no <= 12 ORDER BY 1"),
        },
    }
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    con.close()
    shutil.rmtree(tmp.parent, ignore_errors=True)
    files = list(OUT.rglob("*.*"))
    biggest = max(files, key=lambda p: p.stat().st_size)
    total = sum(p.stat().st_size for p in files) / 1e6
    print(f"\nwrote {len(files)} files, {total:.0f} MB in total; largest {biggest.relative_to(OUT)} "
          f"{biggest.stat().st_size / 1e6:.1f} MB  ({(time.time() - t0) / 60:.1f} min)")


if __name__ == "__main__":
    main()
