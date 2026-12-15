# 本机魔改原生迁入施工规格书（W1–W13）

> 状态：✅ W1–W13 全部 13 项已原生合流 `swarm-dev`（批次 A `6b5e9722be`、批次 B `96e1d7df28`、批次 C `f1a4fd8877`）　·　基线：`b197a5671e`（swarm-dev；三个批次均已合流）　·　行号核对日期：2026-12-15（已合流项的实测挂载点：批次 A、B 按 `96e1d7df28`，批次 C 按 `f1a4fd8877`，见 §7）
>
> 本文是 [PROJECT_DEV.md](./PROJECT_DEV.md) §6 台账 W1–W13 的施工规格，供前端与桌面/后端子代理**分批**施工。清单以 §6 为准，本文不新增、不删减魔改项。

## 1. 目标与硬性约束

**目标**：把本机 13 项现网魔改按原生 React/TS 实现迁入源码，停止依赖 `app.asar` 热补丁、`window.__t3ModelCapsuleRegistry`、`CustomEvent`、`patcher/*` 与 `/__t3_ext/`。

**每项魔改必须给出**：精确目标源码路径、官方极薄挂载点（路径 + 行号 + 侵入行数上限 1~5 行）、行为验收、回归测试点。

**硬性约束**

1. 官方文件只做极薄挂载：对既有官方文件的**改动行数**（修改 + 新增）合计不超过 5 行；实现体一律放进新文件。生成的 i18n 翻译文件与 `third-party-licenses.config.json` 的声明式许可登记不计入此限制（见 §9 第 5、6 条）。
2. 行号均为撰写时按当前树实读。批次内前一项的改动会使同一文件的行号偏移，**后续开工时必须用「锚点」列的字符串重新定位**，行号只用于首次核对。
3. 仅桌面端生效的能力（W11–W13）在 Web 端与移动端必须静默降级，不得报错、不得残留 DOM。
4. 新增的用户可见文案一律走 `gt-i18n`（`<T>` / `msg`），并补 `apps/web/src/i18n/translations/*.json`；运行 `vp run i18n:generate` 与 `vp run i18n:check`。
5. 不迁 §6.3 的不迁项（见 §8）。
6. **多端**：W1–W10 属于 `apps/web` 的输入栏与侧栏，本期只在 Web 与桌面端（Electron 内嵌 Web）实现；`apps/mobile` 与 `apps/mobile-nitro` 明确不支持，不移植、不做接口预留。

## 2. 批次划分与依赖

| 批次 | 范围                    | 说明                                                                                                                          |
| :--- | :---------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| A    | W6 + W7 + W8 + W9 + W10 | 纯 Web 端，互不依赖，可并行施工                                                                                               |
| B    | W11 + W12 + W13         | 桌面端（主进程 + preload + contracts）为主，W11/W13 带 Web 端薄挂载                                                           |
| C    | W1–W5                   | 胶囊扩展整体迁入；**必须在 A 的 W6、W7 完成后开工**（共用 `ComposerControlsBar.tsx` 同一挂载点，且 W6 圆环在 C 批次并入胶囊） |

**批次间共用文件**（注意行号偏移）：`apps/web/src/components/chat/ComposerControlsBar.tsx`（W6、W7、W1–W5）、`apps/web/src/components/sidebar/SidebarThreadRow.tsx`（W9、W10）、`apps/web/src/index.css`（W8、W9 可选）。

**施工进度（2026-12-15）**：三个批次均已合流 `swarm-dev`（实测挂载见 §7）。批次 C 已随 `f1a4fd8877` 合流；下文 §6.3 的挂载表为施工前预估，实际落点以 §7 实测表与 §6 开头的合流说明为准。

## 3. 横切规则

### 3.1 React Compiler

- 渲染期保持纯函数：派生放在渲染函数体内，副作用只放事件处理器；不得在渲染期读写 `ref.current`、不得 `setState`。确需与外部系统同步的 effect 必须带 `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <原因>`。
- 禁用 `React.memo` 的手动缓存依赖数组写法（现网补丁为绕过编译器删除了 `t[0]…t[3]` 缓存，原生代码不得沿用）。需要稳定引用时使用 `useStableCallback` / `useEffectEvent`。
- 不得在渲染期创建 `new Map()` / `new Set()` 后作为 `useMemo`/`useCallback` 依赖；要么移入 `useMemo`，要么改为纯计算。

### 3.2 动画与节能

遵守根目录 `AGENTS.md`「不做持续重绘的动画」：

- `requestAnimationFrame` 循环只在**交互期间**（指针拖动、数值过渡）运行，过渡结束或组件隐藏时必须 `cancelAnimationFrame`；静止状态帧率应为 0。
- 页面 `visibilitychange` 为 `hidden`、`prefers-reduced-motion: reduce` 时停用 `<canvas>` 绘制并退化为静态样式。
- 禁用 `setInterval` 轮询；状态变化用订阅或派生值驱动。

### 3.3 i18n

- 魔改里的中文字面量（如「思考强度」「还原」「最大化」「显示窗口」「退出」）一律改为 `msg`/`<T>` 调用，英文源文案 + `zh.json` 译文。
- 现网用字符串替换翻译结果的做法（W10）不得沿用，改为独立的 message key。
- 桌面主进程文案走 `apps/desktop/src/i18n`（`msg` + `gt-i18n`），参考 `DesktopWindow.ts` 中 `msg` 的既有用法。

## 4. 批次 A

> 已合流：`6b5e9722be`。本节各表为施工前预估，实际挂载位置与行数以 §7 实测表为准（主要差异：W6 / W7 经新文件 `ComposerLeadingControls.tsx` 以 `<ComposerLeadingControls {...props} />` 一行挂入；W8 的标记由新文件 `replyRail.ts` 的 `hasReplyRail(row)` 派生；W10 的新函数位于新文件 `timestampFormatCompact.ts`，经 `timestampFormat.ts` 转出）。

### W6　上下文用量圆环 + `t/s` 实时速度表

**现网实现（实读）**

- 来源：`/home/aoko/.t3/projects/t3/t3-model-capsule/extension/context_ring.js`（124 行，未跟踪文件，属工作区当前内容）。`contextMeter`（第 1 行）算占比，`createContextRing`（第 15 行）建 DOM，`createSpeedMeter`（第 102 行）算速度。
- 用量来源：`ChatView` 的 `usage` 经补丁注入的 React Context（`__t3Usage.Provider`）传入；取不到时 `legacyUsage`（第 83 行）沿 Fiber 父链读 `props.usage.contextWindow`。
- 速度样本：`patcher/bridge-snippet.js` 的 `speedSample(data, rows)`（第 268–293 行）。
- 挂载：`model_capsule.js` 第 219–235 行，圆环插在模型选择锚点之前；无 Context 时用 1500ms `setInterval` 兜底（原生实现**不得保留**该轮询）。

**目标文件**

| 类型 | 路径                                                                                                               |
| :--- | :----------------------------------------------------------------------------------------------------------------- |
| 新增 | `apps/web/src/components/chat/contextUsage/contextMeter.ts`（移植 `contextMeter`）                                 |
| 新增 | `apps/web/src/components/chat/contextUsage/speedMeter.ts`（移植 `speedSample` + `createSpeedMeter`，纯函数）       |
| 新增 | `apps/web/src/components/chat/contextUsage/ContextUsageRing.tsx`（原生 SVG 组件）                                  |
| 新增 | `apps/web/src/components/chat/contextUsage/contextUsage.test.ts`（移植 `tests/context_ring.test.mjs` 的 5 个用例） |

**官方挂载点**

| 文件                                                   | 行号 | 锚点                    | 改动                                                                                       | 侵入 |
| :----------------------------------------------------- | :--- | :---------------------- | :----------------------------------------------------------------------------------------- | :--- |
| `apps/web/src/components/chat/ComposerControlsBar.tsx` | 271  | `{composerModelPicker}` | 改为 `{contextUsageRing}{composerModelPicker}`，圆环元素在渲染函数体内用已有作用域变量派生 | 1 行 |

**数据来源（替代 Context 注入与 Fiber 遍历）**

圆环组件通过新增 hook `useContextUsageSample` 订阅仓库状态，取数口径与 `ChatView.tsx` 完全一致：

- 上下文快照：`deriveLatestContextWindowSnapshot`（`packages/client-runtime/src/state/contextWindow.ts:145`），入参口径见 `ChatView.tsx:1806–1810`。
- 当前提供商线程：`ChatView.tsx:710` 的取法。
- 速度样本：`providerTurns` / `runs` / `attempts` 来自编排投影；工具等待区间来自可见轮次条目（`ChatView.tsx:718` 的 `useQuietThreadVisibleTurnItems`）。

**原生实现要点**

- `speedSample` 逻辑逐条保留：
  1. 只统计 `providerThreadId === thread.activeProviderThreadId` 的轮次，跳过已回滚运行（`runs.status === 'rolled_back'`）对应的 attempt。
  2. 取 `startedAt` 最新的轮次；未完成且 `nativeTurnRef.driver !== 'codex'` 时返回 `null`（**非 codex 的运行中轮次不显示速度**）。
  3. 运行中用 `tokenUsage`，完成后用 `turnTokenUsage`。
  4. **扣除工具等待**：类型为 `command_execution`、`tool_call`、`mcp_tool_call`、`dynamic_tool_call`、`approval_request` 的已完成条目，其 `[startedAt, completedAt]` 区间不计入时长；并行工具的重叠区间只扣一次。
  5. 有效时长 `< 250ms` 不显示。
- 圆环：18×18 SVG，轨道 `opacity .28`，弧线 `pathLength=100`、`stroke-dasharray="<百分比> 100"`。颜色：≥90% `#e05252`，≥80% `#d99022`，其余 `#4285ef`。百分比取 `usedPercentage`，缺失时回退 `usedTokens / maxTokens`，并裁剪到 0–100。
- 可访问性：`role="img"`，`aria-label` 与 `title` 同步（文案走 i18n，含「已扣除可识别的工具等待时间」说明）。
- **C 批次并入胶囊**：W1–W5 完成后，把 `ContextUsageRing` 从 `ComposerControlsBar.tsx` 的挂载点移到胶囊触发器内，保持同一组件与同一数据 hook，不重写逻辑。

**行为验收**

- 输入栏模型选择器左侧出现圆环；无用量数据时弧线为空、提示「暂无上下文用量数据」。
- 用量 ≥80%、≥90% 时弧线分别变橙、变红。
- codex 运行中出现 `x.x t/s`；执行耗时命令期间速度不因等待而骤降；结束后显示「整轮平均」。
- 切换会话后立即显示新会话用量，不残留旧值。

**回归测试点**

- 移植 `tests/context_ring.test.mjs` 全部 5 例：缺失统计与占比回退、超限裁剪、切换空会话后清空、跨 Portal 忽略其他模型与已回滚轮次、分段用量去重与重叠工具时间扣除、整轮汇总用量。
- 断言 `legacyUsage`、`setInterval`、`__reactFiber$` 在新代码中不再出现。

---

### W7　权限 / runtime mode 并入输入栏条

**现网实现（实读）**：两处补丁，均落在 `ComposerControlsBar` 对应的压缩代码里。

1. `te=ee||e.permissionsShownInStrip` → `te=g.length>0||ee||e.permissionsShownInStrip`（`g` 为 runtime mode 选项数组）。
2. 左侧簇 `Yf` 在存在 runtime mode 选项时包成 `<div data-t3-permission-slot>`，并在附件按钮后追加一份 `hidden:false` 的 runtime mode 控件。

**目标文件**：仅修改官方文件，不新增文件。

**官方挂载点**

| 文件                                                   | 行号 | 锚点                                                                       | 改动                                                       | 侵入 |
| :----------------------------------------------------- | :--- | :------------------------------------------------------------------------- | :--------------------------------------------------------- | :--- |
| `apps/web/src/components/chat/ComposerControlsBar.tsx` | 146  | `matchesDefault: accessMatchesDefault \|\| props.permissionsShownInStrip,` | 追加 `\|\| compatibleRuntimeModeOptions.length > 0`        | 1 行 |
| `apps/web/src/components/chat/ComposerControlsBar.tsx` | 271  | `{composerModelPicker}`                                                    | 在其前插入内联 runtime mode 控件（与 W6 共用同一行，见下） | 1 行 |

W6 与 W7 共用第 271 行：最终形态为 `{contextUsageRing}{inlineRuntimeMode}{composerModelPicker}`，两行项合计仍只改 1 行。`inlineRuntimeMode` 在渲染函数体内派生，使用 `restingBlockDefs`（第 170–187 行）里的同款组件 `ComposerFooterModeControls`，以及 `handleRuntimeModeChange`、`compatibleRuntimeMode`、`accessDisplay`、`controlSize`。

**原生实现要点**

- 仅当 `compatibleRuntimeModeOptions.length > 0` 时渲染内联控件：`hidden={false}`、`emphasized={!accessMatchesDefault}`、`accessDisplay`、`size` 沿用既有取值。
- 所有权判定变化后，权限入口按 `resolveComposerControlsOwnership` 的既有规则进入溢出菜单，不另写分支。

**行为验收**

- 存在 runtime mode 选项时，输入栏条内始终可见 runtime mode 控件；点击可切换，非默认模式呈强调态。
- 无 runtime mode 选项的提供商，输入栏条与改动前完全一致。
- 权限模式的切换入口仍可用（条内或溢出菜单），行为与 `overflowShowsPermissions` 一致。

**回归测试点**

- `resolveComposerControlsOwnership` 相关既有测试保持通过。
- 新增 1 例断言：有选项时条内渲染两处 mode 控件（内联 + 原块）或按既有折叠规则渲染，且切换回调只触发一次。

---

### W8　连续回复 3px 淡蓝竖线（reply rail v2）

**现网实现（实读）**

- 位置：`app.asar` 内 `apps/server/dist/client/assets/diffRendering-C4XMrGDH.css` 文件末尾（以等长覆盖方式写入，无其他标记），规则为：

```css
/* T3 continuous reply rail */
[data-timeline-root]
  [data-timeline-row-kind]:not(
    [data-message-role="user"],
    [data-timeline-row-kind="assistant-meta"],
    [data-timeline-row-kind="context-compaction"],
    [data-timeline-row-kind="worktree-setup"]
  ) {
  position: relative;
  padding-inline-start: clamp(15px, 3vw, 27px);
  &::before {
    content: "";
    position: absolute;
    inset-block: -1px;
    inset-inline-start: 0;
    width: 3px;
    background: #93b4ff;
    pointer-events: none;
  }
}
```

- 用户另有自定义主题 `live-reply-line`（名称「回复动态蓝线」，存于现网状态库）：对 `[data-message-role="assistant"]`、`[data-timeline-row-kind^="work"]`（排除 `worktree-setup`）、`thinking`、`turn-fold`、`proposed-plan` 设置 `padding-inline-start:clamp(14px,3vw,27px)`，并用 `::before` 在内容列左缘画 3px `#93B4FF` 竖线。**该主题与原生竖线叠加时会出现双重内边距与两条竖线**，必须兼容。

**目标文件**

| 类型 | 路径                                                                                   |
| :--- | :------------------------------------------------------------------------------------- |
| 修改 | `apps/web/src/index.css`（新增一个 `@layer components` 规则块）                        |
| 修改 | `apps/web/src/components/chat/MessagesTimeline.tsx`（仅加 1 个标记属性，用于主题兼容） |

**官方挂载点**

| 文件                                                | 行号                              | 锚点                                | 改动                                                  | 侵入                 |
| :-------------------------------------------------- | :-------------------------------- | :---------------------------------- | :---------------------------------------------------- | :------------------- |
| `apps/web/src/index.css`                            | 1059（`.html-preview-lane` 规则） | `.html-preview-lane {` 之前         | 新增规则块（独立的 CSS 段，不改既有规则）             | 0 行修改，纯新增 CSS |
| `apps/web/src/components/chat/MessagesTimeline.tsx` | 2009                              | `data-timeline-row-kind={row.kind}` | 追加 `data-t3-reply-rail={railKind ? "" : undefined}` | 1 行                 |

`railKind` 在渲染函数体内由 `row.kind` 与 `row.message?.role` 纯派生，命中集合与现网选择器一致：存在 `data-timeline-row-kind` 且**不是** `user` 消息、`assistant-meta`、`context-compaction`、`worktree-setup`。

**原生实现要点（干净 CSS）**

- 规则只依赖原生标记 `data-t3-reply-rail`，不再用长串 `:not()` 选择器；竖线用 `::before`，`width:3px`、`background:#93b4ff`、`inset-block:-1px`、`pointer-events:none`，行内边距 `padding-inline-start:clamp(15px,3vw,27px)`。
- **兼容 `live-reply-line` 主题**：主题的 `::before` 用 `inset-inline-start:max(0px,calc((100% - var(--chat-content-max-width,100%) - clamp(14px,3vw,27px))/2))` 定位，内边距下限 14px。原生规则与主题规则命中同一元素时，`padding-inline-start` 与 `::before` 都按层叠合并为**一个**值，不会出现双重内边距或两条竖线；差异只在内边距下限（14px 与 15px）与宽屏下竖线横向定位公式。为避免与用户主题争抢，原生规则**不加 `!important`**，让运行时注入的主题样式按层叠自然胜出。
- 不使用嵌套 `&` 写法以外的预处理语法；`index.css` 已由 Tailwind v4 处理，嵌套可直接使用。

**行为验收**

- 助手消息、工作日志、思考中、轮次折叠、计划提案等行的左侧出现连续的 3px 淡蓝竖线，相邻行首尾相接。
- 用户消息、`assistant-meta`、上下文压缩行、worktree 设置行不画线。
- 启用 `live-reply-line` 主题时：行内边距只增加一次，竖线只有一条，视觉与主题单独启用时一致（3px `#93B4FF`）。

**回归测试点**

- `MessagesTimeline.browser.test.tsx` 中按 `[data-timeline-row-kind="work"]`、`"work-toggle"` 取数的用例保持通过（第 1049、1083、1086 行）。
- 新增 1 例：遍历若干行，断言标记只出现在命中集合的行上。

---

### W9　侧栏文件夹行紧凑排版

**现网实现（实读）**：`app.asar` 内 `index.html` 的玻璃窗样式块中：

```css
[data-thread-item] [data-testid="sidebar-row-folder"] {
  padding-inline-start: 1.75rem !important;
  column-gap: 0.3rem !important;
  & span.ml-auto.min-w-8 {
    min-width: 0 !important;
    width: auto !important;
  }
}
```

现网只在 Linux 玻璃窗浅色主题下生效。

**目标文件**：`apps/web/src/components/sidebar/SidebarThreadRow.tsx`。

**官方挂载点**

| 文件 | 行号 | 锚点 | 改动 | 侵入 |
| :--- | | :--- | :--- | :--- |
| `apps/web/src/components/sidebar/SidebarThreadRow.tsx` | 1844 | `outline ? "ps-3" : inFolder && "ps-9",` | 改为 `inFolder ? "ps-7 gap-x-[.3rem]" : outline ? "ps-3" : null` | 1 行 |
| `apps/web/src/components/sidebar/SidebarThreadRow.tsx` | 1901 | `!outline && "min-w-8",` | 改为 `!outline && !inFolder && "min-w-8",` | 1 行 |

**原生实现要点**

- `ps-7` = 1.75rem，`gap-x-[.3rem]` 对应 `column-gap:.3rem`（覆盖同元素上的 `gap-2.5`，需在类名顺序上置于 `gap-2.5` 之后，由 Tailwind 生成顺序保证；若被覆盖则改用 `gap-x-[.3rem]!`）。
- 第 2472 行的时间标签 `span.min-w-8`：文件夹行内改为自然宽度。现网用 `width:auto`，原生通过第 1901 行去掉外层 `min-w-8` 实现，不新增类。

**与现网的差异（需确认）**：原生实现**无条件**生效（非玻璃窗、深色主题同样紧凑）。台账未要求限定主题，按无条件实现；若需保留现网的限定范围，改为在 `html[data-t3glass]` 下才生效。

**行为验收**

- 文件夹内行的左侧缩进由 36px 变为 28px，列间距变小，时间标签紧贴标题列、不再占 32px 最小宽度。
- 顶层行、大纲行宽度与间距不变。

**回归测试点**

- `SidebarThreadRow` 既有测试通过；新增 1 例断言文件夹行类名含 `ps-7`、不含 `min-w-8`（外层容器）。

---

### W10　中文相对时间缩写

**现网实现（实读）**：`app.asar` 内 `main-C8BplcH2.js` 中 `RelativeTimeLabel` 组件被改为：

```js
mO(...)?.replace(/\s*分钟/,"m").replace(/\s*小时/,"h").replace(/\s*天/,"d")
```

即对翻译结果做字符串替换，并删除了编译器缓存依赖。

**目标文件**

| 类型 | 路径                                                                  |
| :--- | :-------------------------------------------------------------------- |
| 修改 | `apps/web/src/timestampFormat.ts`（追加 1 个导出函数）                |
| 修改 | `apps/web/src/components/sidebar/SidebarThreadRow.tsx`（改 1 行调用） |
| 修改 | `apps/web/src/i18n/translations/zh.json`（新增 3 个 key 的译文）      |

**官方挂载点**

| 文件                                                   | 行号                             | 锚点                                                                                           | 改动                                 | 侵入         |
| :----------------------------------------------------- | :------------------------------- | :--------------------------------------------------------------------------------------------- | :----------------------------------- | :----------- |
| `apps/web/src/components/sidebar/SidebarThreadRow.tsx` | 179                              | `return parts.suffix === null \|\| ...` 所在函数体内的 `formatRelativeTime`（第 177 行调用处） | 调用改为 `formatRelativeTimeCompact` | 1 行         |
| `apps/web/src/timestampFormat.ts`                      | 398（`formatRelativeTime` 之后） | `export function formatRelativeTimeLabel(` 之前                                                | 新增 `formatRelativeTimeCompact`     | 新增约 12 行 |

`zh.json` 第 5603–5605 行的「分钟 / 小时 / 天」缩写 key 被时长展示等其他界面共用，**不得直接改它们的译文**。

**原生实现要点**

- 新函数 `formatRelativeTimeCompact(isoDate, nowMs, resolve)` 与 `formatRelativeTime` 结构相同，仅数值标签改用带独立 context 的 message，英文源文案不变：
  - `msg({ context: "minutes, compact" })`${{ count }}m``、`hours, compact`、`days, compact`
  - `zh.json` 译文分别写成 `[["count"], "m"]`、`"h"`、`"d"`；后缀仍用 `72cd46bcad05b934`（「前」）由调用方按原逻辑丢弃。
- `compactSidebarTimeLabel`（第 176–180 行）只取 `parts.value`，因此侧栏显示 `5m`；「刚刚」（`e91952ce5869d80c`）保持不变。
- 渲染期纯计算，无 effect，兼容 React Compiler。

**行为验收**

- 中文界面侧栏：5 分钟前显示 `5m`，3 小时前 `3h`，2 天前 `2d`，1 分钟内「刚刚」。
- 英文界面与其他语言界面显示与改动前一致。
- 聊天标题栏、时长统计等处仍显示「5 分钟」等全称。

**回归测试点**

- `timestampFormat.test.ts` 既有用例通过；新增 1 例：以 zh 解析器断言三档缩写。
- `vp run i18n:check` 通过。

## 5. 批次 B

> 已合流：`96e1d7df28`。本节各表为施工前预估，实际挂载位置与行数以 §7 实测表与 W13 的挂载表为准（主要差异：W11 的 Web 组件挂在 `apps/web/src/AppRoot.tsx`，窗口按钮与玻璃窗逻辑位于新文件 `apps/desktop/src/electron/LinuxGlassWindow.ts`；preload 的桥接方法与 `paste` 监听统一收在新文件 `apps/desktop/src/linuxDesktopPreload.ts`）。

### W11　Linux 玻璃窗类 macOS 红黄绿窗口按钮

**现网实现（实读）**

- 主进程：窗口创建后，对 `options.transparent && webPreferences.webviewTag` 的窗口标记为玻璃窗；在 `DISPLAY` 存在时用 `xprop` 设置 `_KDE_NET_WM_BLUR_BEHIND_REGION`。全局注册一次 IPC：`t3-local:window-state-sync`（同步）与 `t3-local:window-control`（`minimize` / `toggle-maximize` / `close`），两者均校验 `event.senderFrame === event.sender.mainFrame`；窗口的 `maximize`、`unmaximize`、`focus`、`blur`、`enter-full-screen`、`leave-full-screen`、`restore`、`show` 事件通过 `t3-local:window-state` 推送状态。
- preload：暴露 `window.t3WindowControls`（`getInitialState` / `getState` / `minimize` / `toggleMaximize` / `close` / `onStateChange`）。
- Web：`index.html` 内联脚本在 `navigator.windowControlsOverlay?.visible !== true` 时用垫片替换 `navigator.windowControlsOverlay`（标题栏高 52px，右侧预留 100px，全屏隐藏），挂载 `#t3-mac-window-controls`（固定右上、`z-index:2147483640`），并在 `<html>` 上加 `wco` 类，使官方的 `wco:` 变体样式为其让位。按钮为 16×16 SVG，红 `#fe6254`、黄 `#fdc92d`、绿 `#28d33f`，失焦变灰，悬停显示符号。

**启用条件**：仅 Linux 玻璃窗。原生代码里玻璃窗以「桌面设置项」表达（见下）；Web 端以 `navigator.windowControlsOverlay.visible !== true` 作为最终闸门，保证在其他平台与原生标题栏可用时不出现。

**目标文件**

| 类型 | 路径                                                                            |
| :--- | :------------------------------------------------------------------------------ |
| 修改 | `packages/contracts/src/ipc.ts`（`DesktopBridge` 新增窗口控制方法）             |
| 修改 | `apps/desktop/src/ipc/channels.ts`（新增 2 个频道常量）                         |
| 新增 | `apps/desktop/src/ipc/methods/windowControls.ts`（IPC 实现）                    |
| 修改 | `apps/desktop/src/electron/ElectronWindow.ts`（创建后判定玻璃窗并挂接状态推送） |
| 修改 | `apps/desktop/src/preload.ts`（桥接方法）                                       |
| 新增 | `apps/web/src/components/LinuxWindowControls.tsx`（React 组件）                 |
| 修改 | `apps/web/src/appInit.tsx`（挂载组件）                                          |

**官方挂载点**

| 文件                                          | 行号 | 锚点                                                         | 改动                                                                                                | 侵入  |
| :-------------------------------------------- | :--- | :----------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- | :---- |
| `packages/contracts/src/ipc.ts`               | 1251 | `pasteAsText: (threadPopoutName?: string) => Promise<void>;` | 之后新增 `getWindowControlsState` / `windowControl` / `onWindowControlsStateChange` 三个方法签名    | 3 行  |
| `apps/desktop/src/ipc/channels.ts`            | 165  | `export const CHOOSE_CUSTOM_FRONTEND_CHANNEL = ...;`         | 之后新增 2 个常量                                                                                   | 2 行  |
| `apps/desktop/src/electron/ElectronWindow.ts` | 246  | `const window = new Electron.BrowserWindow(options);`        | 之后调用 `bindLinuxWindowControls(window, options)`（新文件导出）                                   | 1 行  |
| `apps/desktop/src/preload.ts`                 | 605  | `} satisfies DesktopBridge);`                                | 在对象末尾新增 3 个桥接方法                                                                         | 3 行  |
| `apps/web/src/appInit.tsx`                    | 289  | `syncDocumentWindowControlsOverlayClass();`                  | 挂载 `<LinuxWindowControls />`（优先放进应用根组件树，侵入不超过 2 行；`appInit.tsx` 仅为备选位置） | ≤2 行 |

**原生实现要点**

- **玻璃窗判定与 `--ozone-platform=x11` 兼容**：现网以 `options.transparent` 判定玻璃窗，并在 `DISPLAY` 存在时追加 `ozone-platform=x11`。原生实现不读取 ozone 开关，只按 `environment.platform === "linux"` 且窗口为玻璃窗判定。本机启动代理 `t3-code-proxy` 追加的 `--ozone-platform=x11` 属 §6.4 外围兼容项，不得被破坏：不得在代码里覆盖或移除该开关，`xprop` 调用保持以 `DISPLAY` 存在为前提。
- 玻璃窗本身（主窗口 `transparent`、`xprop` 模糊、`data-t3glass` 样式）不在 W1–W13 之内，本项**不迁入**。为让「仅玻璃窗启用」可表达，需要一个原生开关：新增桌面设置 `linuxGlassWindow`（布尔，默认 `false`，本期不做设置界面，仅通过 `desktop-settings.json` 配置，做法与 quota 用原生配置实现一致）。主窗口按该开关创建透明窗口时才启用本项。
- IPC：`windowControls.ts` 内用 `ipcMain.handle` 注册；同步状态读取用 `sendSync`。每个处理器都校验 `BrowserWindow.fromWebContents(event.sender)` 非空、未销毁、为玻璃窗，且 `event.senderFrame === event.sender.mainFrame`，否则返回 `{ enabled: false }` / `null`。**不得**用 `globalThis` 去重；IPC 处理器随服务层一次性注册。
- 状态推送：窗口事件变化时经 `webContents.send` 推送 `{ enabled, maximized, focused, fullscreen }`。
- Web 组件 `LinuxWindowControls`：
  - 闸门：`isElectron && isLinuxPlatform && window.desktopBridge?.getWindowControlsState?.().enabled && navigator.windowControlsOverlay?.visible !== true`。任一不满足则返回 `null`，不加类、不改 `navigator`。
  - 不再替换 `navigator.windowControlsOverlay`。为了让官方界面为按钮让位，组件在挂载时给 `<html>` 加 `wco` 类（与官方 `syncDocumentWindowControlsOverlayClass` 的语义一致），并通过内联 CSS 变量覆盖 `--native-titlebar-height`、`--workspace-topbar-height`（52px）、`--workspace-controls-top`（0）、`--workspace-controls-right` 与 `--workspace-native-controls-inset`（100px）；卸载时移除。全屏时按钮隐藏并去掉 `wco` 类。
  - 按钮顺序：关闭（红）、最小化（黄）、最大化/还原（绿）；`aria-label` 走 i18n。`tabIndex={-1}`，可点击区域不进入标题栏拖拽区（`-webkit-app-region: no-drag`）。
  - 动画仅保留 `:active` 的 `transform: scale(.93)` 过渡，无持续重绘。
- 线程弹出窗口（pop-out）不是玻璃窗，IPC 返回 `enabled:false`，不显示按钮。

**行为验收**

- Linux + `linuxGlassWindow=true`：右上出现红黄绿三色按钮；点黄最小化、点绿最大化/还原、点红关闭；最大化后图标切换为「还原」。
- 窗口失焦时按钮变灰，悬停显示符号。
- 全屏时按钮隐藏；退出全屏恢复。
- `--ozone-platform=x11` 启动（经 `t3-code-proxy`）下按钮位置正确，标题栏右侧的官方控件（侧栏开关、面板控件）不被遮挡。
- 非 Linux、Linux 非玻璃窗、线程弹出窗口、Web 浏览器：无按钮、无 `wco` 类、无报错。

**回归测试点**

- `ElectronWindow.test.ts`、`DesktopIpc.test.ts` 既有用例通过。
- 新增：子 frame 发来的 IPC 被拒绝（`enabled:false`）；窗口销毁后调用不抛错。

---

### W12　Linux 系统托盘 + 关闭到托盘

**现网实现（实读）**：主进程在 `process.platform === "linux"` 时用 `prod-resources/icon.png` 缩到 32×32 创建 `Tray`，菜单为「显示窗口 / 退出」，单击托盘显示窗口；`before-quit` 时置退出标记，否则窗口 `close` 事件 `preventDefault()` 并 `hide()`；任何异常打印「无法启用系统托盘」。

**目标文件**

| 类型 | 路径                                                  |
| :--- | :---------------------------------------------------- |
| 新增 | `apps/desktop/src/window/LinuxTray.ts`（Effect 服务） |
| 修改 | `apps/desktop/src/window/DesktopWindow.ts`（挂接）    |

**官方挂载点**

| 文件                                       | 行号 | 锚点                         | 改动                                                     | 侵入 |
| :----------------------------------------- | :--- | :--------------------------- | :------------------------------------------------------- | :--- |
| `apps/desktop/src/window/DesktopWindow.ts` | 1018 | `window.on("close", () => {` | 之前调用 `yield* LinuxTray.attach(window, desktopState)` | 1 行 |

**原生实现要点**

- `LinuxTray.attach` 在 `environment.platform !== "linux"` 时直接返回。图标取 `DesktopAssets` 已有的 `iconPaths`，缩放 32×32；`resize` 或 `Tray` 构造失败时记录日志并返回（优雅降级）。
- **优雅降级**：托盘未建立、或已被销毁时，`close` 事件不拦截，窗口按官方行为关闭；不得出现「窗口隐藏但托盘不存在」。
- 退出判定：优先复用 `desktopState.quitting`；**开工时须核对** `handleBeforeQuit` 是否在销毁窗口之前置位。若未置位，改为在 `LinuxTray` 内监听 `before-quit` 设置退出标记，并在窗口 `closed` 时移除监听。`DesktopLifecycle.ts:284` 的既有流程不改。
- 窗口 `closed` 时销毁托盘；菜单文案走 `apps/desktop/src/i18n`（`msg`）。
- 托盘单击显示窗口：最小化则还原，再 `show()` + `focus()`。

**行为验收**

- Linux 下出现托盘图标；点击标题栏关闭按钮后窗口隐藏、托盘仍在；单击托盘或选「显示窗口」恢复窗口。
- 托盘「退出」与 `Ctrl+Q` 正常退出进程。
- 系统无托盘环境（如某些 Wayland 合成器）下，关闭按钮直接关闭窗口，日志有降级记录，无未捕获异常。
- 非 Linux 平台行为不变。

**回归测试点**

- `DesktopLifecycle.test.ts`、`DesktopWindow.test.ts` 既有用例通过。
- 新增 2 例：托盘创建失败时 `close` 不被拦截；托盘就绪时 `close` 被拦截且窗口隐藏。

---

### W13　Wayland 剪贴板 PNG 粘贴兜底

**现网实现（实读）**

- 主进程：仅 `process.platform === "linux" && process.env.WAYLAND_DISPLAY` 时注册 `t3-local:paste-png`，执行 `/usr/bin/wl-paste --no-newline --type image/png`，`maxBuffer: 52428800`、`timeout: 1800`，校验主 frame。
- preload：捕获阶段监听可信 `paste` 事件，仅当恰有 1 个 `image/png` 文件且目标可编辑时记录一次待读取句柄（`setTimeout` 清理）；通过 `window.t3PasteSnapshot()` 惰性读取一次。
- Web（`ChatView` chunk 开头）：`validPNG` 做 PNG CRC 校验；图片读取失败且 Chromium 提供的字节与原始数据前 4096 字节一致时，用原始字节重建 `File` 重试。

**目标文件**

| 类型 | 路径                                                        |
| :--- | :---------------------------------------------------------- |
| 修改 | `packages/contracts/src/ipc.ts`                             |
| 修改 | `apps/desktop/src/ipc/channels.ts`                          |
| 新增 | `apps/desktop/src/ipc/methods/waylandPaste.ts`              |
| 修改 | `apps/desktop/src/preload.ts`（捕获 `paste` 事件）          |
| 新增 | `apps/web/src/lib/pngValidate.ts`（CRC 校验）               |
| 新增 | `apps/web/src/lib/waylandPaste.ts`（快照记录、校验与重试）  |
| 修改 | `apps/web/src/components/chat/ChatComposer.tsx`（粘贴入口） |
| 修改 | `apps/web/src/lib/imageCompression.ts`（图片读取重试）      |

**官方挂载点（`96e1d7df28` 实测）**

| 文件 | 行号 | 锚点 | 改动 | 侵入 |
| :--- | | :--- | :--- | :--- |
| `packages/contracts/src/ipc.ts` | 1172 | `getPrimaryPasteEnabled?: () => boolean;` | 之后新增 `readClipboardPngSnapshot?: () => Promise<Uint8Array \| null>`（可选方法） | 1 行 |
| `apps/desktop/src/ipc/channels.ts` | 168 | `CHOOSE_CUSTOM_FRONTEND_CHANNEL` | 之后新增 `READ_CLIPBOARD_PNG_SNAPSHOT_CHANNEL` | 1 行 |
| `apps/desktop/src/ipc/DesktopIpcHandlers.ts` | 4、110 | `yield* installNotificationBadge();` | 引入并调用 `installWaylandPaste()`（实现位于 `apps/desktop/src/ipc/methods/waylandPaste.ts`） | 2 行 |
| `apps/desktop/src/preload.ts` | 15、154、155 | `getPrimaryPasteEnabled: () => primaryPasteEnabled,` | 引入 `linuxDesktopPreload.ts`；以 `...LinuxDesktopPreload.bridge` 与 `...LinuxDesktopPreload.installPasteSnapshotListener(clientPlatform)` 挂入桥接方法及捕获阶段的 `paste` 监听（实现位于新文件 `apps/desktop/src/linuxDesktopPreload.ts`） | 3 行（与 W11 共用） |
| `apps/web/src/components/chat/ChatComposer.tsx` | 169、3729 | `const { files, folders, unreadyImages } = splitTransferredFiles(event.clipboardData);` | 之后调用 `rememberWaylandPasteSnapshot(event, files)`（Web 端无桌面桥时为空操作） | 2 行 |
| `apps/web/src/lib/imageCompression.ts` | 27 | `} from "./imageCompression.worker";` | 之后导入 `compressWithWaylandPngFallback`（别名 `compressPaste`） | 1 行 |
| `apps/web/src/lib/imageCompression.ts` | 665 | `prepareImageForAttachment` 的 `if (!isHeicImageFile(file))` 分支 | 改为 `return compressPaste(file, maxBytes, compressImageToByteLimit);` | 1 行 |

**图片读取重试挂载点（已回填）**：最终落在 `apps/web/src/lib/imageCompression.ts`，不在 `ChatComposer.tsx` 的 `addComposerAttachments` 链路上另找解码函数——非 HEIC 图片统一经 `prepareImageForAttachment` 进入压缩流程，在这一处挂载即可覆盖全部入口。

- `:27`：`import { compressWithWaylandPngFallback as compressPaste } from "./waylandPaste";`
- `:665`：非 HEIC 分支的唯一 1 行逻辑挂载（两处合计 `+2 / −1`）。`compressWithWaylandPngFallback`（`apps/web/src/lib/waylandPaste.ts:72`）先按原流程调用 `compressImageToByteLimit`：结果 `ok` 直接返回（未超限、无需压缩的路径不受影响）；失败时经 `repairPaste` 用 Wayland 快照校验（50MB 上限、PNG CRC 校验、与 Chromium 给出的字节前 4096 字节一致）并沿用原文件名与 `lastModified` 重建真实 `File`，再完整重跑一遍 `compressImageToByteLimit`（超限压缩路径）；没有快照或校验不通过时返回原来的失败结果。HEIC 分支不经过该兜底。

**原生实现要点**

- 主进程 `waylandPaste.ts`：`ipcMain.handle`，校验 `event.senderFrame === event.sender.mainFrame`；`execFile("/usr/bin/wl-paste", ["--no-newline","--type","image/png"], { encoding: "buffer", maxBuffer: 52428800, timeout: 1800 })`；出错或超时返回 `null`，不抛给渲染端。文件不存在（非 wl-clipboard 系统）同样返回 `null`。
- preload：仅 `process.platform === "linux" && process.isMainFrame` 注册；捕获阶段监听 `paste`，条件为 `event.isTrusted`、`clipboardData.files.length === 1`、文件类型 `image/png`、`event.target?.isContentEditable`；句柄只在下一次 `readClipboardPngSnapshot()` 时消费一次，事件循环本轮结束后清空。
- **限制**：Web 侧对快照做 50MB 上限与 1800ms 等待上限（与主进程一致）；超时或超限按「无兜底」处理，走原有失败提示。
- **Web 侧 PNG CRC 校验**（`pngValidate.ts`，移植 `validPNG`）：校验 8 字节签名、逐块 CRC32、`IEND` 必须为最后一块且长度吻合。
- 兜底触发条件与现网一致：Chromium 给出的文件读取失败或非法；原始快照通过 CRC 校验；且两者前 4096 字节一致。满足时用原始字节重建 `File`（沿用原文件名与 `lastModified`）后重试。
- Web 端（浏览器、非 Wayland、移动端）没有 `readClipboardPngSnapshot`，所有入口为空操作。

**行为验收**

- Wayland 下从截图工具复制 PNG 后 `Ctrl+V`：图片正常进入输入栏附件。
- X11（`--ozone-platform=x11`）下粘贴行为与改动前一致，不调用 `wl-paste`。
- 剪贴板为文本、多张图片、非 PNG、或粘贴到不可编辑区域时，不触发 IPC。
- 粘贴损坏的 PNG（CRC 错误且与原始数据不一致）时显示原有「图片无法读取」提示。

**回归测试点**

- 新增 `pngValidate.test.ts`：合法 PNG 通过；截断、CRC 错误、缺 `IEND`、尾部多余字节各自失败。
- 新增：`wl-paste` 超时 / 超过 50MB 返回 `null`。
- `composerAttachmentFiles`、粘贴相关既有测试通过。

## 6. 批次 C：`t3-model-capsule` 迁入（W1–W5）

> ✅ 已合流：`f1a4fd8877`。至此 W1–W13 全量 13 项原生迁入完成。本节各表为施工前预估，实际落点与行数以 §7 实测表为准（主要差异：① 官方挂载点共 5 行而非预估 1 行——`ComposerControlsBar.tsx:9` 的引入、`:255-256` 与 `:269` 的提供商不可用分支、`:272` 的 `<ModelCapsule>`；② `ContextUsageRing.tsx` 未搬入 `capsule/`，仍位于 `apps/web/src/components/chat/contextUsage/`，由 `ModelCapsule.tsx:33` 引入；③ 批次 A 新增的 `ComposerLeadingControls.tsx` 加了可选 prop `hideContextUsageRing`（`:7`、`:38`），供胶囊触发器渲染圆环、避免重复；④ 另新增 `EffortSlider.browser.test.tsx`，`adapter.test.ts` 为 52 例）。

**来源纪律**：源码取 `/home/aoko/.t3/projects/t3/t3-model-capsule/` **工作区当前内容（含未提交改动）**：`extension/model_capsule.js`（924 行）、`adapter.js`（1011 行）、`effort_bar.js`（2055 行）、`effort_upstream.js`（2467 行）、`motion_themes.js`（1718 行）、`styles.js`（540 行）、`provider_icons.js`（191 行）、`context_ring.js`（124 行，未跟踪）。

**不迁**：`entry.js`、`patcher/*`（含 `bridge-snippet.js`，仅 `speedSample` 逻辑已并入 W6）、`tests/patcher.test.mjs`、`/__t3_ext/` 路由。

### 6.1 第三方声明

- 将工作区 `THIRD-PARTY-NOTICES.md` **原样**落盘为 `third-party-licenses/t3-model-capsule-THIRD-PARTY-NOTICES.md`（内容逐字节一致，不改写）。
- 在 `third-party-licenses.config.json` 的 `customNotices` 追加一条：`bundles: ["web", "desktop", "mobile"]`、`license: "MIT"`、`name: "t3-model-capsule (agy-capsule & antigravity-Codex-Claude-effort-slider)"`、`sourceUrl` 指向上游仓库、`copyrights: ["Copyright (c) 2026 月上寒 and agy-capsule contributors"]`，然后运行 `vp run licenses:sync`。
- 合流实况（`f1a4fd8877`）：notice 文件已原样落盘（30 行，与工作区来源逐字节一致，版权声明在文件 `:12`）；`customNotices` 条目落在 `third-party-licenses.config.json:241-247`，字段为 `name` / `bundles` / `license` / `sourceUrl` / `noticeFile`，未单列 `copyrights`（版权声明随 notice 文件携带）。

### 6.2 目标结构（全部为新增文件）

| 新增路径                                                      | 移自                                             | 说明                                                 |
| :------------------------------------------------------------ | :----------------------------------------------- | :--------------------------------------------------- |
| `apps/web/src/components/chat/capsule/adapter.ts`             | `extension/adapter.js`                           | 纯函数，保持无 DOM，`buildCapsuleViewModel` 签名不变 |
| `apps/web/src/components/chat/capsule/ModelCapsule.tsx`       | `extension/model_capsule.js`                     | 胶囊面板（替代 Shadow DOM）                          |
| `apps/web/src/components/chat/capsule/EffortSlider.tsx`       | `effort_bar.js` 的 `mountEffortBar`（第 968 行） | W3                                                   |
| `apps/web/src/components/chat/capsule/OrchestratorSwitch.tsx` | `mountOrchestratorSwitch`（第 1115 行）          | W4                                                   |
| `apps/web/src/components/chat/capsule/SecondaryCapsules.tsx`  | `mountSecondaryCapsules`（第 1939 行）           | W4                                                   |
| `apps/web/src/components/chat/capsule/effortEngine.ts`        | `extension/effort_upstream.js`                   | W3 物理引擎；偏好键 `t3ModelCapsule:effort:v1`       |
| `apps/web/src/components/chat/capsule/motionThemes.ts`        | `extension/motion_themes.js`                     | W5                                                   |
| `apps/web/src/components/chat/capsule/ProviderIcons.tsx`      | `extension/provider_icons.js`                    | W1                                                   |
| `apps/web/src/components/chat/capsule/capsule.css`            | `extension/styles.js`                            | 改为普通类名前缀 CSS，经组件导入                     |
| `apps/web/src/components/chat/capsule/ContextUsageRing.tsx`   | A 批次 W6                                        | 并入胶囊触发器                                       |
| `apps/web/src/components/chat/capsule/adapter.test.ts`        | `tests/adapter.test.mjs`（51 例）                | 全量移植                                             |

### 6.3 官方挂载点

| 文件 | 行号（A 批次后需重新定位） | 锚点 | 改动 | 侵入 |
| :--- | | :--- | :--- | :--- |
| `apps/web/src/components/chat/ComposerControlsBar.tsx` | 271 | `{contextUsageRing}{inlineRuntimeMode}{composerModelPicker}` | 改为 `<ModelCapsule {...capsuleHost}>{contextUsageRing}{inlineRuntimeMode}{composerModelPicker}</ModelCapsule>` | 1 行 |

`capsuleHost` 在渲染函数体内由 `ComposerControlsBar` 已有作用域变量组成，与第 192–250 行传给 `ComposerModelPicker` 的 props 一一对应，不新增 props、不穿透 `ChatComposer`。

### 6.4 用 React props 取代运行时桥

| 现网机制                                                                                      | 原生替代                                                                                                                                                                                                                                                                                                                                                |
| :-------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `window.__t3ModelCapsuleRegistry`（`Map<容器, host>`）+ `t3-model-capsule:sync` `CustomEvent` | `<ModelCapsule>` 的 props（`BridgeHost` 字段原样保留：`instanceEntries`、`modelOptionsByInstance`、`stickyOptionsByModelByProvider`、`activeTraits`、`lockedProvider`、`lockedContinuationGroupKey`、`multipleModelsEnabled`、`showProviderUnavailable`、`disabled`、`selectModel`、`openNativePicker`、`closeNativePicker`、`getModelDisabledReason`） |
| `useSyncExternalStore(__t3Subscribe, __t3Snapshot)` 读粘性选项                                | 仓库状态 store 的选择器 hook                                                                                                                                                                                                                                                                                                                            |
| `__T3TraitsProbe` + `traitsRef` 读 `activeTraits`                                             | 直接传 `traitsInput`（第 157 行已有）派生的 `activeTraits`                                                                                                                                                                                                                                                                                              |
| Shadow DOM + `styles.js` 注入                                                                 | 普通组件 + `capsule.css`（类名统一加 `t3c-` 前缀，避免与官方样式互串）                                                                                                                                                                                                                                                                                  |
| `EFFORT_SETTINGS_EVENT` `CustomEvent`                                                         | 设置控制器的 React 状态 + `localStorage` 键 `t3ModelCapsule:effort:v1`（保留键名以延续用户已有设置）                                                                                                                                                                                                                                                    |
| 沿 Fiber 父链读取用量（`legacyUsage`）                                                        | W6 的 `useContextUsageSample`                                                                                                                                                                                                                                                                                                                           |

### 6.5 各项要点

- **W1 Provider 图标标签页**：图标用内联 SVG 组件。按 Coordinator 的 P2-2 裁决对齐：`ProviderIcons.tsx` 对非空 `label` 展示大写字母标识（`:188` 取 `label` 去首尾空白后的前 2 个字符并转大写，落在 `t3c-tab-monogram`），**仅空 `label` 时回退到原生图标 `NativePickerIcon`**（`:191`）。有内置 SVG 的 `driverKind` 与 `antigravity` / 安全的 `acpRegistry` 图标地址仍优先走各自分支。非空 `label` 的行为与原插件现网 `provider_icons.js` 的 `monogramText` 一致；空 `label` 原插件显示 `?`，原生改为回退原生图标，此即 P2-2 裁决的结论，并由迁入的 `adapter.test.ts`「provider_icons」用例锁定。
- **W2 模型列表 / 旧版折叠**：`fallbackToNative`、`legacyCount` 语义照搬 `buildCapsuleViewModel`；胶囊锚定在原生触发器（`ProviderModelPicker.tsx:381` 的 `data-chat-provider-model-picker`）旁，原生弹层保持可经 `openNativePicker` 打开。
- **W3 思考强度物理滑条**：档位 id 与标签映射沿用 `EFFORT_LEVEL_LABELS`；`prefers-reduced-motion` 或 `html.dark` 判定逻辑保留（`detectIsDark` 改为读 `<html>` 的 `dark` 类）。
- **W4 Orchestrator / 次级胶囊**：`isOrchestratorSlug`、`resolveOrchestratorPair` 原样移植；不可用的编排目标禁用并给出 `getModelDisabledReason` 文案。
- **W5 动效主题**：`<canvas>` 主题（点阵、光栅、星花、星云、流光、液态等）改为**事件驱动**——只在滑条值变化、指针交互、悬停时启动过渡，过渡完成后停止；`prefers-reduced-motion` 下退化为无动画主题；窗口隐藏时停止。不得保留常驻的 `requestAnimationFrame` 循环与 `ces-star` / `ces-energy__sweep` 这类无限循环关键帧。

### 6.6 行为验收

- 输入栏模型触发器：显示提供商图标标签页、当前模型、思考强度滑条；点击打开胶囊面板。
- 切换提供商标签页、选择模型、拖动滑条、切换 Orchestrator 均生效，并与原生选择状态同步。
- 偏好（滑条主题、动画速度等）刷新后保留。
- 新建会话页、提供商不可用、模型被锁定的场景下回退到原生选择器（`fallbackToNative`）。

### 6.7 回归测试点

- `adapter.test.ts` 全部移植并通过：原插件 51 例，返修 P2-3 后为 52 例（新增「通用 Orchestrator 按完整多段后缀反向配对」），现网快照数据一并迁入。
- `ComposerControlsBar`、`ProviderModelPicker`、`composerProviderState` 既有测试通过。
- 断言产物中不再出现 `__t3ModelCapsuleRegistry`、`__t3Capsule`、`__t3_ext`、`data-t3-model-capsule-anchor`。

## 7. 官方文件侵入预估表

> 三个批次均已合流，下表全部为 `git show --numstat` 的**实测值**（批次 A、B 行号为 `96e1d7df28`；批次 C 行号为 `f1a4fd8877`，取自 `git diff -U0 1556306329..f1a4fd8877`，「旧行号」为 `1556306329`、「新行号」为 `f1a4fd8877`）。改动行数按 §1 第 1 条口径计（新增行 + 被修改行，即 numstat 的 `+` 数），`+ / −` 为原始增删行数。生成的 i18n 翻译文件与声明式许可登记不计入（见 §9 第 5、6 条）。

| 批次 | 项        | 官方文件（行号）                                                                                                                                                                                                                                                                                                                                                                                            | 实测侵入                                                                                       |
| :--- | :-------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| A    | W6 + W7   | `apps/web/src/components/chat/ComposerControlsBar.tsx`（`:8`、`:138`、`:148`、`:228`、`:271`）                                                                                                                                                                                                                                                                                                              | 改动 5 行（`+5 / −4`）                                                                         |
| A    | W8        | `apps/web/src/index.css`（`:1058-1061`）；`apps/web/src/components/chat/MessagesTimeline.tsx`（`:1`、`:2011`）                                                                                                                                                                                                                                                                                              | `+4`；`+2`                                                                                     |
| A    | W9        | `apps/web/src/components/sidebar/SidebarThreadRow.tsx`（`:157`、`:1845`、`:1902`）                                                                                                                                                                                                                                                                                                                          | 3 行（与 W10 同文件，合计 `+5 / −4`，改动 5 行）                                               |
| A    | W10       | `apps/web/src/components/sidebar/SidebarThreadRow.tsx`（`:96`、`:178`）；`apps/web/src/timestampFormat.ts`（`:4`、`:399`）；`apps/web/src/timestampFormat.test.ts`（`:4`、`:23-24`）                                                                                                                                                                                                                        | 2 行；`+3`；`+3`                                                                               |
| B    | W11       | `packages/contracts/src/ipc.ts`（`:1169-1171`）；`apps/desktop/src/ipc/channels.ts`（`:166-167`）；`apps/desktop/src/electron/ElectronWindow.ts`（`:23`、`:248`）；`apps/desktop/src/ipc/DesktopIpc.ts`（`:83`、`:161`）；`apps/desktop/src/ipc/DesktopIpcHandlers.ts`（`:3`、`:109`）；`apps/web/src/AppRoot.tsx`（`:5`、`:18`）；`packages/contracts/src/index.ts`（`:15`）                               | 3；2；2；`+2 / −2`；2；2；1                                                                    |
| B    | W12       | `apps/desktop/src/window/DesktopWindow.ts`（`:57`、`:419`、`:525`、`:527`、`:1022`）                                                                                                                                                                                                                                                                                                                        | 5                                                                                              |
| B    | W11 / W12 | `apps/desktop/src/settings/DesktopAppSettings.ts`（`:39`、`:82`、`:111`、`:245`、`:273`）及其 `.test.ts`                                                                                                                                                                                                                                                                                                    | 5；`+2`                                                                                        |
| B    | W13       | `packages/contracts/src/ipc.ts`（`:1172`）；`apps/desktop/src/ipc/channels.ts`（`:168`）；`apps/desktop/src/ipc/DesktopIpcHandlers.ts`（`:4`、`:110`）；`apps/desktop/src/preload.ts`（`:15`、`:154-155`，与 W11 共用）；`apps/web/src/components/chat/ChatComposer.tsx`（`:169`、`:3729`）；`apps/web/src/lib/imageCompression.ts`（`:27`、`:665`）                                                        | 1；1；2；3；2；`+2 / −1`                                                                       |
| C    | W1–W5     | `apps/web/src/components/chat/ComposerControlsBar.tsx`（`:9` 引入；`:255` → `:255-256`；`:268` → `:269`；`:271-272` → `:272`）；批次 A 自有文件 `apps/web/src/components/chat/ComposerLeadingControls.tsx`（`:7`、`:38`，非官方文件）；测试 `apps/web/src/components/chat/ComposerControlsBar.browser.test.tsx`（`:101` 之后 → `:102-118`）；`third-party-licenses.config.json`（`:240` 之后 → `:241-247`） | 官方源码 5 行（`+5 / −5`）；自有文件 2 行（`+2 / −2`）；测试 `+17`；许可登记 `+7 / −0`（豁免） |

**批次 C 逐行说明（`f1a4fd8877`）**：

- `ComposerControlsBar.tsx`（改动 5 行，均 ≤5 行上限）：`:9` 引入由 `ComposerControl` 改为 `./capsule/ModelCapsule` 的 `ModelCapsule` 与 `UnavailableProviderControl`；`:255-256` 提供商不可用分支的 `<ComposerControl>` 换成 `<UnavailableProviderControl leading={<ComposerLeadingControls {...props} />}`，保留设置入口与单个 W6 圆环 / W7 内联权限控件（P1-1）；`:269` 对应的闭合标签；`:272` 原来的 `<ComposerLeadingControls {...props} />` 与 `{composerModelPicker}` 两行收敛为 `<ModelCapsule {...props} traitsInput={traitsInput} nativePicker={composerModelPicker} />` 一行。
- `ComposerLeadingControls.tsx`（批次 A 新增的自有文件，不计入官方侵入）：`:7` 类型加上可选 `hideContextUsageRing?: boolean`；`:38` 按该 prop 决定是否渲染 `contextUsageRing`，胶囊触发器内由 `ModelCapsule.tsx:325` 渲染圆环，避免重复。
- 豁免口径：官方测试文件 `ComposerControlsBar.browser.test.tsx` 为回归用例（新增 1 例，断言提供商不可用时圆环、内联权限按钮各只有 1 个且设置入口可点）；`third-party-licenses.config.json` 为声明式许可登记，按 §9 第 6 条豁免 5 行限制。

实测合计：批次 A 改动 7 个非 i18n 官方文件（`+23 / −8`），批次 B 改动 13 个（`+38 / −2`），批次 C 改动 1 个官方源码文件（`+5 / −5`），**每个文件的改动行数均不超过 5 行**；除表中列出的文件外，其余改动全部落在新增文件、i18n 翻译文件（批次 C：11 个 Web 语言文件各 `+59 / −1`）与获豁免的声明式许可登记（清单见 [PROJECT_DEV.md](./PROJECT_DEV.md) §6.5）。

## 8. 明确不迁项

| 不迁项                                                      | 处理                                                                      |
| :---------------------------------------------------------- | :------------------------------------------------------------------------ |
| quota                                                       | 无代码；用原生 `settings.json` 配置实现                                   |
| reply v1                                                    | 旧版实现，只保留 reply rail v2（W8）                                      |
| guide / align / short / gap / noline / compacttime          | 中间实验态，不迁                                                          |
| `patcher/*`                                                 | 热补丁机制，原生收口后停用                                                |
| `/__t3_ext/`                                                | 同上                                                                      |
| 玻璃窗本体（主窗口透明、`xprop` 模糊、`data-t3glass` 样式） | 不在 W1–W13 清单内，仅作为 W11 的启用条件（见 W11 的 `linuxGlassWindow`） |

## 9. 已拍板决策记录

1. **W11 启用开关（已拍板）**：批准在 `apps/desktop/src/settings/DesktopAppSettings.ts`（侵入 ≤5 行）新增桌面设置 `linuxGlassWindow`（布尔，默认 `false`，同时支持环境变量 `T3CODE_LINUX_GLASS_WINDOW=1` 覆写）；Linux 下开启时主窗口传入 `transparent: true`（在 `DISPLAY` 存在时执行 `xprop` 设置 `_KDE_NET_WM_BLUR_BEHIND_REGION`）并激活 W11 类 macOS 窗口按钮。默认关闭不影响标准桌面窗；玻璃窗专属浅色主题 CSS（`data-t3glass`）保持由用户自定义主题或后续单独迭代提供。
2. **W9 生效范围（已拍板）**：原生实现**无条件生效**（不限定玻璃窗浅色主题、不使用 `!important`），直接使用 Tailwind 类 `ps-7 gap-x-[.3rem]` 并去掉外层 `min-w-8`。
3. **W13 图片读取重试挂载点（已拍板并回填）**：最终挂载在 `apps/web/src/lib/imageCompression.ts:27`（导入）与 `:665`（`prepareImageForAttachment` 非 HEIC 分支的唯一 1 行逻辑挂载），而非规格初稿设想的 `ChatComposer.tsx` 解码函数；详见 §5 W13 的挂载表。
4. **W8 与 `live-reply-line` 主题（已拍板）**：原生规则不加 `!important`，让用户自定义主题按层叠自然胜出；窄屏下 1px（14px 与 15px）内边距差异可接受。
5. **生成的 i18n 翻译文件豁免 5 行限制（已拍板）**：`apps/web/src/i18n/translations/*.json` 与 `apps/desktop/src/i18n/translations/*.json` 由 `vp run i18n:generate` 生成，不计入官方文件 5 行改动上限。要求：不修改任何既有键的译文，只做保持既有键顺序的最小化增量（允许为原末尾键补逗号），并通过 `vp run i18n:check`。
6. **`third-party-licenses.config.json` 声明式许可登记豁免 5 行限制（已拍板）**：批次 C 在 `customNotices` 新增 `t3-model-capsule` 条目（`f1a4fd8877`，`:241-247`，`+7 / −0`），属纯声明式合规元数据登记，不含任何运行时逻辑，与第 5 条 i18n 目录同原则豁免 5 行官方源码上限。该条目已通过 `scripts/lib/third-party-licenses.test.ts` 与 `generateThirdPartyLicenseManifest` 的只读生成校验。豁免仅限 `customNotices` 内追加条目，不得改动既有条目。

## 10. 交付自检

- `vp run check:changed` 通过；`vp run i18n:check` 通过（A 的 W10、B 的 W11/W12、C 的 W1–W5）。
- 第三方来源（批次 C）须同步登记 `third-party-licenses.config.json` 与 `third-party-licenses/` 下的 notice 文件，并通过 `scripts/lib/third-party-licenses.test.ts`。
- 每项的行为验收在真实客户端走查一遍（Web 用 `test-t3-app`；桌面项需在 Linux 桌面端验证）。
- `git status --short` 只包含本批次表格列出的官方文件与新增文件。
