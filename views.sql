-- =====================================================================
--  Analysis views over the ASI fact tables
--  Money values are in Rs. (as reported). Aggregates use the sampling
--  multiplier and only operational units (status_code = 1).
-- =====================================================================

-- One row per factory-year with every code decoded (block A + B + lookups)
CREATE VIEW v_factory_profile AS
SELECT f.year_id,
       y.fiscal_year,
       f.dsl,
       f.state_code,  s.state_name,
       f.sector_code, sec.sector_name,
       sch.scheme_name,
       f.status_code, us.status_desc, us.is_operational,
       f.nic5_raw,
       f.nic5_code,   n5.nic5_desc,
       n4.class_code, n4.class_desc,
       n3.group_code, n3.group_desc,
       n2.division_code, n2.division_desc,
       ns.section_code, ns.section_desc,
       p.org_type_code, ot.org_type_desc,
       p.year_of_initial_production,
       f.multiplier
FROM fact_factory f
JOIN dim_year y              ON y.year_id = f.year_id
LEFT JOIN dim_state s        ON s.state_code = f.state_code
LEFT JOIN dim_sector sec     ON sec.sector_code = f.sector_code
LEFT JOIN dim_scheme sch     ON sch.scheme_code = f.scheme_code
LEFT JOIN dim_unit_status us ON us.status_code = f.status_code
LEFT JOIN dim_nic_subclass n5 ON n5.nic5_code = f.nic5_code
LEFT JOIN dim_nic_class    n4 ON n4.class_code = n5.class_code
LEFT JOIN dim_nic_group    n3 ON n3.group_code = n4.group_code
LEFT JOIN dim_nic_division n2 ON n2.division_code = n3.division_code
LEFT JOIN dim_nic_section  ns ON ns.section_code = n2.section_code
LEFT JOIN fact_particulars p  ON p.year_id = f.year_id AND p.dsl = f.dsl
LEFT JOIN dim_organisation_type ot ON ot.org_type_code = p.org_type_code;


-- Factory-year KPIs assembled from blocks C, D, E, F, G, H, I, J
-- (output / input follow the ASI concepts in simplified form)
CREATE VIEW v_factory_kpi AS
WITH emp AS (
    SELECT year_id, dsl,
           -- emp_cat_code is harmonised to the 2023-24 schedule for all years
           MAX(CASE WHEN emp_cat_code = 6  THEN avg_persons_worked END) AS workers,
           MAX(CASE WHEN emp_cat_code = 10 THEN avg_persons_worked END) AS persons_total_reported,
           SUM(CASE WHEN emp_cat_code IN (6,7,8,9) THEN avg_persons_worked END) AS persons_total_derived,
           MAX(CASE WHEN emp_cat_code = 2  THEN avg_persons_worked END) AS female_workers,
           MAX(CASE WHEN emp_cat_code = 5  THEN avg_persons_worked END) AS contract_workers,
           SUM(CASE WHEN emp_cat_code IN (6,7,8) THEN wages_salaries END) AS wages_salaries
    FROM fact_employment GROUP BY year_id, dsl
), prod AS (
    SELECT year_id, dsl, ex_factory_value AS products_ex_factory
    FROM fact_products WHERE line_no = 12
), dom AS (
    SELECT year_id, dsl, purchase_value AS domestic_inputs
    FROM fact_domestic_inputs WHERE line_no = 23
), imp AS (
    SELECT year_id, dsl, purchase_value AS imported_inputs
    FROM fact_imported_inputs WHERE line_no = 7
), fa AS (
    SELECT year_id, dsl, net_closing AS fixed_capital, dep_during_year AS depreciation
    FROM fact_fixed_assets WHERE asset_type_code = 10
), wc AS (
    SELECT year_id, dsl,
           MAX(CASE WHEN wc_item_code = 7  THEN closing_balance END) AS physical_working_capital,  -- total inventory
           MAX(CASE WHEN wc_item_code = 16 THEN closing_balance END) AS net_working_capital,
           MAX(CASE WHEN wc_item_code = 17 THEN closing_balance END) AS outstanding_loans
    FROM fact_working_capital GROUP BY year_id, dsl
)
SELECT f.year_id, f.dsl, f.state_code, f.nic5_code, f.status_code, f.multiplier,
       COALESCE(e.persons_total_reported, e.persons_total_derived) AS persons_engaged,
       e.workers, e.female_workers, e.contract_workers, e.wages_salaries,
       fa.fixed_capital, fa.depreciation,
       wc.physical_working_capital, wc.net_working_capital, wc.outstanding_loans,
       COALESCE(fa.fixed_capital,0) + COALESCE(wc.physical_working_capital,0) AS invested_capital,
       pr.products_ex_factory,
       -- total output = products + other output items of block G
       COALESCE(pr.products_ex_factory,0)
         + COALESCE(g.receipts_mfg_services,0) + COALESCE(g.receipts_non_mfg_services,0)
         + COALESCE(g.electricity_sold,0) + COALESCE(g.own_construction,0)
         + COALESCE(g.net_balance_goods_resold,0) + COALESCE(g.rent_received_plant_machinery,0)
         + COALESCE(g.change_semi_finished_stock,0) + COALESCE(g.production_subsidies,0) AS total_output,
       d.domestic_inputs, i.imported_inputs,
       -- total input = materials/fuels (H, I) + other input expenses of block F
       COALESCE(d.domestic_inputs,0) + COALESCE(i.imported_inputs,0)
         + COALESCE(x.work_done_by_others,0) + COALESCE(x.repair_maint_building,0)
         + COALESCE(x.repair_maint_other_fixed,0) + COALESCE(x.operating_expenses,0)
         + COALESCE(x.raw_material_expenses,0) + COALESCE(x.insurance_charges,0)
         + COALESCE(x.rent_plant_machinery,0) + COALESCE(x.rd_expenses,0) AS total_input,
       x.interest_paid,
       f.export_share_pct
FROM fact_factory f
LEFT JOIN emp e  ON e.year_id = f.year_id AND e.dsl = f.dsl
LEFT JOIN prod pr ON pr.year_id = f.year_id AND pr.dsl = f.dsl
LEFT JOIN dom d  ON d.year_id = f.year_id AND d.dsl = f.dsl
LEFT JOIN imp i  ON i.year_id = f.year_id AND i.dsl = f.dsl
LEFT JOIN fa     ON fa.year_id = f.year_id AND fa.dsl = f.dsl
LEFT JOIN wc     ON wc.year_id = f.year_id AND wc.dsl = f.dsl
LEFT JOIN fact_other_receipts g ON g.year_id = f.year_id AND g.dsl = f.dsl
LEFT JOIN fact_expenses x       ON x.year_id = f.year_id AND x.dsl = f.dsl;


-- Weighted (multiplier) estimates by year x state x NIC 2-digit division,
-- operational factories only.  GVA = total_output - total_input.
CREATE VIEW v_state_industry_year AS
SELECT k.year_id,
       y.fiscal_year,
       k.state_code, s.state_name,
       n3.division_code, n2.division_desc, n2.section_code,
       COUNT(*)                                        AS sample_factories,
       ROUND(SUM(k.multiplier), 0)                     AS est_factories,
       ROUND(SUM(k.multiplier * k.persons_engaged), 0) AS est_persons_engaged,
       ROUND(SUM(k.multiplier * k.workers), 0)         AS est_workers,
       ROUND(SUM(k.multiplier * k.wages_salaries), 0)  AS est_wages,
       ROUND(SUM(k.multiplier * k.fixed_capital), 0)   AS est_fixed_capital,
       ROUND(SUM(k.multiplier * k.total_output), 0)    AS est_output,
       ROUND(SUM(k.multiplier * k.total_input), 0)     AS est_input,
       ROUND(SUM(k.multiplier * (k.total_output - k.total_input)), 0) AS est_gva
FROM v_factory_kpi k
JOIN dim_year y               ON y.year_id = k.year_id
LEFT JOIN dim_state s         ON s.state_code = k.state_code
LEFT JOIN dim_nic_subclass n5 ON n5.nic5_code = k.nic5_code
LEFT JOIN dim_nic_class n4    ON n4.class_code = n5.class_code
LEFT JOIN dim_nic_group n3    ON n3.group_code = n4.group_code
LEFT JOIN dim_nic_division n2 ON n2.division_code = n3.division_code
WHERE k.status_code = 1
GROUP BY k.year_id, y.fiscal_year, k.state_code, s.state_name,
         n3.division_code, n2.division_desc, n2.section_code;
