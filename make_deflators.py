"""Build docs/data/deflators.json, the price indices the web explorer uses for constant-price values.

Source: Office of the Economic Adviser, DPIIT, Ministry of Commerce and Industry, Government of India.
Wholesale Price Index (base 2011-12 = 100), "Annual Average of Monthly Index (Financial Year 2012-13
Onwards)", file fin_year_index.xls from https://eaindustry.nic.in/download_data_1112.asp

Series written:
  wpi_all  All commodities
  wpi_mfg  III Manufactured products
  nic2     one index per NIC-2008 division: the WPI manufacturing sub-groups (A)-(V) map onto NIC
           divisions 10-32 one to one; NIC 19 (coke and refined petroleum) uses II(B) Mineral oils and
           NIC 35 (electricity) uses II(C) Electricity. Other divisions use Manufactured products.

Usage:  python make_deflators.py <path to fin_year_index.xls>      (needs xlrd)
"""
import json
import sys
from pathlib import Path

import xlrd

SRC = Path(sys.argv[1])
OUT = Path(__file__).parent / 'docs' / 'data' / 'deflators.json'
YEARS = range(2016, 2025)          # ASI year_id 2016 = 2015-16 ... 2024 = 2023-24

WPI_FOR_NIC = {
    '10': '1301000000', '11': '1302000000', '12': '1303000000', '13': '1304000000', '14': '1305000000',
    '15': '1306000000', '16': '1307000000', '17': '1308000000', '18': '1309000000', '19': '1202000000',
    '20': '1310000000', '21': '1311000000', '22': '1312000000', '23': '1313000000', '24': '1314000000',
    '25': '1315000000', '26': '1316000000', '27': '1317000000', '28': '1318000000', '29': '1319000000',
    '30': '1320000000', '31': '1321000000', '32': '1322000000', '35': '1203000000',
}

sh = xlrd.open_workbook(SRC).sheet_by_index(0)
head = sh.row_values(0)
col = {y: head.index(f'INDEX{y - 1}{y}') for y in YEARS}           # INDEX20152016 -> year_id 2016
rows = {str(sh.cell_value(r, 1)).strip(): sh.row_values(r) for r in range(1, sh.nrows)}
names = {str(sh.cell_value(r, 1)).strip(): str(sh.cell_value(r, 0)).strip() for r in range(1, sh.nrows)}


def series(code):
    return {str(y): round(float(rows[code][col[y]]), 2) for y in YEARS}


out = {
    'source': 'Wholesale Price Index (base 2011-12 = 100), annual average of monthly index by financial year. '
              'Office of the Economic Adviser, DPIIT, Ministry of Commerce and Industry, Government of India '
              '(eaindustry.nic.in, fin_year_index.xls).',
    'years': [str(y) for y in YEARS],
    'wpi_all': series('1000000000'),
    'wpi_mfg': series('1300000000'),
    'nic2': {nic: series(code) for nic, code in WPI_FOR_NIC.items()},
    'nic2_names': {nic: names[code] for nic, code in WPI_FOR_NIC.items()},
}
OUT.write_text(json.dumps(out, indent=1), encoding='utf-8')
print(f'{OUT}: {len(out["nic2"])} industry series, years {out["years"][0]}-{out["years"][-1]}')
print('All commodities', out['wpi_all'])
print('Manufactured   ', out['wpi_mfg'])
