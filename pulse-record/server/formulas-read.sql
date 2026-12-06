-- 方剂库读取（供 /api/formulas 与快照拉取用）
--
-- ## 形状：**与 `src/content/formulas.json` 完全一致**（2026-12-06 起）
--
-- 以前这里返回的是数据库原样行（`composition_th` / `p42_no` …），前端拿到后要再转一次；
-- 2026-12-06 线上因为「一次转、一次不转」直接白屏（`undefined.map`）⇒ 改成
-- **接口就按快照形状出**，前端与快照拉取脚本都不用再猜。
--
-- · 字段全部驼峰（`compositionTh`／`p42No`／`doseId`…）
-- · `aliases` / `ruleIds` 嵌进每一条方，顺序与 `export-formulas-json.py` 一致
-- · `drugName` ＝ 该方在「讲稿 2010」那条别名（快照同款规则）
-- · `p42Indication` 不落库，这里现拼（真源是 pulse／symptom／adjust 三列）
-- · `edges` 用驼峰 `ruleId` / `formulaId` / `writing`（对齐 `rule-formulas.json`）
--
-- 原始的六个表数组（aliases／rules／rule_drugs／patterns）**继续返回**，
-- 供计数与后台使用；前端只用 `formulas` 与 `edges`。
--
-- 返回值统一包成 jsonb 对象：postgREST 对 SQL NULL／标量不给 body，会变成 {}。

CREATE OR REPLACE FUNCTION formulas_read(p_owner text, p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
SELECT jsonb_build_object(
  'formulas', COALESCE((
    SELECT jsonb_agg(
             jsonb_build_object(
               'id', f.id,
               'name', f.name,
               'baseName', COALESCE(f.base_name, ''),
               'qualifier', COALESCE(f.qualifier, ''),
               'relation', COALESCE(f.relation, ''),
               'p42No', f.p42_no,
               -- ⚠️ 空的时候要出**空串**而不是 null：快照（export-formulas-json.py）就是空串，
               --    两边不一致对拍就红一片（2026-12-06 实测 61 条）
               'p42Indication', concat_ws('；',
                   nullif(f.p42_pulse, ''),
                   nullif(f.p42_symptom, ''),
                   nullif(f.p42_adjust, '')),
               'p42Pulse', COALESCE(f.p42_pulse, ''),
               'p42Symptom', COALESCE(f.p42_symptom, ''),
               'p42Adjust', COALESCE(f.p42_adjust, ''),
               'doseId', f.dose_id,
               'drugName', COALESCE((
                   SELECT a.name FROM formula_aliases a
                   WHERE a.formula_id = f.id AND a.source = '讲稿 2010'
                   ORDER BY a.name LIMIT 1), ''),
               'compositionTh', COALESCE(f.composition_th, ''),
               'compositionDraft', COALESCE(f.composition_draft, ''),
               'science', COALESCE(f.science, ''),
               'usage', COALESCE(f.usage, ''),
               'adjustments', COALESCE(f.adjustments, ''),
               'contraindications', COALESCE(f.contraindications, ''),
               'note', COALESCE(f.note, ''),
               'aliases', COALESCE((
                   SELECT jsonb_agg(jsonb_build_object('source', a.source, 'name', a.name)
                                    ORDER BY a.source, a.name)
                   FROM formula_aliases a WHERE a.formula_id = f.id), '[]'::jsonb),
               'ruleIds', COALESCE((
                   SELECT jsonb_agg(DISTINCT e.rule_id)
                   FROM rule_formulas e WHERE e.formula_id = f.id), '[]'::jsonb)
             )
             ORDER BY COALESCE(f.p42_no, 999), f.name
           )
    FROM formulas f), '[]'::jsonb),

  'edges', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'ruleId', e.rule_id,
             'formulaId', e.formula_id,
             'writing', e.writing)
           ORDER BY e.rule_id, e.writing)
    FROM rule_formulas e), '[]'::jsonb),

  -- 原样返回（计数／后台用；前端不读这几份）
  'aliases',   COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.formula_id, a.source) FROM formula_aliases a), '[]'::jsonb),
  'rules',     COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM formula_rules r), '[]'::jsonb),
  'rule_drugs', COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.rule_id, d.drug_id) FROM formula_rule_drugs d), '[]'::jsonb),
  'patterns',  COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.rule_id) FROM formula_rule_patterns p), '[]'::jsonb)
);
$$;
