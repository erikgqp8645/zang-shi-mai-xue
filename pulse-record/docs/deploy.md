# 部署 —— 臧氏脉学 · 脉象记录表生成器

网站端的部署手册。**小程序端不走这条路**（小程序发布见微信公众平台，见本文最后一节）。

- [0. 先看这张表](#0-先看这张表)
- [1. 备案：整条时间线的关键路径](#1-备案整条时间线的关键路径)
- [2. 服务器初始化](#2-服务器初始化)
- [3. 日常运维](#3-日常运维)
- [4. 备份与恢复演练](#4-备份与恢复演练)
- [5. 域名与微信后台配置](#5-域名与微信后台配置)
- [6. 小程序发布清单](#6-小程序发布清单)
- [7. 迁到 CloudBase](#7-迁到-cloudbase)

---

## 0.0 服务器与登录（京东云）

| 项 | 值 |
|---|---|
| 云厂商 | **京东云**（不是腾讯云；腾讯云那条线只用于 CloudBase 的 PG／云开发） |
| SSH | `ssh jdy24`（`~/.ssh/cindy.conf` 里的别名 → `117.72.75.250`） |
| 钥匙 | `~/.ssh/cindy`，**有口令** |

⚠️ **钥匙有口令 ⇒ 必须先进 ssh-agent**，否则会报 `Permission denied (publickey,password)`：

```bash
ssh-add --apple-use-keychain ~/.ssh/cindy   # 输一次口令，之后存钥匙串
ssh-add -l                                   # 确认列表里有 XKxlm1… 这把
```

`cindy.conf` 已给 `jdy24` 配了 `AddKeysToAgent yes` / `UseKeychain yes`。
症状对照：如果 `ssh-add -l` 里只有 `4bVRQF…`（那是 `workubuntuai` 那把），
就说明 cindy 钥匙没进 agent —— 2026-11-25 踩过一次，部署全部失败。

---

## 0. 先看这张表

| 事项 | 结论 |
|---|---|
| 域名 / ICP 备案 | **全都要，现在就去办**。备案期 7~20 工作日（个别省份约 1 个月），是整条时间线上最长的一段 |
| 服务器 | 国内轻量应用服务器 2 核 4G（个人主体备案要求境内服务器） |
| 运行时 | Node.js ≥ 22（要用内置 `node:sqlite`）；本项目按 24 验证 |
| 反向代理 | Caddy（自动签发/续期 Let's Encrypt，省掉 certbot 运维） |
| 进程管理 | systemd，`Restart=always`，环境变量放 `/etc/pulse-record.env` |
| 数据库 | 单文件 SQLite（WAL 模式），`/var/lib/pulse-record/history.sqlite` |
| 备份 | 每日 03:00 `sqlite3 .backup`，保留 30 天，每月做一次恢复演练 |
| 端口 | 微信的 request 合法域名**不接受端口**，所以对外只暴露 443，由 Caddy 转到 127.0.0.1:5178 |
| 存储实现 | 现在是 SQLite；`server/store.mjs` 已把存储收敛成一层，迁 CloudBase PostgreSQL 只改那一处（见 [§7](#7-迁到-cloudbase) 与 `docs/cloudbase-migration.md`） |

---

## 1. 备案：整条时间线的关键路径

**备案必须在第一天就启动** —— 它不依赖任何开发工作，却是网站上线与小程序上线的共同前置。

### 1.1 域名注册与实名

- 域名后缀 `.cn` 或 `.com` 都可以。
- **实名主体必须与小程序主体一致**：小程序是个人主体 → 域名也要**个人实名**。
  主体不一致会导致 ICP 备案被拒、小程序也加不了 request 合法域名。
- 域名注册当天就能实名，实名审核 1~2 天。

### 1.2 ICP 备案

在域名注册商处提交备案（阿里云/腾讯云等都可以）。

- 初审 1~2 天（检查资料齐全性）→ 管局审核 **7~20 个工作日**。
- **备案期间域名不能解析到国内服务器**（管局要求），所以这段时间网站无法公网访问。
- 需要准备：身份证、域名证书、真实性核验单（个人）。

### 1.3 备案等待期怎么用

不要空转。等待期正好覆盖：

1. 小程序端的全部开发（8 个页面，不依赖任何资质）。
2. 局域网联调：服务器或本机跑服务，手机与电脑同一网段，
   在**微信开发者工具**里勾上「不校验合法域名」即可请求 `http://192.168.x.x:5178`。
3. 数据迁移预演（迁 CloudBase 的准备工作已在本轮完成，见 `docs/cloudbase-migration.md`）。

---

## 2. 服务器初始化

### 2.1 一键脚本

```bash
# 以 root 跑
DOMAIN=mai.example.com bash scripts/deploy/install.sh
```

脚本做的事：建 `pulse` 系统账号与数据目录 → 装 Node 24 → 装依赖并构建前端 →
写 `/etc/pulse-record.env` → 装 systemd 服务并启动 → 装 Caddy 并配好域名 →
装每日 03:00 的备份定时任务并手动跑一次验证。

可覆盖的环境变量：`DOMAIN` `SERVICE_USER` `DATA_DIR` `BACKUP_DIR` `REPO` `NODE_MAJOR`。

### 2.2 手工步骤（脚本挂了时的对照）

```bash
# 1) 服务账号与目录
useradd --system --home /var/lib/pulse-record --shell /usr/sbin/nologin pulse
mkdir -p /var/lib/pulse-record /backup
chown -R pulse:pulse /var/lib/pulse-record && chmod 750 /var/lib/pulse-record

# 2) Node（node:sqlite 需要 >= 22）
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt-get install -y nodejs

# 3) 代码与构建
git clone <仓库> /opt/pulse-record
cd /opt/pulse-record && npm install && npm run build

# 4) 环境变量（密钥只在这台机器上）
install -m 600 /dev/null /etc/pulse-record.env && vi /etc/pulse-record.env
```

`/etc/pulse-record.env` 的内容：

```ini
PULSE_DB=/var/lib/pulse-record/history.sqlite
PULSE_SINGLE_USER=0        # 0＝多用户（要登录）；1＝单机（不用登录，本机自用）
PORT=5178
WX_APPID=wx…               # 微信小程序 AppID
WX_APPSECRET=…             # 微信小程序 AppSecret（**绝不入库、不进仓库**）
PULSE_CORS_ORIGINS=        # 同源部署留空即可；迁 CloudBase 后填静态托管域名
```

### 2.3 systemd

`scripts/deploy/pulse-record.service` 里有完整的安全加固（`ProtectSystem=strict`、
`ReadWritePaths` 只开数据目录、systemd 调用过滤、内存上限）。

```bash
install -m 644 scripts/deploy/pulse-record.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now pulse-record
journalctl -u pulse-record -f
```

> **注意**：Node 24 的 `node:sqlite` 目前仍带 `ExperimentalWarning`，日志里会出现一行
> `SQLite is an experimental feature`。这是**正常噪音**，不影响功能。

### 2.4 Caddy

```bash
sed 's/__DOMAIN__/mai.example.com/g' scripts/deploy/Caddyfile.example > /etc/caddy/Caddyfile
systemctl reload caddy
```

Caddyfile 里做三件事：反代到 `127.0.0.1:5178`（**同源**，所以网站与 API 之间不需要 CORS）、
关掉访问日志里的请求体（病例数据敏感）、加安全响应头。

### 2.5 验收

```bash
curl https://mai.example.com/api/health
# {"ok":true,"db":"/var/lib/pulse-record/history.sqlite","mode":"multi","sessionTtlDays":30}
```

- 浏览器打开 `https://mai.example.com` → 能注册、能登录、能建患者。
- **换浏览器/换设备登录同一账号 → 能看到同一份病例**（数据在服务端，不在浏览器里）。
- `systemctl restart pulse-record` → 服务自动拉起，库还在。
- `sqlite3 /var/lib/pulse-record/history.sqlite 'pragma integrity_check'` → `ok`

---

## 3. 日常运维

| 要做的事 | 命令 |
|---|---|
| 看日志 | `journalctl -u pulse-record -f` |
| 看最近 200 行 | `journalctl -u pulse-record -n 200` |
| 重启 | `systemctl restart pulse-record` |
| 看状态 | `systemctl status pulse-record` |
| 改环境变量 | `vi /etc/pulse-record.env && systemctl restart pulse-record` |
| 发新版本 | `bash scripts/deploy/deploy.sh root@<主机>`（自动备份 → 构建 → 切换 → 失败回滚） |
| 建账号 | `cd /opt/pulse-record && PULSE_DB=… npm run admin -- create <登录名>` |
| 重置某人密码 | `PULSE_DB=… npm run admin -- reset <登录名>` |
| 列出账号 | `PULSE_DB=… npm run admin -- list` |

### 3.1 单机模式还是多用户模式

`PULSE_SINGLE_USER=1` 时不用登录，所有请求算内置单机账号 —— **只适合自己在一台机器上用**。
对外提供服务必须是 `0`。

`/api/health` 的 `mode` 字段会明说是 `single` 还是 `multi`，前端页头也会显示「单机模式／多用户」标识，
避免使用者误判数据是否共享。

### 3.2 性能与容量

SQLite 已开 WAL（多读单写）＋ `busy_timeout=5000`，几十人规模绰绰有余。

**什么时候要换 PostgreSQL**：
持续出现并发写 `SQLITE_BUSY`，或用户数过百，或需要多机部署。
换的时候只改 `server/store.mjs` 一个文件（见 §7）。

---

## 4. 备份与恢复演练

### 4.1 备份

`scripts/deploy/backup.sh`，由 `/etc/cron.d/pulse-record-backup` 每日 03:00 触发，保留 30 天。

用的是 `sqlite3 .backup`（不是 `cp`）—— WAL 模式下直接复制 `.sqlite` 文件可能拿到半截事务。
脚本跑完会立刻做一次 `PRAGMA integrity_check`，不通过就报错。

### 4.2 恢复演练（每月一次）

**备份文件「存在」不等于「能用」。** 演练脚本把备份恢复到临时目录、打开、查完整性、比对行列数 ——
**不动生产库**：

```bash
bash scripts/deploy/restore.sh            # 用最新一份
bash scripts/deploy/restore.sh /backup/history-2026-11-02.sqlite
```

输出会对照「备份里的行数」与「当前生产库的行数」。行数对不上就是有问题。

### 4.3 真要恢复

```bash
systemctl stop pulse-record
cp /backup/history-2026-11-02.sqlite /var/lib/pulse-record/history.sqlite
chown pulse:pulse /var/lib/pulse-record/history.sqlite
systemctl start pulse-record
```

> 本机 `local-data/history.sqlite` 是**开发用**的库，不在版本库里（`.gitignore`），
> 也不需要备份 —— 生产数据只在服务器上。

---

## 5. 域名与微信后台配置

备案通过后按顺序做：

1. **DNS**：域名 A 记录 → 服务器公网 IP，TTL 600。
2. **Caddy**：`systemctl reload caddy`，Caddy 会自动申请证书。
   第一次可能需要把域名解析先指过去、等 DNS 生效（`dig mai.example.com` 确认）。
3. **微信公众平台** → 开发管理 → 开发设置 → 服务器域名 → **request 合法域名** →
   填 `https://mai.example.com`。
   - **不带路径、不带端口**、必须是 HTTPS、域名主体与小程序主体一致、域名已完成 ICP 备案。
   - **修改额度每月只有 50 次** —— 测试环境先配好再切正式，别反复试。

4. **真机预览**：微信开发者工具 → 预览 → 手机扫码。此时**不要**勾「不校验合法域名」，
   能正常请求就说明生产链路通了。

---

## 6. 小程序发布清单

小程序**不走服务器部署**（它跑在微信里），但要和网站共用同一个后端。

### 6.1 开工前

```bash
cd pulse-record
npm run build:core      # 编共享包（小程序的知识库与绘制代码）
```

然后用**微信开发者工具**打开 `pulse-record/taro` 目录（Taro 主线；先 `npm run mp:taro:build`，
产物在 `taro/dist/`，`project.config.json` 的 `miniprogramRoot` 已指向它）。
原生回退工程则是打开 `pulse-record/miniprogram`。

### 6.2 配置

| 位置 | 改什么 |
|---|---|
| `taro/project.config.json` | `appid` 换成真实的小程序 AppID（个人主体也要先注册） |
| `taro/src/utils/config.ts` | `API_BASE` 换成 `https://mai.example.com`；`TRANSPORT` 保持 `'request'`（迁 CloudBase 后改 `'cloud'`） |
| `taro/project.private.config.json` | 本地配置，**已 gitignore**，不要提交 |
| `miniprogram/utils/config.js`（原生回退工程） | 同上，对应位置 |

> `AppSecret` **绝不入小程序包** —— 它只放在服务器的 `/etc/pulse-record.env`。
> 小程序只发 `wx.login` 拿到的 `code`，由服务端换 openid。

### 6.3 提审

- 类目选「**工具/效率**」，**不要选医疗**（个人主体做医疗类目过不了）。
- 登录页与首页都有「本工具只做记录，不构成诊断」的声明，**保留它**。
- 隐私保护指引：如实填写收集的信息（微信 openid、账号、病例记录）与用途。
- **必须声明隐私接口对应的隐私类型（两项，缺一不可）** ——
  本工具真实用到的隐私接口只有两个，后台《用户隐私保护指引》里**都没声明过**，
  没声明的接口在真机上会**直接禁用**，报错 `A:fail api scope is not declared in the privacy agreement`（errno 112）：

  | 隐私类型（后台名称） | `privacy_key` | 对应接口 | 用途文案（可直接照抄） |
  |---|---|---|---|
  | **相册（仅写入）** | `AlbumWriteOnly` | `wx.saveImageToPhotosAlbum`（Taro 侧 `Taro.saveImageToPhotosAlbum`） | 把用户自己生成的脉象记录表图片保存到手机相册，便于打印或分享 |
  | **读取你的剪切板** | `Clipboard` | `wx.setClipboardData` | 把用户自己生成的脉象记录表导出为 Markdown／CSV 文本并复制到剪贴板，便于粘贴到笔记或表格软件 |

  > 填写路径：设置 → 服务内容声明 → 用户隐私保护指引 → 去完善 → 「增加信息类型」→ 选上表两项 → 各填用途 → 保存并提交审核。
  > **注意**：剪切板这一项是 `setClipboardData` 写入剪贴板，却归在「读取你的剪切板」这个类型下（微信把写剪贴板也归到 `Clipboard`）。
  > 只要用了 `setClipboardData`，不声明就会在 iOS 真机上**点击复制毫无反应**（`fail` 回调里没有有效信息），体验版与体验成员尤其明显。

  > 声明与生效：
  > - 补充声明**约 5 分钟后生效**，不必等版本迭代。
  > - 声明完必须**重新走一次保存/复制流程**才生效；声明前后的报错完全不同，别把「没声明」误判成「用户拒绝授权」。
  > - 「存相册」报错 `saveImageToPhotosAlbum:fail privacy permission is not authorized` 时，**用户在设置里打不开**（这不是用户拒绝，是开发者侧没声明）。
  > - 提审时**不得**勾选「未采集隐私」，否则接口调用权限会被回收，报 `A:fail appid privacy api banned`。
  > - 2023-10-17 起不论 `app.json` 是否配 `__usePrivacyCheck__`，隐私相关功能都会启用；**官方隐私弹窗会自动展示**，无需自行适配弹窗 UI。
- 小程序内**不提供诊断结论**，不出现「诊断」「治疗建议」这类表述。

### 6.4 类目与个人主体的硬约束（已核实）

| 能力 | 个人主体 |
|---|---|
| `wx.login` → `code2Session` | ✅ 可用（官方文档「适用范围：小程序」不按主体类型限制） |
| `web-view` 嵌网页 | ❌ 不可用（不支持业务域名）→ 必须原生开发 |
| `getPhoneNumber` | ❌ 不可用（需非个人主体＋微信认证＋已认证商户号）→ 账号绑定只走「网站账号＋密码」 |

---

## 7. 自建 PostgreSQL（先自建，之后再切 CloudBase）

2026-11-13 起，同一台服务器上可以跑 **PostgreSQL** 作为存储后端，不必等 CloudBase。
两条路共用同一套 PG 函数（`server/pg-functions.sql`，41 个），业务层不用改。

### 7.1 装库与建账号

```bash
apt-get install -y postgresql postgresql-contrib

PGPASS=$(openssl rand -hex 24)
sudo -u postgres psql -c "CREATE ROLE pulse LOGIN PASSWORD '$PGPASS';"
sudo -u postgres createdb -O pulse pulse_record

cd /opt/pulse-record/server
PGPASSWORD=$PGPASS psql -h 127.0.0.1 -U pulse -d pulse_record -f schema-pg.sql
PGPASSWORD=$PGPASS psql -h 127.0.0.1 -U pulse -d pulse_record -f pg-functions.sql
```

### 7.2 切服务到 PG

`/etc/pulse-record.env` 加两行（**密码只放这里**，文件 600）：

```ini
PULSE_STORE=pg
PULSE_PG_URL=postgres://pulse:<密码>@127.0.0.1:5432/pulse_record
```

```bash
systemctl restart pulse-record
curl http://127.0.0.1:5178/api/health
# {"ok":true,"db":"PostgreSQL（自建／直连）",...}
```

`db` 字段会区分 `PostgreSQL（自建／直连）` 与 `CloudBase PostgreSQL`。

### 7.3 把 SQLite 里的数据搬过去

**先备份**（源库只读打开，搬完原样不动）：

```bash
sqlite3 /var/lib/pulse-record/history.sqlite ".backup /tmp/history-before-pg.sqlite"

cd /opt/pulse-record && npm install pg
PULSE_PG_URL='postgres://pulse:…@127.0.0.1:5432/pulse_record' \
  node scripts/migrate-sqlite-to-local-pg.mjs --sqlite /var/lib/pulse-record/history.sqlite
```

脚本搬 **9 张表**（含 `library_items` 与 `formula_patterns`），
幂等（`ON CONFLICT DO NOTHING`），跑完逐表核对行数，对不上就报错。
先加 `--dry-run` 只看计划。

### 7.4 ⚠️ 备份要换成 PG 版

**原来的 `pulse-backup.sh` 只备份 SQLite** —— 切到 PG 后它每天「成功」地备份
一份**不再写入的死数据**。必须换 cron：

```bash
install -m 755 scripts/deploy/backup-pg.sh /usr/local/bin/pulse-backup-pg.sh
cat > /etc/cron.d/pulse-record-backup <<'EOF'
0 3 * * * root /usr/local/bin/pulse-backup-pg.sh >> /var/log/pulse-record-backup.log 2>&1
EOF
/usr/local/bin/pulse-backup-pg.sh    # 手动验证一次
```

恢复：`pg_restore --clean --if-exists -d "$PULSE_PG_URL" /backup/pulse-pg-<日期>.dump`

### 7.5 回滚

SQLite 库**一直没有被改动**：

```bash
# 去掉 PULSE_STORE / PULSE_PG_URL 两行
cp /etc/pulse-record.env.bak-<时间戳> /etc/pulse-record.env
# cron 换回 /usr/local/bin/pulse-backup.sh
systemctl restart pulse-record
```

⚠️ 注意：切到 PG 之后**新产生的数据只在 PG 里**，回滚不会自动带回去。

---

## 8. 迁到 CloudBase

代码侧的准备**已经做完**（存储抽象层、全 async、CORS、`VITE_API_BASE`）。
迁移步骤、数据映射、坑位清单见 **[`docs/cloudbase-migration.md`](./cloudbase-migration.md)**。

一句话版本：把 `server/store.mjs` 换成 PostgreSQL 实现 → 服务端搬进 CloudBase 云函数 →
网站搬进静态托管（`PULSE_CORS_ORIGINS` 填静态域名）→ 小程序把 `TRANSPORT` 改成 `'cloud'`
（`wx.cloud.callFunction` **不走 request 合法域名校验**，备案没下来也能先跑通）。

---

## 9. 内容层与方剂库：运行时读取 ＋ 对拍（2026-12-06 起）

以前内容（成方／讲稿方／规则／脉象图）与方剂库都是**打包进 JS 的快照**，改数据必须
`npm run build` 再发布。现在前端**先取接口、再渲染**，改库刷新即见；取不到就回落打包快照。

### 9.1 谁读什么

| 前端读的东西 | 接口 | 服务端来源 |
|---|---|---|
| 9 个内容文件（doses／drugs／rules／patterns／terms／symbols／groups／reference／library-settings） | `GET /api/content` | `PULSE_CONTENT=pg` → PG `content` schema；否则 `dist/content/*.json` |
| 方剂库 130 条 ＋ 规则边 136 条 | `GET /api/formulas` | `PULSE_STORE=pg` → PG 函数 `formulas_read`；否则快照 |

启动顺序写在 `src/main.tsx`：`await bootstrapContent()` → **动态** `import('./App')` → render。
⚠️ 顺序不能反 —— domain 模块在模块初始化时就算好索引（Map、p42 28 行投影），渲染后再换数据不会重建。

诊断就一行控制台日志：

```
[content] 运行时内容｜内容包 ✓｜方剂库 ✓｜1057ms      ← 两份都走接口
[content] 快照兜底｜内容包 ✗｜方剂库 ✗｜8ms          ← 接口不可达（离线／后端没起）
```

### 9.2 常用命令（在服务器上跑，凭证从 `/etc/pulse-record.env` 读）

```bash
set -a && . /etc/pulse-record.env && set +a

# 内容层：建表 ＋ 装函数 ＋ 整份灌数据（幂等）
node scripts/migrate-content-to-pg.mjs --dry-run   # 只看会写多少行
node scripts/migrate-content-to-pg.mjs
node scripts/migrate-content-to-pg.mjs --check     # 只对拍：PG ↔ src/content 快照

# 方剂库：重建（模型 → PG）
node scripts/migrate-formulas-to-pg.mjs            # 先 TRUNCATE 再整份写
psql -h 127.0.0.1 -U "$PULSE_PG_USER" -d pulse_record -f server/formulas-read.sql   # 装读取函数

# 方剂库：对拍（本地或线上接口 ↔ 快照）
npm run check:formulas
npm run check:formulas -- --from https://1868788.xyz/api/formulas
```

两者都通过，才说明「库」与「页面」说的是同一件事。

### 9.3 对拍的三个口径（不按这个来会误报一片）

1. **行序**：`content_read` 按主键出行，快照按书写顺序 ⇒ 比之前必须排序
   （对象按唯一主键排；不唯一如 `edges.writing` 就按整串排；字符串数组按字面排）。
2. **布尔 `false` 与「没写这个键」等价**（库里存 0、快照省略）⇒ 两边都丢弃再比。
3. **空值形态**：`p42Indication` 空时快照是**空串**，不是 `null` —— SQL 里要用 `concat_ws` 直接出空串。

### 9.4 踩过的坑

| 坑 | 现象 | 处置 |
|---|---|---|
| 接口形状与快照不一致 | 页面先出内容、**一秒后整页空白**（`Cannot read properties of undefined (reading 'some')`，React 抛错卸载整棵树） | `formulas_read` 改成**按快照形状出**；`content-runtime` 保留形状守卫：首行没有 `compositionTh` 就不用接口数据 |
| 快照由本地 SQLite 导出、PG 由模型迁移 | `rule-formulas.json` 与 PG 漂了 3 条 `formulaId`（`th-zengye` vs `f-496f6855d0`） | `pull-formulas-from-pg.mjs` 现在**同时**重写 `formulas.json` 与 `rule-formulas.json` |
| PG 少一条方 | 手工新增的「双关」只在模型里，PG 仍 129 条 | 重跑 `migrate-formulas-to-pg.mjs`（读 `exports/formula-model.json`） |
| 发布时 SSH 被掐 | `rsync: error: unexpected end of file` / `Connection closed`，index.html 换了但 chunk 没传完 ⇒ 白屏 | `deploy.sh` 的 rsync 已加 `--partial --inplace --timeout=90` ＋ 最多 3 次重试；前端 chunk 加载失败会**自动重试一次**并给可读提示 |
| 白屏排查 | 未登录只停在登录页，看不出问题 | 用临时账号登录后复现（验完删号），再看 `pageerror` |

### 9.5 改内容的生效路径

| 改什么 | 怎么生效 |
|---|---|
| 内容（成方／讲稿方／规则／脉象图／符号…） | 改库（或本地后台 + 发布）→ 刷新页面即见；**不需要** `npm run build` |
| 方剂库（归一关系、两套组成） | 改核对表 → 重建库 → 灌 PG → 刷新即见 |
| 前端代码／样式 | 仍然要 `npm run build` ＋ `bash scripts/deploy/deploy.sh jdy24` |

打包进 JS 的快照**仍然保留**，只作离线兜底；它由 `src/content/*.json` 复制到 `dist/content/`。
