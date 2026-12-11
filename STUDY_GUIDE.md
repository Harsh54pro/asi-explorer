# ASI SQL Database: Study Guide for the Interview

Reading time: about 60–90 minutes. Read it top to bottom once. Then spend 20 minutes running the
queries in Part 6 yourself (DB Browser for SQLite → open `asi_relational.db` → "Execute SQL" tab).

| Time | Part |
|---|---|
| 5 min | Part 0: the 60-second pitch (memorise it) |
| 10 min | Part 1: the big picture and the order things run in |
| 30 min | Part 2: the 6 build steps, each with the SQL concept behind it |
| 10 min | Part 3: the data problems I found and fixed (your best interview story) |
| 15 min | Part 4: SQL concept cheat-sheet |
| 15 min | Part 5: likely interview questions and answers |
| 20 min | Part 6: run these queries yourself |

---

## Part 0: The 60-second pitch

> "The Annual Survey of Industries publishes unit-level data every year as separate CSV files, one per
> schedule block, A to J. Block A identifies the factory: its industry code, state and sampling weight.
> Blocks B to J hold its details: fixed assets, working capital, employment, expenses, inputs and products.
>
> I consolidated nine years of it (2015-16 to 2023-24) into one relational SQL database: about 600,000
> factory-year records and 26 million rows. I designed a star schema with 10 fact tables (one per block)
> and 18 dimension tables for the code lists. That includes the full NIC-2008 industry hierarchy, from
> 5-digit subclass up to section.
>
> The main work was harmonisation. Year codes were inconsistent, NIC codes had lost their leading zeros,
> the NIC master had a typo, and in 2023-24 the employment block changed its row numbering, so I built a
> crosswalk table. I validated everything with foreign-key checks and row-count reconciliation, then
> checked that the weighted all-India totals match published ASI figures. On top of that I built SQL
> views that give state × industry × year estimates of employment, output and GVA."

---

## Part 1: The big picture

### What is in the folder

```
sql_database/
├── schema.sql          ← blueprint: CREATE TABLE statements (structure only, no data)
├── views.sql           ← saved queries: CREATE VIEW statements (analysis layer)
├── build_database.py   ← the ETL program that runs everything, in order
├── queries.sql         ← example analysis questions
├── asi_relational.db   ← the output: the actual database file
└── build_log.txt       ← proof the checks passed
```

### Which one comes first?

**You only run one command:**

```powershell
python sql_database/build_database.py
```

`build_database.py` is the conductor. It calls the other files in this order:

```
 1. schema.sql          → create empty tables (structure)
 2. load lookups        → fill the dimension tables (states, NIC codes, ...)
 3. load facts          → read 90 CSVs, clean them, insert 26M rows
 4. create indexes      → make lookups fast
 5. views.sql           → create the analysis views
 6. integrity checks    → prove the data is correct
```

**Why this order?**
- Tables must exist before you can insert into them, so the schema comes first.
- Lookups load before facts because a fact row (a factory) points to a lookup row (its state).
  The thing being pointed to should exist first.
- Indexes go in *after* the bulk load. Inserting into an indexed table is slower, because every
  insert also updates the index. Building the index once at the end is faster.
- Views come after the tables, because a view is just a saved query over tables.
- Checks run last, because you check the finished product.

> Analogy: schema = building the empty shelves with labels, lookups = printing the label dictionary,
> load = putting the products on the shelves, indexes = the catalogue at the front desk,
> views = ready-made reports, checks = the stock audit.

### What ETL means (you will be asked)

**E**xtract (read the raw CSVs) → **T**ransform (clean and harmonise) → **L**oad (insert into the database).
`build_database.py` is an ETL pipeline.

---

## Part 2: The 6 build steps and the SQL concepts behind them

### Step 1: Schema (`schema.sql`): tables, keys and constraints

A **table** is like an Excel sheet with fixed column names and fixed data types.

```sql
CREATE TABLE dim_state (
    state_code INTEGER PRIMARY KEY,
    state_name TEXT    NOT NULL
);
```

| Concept | Meaning | Where it is used |
|---|---|---|
| **Data type** | What a column can hold: `INTEGER`, `REAL` (decimal), `TEXT` | Money is `REAL`, codes are `INTEGER`/`TEXT` |
| **PRIMARY KEY (PK)** | Uniquely identifies each row; no duplicates, no NULL | `state_code` in `dim_state` |
| **Composite PK** | A PK made of 2+ columns | `fact_factory`: `(year_id, dsl)`, because DSL repeats across years |
| **FOREIGN KEY (FK)** | A column that must match a PK in another table | `fact_factory.state_code → dim_state.state_code` |
| **NOT NULL** | The value is mandatory | Descriptions in lookups |
| **UNIQUE** | No duplicates, but not the PK | `dim_year.fiscal_year` |

**Why NIC codes are `TEXT`, not `INTEGER`:** `01111` stored as an integer becomes `1111`, which loses the
leading zero. Codes are labels, not numbers. You never add two NIC codes together. (This was one of the
real bugs in the raw data.)

**The key of the whole database.** One factory in one year = `(year_id, dsl)`.

```sql
CREATE TABLE fact_factory (
    year_id INTEGER NOT NULL REFERENCES dim_year(year_id),
    dsl     INTEGER NOT NULL,
    nic5_code  TEXT REFERENCES dim_nic_subclass(nic5_code),
    state_code INTEGER REFERENCES dim_state(state_code),
    ...
    multiplier REAL,                -- sampling weight
    PRIMARY KEY (year_id, dsl)
);

CREATE TABLE fact_employment (
    year_id INTEGER NOT NULL,
    dsl     INTEGER NOT NULL,
    emp_cat_code INTEGER NOT NULL REFERENCES dim_employee_category(emp_cat_code),
    ...
    PRIMARY KEY (year_id, dsl, emp_cat_code),                       -- one row per category
    FOREIGN KEY (year_id, dsl) REFERENCES fact_factory(year_id, dsl) -- composite FK
);
```

#### Design concept 1: fact vs dimension (star schema)

- **Fact tables** hold measurements (numbers) about events: wages paid, value of output. They are big
  (millions of rows). Prefix: `fact_`.
- **Dimension tables** hold descriptions used to filter and group: state names, industry names. They are
  small. Prefix: `dim_`.
- A **star schema** puts the facts in the centre with the dimensions around them. Because the NIC
  dimension is split into a hierarchy (subclass → class → group → division → section), this design is
  technically a **snowflake schema** (a star whose dimensions are normalised further).

#### Design concept 2: grain

**Grain = what one row represents.** Always say it in interviews.
- `fact_factory`, `fact_particulars`, `fact_expenses`, `fact_other_receipts`: one row per factory-year.
- `fact_employment`: one row per factory-year *per employee category*.
- `fact_products`: one row per factory-year *per product line*.

#### Design concept 3: normalisation (why not one giant table?)

| Normal form | Rule (in plain words) | How it applies here |
|---|---|---|
| **1NF** | One value per cell, no repeating column groups | Products are rows (`line_no`), not columns `product1, product2, …` |
| **2NF** | Every non-key column depends on the *whole* key | State lives in `fact_factory` (key `year,dsl`), not in `fact_products` (key `year,dsl,line`) |
| **3NF** | No column depends on another non-key column | State *name* is in `dim_state`, not repeated 600k times in `fact_factory` |

Benefits: no duplicated text, one place to fix a description, and smaller storage.
Cost: you need JOINs to read it. The views hide those joins from the analyst.

#### Relationship types

- **1 : 1**: `fact_factory` ↔ `fact_particulars` (block B). One B row per factory.
- **1 : many**: `fact_factory` → `fact_products`. One factory has many product rows.
- **many : 1**: `fact_factory` → `dim_state`. Many factories are in one state.

---

### Step 2: Load the lookup / dimension tables

```sql
INSERT INTO dim_state VALUES (1, 'Jammu & Kashmir');
```

In Python, `executemany` sends thousands of these at once.

Three ideas to explain here:

**(a) The NIC hierarchy.** The NIC Excel file is one flat list mixing 2-, 3-, 4- and 5-digit codes.
I split it by code length into 5 tables that chain together with FKs:

```
dim_nic_section (C = Manufacturing)
   └─ dim_nic_division  (10 = food products)        section_code FK
        └─ dim_nic_group   (107)                    division_code FK
             └─ dim_nic_class   (1072 = sugar)      group_code FK
                  └─ dim_nic_subclass (10721)       class_code FK
```

The parent of a code is just its prefix: `'10721'[:4] = '1072'`. The sections (A–U) were not in the file,
so I added them from the NIC-2008 standard (divisions 10–33 = C Manufacturing, and so on).
This lets you analyse at any level, e.g. "employment by 2-digit industry".

**(b) Fixing gaps in lookups.**
- Ladakh (state 37) appears in the data but not in `State_code.csv`, so I added it.
- NIC `20120` appears in the data but not in the master, so I added it under class `2012`
  with a flag `in_nic2008_master = 0`. That keeps it visible and auditable.

**(c) The crosswalk table** (`map_employee_category`). It maps old codes to new codes, by year range.
It is explained in Part 3.

---

### Step 3: Load the fact tables (the ETL core)

For each block (A…J) and each year (9), the script:
1. **Extracts**: reads the CSV with DuckDB, a fast in-process SQL engine that can query CSV files directly.
2. **Transforms**: cleans each column with SQL expressions.
3. **Loads**: inserts in batches of 200,000 rows into SQLite.

So the script makes 10 blocks × 9 years = 90 file loads.

**The transformation SQL functions (know each one):**

| Function | What it does | Why it is needed |
|---|---|---|
| `TRIM(x)` | Removes spaces | `' 123 '` → `'123'` |
| `NULLIF(x, '')` | Returns NULL if x equals `''` | An empty cell means "not collected", not 0 |
| `TRY_CAST(x AS DOUBLE)` | Converts to a number; returns NULL instead of crashing on bad text | Robust loading |
| `LPAD(x, 5, '0')` | Left-pads with zeros to length 5 | `1111` → `01111` (NIC fix) |
| `CASE WHEN … THEN … ELSE … END` | if/else inside SQL | Year fix, month fix, crosswalk |

Real examples from the script:

```sql
-- NIC harmonisation
LPAD(CAST(TRY_CAST(NIC_5_digit_code AS BIGINT) AS VARCHAR), 5, '0')

-- Accounting month: '3' stays 3, '32024' (month 3 + year 2024) becomes 3
CASE WHEN v > 9999 THEN v // 10000 ELSE v END

-- Employment crosswalk for years before 2023-24
CASE WHEN code = 3 THEN 4 WHEN code = 4 THEN 5 ... END
```

**NULL vs 0, a key data-quality point.** "Inward transport cost" was not asked before 2019-20.
Storing 0 would say "the factory spent nothing", which is a lie. NULL says "unknown / not collected".
`AVG()` ignores NULLs but counts zeros, so the wrong choice would distort the averages.

**Performance settings (if asked "how did you load 26M rows in 2.5 minutes?"):**
- Batch inserts (`executemany`, 200k rows at a time) instead of one-by-one.
- One **transaction** per file (`commit()` after each file), not one per row.
- FK checking switched off during the load and verified once at the end.
- Indexes created after the load (see Step 4).

---

### Step 4: Indexes

```sql
CREATE INDEX ix_factory_nic   ON fact_factory(nic5_code);
CREATE INDEX ix_factory_state ON fact_factory(state_code, year_id);
```

- An **index** is like the index at the back of a book. Instead of reading every row (a **full table
  scan**), the database jumps straight to the matching rows. Internally it is a **B-tree** (a sorted tree).
- A primary key gets an index automatically. That's why joins on `(year_id, dsl)` are already fast.
- I indexed the columns used most in `WHERE` / `JOIN` / `GROUP BY`: industry, state and item code.
- **Trade-off:** indexes speed up reads but slow down writes and use disk space. Don't index everything.
- `ANALYZE` collects statistics so the **query planner** can choose the best index.

---

### Step 5: Views (`views.sql`)

A **view** is a saved query that behaves like a virtual table. It stores no data. It re-runs each time
you query it.

| | Table | View | Materialised view |
|---|---|---|---|
| Stores data? | Yes | No (just the query) | Yes (a cached result) |
| Always up to date? | n/a | Yes | Only after a refresh |
| Speed | Fast | Same as the underlying query | Fast |

(SQLite has no materialised views. PostgreSQL does.)

**The 3 views form layers:**

```
fact tables + dim tables
        │
        ├── v_factory_profile      every code decoded into text (JOINs)
        ├── v_factory_kpi          one row per factory-year with KPIs (CTEs + pivot)
        │        │
        │        └── v_state_industry_year   weighted totals (GROUP BY)
```

#### Concept: JOINs (used in `v_factory_profile`)

```sql
SELECT f.year_id, f.dsl, s.state_name, n5.nic5_desc
FROM fact_factory f
JOIN      dim_year  y  ON y.year_id = f.year_id          -- INNER JOIN
LEFT JOIN dim_state s  ON s.state_code = f.state_code    -- LEFT JOIN
LEFT JOIN dim_nic_subclass n5 ON n5.nic5_code = f.nic5_code
...
```

| Join | Returns |
|---|---|
| `INNER JOIN` | Only rows with a match in **both** tables |
| `LEFT JOIN` | **All** rows from the left table; NULLs where the right side has no match |
| `RIGHT JOIN` | Mirror of LEFT |
| `FULL OUTER JOIN` | All rows from both sides |
| Self join | A table joined to itself (used in query 6 to compare 2019-20 with 2021-22) |

**Why LEFT JOIN here:** if a factory had a missing state code, an INNER JOIN would silently **drop the
factory**. LEFT JOIN keeps it, with a NULL state name. This is a safe default for analysis.

`f`, `s`, `n5` are **aliases** (short names for tables).

#### Concept: CTE + conditional aggregation / pivot (used in `v_factory_kpi`)

Employment is stored "long" (one row per category). For KPIs we need it "wide" (one row per factory).
That is a **pivot**, done with `CASE` inside an aggregate:

```sql
WITH emp AS (                                    -- CTE = a named temporary result
    SELECT year_id, dsl,
           MAX(CASE WHEN emp_cat_code = 6  THEN avg_persons_worked END) AS workers,
           MAX(CASE WHEN emp_cat_code = 10 THEN avg_persons_worked END) AS persons_engaged,
           MAX(CASE WHEN emp_cat_code = 2  THEN avg_persons_worked END) AS female_workers
    FROM fact_employment
    GROUP BY year_id, dsl
)
SELECT ... FROM fact_factory f LEFT JOIN emp e ON e.year_id = f.year_id AND e.dsl = f.dsl
```

- **CTE (`WITH … AS`)**: breaks a large query into readable named steps. It works like a temporary view
  that exists only inside this query.
- `CASE WHEN code = 6 THEN value END` gives the value on the row for category 6 and NULL on the others.
  `MAX()` then ignores the NULLs and picks the one real value. That is the classic SQL pivot trick.

**`COALESCE(a, b, 0)`** returns the first non-NULL value. It is used so that NULL + number doesn't
become NULL:

```sql
COALESCE(pr.products_ex_factory, 0) + COALESCE(g.electricity_sold, 0) + ...   AS total_output
```

(In SQL, `5 + NULL = NULL`. Forgetting this is a classic bug.)

**The KPIs (ASI concepts, simplified):**
- Total output = ex-factory value of products (block J total) + other receipts (block G).
- Total input = domestic inputs (H total) + imported inputs (I total) + operating expenses (F).
- **GVA (Gross Value Added) = output − input.** It measures the value the factory itself created.
- Fixed capital = net closing value of total fixed assets (block C, row 10).

#### Concept: GROUP BY + aggregation + weights (used in `v_state_industry_year`)

```sql
SELECT k.year_id, s.state_name, n3.division_code,
       COUNT(*)                                        AS sample_factories,
       ROUND(SUM(k.multiplier), 0)                     AS est_factories,
       ROUND(SUM(k.multiplier * k.persons_engaged), 0) AS est_persons_engaged,
       ROUND(SUM(k.multiplier * (k.total_output - k.total_input)), 0) AS est_gva
FROM v_factory_kpi k
...
WHERE k.status_code = 1                    -- operational factories only
GROUP BY k.year_id, s.state_name, n3.division_code;
```

- `GROUP BY` collapses rows into one row per group. Aggregates (`SUM`, `COUNT`, `AVG`, `MIN`, `MAX`)
  summarise each group.
- **Why multiply by `multiplier`:** ASI is a *sample* survey. Big factories are fully counted
  (census, weight ≈ 1), while small ones are sampled. One sampled factory with weight 5 stands for
  5 similar factories. **Weighted sum = estimate for the whole population.** `COUNT(*)` is the
  number in the sample; `SUM(multiplier)` is the estimated real number.

---

### Step 6: Integrity checks: how I proved it is correct

1. **Row-count reconciliation:** for every block and year, rows in the database = rows in the CSV.
   All 90 file loads matched, so nothing was lost or duplicated.
2. **Referential integrity:** `PRAGMA foreign_key_check` returned **0 violations**. Every B–J row has a
   parent factory in block A, and every code exists in its lookup.
3. **Coverage:** 100% of NIC codes map to the hierarchy, and 100% of product codes map to the
   NPCMS product list.
4. **Benchmarking:** weighted all-India totals were compared with published ASI aggregates.
   2023-24: ~1.95 crore persons engaged, ~₹45.7 lakh crore fixed capital. This step is what caught
   the employment bug (Part 3).

---

## Part 3: The data problems I found and fixed (your best story)

Interviewers love "tell me about a data quality problem you solved". Use the **STAR** format:
Situation, Task, Action, Result.

**Story: the employment block changed format.**
- *Situation:* after loading, total workers came out at ~15 lakh for 2015-16 to 2022-23 but 155 lakh for
  2023-24, a 10× jump in one year, which is impossible.
- *Task:* find out whether the data or my pipeline was wrong.
- *Action:* I noticed employee category 10 existed only in 2023-24. I tested the subtotal identities
  with SQL: in old years, row 3 = row 1 + row 2 and row 9 = rows 5+6+7+8 for **100%** of factories.
  So the old schedule had 9 rows and 2023-24 inserted a new "children/adolescents" row at position 3,
  shifting every later code by one. I built a **crosswalk table** (`map_employee_category`) mapping old
  codes to new ones, kept the raw code in `emp_cat_raw` for audit, and stored the harmonised code.
- *Result:* employment became a smooth series (142 → 195 lakh persons engaged). It matches
  ASI's published totals.

**Other fixes (one line each):**

| Problem | Fix |
|---|---|
| Year written as `2016` in one file and `17`…`24` in others | One `year_id` + `dim_year` table |
| 6,947 NIC codes lost their leading zero | `LPAD` to 5 digits, raw kept in `nic5_raw` |
| NIC master typo `20313` (no parent class) | Corrected to `20213`; 74 factory-years recovered |
| Lookup sheets for fixed assets / working capital didn't match the data | Found which rows are totals of which (e.g. row 10 = 1+8+9) and rebuilt the descriptions |
| Fields not collected in early years | NULL instead of 0 |
| Ladakh missing from the state list | Added |

**The general technique to mention:** *"I validated code meanings with accounting identities: if a row
is a subtotal, it must equal the sum of its components. That let me verify lookup tables from the data
itself instead of trusting the documentation."*

---

## Part 4: SQL concept cheat-sheet

**Order a query is written vs the order it runs:**

```
Written:   SELECT → FROM → WHERE → GROUP BY → HAVING → ORDER BY → LIMIT
Executed:  FROM/JOIN → WHERE → GROUP BY → HAVING → SELECT → ORDER BY → LIMIT
```

That's why you can't use a SELECT alias inside WHERE: WHERE runs before SELECT.

| Concept | One-line answer |
|---|---|
| `WHERE` vs `HAVING` | WHERE filters rows *before* grouping; HAVING filters groups *after* (`HAVING SUM(x) > 100`) |
| `DISTINCT` | Removes duplicate rows from the result |
| `UNION` vs `UNION ALL` | UNION removes duplicates (slower); UNION ALL keeps all |
| Subquery | A query inside a query: `WHERE state_code IN (SELECT …)` |
| CTE | A named subquery with `WITH`, more readable, and can be reused within the query |
| `NULL` | "Unknown". `NULL = NULL` is not true; use `IS NULL`. Aggregates ignore NULLs, `COUNT(*)` counts rows |
| `COALESCE` | First non-NULL value |
| `NULLIF(a,b)` | NULL if a = b. Used as `x / NULLIF(y,0)` to avoid divide-by-zero |
| `CASE` | if/else in SQL |
| View | A saved query, no stored data |
| Index | B-tree for fast lookup; speeds reads, slows writes |
| Transaction | A group of statements that all succeed or all fail (`BEGIN … COMMIT / ROLLBACK`) |
| ACID | Atomicity, Consistency, Isolation, Durability: guarantees of transactions |
| PK vs FK | PK identifies a row in its own table; FK points to a PK in another table |
| Normalisation | Split data into tables to remove redundancy (1NF, 2NF, 3NF) |
| Denormalisation | Deliberately repeat data for faster reads (e.g. a flat reporting table) |
| OLTP vs OLAP | OLTP = many small transactions (banking app); OLAP = big analytical queries (**this project**) |
| Star vs snowflake | Star: facts + flat dimensions. Snowflake: dimensions normalised further (my NIC hierarchy) |

**Window functions.** Not used in the build, but very commonly asked. They calculate across rows *without*
collapsing them (GROUP BY collapses rows; a window function doesn't).

```sql
RANK()       OVER (PARTITION BY year ORDER BY gva DESC)   -- rank within each year
LAG(gva)     OVER (ORDER BY year)                          -- previous row's value (growth)
SUM(gva)     OVER (PARTITION BY year)                      -- group total shown on each row
ROW_NUMBER() OVER (...)                                    -- 1,2,3… no ties
```

`PARTITION BY` = "restart for each group"; `ORDER BY` inside OVER = the order used for ranking or LAG.
`RANK` gives ties the same number and skips (1,1,3); `DENSE_RANK` doesn't skip (1,1,2).

---

## Part 5: Likely interview questions, with answers

**Q: Why SQLite and not MySQL/PostgreSQL?**
A: It's a single portable file with no server and no setup, which is ideal for a research dataset
shared between analysts. The schema is plain SQL, so moving it to PostgreSQL only means changing a few
data types (INTEGER → BIGINT, REAL → NUMERIC). For many concurrent users I would use PostgreSQL.

**Q: What is the primary key of your main table and why?**
A: `(year_id, dsl)`, a composite key. DSL is a serial number that restarts every survey year, so DSL
alone is not unique across 9 years. Year + DSL is unique, and I verified there are zero duplicates.

**Q: Can you track the same factory over time?**
A: No, and I was careful not to claim that. DSL is assigned per year, so the database supports
cross-sectional analysis and aggregate trends by state and industry, not a factory panel. A panel would
need the confidential permanent factory ID.

**Q: What does "harmonising NIC classifications" mean?**
A: NIC is India's industry code (National Industrial Classification 2008). I made the codes
consistent: restored lost leading zeros, fixed a typo in the master, attached non-standard codes to
their parent class, and built the hierarchy from 5-digit up to section, so the data can be grouped at any
level.

**Q: How did you make sure no data was lost?**
A: Row-count reconciliation per file, foreign-key check with 0 violations, 100% code coverage, and
benchmarking totals against published ASI numbers.

**Q: Why are there so many tables? Wouldn't one table be easier?**
A: One table would either repeat the factory details on every product and employment row (redundancy,
update anomalies) or need hundreds of columns. Normalised tables avoid that, and the views give
analysts the convenience of one table.

**Q: What is the difference between INNER and LEFT JOIN? Which did you use?**
A: INNER keeps only matched rows; LEFT keeps every row from the left table. I used LEFT JOIN from
facts to dimensions so a factory is never silently dropped because of a missing code.

**Q: What is the multiplier?**
A: The sampling weight. ASI covers large factories completely and samples smaller ones, so each sampled
factory represents `multiplier` factories. Population estimates = `SUM(multiplier × value)`.

**Q: How did you handle missing values?**
A: Kept them as NULL, not 0, where a question wasn't asked in that year. In calculations I used
COALESCE where a missing component should count as 0, and NULLIF to avoid dividing by zero.

**Q: How would you make queries faster?**
A: Indexes on filter and join columns (already done for industry, state and item code), run ANALYZE,
avoid `SELECT *`, filter early, and for repeated heavy reports pre-compute a summary table
(the equivalent of a materialised view).

**Q: What was the hardest part?**
A: The employment schedule change (Part 3 story).

**Q: What would you improve next?**
A: Move it to PostgreSQL with materialised views, add a dashboard on top (Power BI/Streamlit),
deflate money values with CPI/WPI for real growth, and check the GVA definition fully against the
official ASI methodology.

---

## Part 6: Run these yourself (20 minutes)

Open `asi_relational.db` in DB Browser for SQLite → *Execute SQL*. Before running each query, predict the
result, then run it.

**1. Basic: count factories per year (GROUP BY, JOIN)**
```sql
SELECT y.fiscal_year, COUNT(*) AS factories
FROM fact_factory f JOIN dim_year y ON y.year_id = f.year_id
GROUP BY y.fiscal_year
ORDER BY y.fiscal_year;
```

**2. Filter + sort + limit: top 10 states by GVA in 2023-24 (manufacturing)**
```sql
SELECT state_name, ROUND(SUM(est_gva)/1e7, 0) AS gva_crore
FROM v_state_industry_year
WHERE fiscal_year = '2023-24' AND section_code = 'C'
GROUP BY state_name
ORDER BY gva_crore DESC
LIMIT 10;
```

**3. HAVING: industries with more than 10 lakh workers in 2023-24**
```sql
SELECT division_code, division_desc, SUM(est_persons_engaged) AS persons
FROM v_state_industry_year
WHERE fiscal_year = '2023-24'
GROUP BY division_code, division_desc
HAVING SUM(est_persons_engaged) > 1000000
ORDER BY persons DESC;
```

**4. Walk the NIC hierarchy (chain of JOINs)**
```sql
SELECT s.nic5_code, s.nic5_desc, c.class_desc, g.group_desc, d.division_desc, sec.section_desc
FROM dim_nic_subclass s
JOIN dim_nic_class    c   ON c.class_code = s.class_code
JOIN dim_nic_group    g   ON g.group_code = c.group_code
JOIN dim_nic_division d   ON d.division_code = g.division_code
JOIN dim_nic_section  sec ON sec.section_code = d.section_code
WHERE s.nic5_code = '10721';
```

**5. Window function, RANK: top 3 states by GVA in every year**
```sql
WITH state_year AS (
    SELECT fiscal_year, state_name, SUM(est_gva) AS gva
    FROM v_state_industry_year
    GROUP BY fiscal_year, state_name
)
SELECT * FROM (
    SELECT fiscal_year, state_name, ROUND(gva/1e7,0) AS gva_crore,
           RANK() OVER (PARTITION BY fiscal_year ORDER BY gva DESC) AS rnk
    FROM state_year
) WHERE rnk <= 3
ORDER BY fiscal_year, rnk;
```

**6. Window function, LAG: year-on-year growth in all-India GVA**
```sql
WITH yr AS (
    SELECT fiscal_year, SUM(est_gva) AS gva
    FROM v_state_industry_year GROUP BY fiscal_year
)
SELECT fiscal_year,
       ROUND(gva/1e12, 2) AS gva_lakh_crore,
       ROUND(100.0 * (gva - LAG(gva) OVER (ORDER BY fiscal_year))
             / LAG(gva) OVER (ORDER BY fiscal_year), 1) AS growth_pct
FROM yr ORDER BY fiscal_year;
```

**7. See the harmonisation: raw vs harmonised codes**
```sql
SELECT year_id, emp_cat_raw, emp_cat_code, COUNT(*)
FROM fact_employment WHERE year_id IN (2023, 2024)
GROUP BY year_id, emp_cat_raw, emp_cat_code
ORDER BY year_id, emp_cat_raw;

SELECT nic5_raw, nic5_code FROM fact_factory WHERE LENGTH(nic5_raw) < 5 LIMIT 5;
```

---

## Numbers to remember

| | |
|---|---|
| Years | 9 (2015-16 to 2023-24) |
| Factory-year records | 607,772 (~65–69k per year) |
| Total rows | 26.8 million |
| Tables | 10 fact + 18 dimension + 1 crosswalk + 3 views |
| Industries | 738 NIC 5-digit codes, 58 two-digit divisions |
| States/UTs | 37 |
| NIC codes repaired | 6,947 zero-padded + 1 master typo (74 records) |
| FK violations | 0 |
| Build time | ~2.5 minutes |
| 2023-24 check | ~1.95 crore persons engaged (matches published ASI) |
