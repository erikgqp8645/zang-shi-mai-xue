# ADR-001 · 数据库选型：生产用自建 PostgreSQL，CloudBase 作备选

- 状态：**已采纳**（2026-11-30 记录）
- 相关：`docs/cloudbase-migration.md`、`docs/miniprogram-release-checklist.md`、`AGENTS.md` 的「数据库分工」

## 背景

云上同时存在两套候选：

| 候选 | 是什么 |
|---|---|
| **自建 PostgreSQL** | 京东云服务器 `127.0.0.1:5432`，库 `pulse_record`，与网站同机 |
| **CloudBase（腾讯云开发）** | 托管 PG，通过 `@cloudbase/node-sdk` 的 `rdb()` 走 RPC；小程序可用 `wx.cloud.callFunction` |

网站与小程序共用同一个后端 API，数据库只该有一套（除非明确接受双写代价）。

## 决策

**生产用自建 PostgreSQL**；CloudBase 保留为**小程序发布时的备选**，不双写。

理由（按权重）：

1. **同机部署**：网站就跑在这台机器上，数据库走 `127.0.0.1`，没有跨境/跨云链路成本。
2. **开通成本**：CloudBase 需要「账号关联 → 环境转换」两步（小程序侧表现为 `-501000 INVALID_ENV`），当时没走完，也**没有配置任何 `PULSE_CB_*` 凭证**。
3. **代码本来就是双通路**：`server/pg-client.mjs` 按 `PULSE_PG_URL` 是否存在自动选「本地直连 / CloudBase SDK」，切换只动环境变量。

## 后果

**好的**：

- 延迟低、可运维（SSH、备份、`VACUUM`/`pg_dump` 都能自己控）
- 依赖少：一台机器 + 一个 PG，不需要额外云服务的网络与鉴权

**代价（必须认）**：

- **两个云、两份内容**：内容层曾在 CloudBase 建过 `content_*` 18 张表、6 个函数、2 版 1473 行，但线上读的是快照 ⇒ CloudBase 那份是**空转的第二真相**，且已开始不一致
- **小程序上线要多绕一步**：个人主体 request 必须 HTTPS + ICP 备案；CloudBase 的 `callFunction` 才免合法域名校验
- **切换时要重跑**：PG 函数、数据迁移、小程序传输层都要重新验证

## 什么时候应该切到 CloudBase

| 条件 | 判断 |
|---|---|
| 小程序要上线，而备案还没下来 | **切** —— `callFunction` 不走合法域名校验，能先跑通 |
| 想托管免运维、弹性伸缩 | 切，但要接受 `SHARED` 实例**不给连接地址**，只能走 RPC；函数里不能建生成列 |
| 只是网站自用、数据量很小 | **不切** —— 同机 PostgreSQL 更简单 |

## 切换清单（按顺序）

1. CloudBase 建 PG 环境，拿 `PULSE_CB_ENV` + 密钥写进 `/etc/pulse-record.env`；
   **不要设 `PULSE_PG_URL`**（代码据此走 SDK 通路）。
2. 在这套环境执行 `server/schema-pg.sql` 与 `server/pg-functions.sql`。
3. 迁移患者数据（`scripts/migrate-sqlite-to-pg.mjs` 换成对应数据源）。
4. 内容层二选一：
   - 重新发布 `content_*` 并设 `PULSE_CONTENT=pg`；或
   - 继续 `PULSE_CONTENT=snapshot`（读 `dist/content/*.json`）。
5. 小程序传输层切 `wx.cloud.callFunction`（`server/wechat.mjs` 已留好）。
6. 回归：`npm test`（441 项）＋ 线上 `/api/health`、`/api/content`、`/api/formulas` 逐一验。

## 判断依据（可复现）

```bash
# 生产用的是哪套
curl -s https://1868788.xyz/api/health        # {"db":"PostgreSQL（自建／直连）", ...}
# pg 模式下会不会碰 SQLite
grep -rn "node:sqlite" server/*.mjs           # 只有 db.mjs（sqlite 分支）
# 有没有 CloudBase 凭证
grep -c "^PULSE_CB_" /etc/pulse-record.env    # 0
```

## 附：SQLite 的定位（同一个问题的另一半）

| 场景 | 库 | 说明 |
|---|---|---|
| 线上 | PostgreSQL | `PULSE_STORE=pg` |
| 本地开发 / e2e | SQLite | 零依赖、起得快 |
| Windows 桌面版 | SQLite | 离线单机是产品特性 |

服务器上遗留的 `/var/lib/pulse-record/history.sqlite` 已于 2026-11-30 备份到
`/backup/history.sqlite.retired-20261130` 后删除。
