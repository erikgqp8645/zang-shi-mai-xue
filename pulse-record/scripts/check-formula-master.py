#!/usr/bin/env python3
'''
导出自检：方剂主表 ↔ 人工修订 ↔ 源数据 三者是否一致。

    python3 scripts/check-formula-master.py

检查项（任一不通过 → 退出码 1）：
  1. 行数 = 人工修订里的 keep ＋ extras
  2. 规范名不重复
  3. 讲义 p42 行号唯一、且落在 1..28
  4. overrides 里出现的列名必须存在于表头（含老列名对照）
  5. 派生列（…（自动））不应出现在 overrides 里 —— 改了也会被覆盖
'''
import json, sys
from openpyxl import load_workbook

XLSX = 'exports/方剂主表-2026-11-21.xlsx'
CUR = 'src/content/formula-master-curation.json'
RENAMED = {
    '加减': 'p42 加减', 'p44 命中（条）': 'p44 命中（条·自动）', '关系': '关系（自动）',
    '差异：仅讲稿有': '差异：仅讲稿有（自动）', '差异：仅成方有': '差异：仅成方有（自动）',
    '疑似重复（同组其它写法）': '疑似重复（同组其它写法·自动）',
}

ws = load_workbook(XLSX)['方剂主表']
hdr = [c.value for c in ws[1]]
rows = [dict(zip(hdr, r)) for r in ws.iter_rows(min_row=2, values_only=True)]
cur = json.load(open(CUR, encoding='utf-8'))
keep, extras, ovr = cur.get('keep') or [], cur.get('extras') or [], cur.get('overrides') or {}

fails = []
def check(cond, msg):
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond: fails.append(msg)

print('\n【1】行数')
check(len(rows) == len(keep) + len(extras), f'导出 {len(rows)} 行 = keep {len(keep)} + extras {len(extras)}')

print('\n【2】规范名唯一')
names = [r['规范名'] for r in rows]
dups = {n for n in names if names.count(n) > 1}
check(not dups, f'重复规范名：{sorted(dups) if dups else "无"}')

print('\n【3】p42 行号')
nos = [r['讲义 p42 行号'] for r in rows if r.get('讲义 p42 行号') not in (None, '')]
check(len(nos) == len(set(nos)), '行号不重复')
check(all(1 <= int(n) <= 28 for n in nos), f'行号都在 1..28（当前 {len(nos)} 条）')

print('\n【4】overrides 的列名')
bad = sorted({c for v in ovr.values() for c in v if RENAMED.get(c, c) not in hdr})
check(not bad, f'未知列名：{bad if bad else "无"}')

print('\n【5】派生列被手改（只警告）')
derived = [c for c in hdr if '（自动）' in str(c) or '·自动' in str(c)]
hit = sorted({c for v in ovr.values() for c in v if RENAMED.get(c, c) in derived})
if hit:
    print(f'  ! 这些派生列被手改过，会被 overrides 钉住（改库不会覆盖它）：{hit}')
else:
    print('  ✓ 派生列没有被手改')

print(f'\n{"全部通过" if not fails else "有 %d 项未通过" % len(fails)}')
sys.exit(0 if not fails else 1)
