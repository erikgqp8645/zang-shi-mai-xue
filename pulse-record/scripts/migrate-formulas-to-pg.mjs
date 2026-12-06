#!/usr/bin/env node
/**
 * 把方剂库（5 张表）搬进 PostgreSQL。
 *
 *   在服务器上跑（PG 只监听 127.0.0.1）：
 *     cd /opt/pulse-record && set -a && . /etc/pulse-record.env && set +a \
 *       && node scripts/migrate-formulas-to-pg.mjs [--dry-run] [--model exports/formula-model.json]
 *
 * 输入：`exports/formula-model.json`（归一后的模型，129 行）＋ `src/content/formula-rules.json`
 *      ＋ `src/content/pulse-patterns.json`。**不读 Excel**（Excel 是给人看的视图）。
 *
 * 幂等：先 TRUNCATE 这 5 张表再整份写入 —— 方剂库是**派生数据**，重建即可重来。
 */
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Client } from 'pg'

// 内容文件优先读 **dist/content**（部署产物，每次 build 由 src/content 复制而来）；
// 没有（本地还没 build）才回退 src/content。
// ⚠️ 反过来会踩坑：服务器上残留过一份 11-13 的 src/content，导致灌库读到旧组成（2026-11-30 实测）。
const CONTENT = existsSync('dist/content/formula-rules.json') ? 'dist/content' : 'src/content'

const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const modelPath = (() => {
  const i = args.indexOf('--model')
  return i >= 0 ? args[i + 1] : 'exports/formula-model.json'
})()

const url = process.env.PULSE_PG_URL
if (!url) {
  console.error('缺 PULSE_PG_URL（先 set -a && . /etc/pulse-record.env && set +a）')
  process.exit(1)
}
if (!existsSync(modelPath)) {
  console.error(`找不到模型文件：${modelPath}（先在本地跑 export-formula-master.py --full 并上传）`)
  process.exit(1)
}

const model = JSON.parse(readFileSync(modelPath, 'utf8'))
const rules = JSON.parse(readFileSync(`${CONTENT}/formula-rules.json`, 'utf8')).rules
const patterns = JSON.parse(readFileSync(`${CONTENT}/pulse-patterns.json`, 'utf8')).patterns

const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v))

/** 规范名 → (基名, 限定)：与本地建库 split_base 同一规则 */
function splitBase(n) {
  const m = /^([^（(]+)[（(](.+?)[）)]\s*$/.exec(n || '')
  return m ? [m[1].trim(), m[2].trim()] : [(n || '').trim(), '']
}
const now = Date.now()

/** 名字 → id（与本地建库同一条规则：优先成方 id、再讲稿 id、最后按完整名字算哈希） */
const doses = JSON.parse(readFileSync(`${CONTENT}/doses.json`, 'utf8')).doses
const drugs = JSON.parse(readFileSync(`${CONTENT}/drugs.json`, 'utf8')).drugs
const doseByName = new Map(doses.map((d) => [d.name, d]))
const sciByDoseId = new Map((JSON.parse(readFileSync(`${CONTENT}/doses.json`, 'utf8')).sciences || []).map((x) => [x.id, x.ratio || '']))
const sciCode = JSON.parse(readFileSync(`${CONTENT}/doses.json`, 'utf8')).scienceByDoseId || {}
const drugByName = new Map(drugs.map((d) => [d.name, d]))
const byName = new Map(model.rows.map((r) => [r['规范名'], r]))
/**
 * 讲义 p42 原表的用字（如「知柏六味地黄」）。
 * 规范名被人工改写过（「知柏六味地黄」→「知柏六味桂」）时，规则里写的仍是**原文写法**，
 * 所以这张表要作为别名一起写进去，否则那一条规则解析不出来（2026-12-06 实测 1 条）。
 */
const p42NameByNo = new Map(
  JSON.parse(readFileSync(`${CONTENT}/formula-reference.json`, 'utf8')).rows.map((r) => [r.no, r.name]),
)

function fid(name, dose, drug) {
  if (dose && doseByName.has(dose)) return doseByName.get(dose).id
  if (drug && drugByName.has(drug)) return drugByName.get(drug).id
  return 'f-' + createHash('md5').update(name.replace(/\s+/g, '')).digest('hex').slice(0, 10)
}

async function main() {
  const c = new Client({ connectionString: url })
  await c.connect()
  try {
    const ddl = readFileSync('server/schema-formulas-pg.sql', 'utf8')
    if (dry) {
      console.log('（dry-run）会执行 DDL 并写入：')
      console.log(`  formulas ${model.rows.length} ／ rules ${rules.length} ／ patterns ${Object.keys(patterns).length}`)
      return
    }
    await c.query('BEGIN')
    await c.query(ddl)

    await c.query('TRUNCATE formula_rule_drugs, formula_rule_patterns, rule_formulas, formula_aliases, formulas, formula_rules CASCADE')

    // ---- formulas ----
    const nameToId = new Map()
    const aliasToId = new Map()   // 讲稿/同和堂的**原名**也要能反查（规则里写的是这些名字）
    for (const r of model.rows) {
      const name = r['规范名']
      const dose = r['别名2（同和堂版）'] || (doseByName.has(name) ? name : '')
      const drug = r['别名1（讲稿 2010）'] || (drugByName.has(name) ? name : '')
      const id = fid(name, dose, drug)
      nameToId.set(name, id)
      const d = doseByName.get(dose) || {}
      await c.query(
        `INSERT INTO formulas
          (id,name,base_name,qualifier,relation,p42_no,p42_pulse,p42_symptom,p42_adjust,
           dose_id,composition_th,composition_draft,science,usage,adjustments,contraindications,note,
           created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18)`,
        [
          id, name, ...splitBase(name), r['关系（自动）'] || null, num(r['讲义 p42 行号']),
          r['脉象'] || '', r['症状'] || '', r['p42 加减'] || '',
          d.id || null, d.composition || '', r['讲稿组成（比例制）'] || '',
          sciByDoseId.get(sciCode[d.id]) || r['科中比例'] || '',
          r['服法'] || '', r['讲稿 加减'] || '', r['禁忌'] || '', r['备注'] || '',
          now,
        ],
      )
      // 与本地 SQLite 建库同一条规则：规范名那条的 source 看它是哪套资料的名字
      const srcOfName = r['讲义 p42 行号']
        ? '讲义 p42'
        : d.id ? '同和堂版' : drugByName.has(drug) ? '讲稿 2010' : '讲义 p44'
      const p42no = Number(r['讲义 p42 行号'] || 0)
      const p42name = p42no ? p42NameByNo.get(p42no) : null
      for (const [src, nm] of [[srcOfName, name], ['讲稿 2010', drug], ['同和堂版', dose], ['讲义 p42', p42name]]) {
        if (nm) {
          aliasToId.set(nm, id)
          await c.query(
            `INSERT INTO formula_aliases (formula_id,source,name) VALUES ($1,$2,$3)
             ON CONFLICT DO NOTHING`,
            [id, src, nm],
          )
        }
      }
    }

    // ---- rules + patterns ----
    for (const r of rules) {
      await c.query(
        `INSERT INTO formula_rules (id,route,condition,therapy,kind,wuxing,side,always,visible,adds,source,quote,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)`,
        [
          r.id, r.route || '', r.condition || '', r.therapy || '', r.kind || null,
          r.wuxing || null, r.side || null, !!r.always, r.visible !== false,
          (r.adds || []).join('、'), r.source || '', r.quote || '', now,
        ],
      )
      for (const dg of r.drugs || []) {
        await c.query('INSERT INTO formula_rule_drugs (rule_id,drug_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [r.id, dg])
      }
      const p = patterns[r.id]
      if (p) {
        await c.query(
          `INSERT INTO formula_rule_patterns (rule_id,title,cells,relations,source,created_at,updated_at)
           VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$6)`,
          [r.id, p.title || '', JSON.stringify(p.cells || []), JSON.stringify(p.relations || []), p.source || '', now],
        )
      }
    }

    // ---- 规则 ↔ 方（写法 → 方）----
    const keyOf = (n) =>
      n.replace(/[（(].*?[）)]/g, '').replace(/＋/g, '+').split(/\s*\+\s*/)[0]
        .replace(/([一二三四五六七八九十])号/g, (m, c1) => ({ 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }[c1] + '号'))
        .replace(/\s+/g, '').replace(/(饮子|汤|散|丸|饮|丹|方)$/, '').trim()
    const keyMap = new Map()
    for (const [name, id] of [...nameToId, ...aliasToId]) keyMap.set(keyOf(name), id)
    let edges = 0
    let unresolved = 0
    for (const r of rules) {
      for (const w of r.formulas || []) {
        const fid2 = nameToId.get(w) || aliasToId.get(w) || keyMap.get(keyOf(w)) || null
        if (!fid2) { unresolved += 1; console.log('  未解析写法：', w, '（规则', r.id, '）') }
        await c.query(
          'INSERT INTO rule_formulas (rule_id,formula_id,writing) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
          [r.id, fid2, w],
        )
        edges += 1
      }
    }

    await c.query('COMMIT')

    const q = async (s) => (await c.query(s)).rows[0].n
    console.log('✓ 已写入 PG')
    for (const t of ['formulas', 'formula_aliases', 'formula_rules', 'rule_formulas', 'formula_rule_drugs', 'formula_rule_patterns']) {
      console.log(`  ${t.padEnd(20)} ${await q(`SELECT count(*)::int n FROM ${t}`)}`)
    }
    console.log(`  规则里的方名写法 ${edges} 条，未解析 ${unresolved} 条`)
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    await c.end()
  }
}

main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
