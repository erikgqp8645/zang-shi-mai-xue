-- 方剂库读取（供 /api/formulas 与快照拉取用）
--
-- 一次返回 6 张表的内容；`p42_indication` 不落库，这里现拼（真源是三列）。
-- 返回值统一包成 jsonb 对象：postgREST 对 SQL NULL／标量不给 body，会变成 {}。

CREATE OR REPLACE FUNCTION formulas_read(p_owner text, p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
WITH f AS (
  SELECT to_jsonb(x) || jsonb_build_object(
           'p42_indication',
           nullif(concat_ws('；',
             nullif(x.p42_pulse, ''),
             nullif(x.p42_symptom, ''),
             nullif(x.p42_adjust, '')), '')
         ) AS j
  FROM formulas x
)
SELECT jsonb_build_object(
  'formulas', COALESCE((SELECT jsonb_agg(j ORDER BY COALESCE((j->>'p42_no')::int, 999), j->>'name') FROM f), '[]'::jsonb),
  'aliases',  COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.formula_id, a.source) FROM formula_aliases a), '[]'::jsonb),
  'rules',    COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM formula_rules r), '[]'::jsonb),
  'edges',    COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.rule_id, e.writing) FROM rule_formulas e), '[]'::jsonb),
  'rule_drugs', COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.rule_id, d.drug_id) FROM formula_rule_drugs d), '[]'::jsonb),
  'patterns', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.rule_id) FROM formula_rule_patterns p), '[]'::jsonb)
);
$$;
