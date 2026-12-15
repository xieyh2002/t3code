# T3 Code Swarm Fork · 项目开发文档（实时）

> 本文档随每个波次持续刷新，是全队子代理的**单一事实来源**。施工规格见 [M1_SWARM_SPEC.md](./M1_SWARM_SPEC.md)。
> 所有行号均基于提交 `64fe9a63cd`（上游 Tag `v0.1.16`）实读核对，上游同步后须重新核对；§5.2 例外，其行号口径见该节。
> 最后更新：2026-12-15（波次 5 · Swarm UI v2 已合流 `22104d712c`；M3、M4 已全部完成）

---

## 1. 项目定位与 Git/Fork 分支纪律

### 1.1 项目定位

T3 Code Swarm Fork 是在官方 `pingdotgg/t3code` 源码上建立的独立定制分支，目标是在 T3 Code 内原生实现跨 Provider 多 Agent 蜂群协作（Swarm）：独立面板、成员间 `@mention` 自动唤醒、`worktree` 隔离开发，并把本机既有的定制增强逐步收口进源码管理。

### 1.2 远端约定

| 远端名     | 地址                                      | 性质                    | 用途                                     |
| :--------- | :---------------------------------------- | :---------------------- | :--------------------------------------- |
| `upstream` | `https://github.com/pingdotgg/t3code.git` | 官方上游                | 只读；只抓取正式 Release Tag             |
| `origin`   | `https://github.com/xieyh2002/t3code`     | 自有 Fork（**Public**） | 日常推送、GitHub Actions 构建与 Releases |

**公开仓库红线**：仓库内不得出现任何真实密钥、Token、本机密码或 `~/.t3/userdata/` 下的配置文件。

### 1.3 三层分支

| 分支              | 当前指向                                                                                                                                                                                                                                                                                                                                                                                                          | 角色                   | 纪律                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :---------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upstream-mirror` | `64fe9a63cd`（`v0.1.16`）                                                                                                                                                                                                                                                                                                                                                                                         | 纯镜像上游 Release Tag | 绝不在此分支改代码；追版只合并正式 Tag，不追 `upstream/main`；2026-12-15 实测 `v0.1.16` 仍为最新官方稳定 Tag（其后只有 `v0.1.17-nightly.*` 预发布 Tag，不追）                                                                                                                                                                                                                                                                                                                                                              |
| `swarm-dev`       | `22104d712c`（`64fe9a63cd` + 建档 2 提交 + M0 合流 + M2 规格与本地魔改规格 + M1 合流 + 本地魔改批次 A `6b5e9722be` / 批次 B `96e1d7df28` / 批次 C `f1a4fd8877` + M2 合流 `18ef978428` + M3 规格拍板 `2892060b7a` + M3 后端合流 `53ffcc8fc6` + M3 前端合流 `8ecbeb1eab` + M3 终态群后端硬门控 `b139b800ca` + 文档同步 `969ff60905` + 波次 5 图标族与布局引擎 `90caef61c4` + 波次 5 Swarm UI v2 合流 `22104d712c`） | 日常集成分支           | 所有波次成果最终合入这里；子代理的 `worktree` 分支以它为基线；本地魔改规格 [LOCAL_MODS_SPEC.md](./LOCAL_MODS_SPEC.md) 已随 `e86e3779cd` 合流，批次 A、B、C 先后合流（见 §6.5）；M3 规格 [M3_SWARM_SPEC.md](./M3_SWARM_SPEC.md) 已随 `2892060b7a` 拍板合流；M3 后端内核与契约已随 `53ffcc8fc6` 合流（官方原文件 0 改动，台账见 §5.4）；波次 5 规格 [SWARM_UI_V2_SPEC.md](./SWARM_UI_V2_SPEC.md) 与实现已随 `90caef61c4` / `22104d712c` 合流（台账见 §5.5）；`22104d712c` 是本次文档同步前的提交基线，随本次文档提交继续前进 |
| `main`            | `8a83968cde`                                                                                                                                                                                                                                                                                                                                                                                                      | 发布分支               | **严格锁定**：未经用户确认绝不合并、绝不改写                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

子代理工作分支示例：`t3/linux-tarball-self-update`、`t3/swarm-design-docs`（均从 `swarm-dev` 当前提交切出）。合流顺序固定为：子代理 `worktree` → Coordinator 审阅 diff → 串行合入 `swarm-dev`。

### 1.4 操作红线（对全队子代理生效）

1. 严禁 `git push` 到 `main`；严禁对 `main` 做任何写操作。
2. 严禁触碰 `/home/aoko/.t3/userdata/`（只读复制测试数据除外，且只能复制 `statev2.sqlite`，不得打开为读写）。
3. 严禁在 `swarm-dev` 上直接并行写入；写代码任务一律 `isolation: "worktree"`。
4. 严禁手工 `git worktree add`，worktree 由 T3 的 `delegate_task` 创建。
5. 严禁 `pkill -f` / 按名称匹配杀进程（见根目录 `AGENTS.md`「三种自伤方式」）。

---

## 2. 核心架构决策日志（ADR）

### ADR-001 · Linux 发版与自更新：放弃 AppImage，改用 tar.gz + 独立 TarballUpdater

**状态**：已决策（取代交接文档 §5.3 的 AppImage 路线）

**背景**：交接文档原定复用 `electron-updater` + Linux `AppImage`。实读源码后放弃，原因：

- 官方更新链路只为 AppImage / deb 服务：`apps/desktop/src/updates/DesktopUpdates.ts:380-382` 明确「Linux 自动更新要求 AppImage 或 .deb 包」。
- 官方构建脚本默认产出 AppImage 并附带 deb（`scripts/build-desktop-artifact.ts:169`、`:3002`），发版元数据按是否 nightly 决定 prerelease（`:2784`），整套流程围绕官方仓库设计，改造面大且与上游冲突。
- 本机当前是解包 deb 安装（`resources/package-type` 为 `deb`），`app-update.yml` 指向官方 `pingdotgg/t3code`，存在被官方新版本一键覆盖定制功能的风险。

**决策**：

1. **构建物**：由 GitHub Actions 构建 Linux x64 `tar.gz`，发布到 `xieyh2002/t3code` 的 GitHub Releases。Release **必须是非 prerelease、非 draft，且为 `latest`**（GitHub 的 `releases/latest` 只返回这类 Release；预发布不会被更新脚本取到）。
2. **本机安装布局**：每个版本解包到 `~/.local/opt/t3-code/<version>/`，`~/.local/opt/t3-code/current` 软链指向当前版本；回滚即改软链。
3. **独立更新器**：新增 `apps/desktop/src/swarm/TarballUpdater.ts`，只对接 `xieyh2002/t3code` GitHub Releases；同时支持本地 mock server 冒烟（沿用官方已有的 mock 更新服务器机制，见 `apps/desktop/src/updates/DesktopUpdates.ts:1437-1441`）。
4. **CLI 更新/回滚脚本**：新增 `scripts/swarm/t3-swarm-update.sh`，负责下载校验、解包到版本目录、切换 `current` 软链、回滚。
5. **彻底屏蔽官方更新源**：桌面端不再走 `electron-updater` 的 GitHub feed；以 `T3CODE_DISABLE_AUTO_UPDATE`（`apps/desktop/src/app/DesktopConfig.ts:60`）作为兜底开关，由启动包装/更新脚本设置。

**挂载点**：见 §5「M0」部分。官方 `scripts/install.sh:20` 写死 `repo="pingdotgg/t3code"`，Swarm 版本不得使用该脚本安装。

**后果**：macOS / Windows 的更新路线本阶段不处理（仍为官方逻辑）；如后续需要，另立 ADR。

### ADR-002 · 三大防崩铁律

**状态**：已决策，最高架构原则

1. **独立目录隔离**：95% 以上新增代码放在独立命名空间目录，官方原文件只留 1~5 行「极薄挂载点」（总台账见 §5）。
   - `packages/contracts/src/swarm/*`：Schema、WS RPC、MCP 参数契约
   - `apps/server/src/swarm/*`：SQLite Store、状态机、唤醒 Reactor、熔断器、路由校验器、WS 处理器、MCP 工具
   - `apps/web/src/components/swarm/*`（含 `state.ts`）：独立面板与状态（M2）；`v0.1.16` 不存在 `apps/web/src/stores/` 目录，不得在该路径下新建文件
   - `apps/desktop/src/swarm/*`、`scripts/swarm/*`：TarballUpdater 与更新脚本
2. **数据库彻底解耦**：Swarm 独立落库 `join(ServerConfig.stateDir, "swarm.sqlite")`（`stateDir` 定义于 `apps/server/src/config.ts:39`），使用私有 `Layer.provide(NodeSqliteClient.layer({ filename }))`（`packages/shared/src/nodeSqliteClient.ts:1178`），WAL 由该客户端统一管理（`:218-221` 校验 journal_mode 必须为 wal）。**绝不修改 `statev2.sqlite` 的表结构，绝不向其插入自定义 migration。**
3. **Worktree 合流单点负责**：写代码的 Worker 强制 `worktree` 隔离，diff 审阅与合并只由 Coordinator 单点串行执行。

### ADR-003 · `$team` 跨 Provider 6 角色路由与护栏

**状态**：已决策；M1 由 `SwarmRouterGuard.ts` 在服务端强制执行

| 角色预设 `preset`                                          | `role`                                  | `providerInstanceId` | `model`                            | `options`（固定）                                       | 默认 `isolation`                                  | 职责边界                                                                   |
| :--------------------------------------------------------- | :-------------------------------------- | :------------------- | :--------------------------------- | :------------------------------------------------------ | :------------------------------------------------ | :------------------------------------------------------------------------- |
| `ui-design` 视觉审美 / UI 设计 / 视觉验收 / 代码与架构审查 | `design` / `review`                     | `codex`              | `gpt-6.3-astra`                    | `{"reasoningEffort":"medium","serviceTier":"priority"}` | `shared`（仅写样式骨架且并发冲突时用 `worktree`） | UI/UX 视觉规范、布局与配色、设计稿审定、截图还原度验收、关键代码与架构评审 |
| `frontend` 前端设计与实现                                  | `implementation`                        | `codex`              | `gpt-6.2-sol`                      | `{"reasoningEffort":"high","serviceTier":"priority"}`   | `worktree`                                        | 前端页面、组件、响应式布局、交互状态、动效、按验收意见返修                 |
| `backend` 后端代码 & 默认工程执行主力                      | `implementation` / `test` / `research`  | `opencode`           | `magpie/group/deepseek-v4.1-flash` | `{"variant":"high"}`                                    | 只读 `shared` / 写入 `worktree`                   | 后端业务与 API、数据库、脚手架与 CLI、单测/集成测试、常规检索与排障        |
| `docs` 中文文档 / 需求拆解 / 技术方案与接口契约            | `design` / `research` / `general`       | `opencode`           | `magpie/workbuddy/glm-5.4`         | `{"variant":"high"}`                                    | `shared`                                          | 需求分析、RFC、接口契约与数据模型、验收清单                                |
| `summary` 长文本归纳 / 大范围梳理 / 多路成果汇总           | `research` / `review` / `general`       | `opencode`           | `magpie/workbuddy/minimax-m4`      | `{"variant":"high"}`                                    | `shared`                                          | 长文档归纳、多路子代理结果汇总、PR/CHANGELOG 润色                          |
| `escalation` 疑难升级（连续 2 轮未解）                     | `general` / `review` / `implementation` | `codex`              | `gpt-6.3-astra`                    | `{"reasoningEffort":"low","serviceTier":"priority"}`    | 只读排障 `shared` / 直接修补 `worktree`           | 高难度根因排查、并发竞态、复杂类型/构建故障、跨模块冲突                    |

**硬性护栏**：

1. **严禁继承主模型**：所有子代理必须显式带 `target`；成员模型不得与 Coordinator 的（`providerInstanceId`, `model`）相同。
2. **严禁派发 `aoko` 系列**：`claudeAgent` 的 `group/aoko[1m]`、`opencode` 的 `magpie/group/aoko`、`antigravity` 的 `gemini-pro-orchestrator-*`，除非用户当轮显式点名。
3. **Codex 档位**：Fast Mode 参数写作 `"serviceTier": "priority"`（不是 `fastMode`），不可省略；`gpt-6.3-astra` 只允许 `medium`（设计/审查）或 `low`（疑难升级）；`gpt-6.2-sol` 固定 `high` + `priority`。
4. **OpenCode 档位**：三个 `magpie/*` 模型固定 `{"variant":"high"}`。
5. **按需组队**：只拉起任务真正需要的角色。
6. **全简体中文**：标题、角色标签、看板、任务拆解、报告一律简体中文（路径、命令、模型 ID 除外）。
7. **禁止套娃**：子代理严禁再启动子代理或调用 `delegate_task`。

---

## 3. 本地环境与构建基线

已核实（2026-12-15）：

| 项                | 值                                | 备注                                                                                                                                                                                                                                                                                                                                                  |
| :---------------- | :-------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 操作系统          | CachyOS（Arch Linux 系）          | Linux 构建库已齐备                                                                                                                                                                                                                                                                                                                                    |
| `vp`（Vite Plus） | `v1.10.0`                         | 路径 `/home/aoko/.local/share/vite-plus/bin/vp`（软链到 `current/bin/vp`）；**非交互 bash 需先 `source /home/aoko/.config/vite-plus/env`**，否则命令不可见                                                                                                                                                                                            |
| Node              | `v26.15.0`                        |                                                                                                                                                                                                                                                                                                                                                       |
| pnpm              | `12.26.0`                         |                                                                                                                                                                                                                                                                                                                                                       |
| 基线提交          | `64fe9a63cd` = 上游 Tag `v0.1.16` | `upstream-mirror` 指向此提交；`swarm-dev` 已前进到 `22104d712c`（含 M0、M1 合流，本地魔改批次 A `6b5e9722be`、批次 B `96e1d7df28`、批次 C `f1a4fd8877`，M2 合流 `18ef978428`，M3 规格拍板 `2892060b7a`、M3 后端合流 `53ffcc8fc6`、M3 前端合流 `8ecbeb1eab`、M3 终态群后端硬门控 `b139b800ca`，波次 5 Swarm UI v2 合流 `90caef61c4` / `22104d712c`）） |

常用命令（在仓库根目录执行）：

```bash
source /home/aoko/.config/vite-plus/env
vp run check <paths>        # 格式、lint、类型与 Effect 规则一次跑完
vp run check:changed        # 推送前必跑
vp test run <files>         # 迭代单个测试文件（大文件加 -t "<名称>"）
vp run i18n:check           # 翻译完整性
vp run knip:check           # 未使用导出/依赖检查
```

注意：直接运行 `vp lint` / `vp check`（不带 `run`）会因找不到 `effecttsgo` 插件失败，只能通过上述脚本运行（见根目录 `package.json:30-39`）。

---

## 4. 里程碑看板（M0 → M4 · 波次 5）

| 里程碑     | 范围                                                                                                                                                | 状态      | 说明                                                                                                                                                                                                                                                                                          |
| :--------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :-------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 准备阶段   | Fork 建仓、`upstream` / `origin` 配置、三层分支、Provider 能力核验、`$team` 技能落地                                                                | ✅ 已完成 | 基线 `v0.1.16`（`64fe9a63cd`）                                                                                                                                                                                                                                                                |
| **波次 1** | ① 建档（本文档 + M1 规格）② 本机魔改盘点 ③ M0：Linux tar.gz 构建与自更新实现                                                                        | ✅ 已完成 | 建档已合流 `swarm-dev`（`c8390cfb6f`）；盘点结论见 §6；M0 已审查并合流（`9c932d6341`）                                                                                                                                                                                                        |
| **波次 2** | M0 Codex 审查、文档同步、M1 Swarm 内核实现                                                                                                          | ✅ 已完成 | M0 审查与合流收口完成；M1 实现完成并随波次 3 合流（`7457975cc0`）                                                                                                                                                                                                                             |
| **波次 3** | M1 正式合流登记、M2 前端实现、M4 本地魔改批次 A / B / C                                                                                             | ✅ 已完成 | M1 已合流；M4 批次 A、B、C 全部 13/13 项已合流；M2 已完成两轮独立审查与尾项收口，并合流 `18ef978428`（波次 3 收口）                                                                                                                                                                           |
| **波次 4** | M3 规格拍板、M3 服务端与面板实现及集成验收、M4 上游自动同步演练                                                                                     | ✅ 已完成 | M3 规格已拍板合流（`2892060b7a`）；M3 后端合流 `53ffcc8fc6`（官方原文件 0 改动）、前端合流 `8ecbeb1eab`、终态群后端硬门控合流 `b139b800ca`，M3 前后端闭环；M4 上游同步演练（波次 4C）已完成，见 §4.2                                                                                          |
| M0         | Linux tar.gz 构建与自更新（ADR-001）                                                                                                                | ✅ 已完成 | 已合流 `swarm-dev`（`9c932d6341`）；最终验收摘要见 §4.2，挂载点台账见 §5.1                                                                                                                                                                                                                    |
| M1         | Swarm 服务端内核与跨 Provider `@mention` 闭环                                                                                                       | ✅ 已完成 | 已合流 `swarm-dev`（`7457975cc0`）；规格见 [M1_SWARM_SPEC.md](./M1_SWARM_SPEC.md)，最终验收摘要见 §4.2，挂载点台账见 §5.2                                                                                                                                                                     |
| M2         | 独立 Swarm 面板（Overview / Board / Roster / 成员详情）                                                                                             | ✅ 已完成 | 已合流 `swarm-dev`（`18ef978428`）；规格见 [M2_SWARM_UI_SPEC.md](./M2_SWARM_UI_SPEC.md)，最终验收摘要见 §4.2，挂载点台账见 §5.3                                                                                                                                                               |
| M3         | 截图时间线、服务端 Watchdog、`fork` 摘要继承、`model` 热切换、Coordinator 辅助 Worktree 合流                                                        | ✅ 已完成 | 规格 [M3_SWARM_SPEC.md](./M3_SWARM_SPEC.md) 已随 `2892060b7a` 拍板合流；后端已合流 `swarm-dev`（`53ffcc8fc6`，23 个文件 `+2812 / −112`，官方原文件 0 改动；台账见 §5.4，最终验收摘要见 §4.2）；前端已合流 `8ecbeb1eab`，终态群后端硬门控已合流 `b139b800ca`，官方原文件均为 0 改动（见 §5.4） |
| M4         | 本机魔改原生收口（按 §6 台账 W1–W13 迁入源码）；上游自动同步演练                                                                                    | ✅ 已完成 | 施工规格见 [LOCAL_MODS_SPEC.md](./LOCAL_MODS_SPEC.md)；本地魔改 W1–W13 共 **13/13 项全部原生合流**：批次 A（W6–W10，`6b5e9722be`）、批次 B（W11–W13，`96e1d7df28`）、批次 C（W1–W5，`f1a4fd8877`）；摘要见 §6.5；上游同步演练已完成（见 §4.2）                                                |
| 波次 5     | Swarm UI v2 视觉与交互重构：原创像素蜂图标族、位置 A 聊天双入口、4-Tab 导航与响应式、Overview / Board / Members 重构、`SwarmGraph` 关系图与消息回放 | ✅ 已完成 | 规格随 `90caef61c4` 合流（[SWARM_UI_V2_SPEC.md](./SWARM_UI_V2_SPEC.md)），实现随 `22104d712c` 合流（两个提交合计 31 个文件 `+7109 / −521`；官方宿主只有 `ChatView.tsx` 与 `MessagesTimeline.tsx` 各 `+3 / −0`，契约、`client-runtime`、服务端与数据库 0 改动；台账见 §5.5，验收摘要见 §4.2）  |

### 4.1 各里程碑范围

- **M0**：按 ADR-001 跑通 tar.gz 构建 → GitHub Release（非 prerelease、latest）→ `t3-swarm-update.sh` 更新与回滚 → `TarballUpdater` 本机提示；验证无损读取现有 `~/.t3/userdata/`。
- **M1**：`packages/contracts/src/swarm/*`、`apps/server/src/swarm/*`、独立 `swarm.sqlite`、单工具 `swarm` 的 MCP 入口、`@mention` 投递队列、熔断器、普通输出自动镜像。验收：在一条 Antigravity 主线程内拉起 `codex`（`gpt-6.2-sol`）与 `opencode`（`magpie/group/deepseek-v4.1-flash`）两个 `worktree` 成员，完成一次真实的跨模型 `@mention` 协同，且 `statev2.sqlite` 结构零改动。
- **M2**：`apps/web/src/components/swarm/*`、`RightPanel` 的 Swarm Tab 与主区展开视图、Overview / Board（含 `@` 补全、人类插话、急停）/ Roster（状态灯、模型标签、跳子线程/Diff）、6 角色快速选单；规格见 [M2_SWARM_UI_SPEC.md](./M2_SWARM_UI_SPEC.md)。
- **M3**：截图/产物时间线渲染、服务端轻量 Watchdog、`fork`（结构化上下文继承）、`model`（同 Provider 保留会话 / 跨 Provider 摘要接棒）、Coordinator 侧 Diff 审查与逐个合流辅助、端到端集成测试。
- **M4**：按 §6 台账把本机现网生效的 13 项魔改（`t3-model-capsule` 扩展与 `app.asar` 历史补丁）以原生 React/TS 源码迁入；停用 `app.asar` 热补丁；上线上游自动同步工作流并演练一次 Tag 升级。分批施工规格见 [LOCAL_MODS_SPEC.md](./LOCAL_MODS_SPEC.md)。

### 4.2 实时进展日志

| 日期       | 波次    | 事项                                                                                   | 结果                                                                                                                                                                                          |
| :--------- | :------ | :------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-14 | 准备    | Fork、远端、分支、能力核验                                                             | 完成                                                                                                                                                                                          |
| 2026-12-14 | 波次 1  | 建立 `docs/swarm/PROJECT_DEV.md` 与 `docs/swarm/M1_SWARM_SPEC.md`                      | 完成（本文档）                                                                                                                                                                                |
| 2026-12-14 | 波次 1  | 本机魔改盘点                                                                           | 完成（结论见 §6）                                                                                                                                                                             |
| 2026-12-14 | 波次 1  | M0 tar.gz 构建与自更新实现                                                             | 完成（代码在 `t3/linux-tarball-self-update`，未提交、未合流）                                                                                                                                 |
| 2026-12-14 | 波次 1  | 建档文档合流 `swarm-dev`                                                               | 完成（`c8390cfb6f`）                                                                                                                                                                          |
| 2026-12-14 | 波次 2  | 文档同步：M0 挂载点实读台账、魔改台账、6 项裁决落盘                                    | 完成（本文档）                                                                                                                                                                                |
| 2026-12-14 | 波次 2  | M0 Codex 审查                                                                          | 完成（两轮独立审查，返修后转疑难攻坚）                                                                                                                                                        |
| 2026-12-14 | 波次 2  | M0 疑难攻坚收口                                                                        | 完成（验收摘要见下）                                                                                                                                                                          |
| 2026-12-14 | 波次 2  | M0 合流 `swarm-dev`                                                                    | 完成（`9c932d6341`；合流后专项测试 43/43、`vp run check:changed` 全绿）                                                                                                                       |
| 2026-12-14 | 波次 2  | 文档同步：M0 台账按合流提交 `9c932d6341` 复核，看板与分支指向更新                      | 完成（本文档）                                                                                                                                                                                |
| 2026-12-14 | 波次 2  | M1 Swarm 内核实现                                                                      | 完成（随波次 3 合流，`7457975cc0`）                                                                                                                                                           |
| 2026-12-14 | 波次 2  | M2 面板规格建档                                                                        | 完成（`b32a3dd8fa`）                                                                                                                                                                          |
| 2026-12-15 | 波次 2  | 本机魔改原生迁入施工规格建档                                                           | 完成（`e86e3779cd`）                                                                                                                                                                          |
| 2026-12-15 | 波次 3  | M1 合流 `swarm-dev`                                                                    | 完成（`7457975cc0`；合流后全库 `vp run check` 8844 文件 0 错误、`vp run knip:check` 全绿、22 个测试文件 265/265 通过）                                                                        |
| 2026-12-15 | 波次 3  | 文档同步：M1 挂载点按合流提交 `7457975cc0` 实读复核，看板、分支指向与波次状态更新      | 完成（本文档）                                                                                                                                                                                |
| 2026-12-15 | 波次 3  | M2 前端实现（`[M2 前端实现 · sol-high]`）                                              | 完成（基于 `7457975cc0` 派发并交付；审查、返修与合流见下方各条）                                                                                                                              |
| 2026-12-15 | 波次 3  | M4 批次 A（W6–W10）合流 `swarm-dev`                                                    | 完成（`6b5e9722be`；合流验证 `vp run i18n:check`、`vp run check` 全绿，专项测试 5/5 文件、10/10 用例通过；摘要见 §6.5）                                                                       |
| 2026-12-15 | 波次 3  | M4 批次 B（W11–W13）合流 `swarm-dev`                                                   | 完成（`96e1d7df28`；合流验证 `vp run i18n:check`、`vp run check` 全绿，专项测试 7/7 文件、34/34 用例通过，前置 14 个测试文件 81 项全绿；摘要见 §6.5）                                         |
| 2026-12-15 | 波次 3  | M4 批次 C 审查与返修                                                                   | 完成（Codex 独立审查 0 P0 / 2 P1 / 3 P2；`[批次C返修 · astra-low]` 修复 P1-1、P1-2、P2-3，P2-1 / P2-2 由 Coordinator 实读后裁决通过；明细见下）                                               |
| 2026-12-15 | 波次 3  | M4 批次 C（W1–W5 `t3-model-capsule`）合流 `swarm-dev`                                  | 完成（`f1a4fd8877`；27 个文件 `+6375 / −18`，合流验收见下；摘要见 §6.5）                                                                                                                      |
| 2026-12-15 | 波次 3  | M4 批次 C 合流验收（`f1a4fd8877`）                                                     | 完成（`vp run i18n:check`、`vp run check`、`vp test run` 62/62、许可清单核验、`vp run knip:check` 全部通过；明细见下）                                                                        |
| 2026-12-15 | 波次 3  | M2 独立审查与返修派发                                                                  | 完成（`[M2 审查 · astra-med]` 裁决 0 P0 / 4 P1 / 4 P2；`[M2 攻坚返修 · astra-med]` 完成定点收口；明细见下）                                                                                   |
| 2026-12-15 | 波次 3  | 文档同步：本地魔改批次 A、B 合流登记，规格书回填 W13 挂载点与实测侵入表                | 完成（本文档）                                                                                                                                                                                |
| 2026-12-15 | 波次 3  | 文档同步：本地魔改批次 C 合流登记与 M4 收口，规格书回填批次 C 实测侵入表与第 #6 条裁决 | 完成（本文档）                                                                                                                                                                                |
| 2026-12-15 | 波次 3  | M2 独立复审与尾项收口                                                                  | 完成（第二轮独立复审通过；收口四项尾项：不确定时创建同名外部群防误写、未知流缺陷时失效旧快照、并发订阅峰值 ≤ 1、补齐 6 项回归断言）                                                           |
| 2026-12-15 | 波次 3  | M2 合流 `swarm-dev`                                                                    | 完成（`18ef978428`；35 个文件 `+6210 / −12`，其中新增 `apps/web/src/components/swarm/*` 16 个文件 4736 行；台账见 §5.3）                                                                      |
| 2026-12-15 | 波次 3  | M2 合流后实测验收（`18ef978428`）                                                      | 完成（`vp run i18n:check` 通过；`vp test run` 14 个测试文件 1753 项用例全绿；`vp run knip:check` 无问题；全库 `vp run check` 通过；明细见下）                                                 |
| 2026-12-15 | 波次 3  | 文档同步：M2 合流登记，§5.3 按实读口径改写为实际合流台账，波次 3 收口                  | 完成（本文档）                                                                                                                                                                                |
| 2026-12-15 | 波次 4  | M3 规格书拍板合流 `swarm-dev`                                                          | 完成（`2892060b7a`；新增 `docs/swarm/M3_SWARM_SPEC.md` 672 行；#1A–#5A 全部采纳推荐方案 A，迁移定为 `user_version = 3`，§5.3 补充允许 `forkFrom: "coordinator"`）                             |
| 2026-12-15 | 波次 4  | M3 后端实现（`[M3 后端实现 · deepseek-high]`）                                         | 完成（基于 `2892060b7a` 派发并交付；审查、返修与合流见下方各条）                                                                                                                              |
| 2026-12-15 | 波次 4  | M3 后端独立审查与返修                                                                  | 完成（`[M3 后端审查 · astra-med]` 0 P0 / 4 P1 / 3 P2 → `[M3 后端返修 · astra-med]`；`[M3 后端复审 · astra-med]` 剩余 2 项并发 P1 → `[M3 后端尾项收口 · astra-low]` 完成并复核通过；明细见下） |
| 2026-12-15 | 波次 4  | M3 后端合流 `swarm-dev`                                                                | 完成（`53ffcc8fc6`；23 个文件 `+2812 / −112`，全部位于 Swarm 命名空间目录，官方原文件 0 新增、0 修改；台账见 §5.4）                                                                           |
| 2026-12-15 | 波次 4  | M3 后端合流后实测验收（`53ffcc8fc6`）                                                  | 完成（联合 `vp test run` 13 个测试文件 156 项通过，`vp run knip:check` 与全库 `vp run check` 通过；明细见下）                                                                                 |
| 2026-12-15 | 波次 4  | 派发 M3 前端实现（`[M3 前端实现 · sol-high]`）                                         | 完成（基于 `53ffcc8fc6` 派发并交付；合流见下）                                                                                                                                                |
| 2026-12-15 | 波次 4  | M3 前端合流 `swarm-dev`                                                                | 完成（`8ecbeb1eab`；20 个文件 `+1849 / −98`：9 个 Swarm 组件与状态文件、11 个 i18n 文件 `+264 / −11`；官方原文件 0 改动）                                                                     |
| 2026-12-15 | 波次 4  | M3 终态群后端硬门控合流 `swarm-dev`                                                    | 完成（`b139b800ca`；2 个文件 `+96 / −5`，全部位于 `apps/server/src/swarm/`，官方原文件 0 改动）                                                                                               |
| 2026-12-15 | 波次 4  | 文档同步：M3 后端合流登记与前端派发                                                    | 完成（`969ff60905`）                                                                                                                                                                          |
| 2026-12-15 | 波次 4C | M4 上游同步演练                                                                        | 完成（与 `upstream/main` 演练，自定义命名空间零冲突；M0 专项测试 43/43 回归通过；演练不产生提交，结果由 Coordinator 登记）                                                                    |
| 2026-12-15 | 波次 5  | Swarm UI v2 规格建档、像素蜂图标族与关系图布局引擎                                     | 完成（`90caef61c4`；6 个文件 `+1472 / −3`：新增 `SWARM_UI_V2_SPEC.md`、`SwarmIcons.tsx`、`SwarmIcons.test.tsx`、`graphLayout.ts`、`graphLayout.test.ts`，`entry.tsx` 改用新图标）             |
| 2026-12-15 | 波次 5  | Swarm UI v2 独立审查与合流 `swarm-dev`                                                 | 完成（`22104d712c`；27 个文件 `+5641 / −522`；经两轮独立 Codex 审查与复审；验收明细见下）                                                                                                     |
| 2026-12-15 | 波次 5  | 文档同步：M3 前后端闭环、M4 收口与波次 5 合流登记，新增 §5.5 宿主挂载台账              | 完成（本文档）                                                                                                                                                                                |

**M0 最终验收摘要（`9c932d6341`）**：经两轮 Codex 独立审查后，由疑难攻坚（`escalation` 角色，`gpt-6.3-astra` / `low`）完成根因收口，最终按以下五点验收：

1. **共享内核 flock 互斥**：CLI 脚本与桌面更新器共用同一把锁 `<root>/.install.lock`（`flock`），并发安装只有一个能进入事务。
2. **PreReady / Ready 双阶段 `.desktop` 参数保留**：启动的两个阶段都会重写 `.desktop`，两处写入口均保留用户追加的 `Exec` 参数（如 `--ozone-platform=x11`）。
3. **`.pending-install` 启动确认**：安装完成先落 `.pending-install` 标记，新版本首次启动时由 `confirmTarballStartup` 确认并清除标记、删除备份；未确认的安装可由 `recoverPendingInstall` 回退，脚本也拒绝覆盖带标记的版本目录。
4. **真实代理零污染断言**：`scripts/swarm/t3-swarm-update.test.ts` 在套件前后对真实 `t3-code-proxy` 做 sha256 与 mtime 快照比对，断言测试全程字节不变。
5. **合流后测试全绿**：专项测试 43/43 通过，`vp run check:changed` 全绿。

**M1 最终验收摘要（`7457975cc0`）**：M1 Swarm 服务端内核合流 `swarm-dev`，按以下八点验收：

1. **10 个 WS RPC**：`swarm.list` / `get` / `create` / `add` / `dispatch` / `post` / `overview` / `stop` / `kill` / `subscribe`（`packages/contracts/src/swarm/rpc.ts`）。其中 `swarm.add` 为 M2 规格建档时建议补齐的接口，已随 M1 落地，M2 的完整拉人验收不再依赖额外补接口。
2. **独立 `swarm.sqlite`**：Swarm 独立落库，启动时校验 WAL 模式并重建内存索引；`statev2.sqlite` 结构零改动。
3. **单工具 `swarm` MCP，零预算影响**：工具注册在 `McpHttpServer.layerTools` 之外，并以独立的可见性门控限定可见范围；`AgentContextBudget.test.ts` 与 `agentContextBudget.json` 零改动（见 §5.2）。
4. **统一 2 秒防抖与精确一次轮次计费**：成员唤醒统一经 2 秒防抖窗口合并，每轮只计费一次。
5. **并发建员串行化与历史花名校验**：同一 Swarm 的并发建员经串行锁排队，成员花名须通过历史花名校验。
6. **跨轮与重启自动镜像**：成员的普通输出跨轮自动镜像到看板，服务重启后继续生效。
7. **`RpcInstrumentation` 聚合映射**：10 个 `swarm.*` 方法统一映射到 `swarm` 聚合分组（`SWARM_RPC_AGGREGATES`）。
8. **`Swarm.layer` / `optionalLayer` 依赖边界**：服务端启动时由 `server.ts` 提供 `Swarm.layer`；`ws.ts` 只通过 `SwarmWsHandlers.optionalLayer` 可选获取服务，WS 层不强依赖 Swarm。

合流后验证：全库 `vp run check` 8844 文件 0 错误、`vp run knip:check` 全绿、22 个测试文件 265/265 通过。

**M4 本地魔改（W1–W13）最终验收摘要（批次 A `6b5e9722be` + 批次 B `96e1d7df28` + 批次 C `f1a4fd8877`）**：W1–W13 共 13 项全部原生合流 `swarm-dev`，逐批摘要见 §6.5。批次 C 的审查、返修与合流验收按以下三点记录：

1. **批次 C 审查与返修**：Codex 独立审查给出 0 P0 / 2 P1 / 3 P2。`[批次C返修 · astra-low]` 完成 P1-1（提供商不可用分支保留单个 W6 圆环与单个 W7 内联权限控件，回归用例落在 `ComposerControlsBar.browser.test.tsx:102-118`）、P1-2（恢复 W3 中点取整，移除松手速度投影）、P2-3（W4 通用 Orchestrator 按完整多段后缀反向配对，`adapter.test.ts` 新增 1 例）。P2-1 / P2-2 由 Coordinator 实读确认并通过裁决（P2-2 的结论见 [LOCAL_MODS_SPEC.md](./LOCAL_MODS_SPEC.md) §6.5 W1）。
2. **批次 C 合流验收（`f1a4fd8877`）**：合流后在 `swarm-dev` 实测通过：`vp run i18n:check` 通过；`vp run check` 15 个文件格式正确，13 个代码 / 配置文件 0 警告 / 0 错误；`vp test run` 5 个文件 62/62 通过；`generateThirdPartyLicenseManifest` 核验 `t3-model-capsule` custom notice 有效；`vp run knip:check` 通过（无未使用导出 / 依赖）。
3. **官方源码侵入**：批次 C 只改 1 个官方源码文件 `apps/web/src/components/chat/ComposerControlsBar.tsx`（5 行，`+5 / −5`）；另有官方测试文件 `ComposerControlsBar.browser.test.tsx`（`+17`）与获豁免的 `third-party-licenses.config.json`（`+7 / −0`）。逐行挂载点见 [LOCAL_MODS_SPEC.md](./LOCAL_MODS_SPEC.md) §7。

**M2 独立审查与返修**：`[M2 前端实现 · sol-high]` 交付后，`[M2 审查 · astra-med]` 完成第一轮独立审查，裁决 0 P0 / 4 P1 / 4 P2。4 项 P1：① 流解码遇到 `SchemaError` 时陷入重试循环；② 外部建群的同步与双订阅问题；③ 未挂载线程的撤权与环境移除后的清理；④ 11 份翻译文件冲突。另有 4 项 P2。`[M2 攻坚返修 · astra-med]` 定点收口后通过第二轮独立复审，再收口 4 项尾项：创建结果不确定时不再直接重试，改为列出该线程下新出现的群交由用户确认接管（防误写）；订阅流出现未知缺陷时标记 `defected` 并清空 `snapshotToken`，使旧快照失效（不再重试循环）；同一线程的订阅串行化，并发订阅峰值 ≤ 1；补齐 6 项回归断言。

**M2 最终验收摘要（`18ef978428`）**：M2 原生 Swarm 面板随 `18ef978428` 合流 `swarm-dev`，按以下六点验收：

1. **三入口单例**：命令面板（`action:open-thread-swarm`）、右侧面板「添加」菜单与 `useRightPanelActions` 的 `addSwarmSurfaceStable` 三个入口都经 `entry.tsx` 的 `openSwarm` 打开；`rightPanelStore.ts` 把 `swarm` 登记为单例面板（`singletonSurface`），同一线程不会出现两个 Swarm 页签；`closedViewStore.ts` 与 `copyThreadReference.ts` 各补 1 个 `case "swarm"`。
2. **常驻挂载、共享订阅与并发峰值 ≤ 1**：`RightPanelSurfaceContent.tsx` 的导出改为外层包装，按 `swarmMounted` 把 `SwarmSurfaceSlot` 常驻挂载，切到其他面板时隐藏而不卸载，避免每次切换都重新订阅；同一线程的订阅由 `state.ts` 内每注册表一把的信号量串行，面板与页签徽标共用同一订阅，并发订阅峰值 ≤ 1。
3. **旧服务降级与会话能力记忆**：`unsupportedSwarm` 识别 `SchemaError` 与 `Unknown request tag` 两类特征，分别把 `subscribeUnsupported` / `addUnsupported` 记入 `swarmCapabilities`，按环境会话记忆；会话、传输变化或环境移除时重置，面板据 `readCopy.old` / `readCopy.noAdd` 提示。
4. **撤权与环境移除的缓存清理**：`swarmSession` 派生 `denied` / `removed` / `sessionId` / `transport`，`swarmList` 以它作为刷新触发；撤权或环境已移除时不再记忆能力，未挂载线程的订阅与回执随 `Atom.setIdleTTL(0)` 在卸载后清理。
5. **安全确定创建**：`SwarmCreateView.tsx` 以 `permissionAtom` 门控创建；创建结果不确定时（失败且不带 Swarm 失败码）不重复创建，而是重新拉取列表、找出该线程下新出现的群供用户选择「打开既有群」或确认「这是我创建的」后再续写目标与成员；目标与成员分步保存，目标在他处被改动时提示冲突而不覆盖。
6. **零 `client-runtime` 改动**：Swarm 的 RPC 命令、查询与订阅全部在 `apps/web/src/components/swarm/state.ts` 内用官方既有的 `createEnvironmentRpcCommand` / `createEnvironmentRpcQueryAtomFamily` / `createEnvironmentSubscriptionAtomFamily` 定义，`packages/client-runtime` 相比建档预估零改动。

合流后验证（`swarm-dev` 实测）：`vp run i18n:check` 通过；`vp test run` 14 个测试文件 1753 项用例全绿（含 Swarm 单测与浏览器测试、受影响的宿主测试及 `reactCompilerCoverage.test.ts` 1662 项）；`vp run knip:check` 无问题；全库 `vp run check` 9349 个文件格式正确、8899 个文件 0 警告 / 0 错误，`astro check` 43 个文件 0 错误。挂载点实读台账见 §5.3。

**M3 规格拍板与施工派发**：规格书 [M3_SWARM_SPEC.md](./M3_SWARM_SPEC.md) 随 `2892060b7a` 合流 `swarm-dev`（新增 672 行）。5 项待决事项 #1A–#5A 全部采纳推荐方案 A（`fork` 采用结构化摘要继承、`model` 仅在 `waiting` / `stopped` 时可切换、Watchdog 只提醒并唤醒 Coordinator、时间线产物只允许相对路径、「已合流」须显式确认）；M3 的迁移版本号定为 `user_version = 3`（M1 已占用 v2），§5.3 补充允许 `forkFrom: "coordinator"`。`[M3 后端实现 · deepseek-high]` 基于 `2892060b7a` 施工并交付，经两轮 Codex 独立审查、返修与尾项收口后合流 `53ffcc8fc6`（验收摘要见下）。`[M3 前端实现 · sol-high]` 基于 `53ffcc8fc6` 施工并交付，负责规格 §9.2 中 B2 / B5 / B6 的面板部分，随后合流 `8ecbeb1eab`（验收摘要见下）。

**M3 后端最终验收摘要（`53ffcc8fc6`）**：M3 后端内核与契约合流 `swarm-dev`，覆盖 [M3_SWARM_SPEC.md](./M3_SWARM_SPEC.md) 的 B1 + B2 后端 + B3 + B4 + B5 后端 + B6 后端（B2 / B5 / B6 的面板部分与 B7 集成验收不在本次合流内），按以下四点验收：

1. **覆盖范围**：B1 契约与 v3 迁移（`user_version = 3`，只扩独立 `swarm.sqlite` 的 `swarm_members`）；B2 后端的 `switchModel`、MCP `model` 与 WS `swarm.model`；B3 的 `fork` 摘要继承（`SwarmFork.ts`）；B4 的 `SwarmWatchdog`；B5 后端的写入校验（`SwarmTimeline.ts`）；B6 后端的基线记录、MCP `diff` / `merge` 与 WS `swarm.merge`。
2. **基线引用与 Diff 预览的实测结论**：官方 `fetchWorktreeBaseCommit` 主要面向远端引用，对 `HEAD` / 本地分支返回 `null` 并触发远端 fetch，无法用来把基线解析为精确提交；因此按规格 §7.1 的备选方案保留基线引用字符串写入 `baseRef`，未为此新增官方 Git 能力。`ReviewService.getDiffPreview` 复用官方授权边界；返回的来源缺少完整文件清单（`files: undefined`）时明确拒收，提示直接在成员 worktree 中审阅，不给出可能不完整的 Diff。
3. **并发与生命周期**：`switchModel` 与直接唤醒、防抖唤醒共享同一把成员级互斥锁（`SwarmWakes.withMemberTurnLock`），切换不会插入进行中的轮次；官方模型切换命令成功后进入不可中断的记账。`SwarmWatchdog` 每个群同一时刻只有一个停滞槽位，新成员与暂停后恢复的群从当前时刻起算，巡检按群版本号防止旧快照覆写新状态。
4. **合流后实测验收**：联合 `vp test run` 13 个测试文件 **156 项通过**（含 `AgentContextBudget.test.ts`、`RpcAuthorization.test.ts`、`McpHttpServer.test.ts` 与 Web `components/swarm` 兼容测试）；`NODE_OPTIONS="--max-old-space-size=6144" vp run knip:check` 通过；全库 `vp run check` 通过（`astro check` 43 个文件 0 错误，`9356` 个文件格式正确，`8905` 个文件 0 警告 / 0 错误）。官方原文件 0 新增、0 修改，台账见 §5.4。

**M3 前端与终态硬门控最终验收摘要（`8ecbeb1eab` + `b139b800ca`）**：M3 面板部分随 `8ecbeb1eab` 合流 `swarm-dev`（20 个文件 `+1849 / −98`），后端终态硬门控随 `b139b800ca` 合流（2 个文件 `+96 / −5`）。两次提交只改动 `apps/web/src/components/swarm/*`、`apps/server/src/swarm/*` 与 Web 翻译文件，官方原文件 0 改动，M3 前后端闭环：

1. **时间线预览**：新增 `SwarmTimeline.tsx`，`overview.timeline` 产物在面板内懒加载预览；HTML 等附件产物不内嵌，点击时先对 `HEAD` 探测，可达则下载，否则退回文本路径。
2. **ADR-003 切模型**：新增 `SwarmModelPicker.tsx`，成员详情内的模型热切换沿用 ADR-003 的 Provider 与模型护栏（排除协调器同实例同模型与 `aoko` 系列）；服务端 `swarm.model` 仍只在 `waiting` / `stopped` 时可切换。
3. **单源 Diff 与串行合流锁**：新增 `SwarmWorktreeDiff.tsx`，差异只取一个来源（非 `HEAD` 基线且有 `mergeBase` 时用分支区间，否则用工作区）；成员详情的合流控制共用一把串行合流锁（`mergeLock`），开始、确认已合流、取消只做记账，Git 操作由 Coordinator 执行。
4. **终态群后端硬门控**：`b139b800ca` 在 `SwarmService` 新增 `requireMutableSwarm`，对 `stopped` / `completed` 终态群的模型切换（`switchModel`）与合流控制（`mergeControl`）直接返回 `swarm_halted`，对应回归用例补入 `SwarmService.test.ts`。

**M4 上游同步演练（波次 4C）**：W1–W13 已全部原生迁入（批次 A、B、C），M0 专项测试 43/43 回归通过；与 `upstream/main` 做同步演练，证实 Swarm 与本地魔改所在的自定义命名空间与上游零冲突。演练不产生提交，本条为 Coordinator 登记的演练结论。

**波次 5 · Swarm UI v2 最终验收摘要（`90caef61c4` + `22104d712c`）**：规格书 [SWARM_UI_V2_SPEC.md](./SWARM_UI_V2_SPEC.md) 以 `b139b800ca` 为基线，与像素蜂图标族、关系图布局引擎随 `90caef61c4` 合流（6 个文件 `+1472 / −3`）；聊天双入口、三页重构与关系图回放随 `22104d712c` 合流（27 个文件 `+5641 / −522`）。两次提交合计 31 个文件 `+7109 / −521`，按以下六点验收：

1. **原创 16×16 矢量像素蜂图标族**：`SwarmIcons.tsx` 导出 `SwarmIcon` / `CoordinatorBeeIcon` / `MemberBeeIcon` / `AllBeesIcon`，全部为自绘内联 `<svg viewBox="0 0 0 16 16" shapeRendering="crispEdges">`，无字体、栅格、外链与动画。成员图标按 6 个角色预设取色，自定义花名按 FNV-1a 哈希固定落色，右上角点覆盖 5 种状态；单个完整 SVG 序列化后实测 434B–683B，低于规格 1,024 字节上限。
2. **位置 A 聊天双入口**：新增 `SwarmChatEntry.tsx` 与 `loadSwarmChatEntry.ts`，入口经共享的 `swarmList` 去重发现当前线程的群，有群时才按需加载入口模块。无线程对应的群时为 0 条 `swarmLive` WS 订阅、0 个可见 DOM 节点、0 因普通聊天消息增长触发的重渲染；草稿线程 0 Swarm 请求。时间线行内入口与输入区上方药丸互斥显示（行内入口在视口内时不显示药丸），同一群的 `swarmLive` 并发订阅峰值 ≤ 1。
3. **导航与响应式**：面板底部改为一条 40px 高的 4 项下划线导航（概览 / 看板 / 成员 / 关系图），按 320 / 520 / 880 / 1024px 四档宽度切换布局，宽屏为左栏加看板双栏、窄屏为单栏。
4. **Overview / Board / Members 重构**：Overview 新增工作组进度、工作线汇总与成员快速坞，时间线默认折叠；Board 增加搜索与结构化筛选，并按「发送者 → 提及目标」显示消息路由；Members 改为可搜索、可展开的成员摘要，展开区内保留切模型、Diff、串行合流、定向消息与终止。
5. **纯前端 `SwarmGraph`**：`graphLayout.ts` 为无 React、DOM、网络与系统时间的纯函数布局，`SwarmGraph.tsx` 提供蜂巢与提及两种视图，回放只在用户显式播放时用单个可取消定时器离散推进，无 `requestAnimationFrame` 循环、SVG 动画或常驻时钟。全部图形从 `SwarmSnapshot` 推导，0 后端、0 契约、0 `client-runtime`、0 数据库改动。
6. **翻译与验收**：Web 11 国翻译文件各追加 94 个键（11467 → 11561 键，合计 `+1317 / −11`），原有 126,137 个键值对的键、值与顺序逐字节不变，仅原末行补了分隔逗号。合流前经两轮独立 Codex 审查与复审；合流验证为 `vp test run` 6 个测试文件 1755 项通过（含 Swarm 专项与 `reactCompilerCoverage.test.ts`），全工作区 `vp run check`、`vp run i18n:check` 与 `vp run knip:check` 全部通过。

官方宿主挂载台账见 §5.5。

---

## 5. 官方原文件极薄挂载点总台账

> 原则：每处挂载 1~5 行；行号为 `64fe9a63cd` 实读值，上游同步后由同步工作流按本表逐项核对。 Swarm 自身代码一律不得写进这些文件。

### 5.1 M0（tar.gz 构建与自更新，ADR-001）

> **实读口径（2026-12-14，M0 合流后复核）**：M0 已随提交 `9c932d6341` 合流 `swarm-dev`。下表行号与规模取自该提交相对父提交 `54bc145048` 的 `git diff`；这 7 个官方文件自 `64fe9a63cd` 起未再变动，故「旧行号」即 `64fe9a63cd` 行号，「新行号」为 `9c932d6341` 行号（「`:N` 之后」表示纯插入）。上游同步后须重新核对。
> 合计改动 **7 个官方文件，`+66 / −15`**（整个提交 17 个文件，`+4409 / −15`，其余 10 个为新增文件）。

| #   | 官方文件                                          | 行号（旧 → 新）                                                                                                                                       | 实际改动                                                                                                                                                                                                                                                                                                                                               | 规模       | 与建档时预估的差异                                                           |
| :-- | :------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------- | :--------------------------------------------------------------------------- |
| 1   | `apps/desktop/src/app/DesktopCliShim.ts`          | `:7` 之后 → `:8`；`:186` → `:187-192`                                                                                                                 | 引入 `TarballInstall`；CLI shim 直连目标经 `stabilizeDirectCliShimTarget` 稳定指向 `current`                                                                                                                                                                                                                                                           | `+7 / −1`  | 建档时未登记；审查前 `+9 / −1`，收口后删除多余引入                           |
| 2   | `apps/desktop/src/app/DesktopLinuxUrlHandler.ts`  | `:9` 之后 → `:10`；`:83` 之后 → `:85-86`；`:85` → `:88`；`:96` 之后 → `:100-105`；`:220` → `:229`；`:240` 之后 → `:250-253`；`:243` 之后 → `:257-258` | Ready 阶段写 `.desktop`：引入 `TarballInstall`；`renderUrlHandlerDesktopEntry` 新增可选入参 `desktopEntryPath` / `previousEntry`，渲染结果经 `preserveDesktopEntryExecArgs` 包裹以保留用户追加的 `Exec` 参数；`execTarget` 回退值改为 `stableLinuxProcessExecTarget()`；读取现有 `.desktop` 内容的 4 行由原 `:247-250` 前移到 `:250-253`（先读后渲染） | `+17 / −6` | 建档时未登记；**超出**（参数保留逻辑集中到此文件）                           |
| 3   | `apps/desktop/src/app/DesktopPreReadyPlatform.ts` | `:23` 之后 → `:24`；`:145` → `:146-147`；`:176` 之后 → `:179`                                                                                         | PreReady 阶段写 `.desktop`：引入 `TarballInstall`；`execTarget` 回退值改为 `stableLinuxProcessExecTarget()`；`:171` 处调用 `renderUrlHandlerDesktopEntry` 时传入 `desktopEntryPath`，使 PreReady / Ready 两阶段都保留用户追加的启动参数                                                                                                                | `+4 / −1`  | 建档时未登记；审查前 `+20 / −9`，收口后逻辑收敛进 `TarballInstall` 与第 2 项 |
| 4   | `apps/desktop/src/main.ts`                        | `:34` 之后 → `:35`；`:144` → `:145`                                                                                                                   | 引入 `TarballUpdaterRuntime`；`ElectronUpdater.layer` 换为 `TarballUpdaterRuntime.resolveLayer(ElectronUpdater.layer)`（非 tarball 安装保持官方层）                                                                                                                                                                                                    | `+2 / −1`  | 符合（预估 3 行）                                                            |
| 5   | `apps/desktop/src/updates/DesktopUpdates.ts`      | `:30` 之后 → `:31`；`:364` 之后 → `:366`；`:380` → `:382`；`:481-490` → `:483-493`；`:508` 之后 → `:512`；`:1404` 之后 → `:1409-1410`                 | 引入 `confirmTarballStartup`；新增 `isTarballPackage` 入参；Linux「不可自动更新」判定追加 `!args.isTarballPackage`；`isDebPackage` / `isTarballPackage` 改为由 `linuxPackageType`（`deb` / `tarball`）派生；`configure` 在 tarball 安装启动时调用 `confirmTarballStartup` 确认 `.pending-install`                                                      | `+12 / −6` | 基本符合（预估 3 行）；审查前 `+9 / −6`，收口后新增启动确认                  |
| 6   | `scripts/build-desktop-artifact.ts`               | `:46` 之后 → `:47-50`；`:4238` 之后 → `:4243-4249`；`:4337` 之后 → `:4349-4359`                                                                       | 引入 `TARBALL_UPDATE_BUILD_ENV` / `writeTarballUpdateManifest`；仅在 `platform === "linux" && target === "tar.gz"` 时向 `buildEnv` 写入更新清单信息并在打包后写出清单                                                                                                                                                                                  | `+22`      | **超出**（预估 0 行，必要时 1~3 行）                                         |
| 7   | `scripts/linux-after-pack.ts`                     | `:6` 之后 → `:7`；`:23` 之后 → `:25`                                                                                                                  | 引入并调用 `writeTarballUpdateResources`，向包内 `resources/` 注入更新资源                                                                                                                                                                                                                                                                             | `+2`       | 建档时未登记                                                                 |

**新增独立文件（10 个，全部位于 Swarm 命名空间目录）**：

| 文件                                              | 用途                                                                                                                                                                                                          |
| :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/desktop/src/swarm/TarballUpdater.ts`        | 独立更新器，对接 `xieyh2002/t3code` GitHub Releases；含 `.pending-install` 的启动确认（`confirmTarballStartup`）与回退（`recoverPendingInstall`）                                                             |
| `apps/desktop/src/swarm/TarballUpdater.test.ts`   | 更新器、安装布局与 `DesktopUpdates` tarball 判定的单测                                                                                                                                                        |
| `apps/desktop/src/swarm/tarballInstall.ts`        | 安装布局解析（`<root>/<version>/t3code` 与 `<root>/current` 软链）；启动器稳定指向 `current`、保留 `.desktop` 的 `Exec` 参数；`acquireInstallLock`（`flock` 锁 `<root>/.install.lock`，CLI 脚本使用同一把锁） |
| `apps/desktop/src/swarm/tarballManifest.ts`       | 运行期更新清单与 `app-update.yml` 契约（含 `sha256sum -c` 兼容的校验文件解析）                                                                                                                                |
| `apps/desktop/src/swarm/tarballUpdaterRuntime.ts` | 判断安装形态；tarball 安装时用 Swarm 更新器替换 `ElectronUpdater` 层，其他构建保持官方层不变                                                                                                                  |
| `scripts/swarm/tarball-post-build.ts`             | 构建期写出更新资源、`app-update.yml` 与清单（`electron-builder` 不为 `tar.gz` 写更新元数据）；供 `build-desktop-artifact.ts` 与 `linux-after-pack.ts` 调用                                                    |
| `scripts/swarm/t3-swarm-update.sh`                | 安装 / 更新 / 回滚脚本（`install`、`update`、`list`、`rollback`、`setup-desktop`）                                                                                                                            |
| `scripts/swarm/t3-swarm-update.test.ts`           | CLI 脚本测试：回滚到官方嵌套布局、并发锁、代理脚本迁移、`.desktop` 重写；套件前后对真实 `t3-code-proxy` 做快照比对，断言零改动                                                                                |
| `.github/workflows/release-custom.yml`            | Fork 专用的 Linux x64 `tar.gz` 发版工作流                                                                                                                                                                     |
| `.github/workflows/sync-upstream.yml`             | 上游同步工作流：只创建 `sync/<tag>` 分支并向 `swarm-dev` 发起 PR，不触碰 `main`、不自动合并                                                                                                                   |

**本次未改动的官方文件**：

| 官方文件                                                    | 行号     | 处置                                                                                                |
| :---------------------------------------------------------- | :------- | :-------------------------------------------------------------------------------------------------- |
| `apps/desktop/src/app/DesktopConfig.ts`                     | `:60`    | 按计划不改代码，由启动包装 / 更新脚本设置 `T3CODE_DISABLE_AUTO_UPDATE`                              |
| `scripts/install.sh`                                        | `:20-21` | `repo="pingdotgg/t3code"`；Swarm 版本不使用该脚本，安装 / 更新走 `scripts/swarm/t3-swarm-update.sh` |
| `apps/web/src/lib/bootError.ts`                             | `:5`     | 已拍板保持原状，不改指 Fork 仓库（裁决见 M1 规格 §9 第 6 项）                                       |
| `apps/web/src/components/settings/MultipleAccountsNote.tsx` | `:10`    | 文档链接仍有效，保留                                                                                |
| `apps/web/src/components/workflows/WorkflowInbox.tsx`       | `:99`    | 同上，保留                                                                                          |
| `.github/workflows/ci.yml`                                  | `:40-52` | 不改；新增 workflow 的 checkout 照抄其 sparse-checkout 写法（见 §7.1）                              |

**审查结论**：经两轮 Codex 独立审查与疑难攻坚收口，第 2 项 `DesktopLinuxUrlHandler.ts`（`+17`）与第 6 项 `scripts/build-desktop-artifact.ts`（`+22`）仍超出 ADR-002「官方原文件只留 1~5 行」原则，按现量随 `9c932d6341` 合流；上游同步时这两个文件须逐 hunk 核对。审查中曾把 `DesktopStartupRecovery.ts` 与 `apps/web/src/components/desktopUpdate.logic.ts` 的仓库地址改指 Fork，已撤销并保持官方原样，不计入台账。

### 5.2 M1（contracts / server）

> **实读口径（2026-12-15，M1 合流后复核）**：M1 已随提交 `7457975cc0` 合流 `swarm-dev`。下表行号与规模取自 `git diff -U0 e86e3779cd..7457975cc0`：「旧行号」为前置提交 `e86e3779cd` 行号，「新行号」为 `7457975cc0` 行号，「`:N` 之后」表示纯插入。这 9 个官方文件自 `64fe9a63cd` 起到 `e86e3779cd` 未再变动，故旧行号与建档时的 `64fe9a63cd` 行号一致。上游同步后须重新核对。
> 合计改动 **9 个官方文件，`+29 / −3`**（整个提交 35 个文件，`+6381 / −3`，其余 26 个为新增 Swarm 文件，见下表）。

| #   | 官方文件                                              | 行号（旧 → 新）                                                                              | 实际改动                                                                                                                                          | 规模      | 与建档时预估的差异                                                                                                      |
| :-- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ | :-------- | :---------------------------------------------------------------------------------------------------------------------- |
| 1   | `packages/contracts/src/index.ts`                     | `:84` 之后 → `:85-86`                                                                        | 新增 `export * from "./swarm/index.ts";`（另带 1 个空行）                                                                                         | `+2`      | 预估 1 行；多 1 个空行                                                                                                  |
| 2   | `packages/contracts/src/rpc.ts`                       | `:51` 之后 → `:52`；`:2972` 之后 → `:2974`                                                   | 引入 `SWARM_WS_RPCS`；并入 `WsRpcGroup.make`                                                                                                      | `+2`      | 符合                                                                                                                    |
| 3   | `packages/contracts/src/clientRpcPermissions.ts`      | `:18` 之后 → `:19`；`:115` 之后 → `:117`                                                     | 引入 `SWARM_CLIENT_GUARDED_RPC_SCOPES`；并入 `CLIENT_GUARDED_RPC_SCOPES`                                                                          | `+2`      | 符合                                                                                                                    |
| 4   | `apps/server/src/auth/RpcAuthorization.ts`            | `:2` 之后 → `:3`；`:267` 之后 → `:269`                                                       | 引入 `SWARM_WS_REQUIRED_SCOPES`；并入 `RPC_REQUIRED_SCOPES`                                                                                       | `+2`      | 符合                                                                                                                    |
| 5   | `apps/server/src/ws.ts`                               | `:156` 之后 → `:157`；`:2677` 之后 → `:2679`；`:4747` 之后 → `:4750`；`:4865` 之后 → `:4869` | 引入 `SwarmWsHandlers`；处理器并入 `...(yield* SwarmWsHandlers.make)`；取 `optionalLayer`；在 provide 链中加入 `Layer.provide(swarmLayer)`        | `+4`      | 预估上限 3 行；**超出 1 行**（`optionalLayer` 的获取与提供各占 1 行）                                                   |
| 6   | `apps/server/src/mcp/McpToolAccess.ts`                | `:34` 之后 → `:35`；`:448` 之后 → `:450`                                                     | 引入 Swarm 的 `enabledWhen`（别名 `swarmEnabledWhen`）；登记进 `THREAD_ONLY` 白名单                                                               | `+2`      | 符合；预估写作 `SwarmMcpVisibility.enabledWhen`，实际取自 `swarm/mcp/tools.ts`（同一门控的装配入口）                    |
| 7   | `apps/server/src/mcp/McpHttpServer.ts`                | `:35` 之后 → `:36-37`；`:1687` 之后 → `:1690-1692`；`:1953` → `:1958`                        | 引入 `SwarmHandlers` / `SwarmToolkit`；新增独立导出 `layerSwarmRegistration`（带 1 行注释）；`layer` 的 `Layer.mergeAll` 追加该注册               | `+6 / −1` | 预估 2 行；**超出**（多 1 行 import，另把注册拆成独立导出并加注释）；Swarm 工具仍未进入 `layerTools`                    |
| 8   | `apps/server/src/server.ts`                           | `:69` 之后 → `:70`；`:1007` → `:1008`                                                        | 引入 `Swarm`；`layerMakeRoutes` 中 `Layer.provide(PeerLinkRequests.layer)` 改为 `Layer.provide(Layer.merge(PeerLinkRequests.layer, Swarm.layer))` | `+2 / −1` | 规模符合（预估上限 3 行）；**挂载位置与预估不同**：不在预估的 `:776` / `:987-991`，MCP 侧注册改由第 7 项承担            |
| 9   | `apps/server/src/observability/RpcInstrumentation.ts` | `:1` → `:1-6`；`:288` 之后 → `:294`                                                          | 引入 `SWARM_RPC_AGGREGATES`；并入 `RPC_AGGREGATES`                                                                                                | `+6 / −1` | 建档时未登记；`RPC_AGGREGATES` 以 `satisfies Readonly<Record<WsRpcMethod, string>>` 穷举全部 WS 方法，新增 RPC 必须登记 |

**本次未改动的官方文件**（与预估一致）：

| 官方文件                                              | 预估行号           | 处置                                                             |
| :---------------------------------------------------- | :----------------- | :--------------------------------------------------------------- |
| `apps/server/src/provider/AgentContextBudget.test.ts` | `:145-148`、`:169` | **零改动**：Swarm 工具不在 `layerTools` 内，上下文预算实测值不变 |
| `apps/server/src/provider/agentContextBudget.json`    | 全文件             | **零改动**：预算数值不变                                         |

**预估与实际的出入汇总**：建档时预估「8 个文件，侵入合计上限 17 行」，实际为「9 个文件，`+29 / −3`（净增 26 行）」。出入有三类：① `RpcInstrumentation.ts` 建档时漏登记（+6 / −1）；② `McpHttpServer.ts` 与 `ws.ts` 各超出预估上限，原因是把 Swarm 注册拆成独立导出、以及 `optionalLayer` 需要获取与提供两步；③ `server.ts` 的挂载位置从预估的两处收敛为 `layerMakeRoutes` 一处。单文件改动最多的是 `McpHttpServer.ts` 与 `RpcInstrumentation.ts`（各 7 行改动），略超 ADR-002「官方原文件只留 1~5 行」原则，按现量随 `7457975cc0` 合流；上游同步时第 5、7、8 项须逐 hunk 核对。

**新增独立文件（26 个，全部位于 Swarm 命名空间目录，合计 `+6352`）**：

| 文件                                                | 行数 | 用途                                                                                 |
| :-------------------------------------------------- | :--- | :----------------------------------------------------------------------------------- |
| `packages/contracts/src/swarm/index.ts`             | 3    | 契约包出口                                                                           |
| `packages/contracts/src/swarm/types.ts`             | 194  | Swarm、成员、消息、看板等 Schema 类型                                                |
| `packages/contracts/src/swarm/rpc.ts`               | 200  | 10 个 WS RPC 及作用域表、客户端增量权限表、聚合映射表                                |
| `packages/contracts/src/swarm/mcp.ts`               | 79   | `swarm` 工具的入参 / 结果契约                                                        |
| `apps/server/src/swarm/SwarmService.ts`             | 855  | 服务层：建群、建员、发帖、看板、暂停 / 恢复、终止                                    |
| `apps/server/src/swarm/SwarmStore.ts`               | 737  | 独立 `swarm.sqlite` 存储（WAL 校验）                                                 |
| `apps/server/src/swarm/SwarmCircuitBreaker.ts`      | 340  | 熔断器与 2 秒防抖窗口                                                                |
| `apps/server/src/swarm/SwarmReactor.ts`             | 286  | 停驻事件 Reactor，启动时拉起                                                         |
| `apps/server/src/swarm/SwarmWakes.ts`               | 278  | `@mention` 唤醒投递与自动镜像                                                        |
| `apps/server/src/swarm/SwarmRouterGuard.ts`         | 244  | 路由护栏（ADR-003 六角色与模型约束）                                                 |
| `apps/server/src/swarm/wsHandlers.ts`               | 162  | WS 处理器（`make`）与 `optionalLayer`                                                |
| `apps/server/src/swarm/SwarmRegistry.ts`            | 155  | 内存索引与参与者判定，启动时从 `swarm.sqlite` 重建                                   |
| `apps/server/src/swarm/SwarmEvents.ts`              | 48   | Swarm 事件定义                                                                       |
| `apps/server/src/swarm/SwarmWakePrompt.ts`          | 55   | 唤醒提示词与角色预设标签                                                             |
| `apps/server/src/swarm/layer.ts`                    | 42   | `Swarm.layer` 装配（Store → Registry / Events → Wakes → 熔断器 → Reactor → Service） |
| `apps/server/src/swarm/testkit.ts`                  | 19   | 测试辅助                                                                             |
| `apps/server/src/swarm/mcp/handlers.ts`             | 191  | `swarm` 工具各 action 的处理器                                                       |
| `apps/server/src/swarm/mcp/tools.ts`                | 36   | 单工具 `swarm` 的 Toolkit 与可见性门控 `enabledWhen`                                 |
| `apps/server/src/swarm/mcp/SwarmMcpVisibility.ts`   | 23   | 可见性门控实现（非成员子代理与外部客户端不可见）                                     |
| `apps/server/src/swarm/SwarmService.test.ts`        | 816  | 测试                                                                                 |
| `apps/server/src/swarm/mcp/SwarmMcp.test.ts`        | 315  | 测试                                                                                 |
| `apps/server/src/swarm/SwarmStore.test.ts`          | 310  | 测试                                                                                 |
| `apps/server/src/swarm/SwarmCircuitBreaker.test.ts` | 283  | 测试                                                                                 |
| `apps/server/src/swarm/SwarmReactor.test.ts`        | 260  | 测试                                                                                 |
| `apps/server/src/swarm/SwarmRouterGuard.test.ts`    | 211  | 测试                                                                                 |
| `apps/server/src/swarm/SwarmService.testkit.ts`     | 210  | 测试夹具                                                                             |

### 5.3 M2（web）

> **实读口径（2026-12-15，M2 合流后复核）**：M2 已随提交 `18ef978428` 合流 `swarm-dev`。下表行号与规模取自 `git diff -U0 e222f6e6fa..18ef978428`：「旧行号」为前置提交 `e222f6e6fa` 行号，「新行号」为 `18ef978428` 行号，「`:N` 之后」表示纯插入，「`:0` 之后」表示文件首行。上游同步后须重新核对。
> 合计改动 **8 个官方 Web 宿主文件，`+66 / −1`**（整个提交 35 个文件，`+6210 / −12`：新增 16 个文件 `+4736`，11 个 i18n 翻译文件 `+1408 / −11`）。**`packages/client-runtime` 零改动**：建档时预估要在 `packages/client-runtime/src/state/server.ts` 追加 Swarm 命令注册，实际全部改在 `apps/web/src/components/swarm/state.ts` 内用官方既有工厂定义，M2 的状态因此集中在一个目录。

| #   | 官方文件                                                    | 行号（旧 → 新）                                                                                                                                                                                                                                                                                               | 实际改动                                                                                                                                                                                                                                                                                                                                                                                                   | 规模       | 与建档时预估的差异                                                                         |
| :-- | :---------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------- | :----------------------------------------------------------------------------------------- |
| 1   | `apps/web/src/closedViewStore.ts`                           | `:68` 之后 → `:69`                                                                                                                                                                                                                                                                                            | `isClosedViewEntry` 的判定链追加 `case "swarm"`                                                                                                                                                                                                                                                                                                                                                            | `+1`       | 建档时未登记                                                                               |
| 2   | `apps/web/src/components/ChatView.tsx`                      | `:2837` 之后 → `:2838`；`:3885` 之后 → `:3887`；`:4765` 之后 → `:4768-4769`                                                                                                                                                                                                                                   | 取出 `addSwarmSurfaceStable`；向 `RightPanelSurfaceContent` 传 `swarmMounted`（当前渲染的面板中是否有 `swarm`）；向 `RightPanelTabs` 传 `onAddSwarm` / `swarmThreadRef`（仅服务端线程）                                                                                                                                                                                                                    | `+4`       | 建档时未登记                                                                               |
| 3   | `apps/web/src/components/CommandPalette.tsx`                | `:0` 之后 → `:1`；`:1783` 之后 → `:1785-1792`                                                                                                                                                                                                                                                                 | 引入 `openSwarm` / `SwarmIcon` / `swarmShow`；新增动作项 `action:open-thread-swarm`（打开当前线程的 Swarm）                                                                                                                                                                                                                                                                                                | `+9`       | 建档时未登记；**超出** 5 行原则（入口须按命令面板的动作项格式整段声明）                    |
| 4   | `apps/web/src/components/RightPanelTabs.tsx`                | `:0` 之后 → `:1`；`:31` 之后 → `:33`；`:192` 之后 → `:195`；`:201` 之后 → `:205`；`:386` 之后 → `:391`；`:463` 之后 → `:469`；`:684` 之后 → `:691-692`；`:788` 之后 → `:797-798`；`:1089` 之后 → `:1100`；`:1245` 之后 → `:1257`；`:1431` 之后 → `:1444`；`:1820` 之后 → `:1834-1838`；`:1996` 之后 → `:2015` | 引入 `SwarmBadgeSlot` / `SwarmIcon` / `swarmMenuActions` / `swarmTitle` 与 `ScopedThreadRef` 类型；`RightPanelTabsProps` 与 `RightPanelEmptyState` 新增 `onAddSwarm` / `swarmThreadRef` 入参；页签栏与空状态的「添加」菜单并入 `swarmMenuActions`；`surfaceTitle` / `SurfaceIcon` 各补 `case "swarm"`；`RightPanelTab` 新增 `badge` 插槽，Swarm 页签打开时渲染 `SwarmBadgeSlot`；向空状态透传 `onAddSwarm` | `+19`      | **超出**（预估 2~4 行）：预估只计了分发链上的 `case`，实际另承担徽标插槽、菜单项与入参透传 |
| 5   | `apps/web/src/components/chat/RightPanelSurfaceContent.tsx` | `:17` 之后 → `:18`；`:80` → `:81-99`；`:265` 之后 → `:285-286`                                                                                                                                                                                                                                                | 引入 `SwarmSurfaceSlot`；原导出改名为内部函数 `SurfaceContent`，新的导出 `RightPanelSurfaceContent` 作为外层包装，在 `swarmMounted` 为真时常驻挂载 `SwarmSurfaceSlot`（以 `scopedThreadKey` 为 key，切到其他面板时隐藏而不卸载）；`SurfaceContent` 内 `case "swarm"` 返回 `null`                                                                                                                           | `+22 / −1` | **超出**（预估 ≤3 行）：为了让面板常驻、切换面板不重新订阅，把原导出整体改写为包装层       |
| 6   | `apps/web/src/components/chat/useRightPanelActions.ts`      | `:0` 之后 → `:1`；`:192` 之后 → `:194-197`；`:389` 之后 → `:395`                                                                                                                                                                                                                                              | 引入 `openSwarm`；新增 `addSwarmSurfaceStable`（经 `useStableCallback`，对当前线程调用 `openSwarm`）并加入返回值                                                                                                                                                                                                                                                                                           | `+6`       | 建档时未登记；超 5 行原则 1 行                                                             |
| 7   | `apps/web/src/lib/copyThreadReference.ts`                   | `:318` 之后 → `:319`                                                                                                                                                                                                                                                                                          | `resolveActiveReferenceCopyTarget` 追加 `case "swarm"`                                                                                                                                                                                                                                                                                                                                                     | `+1`       | 建档时未登记                                                                               |
| 8   | `apps/web/src/rightPanelStore.ts`                           | `:33` 之后 → `:34`；`:97` 之后 → `:99`；`:353` 之后 → `:356-357`                                                                                                                                                                                                                                              | `RIGHT_PANEL_KINDS` 追加 `"swarm"`；`RightPanelSurface` 联合类型新增 `{ id: "swarm"; kind: "swarm" }`；`singletonSurface` 追加 `case "swarm"`，返回单例面板                                                                                                                                                                                                                                                | `+4`       | 建档时未登记                                                                               |

**本次未改动的官方文件**（与预估不同）：

| 官方文件                                          | 建档时预估                            | 处置                                                                                         |
| :------------------------------------------------ | :------------------------------------ | :------------------------------------------------------------------------------------------- |
| `apps/web/src/components/chat/ChatRightPanel.tsx` | 行号待定，渲染 `SwarmPanel`，≤3 行    | **零改动**：面板改挂在 `RightPanelSurfaceContent.tsx`（第 5 项），本文件无需感知 Swarm       |
| `packages/client-runtime/src/state/server.ts`     | `:2218`、`:2569`，追加 Swarm 命令注册 | **零改动**：命令、查询与订阅在 `apps/web/src/components/swarm/state.ts` 内定义（见本节开头） |

**预估与实际的出入汇总**：建档时预估「5 个文件，侵入合计上限约 10 行（另加按方法数计的命令注册）」，实际为「8 个官方 Web 宿主文件，`+66 / −1`，`packages/client-runtime` 零改动」。有 4 个文件超出 ADR-002「官方原文件只留 1~5 行」原则（第 3、4、5、6 项），原因都是宿主侧的装配代码（命令面板动作项、页签徽标插槽与菜单、常驻挂载的包装层），按现量随 `18ef978428` 合流；上游同步时第 4、5 项须逐 hunk 核对。

**i18n 翻译文件（11 个，按规格豁免口径单列，不计入上表）**：`apps/web/src/i18n/translations/` 下的 `de` / `en` / `es` / `fr` / `ja` / `ko` / `pl` / `pt-BR` / `ru` / `sv` / `zh` 各 `+128 / −1`（合计 `+1408 / −11`；`−1` 为原末尾键补逗号），合并后每份 11444 键（合流前 11317 键，新增 127 个 Swarm 文案键）。

**新增独立文件（16 个，全部位于 `apps/web/src/components/swarm/`，合计 4736 行）**：

| 文件                          | 行数 | 用途                                                                                                                  |
| :---------------------------- | :--- | :-------------------------------------------------------------------------------------------------------------------- |
| `entry.tsx`                   | 61   | 宿主挂载入口：`openSwarm`、`swarmMenuActions`、`SwarmSurfaceSlot`、`SwarmBadgeSlot`、标题与图标；面板与徽标按需懒加载 |
| `index.ts`                    | 1    | `SwarmPanel` 默认导出与 `SwarmTabBadge` 的出口                                                                        |
| `state.ts`                    | 433  | 状态层：全部 10 个 `swarm.*` 方法的命令 / 查询 / 订阅、事件归约、旧服务降级判定、按会话的能力记忆                     |
| `viewState.ts`                | 174  | 视图状态（当前分区、首选群、看板卡片位置）与对应 hooks                                                                |
| `hooks.ts`                    | 107  | 面板用 hooks：群列表、在线状态、写保护、刷新、操作锁、快照 token                                                      |
| `copy.ts`                     | 64   | 面板文案与失败原因到文案的映射                                                                                        |
| `mentions.ts`                 | 54   | `@mention` 解析、候选与消息分段（跳过代码块）                                                                         |
| `SwarmPanel.tsx`              | 590  | 面板主体与页签徽标                                                                                                    |
| `SwarmOverview.tsx`           | 187  | Overview 分区（目标、预算）                                                                                           |
| `SwarmBoard.tsx`              | 589  | Board 分区（消息流、`@` 补全、人类插话、急停）                                                                        |
| `SwarmRoster.tsx`             | 495  | Roster 分区（状态灯、模型标签、跳子线程）                                                                             |
| `SwarmCreateView.tsx`         | 503  | 创建视图（标题、目标、预算与成员）                                                                                    |
| `SwarmAddMemberDialog.tsx`    | 413  | 添加成员对话框与 ADR-003 六角色预设                                                                                   |
| `swarm.test-fixtures.ts`      | 77   | 测试夹具                                                                                                              |
| `state.test.ts`               | 86   | 状态层单测                                                                                                            |
| `SwarmPanel.browser.test.tsx` | 902  | 面板浏览器测试                                                                                                        |

### 5.4 M3（后端 `53ffcc8fc6`；前端 `8ecbeb1eab`；终态群后端硬门控 `b139b800ca`）

> **实读口径（2026-12-15，M3 后端合流后复核）**：M3 后端内核与契约已随提交 `53ffcc8fc6` 合流 `swarm-dev`（父提交 `8f999db841`）。文件清单与增删行数取自 `git show --numstat 53ffcc8fc6`；`git diff --numstat 8f999db841..53ffcc8fc6 -- ':!packages/contracts/src/swarm/*' ':!apps/server/src/swarm/*'` 输出为空。
> 合计 **23 个文件，`+2812 / −112`，全部位于 Swarm 命名空间目录**；**官方原文件 0 新增、0 修改**，与规格 §9.3「官方原文件 0 行新增、0 行修改」的预算一致。

**零侵入的三处依据**：

1. **上下文预算零改动**：`apps/server/src/provider/AgentContextBudget.test.ts` 与 `agentContextBudget.json` 在 `2892060b7a..53ffcc8fc6` 区间无任何改动，`swarm` 工具仍不在 `layerTools` 内（见 §7.2）。
2. **`statev2.sqlite` 零改动**：迁移只作用于独立 `swarm.sqlite`，v3 仅向 `swarm_members` 逐列追加 `base_ref` / `forked_from` / `merge_started_at` / `merged_at` 四个可空列，重复执行幂等（见 ADR-002 第 2 条）。
3. **三张穷举表无需再动官方文件**：12 个 `swarm.*` WS 方法（M1 的 10 个 + M3 新增的 `swarm.model` / `swarm.merge`）定义在 `packages/contracts/src/swarm/rpc.ts`，经 M1 留在官方文件里的 3 行展开自动生效——`packages/contracts/src/rpc.ts:2974`（`...SWARM_WS_RPCS`）、`packages/contracts/src/clientRpcPermissions.ts:117`（`...SWARM_CLIENT_GUARDED_RPC_SCOPES`）、`apps/server/src/auth/RpcAuthorization.ts:269`（`...SWARM_WS_REQUIRED_SCOPES`）；这三行在本次提交中未改动。

**本次新增 / 修改的 Swarm 专属文件（23 个）**：

| #   | 文件                                            | 增删         | 性质 | 用途                                                                                           |
| :-- | :---------------------------------------------- | :----------- | :--- | :--------------------------------------------------------------------------------------------- |
| 1   | `packages/contracts/src/swarm/index.ts`         | `+1`         | 修改 | 契约包出口追加 `timeline.ts`                                                                   |
| 2   | `packages/contracts/src/swarm/mcp.ts`           | `+12 / −1`   | 修改 | `swarm` 工具新增 `diff` / `merge` 动作与 `mergeAction` 入参，结果追加 `diff`                   |
| 3   | `packages/contracts/src/swarm/rpc.ts`           | `+31 / −1`   | 修改 | 新增 `swarm.model` / `swarm.merge` 及其作用域、客户端增量权限与聚合映射登记                    |
| 4   | `packages/contracts/src/swarm/timeline.ts`      | `+30`        | 新增 | `isSwarmArtifactPath`：时间线产物只允许相对路径，截图限定图片扩展名                            |
| 5   | `packages/contracts/src/swarm/types.ts`         | `+21`        | 修改 | `SwarmMember` 新增 `baseRef` / `forkedFrom` / `mergeStartedAt` / `mergedAt`；`SwarmMemberDiff` |
| 6   | `apps/server/src/swarm/SwarmEvents.ts`          | `+16`        | 修改 | 新增 `observe` 事件监听，供 Watchdog 订阅 Swarm 事件                                           |
| 7   | `apps/server/src/swarm/SwarmFork.ts`            | `+86`        | 新增 | `fork` 的结构化摘要继承                                                                        |
| 8   | `apps/server/src/swarm/SwarmFork.test.ts`       | `+95`        | 新增 | 摘要继承测试                                                                                   |
| 9   | `apps/server/src/swarm/SwarmTimeline.ts`        | `+61`        | 新增 | 时间线写入校验（服务端唯一强制点）                                                             |
| 10  | `apps/server/src/swarm/SwarmWatchdog.ts`        | `+263`       | 新增 | 服务端轻量 Watchdog：只提醒并唤醒 Coordinator，不持久化                                        |
| 11  | `apps/server/src/swarm/SwarmWatchdog.test.ts`   | `+325`       | 新增 | Watchdog 测试（含 `TestClock` 用例）                                                           |
| 12  | `apps/server/src/swarm/SwarmService.ts`         | `+476 / −6`  | 修改 | `switchModel`、`memberDiff`、`mergeControl`、`fork` 接入与基线记录                             |
| 13  | `apps/server/src/swarm/SwarmStore.ts`           | `+77 / −2`   | 修改 | v3 迁移与 `SwarmMemberPatch` 扩展                                                              |
| 14  | `apps/server/src/swarm/SwarmStore.test.ts`      | `+139 / −3`  | 修改 | v2 → v3 升级与幂等测试                                                                         |
| 15  | `apps/server/src/swarm/SwarmWakes.ts`           | `+113 / −67` | 修改 | 成员级互斥锁 `withMemberTurnLock`，供唤醒与 `switchModel` 共用                                 |
| 16  | `apps/server/src/swarm/SwarmWakePrompt.ts`      | `+1 / −1`    | 修改 | 唤醒提示词写入真实的 `fork` 摘要，替换占位文案                                                 |
| 17  | `apps/server/src/swarm/SwarmService.test.ts`    | `+820`       | 修改 | `model` / `fork` / 时间线 / 合流闸门等用例                                                     |
| 18  | `apps/server/src/swarm/SwarmService.testkit.ts` | `+109 / −22` | 修改 | 测试夹具补齐 `ReviewService` 等依赖                                                            |
| 19  | `apps/server/src/swarm/layer.ts`                | `+19 / −3`   | 修改 | 装配 `SwarmWatchdog` 并随服务启动                                                              |
| 20  | `apps/server/src/swarm/mcp/handlers.ts`         | `+58 / −4`   | 修改 | MCP 新增 `model` / `diff` / `merge` 动作处理器                                                 |
| 21  | `apps/server/src/swarm/mcp/tools.ts`            | `+1 / −1`    | 修改 | `swarm` 工具描述追加 `diff` 与 `merge` 说明                                                    |
| 22  | `apps/server/src/swarm/mcp/SwarmMcp.test.ts`    | `+34 / −1`   | 修改 | MCP 新动作测试                                                                                 |
| 23  | `apps/server/src/swarm/wsHandlers.ts`           | `+24`        | 修改 | WS 处理器新增 `swarm.model` / `swarm.merge`                                                    |

**M3 后续两次提交对官方文件零改动**：`git diff --numstat 969ff60905..8ecbeb1eab` 与 `git diff --numstat 8ecbeb1eab..b139b800ca -- ':!apps/server/src/swarm/*'` 的输出均只有 Swarm 命名空间文件与 Web 翻译文件。前端合流 `8ecbeb1eab` 新增 `SwarmTimeline.tsx` / `SwarmModelPicker.tsx` / `SwarmWorktreeDiff.tsx` 三个 Swarm 专属文件，并修改 `SwarmOverview.tsx` / `SwarmPanel.tsx` / `SwarmRoster.tsx` / `copy.ts` / `state.ts` 与 `SwarmPanel.browser.test.tsx`（11 个 i18n 文件各 `+24 / −1`，新增 23 个文案键）；终态硬门控 `b139b800ca` 只改 `SwarmService.ts`（`+16 / −5`）与 `SwarmService.test.ts`（`+80`）。

### 5.5 波次 5 · Swarm UI v2（`90caef61c4` + `22104d712c`）

> **实读口径（2026-12-15，波次 5 合流后复核）**：两个宿主文件的行号与规模取自 `git diff -U0 90caef61c4..22104d712c`（`git diff --numstat` 同区间为下表两行）：「旧行号」为 `90caef61c4` 行号，「新行号」为 `22104d712c` 行号，「`:N` 之后」表示纯插入。`90caef61c4` 未改动这两个文件，故旧行号与规格基线 `b139b800ca` 的行号一致。上游同步后须重新核对。
> 合计改动 **2 个官方 Web 宿主文件，`+6 / −0`，删除 0 行**，与规格 §0 第 2 条及 §3.1「各三行、合计 ≤ 6 行、删除 0」一致。

| #   | 官方文件                                            | 行号（旧 → 新）                                                    | 实际改动                                                                                                                                                                                                                                                                                                                                        | 规模      |
| :-- | :-------------------------------------------------- | :----------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------- |
| 1   | `apps/web/src/components/ChatView.tsx`              | `:4` 之后 → `:5`；`:4112` 之后 → `:4114`；`:4290` 之后 → `:4293`   | 引入 `swarmFooter` / `SwarmEntryBarSlot`（`:5`）；向 `ThreadTimeline` 传 `timelineFooterSlot={isServerThread && swarmFooter(activeThreadRef)}`（`:4114`，聊天时间线页脚槽）；在 `ChildThreadApprovals` 之后、`ComposerSurface.Shell` 之外渲染 `{isServerThread && <SwarmEntryBarSlot refKey={activeThreadRef} />}`（`:4293`，输入区上方药丸槽） | `+3 / −0` |
| 2   | `apps/web/src/components/chat/MessagesTimeline.tsx` | `:290` 之后 → `:291`；`:418` 之后 → `:419`；`:1679` 之后 → `:1681` | `MessagesTimelineProps` 新增 `timelineFooterSlot?: ReactNode`（`:291`）；`ConversationTimeline` 解构 `timelineFooterSlot`（`:419`）；在 `TimelineListFooter` 内未匹配审批之后、结束标签之前渲染 `{timelineFooterSlot}`（`:1681`）；`showsEmptyState`（`:833`、`:1689`）判定零改动                                                               | `+3 / −0` |

**本次未改动的范围**：

| 范围                                                                                                | 处置                                                                                                                                                                  |
| :-------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts/*`                                                                              | **零改动**：波次 5 不新增 RPC 与 Schema，全部展示从 `SwarmSnapshot` 推导                                                                                              |
| `packages/client-runtime/*`                                                                         | **零改动**：入口与关系图沿用 `apps/web/src/components/swarm/state.ts` 内的命令、查询与订阅                                                                            |
| `apps/server/*`                                                                                     | **零改动**：无 `swarm.sqlite` 迁移，不触碰 `statev2.sqlite`                                                                                                           |
| `apps/web/src/components/RightPanelTabs.tsx`、`apps/web/src/components/chat/ThreadTimeline.tsx`     | **零改动**：时间线页脚槽经 `ThreadTimeline` 既有的 `Omit<ComponentProps<typeof MessagesTimeline>, …>` 与 `...timelineProps` 透传（`ThreadTimeline.tsx:27-28`、`:63`） |
| `CommandPalette.tsx`、`rightPanelStore.ts`、`RightPanelSurfaceContent.tsx` 等 M2 登记的其他官方文件 | **零改动**：聊天入口直接调用既有 `openSwarm`，复用 M2 的单例面板与页签入口                                                                                            |
| M0–M4 在 §5.1–§5.4 登记的其余官方文件                                                               | **零改动**：`b139b800ca..22104d712c` 区间内，`apps/web/src/components/swarm/*`、Web 翻译与规格文档之外只有上表两个文件                                                |

**核对依据**：`git diff --stat b139b800ca..22104d712c -- packages/contracts packages/client-runtime apps/server apps/web/src/components/RightPanelTabs.tsx apps/web/src/components/chat/ThreadTimeline.tsx` 输出为空；`git diff --numstat b139b800ca..22104d712c -- ':!apps/web/src/components/swarm/*' ':!apps/web/src/i18n/translations/*'` 仅输出上表两个文件（各 `3 / 0`）与 `docs/swarm/SWARM_UI_V2_SPEC.md`（`+283`）。

**新增独立文件（8 个，全部位于 `apps/web/src/components/swarm/`）**：`SwarmIcons.tsx` 与 `SwarmIcons.test.tsx`、`graphLayout.ts` 与 `graphLayout.test.ts`（随 `90caef61c4`）；`SwarmChatEntry.tsx`、`loadSwarmChatEntry.ts`、`SwarmGraph.tsx` 与 `SwarmGraph.browser.test.tsx`（随 `22104d712c`）。同区间另有 9 个既有 Swarm 文件被修改（`entry.tsx`、`state.ts`、`viewState.ts`、`copy.ts`、`SwarmPanel.tsx`、`SwarmOverview.tsx`、`SwarmBoard.tsx`、`SwarmRoster.tsx`、`SwarmPanel.browser.test.tsx`）。

**i18n 翻译文件（11 个，按规格豁免口径单列）**：`apps/web/src/i18n/translations/` 下的 `de` / `en` / `es` / `fr` / `ja` / `ko` / `pl` / `pt-BR` / `ru` / `sv` / `zh` 各追加 94 个键（11467 → 11561 键），合计 `+1317 / −11`（`−1` 为原末行补分隔逗号）。逐行比对 `90caef61c4` 与 `22104d712c`：11 份文件原有 126,137 个键值对的键、值与顺序逐字节不变，唯一差异是原末行末尾多一个逗号。

---

## 6. 本机魔改原生收口台账（W1–W13）

> 来源：波次 1「魔改盘点」实测结论（2026-12-14）。本台账是 M4 原生收口的唯一清单：现网生效的 13 项代码魔改默认**全量原生迁入**源码，以原生 React/TS 实现并停止依赖 `app.asar` 热补丁；§6.3 的不迁项不得带入仓库。
>
> **迁入状态（2026-12-15）**：W1–W13 共 13/13 项已全部原生合流 `swarm-dev`（批次 A `6b5e9722be`、批次 B `96e1d7df28`、批次 C `f1a4fd8877`），摘要见 §6.5。

### 6.1 现网生效代码魔改（13 项，默认全量迁入）

| 编号 | 魔改内容                               | 现网实现位置                                           | 原生收口要点                                             |
| :--- | :------------------------------------- | :----------------------------------------------------- | :------------------------------------------------------- |
| W1   | Provider 图标标签页                    | `t3-model-capsule` 扩展                                | 迁源码纪律见 §6.2                                        |
| W2   | 模型列表 / 旧版折叠                    | `t3-model-capsule` 扩展                                | 同上                                                     |
| W3   | 思考强度物理滑条                       | `t3-model-capsule` 扩展                                | 同上                                                     |
| W4   | Orchestrator / 次级胶囊                | `t3-model-capsule` 扩展                                | 同上                                                     |
| W5   | 动效主题                               | `t3-model-capsule` 扩展                                | 同上；迁入时遵守根目录 `AGENTS.md`「不做持续重绘的动画」 |
| W6   | 上下文用量圆环 + `t/s` 实时速度表      | `context_ring.js`                                      | 速度表的统计时间须扣除工具等待                           |
| W7   | 权限 / runtime mode 并入输入栏条       | `ComposerControlsBar.tsx`（`permissionsShownInStrip`） | —                                                        |
| W8   | 连续回复 3px 淡蓝竖线（reply rail v2） | reply rail v2                                          | 改用正常 CSS 实现，不沿用补丁注入方式                    |
| W9   | 侧栏文件夹行紧凑排版                   | `SidebarThreadRow.tsx`                                 | —                                                        |
| W10  | 中文相对时间缩写（`5分钟前` → `5m`）   | —                                                      | 复用 `timestampFormat.ts` 与 zh 文案                     |
| W11  | Linux 玻璃窗类 macOS 红黄绿窗口按钮    | —                                                      | 桌面端与 Web 两端都要支持                                |
| W12  | Linux 系统托盘 + 关闭到托盘            | —                                                      | 仅桌面端                                                 |
| W13  | Wayland 剪贴板 PNG 粘贴兜底            | —                                                      | `wl-paste` + PNG CRC 校验；桌面端与 Web 两端都要支持     |

### 6.2 `t3-model-capsule` 迁源码纪律（适用于 W1–W5）

1. 源码必须取 `/home/aoko/.t3/projects/t3/t3-model-capsule/` **工作区的当前内容（含未提交改动）**，不能以该仓库已提交的版本为准，否则会漏掉现网实际生效的部分。
2. 迁入时一并带上该工作区的 `THIRD-PARTY-NOTICES.md`。
3. 不迁 `patcher/*` 与 `/__t3_ext/`。

### 6.3 明确不迁项

| 不迁项                                             | 原因                                        |
| :------------------------------------------------- | :------------------------------------------ |
| quota                                              | 无代码，用原生 `settings.json` 配置即可实现 |
| reply v1                                           | 旧版实现，只保留 reply rail v2（W8）        |
| guide / align / short / gap / noline / compacttime | 中间实验态                                  |
| `patcher/*`                                        | 热补丁机制，原生收口后停用                  |
| `/__t3_ext/`                                       | 同上                                        |

### 6.4 外围启动兼容项（不在仓库内，新版本必须继续兼容）

| 项               | 路径                                                                        | 要求                                                                |
| :--------------- | :-------------------------------------------------------------------------- | :------------------------------------------------------------------ |
| 本机启动代理     | `/home/aoko/.local/bin/t3-code-proxy`                                       | 负责本机代理并追加 `--ozone-platform=x11`；新版本不得破坏该启动方式 |
| 桌面入口（两条） | `t3-code-proxy.desktop` 与 `com.t3tools.T3Code.desktop`（`t3code://` 协议） | 两条入口必须共存，不能互相覆盖                                      |
| 官方旧版回滚路径 | `/home/aoko/.local/opt/t3-code/0.1.16/opt/T3 Code (Beta)/t3code`            | 更新与回滚脚本必须兼容该安装布局，保证可退回官方旧版                |

与 M0 的关联：桌面端每次启动都会重写 `.desktop` 文件，M0 已在 PreReady / Ready 两个写入点保留用户追加的启动参数（见 §5.1 的 `DesktopPreReadyPlatform.ts` 与 `DesktopLinuxUrlHandler.ts` 两项），以免 `--ozone-platform=x11` 这类参数在升级后被覆盖。

### 6.5 本地魔改批次 A / B / C 合流摘要

> 口径（2026-12-15）：文件清单与增删行数取自 `git show --numstat 6b5e9722be`、`git show --numstat 96e1d7df28` 与 `git show --numstat f1a4fd8877`；「改动行数」按规格 §1 第 1 条计（新增行 + 被修改行），生成的 i18n 翻译文件与声明式许可登记（规格 §9 第 5、6 条）不计入。逐文件挂载行号见 [LOCAL_MODS_SPEC.md](./LOCAL_MODS_SPEC.md) §7。测试与检查结果为合流时的验证记录。

| 批次 | 合流提交     | 非 i18n 官方文件                                                                                        | i18n 翻译文件                                                                 | 新增文件 | 整个提交                 |
| :--- | :----------- | :------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------- | :------- | :----------------------- |
| A    | `6b5e9722be` | 7 个，改动行数均 ≤5（合计 `+23 / −8`）                                                                  | 11 个 Web 语言文件（`+289 / −11`，`−1` 为原末尾键补逗号）                     | 13 个    | 31 个文件，`+1121 / −19` |
| B    | `96e1d7df28` | 13 个，改动行数均 ≤5（合计 `+38 / −2`）                                                                 | 22 个语言文件（Web 11 + 桌面 11，`+55 / −0`）                                 | 16 个    | 51 个文件，`+1491 / −3`  |
| C    | `f1a4fd8877` | 1 个官方源码文件，改动 5 行（`+5 / −5`）；另有 1 个官方测试文件（`+17`）与获豁免的许可登记（`+7 / −0`） | 11 个 Web 语言文件（各 `+59 / −1`，合计 `+649 / −11`，`−1` 为原末尾键补逗号） | 12 个    | 27 个文件，`+6375 / −18` |

**批次 A（W6–W10，Web）**

- 改动的官方文件：`apps/web/src/components/chat/ComposerControlsBar.tsx`（5 行，W6 + W7）、`apps/web/src/components/chat/MessagesTimeline.tsx`（2 行）、`apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`（1 行）、`apps/web/src/components/sidebar/SidebarThreadRow.tsx`（5 行，W9 + W10）、`apps/web/src/index.css`（4 行，W8）、`apps/web/src/timestampFormat.ts`（3 行）、`apps/web/src/timestampFormat.test.ts`（3 行）。
- 新增文件 13 个：`components/chat/` 下的 `ComposerLeadingControls.tsx`、`replyRail.ts`、`contextUsage/`（`ContextUsageRing.tsx`、`contextMeter.ts`、`speedMeter.ts`、`useContextUsageSample.ts`、`contextUsage.test.ts`）、`MessagesTimeline.reply-rail.test.ts`、`ComposerControlsBar.browser.test.tsx`；`components/sidebar/` 下的 `sidebarFolderSpacing.ts`、`SidebarThreadRow.browser.test.tsx`；`timestampFormatCompact.ts`、`timestampFormatCompact.testCase.ts`。
- 合流验证：`vp run i18n:check`、`vp run check` 全绿；专项测试 5/5 文件、10/10 用例通过。

**批次 B（W11–W13，桌面 + Web）**

- 改动的官方文件：桌面端 `apps/desktop/src/electron/ElectronWindow.ts`、`ipc/DesktopIpc.ts`、`ipc/DesktopIpcHandlers.ts`、`ipc/channels.ts`、`settings/DesktopAppSettings.ts`、`settings/DesktopAppSettings.test.ts`、`preload.ts`、`window/DesktopWindow.ts`；契约 `packages/contracts/src/index.ts`、`ipc.ts`；Web 端 `apps/web/src/AppRoot.tsx`、`components/chat/ChatComposer.tsx`、`lib/imageCompression.ts`。
- 新增文件 16 个：桌面端 `electron/LinuxGlassWindow.ts`、`ipc/methods/windowControls.ts`（及测试）、`ipc/methods/waylandPaste.ts`（及测试）、`linuxDesktopPreload.ts`、`waylandSession.ts`、`window/LinuxTray.ts`（及测试）；Web 端 `components/LinuxWindowControls.tsx`（及浏览器测试）、`lib/pngValidate.ts`（及测试）、`lib/waylandPaste.ts`（及浏览器测试）；契约 `packages/contracts/src/desktopWindowControls.ts`。
- 与规格预估的主要出入：W11 的 Web 组件挂在 `AppRoot.tsx` 而非 `appInit.tsx`；W13 的图片读取重试最终挂在 `apps/web/src/lib/imageCompression.ts:665`（`prepareImageForAttachment` 非 HEIC 分支），`ChatComposer.tsx` 只负责粘贴入口记录快照；preload 的桥接与 `paste` 监听收在新文件 `linuxDesktopPreload.ts`。
- 合流验证：`vp run i18n:check`、`vp run check` 全绿；专项测试 7/7 文件、34/34 用例通过，前置 14 个测试文件 81 项全绿。

**批次 C（W1–W5，Web：`t3-model-capsule` 胶囊扩展）**

- 改动的官方源码文件（1 个）：`apps/web/src/components/chat/ComposerControlsBar.tsx`（`+5 / −5`：`:9` 引入改为 `ModelCapsule` / `UnavailableProviderControl`；`:255-256` 提供商不可用分支改用 `UnavailableProviderControl`，并以 `leading` 挂入 `ComposerLeadingControls`；`:269` 闭合标签；`:272` 原 `<ComposerLeadingControls>` + `{composerModelPicker}` 两行收敛为 `<ModelCapsule {...props} traitsInput={traitsInput} nativePicker={composerModelPicker} />` 一行）。批次 A 新增的自有文件 `apps/web/src/components/chat/ComposerLeadingControls.tsx` 同步改 2 行（`+2 / −2`：`:7` 新增可选 prop `hideContextUsageRing`，`:38` 按该 prop 决定是否渲染圆环），不计入官方文件。
- 改动的官方测试文件（1 个）：`apps/web/src/components/chat/ComposerControlsBar.browser.test.tsx`（`+17`，`:102-118` 新增「提供商不可用时保留设置入口、单个上下文圆环和单个内联权限按钮」用例）。
- i18n：11 个 Web 语言文件各 `+59 / −1`（`−1` 为原末尾键补逗号），新增 58 个胶囊文案键。
- 许可登记：`third-party-licenses.config.json`（`+7 / −0`，`:241-247` 在 `customNotices` 新增 `t3-model-capsule` 条目），按规格 §9 第 6 条豁免 5 行限制。
- 新增文件 12 个（合计 `+5695`）：`apps/web/src/components/chat/capsule/` 下 11 个——`ModelCapsule.tsx`（469 行）、`EffortSlider.tsx`（233 行）、`OrchestratorSwitch.tsx`（62 行）、`SecondaryCapsules.tsx`（54 行）、`ProviderIcons.tsx`（194 行）、`adapter.ts`（1354 行）、`effortEngine.ts`（132 行）、`motionThemes.ts`（308 行）、`capsule.css`（375 行）、`adapter.test.ts`（2446 行，52 例）、`EffortSlider.browser.test.tsx`（38 行）；以及 `third-party-licenses/t3-model-capsule-THIRD-PARTY-NOTICES.md`（30 行，与 `/home/aoko/.t3/projects/t3/t3-model-capsule/THIRD-PARTY-NOTICES.md` 逐字节一致）。
- 与规格预估的主要出入：官方挂载点由预估的 1 行变为 5 行（多出 1 行引入与提供商不可用分支的 3 行），仍在 ≤5 行上限内；W6 的 `ContextUsageRing` **未搬入** `capsule/` 目录，仍留在 `apps/web/src/components/chat/contextUsage/`，由 `ModelCapsule.tsx:33` 引入并在 `:325` 渲染到胶囊触发器内；`adapter.test.ts` 为 52 例（原插件 51 例 + 返修 P2-3 新增 1 例）。
- 合流验收：见 §4.2「M4 批次 C 合流验收」。

## 7. 已知风险与静态检查避坑清单

### 7.1 构建与 CI

| 风险点                                                                      | 后果                                                                                                                 | 防线                                                                                                                                           |
| :-------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| **`.repos` 下是 mode `120000` 的软链/gitlink 条目，且仓库无 `.gitmodules`** | 新增的 GitHub Actions 工作流用普通 `actions/checkout` 会失败                                                         | 所有新 workflow 的 checkout 必须照抄 `.github/workflows/ci.yml:40-52`：sparse-checkout 并排除 `!/.repos/`、`sparse-checkout-cone-mode: false`  |
| **版本号 `-swarm.N` 必须传 `--build-version`**                              | 不传时版本取自环境/package.json（`scripts/build-desktop-artifact.ts:1756` 的合并逻辑），产物版本号错乱，更新比对失效 | 构建命令固定携带 `--build-version "<version>"`（官方工作流同样如此，见 `.github/workflows/release-desktop.yml:624`、`:899`）                   |
| **Release 必须为非 prerelease 的 `latest`**                                 | 预发布/草稿不会被 `releases/latest` 返回，更新脚本取不到新版本                                                       | 发版后用 `gh release view --json isPrerelease,isDraft` 复核；稳定渠道本身也忽略 prerelease（`apps/desktop/src/updates/DesktopUpdates.ts:591`） |
| 公开 Fork 泄露凭据                                                          | 密钥外泄                                                                                                             | 仓库不放任何密钥；推送前 `git diff` 自查；文档中不写 Token                                                                                     |

### 7.2 Agent 上下文预算（`AgentContextBudget.test.ts:169`）

- 测试把三项实测值与 `apps/server/src/provider/agentContextBudget.json` 逐字节比对（当前 `mcpToolListJsonBytes` 为 64165）。任何进入 `McpHttpServer.layerTools`（`McpHttpServer.ts:1669`）且对线程可见的工具都会让该值上升，测试即失败。
- 上游的 `.github/workflows/agent-context-budget.yml` 还会阻止预算值相对基线增长（除非加 `agent-context-increase` 标签）。
- **M1 对策**：Swarm 的 MCP 工具注册在 `layerTools` **之外**（`McpHttpServer.ts:1952-1956` 的 `layer`），并用独立的可见性门控保证非 Swarm 参与者的真实上下文成本为零；Swarm 工具自身的字节上限由专属测试锁定。详见 M1 规格 §2。

### 7.3 RPC 权限穷举

- `apps/server/src/auth/RpcAuthorization.ts:268` 以 `satisfies Readonly<Record<WsRpcMethod, AuthEnvironmentScope>>` 穷举全部 WS 方法：新增 RPC 若未登记作用域，类型检查直接失败；运行时 `requiredScopeForRpcMethod`（`:270-279`）也会抛错。
- `packages/contracts/src/clientRpcPermissions.ts:21` 的 `CLIENT_GUARDED_RPC_SCOPES` 是客户端增量执法表：所有变更类 RPC 都要登记。
- `apps/server/src/ws.ts:1206-1209` 注释说明处理器按前缀拆成两组以规避 TypeScript 实例化上限；M1 新增的 10 个 `swarm.*` 方法已落入 `OtherWsRpcGroup`，`7457975cc0` 合流后全库 `vp run check` 通过，未触发类型实例化报错；若后续出现，把 `"swarm"` 加入 `SPLIT_WS_RPC_PREFIXES`（`:1211-1218`，1 行）。

### 7.4 MCP 注册规范

- 自定义 lint 规则 `t3code/no-raw-mcp-registration`（`vite.config.ts:509`）只对 `apps/server/src/mcp/McpHttpServer.ts` 关闭（`:646-649`）。其他文件只能通过 `McpToolAccess.toLayer` 构建处理器，并调用 `McpHttpServer.toolkitRegistration`（`McpHttpServer.ts:1518`）完成注册。
- 线程绑定工具（如 `McpToolAccess.actsAsCaller`）的 `EnabledWhen` 注解必须在 `McpToolAccess.ts:446-449` 的 `THREAD_ONLY` 白名单内，否则启动时 `Effect.die`（`:469-475`）。

### 7.5 前端与静态检查（M2 起）

| 检查                        | 要求                                                                                                                                   |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| React Compiler              | 不手写 `useMemo` / `useCallback`；effect 只用于同步外部系统，派生在渲染中完成，动作在事件处理器中完成（见根目录 `AGENTS.md`「Taste」） |
| knip（`vp run knip:check`） | 未被使用的导出会被报出：Swarm 契约通过 `export *` 暴露的每个符号都必须有消费者                                                         |
| i18n（`vp run i18n:check`） | 用户可见文案必须同时写入 `apps/web/src/i18n/translations` 下全部语言文件，键名一致                                                     |
| Effect 类型检查             | `vp run check` 通过 `effect-tsgo vp check` 运行；服务一律 `Effect.fn("Service.operation")` 命名                                        |
| `shadcn/no-restyle`         | 不得在 Swarm 组件内覆盖 `apps/web/src/components/ui` 导出组件的样式                                                                    |
| 翻译预算                    | 模型可见文本（MCP 工具描述、Swarm 唤醒模板）改动前先读 `evals/README.md`                                                               |

### 7.6 其他

- 子代理不得访问 `~/.t3/userdata/`；需要测试数据时复制 `statev2.sqlite`（不复制 `state.sqlite`）。
- Coordinator 的裁决统一记录在 [M1_SWARM_SPEC.md](./M1_SWARM_SPEC.md) §9「已拍板决策记录」，本文档不再维护待拍板清单。

---

## 8. 文档维护约定

- 每个波次结束由 Coordinator 更新 §4 的状态与 §4.2 进展日志；挂载点行号在上游同步后重新实读并刷新 §5。
- §6 的魔改台账在 M4 收口时逐项登记迁入状态；上游同步后若现网魔改有增减，先更新 §6 再排期。
- 新增架构决策按 `ADR-00N` 追加到 §2；推翻旧决策时改写旧条目的状态与指向，不叠加叙述。
- 本文档只记录「读代码得不到的信息」：决策理由、跨模块约束、行号台账。实现细节以代码与 M1 规格为准，不在此重复。
