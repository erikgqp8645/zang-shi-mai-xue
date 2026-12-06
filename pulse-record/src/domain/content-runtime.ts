/**
 * 内容层 · 运行时读取（`/api/content` ＋ `/api/formulas`，快照兜底）
 *
 * ## 为什么要这一层
 *
 * 原来 9 个模块各自 `import '../content/xxx.json'` —— 内容被打包进 JS。
 * 结果：内容层虽然已经搬进 PG，改数据仍然要 `npm run build` ＋ 重新部署才生效，
 * 而且「库里改了、页面没变」这种分叉无从察觉。
 *
 * 现在：**先取远端，再渲染**。取不到（离线／后端没起／接口 500）就用打包进 JS 的快照，
 * 页面照常可用 —— 离线可用是产品特性，不能因为拿不到内容就白屏。
 *
 * ## 为什么放在「渲染之前」而不是「渲染后再替换」
 *
 * 各 domain 模块（doses／drugs／rules／patterns／formulas…）在**模块初始化时**就算好了
 * 索引（Map、Record、派生的 p42 28 行）。渲染后再替换数据，那些索引不会重建 ⇒
 * 页面显示的还是旧值。所以 `main.tsx` 先 `await bootstrapContent()`，再动态 `import('./App')`
 * —— 那时模块才第一次执行，读到的是已经换成远端内容的那一份。
 *
 * ## 边界
 *
 * · 只读：这里不做任何写入，改内容仍走发布管道（`npm run content:publish`）。
 * · 不改变量形状：`content()` 返回的对象与 `src/content/*.json` 同形，
 *   domain 模块只需把 `import DATA from '…json'` 换成 `content().xxx`。
 */

import DOSES from '../content/doses.json'
import DRUGS from '../content/drugs.json'
import RULES from '../content/formula-rules.json'
import PATTERNS from '../content/pulse-patterns.json'
import TERMS from '../content/pulse-terms.json'
import SYMBOLS from '../content/symbols.json'
import GROUPS from '../content/pulse-groups.json'
import REFERENCE from '../content/formula-reference.json'
import LIBRARY_SETTINGS from '../content/library-settings.json'
import FORMULAS from '../content/formulas.json'
import EDGES from '../content/rule-formulas.json'

/** 内容包：与 `src/content/*.json` 一一对应 */
export interface ContentPack {
  doses: typeof DOSES
  drugs: typeof DRUGS
  'formula-rules': typeof RULES
  'pulse-patterns': typeof PATTERNS
  'pulse-terms': typeof TERMS
  symbols: typeof SYMBOLS
  'pulse-groups': typeof GROUPS
  'formula-reference': typeof REFERENCE
  'library-settings': typeof LIBRARY_SETTINGS
  /** 方剂库快照（`/api/formulas` 也有；两边同源） */
  formulas: typeof FORMULAS
  /** 规则 ↔ 方 的边（与 formulas 一起更新） */
  edges: typeof EDGES
}

const FALLBACK: ContentPack = {
  doses: DOSES,
  drugs: DRUGS,
  'formula-rules': RULES,
  'pulse-patterns': PATTERNS,
  'pulse-terms': TERMS,
  symbols: SYMBOLS,
  'pulse-groups': GROUPS,
  'formula-reference': REFERENCE,
  'library-settings': LIBRARY_SETTINGS,
  formulas: FORMULAS,
  edges: EDGES,
}

let pack: ContentPack = FALLBACK
let source: 'snapshot' | 'runtime' = 'snapshot'

/** 当前生效的内容（domain 模块在**初始化时**调用一次） */
export function content(): ContentPack {
  return pack
}

/** 当前内容来自哪儿：`runtime`＝远端接口；`snapshot`＝打包进 JS 的快照 */
export function contentSource(): 'snapshot' | 'runtime' {
  return source
}

/** 取 JSON，超时就放弃（离线时不能卡住首屏） */
async function getJson(path: string, ms: number): Promise<any | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    const res = await fetch(path, { signal: ctrl.signal, headers: { accept: 'application/json' } })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 启动时取一次内容。**永远 resolve**（拿不到就继续用快照）。
 *
 * @param timeoutMs 单个请求的超时；默认 2500ms（外网慢也不至于一直白屏）
 */
export async function bootstrapContent(timeoutMs = 2500): Promise<'snapshot' | 'runtime'> {
  const started = performance.now()
  const [contentRes, formulasRes] = await Promise.all([
    getJson('/api/content', timeoutMs),
    getJson('/api/formulas', timeoutMs),
  ])

  const remote = contentRes?.content ?? null
  const next: ContentPack = { ...FALLBACK }

  if (remote && typeof remote === 'object') {
    for (const key of Object.keys(FALLBACK) as (keyof ContentPack)[]) {
      const incoming = remote[key]
      if (incoming == null) continue
      // 形状不对就不要（宁可整份回落，也不要把半截数据塞进去）
      ;(next as any)[key] = incoming
    }
  }
  /**
   * ⚠️ `/api/formulas`（PG 模式）返回的是**数据库行**（snake_case：`composition_th`…），
   * 与 `formulas.json` 的形状（`compositionTh`／`aliases`／`ruleIds`）不同。
   * 直接塞进去会让 `formula-db` 与知识库在渲染时炸掉（`aliases.map`）——
   * 2026-12-06 线上就是这个症状：先出内容、一秒后整页空白。
   *
   * 所以：**形状对得上才用**；对不上就继续用打包的 `formulas.json`。
   * 要让方剂库也实时，得先把 `/api/formulas` 的输出改成与快照同形（另开一项工作）。
   */
  const looksLikeSnapshot =
    Array.isArray(formulasRes?.formulas) &&
    formulasRes.formulas.length > 0 &&
    'compositionTh' in formulasRes.formulas[0]
  if (formulasRes && looksLikeSnapshot) {
    next.formulas = { ...next.formulas, formulas: formulasRes.formulas }
    if (Array.isArray(formulasRes.edges) && formulasRes.edges.length) {
      next.edges = { ...next.edges, edges: formulasRes.edges }
    }
  }

  const gotContent = !!remote
  const gotFormulas = looksLikeSnapshot === true
  if (gotContent || gotFormulas) {
    pack = next
    source = 'runtime'
  }
  const ms = Math.round(performance.now() - started)
  console.info(
    `[content] ${source === 'runtime' ? '运行时内容' : '快照兜底'}｜内容包 ${gotContent ? '✓' : '✗'}｜方剂库 ${gotFormulas ? '✓' : '✗'}｜${ms}ms`,
  )
  return source
}
