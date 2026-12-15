# Swarm UI v2 视觉与交互施工规格书

> **命名说明（波次 6，`f4025ce932`）**：本文是波次 5 合流当时的施工规格，正文中的 `swarm` / `Swarm*` 路径、文件名与符号名均为旧名，未随波次 6 改写，行号与代码清单按本文基线阅读。现行名称为 `crew` / `Crew*`（Web 前端目录 `apps/web/src/components/crew/`）；本文定义的像素蜂图标族 `SwarmIcons.tsx` 已由 `CrewIcons.tsx` 取代，关系图「Hive」子视图已改名「Groups」，新旧对照见 [项目开发文档](./PROJECT_DEV.md) §5.6。

基线为 `swarm-dev` 的 `b139b800ca`。本文定义波次 5B 的施工与验收条件。所有行号指该基线。面向 Web 与复用 Web 的 Electron，包括远端环境、窄屏 Sheet 和独立窗口。

## 0. 首页红线与可实现边界

1. **数据边界**。修改量必须为 `apps/server/*` 0、`packages/contracts/*` 0、`packages/client-runtime/*` 0，`swarm.sqlite` 迁移 0，不碰 `statev2.sqlite`。新增业务展示只从 `SwarmSnapshot` 的 `swarm / overview / members / messages` 推导。路由依据 `seq / sender / memberId / mentions / createdAt`。不建历史库、缓存副本、轮询或新 RPC。沿用原有权限、线程外壳、资源、命令和回执通道。
2. **官方宿主**。新增官方文件 0。只增 `ChatView.tsx` 三行及 `chat/MessagesTimeline.tsx` 三行，格式化后合计 ≤ 6 行，删除 0。禁止改 `ThreadTimeline.tsx`、`RightPanelTabs.tsx`、`CommandPalette.tsx`、`rightPanelStore.ts`、UI 原语和其他宿主。业务代码全部在 `apps/web/src/components/swarm/`，翻译单列。
3. **单流与静默**。草稿线程（`!isServerThread`）保持 0 Swarm 请求、0 懒加载、0 WS 订阅、0 DOM、0 IntersectionObserver、0 渲染期开销。活跃服务端线程允许一次去重的发现读取，门控见 §3.2。`current === undefined` 时 0 `swarmLive` WS 订阅、0 可见 DOM 节点、0 IntersectionObserver、0 因普通聊天消息增长触发的重渲染，不加载 `./SwarmChatEntry`。有群时，聊天双入口、页签、面板和创建流程在同一注册表、环境和父线程内共用选群与信号量，并发 `swarmLive` 流峰值 ≤ 1，最后读者退出即释放。离线、撤读权、环境移除、旧服务或首帧不可信时，聊天双入口隐藏，聊天无错误横幅。面板保留原诊断。
4. **性能与编译**。绿点、角点、蜂巢、连线、进度条完全静止。禁止循环 CSS/SVG 动画、逐帧绘制和常驻时钟。仅显式播放时单定时器离散推进。保持 React Compiler 纯度，零显式 `any`，不在渲染期读写 ref、建订阅或改输入，不用 effect 复制派生值。外部同步 effect 前逐处说明 `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 具体外部同步原因` 并清理。Tailwind 负责外层布局，Badge、Button、Popover、Input 等只用公开参数，遵守 `shadcn/no-restyle`。
5. **翻译**。从 `gt-react` 直接导入 `<T>`、`useGT` 的 `gt` 或 `msg()` 配 `useMessages`。包括读屏、错误、图例、空态和工具提示。实测 11 份目录文件各 11,467 键，旧键、旧值、旧顺序全部冻结。仅末尾追加，B1 唯一写入。

**发现边界是验收前提**。基线没有随普通线程下发的 Swarm 存在位，也没有按父线程推送建群的事件。聊天双入口通过共享 `swarmList` Atom 发现群，每个符合门控的活跃服务端线程至多触发一次去重的 `swarm.list({ parentThreadId })` 读取。冷启动、页面刷新和跨设备打开已有群会话时，无需先打开右栏。旧服务首次返回 `Unknown request tag: swarm.list` 就立即在会话级标记 `subscribeUnsupported`，隐藏双入口并短路后续发现请求。验收分别记录 list 请求数、live 订阅数、业务块加载、可见 DOM、IntersectionObserver 和普通消息增长触发的入口提交次数。

**历史边界**。消息窗口有上限，成员、分组是当前值。回放重建窗口内通信，不能还原完整生命周期。协调器模型不在快照中，只沿用成员页现有同环境父线程 `useQuietThreadShell(threadRef)?.modelSelection`，缺失显示未知。成员没有 `task` 字段，以负责组标题或预设和角色作摘要。禁止从正文猜测模型、任务完成或已读状态。

## 1. 基线定位与通用视觉

以下组件路径相对 `apps/web/src/components/`。行号用于审查差异，按符号定位施工。

| 范围       | 基线位置与用途                                                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宿主       | `ChatView.tsx` 2736–2763、3887、4104–4130、4280–4325、4760–4775，`composerFooterLayout.ts` 119–134。输入区测量、面板常驻、时间线、审批区与已有菜单                                                                                                                                          |
| 时间线     | `chat/ThreadTimeline.tsx` 20–65，`chat/MessagesTimeline.tsx` 65、193–237、290、376–418、831–838、1650–1715。透传、底部增长、解构及空态                                                                                                                                                      |
| 右栏       | `RightPanelTabs.tsx` 1、469、691–692、797–798、1444、1835–1836，`CommandPalette.tsx` 1、1790，`chat/RightPanelSurfaceContent.tsx` 83–91、285，`../rightPanelStore.ts` 356–357、1084–1093、1841–1848。图标、单例和实际激活态                                                                 |
| 入口与状态 | `swarm/entry.tsx` 1–61、`index.ts` 1、`hooks.ts` 27–107、`state.ts` 38–109、151–240、261–450、`viewState.ts` 14–174、`copy.ts` 5–83。加载、选群、回执、权限、信号量和回收                                                                                                                   |
| 面板与概览 | `SwarmPanel.tsx` 53–300、320–490、493–594，`SwarmOverview.tsx` 9–155，`SwarmTimeline.tsx` 20–232。页签共享、单实例双栏、控制、预算和资源                                                                                                                                                    |
| 看板       | `SwarmBoard.tsx` 34–130、132–350、352–589，`mentions.ts` 1–54。身份、虚拟列表、筛选、发送和分词                                                                                                                                                                                             |
| 成员       | `SwarmRoster.tsx` 70–222、225–323、325–708，`SwarmModelPicker.tsx` 34–205，`SwarmWorktreeDiff.tsx` 23–115，`SwarmAddMemberDialog.tsx` 40–159、223–413，`SwarmCreateView.tsx` 51–503。能力、初始化和异常恢复                                                                                 |
| 回归       | `SwarmPanel.browser.test.tsx` 153–711、711–1204、1231–1627，`state.test.ts` 15–86，`swarm.test-fixtures.ts` 15–77。测试注册表、订阅峰值、双栏、旧服务、模型、资源和合流                                                                                                                     |
| 契约与决策 | 仓库根 `packages/contracts/src/swarm/types.ts` 16–45、61–137、173–180。[M2](./M2_CREW_UI_SPEC.md) 17–63、137–139、171–178、226–246，[M3](./M3_CREW_SPEC.md) 163–219、307–449、450–526，[开发台账](./PROJECT_DEV.md) 68–104、221–230、350–392。沿用 ADR-002 隔离与单点合流、ADR-003 模型护栏 |

面板底色用 background，正文 foreground，辅助 muted-foreground，边界 border。外边距窄 12、宽 16，模块距 12、卡内 10–12、行内 4–8，均为 CSS px。卡片 1px 细线、8px 圆角，无渐变和重阴影。标题 14px 中等字重，正文 13–14px，元信息 12px，数字等宽。普通文字对比度 ≥ 4.5:1，图形与焦点 ≥ 3:1。颜色同时配文字或形状。交互区至少 32px，触控优先 44px。焦点环不裁切。长路径、名称提供可聚焦全称，正文可折行，代码内部横滚。所有宽度按组件可用宽度，禁止页面横滚。

## 2. 原创像素蜂图标

`SwarmIcons.tsx` 只依赖 React 类型与契约类型，精确导出见末章。所有图标自绘内联 `<svg viewBox="0 0 16 16" shapeRendering="crispEdges">`，整数坐标，按同色合并相对路径，无字体、滤镜、外链、栅格、动画、重复 DOM id。单个完整 SVG 最大状态序列化 UTF-8 严格小于 1,024 字节，不靠压缩。默认 16px，sm/md/lg 为 16/24/32px，宿主已有 12px 类优先。旁有文本时装饰图形 `aria-hidden`，独立控件由父级命名，状态文字在图外。

- **SwarmIcon**。侧向右飞，格坐标从 0 起。透明外沿 1 格，翅膀两簇分别占 x3–6、8–10 的 y2–5，靠中间留一格负形。腹部 y6–12 逐行左右边界为 5–11、3–12、2–13、2–13、3–12、4–11、6–9。x5、8 为纵向条纹，x12/y8 为眼，x1/y9 为尾针，右上两阶触须。轮廓和条纹用 currentColor，蜂腹金色，翅膀用主题背景留白。12px 仍能看清双翅和条纹。`entry.tsx` 同时替换导出别名与菜单对象的 `icon: UsersIcon`。
- **CoordinatorBeeIcon**。炭黑 #202124 阶梯六边形底，顶边 x4–11，左右最宽 x0–15，中部 y4–11。金冠 #FBBF24 三峰 x4/7/11、y2–5，蜂体缩至 x3–12、y6–13，象牙白翅。深色主题加浅色边界。皇冠不挤占状态角。
- **MemberBeeIcon**。相同蜂体，主题轮廓，双色翅腹。下表顺序固定。自定义名逐 UTF-16 码元计算 FNV-1a，初值 2166136261，每步 `Math.imul(h ^ code, 16777619) >>> 0`，最终模 6。使用原始 name，不随顺序、语言或状态改变。
- **AllBeesIcon**。两只简化蜂分别在 x0–8/y1–8 和 x7–15/y7–14，对角错开，交界留一格，保留一条纹和双翅，不缩放嵌套完整图标。

| preset     | 色名     | 浅底前景 | 深底前景 |
| ---------- | -------- | -------- | -------- |
| frontend   | 天青蓝   | #0369A1  | #7DD3FC  |
| backend    | 翡翠绿   | #047857  | #6EE7B7  |
| ui-design  | 玫瑰洋红 | #BE185D  | #F9A8D4  |
| docs       | 暖橙琥珀 | #B45309  | #FCD34D  |
| summary    | 薰衣草紫 | #6D28D9  | #C4B5FD  |
| escalation | 赤焰红   | #B91C1C  | #FCA5A5  |

右上角点中心 (13,3)、半径 2，背景色隔圈 1 格。waiting 绿、working 蓝、stopped 琥珀、killed/pending 灰，无 status 不绘制。`paused` 只属于群，群暂停标识用琥珀，不能把它传给成员或遮掉仍 working 的蓝点。验收覆盖六色、固定哈希、五种状态、深浅主题、12/16/24/32px、字节上限和菜单、页签、命令面板、聊天四处一致。

## 3. 位置 A 的双入口

### 3.1 六行预算

每行独立插入。为控制格式化宽度，`swarmFooter` 在 entry 中是只返回 JSX 的无钩子工厂，`SwarmEntryBarSlot` 用短属性 `refKey: ScopedThreadRef`，内部转为 threadRef。不要在宿主创建图片、订阅或业务判断。

| 文件             | 三行新增内容，按出现顺序                                                                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatView         | `import { swarmFooter, SwarmEntryBarSlot } from "./swarm/entry";` · `timelineFooterSlot={isServerThread && swarmFooter(activeThreadRef)}` · `{isServerThread && <SwarmEntryBarSlot refKey={activeThreadRef} />}` |
| MessagesTimeline | `timelineFooterSlot?: ReactNode;` · `timelineFooterSlot,` · `{timelineFooterSlot}`                                                                                                                               |

第一槽传给 ThreadTimeline，现有 `Omit<ComponentProps<…>>` 与 `...timelineProps` 自动透传。MessagesTimeline 已导入 ReactNode，在 ConversationTimeline 解构，放在 TimelineListFooter 内未匹配审批之后、结束标签之前。第二槽紧随 ChildThreadApprovals，位于 ComposerSurface.Shell 外，不改 ProviderSubagentBar、既有 onAddSwarm 或 swarmThreadRef。

### 3.2 发现、订阅与视口

1. 草稿线程由宿主门控，不执行任何 Swarm 入口渲染。活跃服务端线程（`isServerThread === true`）的两个槽仅在 `online && AuthOrchestrationReadScope && !session.removed && !flags.subscribeUnsupported` 成立时读取共享 `swarmList` Atom，以环境和父线程为键，与 `SwarmTabBadge`、`SwarmPanel` 使用相同的 Atom Registry 和 `currentSwarm`／`preferredSwarm` 选群。同一活跃线程至多发起一次去重的轻量 `swarm.list({ parentThreadId })`。首次收到 `Unknown request tag: swarm.list` 立即在该会话标记 `subscribeUnsupported` 并短路后续请求。`current === undefined` 时保持 0 `swarmLive` WS 订阅、0 可见 DOM 节点、0 IntersectionObserver、0 因普通聊天消息增长触发的重渲染，不加载 `./SwarmChatEntry`。
2. 仅在 `current !== undefined` 且仍在线、有读权、环境未移除、会话未标记不支持时，用 `lazy` + `trackRequiredChunkLoad(() => import("./SwarmChatEntry"))` 按需加载，Suspense 回退 null，局部加载失败静默，不经 `./index` 拉入整面板。两个槽共享 `SwarmChatEntry({threadRef, placement: "footer" | "bar"})` 的数据逻辑，并与 `SwarmTabBadge`、`SwarmPanel` 在同一 Atom Registry 订阅共享 `swarmLive(threadRef, current.id)`，沿用同一信号量与 `useFreshSwarmSnapshot`。并发 `swarmLive` 流峰值 ≤ 1，最后读者退出即释放。首帧可信后才显示入口。仅选择 title、status、working、total、有效性等稳定值，不能让每条正文刷新入口。
3. 旧群切新群时所有读者跟随同一 current 和 preferred，禁止入口永久抓旧 id 阻塞信号量。list 不可信、denied/removed、subscribeUnsupported、Failure、defected/desynced、首帧未到均不显示。断线立即隐藏，旧 token 不再有效，重连只由既有已知读者重新验证，撤权直接销毁。无操作权仍可读。单项 add/model/merge 不兼容只降级该项。
4. 两槽按 `swarmViewKey` 加实例代次共享临时可见性，独立于面板草稿。footer 元素提交后登记为待测，IntersectionObserver 观察实际按钮，取所在窗口，结合滚动祖先裁剪和输入区遮挡，正面积相交即在视口。输入区可用顶部取提示条自身之外的稳定边界，尺寸变化重测，避免药丸撑高输入区导致反复显隐。无 footer 挂载按缺席处理，首轮提交结束前不抢显。卸载 disconnect，忽略旧回调，虚拟列表移除 footer 恢复缺席。缺少观察器时用挂载判定保守去重。示例注释为 `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 观察时间线入口与滚动视口的交集并在卸载时断开`。
5. 激活判据为 `selectActiveRightPanel(state.byThreadKey,threadRef) === "swarm"`。存在标签、隐藏常驻或其他标签激活均不等于打开。两处点击都调用 `openSwarm(threadRef)`，不新开路由，不清空草稿。键盘 Enter、空格同效。

| 数据与视口                   | 行内入口           | 输入区药丸 |
| ---------------------------- | ------------------ | ---------- |
| 不可读或未知                 | 无                 | 无         |
| 有效，已激活 Swarm           | 随 footer 正常存在 | 无         |
| 有效，未激活，行内可见或待测 | 保留               | 无         |
| 有效，未激活，行内离屏或缺席 | 离屏或无           | 显示       |

行内在聊天内容栏内左对齐，单行轻边框，显示「[蜂] 打开 Swarm 界面 · 群标题 · 工作中 X / Y」，对应 `Open the Swarm UI`。X 仅 working，Y 全部成员。药丸显示「[蜂] 群标题 · 群状态或工作中人数 · 打开」。320px 标题先截断，保留图标、动作和完整读屏名。药丸外层标记 `data-composer-banner-surface="attached"`，由现有 `resolveScrollToEndClearance` 按水平相交计算避让，不加固定 padding。保持 `showsEmptyState` 原条件，绝不把非空 JSX 槽并到原 footer 判断。空聊沿用原占位，仅可出现药丸。非空由现有 onGrow 测量，不抢离底用户滚动。

**验收**。草稿、未知普通线程、短聊、长聊上下滚动、空聊转首条、审批与子代理条并存、流式增长、输入区扩高和左右切栏均验证。捕获请求数、订阅当前值和峰值，反复开关、换群、同 id 跨环境、撤权、断线及旧服务均符合首页。关闭最后聊天和面板读者后计数归零。观察器销毁后回调不能改变新线程。

## 4. 面板导航与概览

### 4.1 布局与状态机

保留 `SwarmPanel({threadRef: ScopedThreadRef})` → 权限 → 列表 → 创建或实时面板 → SwarmWorkspace。只有成功空列表进入初始化，失败支持重试。保留创建结果不确定时人工选择、目标写入重试、部分成员续加、外部建群不覆盖编辑、终态重新初始化。创建表单上限 520px。面板离线可读末次快照并标过期，禁写，未获读权无内容。

顶部顺序为标题、群状态 Badge、静止「● 实时」、刷新，紧接「已用轮次 X / Y」和操作，异常提示独占下一行。实时表示连接与快照可信，和群 active、Graph 是否在回放分开。预算取 totalTurnsUsed / budget.maxTurns，轨道 4px，填充钳在 0–100%，80% 警示、100% 危险，原数字照实，异常分母显示未知。暂停保留 haltedReason，耗尽时说明恢复不增加预算。active 可 Pause，paused 可 Resume。active 或非急停暂停且仍有人 working 可 Emergency stop，使用独立于发帖的控制锁，单击不带 memberName 的 kill。沿用命令权限、提交时复核、忙态和更新回执优先级。终态只读。

全宽保留一条 4 项底部下划线导航「概览 | 看板 N | 成员 N | 关系图」，源标签 Overview、Board、Members、Graph。高 40px，选中项字重 500、底部 2px 前景线，余项 muted，底部通栏 1px 分隔，去掉胶囊底。用中性 ghost Button 配外层下划线，焦点、悬停沿用原语。单栏按 tablist/tab/tabpanel 建立关联，左右键及 Home/End 移焦，Enter/空格确认。双栏同时可读时用带名称的导航组、当前项 aria-current 和两个具名 region，禁止把可见看板标为 aria-hidden。看板 N 为当前快照窗口消息总数，成员 N 为含 killed 的总数，均不随搜索改变。数字不并入稳定按钮名，用描述补全计数。消息窗口截断时提供说明。

| 面板实际宽度 | 顶部与导航                                                                                                                                                       | 内容区                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 320–519px    | 先标题/徽标/刷新，实时与预算同排，操作独立一排。导航左右 4px，四列比例 23/27/28/22，最小宽 0，无换行。长语言先用本地化短名，再用具名图标加数字，完整名可聚焦查看 | 单栏，只露 section。触控加大行高。低高度时让标题操作随内容滚走，导航留在顶部                          |
| 520–879px    | 标题状态与刷新同排，预算和操作第二排，容不下则操作整体下移。导航自左排列                                                                                         | 单栏，正文可用全宽，卡内留白 12px                                                                     |
| 880–1023px   | 全局导航不重复，标题和操作同排，紧凑预算下一排                                                                                                                   | 概览或成员在左，宽 `clamp(300px,36cqw,360px)`，880px 时约 317px。右侧看板吃满余宽。关系图占整个内容区 |
| ≥1024px      | 预算可置于标题和操作间，标题优先截断，完整名可查                                                                                                                 | 左 360px，右余宽，外距 16px，关系图仍独占整宽。最大化和还原复用宿主                                   |

`Section = "overview" | "board" | "roster" | "graph"`，`left: "overview" | "roster"`，默认均 overview。选概览或成员同步改 left 与 section，选看板保留 left、聚焦看板区域而不唤起输入法，选关系图保留 left 并隐藏两栏。宽屏从图返回看板恢复上次左栏。宽转窄显示最近选择，窄转宽同理。只保留一份 Board，隐藏不销毁输入、筛选、未读和阅读锚点。独立滚动祖先全链路 min-h-0、min-w-0。子视图按自身容器断点，左栏始终用窄版。Graph 只在 section 为 graph 且实际激活时挂载，不能只靠 CSS 隐藏停播。隐藏的 Timeline、Roster 不加载可见态专属资源。

按 `swarmViewKey(threadRef,swarm.id)` 在 viewState 追加 `boardQuery: string`、`memberQuery: string`、`expandedMemberId: SwarmMember["id"] | null`，默认空串和 null。面板统一处理三类跳转。① 全部清空 sender、kind、mirrored、boardQuery。② 成员消息同样重置后写 `sender = "member:" + id`。两者都清旧锚点、进入 board、重置筛选阅读基线，保留 draft。③ 成员详情清 memberQuery，写展开 id 和 roster 双状态，提交后滚到对应摘要并聚焦。再次点同一目标也能定位。发起前验证 id 仍存在。关闭标签、撤权、移除环境沿用 dropSwarmViews；不落盘。

### 4.2 Overview 自上而下

保留 `{threadRef, snapshot, visible}`，追加 `onOpenBoard: (id: SwarmMember["id"] | null) => void` 和 `onSelectMember: (id: SwarmMember["id"]) => void`。visible 必须反映真实可见区域。

1. **目标**。单张圆角卡，默认展开，可折叠。ChatMarkdown 继续用同环境 cwd 和 threadRef、`parseRawHtml={false}`，空白显示「尚未设置目标」。
2. **工作组进度**。summary 常显「已完成 X / Y 项」和细进度，按 groups 原序，X 只计 done。每条左为灰空圈、蓝点、琥珀警示或绿圆勾，对应 todo、in_progress、blocked、done，配文字。中为 title 及可选 note，右为「[蜂] @负责人」，按 owner 精确匹配 name，点击开成员详情。窄栏放不下时药丸换到标题下。无 owner 显示未分配，未知 owner 保留文字不跳转。折叠不随消息刷新复位。
3. **工作线汇总**。非空时一根四段条和四项状态计数，段宽为各自数量 / Y，强调阻塞数量，进度卡收起仍可见。无组仅一条空态，不画 0/0 条，不虚构子任务或部分完成。
4. **团队成员快速坞**。整宽蜂王卡放 lg 皇冠、协调器及最近一条协调器或系统播报，按 seq 最大取值，带来源和序号，纯文本两行截断。没有时写「暂无播报」。下方为 64×64px 方卡横向滚动，间隔 8px，首张双蜂「全部」，随后原序非 killed 再 killed。成员卡显示头像、状态和短花名，终止项仍可查历史。全部调用 onOpenBoard(null)，成员调用 onOpenBoard(id)。键盘可逐卡聚焦并滚入视口，无拖动依赖。
5. **时间线**。仅 overview.timeline 非空时挂原 SwarmTimeline，默认折叠，每页 20 条。展开且布局可见才解析当前页资源，成员子线程优先，缺失退父线程。note 只读，截图真图懒加载可开原图，HTML 等 artifact 沿用 attachment、点击 HEAD 探测后下载，不内嵌。无权、非法路径、图片失败、404/410 退文本路径，网络失败可重试。保留翻页、撤权和取消探测。

**验收**。对 320、520、879、880、1024px 和最大化往返做实测，含长德语标签、长标题、0/500 消息、无组和多组同一负责人。断言仅一份 Board、四项可达、宽度夹取正确、草稿和位置保留。验证暂停、急停、重连、新建、卡片跳转及折叠资源零预取，保留 M3 资源失败矩阵。

## 5. 看板路由流与搜索

保留 `SwarmBoard({threadRef: ScopedThreadRef, snapshot: SwarmSnapshot, online: boolean, replayThrough: number})`。顶部固定搜索 Input 和漏斗 Popover，正文 LegendList 独立滚动，底部固定 BoardComposer。搜索框占余宽，漏斗显示已启用的结构化条件数 0–3，0 隐藏角标。弹层宽度不超过可用宽减 24px，窄版纵排。发件人含全部、协调器、用户、系统与全部历史成员；类型含全部、brief、chat、status、system；仅自动镜像独立 Checkbox。即时生效，Escape 关闭并还焦，显示「匹配 X / Y」及清空全部。可单独清搜索，跨页带入的发件人要在搜索旁或下方显示可移除标签。

按 `trim().toLowerCase()` 对正文、发送花名、结构化 @目标和 #seq 做子串匹配，与其余三项取交集；仅扫描本地窗口。筛选改变清保存位置和旧未读基线，不重挂 composer。无消息、无匹配分开，后者可清空。首 seq > 1 保留近期窗口提示。

- 头像列 24px，右列自适应。抬头左侧「@sender → @m1, @m2」，无提及省箭头，all 保留 @all。右侧「#seq · 短时间」与类型 Badge，autoMirrored 独立标识。窄版元信息落第二行，长路由折行，无横滚。完整时间沿用 timestampFormat 和 tooltip。
- 身份以非空 memberId 优先，找不到用 sender 文本保留历史身份。仅无 id 时识别 user、system、coordinator 及 coordinator- 前缀，其余按花名。协调器用皇冠，成员用蜂，用户与系统各用可辨图标和文字。系统行浅底。正文 dir=auto、保留换行，用 messageSegments 输出浅底高对比 mark，缺失 token 由既有函数补尾。代码、邮箱、转义不误高亮，不解析 HTML。
- 继续读 `swarmMessages`，成功回执先于流可见，按连续 seq 和 id 去重，不生成客户端假序号。列表 key=id，距底 ≤48px 跟随，否则留首条 id 和偏移，符合筛选的新消息才计数。回放首帧不播报，新增用 polite。列表隐藏时零高度不能覆盖锚点。新消息按钮无动画跳底。
- 保留 mentionAtCaret、mentionChoices、parseMentions。光标附近弹 listbox，非 killed、coordinator、all 参与，方向键循环选中并滚入视口，Enter/Tab 选择补空格，Escape 只收起，点选不丢焦点。组合输入和 229 不接管，Shift+Enter 换行，普通 Enter 发送。未知目标提示，all 去重覆盖具体目标。只在 active、在线、有权限、非空时可发，点击再验权限，operation lock 同步防双击。发送中可续写，成功仅删已提交前缀，失败保留，不自动重试。急停不等发帖。

**验收**。测试交叉筛选、无结果清空、Dock/Graph 跳入替换旧条件、同名系统和成员、多目标、缺失 token、IME、长候选、回执先后两种顺序、双击只发一次、发送中续写与急停并发。320px 下筛选与键盘焦点均不遮挡正文。

## 6. 成员摘要与展开能力

保留 `SwarmRoster({threadRef, snapshot, online, compatible, onUnsupported, visible})`，由 viewState 读取搜索和展开 id。首排「已用名额 X / Y」与 Add member，搜索占余宽，窄栏独占下一行。X 为非 killed，Y 为 budget.maxMembers。按花名（允许前导 @）、preset 标识及译名、role、model 忽略大小写过滤。置顶固定顺序的协调器卡始终保留，不参与搜索，显示皇冠、@coordinator、父线程当前模型及最后协调器消息摘要和 #seq，不把系统播报算成协调器。无记录显示暂无消息。分隔标题「团队 N」为全量成员数，筛选时另列匹配数。继续使用 SwarmAddMemberDialog，沿用名额、重名、环境可用性与 active 限制。

成员按原序、killed 置尾，id 作键。摘要整行可点，原生 details/summary 或等效 aria-expanded。头像带状态点、@name、负责组标题或 preset/role、模型末段、最近发言 #seq、状态及按需显示「继承自…」「合流中」「已合流」。一次扫描消息建最近发言索引，无记录用短横占位。≥520px 一行，窄栏保留头像、花名、状态和展开指示，先收副标题、模型、序号到可聚焦详情，合流中优先可见。完整信息可由键盘展开。默认全折叠，单开，再点收起。过滤不销毁未提交的成员输入，按 id 保留草稿，详情收起释放资源。切换时锁和回执不能串成员，正在提交不得因折叠而绕过锁。

| 展开区域     | 必须保留的行为                                                                                                                                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 详情与工作区 | dl 完整 role、providerInstanceId、model、options、turnsUsed、lastActiveAt、branch、workspace 和路径。缺分支待同步。预设要求 worktree 实为 inherit 时明确共享降级。forkedFrom 表示上下文继承                                                                                                                                        |
| 子线程与差异 | Open child thread 依环境和窗口规则导航，缺子线程禁用。独立路径有文件读权可直接 View changes，传 cwd 与可选 baseRef 给 SwarmWorktreeDiff。非 HEAD 基线且有 mergeBase 才优先 branch-range，否则 working-tree，只显示一个来源。保留缺清单、截断、空变更和拒绝原因。共享区沿用有仓库子线程 View diff                                   |
| 切模型       | 原 SwarmModelPicker，仅 waiting/stopped 且有子线程、协调器模型已知、可写、能力及提供商就绪。排除协调器同实例同模型、当前完全相同选项、不可用项和 aoko 系列。Codex 的 gpt-6.3-astra 只 medium/low，gpt-6.2-sol 只 high，均 priority。OpenCode 的 deepseek-v4.1-flash、glm-5.4、minimax-m4 沿用原完整标识和 high。其他适配器不增入口 |
| 串行合流     | 整页共用一把 mergeLock，搜索不可隐藏锁的影响。可写且有路径的非 killed worktree 成员、未工作且无人合流才可 Start merge。mergeStartedAt 非空改为 Confirm merged / Cancel merge，已开始后即使转 working 仍可收尾。动作 begin/done/abort 只记账，Git 由协调器执行。错误就地，旧服务只降级相关操作                                      |
| 定向消息     | 提示会公开到看板。active 才可投递，空闲 Wake member，工作中 Queue message，均 queue；Steer current task 用 steer。保留 started/queued/steered/restarted 反馈与失败草稿                                                                                                                                                             |
| 终止         | Terminate member 始终点名，首次常规确认。未合流 worktree 或收到 member_unmerged 进入第二次强警告，可看差异或取消，仅显式强制且仍未合流传 reason=force。已合流只常规确认。无姓名绝不执行。killed 不可唤醒，群终态只读，可看差异                                                                                                     |

**验收**。搜索四维与清除、外部跳入展开、无子线程但有路径、缺文件权、共享降级、切模型忙态、按会话降级、隐藏锁持有者、取消再开始、确认后常规终止、未合流二次确认均有断言。切换成员和分区不能误投消息或释放在途锁。

## 7. 关系图与消息回放

### 7.1 纯函数与时间语义

`graphLayout.ts` 无 React、DOM、网络、随机数或系统时间。下列为模块导出契约，类型导入来自 `@t3tools/contracts`。禁止修改快照、原地排序或每帧重算力导向布局。

```ts
type MemberId = SwarmMember["id"];
type NodeKey = "coordinator" | "user" | "system" | `member:${MemberId}`;
interface HiveNode {
  readonly key: NodeKey;
  readonly memberId: MemberId | null;
  readonly groupIds: readonly string[];
  readonly order: number;
}
interface GraphEdge {
  readonly from: NodeKey;
  readonly to: NodeKey;
  readonly kind: "route" | "work";
  readonly tone: "recent" | "done" | "pending" | "neutral";
  readonly seq: number | null;
  readonly count: number;
}
interface GraphFrame {
  readonly messageCount: number;
  readonly durationSeconds: number;
  readonly firstSeq: number | null;
  readonly lastSeq: number | null;
  readonly cursorSeq: number | null;
  readonly nodes: readonly (HiveNode & {
    readonly lastSentSeq: number | null;
    readonly lastMentionSeq: number | null;
    readonly activity: "sent" | "mentioned" | "quiet";
  })[];
  readonly edges: readonly GraphEdge[];
}
export declare function buildHiveNodes(snapshot: SwarmSnapshot): readonly HiveNode[];
export declare function deriveGraphFrame(
  snapshot: SwarmSnapshot,
  cursorSeq: number | null,
): GraphFrame;
```

1. 输入采用 reducer 已验证的升序去重窗口，防御性处理测试输入用副本按 seq 升序，相同 id 或 seq 只取首次，排除外群。M 为有效条数，绝不用 nextSeq−1 当总量。T 为 `max(0, floor((末条毫秒 - 首条毫秒)/1000))`，用 Effect DateTime.toEpochMillis，少于两条为 0。按 seq 定序，不按墙钟。空时三个 seq 均 null。null 指针跟随末条，数值指针夹至首末，缺号向前取最近有效条。首条 >1 时显示「仅近期消息，从 #K 开始」。绝不补帧或另查历史。
2. buildHiveNodes 首项协调器，随后按 groups 原序将 owner 精确匹配 name，成员首次匹配决定位置，所有匹配组 id 保留。其余成员按快照顺序放未分组区，含 killed。无组统一为「全部成员」。未知或空 owner 只计组进度，不造人。用户和系统在提及图作为可选外围节点，只有前缀内参与路由时才加入帧，不占蜂巢或成员名额。
3. 仅扫描 `seq <= cursorSeq` 的前缀。发送者沿用第 5 章身份优先级，目标只取结构化 mentions，按消息去重。coordinator 指向蜂王，all 按当前快照展开到非 killed 成员及协调器，排除自己，标明「广播按当前名单展开」。显式历史提及可指向 killed。未知目标、未知发送者或自提及不造边，仍计入消息数和可识别节点活动。无提及不默认发给协调器。每个有序对记录次数和最近 seq，双向分开。节点活动取本帧发送、被提及、安静的优先顺序，保留各自最近序号。摘要只读取前缀。
4. 任务关系与消息路由分别编码。蜂巢底层每人一条无箭头的协调连接，当前快照某负责组 done 或 mergedAt 非空为绿实线，working、pending 或 mergeStartedAt 非空为琥珀虚线，其他为中性细线。多组混合保留各组状态，摘要写明已完成数。消息层只为真实提及画箭头，当前这一条的全部目标为蓝实线。更早提及后目标在窗口内尚无后续发言为琥珀虚线，标「尚未见后续发言」，仅为待处理线索，不断言未读。其余历史路由在关联成员已完成时用绿实线，否则灰细线。完成归属取目标成员，目标为协调器则取发送成员。
5. 同一路径优先蓝色最近路由、绿色已完成、琥珀待处理、灰色历史，完成与待处理并存时以摘要列出两项。重合的工作关系降为底线，不虚构反向箭头。历史位置只显示从消息可证的活动与待回应，任务底图和完成比例单独标「当前分组与合流状态」，不把当前 working 或 done 当成历史。成员角点在历史帧省略。实时面板头与「正在回放 #N」可同时出现。
6. 建 id/name 索引，一次归并前缀，成本与成员、组、消息及展开后的提及总数线性相关。每有序对最多一条路由，保留序号和计数，不为每条消息建 DOM。节点位置不随播放、选中或消息数抖动。

### 7.2 操作与停止条件

首行依次为跳起点、上一步、播放/暂停、下一步、原生 range、静止「● 实时」按钮、倍速。次行显示「M 条消息 · 历时 T」及当前位置 #seq，时长以本地化分秒或时分秒显示。320px 时第一排四键和实时，第二排滑块和倍速，统计另排。520px 起滑块可同排，880px 起统计可右对齐。范围值为消息索引 0…M−1，step=1，aria-valuetext 含序号与完整时间，支持方向键、Home/End 和触控。只有显式播放才启动定时器。

| 状态或事件           | 指针与行为                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 初入 live            | cursorSeq=null，新消息自动跟随。无消息禁步进、滑块和播放，单条只读可选节点                                                                          |
| 跳起点、前后步、拖动 | 停播，进入 paused，按实际序列移动。完整窗口起点 #1，截断取首条。边界按钮禁用。手动到末尾仍暂停，可查看固定帧                                        |
| 点击播放             | M≥2 才可。live 或已在末尾从首条开始，否则从当前位置继续。playing 每次推进一个真实 seq。0.5x/1x/2x 分别每 2000/1000/500ms 一步，不按历史空闲时长等待 |
| 暂停、换速或选节点   | 暂停保留当前帧，换速撤销旧计时再按新间隔排一次，选节点暂停正在进行的播放。live 选中仍可跟随                                                         |
| 新消息、窗口滚动     | live 跟随，paused/playing 按 seq 锚定，后者以最新末条为终点。锚点被淘汰则停在新首条并提示。序列被清空复位并停播                                     |
| 播至末条或点实时     | 清计时、回 live、取消历史指针。断线或快照失效停播，实时按钮禁用并显示过期，恢复后由用户决定是否继续                                                 |
| 离开                 | 切分区、切其他右栏、关面板、换群、文档隐藏、卸载均清定时器，不自动续播。重新进入默认实时                                                            |

使用所属窗口单个可取消 setTimeout，按播放状态、速率和当前帧重新安排，清理后旧代次不可推进。新消息不能反复重置同一帧倒计时。通过宿主激活态和 ownerDocument 的 visibilitychange 停播，遵守首页 effect 注释。禁止 requestAnimationFrame 循环、SVG animate、闪烁连线和后台计时。读屏仅在用户跳转、暂停和播放结束提示位置。

### 7.3 蜂巢与提及

- 视图切换「蜂巢 / 提及」用现有二选一控件，默认蜂巢，换图保留指针、速率和选中 id。SVG 自适应 viewBox，边在下、节点在上。图内用嵌套像素 SVG，文本使用普通抗锯齿。图形下固定图例「绿实线 已完成或已合流」「蓝实线 当前消息」「琥珀虚线 待处理」「灰细线 历史或空闲」，配箭头方向示例，说明当前快照范围。线宽依次 2、2.5、2、1，虚线 5/4，箭头 id 用 useId 隔离。选中加双轮廓，不靠颜色。
- **蜂巢**。下方中心大六边形半径 60，皇冠、协调器、已完成 X / Y 项，零组显示暂无工作组。上方按组标题分段排成员，未归组最后。尖顶正六边形半径 r=36，顶点为中心加 `r × (cos θ,sin θ)`，θ 从 −90° 起每次加 60°。水平节距 `sqrt(3) × r + 8`，奇数行偏半节距，竖向节距 `1.5 × r + 8`。预留左右各 12px、半节距错列和组标题高度后取可容纳的最大列数，至少 1 列，末行居中，分段之间留 20px。蜂王与最后一行留 24px 净空。节点放 md 蜂和截短花名，完整名可聚焦读出。同一人多组不重复画，组名在摘要补齐。工作连接绕开标签，默认只强调当前路由或选中关联边。
- **提及**。协调器居中，成员按稳定顺序环排，外围用户、系统用独立符号。节点半径 24，n≥2 时环半径至少 `max(92, 60 / (2 × sin(π/n)))`，n≤1 取 92。双向箭头沿法向反侧弯曲，端点裁至节点外缘，避免穿头像。密集时默认淡化历史边，选择后只强调一跳入边和出边，旁列「来源 → 目标、次数、最近 #seq」可读文本。没有提及显示「尚无提及关系」，不造星形通信。
- **响应与可达性**。窄栏蜂巢增行，提及图过宽切为中央协调器加上下分排节点，折线从行间通过。节点命中区至少 44px，不能无限缩小。超高用图内纵滚，必要时仅图画布局部平移，底部提供等价成员列表，页面不横滚。SVG 有标题、描述和具名节点，Enter/空格选择，Escape 或重复点击清除。成员摘要显示花名、负责组、当前状态、最近收发 #seq 和两项快捷操作「查看成员消息」「查看成员详情」，分别调用 onOpenBoardMember、onSelectMember，参数一律成员 id。回调缺失隐藏相应动作。协调器、用户、系统不出现成员动作。
- **空态**。无组仍按全部成员布局，无成员保留蜂王与说明，无消息保留当前工作布局并显示「尚无消息可回放」。只要有消息，即使无组也可回放。选中成员消失即取消选择。切 Board 查当前窗口该成员全部发言，明确不沿用历史帧截断。

**验收样例**。首条 #41 协调器提及 A、B，#43 A 提及协调器，#44 系统无提及，时间偏移 0、2、7 秒。应得 M=3、T=7，起点 #41 两条蓝边，下一步直接 #43，A 反向蓝边、B 尚待回应，#44 无蓝边。回退 #41 不得泄露 #43 内容。另测 all、重名、已终止、空 owner、多组、同秒和时间倒序、500 条滑窗淘汰、双向路径、离开清计时、每档倍速与实时追加。比较相同输入的深相等结果，冻结输入验证纯度。

## 8. 波次 5B 并行拆包与文件所有权

### 8.1 唯一写入者

以下路径以 `apps/web/src/` 为根，S 表示 `components/swarm/`。白名单以外全部只读。两个包各在分配的隔离工作树施工，协调器单点串行合流，双方不得写对方文件、占位模块、共享测试夹具或额外样式文件。

| 包                              | 独占文件                                                                                                                                                                                                                                                                                                                                                       | 对外责任                                                                                                                                                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1 视觉、入口、三页、宿主与翻译 | `components/ChatView.tsx`、`components/chat/MessagesTimeline.tsx`、S 下 `SwarmIcons.tsx`、`SwarmChatEntry.tsx`、`loadSwarmChatEntry.ts`、`entry.tsx`、`state.ts`、`viewState.ts`、`copy.ts`、`SwarmPanel.tsx`、`SwarmOverview.tsx`、`SwarmBoard.tsx`、`SwarmRoster.tsx`、`SwarmPanel.browser.test.tsx`、`index.ts`，以及 `i18n/translations/*.json` 原有 11 份 | 经 Coordinator 批准，B1 独占 `state.ts`，负责共享入口汇总 `swarmEntrySummary`、来源会话绑定与失步即时发布状态机。独占图标、所有入口、graph 分区和宿主 props 接线、翻译合并。index 保留默认面板与 SwarmTabBadge，若无需变化不动 |
| B2 布局与回放                   | 仅 S 下新增 `graphLayout.ts`、`SwarmGraph.tsx`、`graphLayout.test.ts`、`SwarmGraph.browser.test.tsx`                                                                                                                                                                                                                                                           | 纯函数、具名 Graph 组件和两套测试。禁止写 index、Panel、图标、copy、翻译、viewState 或其他文件                                                                                                                                 |

### 8.2 冻结接口

B1 拥有 Panel 调用契约，B2 在 SwarmGraph.tsx 落唯一导出声明，B1 直接从 `./SwarmGraph` 具名导入，不重复声明类型。B1 控制挂载和跨页状态，B2 不导入 Panel、entry、viewState、hooks 或 state，不发 RPC。类型签名如下，实际源码实现函数体。

```ts
import type { SwarmMember, SwarmSnapshot } from "@t3tools/contracts";
import type { ReactElement } from "react";

export interface SwarmGraphProps {
  readonly snapshot: SwarmSnapshot;
  readonly online?: boolean;
  readonly onSelectMember?: (memberId: SwarmMember["id"]) => void;
  readonly onOpenBoardMember?: (memberId: SwarmMember["id"]) => void;
}
export declare function SwarmGraph(props: SwarmGraphProps): ReactElement;
```

B1 传入 SwarmWorkspace 的 current、表示快照可用的 online 以及第 4 章两个回调。仅测试省略 online 时默认 true。切换到其他宿主面板必须卸载 Graph。B1 独占 `SwarmIcons.tsx`，B2 仅从 `./SwarmIcons` 具名导入。SVG 根透传 x/y 方便图内定位，公共图标兼容宿主 className、size 和 ref。

```ts
import type { SwarmMember, SwarmMemberStatus } from "@t3tools/contracts";
import type { ComponentPropsWithRef, ReactElement } from "react";

type SvgProps = ComponentPropsWithRef<"svg">;
export type BeeIconProps = Omit<SvgProps, "size" | "children"> & {
  readonly size?: "sm" | "md" | "lg";
};
export type MemberBeeIconProps = BeeIconProps & {
  readonly name: string;
  readonly preset: SwarmMember["preset"];
  readonly status?: SwarmMemberStatus;
};
export declare function SwarmIcon(props: SvgProps & { size?: number | string }): ReactElement;
export declare function CoordinatorBeeIcon(props: BeeIconProps): ReactElement;
export declare function MemberBeeIcon(props: MemberBeeIconProps): ReactElement;
export declare function AllBeesIcon(props: BeeIconProps): ReactElement;
```

preset 为空显式传 null；历史帧省略 status 属性。图标属性禁止覆盖固定 viewBox、shapeRendering 和内部图形。entry 重新导出同一 SwarmIcon。Graph 只消费 B1 图标与上述回调，不要求对方在 barrel 追加导出。

### 8.3 并行与集成次序

1. **B1 先交图标接口及真实实现**。协调器先把单独的 SwarmIcons.tsx 纳入双方共同施工基线。此前 B2 可立即独立完成 graphLayout 与纯测试，B1 同时施工入口和三页，暂不导入未存在的 Graph。不得提交临时空组件、声明文件或用类型断言掩盖缺失。
2. **B2 先合四文件**。在已有 B1 图标的基线上直接渲染 SwarmGraph，独立测试调用真实图标和回调探针。B2 在组件内直接写可提取的 GT 源文案，通过交付说明给 B1 传递新增英语原句、变量、复数及中文语义。覆盖播放、暂停、起点、前后步、实时、倍速、位置、窗口、图例、摘要、两种视图、两个跳转、空态和读屏名。B2 不生成或修改任何目录文件。
3. **B1 最后接入**。协调器将 B2 成果提供给 B1 后再导入组件并启用第 4 项，B1 独占 Panel 集成测试。两套浏览器测试分别只依赖生产组件和只读夹具，不相互引用。B1 三页可在接线前跑原面板回归，Graph 集成断言在四文件到位后跑。最终差异按文件集合核验交集为空。
4. **翻译收口**。B1 在完整源码上用 Web 的 `vp run i18n:generate` 提取新键，en 使用生成结果。其余 de、es、fr、ja、ko、pl、pt-BR、ru、sv、zh 逐项翻译。沿用已有标签和辅助说明的原始提取方式，旧文案仍有语义用途时保留在对应控件。若旧译名为「总览/消息板」，用带 Swarm 导航上下文的新键表达「概览/看板」，不覆盖旧值。逐文件对比基线前 11,467 个有序键值对和旧文本字节，除末项追加分隔逗号外不得变动。新键集合跨语言一致，保留占位树。若生成器删旧键或重排，先核查旧文案引用并恢复原序，禁止整库重写、伪造引用或静默放宽验收。运行 `vp run i18n:check`。
5. **交付门槛**。从仓库根用 `vp test run` 分别指定 S 对应完整路径的 graphLayout.test.ts、SwarmGraph.browser.test.tsx、SwarmPanel.browser.test.tsx 和既有 state.test.ts。使用 `await using screen = await render(...)`、可控时钟、真实事件或 Promise 屏障，不 sleep。B1 更新旧精确按钮定位但保留原行为断言，特别是 880/1024 宽度与单流峰值。对实际变更路径运行 `vp run check <paths>`，核对格式化后两宿主 numstat、编译零跳过、零持续重绘和 11 份翻译差异。协调器在隔离开发环境以真实 Web 客户端走一遍聊天、打开、筛选、展开、回放、返回、断线与关闭，检查 Electron 同源窗口、远端环境、深浅主题和键盘。原生移动端、设置、快捷键、Provider 适配器、MCP 和计划任务均无新增接口，保留现有 W 与命令面板。按 320/520/880/1024px 记录结果与未验项，证据留在工作树外。
