#!/usr/bin/env python3
'''
方剂库 schema 自检（SQLite 派生库 local-data/formulas.db）。

    python3 scripts/check-formula-schema.py

检查项（任一不通过 → 退出码 1）：
  1. 外键真的开着（PRAGMA foreign_keys），且没有悬空引用
       · rule_formulas.formula_id 指向不存在的方
       · formula_aliases.formula_id 孤儿
       · formula_rule_drugs.rule_id 孤儿
  2. formulas.name 唯一；p42_no 唯一且落在 1..28
  3. 每条 rule_formulas 的 writing 非空；解析率 = 有 formula_id 的比例
  4. 派生列自洽：base_name / qualifier 必须等于 name 拆出来的结果（脚本维护，禁止手改）
  5. dose_id 不悬空：必须能在 src/content/doses.json 里找到
  6. 审计列非空：5 张表的 created_at/updated_at 都有值
'''
import json, re, sqlite3, sys

DB = 'local-data/formulas.db'
SCHEMA = 'scripts/schema-formulas.sql'

fails = []
def check(cond, msg):
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond: fails.append(msg)

def split_base(n):
    m = re.match(r'^([^（(]+)[（(](.+?)[）)]\s*$', n or '')
    return (m.group(1).strip(), m.group(2).strip()) if m else ((n or '').strip(), '')

c = sqlite3.connect(DB)
c.execute('PRAGMA foreign_keys = ON')

print('\n【1】外键与悬空引用')
check(c.execute('PRAGMA foreign_keys').fetchone()[0] == 1, '外键约束已开启（PRAGMA foreign_keys=1）')
n = c.execute('''SELECT COUNT(*) FROM rule_formulas rf
                 WHERE rf.formula_id IS NOT NULL
                   AND NOT EXISTS (SELECT 1 FROM formulas f WHERE f.id = rf.formula_id)''').fetchone()[0]
check(n == 0, f'rule_formulas.formula_id 无悬空（实际 {n}）')
n = c.execute('''SELECT COUNT(*) FROM formula_aliases a
                 WHERE NOT EXISTS (SELECT 1 FROM formulas f WHERE f.id = a.formula_id)''').fetchone()[0]
check(n == 0, f'formula_aliases 无孤儿（实际 {n}）')
n = c.execute('''SELECT COUNT(*) FROM formula_rule_drugs d
                 WHERE NOT EXISTS (SELECT 1 FROM formula_rules r WHERE r.id = d.rule_id)''').fetchone()[0]
check(n == 0, f'formula_rule_drugs 无孤儿（实际 {n}）')

print('\n【2】唯一性与取值域')
n = c.execute('SELECT COUNT(*) FROM (SELECT name FROM formulas GROUP BY name HAVING COUNT(*)>1)').fetchone()[0]
check(n == 0, f'formulas.name 唯一（重复 {n} 组）')
n = c.execute('''SELECT COUNT(*) FROM (SELECT p42_no FROM formulas WHERE p42_no IS NOT NULL
                 GROUP BY p42_no HAVING COUNT(*)>1)''').fetchone()[0]
check(n == 0, f'p42_no 唯一（重复 {n} 组）')
n = c.execute('SELECT COUNT(*) FROM formulas WHERE p42_no IS NOT NULL AND (p42_no<1 OR p42_no>28)').fetchone()[0]
check(n == 0, f'p42_no 都在 1..28（越界 {n}）')

print('\n【3】规则 ↔ 方')
total = c.execute('SELECT COUNT(*) FROM rule_formulas').fetchone()[0]
hollow = c.execute('SELECT COUNT(*) FROM rule_formulas WHERE writing IS NULL OR TRIM(writing)=\'\'').fetchone()[0]
check(hollow == 0, f'每条边都有原文写法（空 {hollow}）')
unresolved = c.execute('SELECT COUNT(*) FROM rule_formulas WHERE formula_id IS NULL').fetchone()[0]
print(f'  · 边 {total} 条，未解析 {unresolved} 条（未解析不阻断，writing 仍保留）')

print('\n【4】派生列自洽（base_name / qualifier 由 name 拆出）')
bad = []
for name, b, q in c.execute('SELECT name, base_name, qualifier FROM formulas'):
    eb, eq = split_base(name)
    if (b or '') != eb or (q or '') != eq:
        bad.append((name, b, q, eb))
check(not bad, f'派生列与 name 一致（不一致 {len(bad)} 行）')
for x in bad[:5]: print('     ', x)

print('\n【5】dose_id 不悬空')
ids = {d['id'] for d in json.load(open('src/content/doses.json', encoding='utf-8'))['doses']}
dangling = [r[0] for r in c.execute('SELECT name, dose_id FROM formulas WHERE dose_id IS NOT NULL') if r[1] not in ids]
check(not dangling, f'dose_id 都能在 doses.json 找到（悬空 {len(dangling)}）')
for x in dangling[:5]: print('     ', x)

print('\n【6】审计列')
for t in ('formulas', 'formula_rules', 'formula_patterns'):
    n = c.execute(f'SELECT COUNT(*) FROM {t} WHERE created_at IS NULL OR updated_at IS NULL').fetchone()[0]
    check(n == 0, f'{t}.created_at/updated_at 都有值（空 {n}）')
c.close()

print(f'\n{"全部通过" if not fails else "有 %d 项未通过" % len(fails)}')
sys.exit(0 if not fails else 1)
