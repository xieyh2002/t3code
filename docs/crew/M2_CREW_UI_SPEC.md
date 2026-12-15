# M2 独立 Swarm 面板设计与工程规格

> **命名说明（波次 6，`f4025ce932`）**：本文是 M2 合流当时的施工规格，正文中的 `swarm` / `Swarm*` 路径、文件名与符号名均为旧名，未随波次 6 改写，行号与代码清单按本文基线阅读。现行名称为 `crew` / `Crew*`（目录 `apps/web/src/components/crew/`），新旧对照见 [项目开发文档](./PROJECT_DEV.md) §5.6。

适用基线为本工作树 `b197a5671e`。施工对象为 Web 和复用 Web 的 Electron。入口属于已落库的线程，跟随线程所连环境，支持本地、远程、隧道和独立窗口。原生移动端、设置、全局快捷键、桌面 IPC、模型提示词和自动组队均不在此改动内。窄屏 Web 仍需可用。

依据为 [项目决策](PROJECT_DEV.md) 第 2、4、5、7 节、[M1 规格](M1_CREW_SPEC.md) 第 2、3、5、9 节、根目录 AGENTS.md、[Web 规范](../internals/10_web-ui.md) 和[翻译规范](../internals/14_i18n.md)。下文行号指改动前。M1 另以工作树 `t3-18530b30-5c7c3c59f7a77a4e` 的 `packages/contracts/src/swarm/{types,rpc,mcp}.ts` 和服务实现为准，合流后再核对差异。

## 1. 开工条件与交付边界

| 实读结果                                                                              | M2 决策                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WS 共九个方法。只有 MCP 的 SwarmMcpAction 有 add，dispatch 只投递给已有成员           | **完整拉人验收依赖协调者批准补接口**。建议由 M1 维护者增量提供 `swarm.add({swarmId,members:[{name,preset,workspace,task}]}) → {members}`，校验类型、操作权限、调用者、名额及路由，复用 addMembers，登记两张作用域表，不升协议号。建议同时显式公布支持该方法的能力。前端不得先造类型、转发 MCP、给代理暗发指令或自己启动线程。 |
| create 没有 goal、members，overview 才能写目标                                        | 分步提交并明确局部成功。九方法版本可创建、写目标、看板、控停、查看成员。可预览六角色表单，禁用首批勾选和真正的添加，旁边解释原因。未接通前不可把完整组队标为通过。                                                                                                                                                            |
| M1 最新工作副本的 types.ts:166-170 已给 overview.updated 加 swarmId，服务端也按群过滤 | 以带标识的版本联调，双群隔离必测。缺少标识的旧帧不能应用，遇到解码失败进入版本不兼容提示。                                                                                                                                                                                                                                    |
| M1 的 SwarmService.post 拒绝非 active 发帖，resume 只清暂停状态                       | 冻结时保留草稿、禁止发帖，不承诺补投或重置预算。M1 文档关于冻结仍可写板面的描述不用于实现。                                                                                                                                                                                                                                   |
| M1 规格第 2.6 节要求面板上线后收紧顶层 MCP 可见性                                     | 由协调者安排服务端同步切换并验收已初始化线程和成员的可见性。前端不改 MCP 开关。                                                                                                                                                                                                                                               |

## 2. 面板骨架与视觉层次

### 2.1 入口与空间

- 在线程右侧「添加面板」菜单、空白面板快捷列表、命令面板「显示 Swarm」提供同一入口。菜单内快捷字母 W，沿用现有作用域，输入中不拦截。仅服务端线程可开，草稿、非线程页、内嵌侧聊不提供。首次无群亦能进入。重复打开聚焦同一个 `id = kind = "swarm"`。关闭只撤视图，恢复关闭项重新读取，复制引用沿用父线程。
- 标签从左至右为现有关闭槽中的静态 Users 图标、Swarm、内联小号数字徽章。活跃数定义为 **working 人数**，与名额数分开。有效快照显示 0，未知、失权、过期、未建群隐藏数字。读屏提供「工作中人数 {count}」。数字用等宽数字，放在可截断标题外，禁止外凸圆点或占用关闭槽。其他标签激活时仍由可见标签共享订阅。
- 复用宿主最大化及还原控件和 `rightPanel.toggleMaximized`，一键覆盖聊天列，再按恢复原宽。不得另起路由、浮层或整棵面板副本。窄屏用已有 Sheet，宿主隐藏最大化时保持全宽单栏，以宿主关闭操作返回聊天。独立窗口使用宿主窗口和原语的门户容器。
- 按面板实际可用宽度做容器查询。小于 880px 为单栏，顶行 ToggleGroup「总览 / 消息板 / 成员」，初开总览。大于等于 880px 为双栏，左栏 300 至 360px 放总览和成员切换，右栏常驻消息板，分界一条细线。由窄转宽时若选中消息板则左侧恢复上次分区，回窄恢复最近交互分区。共用同一个 Board 实例，用布局切换保持输入、筛选和阅读位置。创建页单列居中，最大宽度 520px。
- 顶栏和发送区固定在各自弹性布局内，列表独立滚动，祖先设 min-h-0、min-w-0。320px 下筛选可换行，标题与路径截断可查全称，消息长词可断，代码块内部横滚。禁止整页横滚和双重滚动条。

### 2.2 视觉规则

沿用主题背景、前景、边框及 muted、info、warning、destructive 语义色。内边距 12px，宽栏 16px，区间 16px，行内 4 至 8px。标题 14px 中等字重，正文 13 至 14px，辅助信息 12px。淡分隔、无渐变和重阴影。分组才用轻边框卡片，消息与成员用平铺行。状态始终配文字，错误有就地解释，焦点环清晰。禁止 Sparkles、外凸状态点、呼吸灯、旋转、闪烁骨架和持续重绘。等待用静态文本。无每秒时钟。

控件取自 `apps/web/src/components/ui/` 的 Button、Badge、Alert、ToggleGroup、Select、Input、Textarea、Label、NumberField、Checkbox、Dialog、AlertDialog、Popover、Tooltip、ScrollArea 等。常规按钮 sm，触控用 sm-touch，次操作 ghost，终止用 destructive-outline，确认终止用 destructive。Badge 用 sm。当前无通用 Progress 和 Tabs 原语，导航用已有 ToggleGroup，进度用带可访问数值的语义进度条，轨道与填充属于分组内容，运行时仅计算填充宽度。布局类给外层，不给原语改外观。

## 3. 四个分区

### 3.1 总览

1. 首行标题可换两行，旁放群状态，下一行预算「已用轮次 {used} / {max}」。分母是 `swarm.budget.maxTurns`，不存在扁平 budgetMaxTurns。宽度钳制到 0 至 100%，达到 80% 警示，耗尽用错误色。异常分母显示未知，不除零。保留实际数值，禁用客户端自行扣费或自动冻结。
2. 冻结提示紧贴标题，单栏切到消息板仍能看到原因。按 haltedReason 映射总轮次、双方互相提及、急停、协调者暂停、用户暂停，空值退回通用暂停。急停用 error，其余 warning。active 可暂停，paused 可恢复。总轮次用尽仍说明恢复不增加预算。stopped、completed 为只读终态，不提供恢复。急停后恢复不复活 killed 成员。
3. 总目标以现有 ChatMarkdown 渲染 goalMarkdown，使用同一环境的资源及链接策略，不开原始 HTML，不把服务器路径当本机 URL。为空显示占位。长目标可折叠。工作分组按服务顺序，卡片显示标题、owner 或未分配、状态和可选 note。进度为 done 数除以 groups.length，显示完成数，空数组只显示空态。todo 灰、in_progress 蓝、blocked 警示、done 成功。无任务百分比字段，不伪造半完成。timeline 有值时末尾折叠展示时间、说明及路径，不自动下载。
4. 无群、加载中、断线、无权、旧服务和加载失败分别渲染。只有 list 成功且没有当前群才进入创建。读取历史时按更新时间从新到旧选择，默认优先 active 或 paused，其次最近终态。终态可返回初始化入口，是否允许重建由服务端裁定。

### 3.2 公共消息板

- 顶行是成员筛选、消息类型筛选、急停或恢复。发送者选项为全部、协调者、用户、系统和花名，历史成员保留。类型为全部、brief、chat、status、system，另有仅自动镜像开关。三者取交集，只过滤当前窗口，不重新订阅。区分暂无消息和无匹配，后者提供清除筛选。
- 一行头信息含身份、时间和类型，下一行正文。优先以 memberId 识别花名，避免名为 user 或 system 的成员被误判。协调者用 info 标签，用户标「用户」，成员显示 @花名，系统用低对比背景及明确文字。autoMirrored 叠加「自动镜像」，不当作类型，不再投递。按服务时间和客户端时间偏好格式化，按 seq 排序。正文按纯文本保留换行，结构化 mentions 才是高亮依据，正文未写出的提及补在行末，不解析任意 HTML。
- 首次定位末尾。距底部不超过 48px 时随新消息跟随，否则保持首个可见消息及偏移，显示「新消息 {count}」按钮。只累计符合筛选的新记录。列表用稳定 id，控制渲染窗口，长列表复用项目虚拟列表方案。M1 首帧最多最近 50 条，首条 seq 大于 1 时标明只显示近期消息，不提供虚假翻页。仅对新增消息作礼貌播报，快照重放不刷屏。
- 底部 Textarea 自适应 2 至 6 行，发送按钮与快捷提示常驻。在词首输入 @ 打开光标附近的候选列表，按前缀筛非 killed 成员、coordinator、all。上下移动，Enter 或 Tab 选中并补空格，Escape 仅关候选。保留焦点，关联 listbox、aria-controls 和 aria-activedescendant。普通 Enter 发送，Shift+Enter 换行，组合输入或键码 229 时不接管。触控可点选和发送。
- 发送前重新按完整词边界解析正文，邮箱、代码片段和已删除的提及不进入数组，中文标点可作边界。未知花名就地提示，去重，all 与具体目标同时出现时只投 all，明确提示含协调者。post 同时发 body 和不含 @ 的 mentions。纯空白、重复提交、无权限、失联及非 active 禁发。以成功回执清除本次草稿，发送中续写的内容保留。失败不自动重发。定向排队或引导放在成员详情，说明会公开发到消息板，只调用一次 dispatch。
- 急停为独立、有文字的危险按钮，单击立即调用不带 memberName 的 kill，不能排在发帖锁后。处理中防连击，失败保持可重试。普通暂停用 stop 的 pause，恢复用 resume。普通冻结若仍有运行中成员仍可急停，已经急停则只留恢复。两处控件共享请求状态，禁止并发相反操作。

### 3.3 成员与详情

行首花名、预设 Badge、右侧文字状态，第二行显示 providerInstanceId、完整 model、options 中的档位，第三行展示工作区和分支。pending 为待启动，working 为工作中，waiting 为等待中，stopped 为已停止且可再唤醒，killed 为已终止且不可再唤醒。分别用 secondary、info、outline、warning、error 徽章。稳定按快照顺序追加，终止成员收在末尾，状态跳变不抢焦点。名额按非 killed 人数 / budget.maxMembers。无成员显示添加入口。

展开行内详情显示 role、turnsUsed、lastActiveAt、workspace、worktreePath 及未截断的模型选项。preset 为空显示自定义。取同环境 childThreadId 对应的线程投影 branch，未知只显示路径或待同步，不从路径猜分支。inherit 显示共享工作区。无子线程时禁用跳转和差异，存在时沿用线程路由和独立窗口规则，在目标线程打开 diff，缺少仓库或权限时禁用差异。返回父线程保留原分区。定向投递明确选择 queue 或 steer，不保证实际立即执行。

终止单人用 AlertDialog 点名确认，固定传 memberName，未选目标时直接拒绝，绝不回退到全员急停。worktree 收到 member_unmerged 时先提供查看差异，用户再次明确确认后才传 `reason:"force"`。当前 M1 对所有 worktree 都要求此确认，不能据此断言实际未合并。终止不删除历史、不承诺清理分支，不提供虚构撤销。

### 3.4 初始化与添加成员

创建页标题「初始化 Swarm」，依次为必填标题、必填总目标 Markdown、总轮次 NumberField（默认 40，整数 1 至 500），可选首批角色默认全空。pairPingPong 和 maxMembers 不发，沿用服务默认 3 和 12。勾选角色展开花名与必填任务，复用添加 Dialog 的字段和校验。主操作显示当前阶段，失败定位到字段或阶段，取消回到原视图。只读空态不展示可提交表单。

提交顺序为 create → 使用返回的 swarm.id 订阅并以 overview 写 goalMarkdown → 有能力且有选择时逐个添加。创建后刷新父线程 list，先保留未完成表单。目标失败只重试写目标，重试前如服务器已有不同目标先展示冲突，禁止静默覆盖。添加部分失败保留已成功成员和剩余任务，重新核对名单后仅重试未完成项。超时结果未知先读取现状，禁止重复创建。双击、切线程、断线均不得把旧结果写到新线程。

添加弹窗单选以下预设，花名默认预设 id，重复时建议附数字，保留用户手改。花名满足 `^[a-z0-9][a-z0-9_-]{0,23}$`，禁用 all、coordinator 和 coordinator- 前缀，连已终止及本批重复名一起检查。只读展示完整路由，默认取 M1 的 SwarmRouterGuard.ts 中 PRESETS 和 defaultWorkspace。

| 预设与标签          | role           | providerInstanceId | model                            | options 的 id=value                          | workspace |
| ------------------- | -------------- | ------------------ | -------------------------------- | -------------------------------------------- | --------- |
| ui-design 视觉设计  | design         | codex              | gpt-6.3-astra                    | reasoningEffort=medium，serviceTier=priority | inherit   |
| frontend 前端实现   | implementation | codex              | gpt-6.2-sol                      | reasoningEffort=high，serviceTier=priority   | worktree  |
| backend 后端实现    | implementation | opencode           | magpie/group/deepseek-v4.1-flash | variant=high                                 | worktree  |
| docs 文档设计       | design         | opencode           | magpie/workbuddy/glm-5.4         | variant=high                                 | inherit   |
| summary 归纳汇总    | research       | opencode           | magpie/workbuddy/minimax-m4      | variant=high                                 | inherit   |
| escalation 疑难升级 | general        | codex              | gpt-6.3-astra                    | reasoningEffort=low，serviceTier=priority    | worktree  |

只提交 preset、明确的 workspace、name 与 task，不混传覆盖预设的 target。显示模型取服务实际返回的 `options: [{id,value}]`，不导入服务器模块。与协调者同实例同模型、已知不可用的提供商或名额不足时说明原因并禁用。没有其他提供商的自动回退，不继承主模型，不以 fastMode 代替 priority。服务端最终裁定。

## 4. 模块、权限和数据流

### 4.1 独立目录

所有新增业务实现、状态、测试都在 `apps/web/src/components/swarm/`。官方文件只接入，不加入新 store 目录。

| 文件                     | 责任                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| index.ts                 | 默认导出 SwarmPanel，具名导出 SwarmTabBadge，供两个 lazy 入口共享动态模块                |
| SwarmPanel.tsx           | 以 ScopedThreadRef 定位环境和父线程，处理读取、权限、空态、分区与宽窄布局                |
| state.ts                 | 模块级查询族、命令、订阅族、纯归并器和按键派生的选择器，不在渲染中建族                   |
| SwarmOverview.tsx        | 目标、预算、分组、时间线与暂停横幅                                                       |
| SwarmBoard.tsx           | 筛选、消息窗口、提及补全、插话及急停                                                     |
| SwarmRoster.tsx          | 名单、详情、跳转、定向投递、终止确认                                                     |
| SwarmCreateView.tsx      | 创建表单、分步进度、局部失败恢复                                                         |
| SwarmAddMemberDialog.tsx | 预设选择、成员字段、路由预览、校验，字段供创建页复用                                     |
| entry.tsx                | 仅允许轻量入口元数据、打开动作、动态导入包装和角标槽，不静态导入 index、state 或业务组件 |

在模块顶层用 React.lazy 动态导入目录，沿用 trackRequiredChunkLoad 和局部 Suspense。标签角标的 fallback 为 null，内容为静态加载文字。无 Swarm 标签时不挂载角标，不加载业务块。禁止经公共桶、命令面板或 ChatView 静态回引业务代码。宿主只传 scoped ref 和可见性，禁止把完整快照传回 ChatView。

### 4.2 注册清单

M1 合入前检查 `packages/contracts/src/index.ts:86`、`packages/contracts/src/rpc.ts:2974`、`packages/contracts/src/clientRpcPermissions.ts:117` 是否已有 Swarm 导出、RPC 组和 CLIENT_GUARDED_RPC_SCOPES 展开。缺失时先合入 M1。读取使用 AuthOrchestrationReadScope，六项写入均用 AuthOrchestrationOperateScope。不能靠前端自行补权限表或 `as any` 通过类型检查。

在 state.ts 从 `@t3tools/contracts` 取 SWARM_WS_METHODS 与契约类型，从 `@t3tools/client-runtime/state/runtime` 取下列三个工厂，从 `~/connection/runtime` 取 connectionAtomRuntime。每个方法独立声明，保留字面量 tag 和类型推导。注册示意如下。

```ts
const list = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:swarm:list",
  tag: SWARM_WS_METHODS.list,
});
const post = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:post",
  tag: SWARM_WS_METHODS.post,
});
const live = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:swarm:subscribe",
  tag: SWARM_WS_METHODS.subscribe,
  idleTtlMs: 0,
  transform: (stream) => stream.pipe(Stream.scan(emptyState, reduceSwarmEvent)),
});
```

emptyState 是等待首帧的显式状态。Stream.scan 在流内逐帧归并，禁止用 React effect 观察最后一帧来拼消息。所有调用外层统一为 `{environmentId,input}`，表内省略前缀 swarm. 和外层。

| 方法      | 工厂   | input                                        | 回执与用途                                                      |
| --------- | ------ | -------------------------------------------- | --------------------------------------------------------------- |
| list      | 查询族 | parentThreadId，可选 projectId               | Swarm 数组，按父线程确认当前群                                  |
| get       | 查询族 | swarmId                                      | SwarmSnapshot，手动刷新、缺口及不确定写入对账，不与首帧并发抢写 |
| create    | 命令   | parentThreadId、title、budget.maxTurns       | SwarmSnapshot，锁定返回 id，刷新 list                           |
| overview  | 命令   | swarmId、goalMarkdown，可选 groups、timeline | SwarmOverview，只传变化字段，勿用空数组抹掉其他字段             |
| post      | 命令   | swarmId、body、mentions                      | message、wakes，投递反馈不等于任务完成                          |
| dispatch  | 命令   | swarmId、memberName、text、mode              | message、delivery，接受 started、queued、steered、restarted     |
| stop      | 命令   | swarmId、action 为 pause 或 resume           | Swarm，更新横幅                                                 |
| kill      | 命令   | swarmId，可选 memberName、reason             | swarm、members，成员按 id 合并，不假定为完整名单                |
| subscribe | 订阅族 | swarmId                                      | SwarmStreamEvent，唯一持续流                                    |

- 查询用 useEnvironmentQuery，先以 `useEnvironmentScope(environmentId, AuthOrchestrationReadScope)` 门控读子树，结合 useEnvironmentScopeDenied 区分权限待定与明确拒绝。每个写入口用 `useAtomValue(post.permissionAtom(environmentId))` 同样读取对应命令权限。创建链分别检查 create、overview 及可选添加权限。点击时以 readEnvironmentScope 复核当前环境，使用 useAtomCommand 调用，处理 Exit 失败和中断，静默取消，不吞业务错误。服务端授权为准。撤销读权限时立即卸载读者、清空敏感展示和草稿。
- 严守 `t3code/no-rpc-permission-bypass`。不取 .client，不导入原始 RPC、根包 `@t3tools/client-runtime` 或私有文件，不自建 WebSocket、Registry 或服务 URL。共享 appAtomRegistry。流不是命令，读方法不混入六项守卫写命令。新增 add 如获准也必须走同一命令工厂与权限表。
- 环境、父线程定位 list，环境、swarmId 定位 live 和 get。标签及面板读取同一族、相同参数和注册表。以实际可见标签或内容为读者，关闭最后读者即释放，覆盖框架默认五分钟闲置期。禁止每行订阅、轮询、重复创建流或手动重连循环。切环境、切父线程、换群重置读取代次，旧异步结果不得回填。分区、草稿、筛选和滚动位置按环境与线程及群在内存隔离，创建前用父线程键，不持久化消息或路径。关闭标签或退出环境释放临时状态。
- snapshot 校验父线程及群 id 后原子替换，记录 nextSeq。swarm.updated 比较 swarm.id 和 updatedAt，member.updated 核对 member.swarmId 后按成员 id 覆盖，overview.updated 核对事件 swarmId 后只接纳较高 revision。message.appended 校验 message.swarmId、id 和 seq，等于 nextSeq 才追加并推进，重复忽略，冲突或跳号合并为一次 get 刷新。刷新期间暂存后续帧，先应用同代快照再重放未覆盖的消息，无法确认顺序则重新取得订阅首帧。写回执和流共用去重逻辑，成员无版本号，以流为准。保持未变部分的引用，角标只选工作人数，消息窗口建议上限 500 条。
- 断线保留同环境最后快照并标过期，禁写。由 followStreamInEnvironment 跟随会话，重连首帧替换，空态也在重连、重新打开、手动刷新后重查 list。当前没有按父线程订阅建群事件，外部创建用刷新发现。旧服务无能力位时只在显式开面板或恢复标签后尝试只读 list。明确未知方法或版本不兼容给静态升级提示，按环境及会话记忆，不反复探测。权限拒绝、网络失败、not_found、not_available 各自处理，禁止把超时误判成未创建。只有九方法时独立降级添加能力。

## 5. 官方文件挂载台账

按需改动的既有业务源文件去重共 **8 个，Web 8 个，client-runtime 0 个**。另有 Web 现存 11 个语言目录文件，若按文件路径计合计 19 个，不含新增独立目录及 M1 前置改动。每处争取 1 至 5 行，按锚点计，RightPanelTabs 有多处接线，不承诺整文件五行。描述、快捷字母、图标与菜单数据复用 entry 的小型工厂，禁止复制两份业务逻辑。

| 序号 | 精确路径                                                  | 行号与改动                                                                                                                                                                                                                        |
| ---- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | apps/web/src/rightPanelStore.ts                           | 24-39 加 kind，97 旁加单例联合成员，332-355 加 singletonSurface 分支。210-216 的 Exclude、764 白名单和 1087 单例打开自动覆盖，不加主动弹出规则                                                                                    |
| 2    | apps/web/src/closedViewStore.ts                           | 64-69 将 swarm 并入 id 等于 kind 的单例校验，允许关闭后恢复                                                                                                                                                                       |
| 3    | apps/web/src/components/chat/useRightPanelActions.ts      | 193-197 邻接增加受 activeThreadRef 保护的 open 动作，389 旁返回稳定处理器                                                                                                                                                         |
| 4    | apps/web/src/components/ChatView.tsx                      | 2837 旁取处理器，4710-4737、4766 旁按 isServerThread 传 onAddSwarm 和角标所需 scoped ref。3879-3885 已传正文所需参数                                                                                                              |
| 5    | apps/web/src/components/RightPanelTabs.tsx                | 192、386 增可选回调，159-160 旁加可选 swarmThreadRef，464-476 空白列表、1432-1443 加号菜单共用 W 项，1996 透传。685-686 标题、789 图标。1089 旁增加可选角标槽，1820 旁只给可见 swarm 标签传懒加载角标，1240-1246 标题 span 后渲染 |
| 6    | apps/web/src/components/chat/RightPanelSurfaceContent.tsx | 15、42-52 懒加载，110-113、266-267 加分支，使用 serverThreadRef、visible 和 scopedThreadKey，局部 Suspense，非服务端不发请求                                                                                                      |
| 7    | apps/web/src/components/CommandPalette.tsx                | 1782-1803 同级新增 action:open-thread-swarm，沿用 scoped threadRef，独立于 hasSubagents，调用同一打开动作                                                                                                                         |
| 8    | apps/web/src/lib/copyThreadReference.ts                   | 197、317-322 显式归入回退分支，不生成未注册的 Swarm 深链                                                                                                                                                                          |

以下均为实读后排除的改动，避免按旧规划扩面。

| 路径                                                                                         | 实读结论                                                                                                                                  |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| apps/web/src/components/chat/ChatRightPanel.tsx                                              | 5-12 继承 RightPanelTabsProps，19-49 两种布局均透传 tabs，不在这里分发内容                                                                |
| apps/web/src/components/sidebar/SidebarThreadRow.tsx                                         | 1565 切换 token.id，1611-1612 是侧栏布局令牌，1313 仅打开关联项目，均非 RightPanelKind 分发                                               |
| apps/web/src/reopenClosedView.ts                                                             | 166-169 默认 panels.open 已覆盖单例                                                                                                       |
| apps/web/src/components/chat/rightPanelSurfacePreload.ts                                     | 31-44 默认返回，不为 Swarm 强制预载                                                                                                       |
| apps/web/src/components/ChatView.tsx                                                         | 1382-1385、3338、3951-3969、4001-4010、4721-4731 已有宽屏、键位及聊天列 inert，无需新增布局状态                                           |
| apps/web/src/rpc/atomRegistry.ts                                                             | 5-9 共享注册表与 Provider，15-31 为变更监听助手，无需追加注册                                                                             |
| apps/web/src/connection/runtime.ts、apps/web/src/state/session.ts                            | 前者 88 导出 connectionAtomRuntime，后者 28、94、105 为权限读取入口                                                                       |
| apps/web/src/state/orchestration.ts、apps/web/src/components/chat/ThreadAutomationsPanel.tsx | 前者 1-15 示范 Web 本地注册，后者 81-93、116-146 示范读权限、命令调用及失败处理                                                           |
| packages/client-runtime/package.json、packages/client-runtime/src/state/runtime.ts           | 前者 416-418 已导出子路径。后者 951-982 共享流与闲置期，1026-1035 查询，1075-1117 订阅与 transform，1119-1207 命令、授权和 permissionAtom |
| packages/client-runtime/src/state/server.ts                                                  | 2218、2569 是定时任务范例，现有泛型工厂已足够，勿把 Swarm 注册进常驻模块                                                                  |

## 6. 编译与国际化红线

- React Compiler 零跳过。禁止 useMemo、useCallback、"use memo"、无钩子的 use 前缀函数、渲染期读写 ref、原地改数组、effect 回填派生状态。事件在处理器执行，切线程用 key，拆分行组件。避免组件和钩子内 try/finally 及 try 中 throw。大组件向外传递处理器沿用 useStableCallback。优先让 Atom 管理订阅，仅外部流确需 effect 才允许，并返回释放函数，前一行写 `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 订阅外部消息流并在卸载时释放`，理由必须对应实际用途。
- 遵守 shadcn/no-restyle、shadcn/no-unknown-classes。只选原语已有 variant 和 size，静态样式用已注册的 Tailwind 类。禁自画同类控件、全局 CSS、静态内联样式和未经注册的类。禁止以禁用 lint 掩盖问题。
- 下表为完整新增文案清单。标识是施工索引，**不作为 JSON 键**。同一行多项按「／」依次对应，每项单独提取。英语为 GT 默认源文案，花括号表示变量。产品名 Swarm、路径、模型、配置值、用户正文和服务端原文原样传递。关闭、最大化、还原沿用宿主已有翻译。所有语言禁止 em dash。
- 直接从 gt-react 导入。JSX 用 T 和 Var，属性与读屏文本用 useGT 模板，常量用 msg 和 useMessages，组件外用 m(msg(...))。模板变量按 `` gt`Working: ${{ count }}` `` 的命名变量语义实现，句子不拼接，涉及单复数用 Plural 或 plural。禁止渲染时调 m，禁止转导 GT 函数。遵守 t3code/no-untranslated-copy。

| 索引                                                          | 简体中文                                                                                 | 英文默认文案                                                                                                                                 |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| tab.name／show／hint                                          | Swarm／显示 Swarm／查看目标、公共消息和成员。                                            | Swarm／Show Swarm／View goals, shared messages, and members.                                                                                 |
| tab.count／sections                                           | 工作中人数 {count}／Swarm 分区                                                           | Working: {count}／Swarm sections                                                                                                             |
| nav.overview／board／roster                                   | 总览／消息板／成员                                                                       | Overview／Board／Members                                                                                                                     |
| common.loading／refresh／retry／cancel／close                 | 正在加载 Swarm…／刷新／重试／取消／关闭                                                  | Loading Swarm…／Refresh／Retry／Cancel／Close                                                                                                |
| common.more／less／unknown／busy                              | 展开／收起／未知／正在处理…                                                              | Expand／Collapse／Unknown／Working…                                                                                                          |
| access.denied／readonly                                       | 无权查看此 Swarm。／只有查看权限。                                                       | You cannot view this Swarm.／You have read-only access.                                                                                      |
| access.old／noAdd                                             | 此服务器不支持当前版本的 Swarm，请升级服务器。／此服务器暂不支持从面板添加成员。         | Update the server to use this version of Swarm.／This server cannot add members from the panel yet.                                          |
| access.offline／failed／uncertain                             | 连接已断开，显示上次同步的内容。／无法加载 Swarm。／操作结果未知，请刷新后核对。         | Disconnected. Showing the last synced data.／Could not load Swarm.／The outcome is unknown. Refresh to check.                                |
| status.active／paused／stopped／completed                     | 进行中／已暂停／已停止／已完成                                                           | Active／Paused／Stopped／Completed                                                                                                           |
| overview.goal／noGoal／groups／noGroups                       | 总目标／尚未填写目标／工作分组／暂无工作分组                                             | Goal／No goal yet／Work groups／No work groups yet                                                                                           |
| overview.progress／budget／timeline／owner                    | 已完成 {done} / {total}／已用轮次 {used} / {max}／时间线／未分配                         | Completed: {done} / {total}／Turns used: {used} / {max}／Timeline／Unassigned                                                                |
| group.todo／in_progress／blocked／done                        | 待开始／进行中／受阻／已完成                                                             | To do／In progress／Blocked／Done                                                                                                            |
| halt.budget_turns／budget_pair                                | 总轮次已用尽，恢复不会增加预算。／双方互相提及已达上限。                                 | Turn budget exhausted. Resuming adds no turns.／The back-and-forth mention limit was reached.                                                |
| halt.emergency_stop／coordinator／user                        | 已急停，待投递任务已取消。／协调者已暂停。／用户已暂停。                                 | Emergency stop activated. Pending deliveries were canceled.／Paused by the coordinator.／Paused by the user.                                 |
| control.pause／resume／emergency／failed                      | 暂停／恢复／急停／无法更改 Swarm 状态。                                                  | Pause／Resume／Emergency stop／Could not change Swarm status.                                                                                |
| board.sender／type／everyone／allTypes                        | 按发送者筛选／按类型筛选／全部发送者／全部类型                                           | Filter by sender／Filter by type／All senders／All types                                                                                     |
| board.coordinator／user／system                               | 协调者／用户／系统                                                                       | Coordinator／User／System                                                                                                                    |
| kind.brief／chat／status／system                              | 简报／对话／状态／系统                                                                   | Brief／Chat／Status／System                                                                                                                  |
| board.mirror／onlyMirror／clear                               | 自动镜像／仅自动镜像／清除筛选                                                           | Auto-mirrored／Auto-mirrored only／Clear filters                                                                                             |
| board.empty／unmatched／recent／new                           | 暂无消息／没有匹配的消息／仅显示近期消息／新消息 {count}                                 | No messages yet／No matching messages／Showing recent messages only／New messages: {count}                                                   |
| board.compose／send／keys／sending                            | 输入消息，用 @ 提及成员／发送／Enter 发送，Shift+Enter 换行／正在发送…                   | Write a message and use @ to mention members／Send／Enter to send, Shift+Enter for a new line／Sending…                                      |
| board.suggestions／all／invalid／failed                       | 提及建议／所有成员及协调者／无法提及 @{name}。／发送失败，草稿已保留。                   | Mention suggestions／All members and the coordinator／Cannot mention @{name}.／Could not send. Your draft was kept.                          |
| roster.count／empty／details／custom                          | 成员名额 {used} / {max}／暂无成员／查看 {name} 的详情／自定义                            | Member slots: {used} / {max}／No members yet／View details for {name}／Custom                                                                |
| member.pending／working／waiting／stopped／killed             | 待启动／工作中／等待中／已停止／已终止                                                   | Pending／Working／Waiting／Stopped／Terminated                                                                                               |
| member.role／model／provider／options                         | 角色／模型／提供商／档位                                                                 | Role／Model／Provider／Model options                                                                                                         |
| member.turns／activity／branch／workspace                     | 已用轮次／最近活跃／分支／工作区                                                         | Turns used／Last active／Branch／Workspace                                                                                                   |
| member.inherit／worktree／sync／fallback                      | 共享工作区／独立工作树／待同步／未能创建独立工作树，当前使用共享工作区。                 | Shared workspace／Separate worktree／Pending sync／Could not create a worktree. Using the shared workspace.                                  |
| member.open／diff／noThread                                   | 打开子线程／查看差异／子线程暂不可用。                                                   | Open child thread／View diff／The child thread is unavailable.                                                                               |
| dispatch.queue／steer／notice                                 | 排队发送／引导当前任务／此消息会公开显示在消息板上。                                     | Queue message／Steer current task／This message will be public on the board.                                                                 |
| delivery.started／queued／steered／restarted                  | 已启动／已排队／已引导／已重新启动                                                       | Started／Queued／Steered／Restarted                                                                                                          |
| member.kill／confirm／warning／force                          | 终止成员／终止 {name}？／终止后无法再次唤醒此成员。／确认强制终止                        | Terminate member／Terminate {name}?／This member cannot be woken again after termination.／Confirm forced termination                        |
| create.init／title／goal／turns／initial                      | 初始化 Swarm／标题／总目标（Markdown）／总轮次预算／首批成员（可选）                     | Initialize Swarm／Title／Goal (Markdown)／Turn budget／Initial members (optional)                                                            |
| create.start／saving／adding／retryGoal／retryMembers         | 正在创建…／正在保存目标…／正在添加成员…／重试保存目标／重试添加剩余成员                  | Creating…／Saving goal…／Adding members…／Retry saving goal／Retry adding remaining members                                                  |
| create.partial／conflict／incomplete                          | Swarm 已创建，目标未保存。／目标已在其他设备更改，请核对。／部分成员未添加，请核对名单。 | Swarm created. The goal was not saved.／The goal changed on another device. Review it first.／Some members were not added. Check the roster. |
| add.open／preset／name／task                                  | 添加成员／角色预设／花名／任务                                                           | Add member／Role preset／Member name／Task                                                                                                   |
| preset.ui-design／frontend／backend                           | 视觉设计／前端实现／后端实现                                                             | Visual design／Frontend implementation／Backend implementation                                                                               |
| preset.docs／summary／escalation                              | 文档设计／归纳汇总／疑难升级                                                             | Documentation／Summarization／Escalation                                                                                                     |
| validation.required／turns／limit                             | 此项必填。／请输入 1 至 500 的整数。／成员名额已满。                                     | This field is required.／Enter an integer from 1 to 500.／The member limit was reached.                                                      |
| validation.name／reserved                                     | 花名限 1 至 24 位，以小写字母或数字开头，可包含下划线和连字符。／此花名已保留。          | Use 1 to 24 lowercase letters, digits, underscores, or hyphens. Start with a letter or digit.／This name is reserved.                        |
| error.invalid_request／not_found／not_coordinator／not_member | 请检查输入。／找不到目标，请刷新。／仅协调者可执行此操作。／你尚未加入此 Swarm。         | Check your input.／Target not found. Refresh the panel.／Only the coordinator can do this.／You are not a member of this Swarm.              |
| error.forbidden_model／invalid_options／name_taken            | 此模型不可用于该角色。／模型档位不符合要求。／花名已被使用。                             | This model cannot be used for this role.／Invalid model options.／This name is taken.                                                        |
| error.budget_exhausted／swarm_halted／member_busy             | 预算已用尽。／Swarm 已暂停或结束。／成员正忙。                                           | Budget exhausted.／Swarm is paused or finished.／The member is busy.                                                                         |
| error.member_unmerged／not_available／generic                 | 请先核对工作树中的改动，再决定是否强制终止。／此操作暂不可用。／操作失败，请重试。       | Review worktree changes before forcing termination.／This action is unavailable.／The action failed. Try again.                              |

在 apps/web 执行 `vp run i18n:generate`，核对 `apps/web/src/i18n/translations/{de,en,es,fr,ja,ko,pl,pt-BR,ru,sv,zh}.json`。生成器只给各语言填英文种子，须手工翻译非英语目录，保留变量树和复数分支，禁止手改 en.json。共享包无新增文案，移动与桌面主进程不应产生差异。若日后新增共享文案，同步在 apps/mobile 生成。最后仓库根执行 `vp run i18n:check`，另查遗漏翻译、占位符和禁用标点，检查通过不代表已翻译。

## 7. 验收与交接

### 7.1 自动化

按 [测试规范](../internals/15_testing.md) 合并高价值场景到独立目录内的 state.test.ts 和 SwarmPanel.browser.test.tsx。浏览器测试用 `await using screen = await render(...)`，从 apps/web/test/render.tsx 引入，真实注册表配可控流和可控完成的命令。等待可观察的界面、请求完成与清理信号，不用 sleep、轮询和只断言函数调用的测试。

- [ ] 同批连发五种帧、重复回执、乱序、断线首帧、旧 revision、缺口一次补取、两环境同线程 id、两群总览交叉，断言列表不丢不重且无串群。标签与内容同时挂载只有一条流，反复切分区、最大化不增订阅，关闭后归零。
- [ ] 空态与读取失败区分。无读权限零查询，只有读权限不可写，撤权后快捷键也不可提交。旧服务器无方法、九方法无添加、完整能力分别覆盖，网络异常不误入创建页。
- [ ] 创建双击只建一次，目标失败和部分成员失败独立恢复，六预设逐项对照服务路由，花名保留字、名额、同主模型拦截。未获 add 契约前仅通过降级用例，完整添加保持待验。
- [ ] 用键盘和触控操作提及，覆盖中文输入法、邮箱、重复目标、@all、已终止成员、删除提及、组合筛选、镜像和发送失败保留续写。上滚不被新消息抢走，尾部跟随。
- [ ] 发帖进行中仍能急停，急停不带花名，终止单人必须带花名，工作树强制确认可取消。验证预算冻结、双方互相提及、手动暂停、恢复、终态禁写。子线程与差异指向正确环境。
- [ ] 在根目录执行 `vp test run apps/web/src/components/swarm`、`vp test run apps/web/src/reactCompilerCoverage.test.ts`，对独立目录及台账八个文件执行 `vp run check <具体路径>`。检查国际化、类型、编译器跳过和未使用导出。只跑相关用例。

### 7.2 真实客户端

由主执行者按 test-t3-app 技能在隔离开发环境走查，禁止连接真实用户数据库。普通交互用 Replay (dev)，真实路由验收使用已配置且获准的预设，模拟结果不得代替跨提供商验证。

- [ ] 从空白快捷列表、加号菜单 W 和命令面板分别进入，关闭、重开、复制引用、还原宽度。验证非线程页无入口，独立窗口弹窗和按键留在所属窗口。
- [ ] 亮暗主题、中文和英文、320px、常规侧栏、880px 临界宽度和宽屏，检查长标题、长路径、长模型名、折行、读屏标签、焦点返回和键盘操作。桌面复用 Web，窄屏 Sheet 可退出。设置和原生移动端无入口变动。
- [ ] 实际创建并保存目标，添加前端和后端两个独立工作树成员，核对真实模型与分支。若服务器降级为 inherit，按实际 workspace 明示警告，写入型成员不算隔离通过。用插话触发提及，观察自动镜像、工作数、冻结、恢复、终止及差异跳转。跨设备从第二客户端更新，验证直连及远程或隧道重连一致。
- [ ] 网络面板核实打开前无业务块和请求，打开后一条订阅，切换及关面板无残留。性能录制核实静止无持续重绘，突发消息不触发整棵 ChatView 重渲染。留存窄宽截图和关键操作短录屏于工作树外，记录实测环境、未验项和阻断原因。
