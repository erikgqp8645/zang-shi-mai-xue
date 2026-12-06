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
const OUT_EDGES = OUT.replace(/formulas\.json$/, 'rule-formulas.json')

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

/**
 * 2026-12-06 起 `/api/formulas` **直接返回快照形状**（驼峰、带 aliases／ruleIds、edges 驼峰），
 * 所以这里不再需要「数据库行 → 快照」的转换；老形状仍然兼容（字段名两种都认）。
 */
const isSnapshotShape = (pack.formulas ?? []).some((f) => 'compositionTh' in f)

const aliasesOf = new Map()
for (const a of pack.aliases ?? []) {
  const id = a.formula_id ?? a.formulaId
  const list = aliasesOf.get(id) ?? []
  list.push({ source: a.source, name: a.name })
  aliasesOf.set(id, list)
}
const rulesOf = new Map()
for (const e of pack.edges ?? []) {
  const id = e.formulaId ?? e.formula_id
  const rid = e.ruleId ?? e.rule_id
  if (!id) continue
  const list = rulesOf.get(id) ?? []
  if (!list.includes(rid)) list.push(rid)
  rulesOf.set(id, list)
}

const formulas = isSnapshotShape
  ? pack.formulas
  : (pack.formulas ?? []).map((f) => {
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

// 规则 ↔ 方 的边：以前这份快照由本地 SQLite 导出，和 PG 会漂（2026-12-06 实测 3 条 formulaId 不同）
const edgesDoc = {
  $schema: './schema/rule-formulas.schema.json',
  note: '由 scripts/pull-formulas-from-pg.mjs 从 PG 拉取生成；writing 是原文写法，formulaId 是归一后的方',
  edges: (pack.edges ?? []).map((e) => ({
    ruleId: e.ruleId ?? e.rule_id,
    formulaId: e.formulaId ?? e.formula_id,
    writing: e.writing,
  })),
}
const textEdges = JSON.stringify(edgesDoc, null, 1) + '\n'
const beforeEdges = existsSync(OUT_EDGES) ? readFileSync(OUT_EDGES, 'utf8') : ''
const sameEdges = beforeEdges === textEdges

const before = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
const same = before === text && sameEdges
console.log(`来源：${from}（source=${pack.source}）`)
console.log(`  formulas ${formulas.length} ／ aliases ${pack.aliases?.length ?? 0} ／ rules ${pack.rules?.length ?? 0} ／ edges ${pack.edges?.length ?? 0}`)
console.log(same ? '  ✓ 与现有快照逐字节相同' : '  · 与现有快照有差异')

if (check) {
  console.log('--check：没有写盘。')
  process.exit(same ? 0 : 2)
}
if (before !== text) {
  writeFileSync(OUT, text, 'utf8')
  console.log(`  已写入 ${OUT}`)
}
if (!sameEdges) {
  writeFileSync(OUT_EDGES, textEdges, 'utf8')
  console.log(`  已写入 ${OUT_EDGES}`)
}
