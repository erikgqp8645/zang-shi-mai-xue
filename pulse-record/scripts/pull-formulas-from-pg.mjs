#!/usr/bin/env node
/**
 * 从线上 API（PG）拉方剂库，重写前端快照 `src/content/formulas.json`。
 *
 *   node scripts/pull-formulas-from-pg.mjs --check     # 只比对，不写盘
 *   node scripts/pull-formulas-from-pg.mjs             # 写入
 *   node scripts/pull-formulas-from-pg.mjs --from http://127.0.0.1:5178/api/formulas
 *
 * 为什么有这一步：网站仍是**编译期内联**快照（同步读取，改动小、无闪烁），
 * 而数据的真源在 PG。所以「PG → 快照」要有一个可重放的命令，
 * 而不是靠本地 SQLite 那份派生库转一手。
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs'

const args = process.argv.slice(2)
const check = args.includes('--check')
const fromIdx = args.indexOf('--from')
const from = fromIdx >= 0 ? args[fromIdx + 1] : 'https://1868788.xyz/api/formulas'
const outIdx = args.indexOf('--out')
const OUT = outIdx >= 0 ? args[outIdx + 1] : 'src/content/formulas.json'

const res = await fetch(from)
if (!res.ok) {
  console.error(`拉取失败：${res.status} ${from}`)
  process.exit(1)
}
const pack = await res.json()
if (!pack.ok) {
  console.error('接口返回不 ok：', JSON.stringify(pack).slice(0, 200))
  process.exit(1)
}

const aliasesOf = new Map()
for (const a of pack.aliases ?? []) {
  const list = aliasesOf.get(a.formula_id) ?? []
  list.push({ source: a.source, name: a.name })
  aliasesOf.set(a.formula_id, list)
}
const rulesOf = new Map()
for (const e of pack.edges ?? []) {
  if (!e.formula_id) continue
  const list = rulesOf.get(e.formula_id) ?? []
  if (!list.includes(e.rule_id)) list.push(e.rule_id)
  rulesOf.set(e.formula_id, list)
}

const formulas = (pack.formulas ?? []).map((f) => {
  const aliases = aliasesOf.get(f.id) ?? []
  return {
    id: f.id,
    name: f.name,
    baseName: f.base_name ?? '',
    qualifier: f.qualifier ?? '',
    relation: f.relation ?? '',
    p42No: f.p42_no ?? null,
    p42Indication: f.p42_indication ?? '',
    p42Pulse: f.p42_pulse ?? '',
    p42Symptom: f.p42_symptom ?? '',
    p42Adjust: f.p42_adjust ?? '',
    doseId: f.dose_id ?? null,
    drugName: aliases.find((a) => a.source === '讲稿 2010')?.name ?? '',
    compositionTh: f.composition_th ?? '',
    compositionDraft: f.composition_draft ?? '',
    science: f.science ?? '',
    usage: f.usage ?? '',
    adjustments: f.adjustments ?? '',
    contraindications: f.contraindications ?? '',
    note: f.note ?? '',
    aliases,
    ruleIds: rulesOf.get(f.id) ?? [],
  }
})

const doc = {
  $schema: './schema/formulas.schema.json',
  note: '由 scripts/pull-formulas-from-pg.mjs 从 PG 拉取生成；只读快照，不要手改',
  counts: { formulas: formulas.length },
  formulas,
}
const text = JSON.stringify(doc, null, 1) + '\n'

const before = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
const same = before === text
console.log(`来源：${from}（source=${pack.source}）`)
console.log(`  formulas ${formulas.length} ／ aliases ${pack.aliases?.length ?? 0} ／ rules ${pack.rules?.length ?? 0} ／ edges ${pack.edges?.length ?? 0}`)
console.log(same ? '  ✓ 与现有快照逐字节相同' : '  · 与现有快照有差异')

if (check) {
  console.log('--check：没有写盘。')
  process.exit(same ? 0 : 2)
}
if (!same) {
  writeFileSync(OUT, text, 'utf8')
  console.log(`  已写入 ${OUT}`)
}
