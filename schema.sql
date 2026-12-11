-- =====================================================================
--  ASI (Annual Survey of Industries) integrated relational database
--  9 survey years: 2015-16 .. 2023-24
--
--  Layout
--    dim_*  : lookup / reference tables (codes -> descriptions)
--    fact_* : survey blocks A..J, one row per factory-year (A,B,F,G)
--             or per factory-year-line-item (C,D,E,H,I,J)
--    v_*    : analysis views (see views.sql)
--
--  Grain / keys
--    A factory-year is identified by (year_id, dsl).
--    year_id = ending calendar year of the fiscal year (2016 = 2015-16).
--    DSL is a serial number assigned within one survey year; it is NOT
--    a stable panel identifier across years.
--
--  The DDL is plain SQL and runs on SQLite; it ports to PostgreSQL /
--  MySQL by changing INTEGER/REAL to BIGINT/NUMERIC where needed.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------
-- Dimensions
-- ---------------------------------------------------------------------
CREATE TABLE dim_year (
    year_id        INTEGER PRIMARY KEY,          -- 2016 .. 2024
    fiscal_year    TEXT    NOT NULL UNIQUE,      -- '2015-16'
    raw_year_value TEXT    NOT NULL,             -- value as it appears in the CSV ('2016', '17', ...)
    source_folder  TEXT    NOT NULL
);

CREATE TABLE dim_state (
    state_code INTEGER PRIMARY KEY,
    state_name TEXT    NOT NULL
);

CREATE TABLE dim_sector (                       -- block A 'Sector'
    sector_code INTEGER PRIMARY KEY,
    sector_name TEXT    NOT NULL
);

CREATE TABLE dim_scheme (                       -- block A 'Scheme_code'
    scheme_code INTEGER PRIMARY KEY,
    scheme_name TEXT    NOT NULL
);

CREATE TABLE dim_unit_status (
    status_code INTEGER PRIMARY KEY,
    status_desc TEXT    NOT NULL,
    is_operational INTEGER NOT NULL             -- 1 = open/working
);

CREATE TABLE dim_organisation_type (
    org_type_code INTEGER PRIMARY KEY,
    org_type_desc TEXT    NOT NULL
);

-- NIC-2008 hierarchy: section > division (2) > group (3) > class (4) > subclass (5)
CREATE TABLE dim_nic_section (
    section_code TEXT PRIMARY KEY,               -- 'A' .. 'U'
    section_desc TEXT NOT NULL
);

CREATE TABLE dim_nic_division (
    division_code TEXT PRIMARY KEY,              -- '10'
    division_desc TEXT NOT NULL,
    section_code  TEXT NOT NULL REFERENCES dim_nic_section(section_code)
);

CREATE TABLE dim_nic_group (
    group_code    TEXT PRIMARY KEY,              -- '107'
    group_desc    TEXT NOT NULL,
    division_code TEXT NOT NULL REFERENCES dim_nic_division(division_code)
);

CREATE TABLE dim_nic_class (
    class_code TEXT PRIMARY KEY,                 -- '1072'
    class_desc TEXT NOT NULL,
    group_code TEXT NOT NULL REFERENCES dim_nic_group(group_code)
);

CREATE TABLE dim_nic_subclass (
    nic5_code   TEXT PRIMARY KEY,                -- '10721' (always 5 chars, zero padded)
    nic5_desc   TEXT NOT NULL,
    class_code  TEXT NOT NULL REFERENCES dim_nic_class(class_code),
    in_nic2008_master INTEGER NOT NULL           -- 0 = code used in ASI but absent from the NIC-2008 list
);

CREATE TABLE dim_fixed_asset_type (
    asset_type_code INTEGER PRIMARY KEY,
    asset_type_desc TEXT    NOT NULL,
    is_total        INTEGER NOT NULL
);

CREATE TABLE dim_working_capital_item (
    wc_item_code INTEGER PRIMARY KEY,
    wc_item_desc TEXT    NOT NULL,
    is_total     INTEGER NOT NULL
);

CREATE TABLE dim_employee_category (            -- harmonised codes = 2023-24 schedule
    emp_cat_code INTEGER PRIMARY KEY,
    emp_cat_desc TEXT    NOT NULL,
    is_total     INTEGER NOT NULL
);

-- Block E crosswalk: 2015-16..2022-23 used 9 rows, 2023-24 inserted
-- 'children/adolescents' at row 3 and shifted the rest down by one.
CREATE TABLE map_employee_category (
    year_from    INTEGER NOT NULL,
    year_to      INTEGER NOT NULL,
    raw_code     INTEGER NOT NULL,
    emp_cat_code INTEGER NOT NULL REFERENCES dim_employee_category(emp_cat_code),
    PRIMARY KEY (year_from, raw_code)
);

CREATE TABLE dim_domestic_input_line (          -- block H serial numbers
    line_no   INTEGER PRIMARY KEY,
    line_desc TEXT    NOT NULL,
    is_total  INTEGER NOT NULL
);

CREATE TABLE dim_imported_input_line (          -- block I serial numbers
    line_no   INTEGER PRIMARY KEY,
    line_desc TEXT    NOT NULL,
    is_total  INTEGER NOT NULL
);

CREATE TABLE dim_product_line (                 -- block J serial numbers
    line_no   INTEGER PRIMARY KEY,
    line_desc TEXT    NOT NULL,
    is_total  INTEGER NOT NULL
);

CREATE TABLE dim_npcms_product (                -- NPCMS-2011 product codes (7 digit)
    npcms_code  TEXT PRIMARY KEY,
    product_desc TEXT,
    unit        TEXT
);

-- ---------------------------------------------------------------------
-- Facts
-- ---------------------------------------------------------------------

-- Block A : identification of the factory (one row per factory-year)
CREATE TABLE fact_factory (
    year_id         INTEGER NOT NULL REFERENCES dim_year(year_id),
    dsl             INTEGER NOT NULL,
    scheme_code     INTEGER REFERENCES dim_scheme(scheme_code),
    nic5_raw        TEXT,                         -- as reported (leading zeros may be lost)
    nic5_code       TEXT    REFERENCES dim_nic_subclass(nic5_code),  -- harmonised
    state_code      INTEGER REFERENCES dim_state(state_code),
    sector_code     INTEGER REFERENCES dim_sector(sector_code),
    no_of_units     INTEGER,
    status_code     INTEGER REFERENCES dim_unit_status(status_code),
    bonus           REAL,
    pf_contribution REAL,
    welfare_expense REAL,
    mfg_working_days     INTEGER,
    non_mfg_working_days INTEGER,
    total_working_days   INTEGER,
    cost_of_production   REAL,
    export_share_pct     REAL,
    multiplier           REAL,                    -- sampling weight
    PRIMARY KEY (year_id, dsl)
);

-- Block B : particulars of the factory (1:1 with fact_factory)
CREATE TABLE fact_particulars (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    org_type_code            INTEGER REFERENCES dim_organisation_type(org_type_code),
    iso_certified            INTEGER,             -- 1 yes, 2 no
    year_of_initial_production INTEGER,           -- NULL when reported as 0
    accounting_from_month    INTEGER,
    accounting_to_month      INTEGER,             -- harmonised: '3' and '32024' both -> 3
    months_in_operation      INTEGER,
    foreign_share_capital    INTEGER,             -- 1 yes, 2 no
    rd_unit                  INTEGER,
    formal_training          INTEGER,             -- collected from 2020-21 only
    PRIMARY KEY (year_id, dsl),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block C : fixed assets
CREATE TABLE fact_fixed_assets (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    asset_type_code INTEGER NOT NULL REFERENCES dim_fixed_asset_type(asset_type_code),
    gross_opening             REAL,
    gross_addition_revaluation REAL,
    gross_actual_addition     REAL,
    gross_deduction           REAL,
    gross_closing             REAL,
    dep_upto_year_beginning   REAL,
    dep_during_year           REAL,
    dep_adjustment            REAL,
    dep_upto_year_end         REAL,
    net_opening               REAL,
    net_closing               REAL,
    PRIMARY KEY (year_id, dsl, asset_type_code),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block D : working capital and loans
CREATE TABLE fact_working_capital (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    wc_item_code INTEGER NOT NULL REFERENCES dim_working_capital_item(wc_item_code),
    opening_balance REAL,
    closing_balance REAL,
    PRIMARY KEY (year_id, dsl, wc_item_code),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block E : employment and labour cost
CREATE TABLE fact_employment (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    emp_cat_code INTEGER NOT NULL REFERENCES dim_employee_category(emp_cat_code),  -- harmonised
    emp_cat_raw  INTEGER NOT NULL,                                                 -- as in the CSV
    mandays_mfg       REAL,
    mandays_non_mfg   REAL,
    mandays_total     REAL,
    avg_persons_worked REAL,
    days_paid         REAL,
    wages_salaries    REAL,
    PRIMARY KEY (year_id, dsl, emp_cat_code),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block F : other expenses (1:1)
CREATE TABLE fact_expenses (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    work_done_by_others        REAL,
    repair_maint_building      REAL,
    repair_maint_other_fixed   REAL,
    operating_expenses         REAL,
    raw_material_expenses      REAL,   -- F item 5; in the ASI schedule this slot is 'non-operating expenses' - verify
    insurance_charges          REAL,
    rent_plant_machinery       REAL,
    rd_expenses                REAL,
    rent_buildings             REAL,
    rent_land_leases           REAL,
    interest_paid              REAL,
    purchase_value_goods_resold REAL,
    inward_transport_cost      REAL,   -- collected from 2019-20 only
    outward_transport_cost     REAL,   -- collected from 2019-20 only
    PRIMARY KEY (year_id, dsl),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block G : other output / receipts (1:1)
CREATE TABLE fact_other_receipts (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    receipts_mfg_services       REAL,
    receipts_non_mfg_services   REAL,
    electricity_sold            REAL,
    own_construction            REAL,
    net_balance_goods_resold    REAL,
    rent_received_plant_machinery REAL,
    change_semi_finished_stock  REAL,
    rent_received_buildings     REAL,
    rent_received_land          REAL,
    interest_received           REAL,
    sale_value_goods_resold     REAL,
    production_subsidies        REAL,
    PRIMARY KEY (year_id, dsl),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block H : indigenous input items consumed
CREATE TABLE fact_domestic_inputs (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    line_no INTEGER NOT NULL REFERENCES dim_domestic_input_line(line_no),
    item_code        TEXT,               -- NPCMS / ASI special codes, 7 chars
    unit_code        INTEGER,
    quantity         REAL,
    purchase_value   REAL,
    rate_per_unit    REAL,
    PRIMARY KEY (year_id, dsl, line_no),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block I : imported input items consumed
CREATE TABLE fact_imported_inputs (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    line_no INTEGER NOT NULL REFERENCES dim_imported_input_line(line_no),
    item_code        TEXT,
    unit_code        INTEGER,
    quantity         REAL,
    purchase_value   REAL,
    rate_per_unit    REAL,
    PRIMARY KEY (year_id, dsl, line_no),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);

-- Block J : products and by-products manufactured
CREATE TABLE fact_products (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    line_no INTEGER NOT NULL REFERENCES dim_product_line(line_no),
    item_code           TEXT,
    unit_code           INTEGER,
    qty_manufactured    REAL,
    qty_sold            REAL,
    gross_sale_value    REAL,
    gst                 REAL,
    other_taxes         REAL,
    other_distributive_expenses REAL,
    subsidy             REAL,
    net_sale_value_per_unit REAL,
    ex_factory_value    REAL,
    PRIMARY KEY (year_id, dsl, line_no),
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl)
);
