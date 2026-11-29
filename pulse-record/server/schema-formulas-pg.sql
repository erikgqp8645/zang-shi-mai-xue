-- 方剂库 · 5 张表（PostgreSQL 版）
--
-- 与 scripts/schema-formulas.sql（本地派生库 SQLite）**同构**，但方言不同：
--   · 布尔用 boolean，时间戳用 bigint 毫秒（与项目其它表一致，前端 Number() 直接比）
--   · 「脉象/症状/加减」是真源，`p42_indication` 改成**生成列**由三者拼出，
--     避免同一事实存两份（SQLite 版是普通列）
--   · `formula_rule_drugs` 把原来逗号串里的讲稿方剂 id 拆成行（1NF）
--
-- ⚠️ 脉象图那张表叫 `formula_rule_patterns`，**不能**叫 formula_patterns ——
--    项目里 `formula_patterns` 已被占用：那是「使用者手改的脉象图覆盖层」（按 owner 隔离）。
--
-- 谁写这张库：构建期脚本（scripts/migrate-formulas-to-pg.mjs）。
-- 网站端暂时仍读 `formulas.json` 快照；要切到 PG 只需改读取层。

CREATE TABLE IF NOT EXISTS formulas (
  id                text PRIMARY KEY,
  name              text NOT NULL UNIQUE,
  base_name         text,
  qualifier         text,
  relation          text CHECK (relation IS NULL OR relation IN (
                      '同一方·组成一致','同方·别名写法','加减方','组成差异大（需核）',
                      '仅同和堂有组成','仅同和堂','仅讲稿有组成','仅 p44 条目',
                      '仅 p42 有方名（两套资料未载组成）')),
  p42_no            integer UNIQUE CHECK (p42_no IS NULL OR (p42_no >= 1 AND p42_no <= 28)),
  p42_pulse         text,
  p42_symptom       text,
  p42_adjust        text,
  -- 「对应脉象及加减」**不存**：真源是上面三列，读的时候现拼
  --   （PG 的生成列要求表达式 immutable，concat_ws 是 stable ⇒ 建不了；
  --     读函数的返回里用 concat_ws 拼一次，效果一样且不会有两份真相）
  dose_id           text,           -- 外部引用：成方还在 content 层，暂不加外键
  composition_th    text,
  composition_draft text,
  science           text,
  usage             text,
  adjustments       text,
  contraindications text,
  note              text,
  created_at        bigint NOT NULL,
  updated_at        bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS formula_aliases (
  id         bigserial PRIMARY KEY,
  formula_id text NOT NULL REFERENCES formulas(id) ON DELETE CASCADE,
  source     text NOT NULL CHECK (source IN ('讲义 p42','讲稿 2010','同和堂版','讲义 p44')),
  name       text NOT NULL,
  UNIQUE (formula_id, source, name)
);

CREATE TABLE IF NOT EXISTS formula_rules (
  id         text PRIMARY KEY,
  route      text,
  condition  text,
  therapy    text,
  kind       text CHECK (kind IS NULL OR kind IN ('主线','挡路','加味','禁忌')),
  wuxing     text CHECK (wuxing IS NULL OR wuxing IN ('木','火','土','金','水')),
  side       text CHECK (side IS NULL OR side IN ('左手','右手','双手相兼','尺肾')),
  always     boolean NOT NULL DEFAULT false,
  visible    boolean NOT NULL DEFAULT true,
  adds       text,
  source     text,
  quote      text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_formulas (
  rule_id    text NOT NULL REFERENCES formula_rules(id) ON DELETE CASCADE,
  formula_id text REFERENCES formulas(id) ON DELETE SET NULL,
  writing    text NOT NULL,
  PRIMARY KEY (rule_id, writing)
);

CREATE TABLE IF NOT EXISTS formula_rule_drugs (
  rule_id text NOT NULL REFERENCES formula_rules(id) ON DELETE CASCADE,
  drug_id text NOT NULL,
  PRIMARY KEY (rule_id, drug_id)
);

CREATE TABLE IF NOT EXISTS formula_rule_patterns (
  rule_id    text PRIMARY KEY REFERENCES formula_rules(id) ON DELETE CASCADE,
  title      text,
  cells      jsonb,
  relations  jsonb,
  source     text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_formula_aliases_name ON formula_aliases(name);
CREATE INDEX IF NOT EXISTS idx_rule_formulas_formula ON rule_formulas(formula_id);
CREATE INDEX IF NOT EXISTS idx_formula_rule_drugs_drug ON formula_rule_drugs(drug_id);
