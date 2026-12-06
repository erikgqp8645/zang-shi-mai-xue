#!/usr/bin/env python3
'''
从「方剂主表」Excel（= 已核对过的归一结果）＋原始 JSON，生成 5 张表的 SQLite 库。

    python3 scripts/build-formula-db.py
    → local-data/formulas.db（运行产物，已在 .gitignore 里）

为什么以 Excel 为输入：那张表是人工核对过、用户正在看的归一结果；
库和表必须同一口径，否则「表里合并了、库里还是四份」。
原始 JSON 仍是唯一真相 —— Excel 也是从它生成的，这里只是取它的**归一映射**。
'''
import json, re, sqlite3, hashlib, os, sys, time

NOW = int(time.time() * 1000)

BASE='src/content/'
# ⚠️ 建库读**模型 JSON**（导出器 `--full` 时另存的同一份模型），不解析 Excel：
#    Excel 是给人看的视图（别名会被过滤、还有人工裁剪），拿它当输入会丢组成
#    （2026-11-29 实测丢了两次：21 个「两套组成都有」掉到 15）。
MODEL='exports/formula-model.json'
DB='local-data/formulas.db'
SCHEMA='scripts/schema-formulas.sql'

CN={'一':'1','二':'2','三':'3','四':'4','五':'5','六':'6','七':'7','八':'8','九':'9','十':'10'}
def name_key(n):
    t=re.sub(r'[（(].*?[）)]','',n).replace('＋','+')
    t=re.split(r'\s*\+\s*',t)[0]
    t=re.sub(r'([一二三四五六七八九十])号', lambda m: CN[m.group(1)]+'号', t)
    t=re.sub(r'\s+','',t)
    return re.sub(r'(饮子|汤|散|丸|饮|丹|方)$','',t).strip()

def split_base(n):
    m=re.match(r'^([^（(]+)[（(](.+?)[）)]\s*$', n)
    return (m.group(1).strip(), m.group(2).strip()) if m else (n.strip(), '')

doses=json.load(open(BASE+'doses.json',encoding='utf-8'))
drugs=json.load(open(BASE+'drugs.json',encoding='utf-8'))
rules=json.load(open(BASE+'formula-rules.json',encoding='utf-8'))['rules']
pats=json.load(open(BASE+'pulse-patterns.json',encoding='utf-8'))['patterns']

dose_by_name={x['name']:x for x in doses['doses']}
drug_by_name={x['name']:x for x in drugs['drugs']}
sci_by_doseid={x['id']:x.get('ratio','') for x in doses.get('sciences',[]) if isinstance(x,dict)}
sci_code=doses.get('scienceByDoseId',{})

# ⚠️ 先重新导出全量表，再读 —— 顺序反了会读到上一次的旧文件（2026-11-29 踩过）
import subprocess
subprocess.run(['python3','scripts/export-formula-master.py','--full'], check=True,
               stdout=subprocess.DEVNULL)

model=json.load(open(MODEL, encoding='utf-8'))
hdr=model['headers']
rows=model['rows']

def fid(name, dose, drug):
    if dose and dose in dose_by_name: return dose_by_name[dose]['id']
    if drug and drug in drug_by_name: return drug_by_name[drug]['id']
    # ⚠️ 兜底 id 要用**完整规范名**算哈希：用归一名会把
    #    「六神」与「六神（苓为君）」「四君子汤 + 温热药」这类不同写法撞成一个 id。
    return 'f-'+hashlib.md5(re.sub(r'\s+','',name).encode('utf-8')).hexdigest()[:10]

# 派生库，整份重建：schema 有变（加约束/加表）时，CREATE TABLE IF NOT EXISTS 不会改老表
if os.path.exists(DB):
    os.remove(DB)
conn=sqlite3.connect(DB)
conn.execute('PRAGMA foreign_keys = ON')      # ⚠️ SQLite 默认不强制外键，必须显式开
conn.executescript(open(SCHEMA,encoding='utf-8').read())
conn.execute('PRAGMA foreign_keys = ON')

# p42 原文名（讲义原表用字）—— 规范名被人工改写过时（如「六味地黄丸」→「六味桂」），
# 原文名仍要能查到，否则规则里写的原文写法解析不出来（2026-12-06 实测「知柏六味地黄」未解析）
_p42_rows=json.load(open('src/content/formula-reference.json',encoding='utf-8'))['rows']
p42_name_by_no={r['no']: r['name'] for r in _p42_rows}

alias_index={}   # 写法 → formula_id
formula_id_by_name={}

for r in rows:
    name=r['规范名']; drug=r.get('别名1（讲稿 2010）') or None; dose=r.get('别名2（同和堂版）') or None
    # 别名列里空着的情况：规范名本身就是那条资料的名字
    if not dose and name in dose_by_name: dose=name
    if not drug and name in drug_by_name: drug=name
    key=fid(name, dose, drug)
    b,q=split_base(name)
    d=dose_by_name.get(dose or '',{}); g=drug_by_name.get(drug or '',{})
    sci=''
    if dose in dose_by_name:
        did=dose_by_name[dose]['id']; code=sci_code.get(did); sci=sci_by_doseid.get(code,'') if code else ''
    conn.execute('''INSERT OR REPLACE INTO formulas
      (id,name,base_name,qualifier,relation,p42_no,p42_pulse,p42_symptom,p42_adjust,
       dose_id,composition_th,composition_draft,
       science,usage,adjustments,contraindications,note,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',(
      key,name,b,q,r.get('关系（自动）') or None,
      (r.get('讲义 p42 行号') or r.get('p42 行号') or None),
      r.get('脉象') or '', r.get('症状') or '', (r.get('p42 加减') or r.get('加减') or ''),
      (d.get('id') if (dose and dose in dose_by_name) else None),
      (d.get('composition') or ''), (g.get('composition') or ''), sci,
      g.get('usage') or '', '；'.join(g.get('adjustments') or []), g.get('contraindication') or '',
      (r.get('备注') or ''), NOW, NOW))
    formula_id_by_name[name]=key
    src_of_name = '讲义 p42' if (r.get('讲义 p42 行号') or r.get('p42 行号')) else ('同和堂版' if (dose and dose in dose_by_name) else ('讲稿 2010' if (drug and drug in drug_by_name) else '讲义 p44'))
    _p42no = (r.get('讲义 p42 行号') or r.get('p42 行号') or None)
    _p42name = p42_name_by_no.get(int(_p42no)) if _p42no else None
    for src,nm in ((src_of_name, name), ('讲稿 2010', drug), ('同和堂版', dose), ('讲义 p42', _p42name)):
        if nm:
            conn.execute('INSERT OR IGNORE INTO formula_aliases (formula_id,source,name) VALUES (?,?,?)',(key,src,nm))
            alias_index.setdefault(nm,key)

# 规则 + 脉象图
for r in rules:
    conn.execute('''INSERT OR REPLACE INTO formula_rules
      (id,route,condition,therapy,kind,wuxing,side,always,visible,adds,source,quote,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',(
      r['id'], r.get('route',''), r.get('condition',''), r.get('therapy',''), r.get('kind') or None,
      r.get('wuxing') or None, r.get('side') or None, 1 if r.get('always') else 0,
      0 if r.get('visible') is False else 1,
      '、'.join(r.get('adds') or []), r.get('source',''), r.get('quote',''), NOW, NOW))
    # 讲稿方剂 id：原来挤在 drugs 的逗号串里（1NF），现在一行一个
    for did in r.get('drugs') or []:
        conn.execute('INSERT OR IGNORE INTO formula_rule_drugs (rule_id,drug_id) VALUES (?,?)', (r['id'], did))
    p=pats.get(r['id'])
    if p:
        conn.execute('INSERT OR REPLACE INTO formula_patterns (rule_id,title,cells,relations,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
                     (r['id'], p.get('title',''), json.dumps(p.get('cells') or [], ensure_ascii=False),
                      json.dumps(p.get('relations') or [], ensure_ascii=False), p.get('source',''), NOW, NOW))

# 多对多：规则里的方名写法 → 方
unmatched={}
key_index={}
for nm,k in alias_index.items(): key_index.setdefault(name_key(nm), k)
for r in rules:
    for w in (r.get('formulas') or []):
        fid_=alias_index.get(w) or key_index.get(name_key(w))
        if fid_: alias_index.setdefault(w,fid_)
        conn.execute('INSERT OR REPLACE INTO rule_formulas (rule_id,formula_id,writing) VALUES (?,?,?)',
                     (r['id'], fid_, w))
        if not fid_: unmatched.setdefault(w,[]).append(r['id'])

conn.commit()

def q(sql):
    return conn.execute(sql).fetchone()[0]
print('→', DB)
for t in ['formulas','formula_aliases','formula_rules','rule_formulas','formula_patterns']:
    print(f'   {t:<18} {q(f"SELECT COUNT(*) FROM {t}")} 行')
print(f'   规则里的方名写法共 {q("SELECT COUNT(*) FROM rule_formulas")} 条，未解析 {sum(len(v) for v in unmatched.values())} 条')
if unmatched:
    print('   未解析的写法（保留 writing，formula_id 留空）：')
    for w,ids in sorted(unmatched.items())[:15]:
        print(f'     {w}  ← {len(ids)} 条规则')
conn.close()
