#!/usr/bin/env node
/**
 * 归一化检查 —— 「同一个方在两个入口显示同一句话」是不是真的
 *
 * ## 查什么
 *
 * 数据有**三层**：
 *   ① 原件     `src/content/doses.json`（同和堂版照片转录，克）／`drugs.json`（讲稿 2010，比例制）
 *   ② 派生库   `src/content/formulas.json`（130 条，两套组成是**副本**，并登记 doseId ↔ drugName）
 *   ③ 页面     ③ 的 p42 表（只读派生库）／知识库与用药记录（先读原件、再用派生库覆盖）
 *
 * 归一化 = ②和①说的是同一件事。这个脚本把**不一致**点名：
 *
 *   A 副本与原件文字不同（同一 doseId，组成两样）
 *   B 副本是空的、原件却有字（页面就会「一处显示、一处未载」）
 *   C p42 的 28 行里，副本空但原件能唯一查到（最容易被用户看到的分叉）
 *   D 原件里有、派生库一次都没引用的成方／讲稿方（孤儿 —— 不是错，但要知情）
 *
 * ## 用法
 *
 *     node scripts/check-normalized.mjs            # 报告
 *     node scripts/check-normalized.mjs --strict   # A/B/C 有任意一条即 exit 1
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CONTENT = resolve(HERE, '..', 'src', 'content')
const STRICT = process.argv.includes('--strict')

const read = (f) => JSON.parse(readFileSync(join(CONTENT, f), 'utf8'))
/** 老的 p42 对照表：里面存着**有依据的** doseId 对照（被派生库覆盖掉的正是这些） */
const legacyRows = read('formula-reference.json').rows
const legacyDoseByNo = new Map(legacyRows.map((r) => [r.no, r.doseId]))
const formulas = read('formulas.json').formulas
const doses = read('doses.json').doses
const drugs = read('drugs.json').drugs

/** 比组成：空格／顿号／全角都归一后再比 */
const norm = (s) =>
  String(s ?? '')
    .replace(/[\s、，,．]/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim()

const doseById = new Map(doses.map((d) => [d.id, d]))

/**
 * 按方名找成方：**完全同名 → 唯一包含**。
 * 组合方（名字带「+」）不参与（那是另一个方，不能拿来顶替单方）。
 */
function findDose(name) {
  const exact = doses.find((d) => d.name === name)
  if (exact) return exact
  const cand = doses.filter((d) => !/[+＋]/.test(d.name) && (d.name.includes(name) || name.includes(d.name)))
  return cand.length === 1 ? cand[0] : undefined
}
const drugByName = new Map(drugs.map((d) => [d.name, d]))

const A = []
const B = []
const C = []
const usedDoseIds = new Set()
const usedDrugNames = new Set()

for (const f of formulas) {
  if (f.doseId) usedDoseIds.add(f.doseId)
  if (f.drugName) usedDrugNames.add(f.drugName)

  // A：副本与原件不同
  if (f.doseId && f.compositionTh) {
    const src = doseById.get(f.doseId)
    if (src && norm(src.composition) !== norm(f.compositionTh)) {
      A.push({ name: f.name, doseId: f.doseId, 原件: src.composition, 副本: f.compositionTh })
    }
  }
  if (f.drugName && f.compositionDraft) {
    const src = drugByName.get(f.drugName)
    if (src?.composition && norm(src.composition) !== norm(f.compositionDraft)) {
      A.push({ name: f.name, drug: f.drugName, 原件: src.composition, 副本: f.compositionDraft })
    }
  }

  // B：副本空、原件有字
  if (!norm(f.compositionTh)) {
    const hit = (f.doseId && doseById.get(f.doseId)) || findDose(f.name)
    if (hit && norm(hit.composition)) {
      B.push({ name: f.name, 副本: '(空)', 原件方: `${hit.name}｜${hit.composition}` })
    }
  }

  // C：p42 的 28 行 —— 派生库空，但**老对照表里有依据的 doseId**（页面就是这里分叉的）
  if (f.p42No && !norm(f.compositionTh)) {
    const legacyId = legacyDoseByNo.get(f.p42No)
    const byLegacy = legacyId ? doseById.get(legacyId) : undefined
    const hit = byLegacy ?? findDose(f.name)
    if (hit && norm(hit.composition)) {
      C.push({
        row: f.p42No,
        name: f.name,
        原件方: byLegacy ? `${hit.name}（老对照表 doseId=${legacyId}，已被派生库清空）` : hit.name,
        组成: hit.composition,
      })
    }
  }
}

const D = []
for (const d of doses) if (!usedDoseIds.has(d.id)) D.push(`成方：${d.name}（${d.id}）`)
for (const d of drugs) if (!usedDrugNames.has(d.name)) D.push(`讲稿：${d.name}`)

const show = (title, list, fmt) => {
  console.log(`\n${title}（${list.length}）`)
  if (!list.length) {
    console.log('  ✓ 无')
    return
  }
  for (const x of list.slice(0, 40)) console.log(`  · ${fmt(x)}`)
  if (list.length > 40) console.log(`  … 还有 ${list.length - 40} 条`)
}

console.log(`派生库 ${formulas.length} 条 ｜ 同和堂版成方 ${doses.length} 条 ｜ 讲稿方 ${drugs.length} 条`)
show('A 副本与原件文字不同', A, (x) =>
  `${x.name}${x.doseId ? `（${x.doseId}）` : ''}：原件「${x.原件}」 vs 副本「${x.副本}」`,
)
show('B 副本空、原件有字', B, (x) => `${x.name}：${x.原件方}`)
show('C p42 行有原件却显示未载', C, (x) => `第 ${x.row} 行 ${x.name} → 原件「${x.原件方}」：${x.组成}`)
show('D 原件未被派生库引用（孤儿）', D, (x) => x)

// A／C 是**真分叉**（页面之间会说两句不同的话）；B 只是「副本没登记」的提示
const bad = A.length + C.length
console.log(
  bad === 0
    ? `\n✅ 归一化通过：A/C 无分叉${B.length ? `（另有 ${B.length} 条副本未登记，属提示）` : ''}`
    : `\n⚠️ 发现 ${bad} 处真分叉（A ${A.length}／C ${C.length}）${B.length ? `，另有 ${B.length} 条副本未登记` : ''}`,
)
process.exit(STRICT && bad > 0 ? 1 : 0)
