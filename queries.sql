-- =====================================================================
--  Example analysis queries on asi_relational.db
--  Open with:  sqlite3 sql_database/asi_relational.db   (or DB Browser for SQLite / DBeaver)
-- =====================================================================

-- 1. Coverage: factory-year records per survey year
SELECT y.fiscal_year, COUNT(*) AS factories_surveyed,
       SUM(f.status_code = 1) AS operational
FROM fact_factory f JOIN dim_year y USING (year_id)
GROUP BY y.fiscal_year ORDER BY y.fiscal_year;

-- 2. NIC harmonisation audit: how many codes needed zero-padding / are non-standard
SELECT y.fiscal_year,
       SUM(LENGTH(f.nic5_raw) < 5)                AS zero_padded,
       SUM(n.in_nic2008_master = 0)               AS non_standard_codes,
       COUNT(DISTINCT f.nic5_code)                AS distinct_nic5
FROM fact_factory f
JOIN dim_year y USING (year_id)
JOIN dim_nic_subclass n ON n.nic5_code = f.nic5_code
GROUP BY y.fiscal_year ORDER BY y.fiscal_year;

-- 3. Top 10 states by estimated GVA in 2023-24 (manufacturing only, Rs crore)
SELECT state_name,
       ROUND(SUM(est_gva) / 1e7, 0)            AS gva_crore,
       SUM(est_persons_engaged)                 AS persons_engaged
FROM v_state_industry_year
WHERE fiscal_year = '2023-24' AND section_code = 'C'
GROUP BY state_name ORDER BY gva_crore DESC LIMIT 10;

-- 4. Industry (2-digit NIC) employment trend across the 9 years
SELECT division_code, division_desc, fiscal_year,
       SUM(est_persons_engaged) AS persons_engaged
FROM v_state_industry_year
WHERE division_code IN ('10','13','14','20','21','24','29')
GROUP BY division_code, division_desc, fiscal_year
ORDER BY division_code, fiscal_year;

-- 5. Labour productivity (GVA per person engaged) by industry, 2023-24
SELECT division_code, division_desc,
       ROUND(SUM(est_gva) / NULLIF(SUM(est_persons_engaged), 0), 0) AS gva_per_person_rs
FROM v_state_industry_year
WHERE fiscal_year = '2023-24' AND section_code = 'C'
GROUP BY division_code, division_desc
ORDER BY gva_per_person_rs DESC;

-- 6. Pre- vs post-COVID: growth in output by state (2019-20 -> 2021-22)
WITH s AS (
    SELECT state_name, fiscal_year, SUM(est_output) AS output
    FROM v_state_industry_year GROUP BY state_name, fiscal_year)
SELECT a.state_name,
       ROUND(100.0 * (b.output - a.output) / a.output, 1) AS output_growth_pct
FROM s a JOIN s b ON a.state_name = b.state_name
WHERE a.fiscal_year = '2019-20' AND b.fiscal_year = '2021-22' AND a.output > 0
ORDER BY output_growth_pct DESC;

-- 7. Import dependence by industry: imported inputs as % of all material inputs
SELECT p.division_code, p.division_desc, p.fiscal_year,
       ROUND(100.0 * SUM(k.multiplier * k.imported_inputs)
             / NULLIF(SUM(k.multiplier * (COALESCE(k.imported_inputs,0) + COALESCE(k.domestic_inputs,0))), 0), 1)
             AS import_share_pct
FROM v_factory_kpi k
JOIN v_factory_profile p ON p.year_id = k.year_id AND p.dsl = k.dsl
WHERE k.status_code = 1 AND p.section_code = 'C'
GROUP BY p.division_code, p.division_desc, p.fiscal_year
ORDER BY p.fiscal_year DESC, import_share_pct DESC;

-- 8. Female share of directly employed workers by state, 2023-24
SELECT p.state_name,
       ROUND(100.0 * SUM(k.multiplier * k.female_workers) / NULLIF(SUM(k.multiplier * k.workers), 0), 1) AS female_pct
FROM v_factory_kpi k
JOIN v_factory_profile p ON p.year_id = k.year_id AND p.dsl = k.dsl
WHERE k.status_code = 1 AND p.fiscal_year = '2023-24'
GROUP BY p.state_name ORDER BY female_pct DESC;

-- 9. Top products (NPCMS) by ex-factory value, 2023-24
SELECT pr.item_code, np.product_desc,
       ROUND(SUM(f.multiplier * pr.ex_factory_value) / 1e7, 0) AS value_crore
FROM fact_products pr
JOIN fact_factory f ON f.year_id = pr.year_id AND f.dsl = pr.dsl
LEFT JOIN dim_npcms_product np ON np.npcms_code = pr.item_code
WHERE pr.year_id = 2024 AND pr.line_no NOT IN (11, 12)
GROUP BY pr.item_code, np.product_desc
ORDER BY value_crore DESC LIMIT 15;

-- 10. Capital intensity: fixed capital per worker, by rural/urban and year
SELECT p.fiscal_year, p.sector_name,
       ROUND(SUM(k.multiplier * k.fixed_capital) / NULLIF(SUM(k.multiplier * k.workers), 0), 0) AS fixed_capital_per_worker
FROM v_factory_kpi k
JOIN v_factory_profile p ON p.year_id = k.year_id AND p.dsl = k.dsl
WHERE k.status_code = 1
GROUP BY p.fiscal_year, p.sector_name
ORDER BY p.fiscal_year, p.sector_name;
