/**
 * 方剂库读取（/api/formulas）
 *
 * · `PULSE_STORE=pg`      → 走 PG 函数 `formulas_read`（server/formulas-read.sql）
 * · 其它（本地/单机）      → 读构建产物 `dist/content/formulas.json`（或 src/content）
 *
 * 为什么两边都要能读：线上生产是 PG；本地开发通常没连 PG，也不该为了看一眼方剂去连线上库。
 * 返回形状统一成 `{ formulas, aliases, rules, edges, rule_drugs, patterns }`。
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const STORE = process.env.PULSE_STORE ?? 'sqlite'
const ROOT = join(import.meta.dirname, '..')

export const FORMULAS_SOURCE = STORE === 'pg' ? 'pg' : 'snapshot'

/** 快照目录：服务器上只有 dist/content */
function contentDir() {
  const dist = join(ROOT, 'dist', 'content')
  if (existsSync(join(dist, 'formulas.json'))) return dist
  return join(ROOT, 'src', 'content')
}

function readJson(name, fallback) {
  const p = join(contentDir(), name)
  if (!existsSync(p)) return fallback
  return JSON.parse(readFileSync(p, 'utf8'))
}

export async function readFormulas() {
  if (STORE === 'pg') {
    const { rpc } = await import('./pg-client.mjs')
    const pack = await rpc('formulas_read', { p_owner: '', p_args: {} })
    return {
      source: 'pg',
      formulas: pack?.formulas ?? [],
      aliases: pack?.aliases ?? [],
      rules: pack?.rules ?? [],
      edges: pack?.edges ?? [],
      rule_drugs: pack?.rule_drugs ?? [],
      patterns: pack?.patterns ?? [],
    }
  }

  const snap = readJson('formulas.json', { formulas: [] })
  const edges = readJson('rule-formulas.json', { edges: [] })
  return {
    source: 'snapshot',
    formulas: snap.formulas ?? [],
    aliases: (snap.formulas ?? []).flatMap((f) =>
      (f.aliases ?? []).map((a) => ({ formula_id: f.id, source: a.source, name: a.name })),
    ),
    rules: readJson('formula-rules.json', { rules: [] }).rules ?? [],
    edges: edges.edges ?? [],
    rule_drugs: [],
    patterns: [],
  }
}
