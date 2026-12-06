#!/usr/bin/env node
/**
 * 方剂库对拍：`/api/formulas`（或直接读 PG／快照）↔ `src/content/formulas.json`
 *
 * ## 为什么要对拍
 *
 * 方剂库有两条读取路径：接口（PG 函数 `formulas_read`）与快照（`formulas.json`）。
 * 2026-12-06 线上白屏就是因为两边**形状不一样**（接口给 `composition_th`，
 * 前端按 `compositionTh` 取 ⇒ undefined）。光「能跑」不够，得能证明两边逐字段一致。
 *
 * 现在 `formulas_read` 直接按快照形状出，这个脚本就是它的回归：
 *
 *     node scripts/check-formulas-endpoint.mjs                    # 走当前 store（PG 或快照）
 *     node scripts/check-formulas-endpoint.mjs --from https://…   # 走线上接口
 *
 * 差异会按字段点出来（`formulas[id].compositionTh` 这种路径），并列出计数。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const CONTENT = join(ROOT, 'src', 'content')

const args = process.argv.slice(2)
const fromIdx = args.indexOf('--from')
const FROM = fromIdx >= 0 ? args[fromIdx + 1] : null

const readJson = (f) => JSON.parse(readFileSync(join(CONTENT, f), 'utf8'))
const snapshot = readJson('formulas.json')
const snapEdges = readJson('rule-formulas.json').edges ?? []

/** 取当前生效的方剂库 */
async function loadActual() {
  if (FROM) {
    const res = await fetch(FROM)
    if (!res.ok) throw new Error(`${FROM} → ${res.status}`)
    const pack = await res.json()
    if (!pack.ok) throw new Error('接口返回 not ok')
    return { source: `http ${FROM}`, formulas: pack.formulas ?? [], edges: pack.edges ?? [] }
  }
  // 没配 PULSE_PG_URL 就比快照（本地开发没有 PG，别去连 CloudBase）
  process.env.PULSE_STORE ??= process.env.PULSE_PG_URL ? 'pg' : 'sqlite'
  const { readFormulas } = await import('../server/formulas-store.mjs')
  const pack = await readFormulas()
  return { source: pack.source, formulas: pack.formulas ?? [], edges: pack.edges ?? [] }
}

/** 规范化：对象键排序、数组按主键排、布尔 false 当未写（与 content 对拍同一套口径） */
function norm(v, keyOf) {
  if (Array.isArray(v)) {
    const out = v.map((x) => norm(x))
    if (out.length && out.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
      // 主键**唯一**才按它排；不唯一（如 edges 的 writing）就整串排序，否则相等项顺序不稳
      const cand = keyOf && out.every((x) => x[keyOf] != null) ? keyOf : ['id', 'name', 'writing'].find((kk) => out.every((x) => kk in x))
      const uniq = cand && new Set(out.map((x) => String(x[cand]))).size === out.length
      out.sort(
        uniq
          ? (a, b) => String(a[cand]).localeCompare(String(b[cand]))
          : (a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)),
      )
    } else if (out.length && out.every((x) => typeof x === 'string')) {
      out.sort()
    }
    return out
  }
  if (v && typeof v === 'object') {
    const o = {}
    for (const k of Object.keys(v).sort()) {
      if (v[k] === false) continue
      o[k] = norm(v[k])
    }
    return o
  }
  return v
}

const act = await loadActual()
console.log(`实际来源：${act.source}｜formulas ${act.formulas.length} ｜ edges ${act.edges.length}`)
console.log(`快照口径：formulas ${snapshot.formulas.length} ｜ edges ${snapEdges.length}`)

const diffs = []
const walk = (a, b, path) => {
  if (diffs.length > 60) return
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return diffs.push(`${path}：数组/非数组`)
    if (a.length !== b.length) diffs.push(`${path}.length：${a.length} vs ${b.length}`)
    for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i], b[i], `${path}[${i}]`)
    return
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) diffs.push(`${path}.${k}：接口多出（${JSON.stringify(b[k]).slice(0, 50)}）`)
      else if (!(k in b)) diffs.push(`${path}.${k}：接口缺少（快照 ${JSON.stringify(a[k]).slice(0, 50)}）`)
      else walk(a[k], b[k], `${path}.${k}`)
    }
    return
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    diffs.push(`${path}：${JSON.stringify(a)?.slice(0, 60)} vs ${JSON.stringify(b)?.slice(0, 60)}`)
  }
}

walk(norm(snapshot.formulas), norm(act.formulas), 'formulas')
walk(norm(snapEdges, 'writing'), norm(act.edges, 'writing'), 'edges')

if (diffs.length === 0) {
  console.log('\n✅ 方剂库对拍通过：接口与快照逐字段一致')
  process.exit(0)
}
console.log(`\n❌ 发现 ${diffs.length}${diffs.length > 60 ? '+' : ''} 处差异：`)
for (const d of diffs.slice(0, 40)) console.log('  · ' + d)
process.exit(1)
