-- 方剂库 · 5 张表（2026-11-21 建，2026-11-30 按范式加固）
--
-- 为什么是 5 张而不是 1 张：
--   一个方被多条规则引用、一条规则也命中多个方（61 条规则共 136 次引用），
--   这是多对多。压成一张表就得把方名和组成复制多份，改一处漏三处。
--
-- 表之间的关系：
--   formulas ──< formula_aliases        一个方有多个写法（讲稿/同和堂/p42/p44）
--   formulas ──< rule_formulas >── formula_rules     多对多（带原文写法）
--   formula_rules ──1:N── formula_rule_drugs          规则关联的讲稿方剂 id（多值拆表）
--   formula_rules ──1:1── formula_patterns            脉象图（50 条规则有图）
--
-- 设计取舍（这些「不规范」是**故意**的）：
--   · 组成一律存**原文串**，不拆味：两套资料单位不同（比例制 / 克），拆了就要换算
--   · `adjustments` / `adds` 也存原文串，只作展示，**不作查询条件**
--   · `relation` / `base_name` / `qualifier` 是**脚本算出来的派生列**（由 formula-model 写入），
--     任何手改都会被下次重建覆盖；自检脚本会比对
--   · `dose_id` 指向的成方还在 `src/content/doses.json`（内容层尚未并入本库），
--     因此这里**不加外键**，只保留列并在注释里写明

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS formulas (
  id                TEXT PRIMARY KEY,     -- 稳定 id：优先沿用成方 id / 讲稿 id
  name              TEXT NOT NULL UNIQUE, -- 规范名（唯一；同一方不建两行）
  base_name         TEXT,                 -- 【派生】基名（去限定括注）
  qualifier         TEXT,                 -- 【派生】限定（如「五脏疗法」「中焦方」）
  relation          TEXT                  -- 【派生】同一方·组成一致 / 同方·别名写法 / 加减方 / 单套
                    CHECK (relation IS NULL OR relation IN (
                      '同一方·组成一致','同方·别名写法','加减方','组成差异大（需核）',
                      '仅同和堂有组成','仅同和堂','仅讲稿有组成','仅 p44 条目',
                      '仅 p42 有方名（两套资料未载组成）')),
  p42_no            INTEGER UNIQUE        -- 讲义 p42 行号（1..28，只有 28 行有）
                    CHECK (p42_no IS NULL OR p42_no BETWEEN 1 AND 28),
  p42_pulse         TEXT,                 -- 讲义 p42 · 脉象
  p42_symptom       TEXT,                 -- 讲义 p42 · 症状
  p42_adjust        TEXT,                 -- 讲义 p42 · 加减
  dose_id           TEXT,                 -- 同和堂成方 id（外部引用：见文件头说明，不加外键）
  composition_th    TEXT,                 -- 同和堂版 · 克（原文串）
  composition_draft TEXT,                 -- 讲稿 2010 · 比例制（原文串）
  science           TEXT,                 -- 科中（科学中药）比例（原文串）
  usage             TEXT,                 -- 服法（讲稿原文）
  adjustments       TEXT,                 -- 加减（讲稿原文；原文串，不作查询条件）
  contraindications TEXT,                 -- 禁忌（讲稿原文）
  note              TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS formula_aliases (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  formula_id TEXT NOT NULL REFERENCES formulas(id) ON DELETE CASCADE,
  source     TEXT NOT NULL CHECK (source IN ('讲义 p42','讲稿 2010','同和堂版','讲义 p44')),
  name       TEXT NOT NULL,
  UNIQUE (formula_id, source, name)
);

CREATE TABLE IF NOT EXISTS formula_rules (
  id      TEXT PRIMARY KEY,
  route   TEXT,
  condition TEXT,
  therapy TEXT,
  kind    TEXT CHECK (kind IS NULL OR kind IN ('主线','挡路','加味','禁忌')),
  wuxing  TEXT CHECK (wuxing IS NULL OR wuxing IN ('木','火','土','金','水')),
  side    TEXT CHECK (side IS NULL OR side IN ('左手','右手','双手相兼','尺肾')),
  always  INTEGER NOT NULL DEFAULT 0 CHECK (always IN (0,1)),
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1)),
  adds    TEXT,                           -- 添加药（原文串）
  source  TEXT,
  quote   TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_formulas (
  rule_id    TEXT NOT NULL REFERENCES formula_rules(id) ON DELETE CASCADE,
  formula_id TEXT REFERENCES formulas(id) ON DELETE SET NULL,  -- 解析不到时留空，writing 照样保留
  writing    TEXT NOT NULL,                 -- 原文里的方名写法
  PRIMARY KEY (rule_id, writing)
);

-- 规则关联的讲稿方剂 id（原来挤在 formula_rules.drugs 的逗号串里 —— 多值违反 1NF）
CREATE TABLE IF NOT EXISTS formula_rule_drugs (
  rule_id TEXT NOT NULL REFERENCES formula_rules(id) ON DELETE CASCADE,
  drug_id TEXT NOT NULL,
  PRIMARY KEY (rule_id, drug_id)
);

CREATE TABLE IF NOT EXISTS formula_patterns (
  rule_id   TEXT PRIMARY KEY REFERENCES formula_rules(id) ON DELETE CASCADE,
  title     TEXT,
  cells     TEXT,                          -- JSON：格子（部位/取法/左右/符号）
  relations TEXT,                          -- JSON：关系判定
  source    TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alias_name ON formula_aliases(name);
CREATE INDEX IF NOT EXISTS idx_rule_formula ON rule_formulas(formula_id);
CREATE INDEX IF NOT EXISTS idx_rule_drug ON formula_rule_drugs(drug_id);
