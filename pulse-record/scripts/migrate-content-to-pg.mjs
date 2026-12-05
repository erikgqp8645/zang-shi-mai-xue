#!/usr/bin/env node
/**
 * 内容层 → 京东云自建 PostgreSQL（`content` / `content_meta` 两个 schema）
 *
 * ## 干什么
 *
 * ① 建 schema（`content` 数据表 / `content_meta` 账本）＋ 建表（DDL 由 schema 生成）
 * ② 装账本表与函数（`server/content-pg-meta.sql` / `server/content-pg-functions.sql`）
 * ③ 把 `src/content/*.json`（发布快照）整份灌进去（先 TRUNCATE 再写 = 幂等）
 *
 * ## 为什么要搬到自建 PG
 *
 * 原来生产配的是 `PULSE_CONTENT=snapshot`：内容层读 `dist/content/*.json`，
 * 因为京东云那台 PG 上没有 `content_read` 函数。于是「方剂组成」有两处副本
 * （JSON 快照 ＋ `formulas` 表），改一处另一处不动 ⇒ 页面之间会分叉。
 * 搬过来之后内容层与患者数据同一套运维，改数据不用重新部署。
 *
 * ## 用法（在服务器上跑，凭证只从环境变量读）
 *
 *     set -a && . /etc/pulse-record.env && set +a
 *     node scripts/migrate-content-to-pg.mjs --dry-run   # 只看会写什么
 *     node scripts/migrate-content-to-pg.mjs             # 真写
 *     node scripts/migrate-content-to-pg.mjs --check     # 只比对：PG ↔ 快照 是否逐字节一致
 *
 * ⚠️ 不读 Excel、不读本地 SQLite 编辑库 —— 唯一输入是发布快照 `src/content/*.json`。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import pg from 'pg'

import {
  CONTENT_DIR,
  buildContentFromRows,
  buildRows,
  canonicalJson,
  createAllSql,
  loadContent,
  qi,
  tableDefs,
} from '../server/content-schema.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const argv = process.argv.slice(2)
const DRY = argv.includes('--dry-run')
const CHECK = argv.includes('--check')

const URL = process.env.PULSE_PG_URL
if (!URL) {
  console.error('缺少 PULSE_PG_URL（自建 PG 连接串）')
  process.exit(2)
}

const SCHEMA = 'content'
const META_SCHEMA = 'content_meta'

const content = loadContent(CONTENT_DIR)
const rows = buildRows(content)
const defs = tableDefs()

/** JSON 列（要写成 jsonb）／布尔列（0/1 要转 true/false） */
function columnInfo() {
  const json = {}
  const bool = {}
  for (const def of defs) {
    for (const c of def.columns) {
      if (c.type === 'json') (json[def.table] ??= []).push(c.name)
      if (c.type === 'bool') (bool[def.table] ??= []).push(c.name)
    }
  }
  return { json, bool }
}
const COLS = columnInfo()

function valueFor(table, col, v) {
  if (v === undefined) return null
  if (COLS.bool[table]?.includes(col)) return v === 1 || v === true || v === '1' || v === 'true'
  if (COLS.json[table]?.includes(col)) {
    if (v === null) return null
    return typeof v === 'string' ? v : JSON.stringify(v)
  }
  return v
}

/**
 * 把「行数组」按主键排一遍再比。
 *
 * ⚠️ `content_read` 明确按主键排序（保证两次读稳定可比，见 content-pg-functions.sql），
 * 而快照是源文件里的书写顺序 —— 两者**内容相同、次序不同**。
 * 比对前排序，才是在比内容，不是在比行号。
 */
function sortDeep(v) {
  if (Array.isArray(v)) {
    const out = v.map(sortDeep)
    const allObj = out.every((x) => x && typeof x === 'object' && !Array.isArray(x))
    if (allObj) {
      const keyOf = ['id', 'code', 'name'].find((k) => out.every((x) => k in x))
      if (keyOf) out.sort((a, b) => String(a[keyOf]).localeCompare(String(b[keyOf])))
    } else if (out.length && out.every((x) => typeof x === 'string')) {
      // 脉位组合这类「一串键」的数组：库里按主键排，顺序无意义，比集合
      out.sort((a, b) => String(a).localeCompare(String(b)))
    }
    return out
  }
  if (v && typeof v === 'object') {
    const o = {}
    for (const k of Object.keys(v).sort()) {
      // 布尔 `false` 与「没写这个键」是同一件事（schema 默认 false）：
      // 库里存 0、快照省略 ⇒ 两边都当「未写」，否则永远差一堆 false
      if (v[k] === false) continue
      o[k] = sortDeep(v[k])
    }
    return o
  }
  return v
}

/** 找前 N 处差异（路径形式：content.doses[3].name） */
function walk(a, b, path, out, limit) {
  if (out.length >= limit) return
  const ta = Array.isArray(a)
  const tb = Array.isArray(b)
  if (ta !== tb) return out.push(`${path}：数组/对象不一致`)
  if (ta) {
    if (a.length !== b.length) out.push(`${path}.length：${a.length} vs ${b.length}`)
    for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i], b[i], `${path}[${i}]`, out, limit)
    return
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) {
      if (!(k in a)) out.push(`${path}.${k}：PG 多出（= ${JSON.stringify(b[k]).slice(0, 60)}）`)
      else if (!(k in b)) out.push(`${path}.${k}：PG 缺少（快照 = ${JSON.stringify(a[k]).slice(0, 60)}）`)
      else walk(a[k], b[k], `${path}.${k}`, out, limit)
      if (out.length >= limit) return
    }
    return
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path}：${JSON.stringify(a)?.slice(0, 40)} vs ${JSON.stringify(b)?.slice(0, 40)}`)
}

const client = new pg.Client({ connectionString: URL })
await client.connect()

try {
  if (CHECK) {
    const res = await client.query('SELECT content_read($1, $2) AS data', ['', { order: defs.map((d) => d.table) }])
    const tables = res.rows[0]?.data?.tables ?? {}
    const rebuilt = buildContentFromRows(tables)
    const sa = JSON.stringify(sortDeep(content))
    const sb = JSON.stringify(sortDeep(rebuilt))
    // 比「排序＋丢弃默认 false 之后」的规范文本；两边键都排过序，字符串相等即内容相等
    const same = sa === sb
    if (!same && sa !== sb) {
      let i = 0
      while (i < sa.length && i < sb.length && sa[i] === sb[i]) i++
      console.log(`  首个不同字符 @${i}：`)
      console.log(`    快照 ${JSON.stringify(sa.slice(Math.max(0, i - 60), i + 60))}`)
      console.log(`    PG   ${JSON.stringify(sb.slice(Math.max(0, i - 60), i + 60))}`)
    }
    for (const def of defs) {
      const n = (tables[def.table] ?? []).length
      const want = (rows[def.table] ?? []).length
      const flag = n === want ? '✓' : '✗'
      console.log(`  ${flag} ${def.table.padEnd(30)} PG ${String(n).padStart(4)} ｜ 快照 ${String(want).padStart(4)}`)
    }
    console.log(same ? '\n✅ 内容包逐字节一致（PG ↔ src/content 快照）' : '\n❌ 内容包不一致')
    if (!same) {
      const diffs = []
      walk(sortDeep(content), sortDeep(rebuilt), '', diffs, 20)
      for (const d of diffs) console.log('  · ' + d)
    }
    process.exit(same ? 0 : 1)
  }

  console.log(DRY ? '（dry-run）只建结构、不写数据' : '迁移内容层 → PG')
  await client.query('BEGIN')
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`)
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${META_SCHEMA}`)
  await client.query('COMMIT')

  // ① 数据表（DDL 由 src/content/schema/*.schema.json 生成，不手抄）
  await client.query(createAllSql('pg', { schema: SCHEMA }))
  // ② 账本表 ＋ 函数
  await client.query(readFileSync(join(ROOT, 'server', 'content-pg-meta.sql'), 'utf8'))
  await client.query(readFileSync(join(ROOT, 'server', 'content-pg-functions.sql'), 'utf8'))
  console.log('  结构就绪：17 张数据表 ＋ 3 张账本表 ＋ 发布/读取函数')

  if (DRY) {
    for (const def of defs) console.log(`  · ${def.table} 将写 ${(rows[def.table] ?? []).length} 行`)
    process.exit(0)
  }

  // ③ 整份覆盖（先清后写，顺序按 schema 定义，父表在前）
  await client.query('BEGIN')
  for (const def of [...defs].reverse()) {
    await client.query(`DELETE FROM ${SCHEMA}.${qi(def.table)}`)
  }
  let total = 0
  for (const def of defs) {
    const list = rows[def.table] ?? []
    const cols = def.columns.map((c) => c.name)
    if (!list.length) continue
    for (const row of list) {
      const vals = cols.map((c) => valueFor(def.table, c, row[c]))
      const ph = cols.map((_, i) => `$${i + 1}`)
      await client.query(
        `INSERT INTO ${SCHEMA}.${qi(def.table)} (${cols.map(qi).join(', ')}) VALUES (${ph.join(', ')})`,
        vals,
      )
    }
    total += list.length
    console.log(`  ${def.table.padEnd(30)} ${String(list.length).padStart(5)} 行`)
  }
  await client.query('COMMIT')
  console.log(`\n✅ 内容层迁移完成：${total} 行 → PG（schema ${SCHEMA}）`)
} catch (err) {
  try {
    await client.query('ROLLBACK')
  } catch {
    /* 已经提交过 */
  }
  console.error('❌ 迁移失败：', err.message)
  process.exit(1)
} finally {
  await client.end()
}
