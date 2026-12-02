# AGENTS.md

本文件约束在 `D:\liuliu-minimap` 中工作的 AI 编码代理。默认按本文执行；只有当用户明确指定其他角色、技能或输出方式时，才切换到对应规则。

## 项目定位

`liuliu-minimap` 是 `liuliu` City Walk 项目的原生微信小程序端。

核心体验是：

1. 探索页设置探索点。
2. 生成主题任务。
3. 单人或同行开始漫步。
4. 在记录页完成任务打卡、素材记录和轨迹追踪。
5. 在足迹页回看纪念卡册和成就。

这不是通用地图工具、社区信息流、后台管理系统，也不是营销落地页。所有改动都必须服务“轻松出门、观察城市、留下纪念”这条主线。

## 技术边界

- 这是原生微信小程序项目，主要代码在 `miniprogram/`，页面由 `.wxml`、`.wxss`、`.js`、`.json` 组成。
- 不要把项目改成 React、Vue、uni-app、Taro、Tailwind 或其他框架。
- 不要引入重型 UI 库、动画库、状态管理库或新的构建链。
- 优先使用现有小程序能力：`wxss transition`、`wxss animation`、条件 class、已有组件、现有 `services/` 和 `utils/`。
- 后端同时兼容云开发兜底模式和 Web 后端共用接口模式。不要破坏 `miniprogram/utils/config.js` 控制的后端切换逻辑。
- `cloudfunctions/shared/*-runtime.js` 是共享运行时源文件。修改成就或主题生成共享逻辑后，必须同步对应云函数 runtime。
- 代码继续遵循现有 CommonJS 写法：`require` / `module.exports`。页面使用 `Page({ ... })`，组件使用 `Component({ ... })`。

## 修改前先读

通用前端或体验改动前，至少阅读：

- `README.md`
- `docs/页面结构.md`
- `docs/前端体验优化方案.md`
- 相关页面或组件的 `.wxml`、`.wxss`、`.js`

涉及 AI 主题、RAG、任务生成时，还要阅读：

- `docs/AI主题任务内容全流程说明.md`
- `docs/AI主题任务RAG优化方案.md`（如存在）
- `docs/AI主题任务RAG优化具体实现.md`（如存在）

涉及多人同行时，还要阅读：

- `docs/同行模式MVP-PRD.md`
- `docs/多人模式功能实现说明.md`
- `miniprogram/services/team.js`

涉及 Web 后端接口时，还要阅读：

- `docs/Web后端共用接口接入说明.md`
- `miniprogram/services/api.js`

## 前端改造核心规则

### 产品与流程

- 不要只做视觉换皮。每次 UI 改动都要让用户下一步更清楚、操作更少或状态更明确。
- 不要新增无业务意义的装饰层、营销文案、宣传模块或解释型大段文字。
- 不要为了“代码整洁”改动主流程状态机、接口字段或数据结构，除非用户明确要求并完成回归检查。
- 不要删除或弱化隐私、定位授权、登录、分享、删除确认等关键保护流程。
- 用户可见错误必须说明下一步，例如“请先设置探索点”“可以换个关键词再试”。

### 视觉语言

- 产品视觉应保持温暖、轻量、城市漫步感，不做科技后台、高饱和潮流 App 或通用 AI 风。
- 优先使用现有色板：背景 `#f5f2ed` / `#f4efe6`，卡片 `#fffdf8`，浅底块 `#faf4ea` / `#efe7da`，主文字 `#241f19`，次级文字 `#746b5f`，弱提示 `#9a9082`，主行动 `#626247` / `#3f402f`，风险 `#a55449`。
- 优先复用 `miniprogram/app.wxss` 中的 `.page-shell`、`.section-title`、`.section-subtitle`、`.primary-btn`、`.secondary-btn`、`.ghost-btn`、`.danger-btn`、`.pill`、`.meta-pill`。
- 不要使用大面积紫色、蓝紫渐变、霓虹、玻璃拟态、黑色重阴影、随机 emoji 或无来源图标。
- 页面可以有卡片，但不要卡片套卡片，也不要把每个区块都做成漂浮卡片。

### 按钮、间距与适配

- 每个可视区域原则上只保留一个最强主按钮。生成、开始、保存、创建房间、完成等主行动应复用同一套视觉规则。
- 次级按钮、幽灵按钮、危险按钮、状态 pill、选择 chip 必须有清楚区分，不要同色同重表达不同风险。
- 横向按钮组使用 `display: flex`，子项使用 `flex: 1; min-width: 0;`，间距由父级控制。
- `button[disabled]`、loading、active 状态要单独处理，按钮尺寸不能因为文案变化而跳动。
- 页面外边距、大区块、卡片内边距、按钮组间距要保持统一层级，不要用大 margin 或负 margin 修补局部问题。
- 长地点名、长主题、长任务、长昵称、接口返回文本都要按不可信长度处理，避免溢出按钮或卡片。
- 底部 sticky 行动栏必须预留页面底部空间，不能遮住最后一项内容。

### 交互与状态

- 主要点击元素必须有 active 反馈。
- 动画优先使用 `transform` 和 `opacity`，避免用 `top`、`left`、`width`、`height`、`margin` 做高频动画。
- 生成中、保存中、录音中、上传中、错误、空状态都必须有明确反馈和下一步行动。
- 地图、列表、任务展开、媒体操作要优先保证真机顺滑和稳定。

## 页面级约束

### 二期入口 `miniprogram/pages/dongao`（2026-11-19 起，同 AppID 裁剪）

- 小程序只保留东澳岛体验，四 tab 为 探索 `pages/dongao` / 问问遛遛 `pages/chat` / 历史足迹 `pages/history` / 我的 `pages/profile`。
- 上线屏蔽期（`release/launch-1.0` 分支，`utils/config.js` 的 `dongaoChatEnabled: false`）：tabBar 收为三项 探索 / 历史足迹 / 我的，「问问遛遛」入口（tab + 记录页浮标）全部不渲染，`pages/chat` 仍注册但不可达。上传顺序与恢复步骤见 `docs/上线屏蔽AI对话说明.md`。
- `pages/index` 降级为兜底页：`onLoad` 第一件事是 `reLaunch` 到 `pages/dongao/dongao`，只负责接住已经发出去的旧链接；不要在这个页面里加新功能。
- 同行页面（`team-*`）继续注册、`history` 零改动：不要清空同行记录，也不要改 `albumStats` 的统计口径。
- 分享落点统一 `/pages/dongao/dongao`，品牌口径「遛遛东澳」。
- 东澳岛页的规则见 `docs/遛遛东澳二期设计说明.md`；页面结构以那份实现说明为准。

### 探索页 `miniprogram/pages/index`（City Walk 旧版，已冻结）

> 二期起该页只做兜底转运，以下规则仅在回滚到旧入口时参考。

- 保持“两步式”主流程：先设置探索点，再生成主题。
- 未设置探索点时，不允许生成主题或开始漫步。
- 设置探索点方式包括当前定位、地点搜索、附近地点推荐。不要恢复“地图选点 / 确认这里”入口，除非用户明确要求。
- 设定探索点后不要自动跳到第 2 步；用户可以继续改地点。
- 纯粹模式主题选择为单选，生成 1 个任务。
- 进阶模式主题方向支持 1 到 2 个选择，生成 3 个任务。
- 主题方向统一为：形状、色彩、声音、数字、气味。
- “随机”只负责随机挑主题方向，之后仍走单主题生成链路。

### 主题卡 `miniprogram/components/theme-card`

- 主题卡要突出主题、任务和开始行动。
- 任务文本必须真实可执行，避免泛泛而谈。
- 错误、生成中、成功状态要视觉区分。
- 不要向普通用户暴露调试信息，除非已有显式 debug 开关。

### 记录页 `miniprogram/pages/record`

- 首屏要让用户快速知道当前主题、位置 / 轨迹状态、任务进度和保存动作。
- 任务打卡应像“一站一站收集线索”，不要做成表单填报。
- 拍照、录像、录音、文字都是任务素材能力，按钮要稳定、可触达、状态明确。
- 已开始的单人记录遵循“开始即创建记录、保存即结束记录”的状态型链路，不要改回纯本地临时记录。
- 东澳岛漫步（`draft.walkMode === 'dongao'`）才有顶部点位任务条：点位名 + 到点位距离 + 打卡进度；同行与其它漫步不显示，别把这条做成全局组件。
- 到点位距离只在“有轨迹点或定位已开启”时出现；点位坐标读 `walkDraft.spotMeta`，不要用 `draft.latitude/longitude`（定位开始后那是当前位置）。
- 距离阈值（80m 到点 / 5km 偏远 / 15m 节流）只在 `record.js` 顶部定义一份，wxml 只读 `spotDistanceLabel`。
- AI 入口（M3 已落地）是右侧固定浮标「问」→ `components/chat-panel` 的 `entry="mission"` 浮层；只在 `utils/config.js` 的 `dongaoChatEnabled` 为真时渲染，`bottom` 用 `calc(220rpx + env(safe-area-inset-bottom))` 避开底部保存栏。
- 记录页不跳 `pages/chat`：它是 tabBar 页，`navigateTo` 会失败、`switchTab` 会销毁漫步页；对话必须在页内浮层里打开。
- AI 对话只带当前任务与点位名，不写 `walkDraft`、不触发上传、不停止定位；发送完成事件只做 UI 与画像写回。

### 漫步详情页 `miniprogram/pages/walk-detail`

- 打卡卡片复用 `components/checkin-card`，东澳岛漫步由 `utils/dongao-card.buildIslandCardProps(walk)` 注入 `theme='island'`；其它漫步必须保持默认明信片外观。
- 改 `checkin-card` 的默认分支时先跑 `node scripts/verify_dongao_card.js`：脚本用改前生成的调用轨迹 digest 锁死默认外观，非 island 调用点（`team-detail` 等）不能变样。
- island 的 40px 海图带只放坐标 / 浪花 / 灯塔三样；header 已经塞满，不要再往里加元素（贝壳已评估后删除）。
- 卡片生成、保存到相册、分享链路不要改；`cardImagePath` 持久化口径不动。

### 问问遛遛 `miniprogram/pages/chat` 与 `components/chat-panel`

- 双入口共用同一个面板组件：`entry="tab"` 是内联卡片（无遮罩、无关闭），`entry="mission"` 是固定遮罩 + 76vh 底部面板；消息区 / 输入区只有一份 `<template>`，不要写两套。
- 网络只走 `services/chat.js` → `services/api.js` 的 `dongaoChat`（仅云开发分支）；组件里不要直接 `wx.cloud.callFunction`。
- 回复是纯文本，长度分档：普通问题 tab ≤160 字（1–3 句短句）/ 记录页浮层 ≤80 字；**排行程问题**（`kb.detectPlan` 判定）tab ≤300 字、浮层 ≤140 字，走「第一天……；第二天……」的句子、不换行不用列表。唯一真相源是 `kb.js` 的 `resolveReplyLimit(entry)` 与 `resolvePlanLimit(entry)`，不要在组件里另写一套。
- 对话默认走**全量语料模式**：`corpus-full.js`（由 `scripts/build_dongao_chat_corpus.js` 从 `东澳岛/data/corpus/` 生成，别手改）整份进上下文，模型自己挑材料组合；`INTENT_RULES` / `buildContext` 只服务兜底直答与 gap 口径。改语料改源文件后重跑生成脚本并重新部署。回滚开关 `DONGAO_CHAT_FULL_CORPUS=0`。
- 模型主用 `hy3`，备用 `hy4-flash`：hy4-flash 是推理模型（实测先烧约 6800 个推理 token、单次 37–55s），不要把它改回主模型。
- IP 口径：可以自称「遛遛」、用温暖短句，但不写「陪你」「你的朋友」「陪伴 / 陪聊」，不演角色、不用 emoji / 列表；`confidence` 与画像 `signal` 由云函数 `kb.js` 规则产出，不要让模型自由给 JSON。
- 失败要回滚未答上的提问、把文本放回输入框并提示「岛上信号有点弱，再试一次」；限流提示不许出现错误码；按钮尺寸在 sending / disabled 之间不能跳。
- 底部固定「回复由 AI 生成，仅供参考」（类目硬要求）；文案不写陪聊 / 陪伴，避免「拟人化互动」类目。
- 会话只存本地 `dongao_chat_v1`（最近 30 条，上行 ≤8 条）；画像写回走 `utils/dongao-chat.applyReplySignal` → `utils/dongao-profile.applyChatSignal`，不改客群。
- 问答内容的事实纪律与 `dongaoGenerate` 一致：只用语料里的事实，船班 / 票价 / 应急电话 / 厕所位置没采集就不编，给官方渠道或游客服务中心指引。

### 足迹页 `miniprogram/pages/history`

- 足迹页应像“纪念卡册 / 成就”，不要做成管理后台列表。
- 保留“状态 + 记录类型”组合筛选。
- 单人和同行记录要能在卡片上被清楚区分。
- 进行中记录要能继续恢复任务。
- 已结束单人记录支持详情页分享给微信朋友。
- 已结束同行记录的删除只影响当前用户视角，不联动删除其他成员数据。

### 个人页 `miniprogram/pages/profile`（M5 已落地）

- 页面固定 5 块、顺序不变：身份 → 我的画像 → 我的卡册 → 设置 → 关于。不要加第 6 块，也不要在本页再造 AI 对话入口（对话在 tab「问问遛遛」和记录页浮层）。
- 身份块的登录 / 恢复登录 / 注册 / 修改资料 / 退出 / 隐私授权逻辑逐行保留，只换外层容器；登录、退出、恢复登录的文案必须谨慎，不要误导用户。
- 画像只读 `utils/dongao-profile.buildProfileView` 的产物（摘要、4 条条形、更新时间、可删除的对话偏好 chips）；chips 删除走 `removeNeed` → `writeProfile`，问卷写回必须带旧 profile（保留对话 `signals / signalCount`），不改客群。
- 画像本地缓存 `dongao_profile_v1` + 云端 `userProfiles`（云函数 `userProfile`，按 openid 一份、7 天有效）：本地优先，本地没有时从云端恢复；问卷写回 / 重测 / chips 删除都要同步云端（同步失败不影响本地）。服务端 `dongaoGenerate` / `dongaoChat` 在客户端没带画像时按 openid 读一次云端，别在客户端硬塞默认值。
- 页面**不许**直接读写 `dongao_profile_v1` / `dongao_chat_v1` 字面量：画像走 `utils/dongao-profile`（`readProfile / writeProfile / clearProfile`），对话清空走 `utils/dongao-chat` 的 `clearChatHistory`。
- 「清除本地数据」必须 `wx.showModal` 二次确认（title「清除本地数据」，`confirmText`「清除」、`confirmColor` `#a55449`），清本机 `dongao_profile_v1` + `dongao_chat_v1`，并调用 `userProfile` 的 `clear` 同步清云端画像（否则下次启动又会被恢复回来）；文案写明「会清掉本机与云端的画像、本机对话记录，清除后重新进小程序要重新做一次小测。账号资料与历史足迹不会删除。」；不能顺手删账号资料、云端记录、成就或同行数据。
- 成就没有独立列表页入口：卡册只保留「已解锁 N 项成就」数字（登录且拉取成功、`achievementLoaded` 为真才显示，失败/未登录隐藏，不显示 0）和 ghost 级「打开历史足迹」（`wx.switchTab`）。N 的口径以 `listMyAchievements()` 的 `summary.unlockedCount` 为准（`totalCount > 0` 时）；拿不到 summary 或 `totalCount` 为 0 才数 `unlocked === true`，连该字段都没有才按条目总数（`countUnlockedAchievements`）。`pages/history/*` 本轮零改动，成就列表与详情仍从历史足迹页进（已接受偏差）。
- 关于块：版本号空则「开发版」；备案信息行仅在 `utils/config.js` 的 `dongaoBeianNumber` 非空时渲染，**不许写死 / 编造备案号与客服电话**；客服用 `<button open-type="contact">`。
- 问卷复用 `components/questionnaire` 覆盖层：5 道题（前 4 道计分，第 5 道「从哪儿知道东澳岛的」只采集渠道、不参与评分、不留默认值）；`answers` 为空（稍后再说 / 全跳过）视作取消——写 `deferProfile` 的 `deferredAt`，不写默认答案，7 天内不再追问（`shouldAskProfile`）。
- 禁用词：陪聊 / 陪伴 / AI 伴侣；视觉只用现有暖米底色板，无 emoji / 渐变 / 新图标；长昵称与成就文案要截断，状态切换不能造成布局大跳动。

### 同行相关页面

- 主链路是：建房 -> 等待 -> 房主开始 -> 成员提交 -> 房主结束 -> 团队结果。
- 房主和成员权限要明确，不要把房主操作暴露给普通成员。
- 未加入用户只能看基础预览信息，不能暴露成员、贡献和动态流。
- 成员昵称、贡献内容、任务标题都要处理长文本。

## 代码与 WXSS 质量

- 优先在 `services/` 做接口适配，在 `utils/` 做纯工具逻辑，页面层只承担状态编排和视图事件。
- 接口响应必须通过现有 normalize 思路兼容云函数和 Web 后端。
- `setData` 要收敛，避免在高频事件中大量更新大对象。
- 地图、录音、上传、生成等异步流程必须有 `try/catch/finally`，并恢复 loading 状态。
- 不要把测试数据、临时 mock、调试开关默认暴露给线上用户。
- 固定格式 UI 要有稳定尺寸或响应约束，例如地图、任务按钮、媒体缩略图、底部操作栏。
- `flex` 子元素承载长文本时必须设置 `min-width: 0`；固定元素如图标、状态、按钮必须 `flex-shrink: 0`。
- 重复出现 3 次以上的颜色、按钮、卡片、标签样式，应考虑抽到全局或组件基础 class。

## 文档撰写规则

- 文档必须和代码当前状态一致。写说明前先读相关代码，不确定时不要猜字段、接口、文件名或页面行为。
- 不要把计划中的能力写成已经实现。需要表达规划时，明确分成“已实现”“暂不做”“下一步建议”。
- 功能说明文档优先写清楚：功能范围、用户入口、核心流程、关键代码位置、数据 / 接口影响、异常状态、已知限制。
- 方案 / PRD 文档在功能落地后要更新口径：先说明当前已实现哪个方案，再说明推荐下一步，而不是继续保留旧版待选方案的语气。
- 删除过期口径。不要让同一份文档同时出现互相矛盾的新旧描述；历史背景必要时放到“背景”或“变更记录”。
- 文风要直接、自然、可执行。少用空泛词，例如“赋能”“沉淀”“打造闭环”“全面提升”“智能化体验升级”。
- 不要用长句堆概念。优先使用短段落、清晰小标题和列表，让维护者能快速找到结论。
- 说明用户体验时要具体到页面状态和用户动作，不要只写“优化体验”“提升稳定性”。
- 引用代码路径、接口名、字段名、云函数名时必须准确，并使用反引号标记。
- 涉及验证时，写清楚已经验证什么、没有验证什么，以及未验证的原因。
- 面向客户或非技术读者的文档，减少实现细节；面向开发者的文档，保留必要路径、状态和数据结构。

## 验证与输出

如果只是文案或小样式改动：

- 至少检查相关 `.wxml` / `.wxss` 是否存在长文本、按钮宽度、active 状态问题。

如果涉及页面结构、主流程或组件复用：

- 检查探索页、记录页、足迹页三个主页面。
- 检查至少一种空状态、一种 loading 状态、一种错误状态。
- 检查至少三类按钮状态：默认、按压、禁用或 loading。
- 检查窄屏和主流宽度下的按钮、卡片、底部行动区是否正常。

如果涉及接口、生成、记录、上传、同行：

- 分别检查云开发兜底模式和 Web 后端接口模式是否仍有清晰路径。
- 不确定接口字段时，先读 `miniprogram/services/api.js` 和对应 service。

回复或提交内容必须说明：

- 本次改了哪些页面、组件或文档。
- 解决了什么具体问题。
- 是否影响主流程、接口字段、数据结构。
- 已做的验证；无法真机验证时，要明确说明未验证项。

不要只说“优化了 UI”“提升了体验”。

## 微信云开发后台
查看private\云开发接入通用方案.md
