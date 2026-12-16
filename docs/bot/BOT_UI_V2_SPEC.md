# Bots 侧栏与专属工作区 · 第二版

适用分支 `t3/orcabot-inspired-feature`，实读基线 `cf7527e661`。本文是波次 4A 的实施与验收规格。参考图为 `/tmp/orca-bot-ui-reference.png`（335 × 916）。[架构裁决](./BOT_SPEC.md) 第 0.1 节与当前契约优先。[第一版](./BOT_UI_SPEC.md) 的管理、授权和数据保护规则继续适用，本文替换日常入口、线程归类和聊天标题区的设计。

**用户先选 Bot，再选它的直聊或任务。** 在左边能回答「谁在工作、谁需要我」，在右边能回答「我在和谁说话、这次能改哪些记忆」。直接点 Bot 名称即可回到它的常驻对话。查看记忆、追查运行、调整配置时，对话、滚动位置和未发出的输入留在原处。只有浏览全部 Bot 和集中处理删除请求才需要进入 `/bots`。

## 1. 参考图与信息层级

图中搜索框、任务、自动化属于 Orca 的应用导航。T3 Code 保留自己的品牌栏、普通线程搜索、项目范围和底部工具栏。只取图中 Bots 到 Projects 之间的交互层级。所有缩进条目均为内置 Home Chat、项目任务、委托任务或审批入口。没有频道、Slack 图标、外部 IM 连接或频道配置。

### 1.1 尺寸锚点

以下为原图像素测量近似值。落地以 CSS 像素和组件实际宽度为准，不复制原图的窗口坐标或顶部留白。

| 参考位置                                                                                 | T3 Code 规格                                                                                                                                     |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 原图分区标题中心约 y=188，向下箭头在 x=15，标题从 x=28 起，工具中心约 x=250、280、310    | 标题行高 36–40，左右 8，字重 500，14px 辅助前景。三枚 16px 工具图标，中心距约 30，默认常显，避免只有悬停时才能发现。                             |
| 选中行约 x=1–329、y=208–267，头像 x=8–52、y=215–259                                      | 行高约 60，左右外沿 2–4，内侧 6，头像 44 × 44，头像圆角 8，卡片圆角 12，边界 1px。标题与摘要起点约 x=62，行内间距 8–10。                         |
| 选中行首行与次行基线约 y=233、256，普通实体起点约 y=417、479、541、603、665              | 主行 15–16px、行高 20，次行 13–14px、行高 18–20，行距 2。普通行间距 2，默认透明，无外阴影。活动标题字重 600，闲置 400–500。                      |
| Home 图标约 x=34、标题 x=49，子任务状态 x=49、提供方 x=71、标题 x=87，时间右对齐约 x=321 | Home 行高 34–36，任务行高 30–32，尾部数字等宽，距右沿 12。子树紧接实体，**在卡片边框之外**。只用缩进表达层级，不画贯穿树线，不给每个孩子套卡片。 |
| 图中 Projects 在下方，右侧仍留工具位                                                     | 分区自然高度，内容少时下一组紧随其后。长列表只滚动 Bot 列表体，始终给普通线程标题和若干行留空间，不用空白撑开两个分区。                          |

### 1.2 结构示例

以下「弧」为静止开口圆环，「点」为需要处理的实心点。实际用矢量形状及读屏名称，示意文字不作为图标渲染。

```text
⌄ Bots                         搜索   管理●   ＋
╭──────────────────────────────────────────╮
│ [秘书头像]   小秘                   弧 2   ⌄ │
│      点     1 项待你处理                    │
╰──────────────────────────────────────────╯
    房屋·  Home Chat                       2 分钟前
       弧  提供方   检查付款流程               6 分钟
       勾  提供方   验证 WebKit 修复          2 分 41 秒
 [项目头像]   发布管家                 2 小时前  ›
             检查本周的发布清单…
 [专家头像]   云端实验室                弧 2   ›
             2 项运行中
────────────────────────────────────────────
 搜索普通线程                  项目范围   ＋
```

## 2. 左侧栏的一等公民分区

### 2.1 挂载与空间

[Sidebar.tsx](../../apps/web/src/components/Sidebar.tsx) 3592–3652 的真实顺序是 `SidebarChromeHeader`、`SidebarContent` 的 `fixedHeader`（内含 `SidebarThreadHeader` 与 `SidebarProjectScopeMenu`）、滚动分组。当前并没有一个名为 Projects 的固定组件可供查找。[ui/sidebar.tsx](../../apps/web/src/components/ui/sidebar.tsx) 815–849 在滚动区域**之前**输出固定头。

将拟新增的 `BotSidebarSection` 作为 `SidebarChromeHeader` 后、`SidebarContent` 前的兄弟，放在普通范围选择器和所有线程分栏之上。不可放进普通列表首行，否则在固定头下方且会参与拖放、跳转和滚动。保留普通列表的 ref、拖放、快捷键与搜索。Bot 分区为有名 `section`，头部不滚动，列表独立 `min-h-0 overflow-y-auto`。建议视口高 ≥ 850px 时展开上限为侧栏视口高度的 62%（916px 高时约 568px，可容纳参考图的六张卡与首张子树），600–849px 时为 48%，低于 600px 高时降到 38%，收起仅占标题行。短列表自然收缩，少数项目不强行撑高。滚轮到边界不改变普通区选中项。

- **宽 ≥ 300px** 使用参考尺寸。**240–299px** 头像 36，行高 52，任务标题起点约 68，时间用紧凑格式。**小于 240px** 头像 32，辅助时间先让位，计数、箭头与名称保留。时长进完整读屏名与提示，不横滚。触控环境为每个实际操作保留不重叠的 44px 命中区，容不下时将工具移到下一行。使用侧栏容器查询，不用浏览器宽度推断侧栏宽度。
- **分区折叠**。标题箭头和 Bots 文字同属一个展开按钮，`aria-expanded` 指向具名列表。折叠后依次显示待审红点、需处理点与去重数量、工作弧环与数量，空间不足先收起工作数。标题及三个工具仍可操作。动作不切换普通项目范围。折叠保留各 Bot 的展开与分页位置，返回当前路由不自动反复撑开。
- **搜索**。点击放大镜展开分区并聚焦独立的 `Input size="compact" type="search"`，按 Bot 名、`slug`、职责、项目、已知任务标题在本地筛选。命中子项时保留父级并临时展开。Esc 逐级清空、关闭并归还焦点，恢复搜索前展开态。仅检索已加载的信息，不逐 Bot 扫描审计。无结果提供「清除搜索」。普通搜索和 Bot 搜索相互独立。
- **管理**。滑杆按钮有「管理 Bots」提示。复用 `useBotEntries` 与 `botEntryTarget` 定位 `/bots`，有待审时红点和读屏计数同步，使用当前环境优先、再按最早待审定位的既有规则。保留 `SidebarChrome.tsx` 的 `BotSidebarUtilityItem` 及命令面板动作作为管理入口。三处共享状态，不创建第三份订阅。
- **新建**。加号就地按需挂载 `BotCreateDialog`。有多个可写环境时先给出当前目标并允许明确改选，创建期间固定环境。传真实 `environmentId / entries / projects / projectId / onClose / onCreated / onExisting`，其中 `projectId` 默认 `null`。仅在弹窗开启时按需取 `botDirectory(id)` 的 `BotListEntry[]`。项目来自 `useProjects()` 且同环境、非 `isScratch`。没有普通项目时仅禁用项目角色，提示可以先建专家或秘书。选择模板、独占校验和未保存取消沿用原弹窗。创建成功关闭、清除遮挡新对象的搜索、展开并聚焦新卡。已有同项目 Bot 走 `onExisting` 定位，不能重复创建。
- **环境和顺序**。单环境不重复标签，多环境加短环境分隔与可访问全称。优先当前环境、主环境，其余按目录顺序。各环境内秘书在前，随后项目、专业 Bot，同组按名称与稳定 ID 排序。状态推送不移动实体卡，用户定位靠键 `(environmentId, botId)`。名称相同也不串卡、草稿和审批。

### 2.2 空库与首次打开

| 状态                     | 展示与操作                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 首帧未到、会话未知       | 不显示虚假的「暂无 Bot」，不自动创建。只在已有可读连接时显示静态「正在同步 Bots…」。                                             |
| 支持、可读、可信快照为零 | 一行「还没有 Bot」，下方「一键初始化秘书」「新建 Bot」。允许操作由各命令权限控制。零普通项目仍可见、可操作。                     |
| 有其他 Bot，尚无秘书     | 保留实体列表，顶部提供紧凑「初始化秘书」。停用的秘书仍算已存在。                                                                 |
| 只有读权                 | 可展开和打开已有可访问线程。创建、初始化、写入和审批不可提交，说明权限原因。                                                     |
| 旧服务、撤权、断连       | 旧服务按现有 `unsupportedSession` 短路，不显示空库。撤权清理敏感状态。断线显示不可用，禁写并停止宣称在线运行，重连以新首帧为准。 |

**初始化顺序**。在组件顶层取 `useInitializeBot(environmentId)` 与 `useOpenBotThread()`，点击时调用前者返回的 `initialize()`。仅在成功回执中取 `result.value.id` 并展开。由以该 ID 为键的子组件在顶层调用 `useOpenBotHome(environmentId, botId)`，或把该钩子的受保护打开逻辑抽成同一命令助手供点击链复用。不能在异步回调里调用 Hook。使用 `botBusy` 的创建锁及 `home:${botId}` 锁，连续点击只启动一次。拿到 `threadId` 后调用后者返回的导航函数，移动端成功才关闭侧栏。单次初始化意图带环境与会话身份，晚到回执不得抢走用户已切换的页面。打开失败保留创建成功的秘书与「重试打开」，重试不再创建。

[BotService.ts](../../apps/server/src/bot/BotService.ts) 633–677 以 `defaultModelSelection ?? fallbackModelSelection` 初始化秘书，737–756 给非项目 Bot 优先调用 `ensureScratchProject`，不可用才回退首个项目。**不依赖 `projects.length`、`projectGroups.length` 或首个真实项目**。无默认或后备模型时提示在设置中选择模型，托管目录不可用且没有项目时显示服务端不可用原因。前端不伪造项目、不修改 scratch 归属。零普通项目验收前提为模型可用、托管目录服务正常。

### 2.3 实体卡片与原创拟物头像

单个实体使用列表项，内含一行独立的主操作和展开按钮，下一块为同级的具名子列表。主操作内可放非交互头像、名称、摘要与右侧计数，独立箭头与主操作是兄弟节点，严禁嵌套按钮、整行捕获子项点击或用事件冒泡模拟两套动作。可采用语义行按钮，保留原生 Enter、空格和可见焦点。使用 `aria-expanded`、`aria-controls` 表达收放，仅实际命中的 Home 或任务用 `aria-current="page"`。

| 操作或状态                 | 表现                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 点头像、名称或摘要         | 展开并打开该 Bot 的 Home，已在 Home 则不重复启动。停用或无启动权时，按现有 `BotOpenChat` 判定能否只读打开已有线程，否则展开并提供管理入口。                                                       |
| 点独立箭头                 | 只收放此卡，保留当前线程、普通范围、其他已展开卡。上下文菜单与触控长按不触发主操作。                                                                                                              |
| 通过历史或链接打开任务     | 按环境与线程找到父 Bot，首次进入时露出所选子项。用户手动合起后不因流更新反复打开，隐藏子项时父卡仍保持当前标识。                                                                                  |
| 默认、悬停、展开、路由选中 | 默认透明。悬停 `bg-sidebar-row-hover`。展开用 `bg-sidebar-row-selected` 与 `border-sidebar-border` 的柔和圆角框。路由选中加实心前景标题与内侧边界，子行只用浅底和字重。预留透明边框避免切换跳动。 |
| 上行                       | 名称单行省略，全名可聚焦查看。右侧工作数大于零显示「弧环 N」，否则显示最近活动相对时间，箭头占单独固定列。下行和工作数可同时表达不同状态。                                                        |
| 下行                       | 按「待审批删除」→「N 项待你处理」→「N 项运行中」→「已停用」→最近的非空结果预览或任务首行→职责→角色名取第一种可用内容。仅显示该环境有权查看的纯文本，一行截断。                                    |

**头像构图**。拟新增 `BotAvatar`，同一角色贯穿卡片、工作区标题和抽屉。保留现有 `BotIcons.tsx` 的四个 16px 像素图标、`roleIcons` 和 `roleColors` 兼容导出，继续服务菜单及原有测试。实体采用新绘半身插画，不放大旧像素徽标。用 `viewBox="0 0 48 48"`，柔和圆角方形衬底，剪裁由容器 `rounded-lg overflow-hidden` 完成，角标在容器外的同级元素。自然曲线、错位高光与深浅色块形成体积感。不需要外链图片、滤镜、动画、重复 SVG ID 或图标字体。

| 角色 | 48 格原画指引                                                                                                                                          | 识别点                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| 秘书 | 企鹅。头身外轮廓从 (6,43) 经 (5,12)、(24,7)、(41,14) 到 (43,44)，底部裁切。脸颊两个相接的浅色椭圆，眼中心 (18,23)、(30,22)，喙在 (24,27)，下方短领结。 | 圆额、浅脸、领结，视线略向右。         |
| 项目 | 海狸。耳心 (12,13)、(36,13)，头部宽 34，工作帽从 x=5 到 43、帽檐 y=17。面颊与门牙集中在 y=26–35，底部斜向背带。                                        | 横帽檐、短耳、方牙，轮廓稳重。         |
| 专业 | 猫头鹰。两侧耳羽在 (7,8)、(41,8)，眼眶中心 (16,23)、(32,23)，半径 8，桥接圆镜，胸前两排短羽。                                                          | 尖耳羽、圆镜与小喙，缩至 24px 仍可辨。 |

绘制顺序为淡色底、身体、面颊、眼鼻、角色配件、微小高光。眼睛与脸面分别用高对比的前景与背景，脸与外轮廓保持亮度差。`slug` 按原始 UTF-16 码元做稳定 FNV-1a，初值 2166136261，逐次 `Math.imul(h ^ slug.charCodeAt(i), 16777619) >>> 0`。用 `h % 4` 选预声明的四组语义颜色（见第 5 节）。同一短名改显示名、换列表位置或切换语言不变色，角色由轮廓保证。停用只给插画层灰阶与约六成不透明度，文字、审批提示和焦点保持原对比度。

**头像右下角**。在 44px 方形右、下各向外约 2px 处叠 16px 圆形背景隔圈，内层尺寸约 9–11px。`needs_you` 为偏橙实心点，`working` 为琥珀色静止约 270° 的开口弧（例如 `viewBox="0 0 16 16"`、`d="M13 11 A6 6 0 1 1 11 3"`、`strokeWidth="2"`、`strokeLinecap="round"`），闲置不画。停用灰阶并显示「已停用」，有未决人为请求时仍保留点，审批红点与运行环不能互相冒充。状态有本地化可读描述，图形 `aria-hidden`。色盲与强制颜色下用实点、缺口、对勾、感叹号区分。

### 2.4 展开子树

1. **Home Chat 固定第一行**，房屋轮廓图标、Home Chat、右侧状态。每 Bot 恰好一行，尚未分配线程仍可显示。`homeNeedsYou` 为真则在房屋右下角加点。优先显示「正在打开…」，其次运行弧环与持续时间，再显示相对时间。忙态禁止重复打开。Home 不进任务排序，也不占任务显示名额。
2. **子任务**。仅取同 Bot 的 `project_task`、`delegated_run`，以环境和线程键去重。小状态图形、`ProviderInstanceIcon`、单行标题、右对齐持续时间／耗时／相对时间。两种任务通过可访问名称和悬停说明区分。标题优先用户可见的线程标题，缺失用 `run.task` 第一行，再回退本地化「项目任务」「委托任务」。不显示原始路径或 UUID 作标题，不凭标题前缀判断身份。
3. **顺序**。`needs_you → working → failed → completed/idle`，同组按活动时间倒序，再按线程 ID 稳定排序。取消归末组并保留「已取消」。默认 3 条；当前选中项若在窗口外则额外固定一条，不重复计数。其余用「显示更多（N）」「收起」分批展开，每次增加 10 条。收起保留选中项，焦点回控制按钮。短窗口与大列表不一次渲染全部历史。
4. **删除快捷行**。目标 Bot 存在待审时，末尾独立显示警示图形和「查看删除请求」，不受任务截断影响。以 `{ env, bot, approval }` 定位 `/bots` 具体请求。秘书的聚合入口显示当前环境未决总数，同一审批不重复计数。此处只导航，不发删除命令。

## 3. 数据投影、状态计算和普通列表去重

### 3.1 真实接口与导入位置

以下为基线已有符号。本文的 `BotSidebarSection`、`BotAvatar`、`BotWorkspaceHeader`、`BotInspectorSheet`、`useBotSidebarPartition` 是拟新增名称，均在 `apps/web/src/components/bot/` 内定义。不得从宿主或共享包导入臆造的 Hook。

| 来源                                                                                                                                                                                                  | 已核对的接口和限制                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [state/environments.ts](../../apps/web/src/state/environments.ts) 45–75、123–141                                                                                                                      | `useEnvironments()` 返回对象，解构 `{ environments }` 后用 `environmentId`、`label`。仅需身份时用 `useEnvironmentIdentities()`，已连接 ID 用 `useConnectedEnvironmentIds()`，主环境用 `usePrimaryEnvironmentId()`。不存在 `useEnvironmentLabels`。                                                                                                                                                                                                                |
| [Sidebar.tsx](../../apps/web/src/components/Sidebar.tsx) 339–363、887–947                                                                                                                             | `sidebarProviderEntriesAtom` 构造的 `providerEntriesByEnvironment` 按 `ReadonlyMap<string, ReadonlyMap<string, SidebarProviderEntry>>` 接收，两层键都是 `string`。`environmentLabelById` 则从环境身份构建。优先传已有映射，避免在 Bot 中反向导入 Sidebar 模块。                                                                                                                                                                                                   |
| [SidebarThreadRow.tsx](../../apps/web/src/components/sidebar/SidebarThreadRow.tsx) 173–184、425–439 与 [ProviderInstanceIcon.tsx](../../apps/web/src/components/chat/ProviderInstanceIcon.tsx) 90–107 | 类型从 `sidebar/SidebarThreadRow` 用 `import type`。实例 ID 先取 `shell.runtime?.providerInstanceId ?? shell.modelSelection.instanceId`，缺少 shell 才回退 `bot.providerInstanceId`，通过 `providerEntriesByEnvironment.get(environmentId)?.get(instanceId)` 查。图标必传 `driverKind`、`displayName`，可传 `accentColor`、`acpRegistryAgentId`、`acpRegistryIconUrl`，用 `size="compact"`、`showBadge={false}`。未知实例用中性任务图形，不借其他环境的同名实例。 |
| [state/entities.ts](../../apps/web/src/state/entities.ts) 169–182、[models.ts](../../packages/client-runtime/src/state/models.ts) 87–132、193–255                                                     | `useQuietThreadShells(isSearchingThreads)` 返回 `ReadonlyArray<EnvironmentThreadShell>`。单项按需用 `useQuietThreadShell(ref)`。键为 `environmentId` 与 `id`，不是 `shell.threadId`。`createdAt/updatedAt` 是字符串，`latestRun`、`runtime` 可空。Bot 契约的时间使用 Effect `DateTime.toEpochMillis`。                                                                                                                                                            |
| [threadStatus.ts](../../packages/client-runtime/src/state/threadStatus.ts) 1–111                                                                                                                      | 从 `@t3tools/client-runtime/state/thread-status` 读取 `resolveThreadRequest` 和 `resolveThreadListStatus`。输入为真实 shell。`needs_you`、`homeNeedsYou` 都是前端派生量，服务端无同名字段。                                                                                                                                                                                                                                                                       |
| [bot/state.ts](../../apps/web/src/components/bot/state.ts) 94–241、283–395、441–524                                                                                                                   | `useBotSession(id)` 含 `readable/known/identity/transport/online`。`botLive(id)` 是订阅读者，`botFeed(id)` 仅取当前会话帧。`botThread(ref)` 已挂载订阅并调用 `verifiedBinding`。`useBotEntries()` 只返回环境 `id/supported/pending`，不是 Bot 目录。                                                                                                                                                                                                              |

### 3.2 无新增服务端与契约

[现有 RPC](../../packages/contracts/src/bot/rpc.ts) 足以交付本版。五个读方法为 `bot.list`、`bot.get`、`bot.memoryRead`、`bot.listRuns`、`bot.listDeleteApprovals`；七个命令为 `bot.ensureSecretary`、`bot.create`、`bot.update`、`bot.openHomeThread`、`bot.memoryWrite`、`bot.delete`、`bot.resolveDeleteApproval`；唯一流是 `bot.subscribe`。日常展开、折叠和普通线程冷启动不发逐线程查询。只有进入管理、显式加载历史、打开抽屉或审批才读取相应详情。

- [types.ts](../../packages/contracts/src/bot/types.ts) 82–110、218–264 的 `BotSnapshot` 有 `bots: BotListEntry[]`、全量 `bindings`、待审 `deleteApprovals`、最近最多 20 条 `runs` 与 `revision`。事件共七种，`snapshot`、`bot.updated`、`bot.deleted`、`binding.updated`、`run.updated`、`deleteApproval.updated`、`memory.updated`。`binding: null` 即撤绑，启动回滚和删除立即撤行。沿用 `reduceBotEvent` 去重，允许单调跳号，断线换会话重取首帧。
- **注意两个数据形状**。现有 `Feed.bots` 只保留 `Map<BotId, Bot>` 的只读视图，首帧通过 `({ bot }) => [bot.id, bot]` 丢弃计数。`Feed.bindings` 按线程 ID、`Feed.runs` 按运行 ID、`Feed.approvals` 按审批 ID 存放。流更新后运行缓存最多 100 条。不能从 `feed.bots.get(id).bot` 取值，不能把运行缓存长度当成工作数。若要兜底，首帧另保留按 Bot 的 `activeRunCount`，活动变化时复用 `botDirectory(id)` 的既有定向失效机制，按环境合并，禁止每个 Bot 各拉一次。
- 列表来自完整绑定索引。运行通过 `binding.runId` 对应 `run.id`，同时核验 `botId` 与 `threadId`。即使旧任务不在最近 20 条内，也能关联已有 shell。缺少 shell 与运行的项用已知绑定和可用性说明，不虚构完成、失败或精确耗时。展开查看更多时才用 `botRunPages`、`mergeRunPages` 和 `nextBefore` 补历史。游标按服务端原样回传，不能用时间字符串拼装。无绑定的旧审计不复活为子树。
- 只在同一环境与注册表挂一条流，复用 `botLive` 的信号量、会话鉴别、旧版短路和回收。所有状态、选择器、权限与 RPC 仍在 `bot/state.ts`。不修改 `packages/client-runtime/*`、契约、服务端、`statev2.sqlite`、路由和项目实体。

### 3.3 工作、待处理和时间

先按环境建立 `threadId → shell`、`botId → bindings[]` 和 `targetBotId → pending[]` 三个索引，再一次遍历绑定。避免每张卡遍历全部环境、运行、审批或线程。只对展示中的时间文本更新时钟，索引与排序不依赖时钟。数据未加载与真正为空必须可区分。

| 判断顺序   | 来源与呈现                                                                                                                                                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 需处理     | `resolveThreadRequest(shell)` 的 `approval / input / action / request` 均映射为 `needs_you`。涵盖子代理审批、用户输入、后台任务需操作和访客请求。`homeNeedsYou` 只来自该 Bot 的 Home。删除审批单独按 `targetBotId` 计，绝不再算一次对话待处理。                                        |
| 工作中     | `resolveThreadListStatus(shell)` 为 `preparing / working`，或对应运行处于 `queued / running`。`waiting` 结合 `blockedOnThreadWait`、`runtime.status`、关联活跃运行判断，单纯 `runtime.status === "idle"` 不计工作。连接异常显示离线或同步中，不沿用旧快照宣称正在运行。                |
| 失败及终态 | 失败、限额分别用失败或额度说明，保留 `failed / limited` 的原因。完成用小对勾，取消用短横，闲置弱化。旧运行已终止而线程又有新工作时以当前 shell 为准，历史审计保持原记录。                                                                                                              |
| 活动时间   | 取可验证的最近活动，比较 `shell.updatedAt`、`run.finishedAt / startedAt / createdAt`、`binding.createdAt`，空闲且无活动再用 `bot.updatedAt`。工作耗时以 `run.startedAt` 或 `runtime.activityStartedAt`、`latestRun.startedAt` 起算，有起止才显示完成耗时。缺值用相对时间，负差钳至零。 |

计数按不同线程去重。每个线程可同时有活跃运行和待处理请求，排序与角标只用最高优先级，右侧工作数仍反映实际活跃线程。例：Home 等输入、两个工程任务正在跑，头像为点，副标题「1 项待你处理」，右上弧环 2。工作总数为当前 Home 活跃值（0 或 1）加任务活跃数。任务优先用新鲜的服务端 `activeRunCount`，与本地已知活跃运行按同一集合核对，**不可把二者相加**。没有可靠总数则只展示已核实的工作状态或「至少 N 项」，不把未知报成零。`needs_you` 需已加载的线程状态，不能从 `BotRun.status` 反推，也不能用历史分页还原未加载的实时请求。

沿用 [SidebarThreadRow.tsx](../../apps/web/src/components/sidebar/SidebarThreadRow.tsx) 184–212 的 `useNowMinute()` 与 `formatRelativeTimeCompact`。前者返回分钟字符串，按宿主拼接秒数再解析，不能直接作数值相减。完成耗时可精确到秒，运行中不足一分钟用「不到 1 分钟」，其余按分钟。禁止每卡一个定时器、在渲染中直接读 `Date.now()` 或用 CSS 旋转表示活跃。

### 3.4 普通列表只保留普通线程

在 `Sidebar.tsx` 1206 的数据源处拆分，绝不能只在行组件返回 `null`。建议挂载形状如下，`useBotSidebarPartition` 为新增 Hook，内部调用原来的 `useQuietThreadShells(isSearchingThreads)` 并通过同一注册表按环境读取绑定索引。移除 Sidebar 对已迁移 Hook 的无用导入。

```tsx
const { threads, botSection } = useBotSidebarPartition(isSearchingThreads, routeThreadRef);
```

`threads` 是普通线程投影，`botSection` 为供新分区使用的非 JSX 数据，可将原始 shell 与当前路由传下去。宿主仅另加导入和 `<BotSidebarSection data={botSection} providers={providerEntriesByEnvironment} />`。若格式化后超出薄挂载预算，将输入组合留在 Bot 目录，不压缩宿主代码。具体约束如下。

1. **排除集合用全量绑定**。按 `scopedThreadKey(scopeThreadRef(environmentId, threadId))`，或外层环境、内层线程的映射查找。覆盖三种绑定、停用 Bot、无运行、已完成、仅有绑定尚无详情的任务。展示信任仍需 `verifiedBinding`。新快照、撤绑、删除时更新索引，其他环境同 ID 不受影响。未绑定的普通调用方仍在普通列表。
2. **在所有消费者之前过滤**。让同一个 `threads` 用于 `listedThreads`、`resolveListedAncestorThreadRef`、`resolveSidebarRouteReveal.findThread`、`useSidebarThreads`、`pinnedThreadsByGroup` 及后续组成员筛选。核对 1206–1269、1432–1519、4024–4058，尤其是 1469 直接读 `threads.filter` 的置顶组。这样置顶、活跃、工作、稍后、已整理、项目文件夹、组折叠预览、侧栏搜索标题与正文、拖放和数字跳转都不会出现被排除项。服务器搜索匹配仍需与过滤后的 `searchCandidates` 取交集。保留普通草稿与普通子线程的祖先解析。
3. **避免清空范围**。[routeReveal.ts](../../apps/web/src/components/sidebar/routeReveal.ts) 113–134 的 `findThread` 找到范围外线程时会令 `revealWidensScope` 为真，随后宿主会写入 `setPersistedProjectScopeKeys([])`。已绑定路由必须不命中 `findThread`，且不能沿未过滤的父链映射成普通祖先。首帧未到时同样保护当前待判定路由，不能先清空再恢复。已确认普通线程仍保留原有自动揭示行为。
4. **冷启动与故障**。可读、已连接且正在等待 Bot 首帧的环境暂缓其首次普通列表归类，显示静态同步提示，其他环境照常。当前会话已知的绑定键在短时重新同步时可用于去重，不得用旧身份显示可写。明确不支持时立即放行原列表。订阅失败且修复无效时让普通列表可用，展示「Bot 状态暂不可用」及重试，未核实路由继续禁止自动放宽范围。无读权或身份变化不缓存敏感内容。不能永久阻塞整侧栏，也不能为识别未知路由逐线程补发 `bot.get`。
5. **边界**。`useSidebarProjectGroups()` 自己读 shell 来排项目活动顺序，它提供项目元信息，不产出最终可点击的线程。保留原项目列表、顺序偏好、已有筛选与归档标记。只改挂载点内的可见线程投影，不在客户端删除真实线程、修改 lineage、取消置顶或改全局搜索协议。若宿主提供的历史未加载计数包含尚未拉取的项，不能凭最近 20 条估算扣除数量，验收以实际渲染、选择和跳转对象为准。

## 4. 专属工作区

### 4.1 替换标题区，保留原聊天能力

[ChatView.tsx](../../apps/web/src/components/ChatView.tsx) 4108–4157 的 `header[data-chat-header]` 里，右侧面板控制之后是 `ChatHeader`，旧 `BotThreadBannerSlot` 位于其外。建议用 Bot 目录中的 `BotWorkspaceHeader` 替换原标签和对应导入，参数原样透传。新组件用 `ComponentProps<typeof ChatHeader>` 取类型，[ChatHeader.tsx](../../apps/web/src/components/chat/ChatHeader.tsx) 56–70 的 `ChatHeaderProps` 未导出。复用 `activeThreadEnvironmentId`、`activeThreadId`、`isServerThread` 和 `rightPanelOpen`。分支放在轻量子组件，Hook 不得在条件分支里调用。

- 草稿、未绑定、首帧未知、无读权、旧服务用原 `<ChatHeader {...props} />`，不额外包 DOM。服务器线程使用 `botThread(ref)` 取已核验对象。普通线程零 Bot DOM、零详情查询、零分支重载。不能让 `Suspense` 包住编辑器、时间线或整个 ChatView。
- 合法绑定仅渲染一份 Bot 标题。不再出现「无项目 / 名称 · Home」、项目新建按钮、重复身份条。保留 ChatView 原 `header`、`threadPanelPopoverAnchorRef`、`inlineRightPanelOwnsTitleBar`、`panelLayoutControls`、`threadPanelHeaderControl`、窗口原生按钮避让及最大化 `inert`。保留聊天查找快捷键，提供方、终端、Crew、审批和输入区原有行为不变。
- [ChatHeader.tsx](../../apps/web/src/components/chat/ChatHeader.tsx) 288–297 的内层布局沿用 `flex min-w-0 flex-1 items-center gap-2 sm:gap-3` 及 `rightPanelOpen ? "pr-10" : "pr-24"`。这里的值由 **`inlineRightPanelOwnsTitleBar`** 传入，不能换成全局面板打开标志。保持 `--workspace-topbar-height` 和 Electron 的 `drag-region`，仅可交互簇加 `[-webkit-app-region:no-drag]`。空白可拖动，右侧操作不绝对覆盖原控制。参见 [index.css](../../apps/web/src/index.css) 2000–2027。
- 识别条导出保持向后兼容。沿用 `BotThreadBannerSlot({ refKey })` 的原默认行为和 `BotThreadBanner.tsx` 的真实消费路径，新增可选 `mode="approval"` 用于 ChatView 原槽位置，仅在有相关审批时挂审批组件。未指定模式的旧调用仍输出身份区域，原浏览器测试继续可用。生产主聊不能同时出现默认旧条和新顶栏。`embedded` 无宿主标题时可沿用紧凑身份入口并就地显示审批，不复制整个原生标题栏。弹出窗口各按自身引用取值。

| 场景                   | 头部内容与优先级                                                                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                   | 28–32px 头像、Bot 名、角色徽章、锁态「主人直聊 · 核心记忆可写」，右侧「记忆」「运行」「配置」。可写指 Bot 直聊信任，用户手动编辑仍验权。                                               |
| 委托或项目任务         | 可点击「← Home Chat」、头像、Bot 名、角色徽章、「委托任务 · 核心记忆只读」或「项目任务 · 核心记忆只读」。有余宽时显示当前任务标题。返回使用该 Bot 的 Home 打开逻辑，不依赖浏览器后退。 |
| 有效内容宽度 440–679px | 头像缩至 24，角色用短徽章，三项用具名图标，任务标题先让位。                                                                                                                            |
| 有效内容宽度小于 440px | 保留返回图标、Bot 名和锁形读写态，三项收到一个具名菜单。极窄时身份按钮展开全名、角色与信任详情。任何宽度都不能盖住窗口控制、换行撑高标题或只用颜色表达权限。                           |

### 4.2 就地抽屉 `BotInspectorSheet`

按需加载，使用 [ui/sheet.tsx](../../apps/web/src/components/ui/sheet.tsx) 的受控 `Sheet` 与 `SheetPopup side="right"`，沿用门户和焦点约束。保持当前线程 URL、聊天挂载、选区外的输入草稿、滚动位置和现有右面板。一个窗口同一时刻只打开一个检查抽屉，选择其他页更新现有抽屉。`SheetTitle` 内放头像旁的名称，标题行提供「打开完整工作台」与关闭。页签置顶，正文独立滚动，底部保存与错误保持可达。

宽度直接照用 [RightPanelSheet.tsx](../../apps/web/src/components/RightPanelSheet.tsx) 24–31 在 `SheetPopup` 上的布局类，保留窗口控件覆盖区避让。不得在 `SheetTitle` 或弹层外壳覆盖字号、底色、圆角、阴影或边框。

```text
w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0 wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]
```

抽屉与全页共用页签体和保存逻辑。将 [BotPage.tsx](../../apps/web/src/components/bot/BotPage.tsx) 613–874 的可复用部分提取到 Bot 目录，禁止直接嵌套 `BotPage` 或让抽屉读只在 `/_chat/bots` 匹配的 `useSearch`。使用 `botDetail(id, botId)` 校验 `kind === "bot"`，以 `createBotWorkbench()` 创建按环境、当前身份、Bot 隔离的编辑状态。只在打开后、相关页签激活时加载数据。页签与当前文件用本地状态，跳全页才映射成 `BotSearch`。

| 页签 | 复用与交互                                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 记忆 | `BotMemoryTab` 接收 `environmentId / bot / file / workbench / onFile`。在窄抽屉中单栏切换 `SOUL.md`（身份边界，8 KiB）、`CORE_MEMORY.md`（核心记忆，32 KiB）、`LEARNINGS.md`（实用经验，32 KiB）。核心锁徽章标「仅用户直聊可写 · 委托运行期间只读」，经验说明「委托任务中允许极克制追加通用经验」。权限说明区分人类手动编辑与当前 Bot 任务权限。保留计数、单文件保存、复制、比较和冲突提示。 |
| 运行 | `BotRunsTab` 接收 `environmentId / bot / entries / workbench`。沿用调用方身份徽章、状态、时间、预览、打开执行线程和加载更早记录。切换执行线程前先完成离开保护，失效执行线程不回退 Home。                                                                                                                                                                                                     |
| 配置 | `BotConfigTab` 接收 `environmentId / detail / workbench / entries / projects / onDelete / onApproval`。复用模型、模式校验、启停、MCP 挂载及「独占模式（在普通项目会话中隐藏）」复选框。卸载须解除独占。已有待审先定位审批，直删必须二次确认。                                                                                                                                                |

**未保存保护**。`useBotDrafts`、`useSaveBotConfig`、`useSaveBotMemory` 与 `useBotWorkbench` 复用既有基线。切页签、切文件不丢稿。关闭按钮、Esc、遮罩、切线程、返回 Home、换环境和打开全页必须经过同一离开决策。路由跳转复用 `useBlocker`，关 Sheet 不换路由，单独经受控 `onOpenChange` 拦截。保存、放弃或继续编辑三选一。记录待执行目标只执行一次，连续 Esc 不得穿透嵌套对话框，参照 `RightPanelSheet` 对 `eventDetails.reason === "escape-key"` 和重复按键的处理。

保存后离开要先验模型与运行模式，再逐一保存配置和脏文件。每次 `bot.memoryWrite` 必须携带读取时的 `baseRevision`，`memory_conflict` 时并列显示用户草稿与服务端版本、允许复制和手动合并，绝不覆盖新版。部分成功只清对应基线，提交期间新增输入仍算未保存，重新核对干净后才能关闭。继续编辑回到原文件和光标。失去读权时卸载敏感内容，临时离线保留同身份内存草稿并禁写。打开全页传 `{ env, bot, tab, file }`，仅记忆页传 `file`。关闭后恢复触发器焦点，弹出窗口使用自身门户、`useOwnerWindow()` 和现有路由，不直接访问主窗口 DOM。

### 4.3 内联待审删除

- 首先从 `feed.approvals` 按当前环境取 `pending`。秘书看本环境全部未决请求，其他 Bot 只看 `targetBotId === bot.id`。零命中时返回 `null`，不挂查询、容器、外距或高度。含待审时再按需读取 `pendingBotApprovals(id)`，与当前流中仍有效的审批 ID 相交，按创建时间和 ID 排序。不得把其他环境的同名 Bot 当目标。
- 复用 `BotDeleteApprovalBanner`、`BotDeleteDialog` 和 `useBotDeleteDecision`。传入 `PendingDelete` 所需的 `approvalId / bot / impact / reason`，其中 `bot` 取 `targetBot`，尤其不能用秘书替代被删对象。标题下展示理由、目录、文件数量与字节、关联绑定及运行数。正文过长可展开，横幅在正常布局流中不遮输入区。多项逐条切换，允许跳转 `/bots?env=…&approval=…` 查看集中队列，不增加一键批准全部。
- 「拒绝」只调 `bot.resolveDeleteApproval` 的 `reject`。「确认删除（连同记忆）」打开二次确认，最终批准只发 `approve`。配置的人工直删走 `bot.delete`。预检前取得目标锁，重验身份、权限、审批状态、目标与 `impact`。取消、失效、切路由或卸载会作废尚未提交的预检，已经提交的命令不可假装取消。抽屉与横幅共用同一目标锁，不能重复提交。
- 成功后以回执和流事件共同更新红点、卡片、绑定与横幅。`directoryCleaned === false` 须提示「Bot 已删除，未能确认记忆目录已清理」，避免对用户宣称完全清理。拒绝保留原对话。主动删当前 Bot 时明确提示将丢弃其未保存内容，关闭失效抽屉，返回当前环境的 `/bots` 目录。远端解除绑定撤去专属身份，无权时不得借旧状态继续写。删除 Bot 不代表可以销毁真实聊天记录。

## 5. 样式、编译和变更边界

### 5.1 合规颜色

[主题映射](../../apps/web/src/index.css) 192、257–313 是 `@theme inline`。优先使用下表静态语义类，让 Tailwind 展开到已声明的实际变量。不要假定编译后每个 `--color-*` 别名都作为可读 CSS 变量留在 DOM。原语和项目主题负责明暗、高对比与自定义色。禁止写入全局 CSS。

| 用途               | 合法写法和对应主题来源                                                                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 侧栏与行           | `bg-sidebar`、`text-sidebar-foreground`、`text-sidebar-muted-foreground`、`bg-sidebar-row-hover`、`bg-sidebar-row-selected`、`border-sidebar-border`。对应 `--sidebar` 和 `--contrast-sidebar-*` 系列。不要从其他 shadcn 项目借不存在的 `sidebar-accent`。 |
| 四种头像点缀       | 模块顶层用四个完整字符串 `text-info`、`text-success`、`text-warning`、`text-guest`，取自 `--info`、`--success`、`--warning`、`--guest`。同色低透明叠层画方形衬底，深色轮廓和衬面用 `text-foreground` 与 `text-background`。头像不承担唯一身份说明。        |
| 工作、已完成、错误 | `text-warning-foreground`、`text-success-foreground`、`text-error-foreground`；删除用 `bg-destructive`。焦点用 `ring-ring`，来自 `--contrast-ring`。                                                                                                       |
| 需处理橙点         | 主题没有独立橙色语义 token。叠两个同心同半径实点，底层 `className="text-warning" fill="currentColor"`，上层 `className="text-error" fill="currentColor" fillOpacity={0.35}`，用两种主题色合成偏橙色。外圈用主题前景，形状始终区别于工作弧环。              |

实读已安装的 `@shadcn/lint`，其 `isRawColorValue` 也拦截 SVG 属性中直接写的 `color-mix(...)`，即便内部只引用主题变量。用上述同心叠色，禁止把混色函数塞进 `fill` 或 `stroke`。头像的 `<g>` 或 `<path>` 用完整字面量 `className="text-info" fill="currentColor"`，高光用 `className="text-background" fill="currentColor" fillOpacity={0.72}`。线条用 `fill="none" stroke="currentColor"`。切换配色只从固定表选完整类，不能拼接动态 Tailwind 类。深浅模式分别量文字 ≥ 4.5:1，关键图形与焦点 ≥ 3:1；装饰高光不充当状态。强制颜色下保留系统前景与形状差别。

[vite.config.ts](../../vite.config.ts) 767–843 对 Web 启用 `shadcn/no-unknown-classes`、`shadcn/no-raw-colors`、`shadcn/require-static-classes`、`shadcn/no-arbitrary-values` 和 `shadcn/no-restyle`。Bot 不在第三方商标例外中。**禁止** `bg-orange-500`、`text-amber-500`、`text-emerald-500`、`bg-sidebar-accent/35`、任意硬编码色值、SVG 十六进制填充或描边。现有 `BotIcons.tsx` 末尾的旧角色配色字符串不可作为新增头像范例，不改变老图标序列化快照来规避测试。

### 5.2 原语、交互状态和渲染

- [Web UI 规范](../internals/10_web-ui.md) 与 `shadcn/no-restyle` 只允许原语布局级调整。核对 [button.tsx](../../apps/web/src/components/ui/button.tsx) 16–82 的 `ghost / outline / destructive / destructive-outline`、`icon-xs / icon-sm / sm-touch`，[badge.tsx](../../apps/web/src/components/ui/badge.tsx) 14–39 的 `outline / secondary / info / warning / error / success`，[input.tsx](../../apps/web/src/components/ui/input.tsx) 6–26 的 `compact / sm / default / lg`。原语只选已有变体和尺寸。字重、截断与字号放自有内部 `span`，宽度、对齐与间距放外容器。禁止给 `SheetTitle`、`Button`、`Badge` 或 `Input` 补改颜色、边框、圆角或排版。没有 `SheetBody`，自己组合滚动区。控件用原语，只有布局和行为确属语义行、页签的部分才用原生元素。
- [状态指示器规则](../../oxlint-plugin-t3code/rules/no-outset-state-indicators.ts) 检查 focus、focus-visible、focus-within、selected、checked、pressed。自有可聚焦行同一字面量写 `focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`。**负偏移适用于 outline，不能替代 ring-inset**。不得正向外扩或让父容器裁掉焦点。弹窗设可读标题、关闭焦点回归，更新计数不抢焦点。
- 禁止 `useMemo`、`useCallback`、`"use memo"`，禁止在组件或 Hook 内写无 catch 的 `try/finally`、在 try 内 throw、渲染时读写 ref 或用 Effect 镜像状态。既有模块级 `runBotCommandLocked` 负责释放操作锁。`Schema.Array(...)`、`Schema.Struct(...)`、`Atom.family(...)` 等构造在模块顶层完成，不在组件 Hook 实参中构造，不调用组件函数来渲染。避免 `react/capitalized-calls` 与编译跳过。所有 Hook 按固定顺序调用，每环境、每卡的依赖在独立组件中取，不能在循环里调用 Hook。外部事件同步必须有理由和清理。
- 非必要不引入监听、观察器或新数据层。普通消息流增长不能触发新 Bot RPC，页签分块加载失败不卸载聊天。**禁止一切无限循环动画**，包括 `animate-spin`、`animate-pulse`、闪动骨架和持续重绘的状态点。加载用静态文本、`aria-busy` 与离散时钟。
- 所有可见文字、数量及读屏描述遵循 [国际化规范](../internals/14_i18n.md)，直接使用 `gt-react` 的 `gt`、`<T>`、`msg` 与复数规则。本文中文为显示目标，保留 Home Chat、Bot、MCP 等产品词。完整覆盖现有 11 份 Web 目录。不得新增未引用文件、预留导出或无调用的包装器，禁止通过放宽 Lint、Knip、编译器或测试期望来过关。

### 5.3 实施改动清单

| 可改范围                               | 责任                                                                                                                        |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/components/bot/*`        | `state.ts` 中的派生、去重、命令复用。`entry.tsx` 入口和兼容槽。实体、头像、标题、抽屉、审批及共用页签。扩展现有测试与夹具。 |
| `apps/web/src/components/Sidebar.tsx`  | 引入分区和投影、接入去重后的线程、挂一处分区。                                                                              |
| `apps/web/src/components/ChatView.tsx` | 改顶栏组件引用和原识别槽模式，保持宿主布局。                                                                                |
| `apps/web/src/i18n/translations/*`     | 生成目录并翻译新文案。                                                                                                      |

除此以外零改动。特别保留 `components/ui/*`、`index.css`、`SidebarChrome.tsx`、`ChatHeader.tsx`、`RightPanelSheet.tsx`、`CommandPalette.tsx`、共享运行时、数据库与生成路由树。Web 与 Electron 共用，窄屏含移动浏览器，本轮不改两套原生移动端、设置、快捷键、Provider 适配器或 MCP 工具。持续保留 `BotPage`、`botSearchFromUrl`、`BotSidebarUtilityItem`、`useBotPaletteAction`、`BotThreadBannerSlot`、图标和原状态导出。动态导入要有真实生产消费点，类型用 `import type`，组件内部助手保持私有，及时移除迁移后不用的导入，避免 `knip:check` 报孤立模块。

## 6. 波次 4C 验收矩阵

### 6.1 截图和真实交互

取同一批可重复的测试数据，至少一组模拟原图的六张不同角色与配色卡片。首张展开，有一个需处理的 Home、一个运行中和一个完成的任务。另一张显示两个运行中的任务。其余覆盖空闲、不同时间和长预览。并排比较参考图与实际 335px 宽侧栏裁片，另存完整窗口，记录可用宽度、主题、环境和所处状态。截图不写入仓库，隐藏真实路径、个人信息和敏感任务内容。

| 编号 | 画面与操作                                                  | 必须看见或验证                                                                                                                             |
| ---- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A    | 空库、零普通项目，再初始化单秘书                            | 两个入口可见；点击只发起一次初始化，展示「正在打开…」后到 Home。再打开不多建线程。另取模型不可用或启动失败及重试画面。                     |
| B    | 多 Bot，先展开再收起，切另一张卡                            | 44px 插画、两行文字、圆角选中、独立箭头、缩进树和 Provider 列与参考图对齐。需要处理的点与工作弧环计数可共存，停用仍可识别。                |
| C    | Home 加五个任务，含两种绑定、待处理、工作、失败、完成、取消 | 首屏 3 条、显示更多和收起、时间对齐、当前任务始终可见。按状态再按时间排序。不同环境同名实例使用各自图标。                                  |
| D    | 折叠分区、搜索、就地新建、切项目范围                        | 折叠汇总与管理红点正确，清搜索恢复，创建后新卡展开。项目列表、置顶、分组、已整理、普通搜索不出现任何已绑定项，范围选择未变。               |
| E    | Home、项目任务、委托任务、普通线程各一张                    | 三种 Bot 顶栏无普通面包屑、新建项目按钮或第二根身份条，读写提示准确，返回 Home 正确。普通线程与改造前一致。面板关闭与内联打开各验证一次。  |
| F    | 同一对话依次打开记忆、运行、配置，切文件、冲突、保存后退出  | 抽屉覆盖在右侧，页签、控件及底部动作可达，三文件、版本冲突和未保存弹窗完整。关闭后对话位置和未发送输入不变。配置展示独占 MCP，跳全页正确。 |
| G    | 秘书看多项待审、目标 Bot 看自身请求、无关 Bot、确认与拒绝   | 仅相关线程有横幅，取消不提交，处理后同步清角标。无待审处无空白。目录清理失败有区别提示。完整工作台仍能切换请求。                           |
| H    | 只读、旧服务、断线重连、双端同时审批、远端撤绑              | 不提示错误的空库或可写能力，无每线程补查。撤权、抢先裁决、切环境和删除不残留旧名称、正文或有效确认。                                       |

A–G 每组覆盖亮色和暗色，至少各一张桌面、窄屏图。建议桌面 1440 × 900、1024 × 768，侧栏分别量 335、260 和最窄可调值；移动浏览器 390 × 844 与 320 × 640，侧栏打开和关闭都看。另查 200% 缩放、长中文和长翻译、键盘焦点、触控命中区、强制颜色、Electron 拖动空白与原生控制避让、弹出窗口和嵌入侧聊。以实际容器宽度记录断点。空闲画面不持续刷新，状态改变无列表跳动。对比重点为首行对齐、层级、密度、角色可辨性与主操作可发现性。

### 6.2 自动化回归

基线 [state.test.ts](../../apps/web/src/components/bot/state.test.ts) 有 11 项，[BotPage.browser.test.tsx](../../apps/web/src/components/bot/BotPage.browser.test.tsx) 有 12 项，含两条慢预检参数化用例。**23 项全部保留**，不删原断言、不降级序列化快照、不将旧入口改成仅供测试引用的空实现。以下按[测试规范](../internals/15_testing.md)扩展已有夹具。只在最低有效层保留回归，纯视觉差异在截图矩阵核验。

**状态测试**

1. 构造两个环境相同线程 ID，混合 Home、委托、项目、普通、停用、无运行、有绑定无 shell、历史超出 20 条。普通投影与 Bot 投影交集为空，普通调用方仍可见。乱序事件、`binding.updated(null)` 和删除不会留下孤项。
2. 冷启动首帧前不清空项目范围。绑定路由不会触发 `revealWidensScope`，普通范围外路由仍可正常揭示。覆盖父链解析与置顶组成员，未支持服务恢复原列表。
3. 输入、审批、访客消息与后台用户操作映射，`homeNeedsYou`、停用、离线、工作与待处理并存。覆盖同组时间排序、终态事件晚到、计数不把服务器聚合和本地任务重复相加。
4. 验证时间字段与实例键来源，未知提供方回退，分页与运行事件合并，首帧外旧绑定仍可访问。仅当分区数据变化才更新选择器，侧栏、标题、审批与抽屉共用流峰值 ≤ 1，最后卸载归零。
5. 草稿隔离与版本保护，退回配置后保持未提交输入。删除互斥、旧会话回执忽略、并发初始化及打开失败后只重试 Home。

**Chromium 浏览器测试**

1. 真实分区挂载于 `SidebarProvider`，零项目初始化并进入正确 Home。箭头只展开，主操作才导航。快速连点、切环境和离线重试不多建秘书、任务或 Home。
2. 真实普通列表与 Bot 分区同屏，触发绑定、撤绑、搜索、项目过滤、分组和快捷跳转，校验无重复行、无误清范围。通过第 4 条任务深链展开、显示更多和收起，焦点有有效归属。
3. 同一注册表延迟首帧，普通线程无 Bot DOM、`bot.get` 及文件读取。核验后顶栏替换，撤绑恢复原头部。验证三种身份和返回 Home，旧服务只探测一次，沿用原槽默认调用断言。
4. 抽屉三页签不改变线程地址，模拟文件冲突、切文件、Esc、遮罩、路由离开、继续编辑和跳全页。失败留稿，成功只执行一次目标跳转。只读和模型模式不兼容时不可提交。
5. 秘书与目标 Bot 的审批共用同一锁。取消慢预检、弹窗失效、远端处理和目录清理失败均有断言。处理后核对分区、旧入口和全页计数，不相关线程没有审批查询。
6. 就地模板创建与既有项目冲突，切 Provider 实例后校验运行模式，取消挂载移除独占。验证不同设备状态同步、关闭弹出窗口不会在主窗口留下孤立对话框。

沿用 `await using screen = await render(...)`、`userEvent`、`expect.element`、`act` 与可控回执屏障。禁止固定延迟、循环轮询和等待动画帧。基线浏览器夹具使用真实 Bot 文件路由，新增覆盖要让专属顶栏和分区确实在测试树里。

### 6.3 实施后放行条件

从指定特性工作树执行定向校验，以下是波次 4B/4C 的验收命令，本次只编写规格，未执行实现测试。

```sh
vp test run apps/web/src/components/bot/state.test.ts apps/web/src/components/bot/BotPage.browser.test.tsx
vp test run apps/web/src/reactCompilerCoverage.test.ts
vp run check apps/web/src/components/bot apps/web/src/components/Sidebar.tsx apps/web/src/components/ChatView.tsx apps/web/src/i18n/translations
vp run i18n:check
vp run knip:check
```

交付时报告基线 23 项与新增项结果、编译零跳过、零未引用文件和导出、翻译校验、两处宿主净改动和真实客户端截图矩阵。仅有规格不能证明未来代码已经通过检查。若侧栏旧环境拿不到可信绑定，无法保证识别未知线程，按第 3.4 节降级并明确提示。没有新增 RPC 的必要。
