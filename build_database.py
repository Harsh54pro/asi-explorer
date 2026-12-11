"""
Build the integrated ASI relational database (SQLite) from the raw CSV blocks.

    python sql_database/build_database.py            # writes sql_database/asi_relational.db

Steps
  1. create tables from schema.sql
  2. load lookup tables (Categorical_data + standard ASI / NIC-2008 codes)
  3. load fact tables for blocks A..J for all 9 years, harmonising on the way:
       - year:   '2016' (2015-16 file) and '17'..'24' -> one year_id (ending year)
       - NIC:    zero-pad to 5 digits ('1111' -> '01111'), build section>division>group>class>subclass
       - codes:  item codes zero-padded to 7 chars
       - blanks: fields not collected in a year stay NULL (not 0)
       - accounting_to_month: '3' and '32024' -> 3
  4. create indexes + views (views.sql), run integrity checks, print a summary
"""
from __future__ import annotations

import sqlite3
import sys
import time
from pathlib import Path

import duckdb
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent          # .../SRIC/Data
HERE = Path(__file__).resolve().parent
CAT = ROOT / "Categorical_data"
DB_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "asi_relational.db"

# ------------------------------------------------------------------ years
YEARS = []  # (year_id, fiscal_year, folder)
for start in range(2015, 2024):
    YEARS.append((start + 1, f"{start}-{str(start + 1)[2:]}", f"ASI_DATA_{start}_{str(start + 1)[2:]}_CSV"))

# 2015-16 uses Block-X-201516.csv names; later years use descriptive names
BLOCK_FILES = {
    "A": "Indentification_of_factory",
    "B": "Particulars_of_the_factory",
    "C": "Fixed_assets",
    "D": "Working_capital_and_loans",
    "E": "Employnment_and_labour_cost",
    "F": "operating_and_non_operating_expenses",
    "G": "Other_income",
    "H": "Domestic_inputs",
    "I": "Foreign_inputs",
    "J": "Product_manudactured",
}


def block_path(folder: str, blk: str) -> Path:
    if folder == "ASI_DATA_2015_16_CSV" and blk != "A":
        return ROOT / folder / f"Block-{blk}-201516.csv"
    return ROOT / folder / f"{BLOCK_FILES[blk]}.csv"


# ------------------------------------------------------------------ column specs
# (raw CSV column, target column, kind)  kind: int | num | code7 | nic | acct_month | year0null
N, I_ = "num", "int"
FACT_SPECS: dict[str, tuple[str, list[tuple[str, str, str]]]] = {
    "A": ("fact_factory", [
        ("Scheme_code", "scheme_code", I_), ("NIC_5_digit_code", "nic5_raw", "text"),
        ("NIC_5_digit_code", "nic5_code", "nic"), ("State_code", "state_code", I_),
        ("Sector", "sector_code", I_), ("No_of_unit", "no_of_units", I_),
        ("Status_of_unit", "status_code", I_), ("Bonus", "bonus", N), ("pf", "pf_contribution", N),
        ("welfare", "welfare_expense", N), ("mwdays", "mfg_working_days", I_),
        ("nwdays", "non_mfg_working_days", I_), ("wdays", "total_working_days", I_),
        ("costop", "cost_of_production", N), ("expshare", "export_share_pct", N),
        ("mult", "multiplier", N)]),
    "B": ("fact_particulars", [
        ("Type_of_organisation", "org_type_code", I_), ("ISO_certified", "iso_certified", I_),
        ("Year_of_intial_production", "year_of_initial_production", "year0null"),
        ("Accounting_year_from", "accounting_from_month", I_),
        ("Accounting_year_to", "accounting_to_month", "acct_month"),
        ("Number_of_operation", "months_in_operation", I_),
        ("Share_capital_include_foreign_entity", "foreign_share_capital", I_),
        ("R_D_unit", "rd_unit", I_), ("Formal_training", "formal_training", I_)]),
    "C": ("fact_fixed_assets", [
        ("Type_of_fixed_assets", "asset_type_code", I_), ("Gross_opening", "gross_opening", N),
        ("Gross_addition_revaluation", "gross_addition_revaluation", N),
        ("Gross_value_of_actual_addition", "gross_actual_addition", N),
        ("Gross_value_of_deduction", "gross_deduction", N), ("Gross_value_of_closing", "gross_closing", N),
        ("Depreciation_upto_year_beginning", "dep_upto_year_beginning", N),
        ("Depreciation_during_the_year", "dep_during_year", N),
        ("Depreciation_due_to_adjustment", "dep_adjustment", N),
        ("Depreciation_upto_year_end", "dep_upto_year_end", N),
        ("Net_value_of_opening", "net_opening", N), ("net_value_of_closing", "net_closing", N)]),
    "D": ("fact_working_capital", [
        ("Type_of_capital", "wc_item_code", I_), ("Opening_balance", "opening_balance", N),
        ("Closing_balance", "closing_balance", N)]),
    "E": ("fact_employment", [
        ("Employee_breakdown", "emp_cat_code", "empcat"), ("Employee_breakdown", "emp_cat_raw", I_),
        ("Mandays_worked_manufacturing", "mandays_mfg", N),
        ("Mandays_worked_non_manufacturing", "mandays_non_mfg", N), ("Mandays_total", "mandays_total", N),
        ("Average_num_of_person_worked", "avg_persons_worked", N), ("No_of_day_paid", "days_paid", N),
        ("Wage_by_salaries", "wages_salaries", N)]),
    "F": ("fact_expenses", [
        ("Work_done_by_other", "work_done_by_others", N),
        ("Repair_and_maintenance_of_building", "repair_maint_building", N),
        ("Repairing_and_maintenance_other_fixed", "repair_maint_other_fixed", N),
        ("Operating_expenses", "operating_expenses", N), ("Raw_material_expenses", "raw_material_expenses", N),
        ("Insurance_charges", "insurance_charges", N), ("Rent_paid_ppe", "rent_plant_machinery", N),
        ("Expenses_RD", "rd_expenses", N), ("Rent_paid_of_building", "rent_buildings", N),
        ("Rent_paid_on_leases", "rent_land_leases", N), ("Interest_paid", "interest_paid", N),
        ("Purchase_value_of_goods_sold", "purchase_value_goods_resold", N),
        ("Inward_transporatation_cost", "inward_transport_cost", N),
        ("Outward_transporatation_cost", "outward_transport_cost", N)]),
    "G": ("fact_other_receipts", [
        ("Receit_from_manufacturing", "receipts_mfg_services", N),
        ("Receit_from_non_manufacturing", "receipts_non_mfg_services", N),
        ("Value_of_electricity_sold", "electricity_sold", N), ("Value_of_own_construction", "own_construction", N),
        ("Net_balance_of_goods", "net_balance_goods_resold", N),
        ("Rent_recieved_from_other_fixed_goods", "rent_received_plant_machinery", N),
        ("Variation_of_semi_finished_stock", "change_semi_finished_stock", N),
        ("Rent_from_building", "rent_received_buildings", N), ("Rent_on_lease", "rent_received_land", N),
        ("Interest_recieved", "interest_received", N), ("Sale_value_of_goods_sold", "sale_value_goods_resold", N),
        ("Other_production_subsidies", "production_subsidies", N)]),
    "H": ("fact_domestic_inputs", [
        ("Item_type", "line_no", I_), ("Item_code", "item_code", "code7"), ("Unit_of_quantity", "unit_code", I_),
        ("Quantity_consumed", "quantity", N), ("Purchase_value", "purchase_value", N),
        ("Rate_per_unit", "rate_per_unit", N)]),
    "I": ("fact_imported_inputs", [
        ("Item_type", "line_no", I_), ("Item_code", "item_code", "code7"), ("Unit_of_quantity", "unit_code", I_),
        ("Quantity_consumed", "quantity", N), ("Purchase_value", "purchase_value", N),
        ("Rate_per_unit", "rate_per_unit", N)]),
    "J": ("fact_products", [
        ("Product_type", "line_no", I_), ("Item_code", "item_code", "code7"), ("Unit of Quantity", "unit_code", I_),
        ("Quantity_manufactured", "qty_manufactured", N), ("Quantity_sold", "qty_sold", N),
        ("Gross_sale_value", "gross_sale_value", N), ("GST", "gst", N), ("Other_tax", "other_taxes", N),
        ("Other_expenses", "other_distributive_expenses", N), ("Subsidy", "subsidy", N),
        ("Net_sales_per_unit", "net_sale_value_per_unit", N), ("Exfactory_value", "ex_factory_value", N)]),
}


# Block E: 2015-16..2022-23 schedule (9 rows) -> harmonised 2023-24 codes (10 rows).
# Verified on the data: old 3 = 1+2, old 5 = 3+4, old 9 = 5+6+7+8 in 100% of factories.
EMP_CROSSWALK_OLD = {1: 1, 2: 2, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10}
EMP_SCHEDULE_CHANGE_YEAR = 2024   # first year_id using the 10-row schedule

# Code descriptions verified against subtotal identities in the data (the
# Categorical_data sheets for these two blocks do not match the reported totals).
FIXED_ASSET_TYPES = [
    (1, "Land", 0), (2, "Building", 0), (3, "Plant and machinery", 0), (4, "Transport equipment", 0),
    (5, "Computer equipment including software", 0), (6, "Pollution control equipment", 0),
    (7, "Other fixed assets", 0), (8, "Sub-total (2 to 7)", 1), (9, "Capital work in progress", 0),
    (10, "Total fixed assets (1 + 8 + 9)", 1)]
WORKING_CAPITAL_ITEMS = [
    (1, "Raw materials, components and packing materials", 0), (2, "Fuels and lubricants", 0),
    (3, "Spares, stores and others", 0), (4, "Sub-total materials, fuels, stores (1 to 3)", 1),
    (5, "Semi-finished goods / work in progress", 0), (6, "Finished goods", 0),
    (7, "Total inventory (4 to 6)", 1), (8, "Cash in hand and at bank", 0), (9, "Sundry debtors", 0),
    (10, "Other current assets", 0), (11, "Total current assets (7 to 10)", 1),
    (12, "Sundry creditors", 0), (13, "Overdraft, cash credit, other short-term loans", 0),
    (14, "Other current liabilities", 0), (15, "Total current liabilities (12 to 14)", 1),
    (16, "Working capital (11 - 15)", 1), (17, "Outstanding loans (excluding short-term)", 0)]


def sql_expr(raw: str, kind: str, year_id: int = 0) -> str:
    c = f'NULLIF(TRIM("{raw}"), \'\')'
    if kind == "empcat":
        v = f"TRY_CAST({c} AS BIGINT)"
        if year_id >= EMP_SCHEDULE_CHANGE_YEAR:
            return v
        return "CASE " + " ".join(f"WHEN {v} = {o} THEN {n}" for o, n in EMP_CROSSWALK_OLD.items()) + " END"
    if kind == "num":
        return f"TRY_CAST({c} AS DOUBLE)"
    if kind == "int":
        return f"TRY_CAST(TRY_CAST({c} AS DOUBLE) AS BIGINT)"
    if kind == "text":
        return c
    if kind == "nic":
        return f"LPAD(CAST(TRY_CAST({c} AS BIGINT) AS VARCHAR), 5, '0')"
    if kind == "code7":
        return f"LPAD(CAST(TRY_CAST({c} AS BIGINT) AS VARCHAR), 7, '0')"
    if kind == "acct_month":   # '3' -> 3 ; '32024' (MYYYY) -> 3 ; '122024' -> 12
        v = f"TRY_CAST({c} AS BIGINT)"
        return f"CASE WHEN {v} > 9999 THEN {v} // 10000 ELSE {v} END"
    if kind == "year0null":
        return f"NULLIF(TRY_CAST(TRY_CAST({c} AS DOUBLE) AS BIGINT), 0)"
    raise ValueError(kind)


# ------------------------------------------------------------------ lookups
NIC_SECTIONS = [  # NIC-2008 sections with their 2-digit division ranges
    ("A", "Agriculture, forestry and fishing", 1, 3), ("B", "Mining and quarrying", 5, 9),
    ("C", "Manufacturing", 10, 33), ("D", "Electricity, gas, steam and air conditioning supply", 35, 35),
    ("E", "Water supply; sewerage, waste management and remediation activities", 36, 39),
    ("F", "Construction", 41, 43),
    ("G", "Wholesale and retail trade; repair of motor vehicles and motorcycles", 45, 47),
    ("H", "Transportation and storage", 49, 53), ("I", "Accommodation and food service activities", 55, 56),
    ("J", "Information and communication", 58, 63), ("K", "Financial and insurance activities", 64, 66),
    ("L", "Real estate activities", 68, 68), ("M", "Professional, scientific and technical activities", 69, 75),
    ("N", "Administrative and support service activities", 77, 82),
    ("O", "Public administration and defence; compulsory social security", 84, 84),
    ("P", "Education", 85, 85), ("Q", "Human health and social work activities", 86, 88),
    ("R", "Arts, entertainment and recreation", 90, 93), ("S", "Other service activities", 94, 96),
    ("T", "Activities of households as employers", 97, 98),
    ("U", "Activities of extraterritorial organizations and bodies", 99, 99),
]


NIC_MASTER_FIXES = {"20313": "20213"}   # anti-sprouting products / plant growth regulators


def section_of(div: str) -> str:
    d = int(div)
    for code, _, lo, hi in NIC_SECTIONS:
        if lo <= d <= hi:
            return code
    raise ValueError(div)


def read_lookup(name: str) -> pd.DataFrame:
    df = pd.read_csv(CAT / f"{name}.csv", encoding="utf-8-sig")
    df.columns = ["code", "desc"]
    df["desc"] = df["desc"].astype(str).str.strip()
    return df


def load_lookups(con: sqlite3.Connection, nic_codes_in_data: set[str]) -> dict:
    notes = {}
    con.executemany("INSERT INTO dim_year VALUES (?,?,?,?)",
                    [(y, fy, "2016" if y == 2016 else str(y)[2:], folder) for y, fy, folder in YEARS])

    states = read_lookup("State_code")
    rows = list(states.itertuples(index=False, name=None))
    if 37 not in states.code.values:
        rows.append((37, "Ladakh"))
        notes["state"] = "added state 37 Ladakh (present in data, missing from State_code.csv)"
    con.executemany("INSERT INTO dim_state VALUES (?,?)", rows)

    con.executemany("INSERT INTO dim_sector VALUES (?,?)", [(1, "Rural"), (2, "Urban")])
    con.executemany("INSERT INTO dim_scheme VALUES (?,?)", [(1, "Census"), (2, "Sample")])
    st = read_lookup("Status_of_unit")
    con.executemany("INSERT INTO dim_unit_status VALUES (?,?,?)",
                    [(int(c), d, 1 if int(c) == 1 else 0) for c, d in st.itertuples(index=False, name=None)])
    con.executemany("INSERT INTO dim_organisation_type VALUES (?,?)",
                    read_lookup("Type_of_organisation").itertuples(index=False, name=None))

    def totals(name, table, total_words=("total",)):
        df = read_lookup(name)
        con.executemany(f"INSERT INTO {table} VALUES (?,?,?)",
                        [(int(c), d, int(any(w in d.lower() for w in total_words)))
                         for c, d in df.itertuples(index=False, name=None)])
        return set(df.code.astype(int))

    con.executemany("INSERT INTO dim_fixed_asset_type VALUES (?,?,?)", FIXED_ASSET_TYPES)
    con.executemany("INSERT INTO dim_working_capital_item VALUES (?,?,?)", WORKING_CAPITAL_ITEMS)
    totals("Employee_desc", "dim_employee_category", ("total", "sub-total"))
    con.executemany("INSERT INTO map_employee_category VALUES (?,?,?,?)",
                    [(2016, EMP_SCHEDULE_CHANGE_YEAR - 1, o, n) for o, n in EMP_CROSSWALK_OLD.items()]
                    + [(EMP_SCHEDULE_CHANGE_YEAR, 9999, k, k) for k in range(1, 11)])

    # Block H / I / J serial numbers: lookup + overflow serials that appear in the data
    def line_dim(table, lookup_rows, max_line, overflow_desc, extra=None):
        known = {c for c, _, _ in lookup_rows}
        rows = list(lookup_rows) + (extra or [])
        known |= {r[0] for r in (extra or [])}
        rows += [(n, overflow_desc, 0) for n in range(1, max_line + 1) if n not in known]
        con.executemany(f"INSERT INTO {table} VALUES (?,?,?)", rows)

    h = read_lookup("Domestic_item_type")
    line_dim("dim_domestic_input_line",
             [(int(c), d, int("total" in d.lower())) for c, d in h.itertuples(index=False, name=None)],
             200, "Additional basic input item (serial beyond the 11 printed rows)",
             [(24, "Unspecified / residual entry (item code 9999999)", 0)])
    f = read_lookup("Foreign_item_type")
    line_dim("dim_imported_input_line",
             [(int(c), d, int("total" in d.lower())) for c, d in f.itertuples(index=False, name=None)],
             100, "Additional imported item (serial beyond the printed rows)")
    j_rows = [(n, f"Major product {n}", 0) for n in range(1, 11)] + [
        (11, "Other products / by-products (code 9921100)", 0),
        (12, "Total products (code 9995000)", 1)]
    line_dim("dim_product_line", j_rows, 100, "Additional product (serial beyond the printed rows)")

    # NIC-2008 hierarchy
    nic = pd.read_excel(CAT / "NIC_5_digit_code.xlsx", dtype=str)
    nic["niccode"] = nic["niccode"].str.strip()
    nic["nicdesc"] = nic["nicdesc"].astype(str).str.strip().str.strip('"').str.strip()
    # Typos in NIC_5_digit_code.xlsx: '20313' has no parent class 2031; NIC-2008 code is 20213
    nic["niccode"] = nic["niccode"].replace(NIC_MASTER_FIXES)
    notes["nic_master_fixes"] = NIC_MASTER_FIXES
    by_len = {L: dict(zip(g.niccode, g.nicdesc)) for L, g in nic.groupby(nic.niccode.str.len())}
    con.executemany("INSERT INTO dim_nic_section VALUES (?,?)", [(c, d) for c, d, _, _ in NIC_SECTIONS])
    con.executemany("INSERT INTO dim_nic_division VALUES (?,?,?)",
                    [(c, d, section_of(c)) for c, d in by_len[2].items()])
    con.executemany("INSERT INTO dim_nic_group VALUES (?,?,?)", [(c, d, c[:2]) for c, d in by_len[3].items()])
    con.executemany("INSERT INTO dim_nic_class VALUES (?,?,?)", [(c, d, c[:3]) for c, d in by_len[4].items()])
    sub = [(c, d, c[:4], 1) for c, d in by_len[5].items()]
    missing = sorted(nic_codes_in_data - set(by_len[5]))
    for c in missing:   # codes used by ASI but not in the NIC list -> attach to their 4-digit class
        sub.append((c, f"{by_len[4].get(c[:4], 'Unknown class')} (non-standard subclass {c})", c[:4], 0))
    con.executemany("INSERT INTO dim_nic_subclass VALUES (?,?,?,?)", sub)
    notes["nic_nonstandard"] = missing

    # NPCMS product master (7-digit codes)
    npc = pd.read_csv(CAT / "NPCMS_code_extracted.csv", dtype=str, encoding="utf-8-sig")
    npc = npc[npc["Product Code"].notna()].copy()
    npc["code"] = npc["Product Code"].str.strip().str.zfill(7)
    npc = npc.drop_duplicates("code")
    con.executemany("INSERT INTO dim_npcms_product VALUES (?,?,?)",
                    npc[["code", "Description", "Unit"]].itertuples(index=False, name=None))
    return notes


# ------------------------------------------------------------------ main
def main() -> None:
    t0 = time.time()
    if DB_PATH.exists():
        DB_PATH.unlink()
    con = sqlite3.connect(DB_PATH)
    con.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY;"
                      "PRAGMA cache_size=-400000;")
    con.executescript((HERE / "schema.sql").read_text(encoding="utf-8"))
    con.execute("PRAGMA foreign_keys=OFF")   # bulk load; integrity verified afterwards

    duck = duckdb.connect()
    duck.execute("SET preserve_insertion_order=true")

    # distinct harmonised NIC codes in the data (needed before loading block A)
    a_files = [str(block_path(f, "A")) for _, _, f in YEARS]
    nic_in_data = {r[0] for r in duck.sql(
        f"SELECT DISTINCT {sql_expr('NIC_5_digit_code', 'nic')} FROM read_csv({a_files}, all_varchar=true)"
    ).fetchall() if r[0]}
    notes = load_lookups(con, nic_in_data)
    con.commit()

    csv_rows: dict[str, dict[int, int]] = {}
    for blk, (table, cols) in FACT_SPECS.items():
        target = ["year_id", "dsl"] + [t for _, t, _ in cols]
        insert = f"INSERT INTO {table} ({', '.join(target)}) VALUES ({', '.join('?' * len(target))})"
        csv_rows[table] = {}
        for year_id, fy, folder in YEARS:
            path = block_path(folder, blk)
            select = ", ".join([str(year_id), "TRY_CAST(DSL AS BIGINT)"] + [sql_expr(r, k, year_id) for r, _, k in cols])
            rel = duck.sql(f"SELECT {select} FROM read_csv('{path.as_posix()}', all_varchar=true, header=true)")
            n = 0
            while batch := rel.fetchmany(200_000):
                con.executemany(insert, batch)
                n += len(batch)
            csv_rows[table][year_id] = n
            con.commit()
        print(f"  {blk}  {table:<24} {sum(csv_rows[table].values()):>11,} rows  ({time.time() - t0:5.0f}s)")

    print("creating indexes and views ...")
    con.executescript("""
        CREATE INDEX ix_factory_nic    ON fact_factory(nic5_code);
        CREATE INDEX ix_factory_state  ON fact_factory(state_code, year_id);
        CREATE INDEX ix_factory_status ON fact_factory(status_code);
        CREATE INDEX ix_dom_item  ON fact_domestic_inputs(item_code);
        CREATE INDEX ix_imp_item  ON fact_imported_inputs(item_code);
        CREATE INDEX ix_prod_item ON fact_products(item_code);
    """)
    con.executescript((HERE / "views.sql").read_text(encoding="utf-8"))
    con.execute("ANALYZE")
    con.commit()

    # ---------------- integrity checks
    print("\nintegrity checks")
    fk_viol = con.execute("PRAGMA foreign_key_check").fetchall()
    print(f"  foreign-key violations : {len(fk_viol)}")
    for v in fk_viol[:10]:
        print("    ", v)
    for table in csv_rows:
        db_counts = dict(con.execute(f"SELECT year_id, COUNT(*) FROM {table} GROUP BY year_id").fetchall())
        bad = {y: (csv_rows[table][y], db_counts.get(y)) for y in csv_rows[table] if csv_rows[table][y] != db_counts.get(y)}
        print(f"  {table:<24} csv rows == db rows : {'OK' if not bad else bad}")
    nic_raw4 = con.execute("SELECT COUNT(*) FROM fact_factory WHERE LENGTH(nic5_raw) < 5").fetchone()[0]
    print(f"  NIC codes zero-padded  : {nic_raw4:,}")
    print(f"  NIC non-standard codes : {notes['nic_nonstandard']}")
    print(f"  NIC master typo fixes  : {notes['nic_master_fixes']}")
    n_fixed = con.execute("SELECT COUNT(*) FROM fact_factory WHERE nic5_code IN "
                          f"({','.join(repr(v) for v in NIC_MASTER_FIXES.values())})").fetchone()[0]
    print(f"  factory-years recovered by fix : {n_fixed:,}")
    if "state" in notes:
        print(f"  {notes['state']}")
    dur = time.time() - t0
    print(f"\nbuilt {DB_PATH} ({DB_PATH.stat().st_size / 1e9:.2f} GB) in {dur / 60:.1f} min")


if __name__ == "__main__":
    main()
