// ASI Explorer: query builder over Parquet files with DuckDB-WASM.
import * as duckdb from 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.29.0/+esm';
import { fmtInt, fmtCompact, trendChart, rankBars, segmentBar, stackedShare, columns, dataTable, indiaMap } from './charts.js?v=9';

const DATA = new URL('data/', location.href).href;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let db, conn, META;

// --------------------------------------------------------------- column dictionary
// type: year | id | code | num | rate (rate = per-unit value, never summed)
const col = (name, label, desc, type = 'num', src) => ({ name, label, desc, type, src });
const RS = ' (Rs.)';

const FACTORY_GROUPS = [
  { g: 'Identification (block A)', cols: [
    col('year_id', 'Survey year', 'Survey year, coded as the ending year of the fiscal year (2024 = 2023-24).', 'year'),
    col('dsl', 'Factory serial (DSL)', 'Serial number of the factory within one survey year. With year_id it identifies a record. It is not the same factory across years.', 'id'),
    col('state_code', 'State', 'State / UT where the factory is located.', 'code'),
    col('sector_code', 'Sector', '1 = Rural, 2 = Urban.', 'code'),
    col('scheme_code', 'Scheme', '1 = Census sector (every unit surveyed), 2 = Sample sector (randomly selected units).', 'code'),
    col('status_code', 'Unit status', '1 = Open. 2–8 = closed, non-operating or non-response categories.', 'code'),
    col('multiplier', 'Multiplier (weight)', 'Sampling weight. Sum of multiplier × value gives all-India estimates.', 'num'),
    col('no_of_units', 'Number of units', 'Number of units covered by the return.', 'num'),
  ] },
  { g: 'Industry (NIC-2008)', cols: [
    col('section_code', 'NIC section', 'NIC-2008 section letter (C = Manufacturing).', 'code'),
    col('division_code', 'NIC division (2-digit)', 'NIC-2008 2-digit division, e.g. 10 = food products.', 'code'),
    col('group_code', 'NIC group (3-digit)', 'NIC-2008 3-digit group.', 'code'),
    col('class_code', 'NIC class (4-digit)', 'NIC-2008 4-digit class.', 'code'),
    col('nic5_code', 'NIC sub-class (5-digit)', 'NIC-2008 5-digit sub-class, harmonised (zero-padded).', 'code'),
    col('nic5_raw', 'NIC as reported', 'NIC code exactly as reported in the source file (a leading zero may be missing).', 'id'),
  ] },
  { g: 'Particulars (block B)', cols: [
    col('org_type_code', 'Type of organisation', 'Proprietorship, partnership, company, co-operative…', 'code'),
    col('iso_certified', 'ISO certified', '1 = yes, 2 = no.', 'code'),
    col('year_of_initial_production', 'Year of initial production', 'Year the factory started production (empty when reported as 0).', 'id'),
    col('accounting_from_month', 'Accounting year from (month)', 'Month the accounting year starts.', 'id'),
    col('accounting_to_month', 'Accounting year to (month)', 'Month the accounting year ends (harmonised).', 'id'),
    col('months_in_operation', 'Months in operation', 'Number of months the factory operated during the year.', 'num'),
    col('foreign_share_capital', 'Foreign share capital', 'Share capital includes a foreign entity: 1 = yes, 2 = no.', 'code'),
    col('rd_unit', 'R&D unit', 'R&D unit code as reported in the schedule.', 'code'),
    col('formal_training', 'Formal training', 'Formal training code as reported. Collected from 2020-21 only.', 'code'),
  ] },
  { g: 'Working days and labour benefits (block A)', cols: [
    col('mfg_working_days', 'Manufacturing working days', 'Number of working days, manufacturing.'),
    col('non_mfg_working_days', 'Non-manufacturing working days', 'Number of working days, non-manufacturing.'),
    col('total_working_days', 'Total working days', 'Total number of working days.'),
    col('bonus', 'Bonus', 'Bonus paid to all employees' + RS),
    col('pf_contribution', 'PF and other funds', 'Provident fund and other funds contribution by the employer' + RS),
    col('welfare_expense', 'Welfare expenses', 'Workmen and staff welfare expenses' + RS),
    col('cost_of_production', 'Cost of production', 'Total cost of production' + RS),
    col('export_share_pct', 'Export share (%)', 'Share of exports in ex-factory value of products (%).', 'rate'),
  ] },
  { g: 'Derived indicators (from blocks C, D, E, H, I, J)', cols: [
    col('persons_engaged', 'Persons engaged', 'Total persons engaged (block E row 10, or rows 6–9 summed when the total is missing).'),
    col('workers', 'Workers', 'Total workers: directly employed + through contractors (block E row 6).'),
    col('female_workers', 'Female workers', 'Female workers directly employed (block E row 2).'),
    col('contract_workers', 'Contract workers', 'Workers employed through contractors (block E row 5).'),
    col('wages_salaries', 'Wages and salaries', 'Wages and salaries of workers, supervisory staff and other employees (block E rows 6–8)' + RS),
    col('fixed_capital', 'Fixed capital', 'Net closing value of total fixed assets (block C row 10)' + RS),
    col('depreciation', 'Depreciation', 'Depreciation during the year, total fixed assets (block C row 10)' + RS),
    col('physical_working_capital', 'Physical working capital', 'Closing value of total inventory (block D row 7)' + RS),
    col('net_working_capital', 'Working capital', 'Closing working capital = current assets − current liabilities (block D row 16)' + RS),
    col('outstanding_loans', 'Outstanding loans', 'Closing outstanding loans, excluding short term (block D row 17)' + RS),
    col('invested_capital', 'Invested capital', 'Fixed capital + physical working capital' + RS),
    col('products_ex_factory', 'Products (ex-factory value)', 'Ex-factory value of all products and by-products (block J row 12)' + RS),
    col('domestic_inputs', 'Domestic inputs', 'Purchase value of all indigenous inputs consumed (block H row 23)' + RS),
    col('imported_inputs', 'Imported inputs', 'Purchase value of all imported inputs consumed (block I row 7)' + RS),
    col('total_output', 'Total output', 'Products plus other output and receipts of block G (simplified ASI concept)' + RS),
    col('total_input', 'Total input', 'Domestic + imported inputs + input expenses of block F (simplified ASI concept)' + RS),
    col('gva', 'Gross value added (GVA)', 'Total output − total input (approximate)' + RS),
  ] },
  { g: 'Other expenses (block F)', cols: [
    col('work_done_by_others', 'Work done by others', 'Work done by other concerns on materials supplied' + RS),
    col('repair_maint_building', 'Repair: buildings', 'Repair and maintenance of buildings and construction' + RS),
    col('repair_maint_other_fixed', 'Repair: other fixed assets', 'Repair and maintenance of other fixed assets' + RS),
    col('operating_expenses', 'Operating expenses', 'Operating expenses' + RS),
    col('raw_material_expenses', 'F item 5', 'F item 5. The ASI schedule calls this slot "non-operating expenses". Verify before use' + RS),
    col('insurance_charges', 'Insurance charges', 'Insurance charges' + RS),
    col('rent_plant_machinery', 'Rent: plant and machinery', 'Rent paid for plant, machinery and equipment' + RS),
    col('rd_expenses', 'R&D expenses', 'Research and development expenses' + RS),
    col('rent_buildings', 'Rent: buildings', 'Rent paid for buildings' + RS),
    col('rent_land_leases', 'Rent: land', 'Rent paid for land, lease rents, royalties' + RS),
    col('interest_paid', 'Interest paid', 'Interest paid' + RS),
    col('purchase_value_goods_resold', 'Goods sold as purchased', 'Purchase value of goods sold in the same condition as purchased' + RS),
    col('inward_transport_cost', 'Inward transport', 'Inward transportation cost. Collected from 2019-20 only' + RS),
    col('outward_transport_cost', 'Outward transport', 'Outward transportation cost. Collected from 2019-20 only' + RS),
  ] },
  { g: 'Other output and receipts (block G)', cols: [
    col('receipts_mfg_services', 'Manufacturing services', 'Income from services: manufacturing (work done for others)' + RS),
    col('receipts_non_mfg_services', 'Non-manufacturing services', 'Income from non-manufacturing services' + RS),
    col('electricity_sold', 'Electricity sold', 'Value of electricity generated and sold' + RS),
    col('own_construction', 'Own construction', 'Value of own construction' + RS),
    col('net_balance_goods_resold', 'Net balance, goods resold', 'Net balance of goods sold in the same condition as purchased' + RS),
    col('rent_received_plant_machinery', 'Rent received: machinery', 'Rent received for plant, machinery and equipment' + RS),
    col('change_semi_finished_stock', 'Change in semi-finished stock', 'Variation in stock of semi-finished goods' + RS),
    col('rent_received_buildings', 'Rent received: buildings', 'Rent received for buildings' + RS),
    col('rent_received_land', 'Rent received: land', 'Rent received for land, royalties' + RS),
    col('interest_received', 'Interest received', 'Interest received' + RS),
    col('sale_value_goods_resold', 'Sale value, goods resold', 'Sale value of goods sold in the same condition as purchased' + RS),
    col('production_subsidies', 'Production subsidies', 'Other production subsidies' + RS),
  ] },
];

const FACTORY_ATTRS = ['state_code', 'sector_code', 'scheme_code', 'status_code', 'org_type_code',
  'section_code', 'division_code', 'group_code', 'class_code', 'nic5_code', 'multiplier'];
const ALL_FACTORY_COLS = Object.fromEntries(FACTORY_GROUPS.flatMap(g => g.cols).map(c => [c.name, c]));

const INPUT_COLS = kind => [
  col('line_no', 'Serial / line', `Serial number in block ${kind}. Some lines are totals: see the line list in step 4.`, 'code'),
  col('item_code', 'Item code (NPCMS)', '7-digit NPCMS-2011 product code, or an ASI special code.', 'code'),
  col('unit_code', 'Unit of quantity', 'Unit of quantity code as reported.', 'id'),
  col('quantity', 'Quantity consumed', 'Quantity consumed. Units differ by item, so do not add quantities across items.'),
  col('purchase_value', 'Purchase value', 'Purchase value of the quantity consumed' + RS),
  col('rate_per_unit', 'Rate per unit', 'Purchase value per unit of quantity' + RS, 'rate'),
];

const LINE_GROUPS = {
  fixed_assets: [
    col('asset_type_code', 'Asset type', 'Type of fixed asset. 8 and 10 are subtotals.', 'code'),
    col('gross_opening', 'Gross value: opening', 'Gross value at the beginning of the year' + RS),
    col('gross_addition_revaluation', 'Addition: revaluation', 'Addition to gross value due to revaluation' + RS),
    col('gross_actual_addition', 'Addition: actual', 'Actual addition during the year' + RS),
    col('gross_deduction', 'Deduction', 'Deduction and adjustment during the year' + RS),
    col('gross_closing', 'Gross value: closing', 'Gross value at the end of the year' + RS),
    col('dep_upto_year_beginning', 'Depreciation up to year start', 'Cumulative depreciation at the beginning of the year' + RS),
    col('dep_during_year', 'Depreciation during year', 'Depreciation provided during the year' + RS),
    col('dep_adjustment', 'Depreciation adjustment', 'Adjustment for sold / discarded assets' + RS),
    col('dep_upto_year_end', 'Depreciation up to year end', 'Cumulative depreciation at the end of the year' + RS),
    col('net_opening', 'Net value: opening', 'Net value at the beginning of the year' + RS),
    col('net_closing', 'Net value: closing', 'Net value at the end of the year' + RS),
  ],
  working_capital: [
    col('wc_item_code', 'Working-capital item', 'Item of working capital or loans. 4, 7, 11, 15, 16 are subtotals.', 'code'),
    col('opening_balance', 'Opening balance', 'Value at the beginning of the year' + RS),
    col('closing_balance', 'Closing balance', 'Value at the end of the year' + RS),
  ],
  employment: [
    col('emp_cat_code', 'Employee category', 'Harmonised to the 2023-24 schedule (10 rows). 4, 6, 10 are totals.', 'code'),
    col('emp_cat_raw', 'Category as reported', 'Category code as it appears in the source file for that year.', 'id'),
    col('mandays_mfg', 'Mandays: manufacturing', 'Mandays worked, manufacturing'),
    col('mandays_non_mfg', 'Mandays: non-manufacturing', 'Mandays worked, non-manufacturing'),
    col('mandays_total', 'Mandays: total', 'Total mandays worked'),
    col('avg_persons_worked', 'Average persons worked', 'Average number of persons worked'),
    col('days_paid', 'Days paid', 'Number of mandays paid for'),
    col('wages_salaries', 'Wages and salaries', 'Wages and salaries including bonus' + RS),
  ],
  domestic_inputs: INPUT_COLS('H'),
  imported_inputs: INPUT_COLS('I'),
  products: [
    col('line_no', 'Product line', 'Serial number in block J. Line 11 = other products / by-products, 12 = total.', 'code'),
    col('item_code', 'Item code (NPCMS)', '7-digit NPCMS-2011 product code.', 'code'),
    col('unit_code', 'Unit of quantity', 'Unit of quantity code as reported.', 'id'),
    col('qty_manufactured', 'Quantity manufactured', 'Quantity manufactured. Units differ by item.'),
    col('qty_sold', 'Quantity sold', 'Quantity sold. Units differ by item.'),
    col('gross_sale_value', 'Gross sale value', 'Gross sale value' + RS),
    col('gst', 'GST', 'Goods and services tax' + RS),
    col('other_taxes', 'Other taxes', 'Other taxes' + RS),
    col('other_distributive_expenses', 'Other distributive expenses', 'Other distributive expenses' + RS),
    col('subsidy', 'Subsidy', 'Subsidy' + RS),
    col('net_sale_value_per_unit', 'Net sale value per unit', 'Per-unit net sale value' + RS, 'rate'),
    col('ex_factory_value', 'Ex-factory value', 'Ex-factory value of quantity manufactured' + RS),
  ],
};

const DATASETS = {
  factory: { title: 'Factory-level', sub: 'Blocks A, B, F, G + derived indicators', grain: 'factory-year records', block: 'A/B/F/G',
    defCols: ['year_id', 'dsl', 'state_code', 'sector_code', 'status_code', 'division_code', 'nic5_code', 'org_type_code', 'multiplier',
      'persons_engaged', 'workers', 'wages_salaries', 'fixed_capital', 'total_output', 'total_input', 'gva'],
    defMeasures: ['persons_engaged', 'workers', 'wages_salaries', 'fixed_capital', 'total_output', 'total_input', 'gva'] },
  fixed_assets: { title: 'Fixed assets', sub: 'Block C', grain: 'factory × asset-type rows', block: 'C',
    cat: 'asset_type_code', catDim: 'asset_type', catName: 'Asset types', defCats: [10],
    defCols: ['year_id', 'dsl', 'state_code', 'division_code', 'multiplier', 'asset_type_code', 'gross_opening', 'gross_closing', 'dep_during_year', 'net_closing'],
    defMeasures: ['gross_closing', 'dep_during_year', 'net_closing'] },
  working_capital: { title: 'Working capital', sub: 'Block D', grain: 'factory × item rows', block: 'D',
    cat: 'wc_item_code', catDim: 'wc_item', catName: 'Working-capital items', defCats: [16],
    defCols: ['year_id', 'dsl', 'state_code', 'division_code', 'multiplier', 'wc_item_code', 'opening_balance', 'closing_balance'],
    defMeasures: ['opening_balance', 'closing_balance'] },
  employment: { title: 'Employment', sub: 'Block E', grain: 'factory × employee-category rows', block: 'E',
    cat: 'emp_cat_code', catDim: 'emp_cat', catName: 'Employee categories', defCats: [],
    defCols: ['year_id', 'dsl', 'state_code', 'division_code', 'multiplier', 'emp_cat_code', 'mandays_total', 'avg_persons_worked', 'wages_salaries'],
    defMeasures: ['avg_persons_worked', 'wages_salaries'] },
  domestic_inputs: { title: 'Domestic inputs', sub: 'Block H', grain: 'factory × input-line rows', block: 'H',
    cat: 'line_no', catDim: 'dom_line', lineDim: 'dim_domestic_input_line', catName: 'Input lines', items: true, defCats: [],
    defCols: ['year_id', 'dsl', 'state_code', 'division_code', 'multiplier', 'line_no', 'item_code', 'unit_code', 'quantity', 'purchase_value'],
    defMeasures: ['purchase_value'] },
  imported_inputs: { title: 'Imported inputs', sub: 'Block I', grain: 'factory × input-line rows', block: 'I',
    cat: 'line_no', catDim: 'imp_line', lineDim: 'dim_imported_input_line', catName: 'Import lines', items: true, defCats: [],
    defCols: ['year_id', 'dsl', 'state_code', 'division_code', 'multiplier', 'line_no', 'item_code', 'unit_code', 'quantity', 'purchase_value'],
    defMeasures: ['purchase_value'] },
  products: { title: 'Products', sub: 'Block J', grain: 'factory × product-line rows', block: 'J',
    cat: 'line_no', catDim: 'prod_line', lineDim: 'dim_product_line', catName: 'Product lines', items: true, defCats: [],
    defCols: ['year_id', 'dsl', 'state_code', 'division_code', 'multiplier', 'line_no', 'item_code', 'unit_code', 'qty_manufactured', 'gross_sale_value', 'ex_factory_value'],
    defMeasures: ['gross_sale_value', 'ex_factory_value'] },
};

function columnGroups(ds) {
  if (ds === 'factory') return FACTORY_GROUPS.map(g => ({ g: g.g, cols: g.cols.map(c => ({ ...c, src: 'f' })) }));
  const d = DATASETS[ds];
  return [
    { g: 'Keys', cols: [{ ...ALL_FACTORY_COLS.year_id, src: 't' }, { ...ALL_FACTORY_COLS.dsl, src: 't' }] },
    { g: 'Factory attributes (joined from block A/B)', cols: FACTORY_ATTRS.map(n => ({ ...ALL_FACTORY_COLS[n], src: 'f' })) },
    { g: `${d.title} (block ${d.block})`, cols: LINE_GROUPS[ds].map(c => ({ ...c, src: 't' })) },
  ];
}
const allCols = ds => columnGroups(ds).flatMap(g => g.cols);
const colSpec = (ds, name) => allCols(ds).find(c => c.name === name);

// code -> label lookups (joined when "readable names" is on)
const LABEL_DIMS = {
  year_id: ['dim_year', 'year_id', 'fiscal_year', 'fiscal_year'],
  state_code: ['dim_state', 'state_code', 'state_name', 'state_name'],
  sector_code: ['dim_sector', 'sector_code', 'sector_name', 'sector_name'],
  scheme_code: ['dim_scheme', 'scheme_code', 'scheme_name', 'scheme_name'],
  status_code: ['dim_unit_status', 'status_code', 'status_desc', 'status_desc'],
  org_type_code: ['dim_organisation_type', 'org_type_code', 'org_type_desc', 'org_type_desc'],
  section_code: ['dim_nic_section', 'section_code', 'section_desc', 'section_desc'],
  division_code: ['dim_nic_division', 'division_code', 'division_desc', 'division_desc'],
  group_code: ['dim_nic_group', 'group_code', 'group_desc', 'group_desc'],
  class_code: ['dim_nic_class', 'class_code', 'class_desc', 'class_desc'],
  nic5_code: ['dim_nic_subclass', 'nic5_code', 'nic5_desc', 'nic5_desc'],
  asset_type_code: ['dim_fixed_asset_type', 'asset_type_code', 'asset_type_desc', 'asset_type_desc'],
  wc_item_code: ['dim_working_capital_item', 'wc_item_code', 'wc_item_desc', 'wc_item_desc'],
  emp_cat_code: ['dim_employee_category', 'emp_cat_code', 'emp_cat_desc', 'emp_cat_desc'],
  item_code: ['dim_npcms_product', 'npcms_code', 'product_desc', 'product_desc'],
};
function labelDim(ds, name) {
  if (name === 'line_no' && DATASETS[ds].lineDim) return [DATASETS[ds].lineDim, 'line_no', 'line_desc', 'line_desc'];
  return LABEL_DIMS[name];
}
const LABEL_DESC = {
  fiscal_year: 'Fiscal year label for year_id.', state_name: 'Name of the state / UT.', sector_name: 'Rural / Urban.',
  scheme_name: 'Census / Sample.', status_desc: 'Description of the unit status.', org_type_desc: 'Type of organisation.',
  section_desc: 'NIC section description.', division_desc: 'NIC division description.', group_desc: 'NIC group description.',
  class_desc: 'NIC class description.', nic5_desc: 'NIC sub-class description.', asset_type_desc: 'Fixed-asset type.',
  wc_item_desc: 'Working-capital item.', emp_cat_desc: 'Employee category (harmonised).', product_desc: 'NPCMS product description.',
  line_desc: 'Description of the serial / line.', sample_rows: 'Number of survey records in the group (unweighted).',
  est_factories: 'Estimated number of factories = sum of multipliers.',
};
const GROUPABLE = ['year_id', 'state_code', 'sector_code', 'scheme_code', 'status_code', 'org_type_code',
  'section_code', 'division_code', 'group_code', 'class_code', 'nic5_code'];

// --------------------------------------------------------------- state
const S = {};
function resetState(ds = 'factory') {
  const d = DATASETS[ds];
  Object.assign(S, {
    ds, years: S.years ?? META.years.map(y => y[0]),
    states: S.states ?? [], statuses: S.statuses ?? [1], sectors: S.sectors ?? [], orgs: S.orgs ?? [], schemes: S.schemes ?? [],
    nicLevel: S.nicLevel ?? 'division', nics: S.nics ?? [],
    cats: [...(d.defCats ?? [])], items: '', cols: [...d.defCols], measures: [...d.defMeasures],
    mode: S.mode ?? 'rows', groupBy: S.groupBy ?? ['year_id', 'state_code'], weighted: S.weighted ?? true, labels: S.labels ?? true,
  });
  S.groupBy = S.groupBy.filter(g => groupableFor(ds).includes(g));
}
const groupableFor = ds => {
  const d = DATASETS[ds];
  return ds === 'factory' ? [...GROUPABLE, 'iso_certified', 'foreign_share_capital'] : [...GROUPABLE, d.cat, ...(d.items ? ['item_code'] : [])];
};

// --------------------------------------------------------------- formatting
const toNum = v => (typeof v === 'bigint' ? Number(v) : v);
function fmtCell(v) {
  v = toNum(v);
  if (v == null) return ['null', 'null'];
  if (typeof v === 'number') return [Number.isInteger(v) ? String(v) : v.toLocaleString('en-IN', { maximumFractionDigits: 2 }), 'n'];
  return [String(v), ''];
}
function listText(arr, max = 3) {
  if (arr.length <= max) return arr.join(', ');
  return arr.slice(0, max).join(', ') + ` and ${arr.length - max} more`;
}

// --------------------------------------------------------------- engine
async function q(sql) {
  const res = await conn.query(sql);
  return res.toArray().map(r => {
    const o = r.toJSON();
    for (const k in o) o[k] = toNum(o[k]);
    return o;
  });
}
async function initEngine() {
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  const workerUrl = URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' }));
  db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), new Worker(workerUrl));
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(workerUrl);
  conn = await db.connect();
  const dims = ['dim_year', 'dim_state', 'dim_sector', 'dim_scheme', 'dim_unit_status', 'dim_organisation_type',
    'dim_nic_section', 'dim_nic_division', 'dim_nic_group', 'dim_nic_class', 'dim_nic_subclass',
    'dim_fixed_asset_type', 'dim_working_capital_item', 'dim_employee_category', 'map_employee_category',
    'dim_domestic_input_line', 'dim_imported_input_line', 'dim_product_line', 'dim_npcms_product'];
  // Lookup tables are tiny: fetch them whole and load them as tables.
  await Promise.all(dims.map(async d => {
    const res = await fetch(`${DATA}dim/${d}.parquet`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for dim/${d}.parquet`);
    await db.registerFileBuffer(`${d}.parquet`, new Uint8Array(await res.arrayBuffer()));
  }));
  for (const d of dims) await conn.query(`CREATE TABLE ${d} AS SELECT * FROM read_parquet('${d}.parquet')`);
  try { await conn.query('SET parquet_metadata_cache = true'); } catch { /* older engine: fine without */ }
  // Fact tables are created as views by ensureFiles(), once their files are in memory.
}

// Reading a Parquet file over HTTP means many small sequential range requests (~0.15 s each on
// GitHub Pages). Downloading the whole file is far faster (7.5 MB in ~0.6 s), so each table-year file
// a query needs is fetched once per session and queried from memory afterwards.
const fileName = (t, y) => `${t}_${y}.parquet`;
const cached = new Set();
const fmtMB = b => (b / 1e6).toFixed(1) + ' MB';
async function ensureFiles(pairs, report = () => {}, progress = () => {}) {
  const todo = pairs.filter(([t, y]) => !cached.has(fileName(t, y)));
  if (!todo.length) return;
  const total = todo.reduce((s, [t, y]) => s + (META.sizes?.[t]?.[y] ?? 0), 0);
  let got = 0;
  const one = async ([t, y]) => {
    const res = await fetch(`${DATA}${t}/${y}.parquet`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${t}/${y}.parquet`);
    const reader = res.body.getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); n += value.length; got += value.length;
      report(`Downloading the data for this selection: ${fmtMB(got)} of ${fmtMB(total)} (only the first time in this session)…`);
      progress(total ? got / total : 0);
    }
    const buf = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { buf.set(p, o); o += p.length; }
    await db.registerFileBuffer(fileName(t, y), buf);
    cached.add(fileName(t, y));
  };
  const queue = [...todo];
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
  // Each fact table is a view over the years downloaded so far. Queries filter on the years they
  // asked for, and those are always downloaded first, so results are complete.
  for (const t of new Set(todo.map(([t]) => t))) {
    const files = META.years.filter(([y]) => cached.has(fileName(t, y))).map(([y]) => `'${fileName(t, y)}'`).join(', ');
    await conn.query(`CREATE OR REPLACE VIEW ${t} AS SELECT * FROM read_parquet([${files}])`);
  }
}
const neededFiles = () => {
  const tables = S.ds === 'factory' ? ['factory'] : [S.ds, 'factory'];
  return tables.flatMap(t => S.years.map(y => [t, y]));
};
function filesForSql(sql) {   // SQL console: tables named in the query x years it filters on (else all years)
  const tables = Object.keys(DATASETS).filter(t => new RegExp(`\\b${t}\\b`, 'i').test(sql));
  const all = META.years.map(y => y[0]);
  let years = all;
  const m = [...sql.matchAll(/year_id\s*(?:=\s*(\d{4})|IN\s*\(([^)]*)\))/gi)];
  if (m.length && !/year_id\s*(?:<|>|BETWEEN|!=|<>)/i.test(sql)) {
    const ys = m.flatMap(x => (x[1] ?? x[2]).match(/\d{4}/g) ?? []).map(Number).filter(y => all.includes(y));
    if (ys.length) years = [...new Set(ys)];
  }
  return tables.flatMap(t => years.map(y => [t, y]));
}

// --------------------------------------------------------------- multi-select widget
function multiSelect(el, getOptions, key, { placeholder = 'All', onChange } = {}) {
  el.className = 'ms';
  el.innerHTML = `<button type="button" class="ms-btn"></button><div class="ms-panel" hidden>
    <input type="search" placeholder="Search…"><div class="ms-list"></div>
    <div class="ms-foot"><a href="#" data-a="all">select shown</a><a href="#" data-a="clear">clear</a></div></div><div class="ms-tags"></div>`;
  const btn = $('.ms-btn', el), panel = $('.ms-panel', el), search = $('input', panel), list = $('.ms-list', panel), tags = $('.ms-tags', el);
  const sel = () => S[key];
  const renderList = () => {
    const f = search.value.trim().toLowerCase();
    const opts = getOptions().filter(o => !f || `${o.code} ${o.label}`.toLowerCase().includes(f));
    list.innerHTML = opts.slice(0, 600).map(o => `<label><input type="checkbox" value="${esc(o.v)}" ${sel().map(String).includes(String(o.v)) ? 'checked' : ''}>
      <span class="code">${esc(o.code)}</span><span>${esc(o.label)}</span></label>`).join('') || '<p class="hint">No match</p>';
    list.dataset.shown = JSON.stringify(opts.map(o => o.v));
  };
  const render = () => {
    const opts = getOptions(), s = sel();
    const chosen = opts.filter(o => s.map(String).includes(String(o.v)));
    btn.textContent = chosen.length ? `${chosen.length} selected` : placeholder;
    btn.classList.toggle('active', chosen.length > 0);
    tags.innerHTML = chosen.slice(0, 12).map(o => `<span data-v="${esc(o.v)}" data-tip="${esc(o.code + ': ' + o.label)}">${esc(o.short ?? o.label)}</span>`).join('')
      + (chosen.length > 12 ? `<span class="more">+${chosen.length - 12}</span>` : '');
    if (!panel.hidden) renderList();
  };
  const cast = v => (typeof getOptions()[0]?.v === 'number' ? Number(v) : v);
  btn.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) { search.value = ''; renderList(); search.focus(); } };
  search.oninput = renderList;
  list.onchange = e => {
    const v = cast(e.target.value);
    S[key] = e.target.checked ? [...sel(), v] : sel().filter(x => String(x) !== String(v));
    render(); onChange?.();
  };
  panel.onclick = e => {
    const a = e.target.dataset.a; if (!a) return;
    e.preventDefault();
    if (a === 'clear') S[key] = [];
    else S[key] = [...new Set([...sel(), ...JSON.parse(list.dataset.shown || '[]')])];
    render(); onChange?.();
  };
  tags.onclick = e => {
    const v = e.target.dataset.v; if (v == null) return;
    S[key] = sel().filter(x => String(x) !== v); render(); onChange?.();
  };
  document.addEventListener('click', e => { if (!el.contains(e.target)) panel.hidden = true; });
  render();
  return { render };
}

// --------------------------------------------------------------- builder UI
const widgets = {};
const nicOptions = () => {
  const lv = S.nicLevel;
  const rows = META.dims[lv === 'nic5' ? 'subclass' : lv];
  return rows.map(r => ({ v: r[0], code: r[0], label: r[1], short: `${r[0]} ${r[1].slice(0, 28)}` }));
};
const catOptions = () => {
  const d = DATASETS[S.ds]; if (!d.cat) return [];
  return META.dims[d.catDim].map(r => {
    let label = r[1];
    if (d.catDim === 'dom_line' && r[0] <= 11) label = `Basic item ${r[0]} (high-value raw material)`;
    return { v: r[0], code: r[0], label: label + (r[2] ? '  [total]' : ''), short: `${r[0]}` };
  });
};

function buildBuilderUI() {
  // datasets
  $('#dataset-cards').innerHTML = Object.entries(DATASETS).map(([k, d]) => {
    const n = Object.values(META.counts[k]).reduce((a, b) => a + b, 0);
    return `<button class="card" data-ds="${k}"><b>${d.title}</b><span>${d.sub}</span><em>${fmtCompact(n)} rows · ${d.grain.replace(' rows', '').replace(' records', '')}</em></button>`;
  }).join('');
  $('#dataset-cards').onclick = e => {
    const b = e.target.closest('.card'); if (!b) return;
    resetState(b.dataset.ds); refreshAll();
  };
  // years
  $('#year-chips').innerHTML = META.years.map(([y, fy]) => `<span class="chip" data-y="${y}">${fy}</span>`).join('');
  $('#year-chips').onclick = e => {
    const y = Number(e.target.dataset.y); if (!y) return;
    S.years = S.years.includes(y) ? S.years.filter(x => x !== y) : [...S.years, y].sort();
    refreshAll();
  };
  $$('[data-years]').forEach(a => a.onclick = e => {
    e.preventDefault();
    const all = META.years.map(y => y[0]);
    S.years = { all, none: [], latest: [all[all.length - 1]] }[a.dataset.years];
    refreshAll();
  });
  // filters
  const opts = (rows, short) => () => rows.map(r => ({ v: r[0], code: r[0], label: r[1], short: short ? short(r) : r[1] }));
  widgets.state = multiSelect($('#f-state'), opts(META.dims.state), 'states', { onChange: changed });
  widgets.status = multiSelect($('#f-status'), opts(META.dims.status, r => r[1].slice(0, 30)), 'statuses', { onChange: changed });
  widgets.sector = multiSelect($('#f-sector'), opts(META.dims.sector), 'sectors', { onChange: changed });
  widgets.org = multiSelect($('#f-org'), opts(META.dims.org_type, r => r[1].slice(0, 30)), 'orgs', { onChange: changed });
  widgets.scheme = multiSelect($('#f-scheme'), opts(META.dims.scheme), 'schemes', { onChange: changed });
  widgets.nic = multiSelect($('#f-nic'), nicOptions, 'nics', { placeholder: 'All industries', onChange: changed });
  widgets.cat = multiSelect($('#f-cat'), catOptions, 'cats', { onChange: refreshAll });
  $('#nic-level').onchange = e => { S.nicLevel = e.target.value; S.nics = []; widgets.nic.render(); changed(); };
  $('#f-item').oninput = e => { S.items = e.target.value; changed(); };
  let tId;
  $('#npcms-q').oninput = e => {
    clearTimeout(tId);
    const v = e.target.value.trim().replace(/'/g, "''");
    if (!conn || v.length < 3) { $('#npcms-results').innerHTML = ''; return; }
    tId = setTimeout(async () => {
      const rows = await q(`SELECT npcms_code, product_desc, unit FROM dim_npcms_product WHERE product_desc ILIKE '%${v}%' ORDER BY npcms_code LIMIT 40`);
      $('#npcms-results').innerHTML = rows.map(r => `<div data-code="${r.npcms_code}"><code>${r.npcms_code}</code> ${esc(r.product_desc)} <span class="hint">${esc(r.unit ?? '')}</span></div>`).join('') || '<p class="hint">No product found</p>';
    }, 250);
  };
  $('#npcms-results').onclick = e => {
    const d = e.target.closest('[data-code]'); if (!d) return;
    const codes = new Set(parseItems(S.items)); codes.add(d.dataset.code);
    S.items = [...codes].join(', '); $('#f-item').value = S.items; changed();
  };
  // mode
  $('#mode-seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.mode = b.dataset.mode; refreshAll(); };
  $('#groupby-chips').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    S.groupBy = S.groupBy.includes(g) ? S.groupBy.filter(x => x !== g) : [...S.groupBy, g];
    refreshAll();
  };
  $('#weighted').onchange = e => { S.weighted = e.target.checked; changed(); };
  $('#labels').onchange = e => { S.labels = e.target.checked; changed(); };
  // columns
  $('#col-groups').onchange = e => {
    const n = e.target.value; if (!n) return;
    const key = S.mode === 'agg' ? 'measures' : 'cols';
    S[key] = e.target.checked ? [...S[key], n] : S[key].filter(c => c !== n);
    changed(); renderColHeaders();
  };
  $('#col-groups').onclick = e => {
    const h = e.target.closest('header'); if (!h) return;
    if (e.target.dataset.all) {
      const key = S.mode === 'agg' ? 'measures' : 'cols';
      const names = $$('input', h.parentElement).map(i => i.value);
      const allOn = names.every(n => S[key].includes(n));
      S[key] = allOn ? S[key].filter(c => !names.includes(c)) : [...new Set([...S[key], ...names])];
      renderColumns(); changed(); return;
    }
    h.parentElement.classList.toggle('closed');
  };
  $('#col-presets').onclick = e => {
    const p = e.target.dataset.p; if (!p) return;
    e.preventDefault();
    const d = DATASETS[S.ds], key = S.mode === 'agg' ? 'measures' : 'cols';
    const pool = S.mode === 'agg' ? measurable(S.ds) : allCols(S.ds);
    S[key] = p === 'default' ? [...(S.mode === 'agg' ? d.defMeasures : d.defCols)] : p === 'all' ? pool.map(c => c.name) : [];
    renderColumns(); changed();
  };
  // results
  $('#btn-run').onclick = runPreview;
  $('#btn-csv').onclick = downloadCSV;
  $('#btn-codebook').onclick = downloadCodebook;
  $('#btn-share').onclick = async () => {
    await navigator.clipboard.writeText(shareLink());
    flash($('#btn-share'), 'Link copied');
  };
  $('#btn-copy-sql').onclick = async () => { await navigator.clipboard.writeText(buildSQL()); flash($('#btn-copy-sql'), 'Copied'); };
  $('#btn-open-sql').onclick = () => { $('#sql-editor').value = buildSQL(); showTab('sql'); };
  $('#chart-metric').onchange = () => lastRun && drawCharts();
  $('#map-mode').onclick = e => { const b = e.target.closest('button'); if (!b) return; mapMode = b.dataset.m; renderCharts(); };
  $('#trend-mode').onclick = e => { const b = e.target.closest('button'); if (!b) return; trendMode = b.dataset.m; renderCharts(); };
}
function flash(btn, text) { const t = btn.textContent; btn.textContent = text; setTimeout(() => (btn.textContent = t), 1500); }
const measurable = ds => allCols(ds).filter(c => c.type === 'num' && c.name !== 'multiplier');

function renderColumns() {
  const agg = S.mode === 'agg', key = agg ? 'measures' : 'cols';
  $('#col-title').textContent = agg ? 'Measures to total' : 'Columns';
  $('#col-hint').textContent = agg
    ? `Each measure is summed${S.weighted ? ' with sampling weights (multiplier × value)' : ''} within each group. Hover ⓘ for definitions.`
    : 'Hover or tap ⓘ to see what a column means. Click a group heading to collapse it.';
  $('#col-presets').innerHTML = `Quick pick: <a href="#" data-p="default">recommended</a> · <a href="#" data-p="all">all</a> · <a href="#" data-p="none">none</a>`;
  $('#col-groups').innerHTML = columnGroups(S.ds).map(g => {
    const cols = agg ? g.cols.filter(c => c.type === 'num' && c.name !== 'multiplier') : g.cols;
    if (!cols.length) return '';
    return `<div class="colgroup"><header>${esc(g.g)} <span><a href="#" data-all="1">toggle all</a> · <b class="cnt"></b></span></header><div class="collist">${cols.map(c =>
      `<label><input type="checkbox" value="${c.name}" ${S[key].includes(c.name) ? 'checked' : ''}>${esc(c.label)}
       <span class="i" data-tip="<b>${c.name}</b>${esc(c.desc)}">ⓘ</span></label>`).join('')}</div></div>`;
  }).join('');
  renderColHeaders();
}
function renderColHeaders() {
  const key = S.mode === 'agg' ? 'measures' : 'cols';
  $$('.colgroup').forEach(g => {
    const names = $$('input', g).map(i => i.value);
    $('.cnt', g).textContent = `${names.filter(n => S[key].includes(n)).length}/${names.length}`;
  });
}

function refreshAll() {
  const d = DATASETS[S.ds];
  $$('.card').forEach(c => c.classList.toggle('on', c.dataset.ds === S.ds));
  $$('#year-chips .chip').forEach(c => c.classList.toggle('on', S.years.includes(Number(c.dataset.y))));
  Object.values(widgets).forEach(w => w.render());
  $('#nic-level').value = S.nicLevel;
  // step 4 only for line-item blocks
  const hasCat = !!d.cat;
  $('#step-cat').hidden = !hasCat;
  $('#out-num').textContent = hasCat ? 5 : 4;
  $('#col-num').textContent = hasCat ? 6 : 5;
  if (hasCat) {
    $('#cat-title').textContent = `${d.catName} (block ${d.block})`;
    $('#cat-hint').innerHTML = `Each factory has several rows in this block, one per ${d.catName.toLowerCase().replace(/s$/, '')}. Rows marked <b>[total]</b> are subtotals, so pick them on their own rather than adding them to their components. Leave empty for all rows.`;
    $('#item-box').hidden = !d.items;
    $('#f-item').value = S.items;
  }
  // mode
  $$('#mode-seg button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('#agg-opts').hidden = S.mode !== 'agg';
  $('#groupby-chips').innerHTML = groupableFor(S.ds).map(g => {
    const c = colSpec(S.ds, g) ?? ALL_FACTORY_COLS[g];
    return `<span class="chip ${S.groupBy.includes(g) ? 'on' : ''}" data-g="${g}" data-tip="${esc(c?.desc ?? '')}">${esc(c?.label ?? g)}</span>`;
  }).join('');
  $('#weighted').checked = S.weighted;
  $('#labels').checked = S.labels;
  renderColumns();
  changed();
}

// --------------------------------------------------------------- SQL generation
const parseItems = s => (s || '').split(/[\s,;]+/).filter(x => /^\d{1,7}$/.test(x)).map(x => x.padStart(7, '0'));
const sqlList = arr => arr.map(v => (typeof v === 'number' ? v : `'${String(v).replace(/'/g, "''")}'`)).join(', ');

function baseParts() {
  const d = DATASETS[S.ds], line = S.ds !== 'factory';
  const from = line ? `${S.ds} t\nJOIN factory f ON f.year_id = t.year_id AND f.dsl = t.dsl` : 'factory f';
  const where = [];
  const yrs = S.years.join(', ');
  where.push(`f.year_id IN (${yrs})`);
  if (line) where.push(`t.year_id IN (${yrs})`);
  if (S.states.length) where.push(`f.state_code IN (${sqlList(S.states)})`);
  if (S.statuses.length) where.push(`f.status_code IN (${sqlList(S.statuses)})`);
  if (S.sectors.length) where.push(`f.sector_code IN (${sqlList(S.sectors)})`);
  if (S.orgs.length) where.push(`f.org_type_code IN (${sqlList(S.orgs)})`);
  if (S.schemes.length) where.push(`f.scheme_code IN (${sqlList(S.schemes)})`);
  if (S.nics.length) where.push(`f.${S.nicLevel === 'nic5' ? 'nic5' : S.nicLevel}_code IN (${sqlList(S.nics.map(String))})`);
  if (line && S.cats.length) where.push(`t.${d.cat} IN (${sqlList(S.cats)})`);
  const items = d.items ? parseItems(S.items) : [];
  if (items.length) where.push(`t.item_code IN (${sqlList(items)})`);
  return { from, where: 'WHERE ' + where.join('\n  AND ') };
}

function selectWithLabels(names, joins) {
  const out = [];
  for (const n of names) {
    const c = colSpec(S.ds, n); if (!c) continue;
    out.push(`${c.src}.${n}`);
    const ld = S.labels && c.type !== 'num' && labelDim(S.ds, n);
    if (ld) {
      const [tbl, key, desc, as] = ld, al = `l_${n}`;
      joins.push(`LEFT JOIN ${tbl} ${al} ON ${al}.${key} = ${c.src}.${n}`);
      out.push(`${al}.${desc} AS ${as}`);
    }
  }
  return out;
}

function buildSQL() {
  const { from, where } = baseParts();
  const joins = [];
  const order = (names) => names.map(n => colSpec(S.ds, n)).filter(Boolean);
  if (S.mode === 'rows') {
    const names = order(allCols(S.ds).map(c => c.name).filter(n => S.cols.includes(n))).map(c => c.name);
    const sel = selectWithLabels(names.length ? names : ['year_id', 'dsl'], joins);
    const ord = S.ds === 'factory' ? 'f.year_id, f.dsl' : `t.year_id, t.dsl, t.${DATASETS[S.ds].cat}`;
    return `SELECT ${sel.join(',\n       ')}\nFROM ${from}${joins.length ? '\n' + joins.join('\n') : ''}\n${where}\nORDER BY ${ord}`;
  }
  const groups = groupableFor(S.ds).filter(g => S.groupBy.includes(g));
  const sel = selectWithLabels(groups, joins);
  sel.push('COUNT(*) AS sample_rows');
  if (S.ds === 'factory') sel.push('ROUND(SUM(f.multiplier)) AS est_factories');
  for (const m of measurable(S.ds).filter(c => S.measures.includes(c.name)))
    sel.push(S.weighted ? `SUM(f.multiplier * ${m.src}.${m.name}) AS ${m.name}` : `SUM(${m.src}.${m.name}) AS ${m.name}`);
  return `SELECT ${sel.join(',\n       ')}\nFROM ${from}${joins.length ? '\n' + joins.join('\n') : ''}\n${where}`
    + (groups.length ? `\nGROUP BY ALL\nORDER BY ${groups.map(g => `${colSpec(S.ds, g).src}.${g}`).join(', ')}` : '');
}

// --------------------------------------------------------------- plain-English summary
function summaryHTML() {
  const d = DATASETS[S.ds];
  if (!S.years.length) return 'Pick at least one survey year.';
  const name = (rows, vals) => vals.map(v => (rows.find(r => String(r[0]) === String(v)) || [v, v])[1]);
  const fy = S.years.map(y => META.years.find(r => r[0] === y)[1]);
  const b = s => `<b>${esc(s)}</b>`;
  let s = S.mode === 'agg'
    ? `${S.weighted ? 'Weighted all-India estimates' : 'Unweighted sample totals'} from ${b(d.title.toLowerCase())} (block ${d.block}), `
      + (S.groupBy.length ? `one row per ${b(groupableFor(S.ds).filter(g => S.groupBy.includes(g)).map(g => (colSpec(S.ds, g) ?? ALL_FACTORY_COLS[g]).label.toLowerCase()).join(' × '))}` : 'as a single total row')
      + `, totalling ${b(S.measures.filter(m => measurable(S.ds).some(c => c.name === m)).length + ' measures')}`
    : `Unit-level ${b(d.grain)} (block ${d.block}) with ${b(S.cols.length + ' columns')}`;
  s += `, for ${b(S.years.length === META.years.length ? 'all 9 years' : listText(fy, 4))}`;
  const parts = [];
  parts.push(S.states.length ? `in ${b(listText(name(META.dims.state, S.states)))}` : `in ${b('all states')}`);
  if (S.statuses.length) parts.push(`status ${b(listText(name(META.dims.status, S.statuses).map(x => x.split(/[ (]/)[0])))}`);
  if (S.sectors.length) parts.push(`${b(listText(name(META.dims.sector, S.sectors)))} sector`);
  if (S.orgs.length) parts.push(`organised as ${b(listText(name(META.dims.org_type, S.orgs), 2))}`);
  if (S.schemes.length) parts.push(`${b(listText(name(META.dims.scheme, S.schemes)))} scheme`);
  if (S.nics.length) {
    const lvl = { section: 'NIC section', division: 'NIC division', group: 'NIC group', class: 'NIC class', nic5: 'NIC sub-class' }[S.nicLevel];
    parts.push(`industry ${b(lvl + ' ' + listText(S.nics.map(c => `${c} ${(nicOptions().find(o => o.v === c)?.label ?? '').slice(0, 40)}`), 2))}`);
  } else parts.push(`${b('all industries')}`);
  if (d.cat && S.cats.length) parts.push(`${d.catName.toLowerCase()} ${b(listText(S.cats.map(c => catOptions().find(o => o.v === c)?.label ?? c), 2))}`);
  const items = d.items ? parseItems(S.items) : [];
  if (items.length) parts.push(`item codes ${b(listText(items))}`);
  s += ', ' + parts.join(', ') + '.';
  if (S.labels) s += ' Codes come with readable names.';
  return s;
}

function aggWarning() {
  const d = DATASETS[S.ds];
  const w = [];
  if (S.mode === 'agg' && d.cat && !S.groupBy.includes(d.cat) && S.cats.length !== 1)
    w.push(`This block mixes components and subtotal rows. Totals across ${d.catName.toLowerCase()} would double count, so pick exactly one in step 4 or group by it.`);
  if (S.mode === 'agg' && d.items && !S.groupBy.includes('item_code') && measurable(S.ds).some(c => S.measures.includes(c.name) && /qty|quantity/.test(c.name)))
    w.push('Quantities are in different units for different items. Group by item code before totalling them.');
  if (S.mode === 'agg' && !S.statuses.includes(1) && S.statuses.length) w.push('You excluded “Open” units, so most values will be empty.');
  return w;
}

let lastRun = null, dirty = true;
function changed() {
  $('#summary').innerHTML = summaryHTML();
  replay($('#summary'), 'flash');
  const pending = S.years.length ? neededFiles().filter(([t, y]) => !cached.has(fileName(t, y))).reduce((a, [t, y]) => a + (META.sizes?.[t]?.[y] ?? 0), 0) : 0;
  if (pending) $('#summary').innerHTML += ` <span class="hint">The first run downloads about ${fmtMB(pending)}.</span>`;
  $('#sql-text').textContent = S.years.length ? buildSQL() : '';
  const w = aggWarning();
  $('#agg-warn').hidden = !w.length; $('#agg-warn').innerHTML = w.join('<br>');
  const ok = !!conn && S.years.length > 0;
  $('#btn-run').disabled = !ok; $('#btn-csv').disabled = !ok;
  if (lastRun) setStatus('Selection changed. Press Preview to refresh the numbers below.');
  dirty = true;
  history.replaceState(null, '', '#' + encodeState());
}
function setStatus(msg, err = false) { const el = $('#run-status'); el.textContent = msg; el.classList.toggle('err', err); }

// --------------------------------------------------------------- motion
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function setProgress(frac) {          // determinate bar while downloading
  const bar = $('#progress'); bar.classList.remove('busy'); bar.hidden = false;
  $('i', bar).style.width = `${Math.round(Math.min(1, frac) * 100)}%`;
}
function setBusy(on) {                // indeterminate bar while a query runs
  const bar = $('#progress');
  bar.hidden = !on; bar.classList.toggle('busy', on);
  if (on) $('i', bar).style.width = '';
}
function countUp(el, to, fmt, ms = 700) {   // numbers roll up to their value
  if (reduceMotion() || !isFinite(to)) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = now => {
    const p = Math.min(1, (now - t0) / ms), e = 1 - (1 - p) ** 3;
    el.textContent = fmt(p < 1 ? to * e : to);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function replay(el, cls) {            // restart a one-shot CSS animation
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
}

// --------------------------------------------------------------- run
async function runPreview() {
  if (!S.years.length) return;
  const sql = buildSQL(), { from, where } = baseParts();
  const t0 = performance.now();
  $('#btn-run').disabled = true;
  setStatus('Preparing…');
  try {
    await ensureFiles(neededFiles(), setStatus, setProgress);
    setBusy(true);
    setStatus('Running the query…');
    const line = S.ds !== 'factory';
    const [k] = await q(`SELECT COUNT(*) AS n, COUNT(DISTINCT f.year_id * 10000000 + f.dsl) AS fac, SUM(f.multiplier) AS est,
      COUNT(DISTINCT f.year_id) AS yrs, COUNT(DISTINCT f.state_code) AS sts FROM ${from} ${where}`);
    const outRows = S.mode === 'agg' ? (await q(`SELECT COUNT(*) AS n FROM (${sql})`))[0].n : k.n;
    const prev = await q(`${sql}\nLIMIT 100`);
    lastRun = { sql, k, outRows };
    const kp = [   // [value, formatter, label]
      [outRows, fmtInt, S.mode === 'agg' ? 'rows in your CSV (groups)' : 'rows in your CSV'],
      [k.fac, fmtInt, 'factory-year records matched'],
      ...(line ? [[k.n, fmtInt, `${DATASETS[S.ds].grain} matched`]] : [[k.est, fmtCompact, 'estimated factories (weighted)']]),
      [null, () => `${k.yrs} / ${k.sts}`, 'years / states covered'],
    ];
    $('#kpis').innerHTML = kp.map(([, , l], i) => `<div class="kpi" style="--i:${i}"><div class="v"></div><div class="l">${l}</div></div>`).join('');
    $$('#kpis .v').forEach((el, i) => { const [v, f] = kp[i]; v == null ? (el.textContent = f()) : countUp(el, v, n => f(Math.round(n))); });
    renderTable($('#preview'), prev);
    $('#preview-wrap').hidden = false;
    $('#preview-title').textContent = `Preview: first ${Math.min(100, prev.length)} of ${fmtInt(outRows)} rows`;
    buildMetricSelect();
    await drawCharts();
    dirty = false;
    $('#summary').innerHTML = summaryHTML();
    setStatus(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
  } catch (e) {
    console.error(e); setStatus('Query failed: ' + e.message, true);
  } finally { $('#btn-run').disabled = false; setBusy(false); }
}

function buildMetricSelect() {
  const sel = $('#chart-metric'), prev = sel.value;
  const opts = [['n', S.ds === 'factory' ? 'Factory records (count)' : 'Rows (count)']];
  if (S.ds === 'factory') opts.push(['est', 'Estimated factories (weighted)']);
  for (const c of measurable(S.ds)) opts.push([`w:${c.name}`, `${c.label} (weighted total)`]);
  sel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
  const def = S.ds === 'factory' ? 'est' : `w:${DATASETS[S.ds].defMeasures[0]}`;
  sel.value = opts.some(o => o[0] === prev) && sel.dataset.ds === S.ds ? prev : def;
  sel.dataset.ds = S.ds;
}
function metricExpr(m) {
  if (m === 'n') return 'COUNT(*)';
  if (m === 'est') return 'SUM(f.multiplier)';
  const c = colSpec(S.ds, m.slice(2));
  return `SUM(f.multiplier * ${c.src}.${c.name})`;
}

const SIZE_CLASSES = ['0–9', '10–49', '50–99', '100–199', '200–499', '500+', 'Not reported'];
const SIZE_SQL = `CASE WHEN f.persons_engaged IS NULL THEN 'Not reported'
  WHEN f.persons_engaged < 10 THEN '0–9' WHEN f.persons_engaged < 50 THEN '10–49'
  WHEN f.persons_engaged < 100 THEN '50–99' WHEN f.persons_engaged < 200 THEN '100–199'
  WHEN f.persons_engaged < 500 THEN '200–499' ELSE '500+' END`;
let chartData = null, trendMode = 'level', mapMode = 'total', GEO = null;

async function drawCharts() {
  const { from } = baseParts();
  let { where } = baseParts();
  // Line-item blocks hold component rows and subtotal rows. With no category chosen, chart the
  // components only: they add up to the total, and nothing is counted twice.
  const d = DATASETS[S.ds];
  let catNote = '';
  if (d.cat) {
    const totals = META.dims[d.catDim].filter(r => r[2]).map(r => r[0]);
    if (!S.cats.length && totals.length) {
      where += `\n  AND t.${d.cat} NOT IN (${totals.join(', ')})`;
      catNote = ` Subtotal rows (${totals.join(', ')}) are left out so nothing is counted twice.`;
    } else if (S.cats.length > 1 && S.cats.some(c => totals.includes(c)))
      catNote = ' Warning: your selection includes subtotal rows together with other rows, so these totals count some values twice.';
  }
  const m = $('#chart-metric').value, ex = metricExpr(m);
  // one query at a time: queries on a DuckDB-WASM connection run serially anyway
  const byYear = await q(`SELECT y.fiscal_year AS k, ${ex} AS v FROM ${from} JOIN dim_year y ON y.year_id = f.year_id ${where} GROUP BY 1 ORDER BY 1`);
  // cross-section charts use one year: adding stocks such as employment or capital across years is meaningless
  const lastY = Math.max(...S.years), wl = `${where}\n  AND f.year_id = ${lastY}`;
  const byState = await q(`SELECT s.state_name AS k, f.state_code AS code, ${ex} AS v FROM ${from} JOIN dim_state s ON s.state_code = f.state_code ${wl} GROUP BY 1, 2 ORDER BY 3 DESC NULLS LAST`);
  // estimated number of factories per state (for the map's per-factory view); DISTINCT so a factory with several lines counts once
  const facState = await q(`SELECT state_code AS code, SUM(m) AS n FROM (SELECT DISTINCT f.year_id, f.dsl, f.state_code, f.multiplier AS m FROM ${from} ${wl}) GROUP BY 1`);
  GEO ??= await fetch('data/india_states.json').then(r => r.json());
  const byNic = await q(`SELECT f.division_code AS code, replace(d.division_desc, 'Manufacture of ', '') AS k, ${ex} AS v
    FROM ${from} JOIN dim_nic_division d ON d.division_code = f.division_code ${wl} GROUP BY 1, 2 ORDER BY 3 DESC NULLS LAST`);
  const bySector = await q(`SELECT y.fiscal_year AS k, sc.sector_name AS s, ${ex} AS v FROM ${from}
    JOIN dim_year y ON y.year_id = f.year_id JOIN dim_sector sc ON sc.sector_code = f.sector_code ${where} GROUP BY 1, 2 ORDER BY 1`);
  const bySize = await q(`SELECT ${SIZE_SQL} AS k, ${ex} AS v FROM ${from} ${wl} GROUP BY 1`);
  const lastFy = META.years.find(y => y[0] === lastY)?.[1] ?? String(lastY);
  chartData = { lastY, facState, lastFy, catNote, m, byYear, byState, byNic, bySector, bySize: SIZE_CLASSES.map(k => bySize.find(r => r.k === k)).filter(Boolean) };
  renderCharts();
  $('#charts-wrap').hidden = false;
}

function renderCharts() {
  if (!chartData) return;
  const { lastY, facState, lastFy, catNote, m, byYear, byState, byNic, bySector, bySize } = chartData;
  const label = $('#chart-metric').selectedOptions[0]?.textContent.replace(/ \(weighted total\)$/, '') ?? '';
  const spec = m.startsWith('w:') ? colSpec(S.ds, m.slice(2)) : null;
  const money = spec && /Rs\./.test(spec.desc);
  $('#chart-note').textContent = m === 'n'
    ? 'Counts of survey records (unweighted). Choose a weighted measure for all-India estimates.'
    : money ? 'Weighted all-India estimates in current rupees (not adjusted for inflation). L Cr = lakh crore, Cr = crore, L = lakh.'
    : 'Weighted all-India estimates. L = lakh, k = thousand.';
  $('#chart-note').textContent += catNote;
  const L = label.replace(/^([A-Z])(?![A-Z&])/, c => c.toLowerCase());

  // 1. trend
  const modeTxt = { level: '', growth: ': year-on-year growth', index: `: index, ${byYear[0]?.k ?? 'first year'} = 100` }[trendMode];
  $('#cap-trend').textContent = `${label} by survey year${modeTxt}`;
  $$('#trend-mode button').forEach(b => b.classList.toggle('on', b.dataset.m === trendMode));
  trendChart($('#chart-trend'), byYear, { mode: trendMode, label });
  dataTable($('#data-trend'), ['Year', label, 'Change'], byYear.map((r, i) => [r.k, fmtInt(r.v),
    i && byYear[i - 1].v ? `${((r.v / byYear[i - 1].v - 1) * 100).toFixed(1)}%` : '']));

  // 2. map
  drawMap(byState, facState, lastY, lastFy, label, L, m);

  // 3. states
  const stTotal = byState.reduce((a, r) => a + (r.v || 0), 0);
  $('#cap-state').textContent = `Top 10 states, ${lastFy}: ${L}`;
  rankBars($('#chart-state'), byState, { label, total: stTotal > 0 && byState.every(r => (r.v ?? 0) >= 0) ? stTotal : null });
  dataTable($('#data-state'), ['State', label], byState.map(r => [r.k, fmtInt(r.v)]));

  // 3. industry mix: one whole split into the top 5 divisions + Other
  const nicPos = byNic.every(r => (r.v ?? 0) >= 0);
  if (nicPos && byNic.length) {
    const top = byNic.slice(0, 5).map(r => ({ k: `${r.code} ${r.k}`, v: r.v || 0 }));
    const rest = byNic.slice(5).reduce((a, r) => a + (r.v || 0), 0);
    if (rest > 0) top.push({ k: `Other (${byNic.length - 5} divisions)`, v: rest, other: true });
    $('#cap-mix').textContent = `Industry mix, ${lastFy}: share of ${L} by NIC division`;
    segmentBar($('#chart-mix'), top, { label });
  } else {
    $('#cap-mix').textContent = `Top 10 industries (NIC division), ${lastFy}: ${L}`;
    rankBars($('#chart-mix'), byNic.map(r => ({ k: `${r.code} ${r.k}`, v: r.v })), { label });
  }
  dataTable($('#data-mix'), ['NIC division', label], byNic.map(r => [`${r.code} ${r.k}`, fmtInt(r.v)]));

  // 4. rural / urban share over time
  const series = ['Rural', 'Urban'];
  const years = [...new Set(bySector.map(r => r.k))];
  const secRows = years.map(k => ({ k, parts: Object.fromEntries(series.map(n => [n, bySector.find(r => r.k === k && r.s === n)?.v ?? 0])) }));
  $('#cap-sector').textContent = `Rural vs urban: share of ${L}`;
  if (bySector.some(r => (r.v ?? 0) < 0)) $('#chart-sector').innerHTML = '<p class="hint chart-empty">Shares are not shown because some values are negative.</p>';
  else stackedShare($('#chart-sector'), secRows, series, { label });
  dataTable($('#data-sector'), ['Year', ...series], secRows.map(r => [r.k, ...series.map(n => fmtInt(r.parts[n]))]));

  // 5. size distribution
  $('#cap-size').textContent = `By factory size (persons engaged), ${lastFy}: ${L}`;
  columns($('#chart-size'), bySize, { label });
  dataTable($('#data-size'), ['Persons engaged', label], bySize.map(r => [r.k, fmtInt(r.v)]));
}
function drawMap(byState, facState, lastY, lastFy, label, L, m) {
  const perFactory = mapMode === 'factory' && m !== 'n' && m !== 'est';
  $('#map-mode').hidden = m === 'n' || m === 'est';
  $$('#map-mode button').forEach(b => b.classList.toggle('on', b.dataset.m === (perFactory ? 'factory' : 'total')));
  $('#cap-map').textContent = perFactory ? `${label} per factory, by state, ${lastFy}` : `${label} by state, ${lastFy}`;
  const val = new Map(byState.map(r => [r.code, r.v])), fac = new Map(facState.map(r => [r.code, r.n]));
  const sum = (codes, mp) => codes.some(c => mp.get(c) != null) ? codes.reduce((a, c) => a + (mp.get(c) ?? 0), 0) : null;
  const total = byState.reduce((a, r) => a + (r.v ?? 0), 0);
  // ASI codes changed during the period: Ladakh (37) is part of J&K (1) before 2019-20, and
  // Dadra & Nagar Haveli (26) is reported with Daman & Diu (25) from 2020-21. Draw what the year's data can show.
  const byName = Object.fromEntries(GEO.states.map(g => [g.name, g]));
  const jk = byName['Jammu & Kashmir'], la = byName['Ladakh'];
  const ladakhSplit = lastY >= 2020;
  let regions = GEO.states.filter(g => ladakhSplit || g !== la).map(g => {
    const codes = !ladakhSplit && g === jk ? [1, 37] : g.codes;
    const name = !ladakhSplit && g === jk ? 'Jammu & Kashmir (incl. Ladakh)'
      : g.codes.length > 1 ? 'Dadra & Nagar Haveli and Daman & Diu' : (byState.find(r => r.code === g.codes[0])?.k ?? g.name);
    return { name, codes, paths: !ladakhSplit && g === jk ? [jk.d, la.d] : [g.d] };
  });
  regions.forEach(r => {
    const v = sum(r.codes, val), n = sum(r.codes, fac);
    r.v = perFactory ? (v != null && n ? v / n : null) : v;
    r.raw = v; r.n = n;
  });
  const ranked = regions.filter(r => r.v != null).sort((a, b) => b.v - a.v);
  regions.forEach(r => {
    if (r.v == null) return;
    r.lines = [perFactory ? `${label} per factory: ${fmtInt(r.v)}${Math.abs(r.v) >= 1e5 ? ` (${fmtCompact(r.v)})` : ''}` : `${label}: ${fmtInt(r.v)}${Math.abs(r.v) >= 1e5 ? ` (${fmtCompact(r.v)})` : ''}`,
      `Rank ${ranked.indexOf(r) + 1} of ${ranked.length}`];
    if (!perFactory && total > 0 && r.v >= 0) r.lines.push(`Share of all states: ${(r.v / total * 100).toFixed(1)}%`);
    if (r.n && m !== 'est') r.lines.push(`Estimated factories: ${fmtInt(r.n)}`);
  });
  indiaMap($('#chart-map'), GEO, regions, { label });
  dataTable($('#data-map'), ['State', perFactory ? `${label} per factory` : label, 'Estimated factories'],
    ranked.map(r => [r.name, fmtInt(r.v), fmtInt(r.n)]));
}

let resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(renderCharts, 150); });

// --------------------------------------------------------------- tables
function colTip(name) {
  const c = allCols(S.ds).find(x => x.name === name) || ALL_FACTORY_COLS[name] || Object.values(LINE_GROUPS).flat().find(x => x.name === name);
  if (c) return `<b>${name}</b>${esc(c.desc)}${S.mode === 'agg' && c.type === 'num' ? (S.weighted ? ' Weighted sum (Σ multiplier × value).' : ' Unweighted sum.') : ''}`;
  if (LABEL_DESC[name]) return `<b>${name}</b>${esc(LABEL_DESC[name])}`;
  return `<b>${esc(name)}</b>`;
}
function renderTable(el, rows, tips = true) {
  el.className = 'data';
  if (!rows.length) { el.innerHTML = '<tr><td>No rows match this selection.</td></tr>'; return; }
  const cols = Object.keys(rows[0]);
  el.innerHTML = `<thead><tr>${cols.map(c => `<th ${tips ? `data-tip="${esc(colTip(c))}"` : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>`
    + rows.map((r, ri) => `<tr${ri < 30 ? ` class="in" style="--r:${ri}"` : ''}>${cols.map(c => { const [t, cls] = fmtCell(r[c]); return `<td class="${cls}" title="${esc(t)}">${esc(t)}</td>`; }).join('')}</tr>`).join('') + '</tbody>';
}

// --------------------------------------------------------------- downloads
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function fileStem() {
  const ys = S.years.length === META.years.length ? '2016-2024' : S.years.length === 1 ? S.years[0] : `${S.years[0]}-${S.years[S.years.length - 1]}`;
  return `asi_${S.ds}_${S.mode === 'agg' ? 'estimates' : 'units'}_${ys}`;
}
async function exportCSV(sql, name, statusFn) {
  statusFn('Preparing CSV…');
  await conn.query(`COPY (${sql}) TO 'out.csv' (HEADER true, DELIMITER ',')`);
  const buf = await db.copyFileToBuffer('out.csv');
  await db.dropFile('out.csv');
  saveBlob(new Blob([buf], { type: 'text/csv' }), name);
  statusFn(`Downloaded ${name} (${buf.byteLength > 1e6 ? (buf.byteLength / 1e6).toFixed(1) + ' MB' : Math.ceil(buf.byteLength / 1e3) + ' KB'}).`);
}
async function downloadCSV() {
  if (!S.years.length) return;
  const sql = buildSQL();
  $('#btn-csv').disabled = true;
  try {
    await ensureFiles(neededFiles(), setStatus, setProgress);
    setBusy(true);
    let n = lastRun?.sql === sql ? lastRun.outRows : null;
    if (n == null) { setStatus('Counting rows…'); n = (await q(`SELECT COUNT(*) AS n FROM (${sql})`))[0].n; }
    if (n > 1_500_000 && !confirm(`This CSV will have ${fmtInt(n)} rows and may be several hundred MB. Your browser must hold it in memory. Continue?`)) { setStatus(''); return; }
    await exportCSV(sql, fileStem() + '.csv', setStatus);
  } catch (e) { console.error(e); setStatus('Export failed: ' + e.message, true); }
  finally { $('#btn-csv').disabled = false; setBusy(false); }
}
function downloadCodebook() {
  const sql = buildSQL();
  const names = S.mode === 'agg'
    ? [...groupableFor(S.ds).filter(g => S.groupBy.includes(g)), 'sample_rows', ...(S.ds === 'factory' ? ['est_factories'] : []), ...measurable(S.ds).filter(c => S.measures.includes(c.name)).map(c => c.name)]
    : allCols(S.ds).filter(c => S.cols.includes(c.name)).map(c => c.name);
  const lines = [];
  for (const n of names) {
    const c = colSpec(S.ds, n);
    lines.push(`${n.padEnd(30)} ${c ? c.desc : LABEL_DESC[n] ?? ''}${S.mode === 'agg' && c?.type === 'num' ? (S.weighted ? ' [weighted sum]' : ' [sum]') : ''}`);
    const ld = S.labels && c && c.type !== 'num' && labelDim(S.ds, n);
    if (ld) lines.push(`${ld[3].padEnd(30)} ${LABEL_DESC[ld[3]] ?? ''}`);
  }
  const txt = `ASI Explorer: codebook for ${fileStem()}.csv
Generated ${new Date().toISOString().slice(0, 10)} from ${location.href.split('#')[0]}
Source: Annual Survey of Industries (MoSPI), unit-level data 2015-16 to 2023-24, harmonised.

WHAT THIS FILE CONTAINS
${$('#summary').textContent}

COLUMNS
${lines.join('\n')}

NOTES
- (year_id, dsl) identifies a factory-year. dsl is NOT stable across years.
- year_id is the ending year of the fiscal year (2024 = 2023-24).
- Money values are in rupees as reported. Empty = not reported / not collected that year.
- Use the multiplier (sampling weight) for all-India estimates.
- Line-item blocks contain subtotal rows; do not add them to their components.

SQL (DuckDB; tables as in the SQL console)
${sql}

Link to reproduce this selection:
${shareLink()}
`;
  saveBlob(new Blob([txt], { type: 'text/plain' }), fileStem() + '_codebook.txt');
}

// --------------------------------------------------------------- share state
const STATE_KEYS = ['ds', 'years', 'states', 'statuses', 'sectors', 'orgs', 'schemes', 'nicLevel', 'nics', 'cats', 'items', 'cols', 'measures', 'mode', 'groupBy', 'weighted', 'labels'];
const encodeState = () => 'q=' + btoa(unescape(encodeURIComponent(JSON.stringify(Object.fromEntries(STATE_KEYS.map(k => [k, S[k]]))))));
const shareLink = () => location.href.split('#')[0] + '#' + encodeState();
function restoreState() {
  const m = location.hash.match(/q=([^&]+)/);
  if (!m) return false;
  try {
    const o = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    if (!DATASETS[o.ds]) return false;
    for (const k of STATE_KEYS) if (o[k] !== undefined) S[k] = o[k];
    return true;
  } catch { return false; }
}

// --------------------------------------------------------------- SQL console
const EXAMPLES = [
  ['Records per survey year', `SELECT y.fiscal_year,
       COUNT(*) AS factories_surveyed,
       COUNT(*) FILTER (WHERE status_code = 1) AS operational
FROM factory f JOIN dim_year y USING (year_id)
GROUP BY 1 ORDER BY 1;`],
  ['Top 10 states by GVA, 2023-24 (manufacturing, Rs crore)', `SELECT s.state_name,
       ROUND(SUM(multiplier * gva) / 1e7) AS gva_crore,
       ROUND(SUM(multiplier * persons_engaged)) AS persons_engaged
FROM factory f JOIN dim_state s USING (state_code)
WHERE year_id = 2024 AND status_code = 1 AND f.section_code = 'C'
GROUP BY 1 ORDER BY 2 DESC LIMIT 10;`],
  ['Employment trend in selected industries', `SELECT division_code, d.division_desc, y.fiscal_year,
       ROUND(SUM(multiplier * persons_engaged)) AS persons_engaged
FROM factory f
JOIN dim_nic_division d USING (division_code)
JOIN dim_year y USING (year_id)
WHERE status_code = 1 AND division_code IN ('10','13','14','20','21','24','29')
GROUP BY ALL ORDER BY 1, 3;`],
  ['Labour productivity by industry, 2023-24', `SELECT division_code, d.division_desc,
       ROUND(SUM(multiplier * gva) / NULLIF(SUM(multiplier * persons_engaged), 0)) AS gva_per_person_rs
FROM factory f JOIN dim_nic_division d USING (division_code)
WHERE year_id = 2024 AND status_code = 1 AND f.section_code = 'C'
GROUP BY ALL ORDER BY 3 DESC;`],
  ['Female share of direct workers by state, 2023-24', `SELECT s.state_name,
       ROUND(100 * SUM(multiplier * female_workers) / NULLIF(SUM(multiplier * workers), 0), 1) AS female_pct
FROM factory f JOIN dim_state s USING (state_code)
WHERE year_id = 2024 AND status_code = 1
GROUP BY 1 ORDER BY 2 DESC;`],
  ['Top products by ex-factory value, 2023-24 (Rs crore)', `SELECT p.item_code, np.product_desc,
       ROUND(SUM(f.multiplier * p.ex_factory_value) / 1e7) AS value_crore
FROM products p
JOIN factory f ON f.year_id = p.year_id AND f.dsl = p.dsl
LEFT JOIN dim_npcms_product np ON np.npcms_code = p.item_code
WHERE p.year_id = 2024 AND p.line_no NOT IN (11, 12)
GROUP BY ALL ORDER BY 3 DESC LIMIT 15;`],
  ['Import dependence by industry, 2023-24', `SELECT division_code, d.division_desc,
       ROUND(100 * SUM(multiplier * imported_inputs)
             / NULLIF(SUM(multiplier * (COALESCE(imported_inputs,0) + COALESCE(domestic_inputs,0))), 0), 1) AS import_share_pct
FROM factory f JOIN dim_nic_division d USING (division_code)
WHERE year_id = 2024 AND status_code = 1 AND f.section_code = 'C'
GROUP BY ALL ORDER BY 3 DESC;`],
  ['Fixed capital per worker, rural vs urban', `SELECT y.fiscal_year, s.sector_name,
       ROUND(SUM(multiplier * fixed_capital) / NULLIF(SUM(multiplier * workers), 0)) AS fixed_capital_per_worker
FROM factory f JOIN dim_year y USING (year_id) JOIN dim_sector s USING (sector_code)
WHERE status_code = 1
GROUP BY ALL ORDER BY 1, 2;`],
  ['Electricity purchased by state, 2023-24 (block H line 16)', `SELECT s.state_name,
       ROUND(SUM(f.multiplier * h.purchase_value) / 1e7) AS electricity_rs_crore
FROM domestic_inputs h
JOIN factory f ON f.year_id = h.year_id AND f.dsl = h.dsl
JOIN dim_state s ON s.state_code = f.state_code
WHERE h.year_id = 2024 AND h.line_no = 16 AND f.status_code = 1
GROUP BY 1 ORDER BY 2 DESC;`],
];
async function buildSqlTab() {
  const cols = await q(`SELECT table_name, column_name, data_type FROM information_schema.columns ORDER BY table_name, ordinal_position`);
  const by = {};
  for (const c of cols) (by[c.table_name] ??= []).push(`${c.column_name} <span>${c.data_type.toLowerCase()}</span>`);
  for (const t of Object.keys(DATASETS))   // fact views exist only after first use, so list them from the dictionary
    by[t] = (t === 'factory' ? FACTORY_GROUPS.flatMap(g => g.cols) : [ALL_FACTORY_COLS.year_id, ALL_FACTORY_COLS.dsl, ...LINE_GROUPS[t]]).map(c => c.name);
  const order = [...Object.keys(DATASETS), ...Object.keys(by).filter(t => !DATASETS[t]).sort()];
  $('#schema-list').innerHTML = order.filter(t => by[t]).map(t => `<details><summary>${t}${DATASETS[t] ? ` <span class="hint">(${DATASETS[t].title}, ${fmtCompact(Object.values(META.counts[t]).reduce((a, b) => a + b, 0))} rows)</span>` : ''}</summary><div>${by[t].join('<br>')}</div></details>`).join('');
}
function initSqlTab() {
  $('#examples').innerHTML = EXAMPLES.map(([t], i) => `<button class="example" data-i="${i}">${esc(t)}</button>`).join('');
  $('#examples').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { $('#sql-editor').value = EXAMPLES[b.dataset.i][1]; runSql(); } };
  $('#sql-editor').value = EXAMPLES[1][1];
  $('#sql-editor').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runSql(); } };
  $('#sql-run').onclick = runSql;
  $('#sql-csv').onclick = async () => {
    const sql = $('#sql-editor').value.trim().replace(/;\s*$/, '');
    try { await ensureFiles(filesForSql(sql), m => ($('#sql-status').textContent = m)); await exportCSV(sql, 'asi_query.csv', m => ($('#sql-status').textContent = m)); }
    catch (e) { $('#sql-status').textContent = 'Export failed: ' + e.message; }
  };
}
async function runSql() {
  const sql = $('#sql-editor').value.trim().replace(/;\s*$/, '');
  if (!sql || !conn) return;
  const st = $('#sql-status'); st.className = 'status'; st.textContent = 'Running…';
  const t0 = performance.now();
  try {
    await ensureFiles(filesForSql(sql), m => (st.textContent = m));
    st.textContent = 'Running…';
    const res = await conn.query(sql);
    const rows = res.toArray().slice(0, 1000).map(r => { const o = r.toJSON(); for (const k in o) o[k] = toNum(o[k]); return o; });
    renderTable($('#sql-result'), rows, false);
    st.textContent = `${fmtInt(res.numRows)} rows${res.numRows > 1000 ? ' (showing the first 1,000; use Download CSV for all)' : ''} · ${((performance.now() - t0) / 1000).toFixed(1)} s`;
  } catch (e) { st.className = 'status err'; st.textContent = e.message; }
}

// --------------------------------------------------------------- dictionary
function buildDictionary() {
  const codeTable = (title, rows) => `<section class="dict-sec"><h3>${esc(title)}</h3><table class="plain">${rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}${r[2] === 1 ? ' <i>(total)</i>' : ''}</td></tr>`).join('')}</table></section>`;
  let h = '';
  for (const [k, d] of Object.entries(DATASETS)) {
    const cols = k === 'factory' ? FACTORY_GROUPS.flatMap(g => g.cols) : [ALL_FACTORY_COLS.year_id, ALL_FACTORY_COLS.dsl, ...LINE_GROUPS[k]];
    h += `<section class="dict-sec"><h3>${d.title} <span class="hint">(table <code>${k}</code> · block ${d.block} · ${d.grain})</span></h3>
      <table class="plain">${cols.map(c => `<tr><td>${c.name}</td><td>${esc(c.desc)}</td></tr>`).join('')}</table></section>`;
  }
  const D = META.dims;
  h += codeTable('States / UTs (state_code)', [...D.state].sort((a, b) => a[0] - b[0]));
  h += codeTable('Unit status (status_code)', D.status);
  h += codeTable('Type of organisation (org_type_code)', D.org_type);
  h += codeTable('Sector / scheme', [...D.sector.map(r => [`sector ${r[0]}`, r[1]]), ...D.scheme.map(r => [`scheme ${r[0]}`, r[1]])]);
  h += codeTable('NIC-2008 sections', D.section);
  h += codeTable('NIC-2008 divisions (2-digit)', D.division);
  h += codeTable('Fixed-asset types (block C)', D.asset_type);
  h += codeTable('Working-capital items (block D)', D.wc_item);
  h += codeTable('Employee categories (block E, harmonised)', D.emp_cat);
  h += codeTable('Domestic input lines (block H)', D.dom_line);
  h += codeTable('Imported input lines (block I)', D.imp_line);
  h += codeTable('Product lines (block J)', D.prod_line);
  $('#dict').innerHTML = h;
  $('#dict-q').oninput = e => {
    const f = e.target.value.toLowerCase();
    $$('#dict tr').forEach(tr => (tr.hidden = f && !tr.textContent.toLowerCase().includes(f)));
    $$('#dict .dict-sec').forEach(s => (s.hidden = f && !$$('tr', s).some(tr => !tr.hidden)));
  };
}

// --------------------------------------------------------------- tabs & tooltip
function showTab(name) {
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  $$('.tab-panel').forEach(p => { p.hidden = p.id !== `tab-${name}`; if (!p.hidden) replay(p, 'enter'); });
}
$$('.tabs button').forEach(b => (b.onclick = () => showTab(b.dataset.tab)));
const tt = $('#tooltip');
document.addEventListener('mouseover', e => {
  const t = e.target.closest('[data-tip]');
  if (!t || !t.dataset.tip) { tt.hidden = true; return; }
  tt.innerHTML = t.dataset.tip; tt.hidden = false;
});
document.addEventListener('mousemove', e => {
  if (tt.hidden) return;
  const x = Math.min(e.clientX + 14, innerWidth - tt.offsetWidth - 8), y = e.clientY + 16 + tt.offsetHeight > innerHeight ? e.clientY - tt.offsetHeight - 10 : e.clientY + 16;
  tt.style.left = x + 'px'; tt.style.top = y + 'px';
});

// --------------------------------------------------------------- boot
(async function main() {
  const status = $('#engine-status');
  try {
    META = await (await fetch(DATA + 'meta.json')).json();
  } catch (e) {
    status.className = 'engine error'; status.textContent = 'Could not load data/meta.json. Run export_web_data.py and serve the docs/ folder over HTTP.'; return;
  }
  const total = Object.values(META.counts).flatMap(o => Object.values(o)).reduce((a, b) => a + b, 0);
  $('#hdr-stats').textContent = `${fmtInt(Object.values(META.counts.factory).reduce((a, b) => a + b, 0))} factory-years · ${(total / 1e6).toFixed(1)} million rows · 9 survey rounds`;
  $('#about-built').textContent = `Data files exported on ${META.built}.`;
  resetState('factory');
  restoreState();
  buildBuilderUI();
  buildDictionary();
  initSqlTab();
  refreshAll();
  try {
    await initEngine();
    status.className = 'engine ready';
    $('#sql-run').disabled = false; $('#sql-csv').disabled = false;
    changed();
    buildSqlTab();
    runPreview();
  } catch (e) {
    console.error(e);
    status.className = 'engine error';
    status.textContent = 'The query engine failed to start: ' + e.message + '. Try a recent Chrome, Edge or Firefox.';
  }
})();
