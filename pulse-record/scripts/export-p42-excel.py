#!/usr/bin/env python3
"""把「讲义 2026-10·p42 依脉用方表」（28 行）导出成 Excel。

口径（与网站 ③ 的 p42 索引表一致，2026-12-05）：
  · 剂量**只给同和堂版（克）**的组成 —— 比例制那一套不在这张表里
  · 不显示「科中（科学中药）」
  · 招式名照录原文，不改写

输入：src/content/formula-reference.json（28 行）＋ doses.json（克）
输出：exports/p42依脉用方表-<日期>.xlsx
"""
import json
import os
import datetime as dt

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill, Border, Side
from openpyxl.utils import get_column_letter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(ROOT, 'src', 'content')

ref = json.load(open(os.path.join(CONTENT, 'formula-reference.json'), encoding='utf-8'))['rows']
doses = {d['id']: d for d in json.load(open(os.path.join(CONTENT, 'doses.json'), encoding='utf-8'))['doses']}

HEAD = ['#', '处方', '讲义原表用字', '对应脉象及加减', '配伍与剂量（同和堂版 · 克）', '剂量出处']
WIDTH = [6, 18, 16, 46, 72, 26]

# 规范名（可能与讲义原表用字不同，如「六味地黄丸」→「六味桂」）：以 formulas.json 为准，
# 这样这张表与页面上 ③ 的 p42 索引说的是同一个名字
_canon = {f['p42No']: f['name'] for f in json.load(open(os.path.join(CONTENT, 'formulas.json'), encoding='utf-8'))['formulas'] if f.get('p42No')}

wb = Workbook()
ws = wb.active
ws.title = 'p42 依脉用方表'

thin = Side(style='thin', color='000000')
border = Border(left=thin, right=thin, top=thin, bottom=thin)
head_fill = PatternFill('solid', fgColor='FFC000')

for c, h in enumerate(HEAD, 1):
    cell = ws.cell(row=1, column=c, value=h)
    cell.font = Font(bold=True, size=11)
    cell.fill = head_fill
    cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    cell.border = border
    ws.column_dimensions[get_column_letter(c)].width = WIDTH[c - 1]
ws.freeze_panes = 'A2'

for i, r in enumerate(ref, 2):
    than = doses.get(r.get('doseId') or '')
    comp = than['composition'] if than else ''
    page = f"同和堂版 p{than['page']}" if than else ''
    canon = _canon.get(r['no'], r['name'])
    vals = [
        r['no'],
        canon,
        r['name'] if r['name'] != canon else '',
        r['indication'] or r.get('pulse', ''),
        comp or '同和堂版未载',
        page,
    ]
    for c, v in enumerate(vals, 1):
        cell = ws.cell(row=i, column=c, value=v)
        cell.border = border
        cell.alignment = Alignment(vertical='top', wrap_text=(c in (4, 5)))
        if c == 1:
            cell.alignment = Alignment(horizontal='center', vertical='top')

ws.row_dimensions[1].height = 30
ws.auto_filter.ref = f'A1:F{len(ref) + 1}'

out_dir = os.path.join(ROOT, 'exports')
os.makedirs(out_dir, exist_ok=True)
stamp = dt.date.today().strftime('%Y%m%d')
out = os.path.join(out_dir, f'p42依脉用方表-{stamp}.xlsx')
wb.save(out)
print(f'saved {out} 行数 {len(ref)}')
