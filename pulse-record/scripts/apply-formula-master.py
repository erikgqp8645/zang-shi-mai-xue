#!/usr/bin/env python3
'''
把「审核用的 Excel」里的修改**写回数据**。

    python3 scripts/apply-formula-master.py <你改过的表.xlsx>

定位（用户 2026-11-29）：Excel 不是数据源，是**我和你沟通的桥梁** ——
你审核、修改那张表，我再把你的修改落到真正的数据上。

## 哪些列会写回数据

| Excel 列 | 写到哪里 |
|---|---|
| 脉象 / 症状 / p42 加减 | `src/content/formula-reference.json` 对应行的 pulse / symptom / adjust |
| 讲稿组成（比例制） | `src/content/drugs.json` 对应条目的 composition（名字能对上才写） |
| 成方组成（克） | `src/content/doses.json` 对应条目的 composition（名字能对上才写） |

## 哪些列**不**写回（它们是视图或派生）

- 别名1／别名2：只影响「要不要在审核表里显示这个写法」，不是数据的属性
- 五行／左右手／类别／路线／治法／出处／原文：来自规则（`formula-rules.json`），
  方本身没有唯一五行；要改请改规则条目
- 命中条数／关系／差异／疑似重复：每次现算
- 删行：表示「这张审核表里不列它」，不等于删除真实方剂
- 新增行：源数据里没有这个方，先记在 curation 的 extras（将来再决定是否建方）

## 安全

- 只改上面三类字段，其余一个字节都不动
- 写盘前把改动列出来（`--dry-run` 只看不改）
- 中文与空值原样保留（空串就是空串，不补默认值）
'''
import json, sys
from openpyxl import load_workbook

REF = 'src/content/formula-reference.json'
DRUGS = 'src/content/drugs.json'
DOSES = 'src/content/doses.json'

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    dry = '--dry-run' in sys.argv
    if not args:
        print(__doc__)
        return 1
    path = args[0]

    ws = load_workbook(path)['方剂主表']
    hdr = [c.value for c in ws[1]]

    def cell(pair, name, nth=0):
        """按列名取值；同名列（老表里有两个「加减」）用 nth 取第几个。"""
        idx = [i for i, h in enumerate(hdr) if h == name]
        if not idx:
            return None
        i = idx[nth] if nth < len(idx) else idx[0]
        return pair[i]

    rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        d = dict(zip(hdr, r))
        # 新表：列名已区分为「p42 加减」「讲稿 加减」；
        # 老表：两列都叫「加减」（第 6 列 p42／第 23 列讲稿），dict(zip) 会吞掉一个，按序号取
        if 'p42 加减' in hdr:
            d['p42 加减'] = d.get('p42 加减') or ''
            d['讲稿 加减'] = d.get('讲稿 加减') or ''
        else:
            d['p42 加减'] = cell(r, '加减', 0) or ''
            d['讲稿 加减'] = cell(r, '加减', 1) or ''
        rows.append(d)

    ref = json.load(open(REF, encoding='utf-8'))
    by_no = {r['no']: r for r in ref['rows']}
    drugs = json.load(open(DRUGS, encoding='utf-8'))
    doses = json.load(open(DOSES, encoding='utf-8'))
    g_by_name = {x['name']: x for x in drugs['drugs']}
    d_by_name = {x['name']: x for x in doses['doses']}

    CUR = 'src/content/formula-master-curation.json'
    curation = json.load(open(CUR, encoding='utf-8'))
    jiao = curation.setdefault('jiao', {})   # 每行的「焦位」：上焦/中焦/下焦
    ovr = curation.setdefault('overrides', {})
    extras = {e.get('规范名'): e for e in (curation.get('extras') or [])}

    changes = []
    view_only = []
    jiao_changes = []

    for d in rows:
        no = d.get('讲义 p42 行号')
        if no not in (None, ''):
            row = by_no.get(int(no))
            if row is not None:
                for col, field in (('脉象', 'pulse'), ('症状', 'symptom'), ('p42 加减', 'adjust')):
                    want = (d.get(col) or '').strip()
                    have = (row.get(field) or '').strip()
                    if want != have:
                        changes.append((f'p42 第 {no} 行「{row["name"]}」的{col}：{have!r} → {want!r}'))
                        row[field] = want

        if no in (None, ''):
            # 没有 p42 行号的行（p44 写法、手工新增行）：这三列没有数据落点，
            # 记进 curation 的 overrides / extras，保证导出的表和你给的一致
            nm = (d.get('规范名') or '').strip()
            key = f"|{nm}"
            vals = {c: (d.get(c) or '').strip() for c in ('脉象', '症状', 'p42 加减') if (d.get(c) or '').strip()}
            if nm in extras:
                if vals or (d.get('别名1（讲稿 2010）') or '').strip():
                    for c, v in vals.items():
                        if extras[nm].get(c) != v:
                            changes.append(f'新增行「{nm}」的{c}：{extras[nm].get(c)!r} → {v!r}')
                            extras[nm][c] = v
            elif vals:
                cur = ovr.setdefault(key, {})
                for c, v in vals.items():
                    if cur.get(c) != v:
                        view_only.append(f'「{nm}」的{c}（无 p42 行号，记为视图批注）：{cur.get(c)!r} → {v!r}')
                        cur[c] = v

        # 焦位：可空；选了就记进 curation.jiao，清空就把那条删掉
        nm_j = (d.get('规范名') or '').strip()
        val_j = (d.get('焦位') or '').strip()
        if nm_j and val_j not in ('', '上焦', '中焦', '下焦'):
            print(f'  ! 「{nm_j}」的焦位「{val_j}」不是 上焦/中焦/下焦，已忽略')
        elif nm_j:
            old_j = jiao.get(nm_j, '')
            if val_j != old_j:
                jiao_changes.append(f'「{nm_j}」焦位：{old_j or "（空）"} → {val_j or "（空）"}')
                if val_j:
                    jiao[nm_j] = val_j
                else:
                    jiao.pop(nm_j, None)

        name1 = d.get('别名1（讲稿 2010）')
        name2 = d.get('别名2（同和堂版）')
        # 组成：名字能对上才写（别名列可能被过滤成空，那就用规范名兜底）
        g = g_by_name.get((name1 or '').strip()) or g_by_name.get((d.get('规范名') or '').strip())
        if g is not None:
            want = (d.get('讲稿组成（比例制）') or '').strip()
            if want and want != (g.get('composition') or '').strip():
                changes.append(f'讲稿「{g["name"]}」的组成：{(g.get("composition") or "")[:16]!r}… → {want[:16]!r}…')
                g['composition'] = want
        dd = d_by_name.get((name2 or '').strip()) or d_by_name.get((d.get('规范名') or '').strip())
        if dd is not None:
            want = (d.get('成方组成（克）') or '').strip()
            if want and want != (dd.get('composition') or '').strip():
                changes.append(f'同和堂「{dd["name"]}」的组成：{(dd.get("composition") or "")[:16]!r}… → {want[:16]!r}…')
                dd['composition'] = want

    if jiao_changes:
        print(f'焦位改动 {len(jiao_changes)} 处：')
        for v in jiao_changes:
            print('  ·', v)

    if view_only:
        print('以下改动没有数据落点，记成 curation 批注（导出时会照你的表显示）：')
        for v in view_only:
            print('  ·', v)
    if not changes and not view_only and not jiao_changes:
        print('没有需要写回数据的改动（视图列不算）。')
        return 0
    if not dry and (view_only or jiao_changes):
        json.dump(curation, open(CUR, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    print(f'将写回 {len(changes)} 处：')
    for c in changes:
        print('  ·', c)

    if dry:
        print('\n--dry-run：没有写盘。')
        return 0

    for p, obj in ((REF, ref), (DRUGS, drugs), (DOSES, doses)):
        with open(p, 'w', encoding='utf-8') as fh:
            fh.write(json.dumps(obj, ensure_ascii=False, indent=2) + '\n')
    print('\n已写回。接着跑：')
    print('  python3 scripts/export-formula-master.py --full && python3 scripts/build-formula-db.py && python3 scripts/export-formulas-json.py')
    return 0

if __name__ == '__main__':
    sys.exit(main())
