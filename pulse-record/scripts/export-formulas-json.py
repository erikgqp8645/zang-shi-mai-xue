#!/usr/bin/env python3
'''
把 local-data/formulas.db（5 张表）导出成前端只读快照 src/content/formulas.json。

    python3 scripts/build-formula-db.py      # 先灌库
    python3 scripts/export-formulas-json.py  # 再出快照

为什么要出快照而不是让前端直连库：网页版是纯静态构建（Vite 打包时内联 JSON），
小程序也共用同一份；库是管理面，快照是运行面 —— 与内容层「库 → 快照」同一套做法。
'''
import json, sqlite3, collections

DB='local-data/formulas.db'
OUT='src/content/formulas.json'
EDGES='src/content/rule-formulas.json'

c=sqlite3.connect(DB); c.row_factory=sqlite3.Row

aliases=collections.defaultdict(list)
for r in c.execute('SELECT formula_id, source, name FROM formula_aliases ORDER BY source, name'):
    aliases[r['formula_id']].append({'source': r['source'], 'name': r['name']})

rules_of=collections.defaultdict(list)
for r in c.execute('SELECT formula_id, rule_id FROM rule_formulas WHERE formula_id IS NOT NULL'):
    rules_of[r['formula_id']].append(r['rule_id'])

items=[]
for r in c.execute('SELECT * FROM formulas ORDER BY COALESCE(p42_no, 999), name'):
    items.append({
        'id': r['id'],
        'name': r['name'],
        'baseName': r['base_name'] or '',
        'qualifier': r['qualifier'] or '',
        'relation': r['relation'] or '',
        'p42No': r['p42_no'],
        # 「对应脉象及加减」不落库：由三列现拼（真源是 pulse/symptom/adjust）
        'p42Indication': '；'.join(x for x in ((r['p42_pulse'] or '').strip(),
                                              (r['p42_symptom'] or '').strip(),
                                              (r['p42_adjust'] or '').strip()) if x),
        'p42Pulse': r['p42_pulse'] or '',
        'p42Symptom': r['p42_symptom'] or '',
        'p42Adjust': r['p42_adjust'] or '',
        'doseId': r['dose_id'],
        'drugName': next((a['name'] for a in aliases.get(r['id'], []) if a['source'] == '讲稿 2010'), ''),
        'compositionTh': r['composition_th'] or '',
        'compositionDraft': r['composition_draft'] or '',
        'science': r['science'] or '',
        'usage': r['usage'] or '',
        'adjustments': r['adjustments'] or '',
        'contraindications': r['contraindications'] or '',
        'note': r['note'] or '',
        'aliases': aliases.get(r['id'], []),
        'ruleIds': rules_of.get(r['id'], []),
    })

doc={
  '$schema': './schema/formulas.schema.json',
  'note': '由 local-data/formulas.db 导出；原始资料仍是 src/content/*.json 与讲义原文，本文件是归一后的只读快照',
  'counts': {'formulas': len(items)},
  'formulas': items,
}
open(OUT,'w',encoding='utf-8').write(json.dumps(doc, ensure_ascii=False, indent=1)+'\n')

# 规则 ↔ 方 的多对多边（含原文写法）—— 单独一份，规则文件保持原文不动
edges=[]
for r in c.execute('SELECT rule_id, formula_id, writing FROM rule_formulas ORDER BY rule_id, writing'):
    edges.append({'ruleId': r['rule_id'], 'formulaId': r['formula_id'], 'writing': r['writing']})
open(EDGES,'w',encoding='utf-8').write(json.dumps({
    '$schema': './schema/rule-formulas.schema.json',
    'note': '由 local-data/formulas.db 的 rule_formulas 导出；writing 是原文写法，formulaId 是归一后的方',
    'edges': edges,
}, ensure_ascii=False, indent=1)+'\n')
print('→', EDGES, len(edges), '条边')
print('→', OUT, len(items), '条')
print('   有 p42 行号:', sum(1 for x in items if x['p42No']))
print('   两套组成都有的:', sum(1 for x in items if x['compositionTh'] and x['compositionDraft']))
