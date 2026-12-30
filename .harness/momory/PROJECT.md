# Flutter Pilot 项目记忆

## 项目边界（2026-12-27，用户决定，优先于下方所有旧条目）

- 插件和 MCP 是能力提供者，只提供能力和配置。安全约束仅限插件/MCP 自身的操作：设备锁、凭证与 VM 令牌保密、不擅自启停用户 App、断线即停、结果未确认不重放、清理自己的注入。
- 宿主 App 可以发生所有真实操作，包括下单。环境、账号、数据和业务范围由宿主项目管理，本项目不判断、不拦截，也不要求宿主作出安全声明。
- 限制类能力可以提供，但必须可选，由宿主手动填写，默认不启用。Agent 不代填，也不因缺少它而拒绝运行。
- 严格 Mock 的出网阻断是该模式的技术语义，予以保留。报告如实说明未覆盖范围，不把功能限制说成业务安全要求。
- 新增约束前先问：它保护的是插件自身的行为，还是在替宿主做业务决定？后者不做。

## Monkey 人工接续与生命周期（2026-12-27）

- 默认仍新建隔离会话并在结束后清理。`manualLogin` 等待用户登录，`holdAfterRun` 保留现场，`existingOnly` 只选择 Monkey 自己创建且正在等待的会话。接续必须匹配 runId、设备和阶段，由用户明确确认。
- 严格隔离会话不接管普通 Debug App、真机或日常浏览器，真实人机验证服务在其中不可达。
- `live: true` 接入用户已运行的 App（含真机），不启动、不重启、不关闭，沿用 App 当前环境和账号。默认等待登录，可用 `manualLogin: false` 关闭。`monkeyLive` 可选，由宿主手填：`denyActions` 排除控件，`allowedHosts` 启用 Dio 拦截，`allowedWrites` 放行写接口。不支持复现、缩减和导出，因为无法恢复原起点。
- 测试入口由补丁生成的宿主使用 `isolatedHost`。严格 Mock 的通道状态从 `network.channels` 推导，不再要求隔离声明。

## Monkey 一句话测试（2026-12-25）

- 自然语言派发默认 `quick_run_monkey`，只读检查用 `plan_quick_monkey`；复用同平台 Profile 或测试启动项的可选 `monkeyDefaults`、已有 Mock 与合适的入口，不写 Profile、Scene 或 Test Case。配置缺项或候选歧义时先检查资源，再询问必要决策。切换 Mock 时不继承绑定到另一场景的起点。
- Flutter 沿用已有严格 Mock 启动项。复用已登记的专用 Android 模拟器或唯一专用 iOS 模拟器。只读检查不启动设备；显式派发可启动这台已存在的设备。Web 复用已登记的静态资源清单，缺少时可一次性传入实际静态路径。
- 无保存验证动作时，Runner 在实际隔离环境做三次一致的健康、可操作起点观测；无法确认时零探索步停止。记录用于 Replay 的指纹；探索范围不能按按钮业务语义限制。默认打开统一终态报告，Agent 根据原 runId 的 `analysis`、实际发现、清理与证据说明未覆盖范围。正式回归仍需要持久的正向起点验证。

## Flutter 业务测试两种请求方式（2026-12-23）

- 宿主用例决定 `mode`，默认 `mock_scene` 保持旧行为，`real_api` 接管已启动的 Flutter Debug App。插件不选择环境、账号、数据或业务范围。真实测试只加载 Scene 操作依赖，临时关闭当前目标 HTTP 和 WS Mock，保留本轮断言所需采集，结束恢复原环境。
- 需要手工登录的已连接用例声明 `requiresLogin: true`，在 setup 前等工作台、侧栏或 Agent 的 `resume_test_run`。确认只对当前 runId 生效一次。登录验证由宿主定义，不根据页面猜测或自动填写凭据。真实业务批次独立选择，保持同一 App 串行执行，取消、失败、断线不自动重放。

## 每个新功能的文档交付要求（2026-12-21）

- 每次新增或调整功能，完工前全面核对并同步更新三处文档，不等发版。仓库侧检查 README、docs 下所有相关指南及示例。MCP 侧检查工具描述、同名 Prompt、任务场景 Prompt、初始化提示、capabilities、overview 和离线指南。宿主侧更新 resources/testing/docs/README.md、相关 example/ 与适用的 resources/memory/init.md，新增随包文件登记到 src/project.ts 的 ensureProjectDocs。
- 说明入口、参数、调用顺序、适用范围、失败处理与升级影响。可执行示例用生产 schema 或编译器验证，回归离线 Prompt 和宿主初始化同步。在 IMPLEMENTATION.md 记录验证与未验收范围。区分随包模板已更新和具体宿主已同步，发布时继续核对 VSIX 与安装内容。

## Monkey 智能探索（2026-12-25）

- Monkey 未指定模式使用 planned。预探索在 Runner 内计入总预算，规划状态经 explorationPlan 持久化。显式 random 正常均匀随机，低收益循环通过已验证导航和恢复脱困。已知外跳只允许在最终阶段派发，无法验证原 App 前台时停止。

- 独立进程使用项目报告目录管理任务。工作台「Monkey 配置」可编辑项目默认值、Profile、接入限制和忽略名单，并提交单次预检或运行。任务和报告由测试中心管理，CLI 和 MCP 共用任务服务。以 Scene v2 作为唯一持久 Mock 和动作来源。配置读取、离线 Prompt、预检不会启动探索。
- `.flutter-pilot/monkey.json` 保存 `monkeyDefaults`、`monkeyProfiles` 和 `monkeyLive`。首次保存或打开文件沿用旧测试启动配置中的对应值，文件存在后这三项以它为准。项目的 `.flutter-pilot/monkey-ignore.json` 继续与旧项目名单、Profile 和单次名单合并。单次参数只用于当前请求。
- 全量探索不按业务按钮语义过滤。Flutter 自启动使用严格 Mock 测试入口，已注册通道握手及 Dart 出网状态不满足时停止。Web 使用独立 Chromium 与默认阻断出网的 Context，仅精确登记的本地静态资源和静态 Mock 履约，无业务 WS 上游。
- 强制只读起点验证。实际操作先记派发，再保存结果。结果待确认不自动重放；显式 Replay 在独立环境验证同一异常签名。临时 ref 不写入持久 Scene，回归草稿不自动导入。HTML 使用 `renderReportPage`。
- 预检以只读方式检查 Flutter 专用模拟器、SDK 和可选私有 Appium。设备生命周期必须显式开启，仅操作确认归属的前台进程。Web 隔离故障在 Context 中保留至清理，不因诊断队列被读取而解除；漏 Mock 触发的 Promise 异常不掩盖环境故障。可见性测试仅用有界面托管 Chromium 的真实标签切换；超时保护独立于探索预算和暂停。

## 严格 Mock 的隔离测试宿主（2026-12-22）

- `launch.isolatedHost` 仅用于显式声明的 `strict_mock` 生成入口。查询、保存与流程图读取不执行宿主准备。独立运行器持有原项目与设备租约后，每批在临时副本复制 `include` 中的 Git 工作文件、按套件应用 `patches`，在 `flutterRoot` 离线解析依赖。仅从副本启动，结束清理副本。Scene、用例、报告与锁留在原项目。不根据文件名自动运行宿主脚本。

## 测试报告统一模板（核心约束）

- 所有新生成的 HTML 测试报告必须通过 `src/testing/debug-report.ts` 的 `renderReportPage` 使用已验收的新版模板。入口只适配数据；一键测试、工作台、测试中心、CLI、MCP、独立看板和 E2E 会话不得自建或回退旧模板。Flutter / Web、单例 / 批次、失败、取消、未执行和清理未确认均适用。
- 有用例的汇总页统一支持检索、状态和耗时筛选、排序、用例导航；详情页按实际证据展示耗时、失败原因、脱敏时间线、日志和截图。保留各入口独有的统计和诊断；未采集的数据不得伪造，重复用例按批次与执行序号定位。
- 新增入口或改版时，回归验证各入口最终生成或自动打开的 HTML，覆盖成功、失败和空结果，不能只验收底层批次页。

## HTTP Mock 请求体匹配（2026-11-25）

- Web 托管 Chromium、Flutter Dio 和 HTTP 代理复用 Scene HTTP 规则。`match.bodyJson` 完全比较已指定顶层字段的 JSON 值和类型，`match.bodyRegex` 对顶层字符串字段做整值正则匹配。两种条件可组合，匹配原始且完整可读的 JSON 对象。登录账号规则按优先级选择，同一路径可配置低优先级失败响应。

## MCP 网络记录查阅与清理（2026-11-25）

- 2026-12-23：Flutter 历史已存在 `ws-history.sqlite3`。IDE 托管 Chromium 新增 `browser-ws-history.sqlite3`，与 Flutter 分库，沿用项目/worktree 隔离及大小、保留天数和条数设置。浏览器归档附带 Context/代次/Page 和连接身份，消息记录内容最多 32 MiB。采集开启后的消息异步保存，落盘失败计入 omitted。独立 Web 批次继续使用报告证据。
- MCP 可用 `history:flutter` 或 `history:browser` 查同项目本地 WS，应用或 Context 无需在线；浏览器还可用旧 target 限定。`get_ws_message` 读单条，`get_ws_messages` 可按 outcome/ruleId 筛；HTTP 列表用 mocked/ruleId 查实际命中。读取既有配置用 `get_network_status`、`list_scenes` 和 `files.scenes`。归档清理需要浏览器历史身份、`domain:ws` 和 `confirm:true`。
- MCP 读取 HTTP 详情用 get_requests 取 ID 后 get_request 返回完整可用请求/响应快照及截断标记；WS 查询 includeBodies:true。读取当前目标下所有服务端推送时省略 connectionId，指定 direction=inbound 并按 total/limit/offset 分页。
- 新增 clear_network_history，只清当前 session/target 项目工作区的 HTTP、WS 或两者记录，必须 confirm:true；proxy 目标不支持 ws/all。清 WS 历史不关闭在线连接，会清消息及已关闭连接元数据，保留在线连接。
- API 目录统计、Mock 规则、Scene、项目配置与其他项目数据保留。HTTP/WS 历史继续存 IDE 私有 storage 并按工作区路径隔离，不写进工作树；无需新增 Git ignore 规则。采集开始前内容无法补录，正文受大小/保留策略限制。

## 侧栏状态与启动入口（2026-11-17）

- 0.0.24 安装包激活失败：esbuild 打进了 jsonc-parser 的 UMD 入口，扩展宿主加载时仍执行 `require("./impl/format")`，`flutterPilot.open` 没有注册。侧栏“打开工作台”因此没有反应。生产打包必须解析到该包的 ESM 入口。
- 活动栏侧栏改为 Webview，在原欢迎内容的位置显示连接/记录状态和项目启动入口。启动只执行 `.flutter-pilot/launch.json` 里已声明的 profile；打开侧栏不自动打开工作台、不额外启动代理或开启 Mock。标题栏快捷按钮仍复用现有命令。
- 本节覆盖下方活动栏入口里“空树视图 / viewsWelcome”的展示方式；不自动打开工作台的约定保留。

## Flutter / Web 统一运行时规划（2026-11-16）

- 采用一个仓库、一个 IDE 插件、默认一个 MCP 服务入口；共享 Scene / Mock / actions / tests / 证据核心，Flutter 与 Web 独立适配，浏览器操作放独立 Worker，依赖显式按需准备。保留现有插件、MCP、项目 UUID 与 Scene v2 身份。
- 规划分支为 `codex/web-flutter-unified-runtime`。最终目标、方案取舍和范围见 [CHANGELOG](../../CHANGELOG.md)。
- 2026-11-17 已实现七阶段，最终证据见 `IMPLEMENTATION.md`。源码为 61 工具、69 Prompts；托管 Chromium/HTML/React/Vue、独立 iOS 模拟器与真实 Codex 客户端已实测。统一运行时曾发布 0.0.23；同日再发布 0.0.24（项目启动入口与浏览器准备修复），发布记录见 IMPLEMENTATION；历史阶段证据保留当时状态，活动 IDE 不自动重载。验收基线 v1 保留，未执行或跳过不能判通过。
- 浏览器使用独立 Worker、显式私有依赖和临时 Profile；target 固定 runtimeId/generation/pageId，同 Context 串行、跨 Context/Flutter 独立。HTTP 采用 CDP Fetch 双阶段以保留 CORS/预检/TLS；WS route 支持文本处理，Service Worker 阻止、cache 关闭，SSR/Flutter Web DOM 不在范围。
- Flutter UI 也可显式 target 固定代次；proxy UI/Scene/Test 与失效目标执行前拒绝。浏览器取消只读等待不污染为未确认写锁；真实输入未确认仍保留 uncertain。测试终态在清理结束后发布；断线报告会话内最多 100 条，旧目标只读查询，不复活运行。

## 当前 Scene 存储约束（2026-11-16）

- 本轮用户方案替代下方历史单文件约束：运行只读 `.flutter-pilot/scenes/index.json` v2 目录库；每 Scene、规则和 action 独立资源，targets.json 共享选择器，正文仅允许所属 bodies/ 普通 UTF-8 文件。
- 激活 ID、派生摘要缓存属于按工作区隔离的 IDE 私有存储。列表分页50/最多200、搜索与健康状态；详情按需加载，普通事件不传定义。执行只装配依赖闭包，测试 setup/主动作/Mock 共用不可变快照。
- 单资源指纹、跨进程项目写锁、事务日志和启动恢复；人工修改冲突保留文件。错误隔离，当前损坏保留最后有效快照并标 stale。
- 旧 scenes.json 仅显式迁移，预检及转换使用生产校验器、正文与展开比对，保留旧文件，拒绝已有目标，新工作区不激活。交换包独立 v2、正文内联，包外依赖一并导出。
- 详见 docs/scene.md。本轮已获用户发布 0.0.22 授权；历史设备验收不替代本轮源码验证。

## 默认发布流程（2026-11-14）

- 用户明确约定：今后在本仓库说“发布一个新版本”，即授权并要求完整完成 **commit、更新插件版本、创建新 tag、push 到远端仓库、安装到 Cursor、同步本机项目和全局共用的 MCP 桥接并核对 VSIX 字节与 initialize 版本**；不只做打包或本地安装，不必再次询问这些步骤。
- 默认发布当前待交付改动，保留工作区内容；先检查远端、当前分支、已发布标签与本地安装版本。沿用补丁递增，版本应高于当前源码、已有标签及本地安装版本；同步 `package.json`、lockfile、README / CHANGELOG 和 VSIX 输出路径，MCP 版本继续共用扩展清单来源。
- 用户约定：每次要求「发版本」或「发小版本」都同时更新宿主随包文档。按本次变更更新 `resources/testing/docs/README.md` 和受影响的 `example/` 示例，补齐入口、配置、适用范围和升级说明。可执行示例用生产 schema 校验。发布前核对 VSIX 含当前手册和示例，安装后验证受信任的宿主项目初始化时会同步到 `.flutter-pilot/docs/`、差异文件直接覆盖且不生成备份、生成文件被 Git 忽略。
- 运行改动范围所需的类型、单元 / 协议、工作台、格式和构建检查，生成本地 VSIX；使用 Cursor CLI `--force` 安装，核对包、源码 / 构建与安装文件一致性及离线 MCP 发现。验证后提交，创建 `v<version>` 附注标签，并常规推送当前发布分支和本次标签；核验远端引用，不强推或覆盖已有标签。
- 沿用本地 VSIX 发布方式；扩展商店发布不属于此默认约定。活动 Cursor 窗口由用户在调试方便时 Reload Window，不自动重载。将当次版本、验证、安装和推送结果记录到 `IMPLEMENTATION.md` 与验收文档；失败时明确未完成步骤，不将历史验收作为本轮结果。
- 本约定覆盖下方历史章节对未来发布授权的限制；历史“仅本地安装”“未提交 / 未推送”仍只描述当时状态。

## 当前发布版本（2026-12-30）

- 0.0.60 增加 Flutter 和 Web Monkey 规划式探索、统一报告和工作台设置。一键测试支持部分用例选择，Flutter 严格 Mock 支持显式声明的隔离宿主。升级无需迁移 Scene 或用例。

- 0.0.59 为 IDE 托管 Chromium 保存本地 WS 历史。当前项目的 MCP 会话可在 App 或浏览器 Context 关闭后查询已保存的 WS，也可按 HTTP/WS Mock 命中筛选。升级无需迁移 Scene 或用例。

- 0.0.58 支持 Flutter 业务用例选择 Mock Scene 或真实 API，以及人工登录后继续。0.0.57 新增侧栏项目刷新图标。0.0.56 支持复制 Viktor 集成提示词和同步宿主指南。0.0.55 新增三通道 get_interactive_elements、临时引用及宿主示例。0.0.54 修复 Flutter 预检、热重启采集和 VM WebSocket 投递。0.0.53 将仓库文档收敛为当前使用入口，宿主手册补充一键测试和 `quick-test.json`。项目只有一个套件时可省略该文件，有两个或更多套件时必须指定 `suites`。0.0.52 新增 VM 接管、按需登录和逐例宿主夹具。Flutter 和 Web 独立批次报告按用例展示执行时间线。失败时可查看失败步骤、断言和已记录的等待诊断，复制脱敏日志。支持按关键词、状态和耗时筛选，分项耗时用独立横条展示。独立严格 Mock 支持按 connectionKey 定向推送，Flutter 报告合并连续相同截图并保留检查点。MCP 使用 recentIssues 记录会话内工具异常，跳过依赖失败项的检查，继续独立任务。Flutter 路由工具和 navigate 动作遵循守卫，严禁秘密参数进入路径。严格 Mock 的 reuse 需 residentReuse 和起点验证。Web 批次支持逐例独立 Context 和最多四路并发。独立回归在 Flutter VM 内等待稳定 Key 并派发点击，离线 UI 可验证起点后复用运行环境，严格 Mock 的常驻模式由宿主能力启用。业务套件支持合批，Flutter scroll 支持 offset 与 pageIndex 两种定位方式。工作台支持业务套件选择与测试计时。显式 Flutter 目标点击、输入和滚动前检查连续帧的控件位置，异步业务结果按具体状态验证。测试定义保存在 .flutter-pilot/tests/，SQLite 缓存可重建。宿主手册与示例同步至 .flutter-pilot/docs/。iOS 独立批次只使用名为 `Flutter Pilot Test` 的专用模拟器。跨 iOS 运行时统计同名设备，包括已关机的设备。请先启动唯一的专用设备，再用完整 UDID 指定它。缺失、重名、不可用或选错设备时停止，不会创建、克隆、抹除或切换模拟器。侧栏普通启动独立于 Scene 初始化，旧配置由用户明确迁移。
- 0.0.33 包含独立 Flutter 运行器、测试中心、截图与证据报告、运行时稳定性修复和工作台响应式布局优化。0.0.31 为 Web 启动器补充项目 Node.js 版本兼容性，0.0.32 修复 Web Scene 工作台错误分流，支持显式选择或创建托管 Page 执行。此前 0.0.30 中，Web 启动项的可选 `mockSceneId` 自动创建普通 Chrome HTTP Mock 专用入口，侧栏和工作台直接提供可打开/复制的地址，生命周期跟随 Web 启动。已有开发服务器可继续使用命令面板独立入口。原开发端口不受影响。Web 和 Flutter 启动项支持端口冲突恢复，工作台顶部与侧栏底部显示当前加载的插件版本。托管 Chromium 支持本机 HTTP 的声明式响应和 Context 内 JSON 状态。`bodyJson` 精确匹配和 `bodyRegex` 整值正则匹配覆盖托管 Chromium、Flutter Dio 和 HTTP 代理。MCP 提供 71 个工具和 79 个 Prompts，包含 4 个独立批次工具。验收记录见 `IMPLEMENTATION.md`。
- 当前仓库自动生成的 `.flutter-pilot/` 是本地项目状态，保留但不提交、不进入 VSIX；可复用分发示例仍位于 `resources/`。

## Cursor MCP 适配（2026-11-14，0.0.21 已发布）

- MCP 的 Agent 适配新增第四个 Cursor 卡片，与 Claude Code CLI、Codex CLI、Codex App 并列。项目配置为 `<workspace>/.cursor/mcp.json`，全局为 `~/.cursor/mcp.json`，使用 `mcpServers.flutter-pilot` 的 stdio 服务；兼容 JSONC 注释和尾逗号，保留其他配置。沿用显式冲突修复、原子写入、符号链接保护及仅移除自有条目。
- Cursor 的项目与全局同名 stdio 服务可能分别加载，不套用 Codex 的配置覆盖关系；两个范围均存在时提示检查重复。配置写入、桥接自检与实际客户端握手分别显示；Cursor 实际连接仅认 `cursor-vscode`，并须与当前选择范围一致。客户端启用、批准和策略仍由 Cursor 决定。
- 使用入口为工作台 MCP → Agent 适配；在 Cursor MCP 设置中确认 `flutter-pilot` 已启用，必要时重新连接。离线 `overview.agentAdapters`、`capabilities` 与同名 `get_usage_guide` Prompt 提供相同导航，读取不写配置、不启动客户端或 App。
- 本功能随 0.0.21 发布并安装到 Cursor，活动窗口在用户方便时重载后加载。验证采用隔离配置、SDK stdio 与合成工作台，不修改真实用户 Agent 配置、不启动 IDE GUI 或业务设备，不将测试握手等同真实 Cursor Agent 验收。

## 当前 Scene 与操作约束（2026-11-14）

- Mock 场景页所有主要区块（运行状态、列表、详情、UI 操作、HTTP / WS 规则）均支持独立展开与收起，默认展开；折叠保持子内容挂载及搜索、参数、草稿。标题保留数量和状态摘要，新建规则自动展开；只改变展示，不激活场景或触发操作。
- 场景操作运行结果支持点击标题或 Enter / Space 展开、收起；收起保留名称、状态、操作来源与本轮 Mock，运行中取消始终可用。同一 runId 的刷新保持折叠状态，新运行默认展开；仅为工作台展示行为，不影响执行。
- 最新规范入口为根 `AGENTS.md`；快速联调见 [Scene 说明](../../docs/scene.md)。本节覆盖历史独立 Workflow 配置的描述；发布任务授权按上方“默认发布流程”，普通实现任务不自动发布。
- `scenes/index.json` v2 目录库是业务项目唯一 Mock / targets / actions 来源，旧 scenes.json 只用于显式迁移，`workflows.json` 不再读取或创建。公共操作放目录库中的纯操作 Scene，入口通过 `call` 显式传参；当前 Mock 与操作来源独立，激活、重载、重连和 IDE 恢复不执行 UI。Test Case 使用 v2 引用 Scene action。
- 后续类似任务先发现已有会话和动作，仅缺失或失效时探索。`target` 引用真实 Key，运行器自动匹配当前挂载控件；不要求 Agent 每步重新截图或 `find_widget`。键盘改变布局时确认收起，再等待按钮可操作。
- 输入和秘密参数逐层显式映射；操作起始状态不同要保留不同入口，禁止盲目重试。运行前建立网络基线，运行后确认 UI、新请求及 Mock 命中；`applied` / `completed` 不等于业务通过。
- 用户要求将 Wali 本轮登录经验同步到项目约束、MCP 及其 Scene，归档可复用动作。Wali 保留原 40 条 HTTP Mock 与三个入口，公共核心放 `wali_common_operations`，具体目录保存在其 `.flutter-pilot/README.md`。
- 0.0.18 曾仅在本地安装，未创建发布标签；本轮已升为 0.0.19 并通过 Cursor 安装与包一致性检查，交付范围及远端核验路径见 `IMPLEMENTATION.md` 的 0.0.19 条目。下方历史记录保留当时状态。
- MCP 查阅入口为 `capabilities`（只读、无任务和会话前提），已有操作执行与新增归档分别为 `scene_action_quick_run`、`scene_action_authoring`。全部工具保留同名 Prompt；新增重要用法同时进入 `overview` 导航及 stdio 发现测试。Flutter VM 操作无需强制准备 Appium，设备通道按任务需要启用。

## MCP 功能介绍与任务引导（2026-11-14）

- 用户要求按支持功能和启动介绍两方面完善 MCP；收到适用任务时应主动优先使用 Flutter Pilot，当前 Flutter App 的“截图/截屏/screenshot/长截图/布局对比”优先 `take_screenshot`。
- 当前源码将全部 51 个工具组织为 10 类用户意图映射，初始化 `instructions`、`overview.capabilityRoutes` 和 `capabilities` Prompt 共用 `src/mcp/capabilities.ts`；新增工具必须有映射、同名 Prompt 和生产 schema 覆盖。
- 新增 `app_screenshot` Prompt 与 `screenshot` 指南，现共 59 Prompts / 6 指南。普通 Flutter screen 无需 Key、Scene、Mock 或 Appium；长图先明确滚动区域，系统整屏使用已绑定设备的 `source=device,mode=screen`。桌面/网页等其他截图目标使用对应能力，无目标上下文时先确认对象。
- 单次截图、只读查询和仅启动任务不扩大为 Mock、Scene 或其他 UI 操作。初始化发送功能说明，完整 Prompt 按需读取；是否遵循由客户端/Agent 决定，协议验证不等于真实模型路由保证。
- 本轮为源码改进与验证，版本保持 0.0.19；实际 IDE 与 Agent 需加载包含本改动的插件并刷新/重连后生效，未把离线 SDK 结果当作设备业务验收。

## 0.0.16 API 请求合并与发布授权（2026-11-13）

- 用户要求合并 API 请求与请求历史，沿用 API 列表样式，每次调用单独展示；保留历史筛选、详情与 Mock 操作，底层 API 目录统计及 MCP 兼容。
- 独立 subagent 审核后修复快速切换时旧详情覆盖当前选择的问题，并补充成功与失败两条回归。
- 用户随后明确要求 commit、release、new tag、安装 Cursor 和 push。沿用补丁版本及本地 VSIX 流程，升为 0.0.16，安装核验后在 main 提交，创建附注标签 v0.0.16，并常规推送 main 与标签。
- 活跃 Cursor 窗口由用户方便时重载加载新版。

## 0.0.15 全量审核、发布与安装授权（2026-11-13）

- 用户明确要求全量审核本次修改、修复问题，随后 commit、安装本地 Cursor、创建新 tag/version 并 push 远端。覆盖本轮 Workflow / 业务测试及此前移动交互的未发布限制。
- 沿用补丁版本与本地 VSIX 发布流程，升为 0.0.15，创建附注标签 v0.0.15；验证后提交 main，Cursor CLI 安装并核验，再常规推送 main 与标签。
- 不自动重载用户窗口，真实设备及业务 App 不属于本轮发布验证操作范围。

## 移动交互源码提交与推送授权（2026-11-13）

- 六项审查问题修复及复验完成后，用户明确要求 `commit and push`，授权提交并常规推送本轮移动交互功能、修复、测试及文档到当前 main 分支。
- 本条覆盖下方本轮“不自动提交、推送”的历史限制；保持版本 0.0.14，不新增标签、打包、发布或安装扩展。

## 移动交互审查修复授权（2026-11-13）

- 用户在充分 code feature review 后明确要求 `fix all`，授权修复报告中的六项问题及必要回归、文档和复验。
- 范围为 WDA 所有权、iOS 编辑菜单归属、MCP 长操作超时、Unicode 字符簇边界、原生追加语义和 Flutter 长图设备租约。无法可靠定位末尾光标的设备追加在输入前明确拒绝，Flutter 追加保持显式可用。
- 继续保持版本 0.0.14，不自动提交、推送、发布、安装扩展或启动 IDE GUI。仅使用本轮新建的独立 `FlutterPilot-Automation-Fix-Fixture`（`3AE60D98-E037-47B0-8844-70D02F1825C4`）和测试 App；不操作用户已启动模拟器、已配对真机或业务 App。
- 本轮 152 项设备检查通过后，已删除该独立模拟器、fixture 及私有验证运行时，无本轮进程残留；用户已有模拟器仍为 Booted。清理证据 artifacts/automation-fix-cleanup-report.json，完整验证见 IMPLEMENTATION.md。

## 移动交互扩展授权（2026-11-13，源码未发布）

- 用户明确要求实施完整移动交互计划，包含实现、文档和验证：Flutter VM 精确定位，加插件私有 Appium 设备输入；Android / iOS 模拟器和真机分开报告。
- 保留 key / ancestorKey 兼容，增加组合 selector、快照引用、多指手势、原生文本编辑、键盘和系统操作。auto 连接设备后优先设备输入，失败不切换重放；拒绝无法确认的坐标映射。
- 固定 Appium 3.9.0、UiAutomator2 8.7.3、XCUITest 12.22.8，独立 lockfile、APPIUM_HOME、按需安装和跨工作区设备租约。只附着已运行 App，不清数据、重启或自动接受权限；iOS 真机由用户提供已签名 WDA，不自动签名或访问钥匙串。
- 本轮版本保持 0.0.14；不包含录制回放、WebView DOM、IME 候选专项、完整设备管理或发布安装新版。历史发布授权不延伸到本轮；不自动提交、推送、打包安装、启动 IDE GUI 或操作用户业务 App。
- 仅控制本轮创建的独立 FlutterPilot-Automation-Fixture 模拟器和测试 App；无 Android 设备或未提供专用 iOS 真机／签名 WDA 的项目标为未验收，不能沿用模拟器通过结果。

## 0.0.14 发布、安装与推送授权（2026-11-13）

- 用户要求发布新版、提交代码、安装本地 Cursor、创建 tag，最后推送远端；沿用补丁版本和本地 VSIX 流程，升为 0.0.14，标签 v0.0.14。
- 本次包含 MCP App 截图及审核发现的场景断线恢复、JSON 正文精度、API 目录分页和版本一致性修复。覆盖此前仅实现或仅审核的限制。
- 验证构建、包与安装一致性及 MCP 握手后提交 main，创建附注标签并常规推送；不自动重载用户窗口。

## MCP App 截图（2026-11-13）

- 用户确认 MCP 增加当前连接的 Flutter App 当前屏幕和滚动长图，直接返回 MCP PNG 图片。复用原截图流程，先列出可见滚动区域，多区域需显式选择；唯一候选可自动选择。
- 沿用现有尺寸、屏数、时长及滚动位置恢复限制；MCP 图片传输另限 32 MiB（含 Base64 和 JSON），客户端调用超时建议至少 90 秒。本轮仅实现和验证，未要求安装、发布或提交。

## 0.0.12 同步、发布与 Cursor 安装授权（2026-11-12）

- 用户要求拉取最新远端、提交本地代码、创建 tag、发布新版本、安装 Cursor，最后推送远端；头脑风暴复用已确认的补丁版本、本地 VSIX 和 Cursor CLI 安装流程。
- 远端已有 0.0.11 场景及截图，本地为较早的同版本安装包记录；先提交保存本地内容，再合并 origin/main，以 0.0.12 消除版本冲突，使用 v0.0.12 附注标签。
- 完成验证、VSIX 与安装一致性及 MCP stdio 检查后提交 main，最后常规推送 main 和本次标签；不自动重载活动窗口。

## 0.0.11 发布与推送授权（2026-11-12）

- 用户要求 commit、release 新版本并推送远端，覆盖本轮截图与 Scene 功能此前仅本地实现/提交的限制。
- 沿用补丁版本与本地 VSIX 流程，升为 0.0.11，包含统一 HTTP / WS Mock 场景与 App 屏幕/长截图；验证和打包后在 main 提交并常规推送 origin/main。
- 本次未要求安装 Cursor；不发布扩展商店、不启动 IDE GUI、不强制重载窗口、不修改真实 Agent 配置。

## App 截图与长图（2026-11-12）

- 用户要求在侧栏工作台入口和工作台顶部新增截图，已确认截图对象为当前连接的 Flutter App。提供当前屏幕与滚动长图，PNG 保存并预览；复用 Debug VM，不改 App 源码、不要求开启 MCP。
- 长图选择唯一或显式选定的可见向下滚动区域，从顶部到末尾采集懒加载项，在 finally 恢复原滚动位置。普通 Flutter 列表优先；嵌套、横向、反向和原生平台视图暂不支持，动画/异步加载应保持稳定。
- Flutter 端裁取分段 PNG，扩展端 pngjs 无损拼接；最高 2 倍逻辑像素、4096 宽、30000 高、2400 万像素、32 屏、45 秒，超限拒绝保存不完整图片。两个入口共用截图流程；无需扩展 MCP 工具/提示词。
- 本轮只实现和验证，版本保持 0.0.10，未提交、发布或安装 Cursor。

## HTTP / WebSocket Mock 场景（2026-11-12，旧存储历史，已由 v2 替代）

- 用户批准破坏式引入 Scene，随后要求子代理审查、修复问题并本地提交。版本保持 0.0.10，不推送、发布或安装；此范围覆盖下方历史发布授权。
- `.flutter-pilot/scenes.json` 统一持久化 `{version:1, activeSceneId, scenes:[{id,name,httpRules,wsRules}]}`。首次缺文件才一次性导入项目旧规则到不激活的默认场景；生成后旧文件不再加载或写入。无效文件保留上次有效配置，外部编辑须先重载，禁止 UI 覆盖。
- 单一激活场景与浏览场景分离；激活选择持久保存，连接、重连、IDE 重开后自动应用，遵守自动连接设置。独立 Mock 开关移除，采集关闭暂停对应域 Mock，重新开启恢复；停用保留采集。
- 工作台与 MCP 共用 SceneController，切换先卸载两域，再应用新场景；按协议显示待连接、待接入、失败、不支持、暂停和已应用。激活及已应用均不等同新请求实际命中。代理仅应用 HTTP。
- MCP 增加 list_scenes / activate_scene / deactivate_scene，移除 set_mock_enabled；reload_rules 不接收 domain。get_network_status 返回 files.scenes。现为 23 个工具、27 个 Prompts。
- 临时 WS connectionId 规则仅归属激活场景的内存，切换或连接失效后清除；手动推送与真实发送只要求 WS 采集已接入，不要求场景或自动规则；无自动推送、定时和重放。

## 本地早期 0.0.11 安装授权（2026-11-12，合并前历史）

- 用户要求更新新版本并安装 Cursor；头脑风暴复用已确认的补丁版本与本地 VSIX 安装流程。当前工作区干净、版本 0.0.10，本次递增为 0.0.11，功能沿用 0.0.10，不虚构新增功能。
- 完成类型、格式、单测、构建与打包后使用 Cursor CLI 安装，校验分发文件一致性与 MCP stdio 握手；不自动重载活动窗口。

## 0.0.10 发布与 Cursor 安装授权（2026-11-11）

- 用户要求发布新版本、推送 GitHub 并安装 Cursor，覆盖此前本轮仅修改源码、不提交与不安装限制。
- 头脑风暴复用项目记忆中已确认的补丁版本、本地 VSIX 与常规推送流程，升为0.0.10，包含API规则标签、最新详情自动刷新及Mock运行时恢复修复。
- 验证打包、CLI安装并校验后提交main，常规推送origin/main；不发布商店、不启动IDE GUI、不强制重载窗口、不修改真实Agent配置。

## Mock 生效与 API 最新详情一致性（2026-11-11）

- 用户反馈已开启 Market Maker Mock，但响应仍为 INDIVIDUAL，要求排查并修复插件。规则配置、运行时接入与某次历史命中必须分开核验，不能将开关已开启当作该记录已 Mock。
- API 的“最近一次请求详情”随新采集记录自动更新；历史页仍固定所选单次记录。自动更新不得覆盖用户随后选择的 API/历史或已删除目录项。
- Isolate 变化后立即清除旧接入计数，并为仍开启的 Mock 自动重新同步；同步或心跳失败不继续声称运行时已接入，保留开关并允许后续恢复。启动首请求早于接入的边界保持明确。
- 本轮仅源码修复、测试与构建，不自动发布、提交、安装或重载用户 Cursor 窗口。

## API 规则状态 tag（2026-11-11）

- 用户要求 API 请求列表可见 Mock、转发等拦截状态；头脑风暴后确认采用当前启用且方法、域名、路径匹配的规则配置口径，不以最近一次历史命中为准。
- 域名旁显示 Mock、转发、修改请求、修改响应、断点 tag；列表首类＋其余类别数量，API 概览展示全部类别。悬停展示规则名称与优先级，同类别合并；规则启停、编辑、删除后随 state 更新。
- 目录不含查询参数及请求头，带这些条件的规则标为“条件”，不推断实际命中。tag 仅表示配置，实际执行仍取决于运行时开关、条件和各阶段优先级；历史清空不影响展示。
- 本轮仅实施和验证此功能，保持 0.0.9；未要求提交、发布或安装新版。

## 0.0.9 发布与推送授权（2026-11-11）

- 用户要求提交当前全部代码、发布新版本、安装 Cursor 并推送远端，覆盖本轮此前仅修改与验证的限制。
- 沿用既有补丁版本与本地 VSIX 流程，升为0.0.9，包含API请求/历史独立Tab与全宽列表；CLI安装并校验后提交main、常规推送origin/main。
- 不发布扩展商店、不启动IDE GUI、不强制重载用户窗口；不修改真实Agent配置。

## API 请求与历史独立布局（2026-11-11）

- 用户反馈目录与历史上下堆叠、列表被挤窄，明确要求重新布局、展示更多请求、点击查看详情，并把历史拆成新 Tab。头脑风暴沿用已有内容优先、目录独立保存和详情按需读取约定，无新增业务语义歧义。
- 顶级拆为“API 请求”“请求历史”；默认全宽紧凑列表，点击后宽屏分栏，760px 及以下只显示详情，关闭恢复完整列表。API 显示方法、路径、域名、累计调用与最近时间；历史展示每次调用的状态、耗时、时间、Mock 和命中情况。
- API 点击按准确方法/主机/路径读取最新完整请求，不修改历史查询；“查看调用历史”才切换并筛选历史。目录清理语义及历史筛选、分页、清空、备注、JSON 和生成规则继续沿用。
- 此确认覆盖原目录折叠与同页三栏布局。此次仅修改与验证，尚未要求提交、发布或安装新包。

## Mock 规则紧凑布局确认（2026-11-11）

- 用户确认规则卡片桌面采用两行：首行开关、名称、类型、优先级与右侧操作；第二行方法和 URL，长地址省略并悬停查看。缩小内外间距，窄窗口自动换行。一起发布 0.0.8、安装 Cursor 并推送远端。

## 0.0.8 发布授权（2026-11-11）

- 用户要求发布新版本、重新安装 Cursor 并推送远端；沿用已确认补丁版本及本地 VSIX 发布流程，升为 0.0.8，包含已确认的 API 转发、HTTP 历史体验及品牌活动栏改动。
- CLI 安装并验证后提交到 main、常规推送 origin/main；不发布商店、不启动 IDE GUI、不强制重载窗口。

## API 转发语义确认（2026-11-11）

- 用户确认按 redirect.url 输入判断：/path 仅替换路径，完整 HTTP/HTTPS URL 替换整个地址；真实发请求，保留方法、正文、Authorization/Cookie 等鉴权头，跨源 Host 随目标更新。
- 路径未带 ? 时保留原查询参数，带 ? 时覆盖查询参数，末尾 ? 清空；完整 URL 不继承原查询参数。request.url 原有语义不变。
- 此约定覆盖原先 redirect 跨源删除凭证的行为；代理与 VM 同步实现。

## HTTP 历史清空与列表密度确认（2026-11-11）

- 用户头脑风暴后确认：排序说明旁常驻“清空记录”按钮，清空当前项目全部 HTTP 历史，包含筛选外记录；保留独立 API 目录和 Mock 规则，复用已有确认与清空链路。
- 请求列表改为紧凑三行：方法/状态与路径、域名、时间与耗时；长路径省略，悬停查看完整内容。

## 活动栏与图标交付授权（2026-11-11）

- 用户要求为 Cursor 安装最新版并 commit/push，授权交付已验证的活动栏入口与导航罗盘图标。
- 保持版本 0.0.7，使用独立 activitybar VSIX 通过 Cursor CLI 覆盖安装，校验安装内容后提交到 main 并常规推送 origin/main；不发布商店、不强制重载 IDE、不修改用户固定布局。

## 活动栏入口确认（2026-11-11）

- 用户要求 Flutter Pilot 出现在 Cursor 活动栏可固定列表，头脑风暴后选定“新增活动栏入口，侧栏按钮打开现有工作台”。
- 用 viewsContainers.activitybar + 原生空树视图/viewsWelcome 提供图标、打开按钮及标题栏快捷操作，复用 flutterPilot.open；打开侧栏不自动打开工作台、不额外启动代理或开启 Mock。
- 固定位置与可见性由 IDE 管理，不改用户布局存储；沿用不启动 IDE GUI、不强制重载约定。用户随后确认插件 Icon 使用蓝青色“导航罗盘＋指针”、无文字，并配同形单色活动栏版本。

## GitHub 远端与推送授权（2026-11-11）

- 用户指定远端 https://github.com/codepgq/Flutter-Pilot.git，并要求将当前项目推送至 origin/main，授权提交此前已验证的 Flutter Pilot 更名及安装记录，覆盖此前本轮不提交限制。
- 推送前确认当前分支 main、无已配置远端、目标仓库没有分支引用；添加 origin 后使用常规推送并设置 main 的上游，不强制推送。

## Flutter Pilot Cursor 安装授权（2026-11-11）

- 用户要求卸载 Cursor 旧插件并安装新插件，覆盖此前本轮不安装限制；使用应用包内 CLI，不启动 GUI、不强制重载、不修改真实 Agent 配置。
- CLI 确认旧 api-mocks.flutter-api-mocks 未安装；Flutter Pilot 0.0.7 已安装，列表与活动登记一致，25 个文件与 VSIX 逐项一致（manifest 仅排除 Cursor 安装元数据）。报告 artifacts/flutter-pilot-cursor-install-report.json。

## Flutter Pilot 完整更名确认（2026-11-11）

- 用户选定新品牌 Flutter Pilot，副标题为“Flutter 运行时调试与 Agent 联调工作台”，要求插件名称、MCP 名称及一切对外展示统一更名。
- 头脑风暴后用户明确选择直接切换，不兼容旧配置、规则或历史；正式技术标识为 flutter-pilot / flutterPilot，项目目录为 .flutter-pilot，扩展 ID 为 flutter-pilot.flutter-pilot。
- 插件 UI、命令、设置、MCP 服务/资源/指南、安装包、文档、示例及运行时接入标识同步更新。旧项目需重新配置，真实 Agent 配置不自动修改。
- 旧历史记录、验收证据及截图保留原事实，不作为新品牌的重新验收结果。本节覆盖以下历史约定中的旧名称与旧配置路径。
- 本轮仅更名与验证，不自动提交、安装、发布或启动 IDE GUI，不强制重载用户窗口。

## 0.0.7 发布授权（2026-11-10）

- 用户要求commit、release新版本并安装Cursor，覆盖本增量此前不提交/不安装限制。按既有补丁版本约定升为0.0.7，交付全21工具同名Prompts及防遗漏检查。
- 当前main无远端，本地VSIX发布并CLI安装；不发布商店、不启动IDE GUI、不强制重载窗口、不修改真实Agent配置。

## MCP 全能力提示词覆盖确认（2026-11-10）

- 用户要求检查所有 MCP 能力并确保具备提示词。沿用初始化 instructions、工具描述、离线指南及标准 Prompts 的能力发现方式；补全全部21个工具的同名独立Prompt，保留4个场景模板，共25个。
- 每个工具模板提供准备、操作、结果验证及生产schema，不仅在其他场景正文中提及工具名。hot_reload/hot_restart提供独立发现入口；新增工具必须补同名模板，由类型与协议测试防遗漏。
- MCP可调用能力由tools/list提供，Prompts为可选用法说明；不承诺未支持Prompts的客户端无法调用工具，也不承诺客户端自动调用。此次不自动提交、安装或改真实Agent配置。

## MCP Agent 使用指南确认（2026-11-09）

- 用户要求完成后创建新的小版本并安装 Cursor，本轮递增为 0.0.4；允许 CLI 安装，继续不启动 IDE GUI、不访问钥匙串、不强制重载用户窗口。
- 用户确认 MCP 用于开发多状态验证：HTTP 构造下单成功/失败、资产数据等状态；WS 同时支持向 App 注入模拟服务端消息和经 App 当前真实连接发往服务端，覆盖此前 MCP 首版不提供推送的限制；UI 优先按 Key 精确操作，减少截图识别的耗时与 token，视觉验收仍用截图。
- 双向 WS 工具为 inject_ws_message / send_ws_message，消息二选一原始 text 或 topic/data（序列化为 JSON {topic,data}，自定义业务信封用 text）；要求显式开启 WS 采集与 Mock，不新建连接、不猜业务协议。真实发送保留 outbound 规则；本地提交不代表服务端业务成功，需查询新消息与界面/业务响应验证。
- 用户要求增加标准 MCP Prompts，并进一步完善模板。保留 http_mock、websocket_mock、flutter_ui、mock_workflow 四个入口，将模板展开为明确的准备、执行、异常处理和证据验证步骤；未提供具体 task 时先澄清目标。Prompts 不保证客户端主动调用，规则编辑、Key 定位和开关约束继续沿用现有指南。
- 用户要求把 rules.json、ws-rules.json 编辑方式、UI 查找等能力介绍放进 MCP，使 Agent 在相关任务中主动发现并使用。沿用既有文件编辑、MCP 重载与运行时操作分工，不新增规则 CRUD 或文本定位。
- 初始化说明和工具描述提示使用场景；get_usage_guide 按 overview/http/ws/ui/workflow 读取指南，并提供同内容 MCP 资源。指南无需在线 IDE 或会话；具体主动调用仍取决于客户端 Agent，不以此绕过用户授权。

## 已完成头脑风暴并确认的需求

- macOS 上的 VS Code/Cursor 桌面扩展，Android/iOS Dio 5 优先。
- 代理路线优先零代码；系统代理/证书不兼容时提供开发期最小辅助代码和可预览、可撤销补丁。
- 插件管理固定版本 mitmproxy 独立引擎，不依赖用户 Python。
- 请求、响应规则修改，本地 mock，目标地址改写（不是 301/302）。
- 自动规则及双向人工断点；默认超时 60 秒自动放行。
- 请求历史与 mock 规则分开；历史事实不直接改写，备注标签可改，规则支持 CRUD。
- 默认历史 7 天 / 10,000 条 / 正文 1 MiB；最新确认规则放项目目录，SQLite 按项目身份与工作区目录保存在 IDE 私有存储。
- 2026-11-08 用户确认后台记录，关闭工作台仍继续；最新默认 VM，首次输入 WS 后记录。代理模式仍需先完成引擎安装及 Flutter 接入。
- API 目录独立持久化，按方法、主机、路径保存累计调用数及首次 / 最近调用时间；历史清理不影响目录，可手动删除，后续请求重新发现。
- autoStart 默认 true，手动停止本会话后不因重新打开面板恢复；下次打开 IDE / 工作区按设置启动。
- 2026-11-08 用户确认 API 工作台优化：API 目录按最近调用、请求历史按发生时间从新到旧；目录可折叠；点击请求便于查看 Request / Response，响应优先尝试 JSON 解析。允许补充相关布局与使用体验优化。
- 规则启停不能看起来像禁用控件；最新反馈要求仅保留简洁 switch，去掉“已启用 / 已停用”和点击说明文字，保留明显滑块、悬停和键盘焦点，停用规则不整体降低透明度。
- 关闭面板仅释放等待断点并关闭人工暂停；后台继续执行已启用自动规则及记录。退出 IDE / 移除工作区才关闭会话。
- 不开放任意脚本，不承诺支持 pinning、自定义适配器、Web、Remote SSH 或所有网络库。

## 工程约定

- 扩展 TypeScript，工作台 React，代理 Python addon，管理通道本机 TCP JSONL v1 + 会话令牌。
- 文件按 src/、webview/、proxy/、tests/、examples/flutter/ 分工。
- 规则按原始请求匹配；每阶段最高优先级首条执行，列表稳定排序；手工编辑最后执行。
- 必须保留证书校验，禁止 badCertificateCallback 无条件放行。
- 用户已授权完整实现本计划，不重复询问已确认需求。
- 真实设备或 IDE 无法验收的项目标注未验证，不能冒充通过。

## 实际项目接入记录入口

- EXIO 已完成 Cursor + iPhone 18 Pro 模拟器实际接入。配置、操作截图、Mock 演示和恢复步骤见 [IMPLEMENTATION](IMPLEMENTATION.md) 中的接入记录，实际通过范围见该文件。
- Dart workspace 根目录即使没有直接声明 Flutter，也应根据显式 workspace 成员识别 Flutter 项目，并以 IDE 根目录维护一个后台会话；不递归扫描、不展开 glob，最多检查 256 项。
- 遇到自定义 Dio 适配器时先检查项目已有开发接入口；EXIO 通过独立开发入口复用 API installer，加入当前代理 CA 公钥证书并保留 TLS 校验，不沿用无条件放行证书的代理设置。

## 0.0.2 VM Service 需求与头脑风暴结论（2026-11-08）

- 用户要求验证“只提供 Flutter 运行时 VM WS、无需改源码完成 API 记录与 Mock”的可行性，作为 0.0.2 feature，新建分支并测试完善；分支为 `codex/v0.0.2-vm-service`。
- 先验证观察与修改的区别：SDK HTTP profiling 能采集，Mock 需 Debug/JIT 对象发现和运行时安装 Dio 拦截器；已真实验证这一方案。不能把 VM profiling 描述成可直接改请求。
- 最新用户确认：VM WS 为默认且首要接入方式，代理作为备用和兜底。新工作区默认 VM，即使有可用引擎也不启动代理；已有工作区沿用保存的方式，旧版无 mode 的代理配置保留。VM 默认仅记录，运行时 Mock 必须显式开启。不写入应用源码、不安装 CA、不覆盖应用 adapter/TLS。
- VM 会话与工作台分离，关闭工作台继续记录；WS 认证地址只保存在会话内存，重开 IDE 需重新输入。
- 用户确认 VM 状态交互：连接中禁用输入与重复连接；成功后明显显示“已连接 · 当前端点”，禁用地址输入，仅保留断开操作。换地址先断开；失败或断开不能残留旧端点作为当前连接。
- VM 与代理共用规则，API 目录和历史分库，VM 历史不依赖引擎。沿用独立 API 目录、历史事实不改写和规则草稿机制。
- VM 不支持人工断点，需使用代理；不承诺 Profile/Release、所有网络库、Dio 版本或自定义拦截链。
- 用户指定版本号 0.0.2 比旧版 0.1.0 小，覆盖安装需要 `--force`；不擅自改成 0.1.1。
- VM 真实 Flutter 验收为 iPhone 18 Pro / iOS 27.2 模拟器，源码 SHA 未变、无代理/helper/CA；尚未通过 Android 和 iOS 真机 VM 验收，EXIO MFA 问题未修复。详见 `IMPLEMENTATION.md`。

## 项目 UUID 绑定确认（2026-11-08）

- 用户确认：UUID、项目配置和 Mock 规则都放在项目目录，分别使用 `.api-mocks/project.json` 和 `.api-mocks/rules.json`；运行时历史、CA 私钥及 VM WS 不写入项目。
- 同一 UUID 的多个目录或 Git worktree 各自记录历史，规则从各自目录文件读取，不共享 SQLite 或后台代理会话。
- 配置文件格式带 version，项目 UUID 首次生成、后续复用；已有项目文件优先，旧私有规则和连接配置只在目的不存在时导入，保留源文件。
- 项目设置覆盖对应 IDE 设置，未指定值回退 IDE；编辑后需按工作台入口重新读取，运行参数生效时机按文档说明。
- 移动目录不改变项目文件中的 UUID，但不承诺跨路径自动接续本机历史。是否把 `.api-mocks/` 纳入 Git 由用户决定，插件不自动 git add 或提交。

## 0.0.3 业务 WebSocket 已确认需求（2026-11-09）

- 用户确认独立的是业务 WebSocket，新增顶级 WebSocket Tab，VM 调试连接仍保留“连接与诊断”。
- 优先 VM 零源码；连接后手动开启 WS 采集，独立 WS Mock 默认关，不联动 Dio Mock。关闭工作台继续后台运行，断开 VM 后需重新手动开启。
- 首版文本包含匹配、整条替换或丢弃；手动向 App 注入一条模拟服务端消息。二进制只读，不实现定时推送、自动应答、本地服务端或代理 WS 拦截。
- 持久 URL 规则在 `.api-mocks/ws-rules.json`；URL 无法唯一关联时显示未知，不允许 URL 规则命中，可按准确连接创建临时规则，临时规则不落盘。
- 当前开发分支 `codex/v0.0.3-feature`，版本 0.0.3。0.0.2 已提交 e82120e 并合并本地 main，仓库未配置远端。

## VM 自动发现与自动连接确认（2026-11-09）

- 用户确认并要求实现：Cursor / VS Code 内启动或附加 Flutter Debug 时自动获取 VM 地址；唯一候选自动连接并记录 HTTP，多个候选手动选择。覆盖插件启动前已经运行的 IDE 调试会话。
- 独立设置 `autoConnectVm` 默认 true，项目值覆盖 IDE；代理 `autoStart` 语义不变。手动地址入口保留，手动连接优先，已有连接不抢占。
- Dio Mock、WS 采集及 WS Mock 仍手动开启，实际 VM 断线后不恢复这些功能。关闭工作台继续后台记录。
- 手动断开抑制当前已有候选自动重连，显式重新连接可恢复；新调试会话可自动连接。三次自动尝试预算按会话与地址管理，避免无限重连。
- 公开调试事件实时发现，Dart 扩展公开 API v3 + DTD 补查；认证 VM / DTD 地址仅在扩展宿主内存。旧版“每次必须手工输入”要求由本次确认覆盖，地址不落盘约束继续有效。
- 首版仍限受信任的 macOS 本地 Flutter native Debug，外部终端独立运行需 IDE 附加或手工地址。不包含端口扫描、剪贴板或用户日志解析。
- 沿用 0.0.3 分支与版本，本轮不合并、不提交、不覆盖安装。使用说明见 `docs/vm-auto-discovery.md`。
- 用户随后明确要求安装到 Cursor 并 commit，覆盖前述不安装/不提交限制；继续保留 0.0.3 版本和当前分支，不合并。

## Dio Mock 控件简化确认（2026-11-09）

- 用户确认保留“连接与诊断”中的原位置，将 Dio Mock 大卡片精简为标题、规则列表同款滑动 switch 和一句说明，不移到 Mock 规则 Tab。
- 继续手动启用、未连接或繁忙时禁用；开启后才显示“重新发现并同步”，关闭状态不显示无效操作按钮。

## Widget 定位与 UI 操作头脑风暴（2026-11-09，后续 MCP 方案已确认）

- 用户确认希望复用现有 Dart VM 连接，在不为接入自动化修改 App 源码的前提下，实现 Widget 查找、点击、输入和滚动。
- 用户说明业务代码大部分已接入 Key；应以 Key 精确定位，依赖文本定位视为代码编写不完善，需要标记并修改，不应静默作为正常定位策略。
- 当前插件尚无 Widget 查找或 UI 操作实现；VM 连接和现有 evaluate 能力不等于已验证 UI 自动化可用。
- 缺失 Key 的诊断范围、源码修复方式及目标业务项目尚未确认；本段仅记录已确认方向，不代表技术方案已完成验证或已授权任意业务仓库改动。

## Flutter UI MCP 与 Agent 适配确认（2026-11-09）

- 用户已确认完整计划并要求实施：Agent 通过 MCP stdio 桥接本地 Unix socket，复用插件现有 VM 会话，不添加 App helper/Driver，不开放任意 Dart 求值。
- 新增 MCP Tab，服务默认关闭且工作区私有保存，关闭面板后台继续；Agent 项目/全局适配默认项目。Claude Code CLI、Codex CLI/App 卡片分别展示配置和握手，配置成功不代表客户端已连接。
- HTTP/WS 规则继续由 Agent 编辑 `.api-mocks/rules.json`、`.api-mocks/ws-rules.json`；MCP 负责重载/同步、独立采集/Mock 开关及记录查询，不实现第二套规则 CRUD。Mock 不自动开启。
- 正式 Widget 选择器仅精确 ValueKey<String/int>，支持父范围，不回退文本；缺 Key 由运行时诊断并交编码 Agent 修复。未找到与缺 Key 分开；静态全仓审计和插件自动源码补丁不在首版范围。
- Codex CLI/App 配置可共享，覆盖来源明确提示；未知客户端名不推断具体 CLI/App，信任/批准/组织策略未探测时明确未知。
- 用户明确指出隔离 Cursor 验收反复触发钥匙串提示。不得继续自动启动 Cursor/VSCode GUI 验收，不访问/修改钥匙串；MCP 配置仅文件和 stdio，无需钥匙串。IDE smoke 默认跳过，并增加双层显式运行开关。
- 本次不自动提交、合并、覆盖安装当前扩展或修改真实 Agent 配置；保留已有未提交修改。最终已验证范围及证据见 IMPLEMENTATION.md 和 docs/mcp.md。
- 用户随后要求安装到 Cursor，并在不在 main 时合并 main，覆盖前述不安装/不提交/不合并约束。本轮检查已在 main，直接提交本次 MCP 与此前已确认 Dio Mock 控件简化改动，无需分支合并；不推送、不强制重载用户窗口，不修改 Agent 配置。

## 全工作台内容优先布局确认（2026-11-10）

- 用户要求覆盖所有 Tab，主要内容优先，低频区域不能长期占用顶部空间。
- 共用顶部保留紧凑品牌、项目、关键状态和导航；连接控制、端点、设置、汇总放入“工作区与连接”，移除重复项目状态条与页脚。
- 说明、规则模板、导入导出、MCP 配置维护与诊断按需展开；历史页保留搜索与方法筛选，高级条件收起仍保留并显示数量。实际错误和功能开关继续清楚可见。
- 连接页已连接后收起调试会话和手动地址，保留当前端点、断开与 Dio Mock；采集和 Mock 仍需显式开启，沿用原有运行时行为。

## 0.0.5 发布授权（2026-11-10）

- 用户认可全工作台布局优化并要求 release、commit、安装 Cursor。沿用补丁版本约定，从0.0.4递增0.0.5；当前main无远端，生成本地VSIX、CLI覆盖安装并提交，不发布商店或启动IDE GUI，不强制重载窗口。

- 2026-11-10 用户要求 Tab 导航栏不显示滚动条；隐藏可见滚动条并禁止纵向滚动，窄面板保留横向滚动和键盘访问全部 Tab。

## MCP 热重载与热重启确认（2026-11-10）

- 用户确认新增 hot_reload / hot_restart 两个 MCP 入口，由 Agent 调用；不新增终端或工作台操作入口。hot_reload 保留内存和页面状态，hot_restart 重置内存并重跑入口。
- 首版仅控制当前已连接 VM 准确绑定的 Cursor / VS Code 启动或附加 Flutter Debug 会话；手动 VM 地址无法绑定时明确诊断，不选择当前焦点或其他项目会话。
- Mock 文件编辑仍先 reload_rules，再显式开启所需采集/Mock，按场景重启并查询新网络记录及 UI。连接未断时维持已有开关并重新扫描运行时，启动首请求可能早于注入，不保证启动请求必然 Mock；真实断线按原约定关闭并需显式恢复。
- 用户随后要求 commit，授权本地提交本次 MCP 功能；保留原有未提交改动，不发布、不安装、不自动启动 IDE GUI。

## 0.0.6 发布授权（2026-11-10）

- 用户要求 commit、release 新版本并安装 Cursor，覆盖本轮先前不提交 / 不安装限制。沿用补丁版本约定升为0.0.6，发布设置卡死与已有VM补查修复、此前已提交MCP热更新及已确认Tab滚动条调整。当前main无远端，本地VSIX交付与CLI安装，不发布商店、不启动IDE GUI、不强制重载窗口。

## 独立 Flutter Debug 测试分支（2026-12-12）

- 本轮在 `codex/flutter-pilot-independent-test-runner` 上实现；复用实验分支的集成测试路径但不更改其语义。独立 `pilot-debug` 与它分开：一次 `flutter run --machine --debug`，直接发 `app.restart`，VM 负责 UI 与宿主启停握手，不依赖 IDE。v2 用例语义保留；v3 新增有序检查点、同快照组合 UI、计数和独立 runner 热更新步骤。Scene v2 仍是持久 Mock、targets、actions 的唯一来源。
- 初版只支持宿主声明的测试 HTTP 插槽、显式权限夹具和 Flutter Widget 操作。宿主对真实系统权限、WS、native/后台 isolate 和持久化依赖负责。遇不支持的 Scene 配置在冷启动前停；原生真实权限、宿主工程验收和完整可视化编排不应由示例结果代替。

- 独立 runner 的示例宿主从真实 Dio client factory 将启动、交易与惰性 deposit 请求切换到回环 Mock adapter；不得把该例的 UTF-8 HTTP transport、原生通知权限或真实模拟器证据外推到其他业务 SDK。测试中心不拥有批次进程，关闭中心与关闭 IDE 均不影响批次。证据索引见 `IMPLEMENTATION.md`。
