# 实现与验证结论

## 2026-12-30 Monkey 计划确认与报告回归修复

- 显式 `seed`（含 0）纳入预检返回的 `definitionHash`。改动或移除 seed 后，持原计划校验值派发会在启动前返回 `EDIT_CONFLICT`。复现继续核对原任务的 `configHash`，并从原任务读取 seed。
- 预检与最终 HTML 共用提交预算计算，计入相应平台已启用的生命周期操作。报告首页显示中断提示，异常链接保留类型标识与摘要，重点 Scene 终点验证失败时仍显示已执行耗时和步数。
- Vitest 1,222 项通过、4 项跳过，Monkey Playwright 6 项通过。真实 Chromium 的完整与快捷入口报告流程通过，覆盖多 Mock 异常详情和截图、成功、失败、取消、空结果与中断报告。类型、格式和构建通过。随包宿主手册、示例和离线 MCP 已更新并通过生产校验。具体业务宿主和 Flutter 设备本轮未复跑。

## 2026-12-29 Monkey 计划确认与报告证据

- 规划或定向任务的 MCP 指南要求在派发前展示时长或步数、阶段分配及重点权重或目标秒数，缺少用户决策时先确认。工作台和独立测试中心使用同一预检内容，原参数派发时核对 `confirmedPlanHash`。配置变化在启动前返回 `EDIT_CONFLICT`。
- 统一 HTML 首屏展示运行终态、异常摘要、按终态回执计算的执行与跳过步骤及重点偏差。详情展示异常前的脱敏时间线、保存的截图和相邻网络证据。新任务记录是否观察到可唯一定位的重点点击入口。普通测试模板、已有用例筛选和详细诊断继续复用。
- EXIO 原任务 `d7c8f278-7290-4496-943a-89e374e0fe4e` 的离线预览使用原始证据：290 步尝试、159 步执行、129 步控件引用失效、5 个重点未被引擎归档为覆盖，第 257 步出现 `RenderFlex overflow`。Chromium 核对了 390px 下的摘要、异常详情、截图和链接。已同步 EXIO 的生成手册与示例，保留原报告和任务记录。
- Monkey 专项、离线 MCP 与项目手册生产校验、工作台 Playwright、Web 独立 Runner / 测试中心真实报告流程、类型、格式与构建通过。EXIO 未复跑，本次未安装 IDE 扩展、未发布版本。

## 2026-12-29 Monkey 规划式探索升级

- 先以 `705fd2d` 提交工作区原有修改。升级将地图、循环检测、候选路径和预算调度从执行引擎抽出，保留真实输入和设备租约。零配置默认 `planned`，显式 `random` 仍均匀选取正常候选，在确认低收益循环后切换到脱困路径。压力重复、Scene 恢复和实际业务终态分别记录。
- Web 与 Flutter/Live 都在最终阶段处理已知外跳。独立 Flutter Runner 仅在已有控制能力且原进程通过验证时尝试恢复。Android 同一模拟器实跑了切回并继续、没有原生控制则停止、系统返回和已配置 Scene reset。专用 iOS Live 验证沿用原进程。
- 工作台、测试中心、CLI、MCP 和统一 HTML 同步显示运行时计划。Cursor SDK 实测运行中图页的未覆盖动作，以及最终阶段异常附带的探索上下文。测试中心在真实 Chromium 验证实时计划和最终 HTML。宿主同步、初始化示例和离线 MCP 示例经生产校验。
- Web 与 Flutter 分别对每种策略实跑 20 个固定 seed。`planned` 每轮发现 6 页并覆盖 15/15 个动作，分类低收益重复率 0%。同夹具 `random` 可比重复率 Web 从 72.66% 降至 59.51%，Flutter 从 70.86% 降至 58.86%。验收范围、终态和复跑方法见 [Monkey 验收清单](../../docs/monkey-acceptance.md)。
- 专用 iOS 模拟器最终长跑 1,800,001 ms、17,055 步。隔离 Chromium 长跑 1,224,838 ms、10,000 步。两条轨迹均逐步配对，零异常且清理已确认。完成工程回归（Vitest 1,218 通过、Monkey 专项 156 通过、Playwright 132 通过）、类型、格式和构建。真机、真实系统权限弹窗、Android Live 和具体业务宿主没有实跑。

## 宿主生成手册直接覆盖与 Git 忽略

- 初始化项目、打开手册和独立测试中心共用 `ensureProjectDocs`。随包手册和示例直接覆盖 `.flutter-pilot/docs/` 下的同名文件，无需生成或迁移备份。插件补齐生成文件和旧备份路径的 Git 忽略规则，保留已有规则和团队文档。
- 临时 Git 宿主验证覆盖同名文件、补齐缺失示例、覆盖时不生成备份、旧备份继续被忽略及保留团队文档。生产 CLI 测试中心验证相同的覆盖和忽略行为。100 项相关 Vitest、5 项测试中心 Playwright、类型、构建、改动文件格式和差异检查通过。未操作现有宿主，未安装或发布插件。
- 随后按用户要求用当前工作区覆盖安装 Cursor 0.0.59。安装脚本核对了 VSIX、构建与安装目录共 98 个扩展文件，并同步共享 MCP 桥接。以临时 Git 宿主复验安装版直接覆盖、忽略生成文件及无备份。共享桥接与安装版逐字一致，`initialize` 返回 0.0.59，离线发现 99 项 Prompt。活动 Cursor 窗口未重载。

## 2026-12-27 Monkey 接入已运行的 App

- `src/testing/monkey/live.ts` 用独立路径接入用户已打开的 Debug App，不经过 `runDebugSuite`。可选限制在 `live-policy.ts`，启动项字段为 `monkeyLive`。
- 按项目边界调整：未填 `monkeyLive` 时不拦截、不过滤，开放全部 Flutter 动作，网络证据由只读的 `VmNetworkProfiler` 采集。支持 setup / verify / reset、异常截图和 `manualLogin: false`，不再要求关闭 IDE Mock。
- 仅在填写 `allowedHosts` 后安装 Dio 规则：先放行登记域名的读请求和 `allowedWrites`，最后一条对其余请求返回 403。规则带 scenario，任一 Dio 实例未接入时直接失败。每次操作前审计 `dart:io` 请求记录。
- 严格 Mock 缺少 `flutterChannels` 时从 `network.channels` 推导；显式填写时仍检查一致性。测试中心已移除隔离声明勾选。
- VM 地址通过权限 0600 的临时文件交给 worker，读取后立即删除，不进入任务、报告或日志。
- 没有严格 Mock 入口的宿主用 `vm_mock` 与 `after_attach` 声明，不放宽 `strict_mock` 的入口校验。
- 验证：专用 iOS 模拟器与合成 App 运行 `scripts/monkey-live-smoke.mjs`。默认无限制时下单按钮和写请求均到达服务端，`manualLogin: false` 直接开始且有网络证据；`--limited` 按宿主配置拦截和排除；`--escape` 以 `LIVE_WRITE_ESCAPED` 停止。App 均保持运行。`monkey-flutter-smoke --quick` 在无隔离声明时通过。exio_app 的 `monkey plan --mock-scene trade-otc-001` 只读检查通过，未实跑探索。
- 未验收：真机、Android、真实人机验证、接入模式的异常截图与 setup / reset 实跑、`allowedHosts` 与 IDE Mock 同时开启、IDE 内经 MCP 自动取设备。未安装、未发布。

## Monkey 人工接续与启动诊断（2026-12-27，未发布）

- 会话接续、保留现场、设备与 runId 展示已接入 MCP、CLI 和测试中心。启动异常以 `MONKEY_START_RUNTIME_ERROR` 停在第 0 步。CLI 现在输出 TestError 的原因，不再只有错误码；原始系统错误仍不输出正文。
- exio_app 的 Monkey 计划因 `lib/main_flutter_pilot.dart` 只存在于 `ios-host.patch` 而报 `INVALID_SUITE`。在临时克隆加入 `isolatedHost` 后入口检查通过，快捷入口随后要求隔离声明；仅为检查而模拟声明时预检通过。没有修改 exio_app，也没有在其中运行探索。
- 专用 iOS 模拟器 `64CFBDF2-A795-4232-BC55-1893F342D77B` 实跑 `--quick --handoff` 通过，使用合成页面模拟人工确认。真机、真实人机验证和 Android 接续未验收。

## Monkey 一句话测试（2026-12-25，未发布）

- MCP 的 `quick_run_monkey` 只需 sessionId；`plan_quick_monkey` 只读。两者复用项目已有定义，冻结临时运行计划，适配 CLI `monkey quick/plan` 和测试中心「自动选择」。没有验证动作时由独立 Flutter/Chromium Runner 验证起点并留指纹；回放起点变化时零步停止。无须写 Monkey Profile、专属 Scene Action 或正式 Test Case。旧高级入口、报告模板及复现能力保留。
- 保留严格 Mock、数据／通道声明、设备租约和清理检查。Web 不凭回环 URL 自动放行静态文件；缺清单时预检给出准确缺项，测试中心「高级选项」可提交已核验的一次性路径。选定不同 Mock 时不沿用旧 Mock 的开始／验证／恢复动作。测试快照不改宿主的测试配置和 Scene，报告仍按项目存放。
- 专用 iOS `64CFBDF2-A795-4232-BC55-1893F342D77B` / Android `emulator-5580` 各实跑 5 步，均有三次一致的起点采样和清理确认，临时报告目录后缀分别为 `pilot-monkey-flutter-tlCnFL`、`pilot-monkey-flutter-OQx81u`。Chromium 验证正常、未匹配 HTTP 不达监听端、起点无法确认零步、实际报告打开回执、中心 HTML 展示、同起点复现及变更起点拒绝；高级 Replay 专项也通过。
- Cursor 临时工作区 `pilot-monkey-ide-SUkLaN/workspace` 通过真实扩展的 MCP 协议派发，关窗重开后在原 runId `46b4d4b1-dd87-460d-b8af-aa36163fb952` 暂停、继续、取消，确认清理和同一报告。用 SDK 客户端验收 Prompt 与协议；没有在已登录的模型聊天中测试自主路由。未发布、未安装到日常 IDE，未动真实业务项目或生产数据。
- 类型、格式、构建和 diff 检查通过；Vitest 81 文件 1,173 通过／4 跳过，Playwright 128 通过，Monkey 专项 115 通过／3 跳过。宿主指南与仓库指南逐字一致，MCP 可执行示例和 Markdown 默认值用生产 schema 校验，临时宿主验证手册同步及本地差异备份。不把截图、原生未知通道、真机或所有业务分支当成已覆盖。

## Monkey 6.3 Astra 审查（2026-12-25，未发布）

- 三位 `gpt-6.3-astra` 子代理直接修复三处：Chromium 模式选择与退出竞态、临时 Profile/Worker 进程清理和私有 CDP 管道；跨段暂停、超时分类、轨迹回执与复现草稿绑定；CLI 参数冲突、MCP 离线引导和测试中心的旧任务控制。缩减出现不确定候选时立即停止，不能用此前成功掩盖。已有工作树未重置。
- 追加修复两个跨层问题：Runner 自启动服务的就绪探测与静态资源改为直连回环，拒绝重定向且不受代理环境变量影响。实际 Chromium 任务收到启动 302 后零步停止、记录环境错误，另一监听端零请求、服务进程已回收。Flutter 监听随 VM UI 代次重新安装，过滤旧 isolate/代次事件，只保留有限应用符号。iOS、Android 专用模拟器实际捕获销毁后 `setState` 与 RenderFlex overflow，Chrome 核对四份报告的筛选、详情和 PNG。
- 本轮 Vitest 1,173 项、Monkey 专项 114 项、Playwright 128 项、私有 mitmdump 代理回归 54 项通过；类型、格式、构建、diff 检查通过。托管 Chromium 最新实跑 10,000 步（491.185 秒）、清理确认；普通 Web UI 74 项、WS 22 项和批次实测重新通过。用隔离 Cursor 临时用户目录再次通过 MCP/CLI/中心的任务重开检查。证据见 [6.3 Astra 复验索引](../../artifacts/monkey-validation/astra-review/README.md)。未发布或安装到日常 IDE；没有真机、Windows/Linux、生产数据或实际资金流验收。
- 审查后的 iOS 及 Android 专用模拟器均连续长跑 30 分钟，分别为 20,712 步及 17,363 步，每一步回执均已逐条配对，清理确认。Flutter 两端均重现异常并从 2 步缩减到 1 步；两版实际执行同一目标点击，缺陷版报 `ASSERTION_RUNTIME_ERROR`，修复版通过。修复版保留目标控件与启动条件，只关闭注入异常；移除整套夹具会造成稳定 Key 失效，不证明修复。

## Monkey 智能探索（2026-12-25，未发布）

- 新增独立任务、种子控制、Flutter/Chromium 适配、图探索与有界轨迹、截图及脱敏网络凭证。CLI、MCP、工作台和独立中心共用任务服务；各状态 HTML 均复用 `renderReportPage`。受控复现按实录步骤与签名，缩减只接受复现成功的候选。回归草稿使用生产 Scene/Test Case 校验，不写正式库。
- 宿主侧同步 Monkey 指南、配置示例和初始化说明；使用临时工作区验证手册随包同步及差异备份。stdio 回归离线列出所有同名及场景 Prompt；未向用户活动 IDE 安装或重载。
- 三端均实际验证五种模式、合成业务交互及无 Key 控件更新、遮挡、四种 Mock、异常复现与路径缩减。运行时错误及白屏草稿在实际缺陷版本失败、修复版本通过，Web 额外核对稳定角色选择器歧义。Cursor 隔离用户目录明确关闭后再打开，查询到同一独立任务；终态三入口一致。
- Chromium 运行 10,000 步（468.4 秒），清理确认。真实浏览器测试中心验证不保存 profile 的一次性配置和成功/失败/取消/空结果的统一 HTML、真实 PNG 以及 Worker 断开保留证据。Flutter iOS/Android 最新验收分别 20,700 / 19,499 步、均连续 30 分钟且清理确认；三个长跑逐步校验执行回执。Flutter 两端已验收 VM 断开、WS 4001 及帧证据。可选 Appium 前后台/方向操作在两端专用模拟器通过实际 Flutter UI 回执，Android 另确认 5 次原生返回；两端均清理确认。HTTP 高流量专项各验证 40 个 520 KB Mock 响应及脱敏凭证，无累计原始证据上限误停。
- Flutter 的 Dart 事件循环阻塞、异步异常、真实 RenderFlex overflow 与 setState after dispose、内存增长、合成 SDK/WebView/后台 isolate 回环及出网负例均有实际设备证据。唯一合成宿主的回环结果不是任意 SDK、原始 Socket 或设备全局隔离保证。
- 目前源码验证：类型、构建、Prettier、Vitest 78 文件 1,142 通过（使用真实 Chromium），Playwright 128 通过，Monkey 专项 70 通过。有界面 Chromium 验证真实页面可见性回执、Service Worker 被阻止以及未匹配 HTTP 不达监听端；预检不安装浏览器。绝对运行器上限在暂停时仍生效，测试中心确实打开该报告。两端 Flutter 成功与故障报告在 Chromium 打开筛选、明细和实际截图。以 [逐项验收清单](../../docs/monkey-acceptance.md) 及 [本地证据索引](../../artifacts/monkey-validation/README.md) 为准。不宣称真机、跨域及嵌套 iframe、不可识别的自绘区域、真实资金流程或业务覆盖已验收。

## 主分支整合与回归（2026-12-23）

- 在 0.0.59 发布提交之上整合工作台按用例多选、严格 Mock 隔离宿主和 Cursor／VS Code 安装命令。已连接的真实 API 批次沿用保存后的范围校验，回归只选择重复用例的第二次执行，验证一条结果及报告。安装脚本兼容 VSIX 的 README、CHANGELOG 和许可证文件名。
- 类型、格式、构建、Vitest 77 文件 1110 项、Playwright 126 项、Chromium MCP stdio 32 项和 Web 独立批次冒烟通过。Cursor 和 VS Code 分别在临时目录安装并核对 91 个包内文件。此次未运行真实 Flutter 业务 App 或设备。

## 0.0.59 发布验收（2026-12-23）

- 子代理独立复验并修复 IDE 正常退出时的 WS 尾帧漏存，回归覆盖 Context 释放后送达的消息及 SQLite 重开读取。主代理在 `v0.0.58` 基线上更新版本并打包。
- 类型、格式与构建通过。全量 Vitest 76 文件共 1101 项通过，工作台 Playwright 125 项通过。真实 Chromium MCP stdio 32 项、WS/WSS 22 项及隔离 Dart Debug VM 的 WS/WSS 通过。
- Cursor CLI 安装并确认 `0.0.59`。核对 VSIX、源码或构建、安装目录中的 89 个扩展文件，清单仅允许 Cursor 安装元数据差异。已安装桥接器离线发现 73 个工具、81 个 Prompt、6 份资源。在临时宿主验证 13 份手册与示例同步及两份本地修改备份。
- 发布使用远端 `main` 和附注标签 `v0.0.59`，推送和核验见本地 `artifacts/v0.0.59-install-report.json`。未重载活动 Cursor 窗口，未运行真实 Flutter 业务 App 或设备。

## IDE 托管浏览器 WS 本地保存与 MCP 查证（2026-12-23）

- 开启采集后，IDE 托管 Chromium 异步将消息及连接快照保存到项目私有 `browser-ws-history.sqlite3`。归档可按 Context 代次查询，读取无需 App 或 Context 在线。当前 Context 清理按 Worker 时间边界删除已保存记录，保留在线连接及清理后的新消息。Flutter 继续使用原 SQLite，新增无需 VM 在线的显式历史查询入口。
- 发布前子代理复验修正正常退出时的落盘顺序。宿主释放 Context 后，仍会保存 Worker 已通过校验送达的消息，停止 Worker 后再完成落盘。回归覆盖关闭宿主时最后送达的一帧和重开后的读取。
- 新增 `get_ws_message`，HTTP 列表开放 `mocked`/`ruleId`，WS 列表支持 `outcome`/`ruleId`。同步工具说明、同名与场景 Prompt、capabilities、overview、离线指南、仓库文档、宿主手册及经生产 schema 校验的示例。宿主初始化同步和备份通过仓库夹具验证。
- 验证：Vitest 76 文件、1100 项通过和 1 项跳过。工作台 MCP/WS Playwright 14 项通过。真实 Chromium 的 MCP stdio 32 项通过，覆盖关闭 Context、停止 Worker 后读取及按目标清理。浏览器 WS/WSS 22 项以及隔离 Dart Debug VM 的 WS/WSS 通过。类型、格式、构建和 diff 检查通过。未验证真实 Flutter 业务 App 或设备，未向当前 Cursor 安装，宿主手册在夹具中同步。

## 0.0.58 发布验收（2026-12-23）

- 在远端 main 的 ec2f94b 上发布 Flutter 真实 API 用例、登录等待与恢复、真实业务批次及双模式指南。版本号、锁文件、安装命令、宿主升级说明及 VSIX 文件名同步到 0.0.58。
- 类型、格式、构建通过。指定本机 Chrome 后 Vitest 76 个文件共 1097 项通过，Playwright 125 项通过。安装后宿主、指南与 MCP 协议复验 94 项通过。
- Cursor CLI 强制安装 0.0.58。VSIX 内 88 个扩展文件与仓库、构建和安装目录一致，忽略安装时写入的清单元数据。已安装 MCP 离线发现 72 个工具、80 个 Prompt、6 份资源，核对双模式入口与 resume_test_run。使用生产构建配置和已安装资源在临时宿主验证 12 份文档、示例同步及本地修改备份。
- 使用仓库 SSH 推送地址，远端 main 和附注标签 v0.0.58 的核验记录见本地 artifacts/v0.0.58-install-report.json。未重载活动 Cursor 窗口，未操作 exio_app 或真实业务后端。

## 已连接 Flutter 的真实请求和人工登录（2026-12-23，开发阶段）

- 用例 v2/v3 支持 `mode: real_api` 和 `requiresLogin`。测试在暂停 Mock 后等待确认，等待不消耗用例执行预算，setup 后重建网络观察窗口。已连接业务批次共享空规则环境，预检后串行执行，沿用统一 HTML 报告。独立 runner 禁止将真实用例当成 Mock 执行。
- 类型检查、构建和格式检查通过。Vitest 全量 1095 通过，默认 Chromium 缺失跳过 1 项，指定本机 Chrome 后对应文件 3 项全部通过。Playwright 125 项通过。扩展集成测试用替身验证已激活 Mock 的隔离与恢复、登录等待和两种确认入口、取消、断线、重复用例、未执行与空结果 HTML。覆盖 MCP 协议、离线 Prompt、随包手册及示例同步与编译。
- 补齐宿主手册的双模式对照、同一操作的两个示例、真实套件登记和登录交接，同步仓库、初始化、Viktor、MCP 工具与离线提示。临时宿主验证最小 launch、两套件共存与分别选择、手册和真实示例差异备份。vsce ls 已核对随包文件，改动行的 29 个本地链接及锚点通过检查。
- 文档更新后构建、类型和格式检查通过。指定本机 Chrome，限制 3 个 worker 的 Vitest 全量 76 个文件共 1097 项通过。最后核对手册按钮文案后，宿主、MCP 协议和离线指南 69 项复验通过。
- 初次并发验证中两项 MCP 会话发现超时，单跑和限制 3 个 worker 的全套复验均通过。未启动业务 App、未验收真实后端与设备、未修改 exio_app 或同步到实际宿主，未发版安装。

## 严格 Mock 隔离宿主与 EXIO 一键测试（2026-12-22，本地修复，未发布）

- 安装后补验：原窗口在「选择业务套件」报 `Unrecognized key: isolatedHost`，当时 VM 未连接、启动未开始。仅重启该窗口的扩展宿主，重新打开 Flutter Pilot 并关闭失效旧面板后，业务测试显示 6 套 39 例。实际点击选择器列出 13 套，原 6 套勾选无误，取消退出未改配置。新会话 MCP 列出 13 套 78 例。此轮未再次触发运行。

- 旧 EXIO 会话的 `list_debug_tests` 复现 `ENOENT realpath .../main_flutter_pilot.dart`。新增显式 `isolatedHost` 声明，目录查询不要求生成入口。批次锁内复制 Git 工作文件，选择并应用补丁，校验副本内入口，离线解析依赖并从副本运行，清理与报告沿用原项目。旧手工脚本预检和现货附加补丁离线准备通过，未执行现货套件。
- 修复入口后首轮 742389d3-f11a-44af-afd8-a501452dd7db 因 OTC 未覆盖的 GET 停止。核对隔离现场和业务读取链路后，公共 Scene 补充初始空活跃、历史订单与成交 GET，023 专用规则仍优先。安装版一键业务批次 49046195-45eb-415b-8952-3226df4573a6，汇总 quick-e3ccaeb1-8a64-4fef-adee-940f3d7b6e81。专用 iOS 模拟器一次冷启动，OTC 24 例和 Home 15 例、175 项断言通过，1594/1594 HTTP 命中，104 张截图，39 例清理完成，simulator_confirmed 且临时副本已删除。只验证严格 Mock 场景，不覆盖真实后端。
- 类型、格式、构建、77 文件 Vitest 1096 通过 1 跳过，追加扩展 MCP 缺入口查询回归单独通过，测试中心与独立批次 Playwright 4 项通过。宿主示例与差异备份测试、EXIO 手册同步和离线工具描述、同名 Prompt、capabilities、overview、workflow 验证通过。按授权备份并覆盖安装 Cursor 0.0.57，源码或构建、VSIX 和安装目录 88 文件一致（忽略安装元数据）。本地包 SHA256 为 afa2e4ad991c6d22ef9b78c44a4c5d15d1529d52d1159df806f7977b4c1019cf。未重载 IDE，原窗口 MCP 仍报 DEBUG_UNAVAILABLE，未验收重载后的实际按钮。

## 0.0.56 发布验收（2026-12-22）

- main 发布 Viktor 集成提示词与宿主指南。类型、格式、构建、124 项 Playwright 通过。Vitest 首轮 1088 通过、1 跳过、2 失败（代理快速重连和 MCP 代理状态），单独串行复跑 extension.test.ts 全部 105 项通过，未确定首次失败原因。
- Cursor CLI 强制安装后确认版本及 87 个文件一致，清单忽略安装元数据。复验宿主同步、备份、示例与协议共 68 项通过。已安装 MCP 离线发现 71 工具、79 Prompt、6 资源，读取 capabilities 和 overview 中的 Viktor 导航。未重载窗口，未实机验证业务流程。
- main 与附注标签 v0.0.56 的推送和远端核验结果见本地 artifacts/v0.0.56-install-report.json。

## 0.0.55 发布验收（2026-12-21）

- 先按用户要求将 origin/codex/zero-intrusion-vm 快进到 main 并推送，核实两个远端引用均为 3dd9e3f。基于此版本整合三通道页面元素发现，保留 0.0.54 的 VM 修复与合并后的 Scene 文档。
- 类型、格式、构建、76 文件 1090 项 Vitest、124 项 Playwright 通过。安装后复验 89 项项目初始化与 MCP 测试，包含宿主手册、示例同步、备份和生产参数校验。
- Cursor CLI 强制安装 VSIX，核对 85 个扩展文件，清单忽略安装元数据。已安装 MCP 空 registry 返回 0.0.55、71 工具、79 Prompt、6 资源，验证新工具与同名、capabilities、flutter_ui 提示词。未重载活动窗口。原生仅 XML 夹具，未实机验收。main 与附注标签 v0.0.55 的远端核验见 artifacts/v0.0.55-install-report.json。

## 0.0.54 发布验收（2026-12-21）

- 修复 Flutter 预检、热重启采集和普通 VM WS 投递。首轮 VM 会话测试替身缺少 resume，补齐暂停、恢复方法及断言后全量复验通过：Vitest 75 文件 1086 项、Playwright 124 项、类型、格式、构建与打包。项目初始化夹具覆盖示例校验、手册同步和差异备份。
- Cursor CLI 强制安装 0.0.54，核对 VSIX 与安装目录 84 个文件（忽略清单安装元数据）以及构建和随包资源。空注册目录验证已安装 MCP：70 工具、78 提示词、6 资源，读取 capabilities 成功。未重载活动窗口，未重跑设备业务批次。
- origin/codex/zero-intrusion-vm 与附注标签 v0.0.54 的推送核验结果见本地 `artifacts/v0.0.54-install-report.json`。

## OTC 预检与同 URL WS 推送修复（2026-12-20，未发布）

- 修复不完整 `GIT_CONFIG_*` 导致的 Flutter/git 预检失败，并保留命令失败详情。普通 VM 的 `outboundContains` 可在握手尚未给出 URL 时选定唯一聊天连接；投递成功后记录事件 URL，供本轮 WS 断言匹配。热重启前暂停 VM 采集，失败时带上 Flutter 返回原因。
- 类型、相关单元测试和构建通过。EXIO 专用模拟器两轮全量 OTC 批次 `769aa1cb-7478-4b48-a81e-cb3ccf97c8f4` 与 `856c0f3c-4a01-4bbb-ba01-4dcabb6b6d55` 均为 24/24 通过，清理 `simulator_confirmed`。未升版、未安装、未重载活动窗口。

## 0.0.53 文档入口与一键测试说明（2026-12-20）

- 仓库文档收敛为当前使用入口。Scene 联调、操作格式、示例动作和目录存储统一写在 `docs/scene.md`。宿主手册补充一键测试和 `quick-test.json`，并随包同步示例 `example/quick-test.json`。MCP overview、workflow 和 capabilities 同步多个套件必须指定 `suites` 的范围。
- 类型、格式、构建通过。Vitest 74 个文件 / 1,081 项通过；首次全量运行中 `vm-ui-unicode` 因当前 shell 的 `GIT_CONFIG_VALUE_0` 缺失失败，清除该环境后全量复跑通过。工作台 Playwright 124 项通过。宿主初始化夹具验证示例、手册同步和差异备份；随包 `quick-test.json` 经生产 schema 校验。
- 本地 VSIX `artifacts/flutter-pilot-0.0.53.vsix`（SHA-256 `be56a36598b61510f277d373250b4cd304fd497ba979769004a8e934ae2cec62`）。Cursor CLI `--force` 安装后列表为 `flutter-pilot.flutter-pilot@0.0.53`。84 个分发文件与源码 / 构建、VSIX、安装目录一致（清单忽略 Cursor `__metadata`）。构建与安装桥接经真实 SDK stdio 离线核验 0.0.53、70 工具、78 Prompts、6 资源，overview / workflow / capabilities 均可读到 `quick-test.json`。未重载活动窗口，未跑真机业务回归。分支 `codex/zero-intrusion-vm` 与附注标签 `v0.0.53` 的远端核验结果见 `artifacts/v0.0.53-install-report.json`。

## 0.0.51 统一测试报告模板（2026-12-18）

- 修复一键测试自动打开旧版汇总页。批次、逐例、一键测试、独立看板与 E2E 会话共用新版 HTML 页面，保留执行范围、诊断和按批次编号的证据。已加入仓库核心约束。
- 类型、格式、构建、124 项 Playwright 通过。首次并行验证中代理控制重连测试读到 unneeded，独立重跑全量 Vitest 1,070 项通过，未修改该用例。使用 EXIO 现有 24 条执行记录验证一键报告检索、筛选、耗时排序、截图和日志链接，未重新触发业务测试。宿主初始化夹具验证示例、文档同步和差异备份。
- 本地 VSIX、Cursor 安装文件、离线 MCP 发现及远端 main 与附注标签 v0.0.51 的核验结果记录在 artifacts/v0.0.51-install-report.json。活动窗口由用户择时重载。

## 0.0.50 测试报告时间线与检索（2026-12-18）

- Flutter 和 Web 批次 HTML 支持用例导航、执行时间线、失败诊断、耗时明细与离线检索。逐例 HTML 保留完整记录，批次 JSON 索引继续压缩。无需迁移测试定义。
- 类型、格式、构建、1,068 项 Vitest 和 124 项 Playwright 测试通过。浏览器验证覆盖同名用例、失败诊断、组合筛选、清空、排序、窄屏和截图预览。宿主初始化夹具覆盖示例校验、手册同步与差异备份。
- 升版前同一报告实现已在专用 iOS 模拟器完成 EXIO OTC 回归：5 个套件，24/24 例、128 项断言通过，948/948 个 HTTP 请求命中 Mock，74 张截图，清理已确认。该批次没有实际失败用例；未在真机或升版后重复执行。
- Cursor 安装、VSIX 一致性、离线 MCP 和远端 main、附注标签 v0.0.50 的核验结果见本地 artifacts/v0.0.50-install-report.json。活动窗口由用户择时重载。

## 0.0.46 调试异常记录与继续执行（2026-12-17）

- 快照与普通截图仅在缓存调用被拒绝时尝试一次同 isolate 重建。MCP 显示最近 20 条工具异常；独立批次默认在可恢复错误且清理完成后继续。协议测试覆盖连续读取失败后继续查询网络，未在原业务设备复现问题。
- 类型、格式、构建、1,064 项 Vitest、31 项相关工作台测试通过。Cursor CLI 安装 0.0.46，VSIX 中 63 个构建与资源文件与源码构建和安装目录一致。安装版离线发现 70 个工具和 78 个 Prompt。宿主手册、示例同步与差异备份通过项目夹具验证，未重载活动窗口。
- 远端 main 和附注标签 v0.0.46 的核验结果见本地 artifacts/v0.0.46-install-report.json。

## 0.0.40 独立回归运行环境复用与点击提速（2026-12-15）

- 类型、格式、构建、1,048 项 Vitest 和 122 项工作台 Playwright 测试通过。
- 专用 iOS 模拟器连续三轮 EXIO 46/46，每轮一次冷启动、174 张截图、HTTP 全部命中 Mock，逐例清理确认。平均 4.284 秒，仍有 8～10 条超过 5 秒。逐轮数据见 [CHANGELOG](../../CHANGELOG.md)。
- Cursor 安装、包文件一致性、离线 MCP 发现和远端引用核验记录见 artifacts/v0.0.40-install-report.json。

## 0.0.39 回归提速与分阶段计时（2026-12-15）

- 专用模拟器快速探测、UI 并行预热、连续帧检查和单图保存优化。EXIO 同配置完整截图回归 46/46，239 项断言、160 张截图，1280 次请求全部命中，清理确认。总耗时 337.4 → 260.8 秒，其中用例执行 238.2 → 233.6 秒，启动存在波动。
- 发布检查通过类型、格式、构建、121 项 Vitest 和 2 项工作台测试。Cursor 安装与文件比对、离线 MCP 发现、远端发布分支与附注标签核验结果见 artifacts/v0.0.39-install-report.json。

## 0.0.38 Flutter 滚动定位与业务套件合批（2026-12-15）

- 修正批次清理未确认时的套件状态，异步点击测试按实际计数等待。类型、格式、构建、1,041 项 Vitest 与 122 项工作台测试通过。
- 专用 iOS 模拟器 VM 注入成功，旧测试读取精简就绪结果中的文字失败。更新断言后复测遇到 Xcode 初始化阻塞，停止本次设备查询。独立 Flutter Widget 测试通过列表 offset 800、PageView pageIndex 1 和第二页可见性检查。完整 iOS、TabBarView 和宿主业务合批未验收。
- Cursor 安装、文件一致性、离线 MCP 发现及远端分支和附注标签核验结果见 `artifacts/v0.0.38-install-report.json`。

## 0.0.37 测试计时、套件选择与帧等待（2026-12-15）

- 类型、格式、构建、1,037 项 Vitest 和 122 项工作台测试通过。VM 在预等待中断开时点击次数为零，点击中断开时只派发一次。
- 专用 iOS 模拟器通过 58 项 Flutter UI 检查，覆盖连续调度 20 帧后更新。退出时 Flutter 提示临时 dill 文件缺失，命令退出码为 0。EXIO 52 条用例通过预检，本次未执行完整业务回归。
- Cursor 安装、文件一致性、离线 MCP 发现及远端分支和附注标签核验结果见 `artifacts/v0.0.37-install-report.json`。

## 0.0.36 测试目录、流程图与宿主手册（2026-12-14）

- 类型、格式、1,033 项 Vitest 和 122 项工作台测试通过。万条用例压测及 IDE 联动见本文件同日记录。本轮未重跑真机业务测试。
- Cursor 安装、离线 MCP 发现、发布分支与附注标签推送的核验结果见 artifacts/v0.0.36-install-report.json。

## 0.0.35 分类批量测试与时间线（2026-12-14）

- 批量测试按执行次序展示状态，普通失败且清理确认后继续，汇总报告保留失败原因。模拟批次验证跨套件续跑，EXIO 尚未在模拟器完成本轮全流程验收。
- 类型、格式、构建、1,019 项 Vitest、121 项工作台测试和 54 项代理测试通过。Cursor 安装 0.0.35，104 个文件与工作区及 VSIX 一致，清单忽略安装元数据。离线 MCP 发现 66 个工具、74 个提示，成功读取 capabilities。
- 分支 codex/flutter-pilot-independent-test-runner 和附注标签 v0.0.35 的远端核验见 artifacts/v0.0.35-install-report.json。

## 0.0.34 专用测试模拟器与侧栏修复（2026-12-14）

- 独立运行器、测试看板和模拟器验证脚本共享 iOS 专用设备检查。跨运行时只接受唯一 Flutter Pilot Test 的完整 UDID。只读实机枚举验证专用设备通过、日常设备拒绝。外部工具手动建机不受插件控制。未运行真实业务 App。
- 侧栏启动独立于 Scene 加载，保留显式预检和确认转换。67 个文件共 1,012 项 Vitest、120 项工作台、54 项代理测试通过，类型、格式与构建通过。
- Cursor 安装 v0.0.34 后 104 个文件与 VSIX、工作区一致，清单忽略安装元数据。离线 MCP 核对 66 个工具、74 个提示和 run_debug_suite 约束。未重载活动 IDE。发布分支 codex/flutter-pilot-independent-test-runner 与附注标签 v0.0.34 的远端核验保存在 artifacts/v0.0.34-install-report.json。

## 0.0.33 发布独立运行器、测试中心与工作台优化（2026-12-13）

- 从 0.0.32 递增到 0.0.33。核对打包清单时发现 dist 里另有本机诊断脚本，保留原文件，改用 `.vscodeignore` 限定 8 个正式构建产物。后续新增构建入口时同步维护分发清单。
- 本轮 66 个文件 / 1,005 项 Vitest、120 项工作台 Playwright、54 项代理测试全部通过。类型、工作台严格索引、格式、构建与 diff 检查通过。
- Cursor CLI 强制安装 `artifacts/flutter-pilot-0.0.33.vsix` 并确认扩展版本。104 个文件与源码或构建及安装目录一致（清单忽略 `__metadata`）。核对原用户级桥接文件和旧版安装文件一致后，原子更新 `~/.flutter-pilot/mcp/bridge.cjs`。构建、Cursor、用户级入口均离线返回 0.0.33、66 个工具、74 个 Prompts 和 6 个资源，全部 Prompt 可读取。未重载活动窗口。
- 安装核验见 `artifacts/v0.0.33-install-report.json`。本次推送的分支 `codex/flutter-pilot-independent-test-runner` 与附注标签 `v0.0.33` 的远端引用及提交核验见 `artifacts/v0.0.33-release-report.txt`。验收边界见本文件。

## 独立运行器的截图报告

- 宿主在套件文件显式启用 `reportScreenshots`。截图绑定本轮已就绪的用例与代次，保存时限和文件体积有界。失败截图在清理前尝试，采集异常保留为独立记录。HTML 与 PNG 同目录归档。

## 0.0.32 发布 Web Scene 工作台修复（2026-12-01）

- 发布前远端 main 和最新标签为 0.0.31，本地 Cursor 安装 0.0.30；合并远端启动器修复后补丁递增至 0.0.32，同步清单、lockfile、README、CHANGELOG 和 VSIX 路径。
- 本轮 59 个文件 / 908 项 Vitest、114 项工作台 Playwright，类型、格式、构建和 diff 检查通过。分发包 `artifacts/flutter-pilot-0.0.32.vsix`；安装与离线 MCP 核验、远端 main 与附注标签核验分别记录在 `artifacts/v0.0.32-install-report.json` 和 `artifacts/v0.0.32-release-report.txt`，验收边界见本文件。
- Cursor CLI 已强制安装并确认 `flutter-pilot.flutter-pilot@0.0.32`；96 个扩展文件与源码或构建及安装目录一致（清单忽略 Cursor `__metadata`），两份 MCP bridge 离线均发现 62 工具、70 Prompts、6 资源且版本为 0.0.32。远端引用由本轮发布报告核验；不重载活动 Cursor 窗口。

## 0.0.30 本地 Web Scene 工作台修复（2026-12-01）

- Web 场景选择唯一明确托管 Page 或在多 Page 时手动选择；未创建页面时由显式按钮打开新隔离 Context 和指定 URL，再使用返回的 Page 身份运行。保留默认秘密参数的脱敏逻辑，Web 运行进度与详情在场景操作区显示；普通 Chrome 不附着、不自动操作。
- 回归：Scene 工作台 19 项通过，扩展 / 浏览器 / Workflow 四个测试文件 157 项通过。Admin 托管浏览器的两份真实本地填表 Scene 已各完成六步，未提交登录。此为本地修复，不代表发布新版本或真实网关联调。

## 0.0.31 Web 启动 Node.js 兼容性修复（2026-11-26）

- Web 启动读取 `engines.node` 并使用匹配版本，支持机器级用户设置 `flutterPilot.webNodePath`。pnpm 脚本参数直接传递。
- 用 Admin 的 `dev:mock` 和真实 Node 22.22.2 验证启动、首页和原生 Mock 收件箱。发布和 Cursor 安装的核验记录见本文件。

## 0.0.30 Web 启动项接入普通浏览器 HTTP Mock（2026-11-25）

- `mockSceneId` 显式绑定已有 HTTP Scene，启动器在服务器就绪后创建专用 Mock 地址，工作台及侧栏可打开或复制；停止、退出及关闭会话时关闭入口。
- Admin 的真实 Cursor 工作台加载 0.0.30 后点击启动，原用户 Chrome 标签页访问该地址，演示管理员登录成功并展示四条待审核申请。Flutter Pilot 输出确认登录、申请列表和详情规则均返回 200；原端口登录 POST 为 404。
- 类型、格式、904 项 Vitest、111 项 Playwright 与 VSIX 打包通过。安装及远端核验见本文件。

## 0.0.29 普通浏览器本机 HTTP Mock（2026-11-25）

- 命令面板显式选择本机 HTTP 开发 URL 和 Scene 快照，专用 loopback 端口按上游 hostname 使用项目规则，独立持有 JSONata 状态。未命中转发到固定开发服务器；不改系统代理、证书、业务源码或原有运行目标。
- Google Chrome 158（无浏览器拦截）复验 Admin 正常登录及申请列表、邀请、跨标签页模拟收件箱、设密与首次登录。直连原端口登录 API 为 404。901 项 Vitest、111 项工作台 Playwright、类型、格式、构建、VSIX 与 Cursor 安装一致性和离线 MCP 通过。发布证据见本文件。

## 0.0.28 发布（2026-11-25）

- 补丁版本包含 Web / Flutter 启动端口冲突恢复和插件版本显示。896 项 Vitest、111 项 Playwright、类型、格式与构建通过。发布前修正了规则防覆盖集成测试的代理启动同步竞态。
- 本地 VSIX、Cursor 安装、离线 MCP 核验与远端引用记录见本文件对应版本。活动 Cursor 窗口在调试方便时重载。

## 插件版本显示（2026-11-25）

- 工作台项目名旁和活动栏侧栏底部共用当前扩展宿主清单的版本号。工作台在 390px 宽度仍显示版本。侧栏 Chromium 渲染检查覆盖 320px 下无项目和多项目，版本均只显示一次。

## Web / Flutter 启动端口冲突恢复（2026-11-25）

- 侧栏和工作台在启动冲突时为当前启动项显示「结束进程并重新启动」。确认弹窗展示本机地址、进程名和 PID。扩展重新核对启动配置和监听进程身份，等待端口释放后调用原启动链路。Flutter 复用 IDE 启动前置检查，现有已确认会话优先复用。
- Web 检查 URL 对应的 TCP 端口。Flutter 检查 `toolArgs` 中显式配置的本机 VM Service 和 DDS 端口。无法唯一确认监听进程时保留提示。
- macOS 真进程夹具验证 Web 脚本重启、Flutter IDE 启动交接、确认取消和进程替换后拒绝终止。896 项 Vitest、110 项 Playwright、类型、格式和构建检查通过。Flutter 模拟器、Linux 和 Windows 实机待验收。

## 0.0.27 托管浏览器有状态 HTTP Mock（2026-11-25）

- Scene 规则使用 JSONata 2.2.2 生成响应并可更新 Context 内的 JSON 状态。工作台可维护规则，MCP 可激活和读取实际命中。VSIX 提供生产 HTTP 拦截器的独立 Playwright 测试入口。
- Admin 项目迁移了登录、邀请设密、账号管理、审批、资格、暂停恢复和 CMA 读取。独立 Admin MCP 使用同一规则和 Chromium Worker 核对三种可用身份、停用账号、错误密码和跨入口拒绝。新请求验收需要核对实际响应、命中规则及最终 UI，并排除导航取消的请求。
- 分发包、Cursor 安装核对与附注标签核验的记录见本文件。活动 Cursor 窗口在调试方便时重载。

## 0.0.26 发布、Cursor 安装与推送（2026-11-25）

- 版本、lockfile、README / CHANGELOG 与 VSIX 路径同步至 0.0.26。发布内容包含 HTTP JSON 请求体匹配、工作台配置，以及 MCP 网络正文查询指引与目标历史清理。
- 发布回归包括 886 项 Vitest、109 项工作台 Playwright、32 项托管 Chromium HTTP、32 项 Dart Dio VM，以及类型、格式和打包检查。开发期另验证 iOS Flutter 和真实 mitmproxy 集成，详见请求体匹配记录。
- Cursor CLI 使用 `--force` 安装 `artifacts/flutter-pilot-0.0.26.vsix`，包和安装文件比对与离线 MCP 发现见 `artifacts/v0.0.26-install-report.json`。远端 main 与附注标签 `v0.0.26` 的核验见 `artifacts/v0.0.26-release-report.txt`。活动窗口可在调试方便时重载并重连 MCP。

## HTTP Mock 请求体匹配（2026-11-25）

- 规则编辑器「更多匹配条件」支持编辑两类 JSON 配置，API 目录提示只显示字段名。Vitest 57 文件 / 886 项通过，补充 MCP 示例后定向 39 项通过。类型和构建通过，工作台 Scene 回归 6 项通过。托管 Chromium HTTP 32 项、Dart Dio VM 32 项、iOS Flutter 模拟器 9 项及真实 mitmproxy 登录集成用例均通过。正确凭证和尾部多换行的失败凭证分别验证规则 ID 与响应；Flutter 示例源码哈希一致。

## MCP 网络详细查阅与当前目标历史清理（2026-11-25）

- MCP 工具说明、同名 Prompt、capability routes、离线指南及 docs/mcp.md 已同步：HTTP get_request 展示可用原始/生效请求与响应详情及 truncated；WS includeBodies:true 按目标 total 分页，省略 connectionId 并指定 inbound 可读取当前目标所有服务端推送正文。截断、采集前流量、超大响应边界均明确提示。
- 新增 clear_network_history，支持当前项目目标的 HTTP、WS、all，并要求 confirm:true；不提供跨项目清理。proxy 的 ws/all 在执行删除前拒绝；all 按域并行清理并返回部分失败信息。清理 HTTP 保留 API 目录；清理 WS 删除所有消息和已关闭连接元数据，保留在线连接。历史留在 IDE 私有存储，按工作区路径隔离，不新增仓库历史文件或 .gitignore 规则。
- 验证：56 个 Vitest 文件 / 881 项通过；最终 Prompt/schema 变更后再跑 mcp-network、mcp-guide、mcp-transport 共 3 文件 / 62 项通过；`npm run typecheck` 及 `npm run format:check` 通过。未执行 UI、真实 Flutter/Web 浏览器运行时、MCP 客户端安装验收；未发布、提交或安装。

## 0.0.25 发布、Cursor 安装与推送（2026-11-17）

- 按用户默认发布约定交付侧栏状态/启动入口，以及 0.0.24 扩展无法激活的修复。发布前远端 main、最新 tag 与 Cursor 安装版均为 0.0.24；版本、lockfile、README / CHANGELOG 和 VSIX 路径同步为 0.0.25。
- 本轮验证：56 个测试文件 / 877 项 Vitest、109 项工作台 Playwright、类型、格式、diff 检查与打包通过。日志 `artifacts/v0.0.25-{unit,ui,typecheck,format,package}.log`。未复跑 Web 依赖、浏览器代理夹具、Flutter 模拟器或真实模型客户端。
- 发布产物 `artifacts/flutter-pilot-0.0.25.vsix`（SHA-256 `c34edcd6570a83f987e3ecfa72fa646f776ef440f48783cdc7a4547d6ee512c1`）。Cursor CLI `--force` 安装成功，列表为 `flutter-pilot.flutter-pilot@0.0.25`。95 个分发文件与源码 / 构建、VSIX、安装目录一致；vsce 将 `LICENSE` 记为 `LICENSE.txt`，内容一致，安装 manifest 仅排除 Cursor `__metadata`。构建与安装桥接经真实 SDK stdio 离线核验 0.0.25、61 工具、69 Prompts、6 资源。报告 `artifacts/v0.0.25-install-report.json`。
- main 提交与附注标签 `v0.0.25` 常规推送；远端引用核验见 `artifacts/v0.0.25-release-report.json`。不发布扩展商店。活动 IDE 由用户方便时 Reload Window 并重连 MCP；不自动重载。

## 0.0.24 发布、Cursor 安装与推送（2026-11-17）

- 按用户默认发布约定交付项目启动入口与浏览器准备修复。发布前远端 main、最新 tag 与 Cursor 安装版均为 0.0.23；版本、lockfile、README / CHANGELOG 和 VSIX 路径同步为 0.0.24。下方“源码未发布”章节保留实现期间历史状态，本节覆盖其发布限制。
- 本轮验证：130 文件 / 874 项 Vitest、109 项工作台 Playwright、类型、格式、diff 检查与打包通过；Web 依赖生命周期 5/5。日志 `artifacts/v0.0.24-{unit,ui,typecheck,format,package,web-dependencies,verify}.log`。
- 发布产物 `artifacts/flutter-pilot-0.0.24.vsix`（SHA-256 `1b9a578ad9a62ff805d9f92c7b5a5a4f685ec062c6315b074ed31e904cc80313`）。Cursor CLI `--force` 安装成功，列表为 `flutter-pilot.flutter-pilot@0.0.24`。95 个分发文件与源码 / 构建、VSIX、安装目录一致（manifest 排除 Cursor `__metadata`）。构建与安装桥接经真实 SDK stdio 离线核验 0.0.24、61 工具、69 Prompts、6 资源。报告 `artifacts/v0.0.24-install-report.json`。
- main 提交与附注标签 `v0.0.24` 常规推送；远端引用核验见 `artifacts/v0.0.24-release-report.json`。不发布扩展商店。活动 IDE 由用户方便时 Reload Window 并重连 MCP；不自动重载。
- 本轮不复跑 Flutter 模拟器、Android / 真机、完整 Web HTTP/UI/WS/E2E 代理夹具及真实模型客户端；`test:web:proxy` 因未设置绝对 `MITMDUMP` 未运行。先前实现期 Web 依赖与浏览器 receipt 证据保留历史范围。

## 0.0.23 审核、发布与 Cursor 安装（2026-11-17）

- 按用户“审核修改，有问题就修复，没问题就发布一个新版本”的授权交付 Flutter / Web 统一运行时。发布前源码、远端最新 tag 和 Cursor 安装版为 0.0.22；版本、lockfile、README / CHANGELOG 和 VSIX 路径同步为 0.0.23。
- 审核修复两处：直接浏览器只读查询取消 / 超时错误保留 uncertain 锁；扩展 MCP 的 Web 运行查询 / 取消提前进入 Flutter 分支。新增五种直接工具锁回归、四种认证 IPC 分发回归，以及 HTML / React / Vue 真实取消检查。真实写入未确认仍阻止重放，失联报告保留原 target。
- 本轮验证：54 文件 / 861 项 Vitest、108 项工作台、51 项 Python 代理（显式私有 MITMDUMP，0 skipped）、真实浏览器代理 34、HTTP 31、UI 74、WS 22、业务测试 29、SDK stdio 23 项通过；类型、格式、构建和 diff 检查通过。日志为 `artifacts/v0.0.23-*.log`，浏览器详细结果由日志引用至本轮带时间戳报告。
- 发布产物为 `artifacts/flutter-pilot-0.0.23.vsix`。Cursor CLI 使用 `--force` 安装；逐项核对源码 / 构建、VSIX 与安装文件（安装 manifest 仅忽略 Cursor 注入的 __metadata），并用真实 SDK 离线读取全部 61 工具 / 69 Prompts。固定 bridge 原子同步，安装哈希与核验结果保存 `artifacts/v0.0.23-install-report.json`。
- 当前发布分支为 `codex/web-flutter-unified-runtime`，以附注标签 `v0.0.23` 常规推送；远端分支、标签解引用与 HEAD 的核验结果保存 `artifacts/v0.0.23-release-report.json`。本地 VSIX 发布，不涉及扩展商店或合并 main；活动 IDE 由用户方便时重载并重连 MCP。
- 此轮审核重新验证受控 Chromium 与代理夹具，未复跑 Flutter 模拟器、Android / 真机及真实模型客户端；先前 phase-07 设备 / Agent 证据保留历史范围，不计入本轮复验。不修改业务项目、用户设备、系统代理或系统 CA。

## 指定 0.0.23 本地安装（2026-11-17）

- 用户要求将 0.0.23 安装到本地，沿用 Cursor CLI 安装约定。当前 main 仍为 0.0.21，从已有 v0.0.23 标签（`b02fdeabc00c152a257d9a832ca1b6d643c3132b`）导出临时源码，保留工作区及既有修改。
- 临时目录 npm ci、类型检查、构建和 VSIX 打包通过；Cursor CLI --force 安装成功，列表确认 `flutter-pilot.flutter-pilot@0.0.23`。94 个分发文件与标签源码 / 构建、VSIX、安装目录一致（清单排除 Cursor 元数据，LICENSE 按 VSIX 命名映射）。
- 安装桥接经真实 SDK stdio 离线验证版本 0.0.23、61 工具、69 Prompts，capabilities 和全部资源读取成功。证据 `artifacts/cursor-install-2026-11-17.json`，包为 `artifacts/flutter-pilot-0.0.23.vsix`。
- 未重载活动 Cursor 窗口；用户方便时执行 Developer: Reload Window 加载新版，并按需重连 MCP。本轮未提交、推送或进行业务 App / 设备验收。

## 项目启动入口与 Web 浏览器接通修复（2026-11-17，源码未发布）

- 新增 `.flutter-pilot/launch.json` v1：`web` profile 只允许工作区内相对目录、固定 npm/pnpm/yarn/bun、`package.json` 已声明脚本和无 shell 参数；`flutter` profile 只引用现有命名且唯一的 Dart Debug 配置。首次创建会从 Web 声明与 `.vscode/launch.json` 生成建议，之后始终以项目文件为准。
- 工作台「连接与诊断 → 项目启动」可选择 profile、启动/停止、重新读取和打开 launch.json。Web 启动等待配置 URL 就绪并保留有界日志，关闭工作区时终止自有进程；Flutter 复用现有 IDE Debug 启动与活动会话停止。
- 截图中的 “Browser preparation cancelled or timed out” 已归因：本机访问 Playwright CDN 下载 Chromium 158 时持续 `ECONNRESET`，旧实现最终使用同一句混合取消与超时。现在区分取消、15 分钟超时和下载/安装失败；安装 Playwright 运行时后优先使用本机 Google Chrome/Chromium/Edge/Brave，以隔离临时 Profile 启动并跳过 190 MB Chromium 下载，仅无受支持系统浏览器时下载私有 Chromium。
- 验证：874 项 Vitest、109 项工作台 Playwright、类型、格式、构建、Web 依赖 5/5、Web HTTP 31/31、Web UI 74/74、WebSocket 22/22、Web E2E 29/29 通过。实际 Chrome fallback receipt 指向 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`，source=system。`test:web:proxy` 因未设置绝对 `MITMDUMP` 未运行；未安装或重载活动 Cursor，需重新打包安装后在工作台验收。

## Flutter / Web 统一运行时完成（2026-11-17，源码未发布）

- 七阶段按顺序实现：目标/代次和状态隔离、Web 项目与真实代理、私有 Playwright/Chromium Worker、DOM actions/截图、WS/WSS、Test Case v2、双端与真实 Agent/分发验收。保留用户已有修改及项目身份；运行配置仍仅 Scene v2 目录和 tests.json v2。
- 全量 54 文件/852 项 Vitest、108 项工作台、Python 代理 51 项无跳过；真实浏览器代理34、HTTP31、UI71、WS22、业务29、依赖5；构建 stdio HTML/React/Vue23，真实 Codex0.167.0 加测后35；双端10项与真实 Flutter MCP19项通过。Flutter3.47.8/iOS27.0 独立模拟器：HTTP8、VM注入32、UI57；WS/WSS dart:io/web_socket_channel 四类连接、25条消息及重启/旧连接拒绝通过。详见阶段报告和最终命令/哈希清单。
- 独立 VSIX 核对 Worker、资源、锁清单及构建哈希，解包 bridge 离线61工具/69 Prompts；基线/最终启动时间、RSS、包体积保存测量报告，不承诺 SLA。未启用 Web 时不准备或启动浏览器。
- 本轮自有模拟器 `77F5D8FE-0D9E-4282-86A1-AF9899BBFE6D` 用完关闭删除；临时 App/Profile/CA/端口/Worker 清理，示例 lockfile 恢复。未修改用户业务 App、已有模拟器、系统信任、Agent 配置或活动 IDE。仅复用现有模型连接认证执行受限验收，凭据不写参数或报告。
- 不宣称 Android/真机、SSR、Flutter Web Canvas、跨端事务或真实后端交易通过；版本仍0.0.22，未提交、推送、tag、安装或发布。

## Flutter / Web 路线图建档（2026-11-16，尚未实现）

- 从干净的 main / `efc65160703fdf44aef200751a2dd1dfbb5292df` 创建并切换至 `codex/web-flutter-unified-runtime`。按用户要求保存最终目标、阶段目标、固定验收和 phase 文件，未启动产品实现。
- 当时路线图共 13 个文件，包含 G01–G10、架构取舍、支持范围、验收报告模板、7 个 phase 和进度文件；36 项实施任务、53 条必需验收，基线 v1。全部 phase 为 `not_started`，下一阶段 phase-01，未创建通过报告。
- 校验通过：7 阶段依赖顺序、阶段/文档/状态一致性、53 个验收 ID 唯一且与 JSON 一致、10 个目标映射、17 个路线图内链接及 npm 命令分类；7 个拟新增脚本明确标为尚不存在。新增 Markdown / JSON 的 Prettier 检查及 `git diff --check` 通过。
- README 与项目记忆补充规划入口。此次为文档改动，未运行产品回归，也不宣称 Web、真实浏览器或双端业务验收通过；未提交、推送、发布或安装。

## 0.0.22 发布、Cursor 安装与验证（2026-11-16）

- 按用户默认发布约定交付 Scene v2 目录存储及子代理审核修复。发布前远端 main、本地 HEAD / 最新标签、Cursor 安装版均为 0.0.21；版本、lockfile、README、CHANGELOG 和 VSIX 路径同步至 0.0.22。下方“源码未发布”章节保留实现和审核期间的历史状态，本节覆盖其发布限制。
- 发布验证：49 文件 / 802 项 Vitest、105 项 Playwright、类型、格式与构建通过；Python 代理 51 项检查结束，23 项因环境条件跳过。日志 `artifacts/v0.0.22-{unit,ui,typecheck,format,package,proxy}.log`。同规模复验 1000 Scenes / 20000 规则 / 5000 actions / 84,000,000 字节正文，冷加载 4236.7 ms、热加载 1766.7 ms、搜索 1.24 ms，列表正文读取 0；本机实测，无 SLA。
- `artifacts/flutter-pilot-0.0.22.vsix` 经 Cursor CLI --force 安装成功；68 个分发文件与当前源码 / 构建、安装目录一致。生产构建、安装构建及固定 bridge 均用真实 MCP SDK stdio 在隔离注册目录离线核验 0.0.22、51 工具、59 Prompts、6 指南；读取全部 Prompts、分页 schema、指南资源一致性和 v2 迁移 / 事务 / 分页产物标记。核验报告 `artifacts/v0.0.22-install-report.json`，固定 bridge 原子更新，无需重启既有客户端。
- 发布使用 main 提交及 v0.0.22 附注标签，常规推送后核验远端引用，执行结果记录于 `artifacts/v0.0.22-release-report.json`；不发布扩展商店。活动 Cursor 窗口和现有 MCP 客户端保持运行，由用户方便时重载窗口并重连加载新版。
- 旧业务 `scenes.json` 不会自动转换；运行命令“Flutter Pilot: 迁移 Scene v1 到 v2”显式预检 / 迁移，保留旧文件，新工作区首次由用户选择激活。详见 `docs/scene.md`。本轮安装不修改业务项目配置、不启动业务 App、真实 IDE GUI 或设备；协议验证不等于实际业务设备验收。

## Scene v2 子代理审核与异常修复（2026-11-16）

- 分别由子代理审查存储 / 事务、运行快照 / 错误隔离、工作台 / MCP，并在修复后独立复审恢复路径。修复坏事务日志误删越界文件、回收进程再次崩溃阻塞、恢复预检后临时文件被改仍覆盖目标、超限资源发布日志后堵塞库，以及 FIFO 读取阻塞。日志全量预检、逐项指纹复查、可恢复锁声明链与发布前限额校验均有异常回归；冲突保留现有目标、人工临时文件和日志。
- 修复私有激活 JSON / 派生缓存损坏影响有效源库、坏 Scene 阻止健康 Scene 新增规则、导入全局重复 ID、规则排序 / 删除缺根清单指纹、保存外置引用缺正文预检。Mock 的 scenario 组约束与整组执行限额在扫描 / 快照预检，非法组合保存前拒绝。
- 导出持同一项目锁并复核整包资源指纹，保留无 action 的 targets 和名称前后空白；补迁移 / 导出回归。修复代理提交删除后失联时错误宣称停用、正文预览发现损坏但运行未提示 stale；保留最后有效配置并显示过期。临时 WS CRUD 按 ID 路由，恢复生产 schema、激活 Scene、在线 attached 连接和重复 ID 检查。
- 工作台修复同 action 详情刷新后无法再次运行、延迟搜索丢字 / 逆序页覆盖、关闭详情后迟到正文重开编辑器；展示 blocked 原因。分页查询序号由宿主回传，详情 / 资源同时验证请求与版本。扩展整合旧用例改为等待实际错误终态，移除其依赖固定 5 ms 的断言窗口。
- 最终验证：49 文件 / 802 项 Vitest 全量通过；105 项 Playwright 全量通过；类型、全仓格式、构建与 diff 检查通过。独立恢复补丁复核 17 项通过。规模复验仍为 1000 Scenes / 20000 规则 / 5000 actions / 84,000,000 字节正文：冷 3320.1 ms、热 1690.5 ms、搜索 1.65 ms，列表正文读取 0、单项编辑读取 8、动作闭包 2 Scenes；仅本机该轮实测。
- 证据：`artifacts/scene-storage-review-{unit,ui,typecheck,format,build,recovery}.log` 和 `artifacts/scene-storage-scale.json`。文件系统限制：不遵守项目锁的外部进程仍可能在最终指纹核验与 rename 之间竞争，不能声称原子比较替换；本轮不做发布 / 安装或真实设备验收。修改保留在工作区，未提交。

## Scene 目录存储 v2（2026-11-16，源码未发布）

- 持久配置改为 `scenes/index.json` v2 根清单、Scene 清单、独立规则 / action、targets 与原始 UTF-8 正文文件；保留 BOM、中文、空字符串、特殊 ID、顺序与 secret。旧 scenes.json 只由显式迁移读取，CLI 和独立 IDE 命令均支持预检 / 正式转换，保留旧文件、拒绝覆盖目标、新库不激活。随包目录与 v2 自包含交换包经生产装配器比对一致。
- 摘要缓存按 Scene 分片，私有激活按工作区隔离；列表分页 / 搜索、详情与正文独立请求，序号与版本拒绝旧结果。HTTP / WS 编辑器保留读取指纹并通过独立保存确认关闭；测试参数按动作概要获取，支持来源不在当前页。普通网络 / 进度 state 不包含持久 Scene 定义或规则正文，历史名称通过 ID 轻量索引查阅。
- 动作只收集递归 call 与 targets；激活只装配所属规则及正文。测试 setup、主动作、模板化 Mock 选择在同一项目锁内装配，并传递同一冻结快照；磁盘编辑不改变本轮。损坏 Scene 与跨场景依赖隔离，根清单损坏或删除保留上次目录摘要（含重开），保留当前最后有效运行快照并标 stale；不创建空库掩盖旧数据或损坏目录。
- 跨进程写锁、关联正文指纹、多文件事务日志 / 临时文件 / 原子替换与恢复已覆盖外部编辑冲突、双进程竞争、写进程在日志发布后退出、部分替换中断及恢复中人工修改。删除 Scene 只移除清单映射，旧目录与旧正文保留供 Git 恢复，未引用文件不参与运行。调用深度、单次展开、设备锁与秘密脱敏保持。
- 验证：47 文件 / 770 项 Vitest 全量通过；102 项 Playwright 全量通过（含 3 项真实 v2 消息夹具）；TypeScript / Webview 类型、全仓格式、构建与 diff 检查通过。冻结测试快照后相关控制器 / 扩展整合 132 项复验通过；Python 代理 51 项检查结束，23 项因环境条件跳过。迁移 CLI 在隔离临时目录完成 --check / --apply（4 Scenes、7 actions），保留源文件；不修改业务项目。
- 规模数据：1000 Scenes、20000 HTTP 规则、5000 actions、外置正文 84,000,000 字节（约 80.1 MiB）；本机该轮冷加载 2922.5 ms、热加载 1563.4 ms、搜索 1.20 ms。列表正文读取 0；默认页 JSON 23,460 字节；单项编辑读取 8 个源资源，无关资源及根清单未重写；动作闭包仅 2 Scenes。耗时为本地文件系统实测，不承诺 SLA；冷 / 热阶段仍需核对元数据签名和文件状态。
- 证据：`artifacts/scene-storage-{unit,ui,typecheck,format,build,proxy}.log`、`artifacts/scene-storage-scale.json`、`artifacts/scene-storage-immutable.log`；规范及迁移入口见 `docs/scene.md`。版本保持 0.0.21，未提交、推送、发布或安装；未启动业务 App、真实 IDE GUI 或设备，运行行为依据控制器 / 协议与合成工作台验收，不宣称实际设备业务通过。历史设备和安装证据不代替本轮验证。

## 最新源码安装到 Cursor（2026-11-16）

- 用户要求安装最新代码；fetch 确认 main 与 origin/main 同为 `2efc298`，源码版本 0.0.21、工作区干净。本机 Cursor 扩展登记实际为 0.0.14，以本轮读取为准；重新安装当前源码，不递增版本。
- `npm ci` 补齐本地缺失依赖后，类型检查、构建、VSIX 打包及 48 项 MCP 指南 / 协议测试通过。协议测试首次被沙箱 Unix socket 限制阻止，授权在沙箱外重跑通过。
- Cursor CLI `--force` 安装 0.0.21 成功，47 个分发文件与当前源码 / 构建、VSIX 和安装目录逐项一致（清单排除安装元数据）。构建与安装桥接均通过真实 SDK stdio 离线核验：0.0.21、51 工具、59 Prompts、6 份指南，读取 capabilities 与全部指南成功。报告 `artifacts/cursor-install-2026-11-16.json`。
- 未重载活动 Cursor 窗口；用户方便时执行 `Developer: Reload Window` 加载本轮安装，已有 MCP 客户端按需重新连接。本轮只安装，不提交或推送；未进行业务 App / 设备验收。

## 0.0.21 发布、Cursor 安装与推送（2026-11-14）

- 按用户默认发布约定交付 Cursor MCP 适配与 Mock 场景全部主要区块 / 操作运行结果折叠。发布前远端 main、本地 HEAD / 最新标签与 Cursor 安装版均为 0.0.20，补丁递增至 0.0.21；manifest、lockfile、README、CHANGELOG 和 VSIX 输出路径同步。下方“源码未发布”章节保留发布前实现与验证历史。
- 本轮 777 项 Vitest / 46 文件、99 项 Playwright、TypeScript / Webview 类型、全仓格式、构建与 diff 检查通过；独立只读审核无 P0 / P1 / P2 问题。日志为 `artifacts/v0.0.21-{unit,ui,typecheck,format,build}.log`。Python 代理及真实设备逻辑未改动，本轮不重复设备、IDE GUI 或实际 Cursor Agent 端到端验收。
- 安装包 `artifacts/flutter-pilot-0.0.21.vsix` 使用 Cursor CLI `--force` 安装；分发文件与当前源码 / 构建及安装目录逐项一致。构建、安装及固定 bridge 均经真实 MCP SDK stdio 离线核验 0.0.21、51 工具、59 Prompts 和 6 份指南，包含 Cursor 适配导航及指南资源 / 工具一致性；安装构建含场景折叠与准确 Cursor 客户端握手。核验报告为 `artifacts/v0.0.21-install-report.json`。
- main 提交和附注标签 v0.0.21 常规推送，远端引用与提交信息记录于 `artifacts/v0.0.21-release-report.json`。本地 `.flutter-pilot/` 状态保留且不进入提交或安装包；不修改真实 Agent 配置，不自动重载活动 Cursor 窗口或重启已有 MCP 客户端，用户方便时重载并重连生效。

## Mock 场景页全部区块折叠（2026-11-14，源码未发布）

- 用户确认范围为 Mock 场景页。新增共享 `CollapsibleSection`，为运行状态、场景列表、场景详情、UI 操作、HTTP 规则、WS 规则提供独立标题开关；运行结果沿用前轮已有折叠。默认展开，按钮支持鼠标 / Enter / Space，并通过 aria-expanded / aria-controls 关联内容。
- 折叠通过 hidden 隐藏而不卸载子内容，保留搜索、模板展开、操作参数、场景名称和 WS 草稿；同场景状态刷新保持选择。标题保留数量与来源，运行状态的激活信息及 HTTP / WS 错误摘要仍可见。标题操作与折叠分开，新建 HTTP / WS 规则自动展开；非场景的 WS 页面沿用原有结构。
- 全量 99 项 Playwright、TypeScript / Webview 类型、全仓格式、构建及 diff 检查通过；其中两份场景测试 32 项通过。日志为 `artifacts/scene-panels-collapse-{ui,typecheck,format,build}.log` 及 `artifacts/scene-panels-collapse-related-ui.log`。已目视检查 `artifacts/scene-http-collapsed-{1280,390}.png`，并通过宽窄布局、滚动、独立折叠、键盘、草稿与新建自动展开回归；独立只读审查无待修复项。
- 本轮只改展示层，折叠不触发业务消息。保留此前 Cursor 适配及运行结果折叠，版本保持 0.0.20，未提交、发布或安装，未启动真实 IDE GUI 或业务 App / 设备。

## 场景操作运行结果展开与收起（2026-11-14，源码未发布）

- 运行结果标题改为原生 details / summary，保留名称、状态、操作来源和本轮 Mock；点击或 Enter / Space 控制消息、耗时、诊断与步骤详情。新运行默认展开，同一 runId 的刷新保留用户选择；步骤调用路径的嵌套展开独立处理。
- 运行中取消按钮放在折叠区域外，收起后仍可取消；状态提示文字直接随 details 的 open 属性显示，避免切换瞬间文字滞后。仅改变展示，不发送运行、重放或环境变更消息。
- 16 项 Scene 工作台 Playwright、类型检查、全仓格式、构建与 diff 检查通过；覆盖 1280 / 390px、鼠标 / 键盘、刷新、新运行和取消。已目视检查合成截图 `artifacts/scene-run-{collapsed,expanded}-{1280,390}.png`；日志位于 `artifacts/scene-run-collapse-{ui,typecheck,format,build}.log`。独立只读审查无待修复项。
- 保留此前未提交的 Cursor 适配改动；版本保持 0.0.20，未提交、发布或安装，也未启动 IDE GUI 或业务设备。

## Cursor MCP 适配（2026-11-14，源码未发布）

- 为 MCP Agent 适配增加 Cursor 卡片、项目 / 全局配置与增删改查消息。配置写入 `.cursor/mcp.json` 的 `mcpServers.flutter-pilot`，使用显式 stdio、Node.js 20+ 与固定桥接路径；保留其他服务和设置，支持 JSONC 注释 / 尾逗号及已有省略 stdio type 的兼容条目。冲突须显式修复，删除只允许本插件管理的服务，沿用原子写入与符号链接保护。
- 核对本机 Cursor 3.29.15 的 MCP 实现：SDK 客户端名为 `cursor-vscode`；项目与全局同名 stdio 配置可分别加载。适配状态不套用 Codex 的 shadow 规则，两个范围存在时提示可能重复；实际连接须匹配准确客户端名及配置范围，桥接自检不制造实际客户端连接状态。
- 工作台宽屏采用四卡片 2 × 2 布局，窄面板堆叠，增加 Cursor 启用 / 重连提示。README、MCP 文档、离线 `overview.agentAdapters`、`capabilities` 和同名 `get_usage_guide` Prompt 同步使用路径；工具 / Prompt / 指南数量仍为 51 / 59 / 6。
- 最终 777 项 Vitest / 46 文件通过，含 JSONC 最后修正后的 4 文件 147 项相关回归；93 项 Playwright、TypeScript / Webview 类型、全仓格式和构建通过。日志为 `artifacts/cursor-adapter-{unit,ui,typecheck,format,build}.log` 与 `artifacts/cursor-adapter-final-related.log`。已目视检查 `artifacts/mcp-cursor-1280.png`、`artifacts/mcp-cursor-390.png` 合成截图，四卡片可见且无水平溢出；独立只读审查未发现遗留问题。
- 扩展集成测试使用隔离 home / workspace、真实 MCP SDK stdio 与桥接，覆盖一键适配、打开配置、移除、自检与实际客户端的区分、准确客户端名、错误范围拒绝和断连状态清理；没有修改真实用户 Agent 配置、启动 IDE GUI、调用真实 Cursor Agent 或操作业务 App / 设备。本轮保持 0.0.20，未提交、发布或安装，已安装的 0.0.20 不包含本次源码改动。

## 0.0.20 发布、Cursor 安装与推送（2026-11-14）

- 根据默认发布约定交付当前 MCP 功能引导与品牌图标改动。远端 main、本地 HEAD / 最新标签和 Cursor 活动安装版均为 0.0.19，补丁递增至 0.0.20；manifest、lockfile、README、CHANGELOG 和 VSIX 输出路径同步。
- 本轮 763 项 Vitest / 46 文件、89 项 Playwright、TypeScript / Webview 类型、全仓格式、构建和 diff 检查通过。Python 代理 28 项通过、23 项因缺少 `MITMDUMP` 跳过；两个修改后的 smoke 脚本通过 Node 语法检查，未运行真实设备或 IDE GUI。
- 发布审查发现本仓库自动生成的 `.flutter-pilot/` 会进入 VSIX，已在 Git 与打包忽略中排除，保留本地配置；新图标、能力映射与内嵌 MCP 图标源码纳入交付。
- `artifacts/flutter-pilot-0.0.20.vsix` 已由 Cursor CLI `--force` 安装成功。47 个分发文件与当前源码 / 构建、安装目录一致；构建与安装桥接离线 SDK stdio 均通过，核验 0.0.20、51 工具、59 Prompts、6 份指南、初始化截图说明和内嵌 PNG 图标。现有固定 bridge 随安装同步并另作离线核验；证据为 `artifacts/v0.0.20-install-report.json`。
- 发布使用 main 提交与附注标签 v0.0.20，并常规推送；远端引用核验与提交信息记录于 `artifacts/v0.0.20-release-report.json`。活动 Cursor 窗口及已有 MCP 客户端未自动重载 / 重启，用户在调试方便时重载窗口并重连客户端加载新版；真实设备、模型路由与业务验收边界保持。

## 插件与 MCP 图标（2026-11-14）

- 新增 `resources/icons/`：插件使用折纸导航箭头与开放圆环，MCP 使用连接链环，共用深蓝底与蓝青配色。SVG 为可编辑源，PNG 分别为 512 × 512、256 × 256，另有 24px 活动栏及 MCP 单色版；原有图标保留。
- 插件清单、README、活动栏、工作台头部与 MCP 导航接入新轮廓。MCP 初始化通过 `src/mcp/icon-data.ts` 返回 PNG data URI，桥接独立复制后仍可离线提供；客户端是否展示仍由客户端决定。
- 类型检查、构建、3 个协议测试文件共 28 项、MCP 工作台 5 项 Playwright、相关格式与 diff 检查通过；`vsce ls --tree` 确认新资源可随包分发。4 个 SVG XML 校验、PNG 尺寸/透明度与源图逐像素一致性通过，检查 16/24/32/64px 和深浅主题单色预览；独立只读审核无待修复项。
- 预览与验证记录位于 `artifacts/icons/flutter-pilot-icons-preview.png`、`artifacts/icons/mono-preview.png` 和 `artifacts/icons/validation.json`。本轮为矢量绘制与源码接入，版本保持 0.0.19，未提交、发布或安装；未把离线协议测试当作真实客户端展示验收。

## MCP 功能介绍与主动任务引导（2026-11-14）

- 新增类型化 `capabilityRoutes`，将全部 51 个真实工具按截图、App、HTTP、WS、UI、文本/键盘、设备、Scene、业务测试、离线帮助分为 10 类；启动说明、`overview` 和 `capabilities` 共用映射，测试检查完整覆盖与引用合法。
- 截图优先引导置于初始化说明前部；新增 `app_screenshot` Prompt / `screenshot` 指南，普通 Flutter 截图无需 Key/Scene/Mock/Appium，区分长图目标与设备系统整屏，并保留其他截图目标的正确路由。
- 审核后修正启动 Prompt 无条件推进 Mock/Scene、所有自动化工具共用交互步骤、Key 诊断误导原生参数，以及 smoke 脚本过期固定工具/模板数。只读、设备管理、截图与交互使用各自步骤；`inspect_key_issues` 明确仅当前挂载 Flutter 树。
- 最终 763 项 Vitest / 46 文件、5 项 MCP 工作台 Playwright、TypeScript/Webview 类型、构建、格式及 diff 检查通过。日志 `artifacts/mcp-task-routing-{unit,ui,typecheck,build,format}.log`；构建桥接真实 SDK stdio 离线报告为 `artifacts/mcp-task-routing-dist-smoke.json`，核验 51 工具、59 Prompts、6 指南、10 类映射。
- 协议夹具验证 initialize 无需读取 Prompt 即携带截图说明，选定会话后仅派发一次 screenshot 并返回 MCP 图片；指南/Prompt 查阅不转发运行时调用。没有操作真实设备、业务 App、活动 IDE 或调用实际 Agent 模型；设备 smoke 脚本仅静态检查，版本保持 0.0.19，未安装或发布。

## 0.0.19 发布与默认发布约定（2026-11-14）

- 用户明确要求本次完成 commit、插件版本更新、新 tag、远端 push 和 Cursor 安装，并将其固定为以后“发布一个新版本”的完整含义。规则保存在 `PROJECT.md` 顶部，根 `AGENTS.md` 提供入口；普通实现任务仍需有发布指令才进入发布流程。
- 远端 `origin/main` 与本地 HEAD 同为 `77a78e4` / v0.0.17，本地已有 0.0.18 安装；本次补丁递增为 0.0.19，包含所有当前待交付 Scene、Key / 键盘、App 启动、离线 Prompts 和等待诊断改动。manifest、lockfile、README、CHANGELOG 与 VSIX 路径同步，MCP 版本复用 manifest。
- 758 项 Vitest / 46 文件、89 项 Playwright、TypeScript / Webview 类型、全仓格式和构建通过。Python 代理 28 项通过、23 项缺 `MITMDUMP` 跳过；不将跳过计为通过。本轮未重复真实业务 App、Android 或 iOS 真机验收，保留历史设备与冷启动覆盖边界。
- 本地包为 `artifacts/flutter-pilot-0.0.19.vsix`；Cursor CLI 安装成功，40 个分发文件与源码 / 构建、安装目录一致。构建 / 安装桥接离线 MCP SDK stdio 均通过，51 工具、58 Prompts、5 指南资源与工具内容一致；现有固定 bridge 已原子更新并单独验证 0.0.19。结果见 `artifacts/v0.0.19-install-report.json`。
- 交付使用 main 与附注标签 v0.0.19 的常规推送，远端引用核验另记 `artifacts/v0.0.19-release-report.json`；不自动重载活动 Cursor 窗口或重启已有客户端。

## 手动 Scene 失败诊断与当前会话恢复（2026-11-14）

- `wait_for_widget` 失败保留执行时的实际选择器、条件、期限、检查次数及最后观测；仅 `NOT_FOUND` 表示不存在，其他定位错误保留原码且立即失败。原生抛错同样附带诊断，取消和未知异常保持原路径；不收集完整控件、候选、边界或实际 / 期望文字。
- Workflow 按白名单传递诊断并脱敏，嵌套 Test Case 继续按外层秘密参数递归脱敏。工作台显示可读失败步骤、真实 Key、状态和排查提示；旧记录不从现配置推断历史目标。等待耗时包含定位耗时，不能相加。
- 本次现场失败前资料 / refresh 均未 Mock 且返回 401；App 已停在最近账号登录页，`open_home` 的已登录前提不满足。重载已有规则后显式运行现有登录入口 15/15，原操作再验 4/4，独立确认主页及本轮新请求全部 Mock。漏拦截的具体触发原因仍未确定，不扩展为冷启动全覆盖结论。
- 全量 754 项 Vitest 已通过；最终原生诊断补修后相关 5 文件 135 项、14 项工作台 UI、类型、格式、构建与 diff 检查通过。工作台使用合成数据验证 390 / 1280px 布局；现场恢复沿用已安装扩展，新诊断源码未安装到活动 IDE。证据与边界见本文件的同日记录。

## MCP 能力查阅与 Prompt 路由（2026-11-14）

- `capabilities` 的完整工具清单由注册表动态生成；`scene_action_quick_run` 和 `scene_action_authoring` 提供复用执行与编写归档路径。新增模板元数据与 `overview.promptDiscovery` 共用定义，避免目录描述漂移；51 工具 / 58 Prompts。
- 同名工具 Prompt 保留生产 schema，新增键盘隐藏确认、按需设备准备及直接 / Scene / Test Case 等待失败诊断指引。只读能力查阅没有任务和会话前置要求；读取 Prompt 不执行工具。
- 全量 753 项 Vitest、类型、格式及构建通过，SDK stdio 在无 IDE 注册目录验证发现 / 读取。最近的设备业务证据沿用独立验收记录，不因 Prompt 更新重放 App 操作。

## Scene 登录联调与可复用归档（2026-11-14）

- 0.0.17 已将 Workflow 合并进 Scene；旧章节的独立 `workflows.json` 为历史格式，当前配置、工具和测试均以 `scenes.json` / Scene actions / Test Case v2 为准。
- 0.0.18 修复 Scene 嵌套滚动、手动操作入口、Widget Key 预览、启动配置身份、键盘确认及真实 VM 注入兼容。此前基线 734 项 Vitest、86 项工作台测试通过；iPhone 17 登录 15/15 步约 4.4 秒完成，工作台返回主页 4/4 步完成。
- Wali 最终 40 条规则、6 个 Dio 接入后，本轮新请求全部 Mock，无真实 401 / refresh 循环；地址 probe 有意 Mock 503 退避，完整地址恢复和资金操作未验收。证据和边界见本文件。
- 根 `AGENTS.md` 与 [Scene 说明](../../docs/scene.md) 固化先复用、最少发现、真实 Key、运行前网络基线及运行后 UI / 请求确认。MCP 初始化、同名 Prompt 和离线指南同步；随包示例归档公共邮箱登录核心和不同入口，动作目录仅索引，不增加配置来源。
- 业务 Scene 重构前后比较展开步骤、选择器、参数和秘密值传播；Wali 原三个入口保持 15/15/4，40 条 Mock 与激活状态逐项保留。归档后全量 740 项 Vitest、类型、格式、构建通过，直接公共操作与业务入口跨 Scene 调用各 4/4 完成且保持当前 Mock；具体边界见最新验收章节。

## 0.0.16 API 请求合并与发布验证（2026-11-13）

- 合并 API 请求与请求历史，仅保留 API 请求 Tab；使用 history.items / total，每次调用单独显示，时间倒序，沿用紧凑 API 列表及历史筛选、分页与详情功能。
- 列表未选中时全宽，宽屏分栏、760px 及以下详情替换列表并支持返回；实际 Mock / 规则命中、备注标签、修改对比及生成规则继续保留，底层目录统计与 MCP 兼容。
- 修复清空后的详情放大状态、删除最后一页后的分页越界。独立 subagent 发现快速切换时旧异步详情覆盖，按请求 ID 拒绝迟到选择；加载失败不保留旧记录的删除及生成 Mock 操作，同一请求重复点击保留草稿。
- 最终 664 项 Vitest / 42 文件、77 项 Playwright、类型、全仓格式、构建与 diff 检查通过；覆盖 1280 / 760 / 680 / 390px 和明暗主题。本轮无需数据迁移，未重新执行真实设备或代理引擎验收。
- 用户明确授权提交、发布、new tag、安装 Cursor 与 push；版本、lockfile、README / CHANGELOG、打包路径统一为 0.0.16，附注标签 v0.0.16。VSIX 安装文件一致性及构建 / 安装桥接 SDK stdio 核验报告路径为 artifacts/v0.0.16-install-report.json；活动窗口需用户方便时重载。

## 0.0.15 审核与发布验证（2026-11-13）

- 本轮全量审核包含全部未提交修改和新增文件，三组并行审查工作流、业务测试和有状态 Mock，主控审查扩展及 MCP 集成。8 项问题已修复，详情见本文件。
- 修复布局与计时混淆、秘密参数默认值、嵌套凭据证据脱敏、空 HTTP 匹配、在途重复 Dio 请求观察、状态 Mock 接入覆盖、MCP 预检取消和清理失败后外部操作保护。
- 最终 664 项 Vitest / 42 文件、74 项 Playwright、28 项 Python 代理测试通过；23 项缺 MITMDUMP 跳过。类型、格式、构建和 diff 检查通过；独立 Dart / Dio 5.11.1 smoke 32 项检查通过，临时依赖目录已清理。
- 递增为 0.0.15，发布包包含此前未发版的移动交互增量。VSIX、安装一致性与构建/安装桥接 SDK stdio 证据保存于 artifacts/v0.0.15-install-report.json；不自动重载用户窗口。
- 请求开始观察覆盖已接入 Dio；SDK-only 仍只观察轮询完成请求，测试结束后的请求不在观察范围。本轮未重新操作真实设备、业务 App 或后端。

## Workflow 与业务测试（2026-11-13，本轮未发布源码）

- 用户明确要求本轮同时完成两阶段。新增 `.flutter-pilot/workflows.json` 与 `tests.json`，Scene 继续只负责持久 HTTP/WS 环境；激活、重连和 IDE 重开不会执行 UI。
- Workflow 使用稳定选择器、字符串参数、线性动作和子流程，复用 AutomationController 队列与设备独占；异步启动返回 runId，查询/取消独立可用，记录步骤、定位/输入/等待/总耗时。completed 仅表示操作完成。
- Test Case 复用同一流程内核，支持 setup、临时 Scene、有状态 HTTP Mock、App 原始请求断言、响应提取、关联 WS 注入与订单行 UI 断言。状态转换先于 Mock 响应，观察保留到最终 UI 检查；重复请求、采集遗漏和容量溢出不能通过。
- 测试要求已连接的 Debug VM；观察使用 App 源时钟及独立有界内存窗口，排除旧在途请求和历史保留策略影响。有状态 Mock 在同一 isolate 的 Dio 实例间共享，跨 isolate 编排不支持。HTTP 先于 setup 生效，登录创建 WS 后先确认接入再运行主流程。
- 测试结束恢复自身 Scene/采集状态，恢复失败保留清理记录并阻止新操作污染环境；工作台及 cancel_test_run 可重试清理。取消、断线或 confirm 超时不重放动作；MCP 在异步预检阶段关闭也阻止后续操作。
- 新增业务流程/业务测试页面、8 个 MCP 工具及同名 Prompt，合计 50 工具/54 Prompts；示例与指南见 docs/scene.md、docs/testing.md。示例 Key/URL 为占位，需实际探索后调整。
- 最终 650 项 Vitest / 42 文件、73 项 Playwright、类型检查、构建及改动格式通过；Python 28 项通过、23 项缺 MITMDUMP 跳过。独立 Dart/Dio 状态机与源时钟、headless Flutter 动作耗时 smoke 已通过；没有操作用户业务 App、真实订单或后端，也未完成物理设备业务 E2E。
- 保持 0.0.14，未提交、推送、打包、安装或发布本轮改动。验证子代理误用 `dart --disable-analytics --version` 关闭了全局 Dart analytics，原状态未知，未擅自启用；已向用户说明。

## 移动交互交付范围（2026-11-13）

- 修复及复验完成后，用户授权 `commit and push`。本轮移动交互功能、六项修复、测试和文档统一提交并常规推送 main；此前的未提交记录为验证时历史状态。
- 版本保持 0.0.14，不创建新标签，不打包、发布或安装扩展。

## 移动交互审查修复（2026-11-13，用户授权 fix all）

- 已处理六项审查问题：WDA 启动清理所有权、iOS 菜单目标归属、MCP 长操作宿主超时、Unicode 簇内选区、原生追加语义及跨设备 VM 长图租约。
- 连接适配器升级 v3，在附着模式跳过 startup.cleanupApps；旧 v2 回执即使经旧安装 fallback 也不可启动，需重新准备。仍清理自身 WDA／进程，不操作其他工具资源。
- 菜单复用和最终点击前核验目标焦点与原生活动编辑器身份；Flutter 提供唯一 RenderEditable 与 TextField／CupertinoTextField 的真实边界，兼容 iOS 无障碍整框，不能用任意外层 Key 边界替代。原生 append 在输入前明确不支持，能力项同步 false；Flutter 追加显式 backend=flutter。
- 文本编辑基于完整原字符串字符簇，聚焦前及执行前拒绝 INVALID_TEXT_BOUNDARY；保留合法 UTF-16 反向选区、formatter／onChanged。完整生产模板由实际 Dart／Flutter 编译执行，25 项内部测试通过。
- MCP 认证和参数校验后应用共享期限，setup 660s／connect 240s／截图 85s，宿主多 5s。真实未缩时 Unix IPC 的 50 秒 setup／connect 模拟处理分别在 50004／50003ms 完成，取消只触发一次、不重放，报告 artifacts/mcp-long-operation-fix-report.json。
- Flutter 长图按实际 VM 设备持有临时租约，仅当前原生会话已持有同设备时复用；已连接不同原生设备不能绕过 DEVICE_BUSY。
- iOS 页面快照的 AppiumAUT 包装层不属于 WDA XPath 查询树；仅在 iOS 查询时去除该前缀，Android 保持原路径。实际双字段菜单流程与两平台路径回归通过，独立复核未发现新增问题。
- 505 项 Vitest／34 文件、70 项 Playwright、类型、构建、格式及 diff 检查通过；Python 代理 21 项通过、21 项缺 MITMDUMP 跳过。独立复核发现的缺失字段边界契约和实际 iOS 整框差异已修复并加入回归。
- 独立 iPhone 17／iOS 26.5 模拟器通过真实 MCP stdio → IPC → VM／Appium 完成 152／152 项检查（含清理），completed=true、cleanupErrors=[]。涵盖四类 Unicode 簇、中间光标／选区的原生追加拒绝、A 菜单下对 B 的 cut／paste 拒绝及两字段不变；报告 artifacts/automation-flutter-smoke-report.json。
- 本轮 fixtureSourceHash 仅指生成的 Dart main；包含 Swift fixture 的测试脚本及相关源码哈希见 artifacts/automation-fix-validation-evidence.json。模拟器与私有验证运行时清理证据见 artifacts/automation-fix-cleanup-report.json。Android／物理 iOS 未验收，保持 0.0.14，未提交或发布。

## 移动交互扩展初始验收（2026-11-13，未发布源码；修复后结果见上节）

- 新增 src/automation：独立锁定 Appium 3.9.0 / UiAutomator2 8.7.3 / XCUITest 12.22.8，私有 APPIUM_HOME 和原子安装指针，失败保留原可用环境。只读检查不会安装；跨工作区设备独占租约，不冒险回收崩溃后孤儿租约。
- Flutter VM + Appium 双通道统一队列。key / ancestorKey 兼容；组合 selector、原生 accessibility/resource ID、快照引用、状态和边界；VM 会话代次、源／布局变化拒绝旧引用。映射核对 VM 设备、App PID、前台、窗口、覆盖层、方向及布局，失败不重放。
- 共享有界多指轨迹支持双击、长按、拖拽、滑动、缩放、旋转、嵌套横纵滚动；查找限制区域后代，设备滚动后读取 Flutter isScrollingNotifier 等待惯性停止。
- 文本替换／追加、光标／选区、剪贴板、按键、键盘状态／隐藏／编辑提交和系统导航。Flutter 精确编辑使用编辑协议，保留 formatter / onChanged；iOS 剪贴板使用可见中英文菜单及真实选区内坐标，点击 Copy / Cut 前复核选区。硬件按键另走 XCTest typeKey，依赖设备条件，不把接口接受等同业务验证。
- 私有 XCUITest / WDA 连接适配器 v2 跳过模拟器启动／GUI／偏好修改及其他 XCTest 进程清理，并清理自身 WDA。原生附着不重启、不清数据、不自动接受权限；真机需要用户预签名 WDA，不操作钥匙串。
- 工作台设备自动化区、42 个 MCP 工具和 46 个 Prompts、离线指南、README 和 docs/mobile-automation.md 已更新。分平台／动作能力与具体限制可读，真实 stdio 返回 PNG 图片块。
- 最终类型检查、477 项 Vitest / 31 文件、70 项 Playwright、构建、格式及 diff 检查通过；Python 21 项通过、21 项缺 MITMDUMP 跳过。分发枚举确认独立 lockfile 入包，未生成新 VSIX。
- 初始独立 iPhone 17 / iOS 26.5 fixture 经真实 MCP stdio → IPC → VM / Appium，107 / 107 项通过；Dart main SHA-256 ad6537d221519f549e011e6e10623ebe6d37999759fa6cd49da749b8b426f08e。artifacts/automation-flutter-smoke-report.json 已由上节修复后 152 项结果更新，四设备矩阵见本文件。
- Android 无可用设备，iOS 真机未提供专用验收设备和签名 WDA，均未验收；已配对的用户真机未连接或操作。硬件组合键／方向键、其他语言菜单、物理断线仍未现场验收。
- 保持 0.0.14，不提交、推送、发布、安装扩展或启动 IDE GUI；只清理本轮独立模拟器、fixture 及其进程。

## 0.0.14 发布验证与 Cursor 安装（2026-11-13）

- 456 项 Vitest、68 项 Playwright、类型、格式、构建及打包通过；Python 21 项通过、21 项因未配置 MITMDUMP 跳过。场景恢复含失联模式切换保护；本轮未执行真实引擎故障注入或设备验收。
- VSIX 为 `artifacts/flutter-pilot-0.0.14.vsix`，SHA-256 `49b5b38c7a8372241066b12eacb018d9b5482999dacdeb1754b5b5fc1117db63`。Cursor CLI 安装成功，活动登记为 0.0.14；包内 29 个分发文件与安装一致，manifest 仅排除 Cursor 元数据，四个 dist 文件与构建一致。
- 构建与安装桥接的真实 SDK stdio 均返回 0.0.14、25 工具、29 Prompts、5 资源，离线指南读取成功。报告 `artifacts/v0.0.14-install-report.json`。用户现有窗口需方便时手动 Reload Window 加载新版。

## 0.0.12 远端同步、标签与 Cursor 安装（2026-11-12）

- 拉取确认 origin/main 仍为 2fccee4。完成本地 0.0.11 安装记录与远端 Mock 场景、App 截图的合并，manifest、lockfile、MCP serverInfo、README、CHANGELOG 与 VSIX 路径统一为 0.0.12。
- 440 项 Vitest、63 项 Playwright、TypeScript / Webview 类型检查、Prettier 与构建通过。Python 代理发现 40 项，19 项通过，21 项因未设置 MITMDUMP 跳过。
- 生成 `artifacts/flutter-pilot-0.0.12.vsix`（SHA-256 `1d0e75ffee04f15834dd3392e469d20b5a8ef4b6907ce02f9d3247a2b3b59813`）。Cursor CLI `--force` 安装后列表为 `flutter-pilot.flutter-pilot@0.0.12`。包内 29 个分发文件与安装目录逐项一致，清单只排除 Cursor `__metadata`；安装目录另有 `.vsixmanifest`。构建产物与包内 dist 四个文件 SHA-256 一致。
- 构建与安装桥接的真实 SDK stdio 均为 flutter-pilot 0.0.12、23 个工具、27 个 Prompts、5 个资源，并读到离线指南。报告 `artifacts/v0.0.12-install-report.json`。
- 按授权在 main 提交合并，创建附注标签 v0.0.12，并常规推送 main 与该标签。不发布扩展商店，不自动重载当前窗口。

## 0.0.11 发布（2026-11-12）

- 按用户最新授权发布统一 Mock 场景与 App 截图，版本、MCP serverInfo、安装文档、CHANGELOG 与 VSIX 路径同步为 0.0.11，包含此前本地 Scene 提交与本轮截图改动。
- 440 项 Vitest、63 项 Playwright、类型、全仓格式与 diff 检查通过；Python 代理 19 项通过、21 项缺 MITMDUMP 跳过。构建并生成 `artifacts/flutter-pilot-0.0.11.vsix`。
- 远端检查确认 origin/main 为 2d72c92；按授权在 main 提交并常规推送。未要求安装用户 Cursor，继续采用本地 VSIX、不发布商店的既有流程。

## App 截图与长图（2026-11-12）

- 左侧原生 viewsWelcome、侧栏标题图标和工作台顶部“截图”接入 flutterPilot.screenshot / screenshot.capture，共用截图模式、区域选择、保存和预览流程；未连接 Debug VM、繁忙和代理模式阻止截图。
- resources/vm/screenshot.dart.txt 经现有 VmUiController 注入，逐屏裁片覆盖懒加载列表；finally 在成功、失败或取消时恢复滚动位置。PNG 不进入工作台 state、历史或日志；可取消进度复用 UI 会话失效机制。
- src/screenshot.ts 用 pngjs 校验并在扩展端无损拼接，规避真实模拟器中 GPU 长纹理被缩小到 8192 的问题；累计高度不全、尺寸不匹配和超限拒绝保存。补充第三方许可。
- 类型、构建、相关格式与 diff 检查通过；438 项全量 Vitest 通过后新增入口集成回归（相关 71 项通过）；63 项全量 Playwright 通过。独立 iOS 模拟器 57 项检查通过，含屏幕 PNG、804×9082 长图、可见项位置恢复、取消恢复、多区域枚举、过期目标与超限拒绝；长图末尾 Item 79 和拼接处已目视检查。
- README 记录入口、使用步骤与边界；Android、iOS 真机和真实 IDE 保存对话框尚未现场验收。保持 0.0.10，未提交、打包、发布或安装用户 Cursor。

## HTTP / WS Scene 实现（2026-11-12）

- SceneStore 使用原子创建/替换、整份严格校验及外部编辑检测；SceneController 串行持久化、场景投影与运行时同步，包含连接标识/revision 防旧结果、租约等待重试、采集暂停及临时 WS 规则清理。
- 场景页管理新建/重命名/复制/删除/激活/停用、HTTP/WS 规则和导入导出。生成规则可选择目标场景；API tag 仅用激活规则，历史 ID 不改写。MCP 工具、同名提示词、指南、示例和 smoke 脚本同步新格式。
- 429 项 Vitest、61 项 Playwright、类型检查、Prettier 和构建通过。场景生命周期使用合成运行时验证；390px / 1280px 场景截图已检查。
- 三位子代理分别审查运行时、UI、MCP 与文档；已修复代理重启恢复、非激活场景重载扰动、采集失败与租约重试、文件切换暂停状态、WS 草稿重复、历史规则筛选、MCP 摘要大小和代理状态等问题，并补回归。最终测试使用仅含 Scene 暂存内容的隔离快照。
- 隔离真实 Dart 3.13.7 Debug VM 的 WS/WSS 均通过，每种 122 条消息、400 条预期队列遗漏、无警告；覆盖采集模式手动消息、replace/drop、MCP 链路、租约过期与卸载。不是 Flutter 设备或 IDE GUI 验收。
- 代理 40 项发现、19 项通过、21 项因缺 MITMDUMP 跳过。本轮未执行真实 IDE / Flutter 设备场景恢复验收；按后续授权本地提交，未安装、发布或推送，版本不变。

## 本地早期 0.0.11 更新与 Cursor 安装（合并前历史）（2026-11-12）

- 用户要求更新新版本并安装 Cursor，沿用已确认的补丁递增与本地 VSIX 流程；工作区原本干净，0.0.11 功能沿用 0.0.10。manifest、lockfile、MCP 版本、README、CHANGELOG 与打包路径已同步。
- 类型、全仓格式、构建与打包通过，402 项 Vitest 全部通过。首次沙箱运行因本机监听限制失败，允许测试监听后全量通过；此次仅版本与文档变更，未重跑 UI 或真实 Flutter/IDE GUI 验收。
- Cursor CLI --force 安装成功；28 个分发文件与源码/构建、VSIX、安装目录逐项一致（manifest 排除 Cursor 元数据）。构建与安装桥接真实 SDK stdio 均验证 0.0.11、21 工具、25 Prompts、5 资源及离线指南。
- 安装包 artifacts/flutter-pilot-0.0.11.vsix，报告 artifacts/v0.0.11-install-report.json。未自动重载用户窗口；需方便时执行 Developer: Reload Window 加载新版。此次未提交或推送。

## 0.0.10 发布与 Cursor 安装（2026-11-11）

- 用户要求发布新版本、推送GitHub并安装Cursor，沿用记忆中的补丁版本与VSIX流程，包含API规则配置标签、API最新详情自动刷新及Mock运行时恢复修复。manifest、lockfile、MCP版本、README、CHANGELOG与打包路径统一0.0.10。
- 类型检查、全仓格式、构建与打包通过；402项Vitest、53项Playwright全部通过。首次沙箱单测因本机监听受限失败，允许测试监听后全量通过。
- Cursor CLI --force安装成功，28个分发文件与当前源码/构建、VSIX及安装目录逐项一致，manifest仅排除Cursor安装元数据。构建和安装桥接均通过真实SDK stdio：0.0.10、21工具、25 Prompts、5资源及离线指南。报告artifacts/v0.0.10-install-report.json，安装包artifacts/flutter-pilot-0.0.10.vsix。
- 发布前fetch确认origin/main与HEAD一致；按授权提交main并常规推送origin/main。不发布商店、不启动IDE GUI、不强制重载窗口。用户活动窗口需方便时Reload Window并重连MCP；真实IDE热重启恢复尚未复验。

## Mock 接入状态与 API 最新详情（2026-11-11）

- EXIO 最新未命中记录的最终响应确为INDIVIDUAL，较早同规则存在MARKET_MAKER命中；重载原有规则后，通过正常账户页导航触发的新请求，mocked=true、requestRuleId=account-market-maker、最终userType=MARKET_MAKER，RWA列表警告恢复。未修改账户Mock正文或业务代码，不能据此断言每个启动首请求都会被拦截。
- `reloadHistory` 同步已选API最新记录，按API标识及请求代次保护异步回写；历史单次详情保持固定，删除当前API清除选择。补新请求后INDIVIDUAL→MARKET_MAKER更新、切换历史时迟到正文不覆盖的集成测试。
- VM Isolate更换即清除旧instances，自动为仍开启的Mock重新接入；同步失败及心跳失败清计数并恢复观察，旧Isolate在途同步结果不能回写成功。新增外部重启自动恢复及同步失败状态测试，旧实现两项失败、修复后通过。
- 修复副本完整402项Vitest通过，相关5文件103项通过，TypeScript（含Webview）、修改文件格式及构建通过。新源码尚未加载到用户活动Cursor窗口，未自动安装或重载。

## API 规则配置 tag（2026-11-11）

- webview/api-rules.ts 按启用规则的方法、域名与 fnmatch 路径匹配目录，按类型和是否附加条件聚合，优先级稳定排序。提取原 VM globRegex 至 src/glob.ts 共用，保留原导出与运行时行为。
- API 列表域名旁显示首类及 +N，概览展示全部类别；tooltip 含名称、优先级及条件字段名，不展示请求头值。条件以虚线边框和“条件”文字标识，提示实际命中按阶段优先级且需开启运行时功能。
- 类型检查、构建、12 项相关 Vitest 与 46 项工作台 Playwright 全部通过；修改文件 Prettier 与 git diff --check 通过。首次 UI 测试受沙箱本机监听 EPERM 限制，允许本机测试服务器后通过。覆盖规则编辑、启停、删除、无历史、各操作类型、通配符及查询/请求头条件。
- artifacts/api-rule-tags-{1280,680,390}.png 为合成截图；已目视检查 1280 和 390，tag 可见、无横向溢出、保持紧凑。未运行真实 IDE/App 验收，未打包、安装或提交。

## 0.0.9 发布与 Cursor 安装（2026-11-11）

- 用户授权提交全部当前改动、发布新版本、安装 Cursor 并推送远端；manifest、lockfile、MCP serverInfo、README、CHANGELOG和VSIX路径同步为0.0.9，交付API请求与历史独立Tab及全宽列表。
- 本次布局已通过394项Vitest、51项Playwright；版本升级后类型、全仓格式、构建及VSIX打包通过，CLI安装0.0.9成功。28个分发文件与当前源码/构建、VSIX及安装目录逐项一致，manifest仅排除Cursor安装元数据。
- 构建及安装桥接均通过真实SDK stdio握手：版本0.0.9、21工具、25 Prompts、5资源及离线指南。安装报告 artifacts/v0.0.9-install-report.json，安装包 artifacts/flutter-pilot-0.0.9.vsix。
- 已fetch确认远端origin/main与发布前HEAD一致；本次授权在main提交并常规推送，不发布扩展商店。不启动IDE GUI、不强制重载窗口；当前Cursor窗口需用户方便时Reload Window加载新版。

## API 与历史独立 Tab 及全宽请求布局（2026-11-11）

- 顶级拆分“API 请求”“请求历史”。API 默认全宽紧凑列表，宽容器约37px/条，窄容器约52px/条；历史宽容器约35px/条，窄容器67px/条。未选中不占用详情空白区，点击后宽屏分栏、760px及以下切单栏详情，关闭恢复完整列表。
- API 详情展示目录统计与最近完整请求，新增 api.select 按准确方法/主机/路径仅取最新记录再读取正文，不修改历史查询/分页；“查看调用历史”显式跳转筛选。selectedSource 保证异步详情按 Tab 来源分发，同请求编辑同步，清空清除两处缓存详情。
- 沿用搜索、高级筛选、历史清空/删除/备注、JSON/原文、规则草稿及目录删除语义；移除同页三栏、折叠目录及互相冲突的响应式规则。README、CHANGELOG及需求记忆已更新。
- 类型、构建、格式和 diff 检查通过；394项 Vitest、51项 Playwright 全部通过，覆盖最新API详情、查询隔离、空历史、窄屏密度/点击/关闭、Tab异步回写与清空。首次沙箱全量测试因回环监听 EPERM 失败，允许本机测试监听后全量通过。
- 已目视检查浅色示例数据截图 artifacts/{api-request,request-history,api-detail,history-detail}-light-{1280,680,390}.png，以及1280/760/680/390深色布局；无横向溢出。1280可直接看到18条，390 API约14条、历史10条。截图生成记录 artifacts/http-layout-screenshot-report.json。
- 版本保持0.0.8；此次未提交、安装新包或重载用户Cursor，未进行IDE GUI验收。

## 0.0.8 发布与规则卡片紧凑布局（2026-11-11）

- 用户确认两行规则卡片，首行名称、类型、优先级与操作，第二行方法/URL；桌面约 64px、390px 窄窗口约 87px，长地址省略并提供完整 title，保留开关和全部操作。截图 artifacts/rules-compact-{1280,680,390}.png 已检查。
- manifest、lockfile、MCP serverInfo、README、CHANGELOG 和 VSIX 包名统一 0.0.8，包含 API 转发与历史列表增量。
- 类型、格式、388 项 Vitest、42 项 Playwright、40 项 Python（含真实代理）及 22 项真实 Dart/Dio VM 检查通过。
- Cursor CLI 安装成功，28 个安装文件与 VSIX 逐项一致（manifest 排除 Cursor 元数据）；报告 artifacts/v0.0.8-install-report.json。不强制重载用户窗口；用户方便时 Reload Window 加载新版。

## API 转发路径与私有接口凭证（2026-11-11）

- redirect.url 支持 /path 与完整 HTTP/HTTPS URL，代理及 VM 一致：路径默认保留原查询串，显式 ? 覆盖或清空；完整 URL 全量替换。真实发送并保留方法、正文和鉴权头，跨源仅调整 Host；request.url 原行为保留。
- 表单、MCP 指南和 README 同步，校验拒绝协议相对地址、反斜杠、fragment、空白控制字符及内嵌凭证。真实 HTTP 服务验证跨源 Authorization/Cookie/Proxy-Authorization、正文、方法、原请求响应规则匹配、重复及编码查询参数。
- 类型检查、构建、387 项全量 Vitest 通过，随后增加查询参数含 @ 的校验回归，model 41 项通过；40 项 Python 测试（含 21 项真实代理集成）、真实 Dart/Dio VM smoke 与新增表单 Playwright 通过。首次表单测试使用旧 dist 失败，构建后通过。
- 未打包安装或提交；需要加载新版扩展后才会在用户 IDE 生效。业务签名如包含原 URL，保留签名头不代表新 URL 能通过服务端签名校验。

## HTTP 历史清空入口与紧凑列表（2026-11-11）

- 将高级筛选中的清空入口移至排序说明旁，常驻“清空记录”；复用 history.clear 确认流程，提示清空当前项目全部 HTTP 历史（包含筛选外记录），保留独立 API 目录及 Mock 规则。筛选结果为空仍可操作，繁忙时禁用。
- 请求行合并方法、路径与状态，保持域名、时间与耗时，共三行；路径和域名省略并提供悬停信息，固定内容高度不随长路径增长，禁止 flex 纵向压缩。
- 构建、类型/格式及 diff 检查通过；42 项扩展测试、40 项 Playwright UI 测试通过，覆盖取消/确认清空、清除详情、空筛选及繁忙状态、1280px/390px 布局。合成截图 artifacts/history-compact-{1280,390}.png 已目视检查，每条约 67px，桌面窗口完整展示至少 8 条。
- 本轮仅修改与验证代码，未提交、打包安装或重载用户 Cursor；版本保持 0.0.7。

## 活动栏入口与插件图标（2026-11-11）

- 用户确认原生活动栏入口＋侧栏“打开工作台”按钮，使用 viewsContainers.activitybar、空 TreeDataProvider 和 viewsWelcome；标题栏快捷按钮复用 flutterPilot.open，无额外代理或 Mock 开关操作。
- 按用户确认的蓝青色导航罗盘＋指针设计，新增 resources/flutter-pilot-icon.svg、256px PNG 及单色 flutter-pilot-activity.svg，扩展 manifest 引用对应图标；SVG 为手工矢量源文件，通过浏览器导出 PNG 并检查预览。
- 类型、格式及 357 项 Vitest 通过。使用独立包 artifacts/flutter-pilot-0.0.7-activitybar.vsix，保持版本 0.0.7；通过 CLI 更新 Cursor，28 个安装文件与 VSIX 一致，报告 artifacts/flutter-pilot-activitybar-install-report.json。不启动 IDE GUI、不强制重载、不更改固定布局。

## Flutter Pilot 完整更名（2026-11-11）

- 用户确认直接切换、不兼容旧配置。显示名 Flutter Pilot，扩展 ID flutter-pilot.flutter-pilot，MCP flutter-pilot，命令/设置 flutterPilot，项目目录 .flutter-pilot，代理参数 FLUTTER_PILOT_PROXY；桥接根目录、规则导出、helper、VM事件及示例同时更新。
- 版本保持 0.0.7；357 项 Vitest、37 项 UI、示例 3 项 Widget 测试、类型/格式/构建通过。真实 Dart Debug VM 的 HTTP/Dio 21 项、WS/WSS 两种传输及 MCP 链路通过。Python 17 项通过，19 项引擎集成跳过。
- 新包 artifacts/flutter-pilot-0.0.7.vsix；包一致性与 SDK stdio 报告 artifacts/flutter-pilot-rename-report.json。未提交、安装、发布、启动 IDE GUI 或修改真实 Agent 配置；原历史截图和报告保留事实。

## 0.0.7 发布（2026-11-10）

- 用户要求提交、发布及安装Cursor；manifest、lockfile、MCP serverInfo、打包路径、README和CHANGELOG升为0.0.7。包含21个工具的独立同名Prompts及覆盖检查，共25个提示词。
- 类型、格式、357项Vitest通过；发布验证报告保存在artifacts/v0.0.7-install-report.json。安装通过CLI执行，不启动IDE GUI或强制重载窗口。
- Cursor CLI --force安装成功，活动登记api-mocks.flutter-api-mocks@0.0.7；25项包文件与源码及安装目录逐项一致，manifest除Cursor元数据外一致。源码和安装bridge均通过真实SDK stdio：版本0.0.7、21工具、25 Prompts、5资源；全部同名提示词含参数schema，离线可读。

## MCP 全工具同名 Prompts（2026-11-10）

- src/mcp/prompts.ts为21个工具补同名操作计划，保留4个场景模板，共25个；getMcpPrompt按需输出指南主题、步骤与实时生产JSON Schema。toolPromptPlans通过Record<McpToolName,...>约束，新增工具漏模板会类型检查失败。
- 初始化说明列全21个工具、同名Prompt入口及未加载Prompts时的指南回退。get_usage_guide/list_sessions模板明确无需在线VM或sessionId。
- 357项Vitest、类型、格式、构建及diff检查通过；真实SDK读取构建后dist桥接，离线发现21工具/25Prompts，全部21工具同名Prompt可读、含参数schema且在初始化说明中出现。证据artifacts/mcp-prompt-coverage-report.json。
- 用户随后授权本地提交、发布及CLI安装0.0.7；不启动IDE GUI、不控制用户App、不修改Agent配置。活跃窗口需在方便时重载并重连MCP以加载更新。

## 0.0.6 发布（2026-11-10）

- 用户要求提交、发布新版本及安装Cursor；manifest/lockfile、MCP serverInfo、打包路径、README/CHANGELOG升为0.0.6。包含设置入口、已有VM补查修复、已提交MCP热更新和已确认Tab滚动条调整。
- 354项Vitest、类型、格式、构建通过；37项UI沿用修复后已通过结果。VSIX、安装一致性与SDK stdio报告：artifacts/v0.0.6-install-report.json。
- 当前main无远端，交付本地VSIX并CLI安装；不发布商店、不启动IDE GUI、不访问钥匙串、不强制重载窗口。先前“不提交/不安装”由本次用户授权覆盖。
- Cursor CLI --force安装成功，活动登记api-mocks.flutter-api-mocks@0.0.6；25项包文件与源码和安装目录逐项一致，manifest除Cursor安装元数据外一致。源码与安装bridge均通过真实SDK stdio：版本0.0.6、21工具、4 Prompts、5资源及离线指南读取。

## 设置入口及已有 VM 补查修复（2026-11-10）

- 用户确认工作台设置入口打开即卡死，Flutter 通过 Cursor Run/Debug 先运行后打开插件时无法连接。沿用既有支持已有 IDE Debug 会话的方案，无需重新设计或扩展到终端日志 / 端口扫描。
- 设置及本地引擎入口用 renderer 原生命令链接，Webview 精确白名单；移除宿主 openSettings 调用，避开 Cursor 返回编辑器实例的 RPC 序列化。
- VmDiscovery.start 每次打开工作台补查，启动并发共享任务，首次公开 API 不可用允许重试；已连 DTD 重新查询，断线或订阅失败关闭旧连接后支持同 URI 重连，失效旧查询不得发布状态。
- 354项Vitest、37项Playwright、类型、格式、构建和diff检查通过。新增超时重查、同URI重连、失败订阅清理、API恢复及扩展打开后自动连接已有VM用例；设置链接参数、白名单及旧消息不触发RPC也有回归。
- 版本保持0.0.5，本轮未提交、覆盖安装或启动IDE GUI；修复包使用独立文件名，不覆盖此前发布产物。用户实际IDE重开设置和已有VM连接尚待复验。

## MCP 热重载与热重启（2026-11-10）

- 新增 hot_reload / hot_restart，工具总数21；sessionId必填，timeoutMs为100..30000，默认30000。list_sessions暴露capabilities.lifecycle支持及繁忙状态。
- 当前VM必须准确匹配当前项目发现的IDE调试会话及地址；按session对象customRequest控制，已有DTD会话回退Editor.hotReload/Editor.hotRestart，独立30秒控制超时。不调用全局多会话命令。
- hot_reload核验当前Flutter Isolate或Group成功事件；hot_restart核验旧Isolate消失及新Flutter Isolate就绪。未确认、取消、断线不声称完成，在途请求未结束时拒绝重复操作。预检期间关闭MCP会阻止后续发送。
- UI锚点失效；刷新profiling isolate、清旧Dio锚点并同步已开启Mock，WS采集已开才重扫，禁用开关不自动开启。真实VM断线沿用原关闭策略；不保证启动首请求已Mock。指南、Prompts和文档含完整流程。
- 类型、格式、构建、348项Vitest通过；Flutter3.47.8 SDK Debug Adapter及iPhone18Pro/iOS27.2独立fixture，经真实MCP stdio、IPC、调试协议及VM验证14项：源码热更且状态保留、restart重置状态、两种Mock数据及HTTP规则命中和UI闭环、无变更及编译失败不误报。报告artifacts/mcp-lifecycle-flutter-report.json，脚本npm run test:mcp:lifecycle。
- 未启动IDE GUI、未访问钥匙串、未控制用户业务应用；已安装IDE真实会话、Android及真机未在本轮验收。用户随后授权本地提交；未安装或递增版本。

## 0.0.4 打包与 Cursor 安装（2026-11-09）

- 扩展 manifest、lockfile、MCP serverInfo 和安装包命名统一为 0.0.4，README/CHANGELOG 同步。324 项测试、类型和格式检查通过，VSIX 构建成功。
- Cursor 3.29.9 CLI `--force` 安装成功；VSIX、源码构建和安装目录 11 项文件 SHA-256 一致，manifest 除 Cursor 元数据外完全一致。构建及安装桥接均通过真实 SDK stdio：版本 0.0.4、19 工具、4 Prompts、5 资源及离线读取。报告 artifacts/v0.0.4-install-report.json。
- 未强制 Reload Window、未修改 Agent 配置；用户方便时重载 Cursor 窗口并重连 Agent MCP，才能让已有进程加载本次更新。当前改动未提交。

## MCP Prompts 与双向 WS 消息（2026-11-09）

- 新增标准 prompts/list、prompts/get，4 个开发场景模板；新增 inject_ws_message / send_ws_message，现有工具共 19 个。支持 text 或 topic/data，序列化后最多 256 KiB，仍受具体运行时采集上限限制。
- 复用现有 push 入 App，新增 socket.add 出站并保留规则替换/丢弃与记录。要求采集与 WS Mock 显式开启，按准确连接操作；MCP 取消信号透传各级队列，断线或在途取消不声称动作未执行，不自动重试。
- 324 项单测、类型、格式、构建、diff 检查通过。Dart 3.13.7 / macOS arm64 真实 WS/WSS 均通过 SDK stdio→IPC→网络控制器→VM 的双向 topic/data、记录与规则闭环。报告 artifacts/ws-mcp-bidirectional-report.json。非 Flutter 设备/IDE GUI 验收；本轮未安装或提交。

## MCP 内置 Agent 指南（2026-11-09）

- 新增 src/mcp/guide.ts，初始化 instructions、工具描述、get_usage_guide 工具和5份固定 URI 资源共用指南；17个工具可被发现。指南在桥接本地处理，不转发运行时调用，不依赖会话注册目录可用。
- 包含两类文件字段与合法示例、增量维护与保留已有规则、重载状态判断、独立采集/Mock、快照发现真实 typed Key、父范围、诊断与闭环验证；MCP Tab 和 docs/mcp.md 同步说明。
- 316项 Vitest、类型、格式和构建通过；新增 stdio SDK 测试覆盖离线/不安全registry仍能读取指南、工具和资源内容一致、未知主题/URI拒绝、不向运行时转发；示例通过真实规则和工具schema校验。MCP工作台3项Playwright通过，390px截图已目视检查。未启动Cursor/VSCode GUI验收，未访问钥匙串；没有重新计入真实Flutter/客户端模型验收。
- 延续用户安装要求，Cursor CLI覆盖安装成功；VSIX、当前构建及安装目录8项文件SHA-256一致，manifest一致；解包桥接通过真实SDK stdio发现17工具、5资源、离线读取全部主题且工具/资源内容一致。报告 artifacts/mcp-guide-report.json；未强制重载窗口，需用户方便时重载插件并重连Agent MCP。本增量在main；用户随后明确要求完成后commit，随本轮提交，不推送。

## Flutter UI MCP 与 Agent 适配实现（2026-11-09）

- 用户随后要求安装并归入 main：当前已在 main，无需合并。重新构建0.0.3 VSIX，Cursor CLI `--force` 覆盖安装成功；安装目录的扩展/bridge/Webview JS与CSS、3份Dart模板共7项 SHA-256 与VSIX及当前构建逐项一致，package.json除安装元数据外完全一致。报告 `artifacts/mcp-install-report.json`。未启动隔离IDE、未访问钥匙串、未强制Reload Window。

- `src/mcp` 提供官方 SDK stdio bridge、认证 Unix socket registry、严格16工具 schema、项目/全局隔离、取消与代次保护、客户端真实握手状态；稳定桥接脚本在用户私有目录，Node20+绝对路径，不输出 VM 凭证。
- `src/vm/ui.ts` 与固定 `resources/vm/ui.dart.txt` 通过已有 VM 访问 Element 树，支持 typed ValueKey、祖先范围、真实 pointer 命中/点击/滚动、EditableText 输入、postEvent 异步完成、IsolateExit 及 HotRestart 失效；文本仅诊断。多个交互/滚动目标拒绝操作，缺 Key 判定复用真实目标解析，快照有界且保留祖先 Key。
- MCP Tab 提供服务开关、项目默认适配、Claude/Codex 卡片、配置差异/覆盖来源、桥接自检和 UI 探测。配置文件 JSON/TOML 定点编辑、原子保存及外部变化检查，保留其他 MCP；仅显式 repair 替换冲突，remove 只删除插件管理项。
- 提取文件规则重载/网络服务供 Webview 和 MCP 共用；加载、同步接收与实际运行时应用分开报告，HTTP 采集可独立暂停，WS 重载保留有效临时规则。
- 已通过305项 Vitest、34项 Playwright、类型/格式/构建；真实 Flutter3.47.8/iPhone18Pro/iOS27.2 UI41项、真实 stdio/IPC/UI/Dio Mock/HTTP 闭环16项，源码 SHA 不变；Claude2.1.292/Codex0.162.1项目和全局协议4场景通过。桌面 Codex App 界面、Android/真机未验收。
- VSCode1.116.0 与 Cursor3.29.9 隔离扩展宿主两阶段各12断言通过；Cursor 测试引发用户钥匙串提示后立即停止 GUI 测试，确认测试进程退出，脚本默认 skip 并显式门控。未访问钥匙串、不重启用户 IDE、不安装或提交。包含 HotRestart 的 Flutter fixture 停止时偶发 SDK 临时 dill 清理噪音，断言和 exit0 均通过，MCP 闭环无此噪音。

2026-11-08 已实现首版。入口 src/extension.ts；React webview；proxy/addon.py；Dio 接入 src/setup.ts。

- mitmproxy 固定 12.3.1，arm64/x64 SHA 来自真实下载及官方交叉核对，manifest 位于 resources/engine-manifest.json。
- 官方 standalone 不带 Python sqlite3，proxy/sqlite_cli.py 使用 macOS /usr/bin/sqlite3，经 stdin 传固定SQL模板和正确转义的参数，不需用户Python。
- proxy.start/stop 只切流量监听。新增后台会话生命周期：关闭工作台后继续记录；退出 IDE / 移除对应工作区时才关闭引擎。
- history.list 返回摘要，history.get 返回三快照，避免大量正文通过 TCP/Webview 反复发送。
- 流式、二进制、上传、超限和 br/zstd 正文仅直通；gzip/deflate 有界解压。
- 已实际通过 VS Code/Cursor 独立扩展宿主 HTTPS Mock，以及 Android USB 真机和 iOS 模拟器最小开发接入。完整测试统计见本文件。
- 尚未实际验收 Android 模拟器、iOS 真机 LAN、Intel 运行、系统代理零代码路线；不得宣传已全覆盖。

## 可复用修复经验

- helper 必须保留系统可信根，只加入当前调试 CA；不允许无条件跳过 TLS 验证。
- 下载中关闭工作台仍可继续后台初始化；退出 IDE / 移除工作区必须在异步恢复后检查 disposed，防止遗留 sidecar。
- 断点编辑只提交变化的头部，避免 Object.fromEntries 压缩未改动的重复 Set-Cookie。
- 保存规则和引擎确认生效是两个状态；同步失败保留已保存规则并明确显示未生效。
- 选中详情仅在变化时发送，普通流量事件不重复携带六份正文；TCP 按完整帧解码 UTF-8。
- 对用户后续编辑的接入文件整体保护，不单独删除仍被引用的 helper。

## 后台自动记录与独立 API 目录增量

- 用户已确认默认行为，需求无需再次询问：完成首次接入后，打开受信任本地 Flutter 工作区自动启动已安装 / 配置引擎，不静默下载；autoStart 默认 true。
- 工作台与后台会话分离，多根工作区按 Flutter 文件夹隔离；重新打开面板不会撤销本会话的手动停止。
- connection.json 保存连接地址、端口与已选 Android 设备，后台启动尝试恢复在线且已授权设备的本会话转发。
- history.apis 查询独立目录，累计次数不等于现存历史条数；旧历史只迁移一次，防止用户删除目录后被旧记录复活。
- api.delete 仅删除目录项，不删除历史或规则；未来新调用会重新发现。历史过期、删除或清空不删除目录。
- breakpoint.setInteractive 控制人工暂停：后台默认关闭，打开工作台开启，关闭 / 断连时释放等待断点并关闭；自动规则始终按当前配置执行。
- 增量已通过 59 项 TypeScript、36 项 Python、12 项强制 SQLite CLI 和 9 项 UI 测试；真实 IDE 与设备验收范围以本文件为准，不能用首版测试统计替代。

## EXIO 实际接入与复用（2026-11-08）

- 项目：`/Users/mark.pan/Documents/exio/exio_app`；Cursor + Flutter 3.47.8 + iPhone 18 Pro / iOS 27.2，dev flavor。
- 代理：`127.0.0.1:8080`，仅本机监听。模拟器不需要 Android reverse 或局域网监听；地址端口以工作台实际值为准。
- 启动项：`exio_app (API Mocks · iPhone 18 Pro)`；独立入口 `apps/exio_app/lib/main_api_mocks.dart`，Debug + `API_MOCK_PROXY` 才启用，通过现有 `apiClientInterceptorInstallerProvider` 安装适配器。保留系统可信根并加入当前 CA 公钥证书，不使用旧 `EXIO_DEBUG_HTTP_PROXY` 的无条件放行路线。
- 实测快照：10 个 API、39 条请求；多个真实 HTTPS 200，法币接口本地 Mock 命中 2 次，响应头带 `x-api-mocks-demo: exio-cursor`。计数是当次验收快照，不是后续固定预期。
- 结束状态：教程规则“教程 · 法币列表 Mock（原响应）”保留且停用；代理继续采集。重载 Cursor、未打开工作台时自动启动已实际验证。
- 自动发现修复：根 pubspec 的显式 Dart workspace 成员识别 Flutter，最多 256 项，不递归、不展开 glob，拒绝根外路径，按 IDE 根目录建立单会话。TypeScript 全套 59 项通过。
- 覆盖主 API Dio；下载临时 Dio、WebView、原生插件和 WebSocket 未计入覆盖。首轮超时后重试、登录恢复 401 已如实记录，没有登录或交易操作。
- 换电脑或 CA 重建需更新公钥证书；恢复常规开发先停止当前调试，切回原 `exio_app` 启动项，再停止代理。
- 接入与验证结论见本文件。EXIO 仓库内同步保存教程 `docs/api-mocks/README.md`，接入约束位于 `.harness/memory/rules/runtime-services.md`。

## API 工作台布局与正文阅读（2026-11-08）

- 目录按 lastAt、请求列表按 startedAt 倒序，客户端对乱序输入显式排序；存储端已有倒序和分页，跨页仍依存储排序。
- 目录可折叠、独立搜索；折叠不清除当前 API 筛选，折叠偏好通过 Webview getState/setState 保留；窄面板目录放在列表上方，不再直接隐藏。
- 点击新请求默认展示响应，提供请求/响应标签、放大详情/返回列表、状态/耗时/完整日期摘要；长路径两行截断，完整 URL 保留可滚动查看。
- 文本正文不依赖 Content-Type，自动尝试 JSON 格式化，支持切原文与复制当前展示内容；非 JSON 明确回退原文，二进制仅 Base64，无响应、空正文、截断分别展示。
- `webview/body.ts` 使用 JSON.parse 验证语法，但通过原始 token 格式化，不重序列化解析结果，保留大整数、数字精度、重复键和转义。正文 1 MiB、格式化结果 4 MiB、缩进深度 24 层设阅读资源边界，超限回退原文。历史实际快照不变。
- 本轮 68 项单元测试、17 项 Playwright、TypeScript/Webview 类型检查通过；截图使用合成数据。设备网络与上轮 MFA 代理超时问题未在本轮修复或重新验收。

## 0.0.2 VM Service 实现与证据（2026-11-08）

- `src/vm/client.ts` 使用 ws + JSON-RPC；请求超时、连接关闭和帧限制受控，错误不输出认证 WS。`profiler.ts` 使用 SDK HTTP profiling 服务扩展采集多 Isolate，按稳定 ID 去重，并在 Hot Restart 重发现。
- `session.ts` 与 UI / 引擎分离；连接、规则同步、Mock 开关和卸载串行。Mock 成功接入时改用 Dio 事件记录，避免与 SDK 两路重复；没有实例时继续观察。只恢复本插件改变的 profiling 开关，不清理其他 DevTools 数据。
- `injection.ts` + `resources/vm/interceptor.dart.txt` 通过 getInstances/evaluate 找已有 Dio 并安装运行时 InterceptorsWrapper；不修改源码，不替换 adapter 或 TLS。每 Isolate 上限 128 实例，周期重扫新实例，存在首请求窗口。
- 每阶段按原请求选最高优先级首条规则，本地 Mock 进入响应修改；跨源默认去源凭证。空规则和仅正文修改保留业务错误分类，仅明确改 status 后应用 validateStatus；onError 恢复限 badResponse，不能把网络错误变成伪成功。
- 正常停用立即尝试卸载；15 秒租约及心跳续期保护异常断开，意外断开重新启用 Mock 有约 16 秒冷却，可先重连观察。已发出改写无法撤回，停用后在途响应不再改写。
- VM 注入单正文上限 256 KiB；上传、流、自定义正文不主动读取。SDK profiling 的 App 内缓存无插件强制容量上限，不能用本地历史限制替代内存边界。Dio 层快照不是 wire 数据，App 其他拦截器仍会加工或短路。
- `storage.ts` 直接用 `/usr/bin/sqlite3`，无引擎 / Python 依赖；`vm-history.sqlite3` 与原 `history.sqlite3` 分离，目录 700 / DB 600。SQL 经 stdin，字符串 hex literal，不用 shell 拼接，不在错误里回显凭证。API 目录不随历史清理删除。
- 真实 Flutter iPhone 18 Pro / iOS 27.2 模拟器 8 项通过：观察 POST、已有 Dio HTTPS 本地 Mock、请求/响应修改、真实 503→200、Hot Restart、关闭再开启、异常观察断线后重连恢复 SDK 开关、应用入口 SHA-256 不变；noProxy/noHelper/noCA。纯 Dart 实测 Dio 5.9.0 / 5.10.0 / 5.11.1。
- 本轮 TypeScript / Webview 检查、构建和 UI 20 项通过；最终单测及 IDE 统计统一维护在本文件，不复用旧版代理统计。

### VM 注入可复用审计经验

- 未接管的 flow 必须完全旁路，不能改变应用自身 validateStatus 或业务 reject 的语义。
- 规则同步 / detach 必须串行，避免停用后的延迟扫描重新安装；异常断开要等旧租约过期再恢复修改权限。
- 用户正文可能含模板占位符或 Dart 插值，模板替换应一次完成，不重写用户内容。
- 完整 URI 修改 query 时需要处理 path 自带查询参数与删除，重定向仍按原始请求选响应规则。
- 本地 Mock 和流响应要保持外层 / ResponseBody 的状态及头部一致，正文改变后清理旧长度和编码头。

- 最终审计：运行中的代理与 VM 共用规则，VM 页保存也必须同步旧代理，避免 UI 已停用而旧代理继续旧规则；代理控制重连在 VM 页不得恢复人工断点。慢心跳仅允许一个在运行 / 排队，避免多次 RPC 超时延迟停用。
- SDK profiling 异常断线后恢复失败的 ownership 保留在内存；仅 VM pid + startTime + isolate 一致时重认领，成功恢复后消费记录，不能关闭后续外部工具开启的采集。连接断开后无法立即关闭 App 开关，需提示重连再断开或 Hot Restart；严禁自动 clear SDK 缓存。
- 二进制编辑资格按规则改头前原始 Content-Type 判断：非 JSON 的 List<int> 和非文本 Content-Type 只读，JSON 数字数组仍可修改。Dio 既有请求头匹配键先收集再逐个 remove，避免大小写无关 Map 的 removeWhere 动态类型错误。纯 Dart Dio 5.9.0/5.10.0/5.11.1 各 21 项真实 VM 验证通过。
- v0.0.2 最终：116 项 Vitest、20 项 UI、36 项真实代理回归通过；真实 Flutter 模拟器 8 项、Dio 三版本各 21 项通过。VSIX 包含模板，解包产物在 VS Code/Cursor 的隔离 VM 宿主 smoke 均退出 0；未替换用户当前安装，未提交或推送。详见本文件。

## EXIO VM Mock 实际 UI 验证（2026-11-08）

- 用户 EPXC 产品详情规则已启用且正文含 789，但 VM 处于只采集状态（运行时 Mock 关闭、接入 Dio=0），因此历史 source=vm、mocked=false，App 仍显示真实内容；规则启用和运行时 Mock 总开关是两层状态。
- 通过 Cursor“连接与诊断”开启运行时 Dio Mock，确认接入 1 个 Dio；模拟器返回 RWA 列表并重新进入 EPXC 后，Product Overview 实际显示“The WisdomTree 789Equity …”。最新历史 source=vm-dio、mocked=true、命中对应规则，响应正文含 789。
- 本次未修改 EXIO 源码、未热重启、不重放认证请求；保留用户规则与运行时 Mock 开启状态。此结果仅证明公开产品详情 Mock 接入，不能当作登录/MFA 验证通过。

## VM WS 默认接入（2026-11-08）

- 用户明确要求 VM WS 作为首要与默认接入，代理作为备用兜底。新 Workbench 和 Webview 初始状态均为 VM，无连接文件时不探测或启动缓存代理引擎。
- 沿用已保存的 proxy/vm；旧连接文件没有 mode 字段时按历史代理配置兼容，避免破坏现有调试链路。切换方式后继续持久化用户选择。
- VM 按钮标注推荐，代理标注备用，并说明 VM 不适用或手动断点场景；README 与 VM 专题同步。运行时 Mock 仍需显式开启，WS 不落盘。
- 118 项 Vitest、21 项 Playwright、类型检查、格式检查与构建通过；新增覆盖新工作区有引擎缓存仍默认 VM、不启动代理，以及旧版配置兼容和初始界面推荐入口。

## 规则启停可发现性（2026-11-08）

- 用户将小复选框及整体变灰的停用规则误认为 disabled。规则列表现使用带滑块、状态和点击动作提示的 button[role=switch]，整块按钮可点击，支持 Space/Enter，保留 aria-checked 和规则名称；只有实际操作繁忙时禁用按钮。
- 移除停用卡片整体 opacity，启用规则使用主题强调色与左侧色条；off 仍保留正常文字与编辑按钮对比度。680px 窄面板调整内容占比避免横向溢出。
- 类型检查、构建、格式检查与现有 21 项 UI 回归通过；额外用合成规则检查鼠标和 Space 均发出 toggle 消息，并人工查看深色、浅色和窄面板截图，产物位于 artifacts/rule-switch-*.png。不改变规则执行语义。

## 项目 UUID 绑定（2026-11-08）

- 用户确认 `.api-mocks/project.json` 保存 version:1、projectId、name、connection 和可选 settings；`.api-mocks/rules.json` 保存规则。VM WS、CA 私钥、历史及本机 Android 设备信息不进入项目文件。
- IDE 私有目录按 `projects/<projectId>/<workspaceUri SHA-256 前24位>` 隔离；同 UUID 的不同副本 / worktree 读取各自规则，SQLite 与后台会话分开。移动路径不保证接续旧路径历史。
- 项目设置优先于 IDE 设置，未指定时回退；本机 enginePath 不写入共享项目文件。会话使用启动配置快照，读取项目文件可同步规则，接入 / 采集参数变化提示重载窗口后生效，不能强制中断活跃连接。
- 旧规则 / 连接配置只在目的项目文件缺失时迁入，原文件保留；历史 DB、CA 和私有连接按白名单复制到新目录，旧数据认领标记防止换 UUID 重复导入。
- 配置非法、未知版本、符号链接越界均报错并保留原文件；外部编辑后先读取，再允许工作台继续保存规则，避免用旧内存规则覆盖磁盘改动。UUID 改变需重载建立新会话。
- 连接页项目绑定卡提供名称与 UUID，以及“项目配置”“规则文件”“读取项目文件”入口。当前规则启停按用户最终反馈只保留 switch、悬停提示和无障碍状态，不显示冗余启停说明文字。
- 项目文件是否纳入 Git 由用户决定，不自动 git add、提交或推送。专题文档为 `docs/project-binding.md`。
- 已执行构建及隔离配置的 Cursor VM IDE smoke：项目 UUID/名称、项目配置和规则路径、私有目录隔离、规则保存、外部编辑防覆盖、读取后切换规则、VM 连接及工作台关闭后保持连接均通过；认证 WS 未写入项目文件。此项使用合成 JSON-RPC 服务，不替代真实 Flutter 注入或设备验收。完整测试统计见本文件。

### 项目绑定最终整合验证

- 159 项 Vitest、23 项 Playwright 通过，类型、格式、构建与 diff 检查通过；Cursor 隔离 VM / 真实代理 smoke 通过。详见本文件。
- 项目卡长名称换行、顶部项目名称省略，680px 无横向溢出；规则启停仅保留 switch。截图为合成数据。
- 本轮不自动提交，不强制重载用户 Cursor；覆盖安装后由用户在调试方便时 Reload Window，再输入本次 Flutter VM WS。

- 最终 VSIX 已用 Cursor CLI `--force` 覆盖安装成功；安装目录的 extension.js、webview.js/css 与 VM 模板逐项 SHA-256 和 VSIX 一致。未强制 Reload Window，真实 EXIO 项目文件迁移等待用户方便时重载触发，不声称已对活跃 EXIO 数据做迁移验收。

## VM DDS 连接和状态同步（2026-11-08）

- 用户确认成功连接后禁用地址输入，显示“已连接 · 当前端点”，仅留断开，换地址先断开；前后端均防重复连接，不重置当前 Mock。
- VmServiceClient 支持最多两次字面 loopback 间 DDS 跳转，不使用不受限自动重定向；WSS 不得降级，不携带凭证到外站。VmConnectionError 对端口、超时、认证、路径和跳转分类，未知初始化错误仍脱敏兜底。
- VmSession 在初始化提交前检查真实 socket / 状态 / generation，意外断开立即失效本次初始化，清旧 endpoint 和计数；成功状态使用实际 DDS 端点。
- 174 项 Vitest、24 项 Playwright、类型 / 格式 / 构建通过；真实 Flutter 从原始 WS 经过 DDS 跳转后 getVM 只读验证通过。未改 EXIO 源码、未发业务请求、未保存认证地址；完整验证见本文件。
- 最新 VSIX 解包后的 Cursor VM 隔离宿主退出 0；已强制覆盖安装，安装的扩展和 Webview JS/CSS 与构建 SHA-256 一致。未自动重载用户窗口，需重载后输入本次有效 WS；未提交或推送。

## 0.0.3 WebSocket 实现与验收（2026-11-09）

- `src/vm/websocket.ts` 与独立 Dart 模板包装已有 dart:io WS 的入站订阅及协议编码前稳定出站订阅，覆盖 add/addStream/addUtf8Text；不修改应用源码、adapter/TLS。运行时结构探测，handler 身份保护，15 秒租约；外部工具改 handler 后插件旧 wrapper 也立即旁路。
- `src/ws/` 提供独立状态机、规则及私有 SQLite。WS Mock 与 Dio 分开；RPC/同步失败停止续租旧规则；同步 invalidate 和 epoch/revision 防旧异步结果复活在线状态。存储/事件队列有界，过载只丢记录并计数，业务流不等待 IDE。
- 握手仅成功101能用于关联，以Isolate/本地端口/远端地址端口唯一匹配；握手绑定socket serviceId不可转移，URL未知不命中URL规则。控制连接排除、临时规则随准确连接关闭过期。新VM握手不入HTTP目录，旧VM握手只投影不改事实或旧累计数，代理握手沿旧行为。
- WebSocket Tab：连接/消息、原始与生效对比、JSON/原文、复制、分页搜索、独立采集与Mock、手动入站推送，以及WS规则CRUD/排序。规则外部编辑需读取项目文件，不覆盖磁盘，失败保留编辑草稿。
- 233项Vitest、28项UI、TypeScript/Webview类型检查、格式检查、构建通过；Cursor与VS Code隔离VM宿主新WS规则/查询/详情/冲突保护链路均退出0。Python代理规则/存储17项通过，19项引擎集成因未指定MITMDUMP跳过；本轮未宣称全部代理实测。
- Dart3.13.7真实隔离WS/WSS：双向replace/drop/push、UTF8/流、二进制、pingpong、pause/resume、租约旁路、未发送close、SDK握手→URL规则、外部handler所有权、500burst全部业务送达且400遗漏计数。每种保存115消息。
- Flutter3.47.8/Dart3.13.7，iPhone18 Pro/iOS27.2模拟器一次性fixture四连接：dart:io WS/WSS及web_socket_channel3.0.3 WS/WSS，双向规则/推送不串线、addUtf8Text/addStream、卸载恢复、Hot Restart新isolate/新ID/旧推送拒绝和采集恢复均通过，25消息，无warning，fixture源码SHA不变。未连接或修改用户EXIO App。
- SDK HTTP profiling会缓存HTTP正文，App内无本插件强制容量上限；本机历史上限不能替代该边界。Android/iOS真机、其他SDK、Socket.IO/原生插件/WebView未验收。具体见本文件。代码未自动提交，未覆盖用户当前安装。

- 最终0.0.3 VSIX已生成，解包逐项核对extension.js、webview.js/css及两份Dart模板与构建一致；使用解包产物在Cursor隔离宿主执行新增WS消息链路验收退出0。SHA-256记录于忽略目录artifacts/v0.0.3-package-report.json。未覆盖当前安装。

- 用户随后要求覆盖安装到 Cursor，CLI `--force` 安装 0.0.3 成功；活动扩展登记为 api-mocks.flutter-api-mocks@0.0.3，安装后扩展/Webview JS/CSS 与两份 Dart 模板均与 VSIX SHA-256 一致。未自动重载用户窗口。用户已明确要求提交本轮实现。

## VM 自动发现与连接（2026-11-09）

- `src/vm/discovery.ts` 提前注册公开 debug custom/start/stop 监听，合并 Flutter appStart 的实际 mode/device 与 debuggerUris；不依赖 Dart-Code 私有数字枚举或复制剪贴板命令。DTD 通过公开 API v3 URI 接入，订阅 Editor / Service 并调用 Editor.getDebugSessions 补查，处理延迟就绪、超时和旧响应。
- 候选摘要与地址分离，真实路径按最具体工作区归属；另一个根目录缺失不影响有效根。DTD 多会话完整快照原子发布；stop tombstone 不被迟到 DTD started 清除，revision/generation 防旧异步结果复活。地址不会进入 WorkbenchState。
- `autoConnect.ts` 独立管理默认关闭至Workbench初始化完成的自动调度、唯一候选、多候选选择、三次预算、手动优先、暂停与owner断开。回调只负责连接与历史刷新；历史刷新异常不误报VM连接失败。project.settings.autoConnectVm布尔校验、IDE配置更新及项目读取即时应用，关闭设置保留在线连接。
- 新增 `vm.discovery.connect` 消息动作，以ID选择候选，Webview展示设备、来源、脱敏端点、等待/失败/暂停状态，390px窄屏无横向溢出。所有Mock与WS采集仍手动开启。
- 本轮269项Vitest、31项Playwright、类型/格式/构建/diff检查通过；Cursor与VSCode合成隔离消息链路退出0。真实Cursor3.29.9（宿主API1.128.0）及VSCode1.116.0，Dart扩展3.146.0，Flutter3.47.8/Dart3.13.7，iPhone18Pro/iOS27.2各9项断言通过：IDE launch/attach、真实HTTP记录、已有会话DTD补查、HotRestart、手动断开抑制与显式恢复、stop/start及源码SHA不变。未修改或控制用户EXIO会话。
- 自动连接可能早于应用HTTP profiling服务就绪，测试需等待vm.state.isolates>0后发请求；不承诺补抓采集就绪前流量。真实测试使用/tmp独立fixture与IDE profile，只控制自身调试会话；Android/真机/其他SDK未验收。报告在忽略目录artifacts/vm-discovery-{cursor,vscode}-report.json。
- 用户随后要求安装并提交：重新构建0.0.3 VSIX，解包后Cursor隔离VM消息链路退出0；Cursor CLI --force覆盖安装成功，活动登记0.0.3。安装后的extension.js、webview.js/css及两份Dart模板SHA-256与包一致；package.json除Cursor新增__metadata外内容一致。校验报告artifacts/vm-discovery-package-report.json。未自动重载当前窗口，需用户在调试方便时Reload Window加载新版。

## Dio Mock 控件简化（2026-11-09）

- 按用户确认保留连接页位置，复用规则列表button[role=switch]的滑块样式，去掉多段技术说明和重复标题；保留实验性标记、一句说明，重新发现按钮仅开启时显示。vm.mock消息和禁用条件不变。
- 类型检查、构建、格式/diff检查及27项工作台UI回归通过；扩展现有用例验证鼠标/Space切换、繁忙/断线禁用、390px布局及卡片高度，合成窄屏截图artifacts/dio-mock-switch-narrow.png已目视检查。
- 用户随后要求安装到Cursor：0.0.3 VSIX重新构建并CLI --force覆盖安装成功；扩展、Webview JS/CSS与两份Dart模板均与VSIX及构建SHA-256一致，清单除安装元数据外一致。报告artifacts/dio-mock-ui-install-report.json。未强制Reload Window，未提交本次UI改动。

## 六个 Tab 内容优先布局（2026-11-10）

- React/CSS 调整共用紧凑顶部，内容区使用剩余窗口高度并独立滚动；覆盖连接、HTTP 历史、WebSocket、Mock 规则、断点和 MCP。
- 历史高级条件展开/收起保留查询；规则模板、导入导出、项目文件、WS 采集说明、MCP 维护与说明折叠。VM 已连接收起地址输入，错误/冲突及手动开启语义保留。
- 类型检查、构建、修改文件 Prettier、git diff --check 和36项 Playwright通过；新增1280px/390px六Tab内容位置、主区域无横向溢出及筛选保留检查，合成数据截图位于 artifacts/compact-*.png。已目视检查截图；本轮未启动IDE GUI、未安装或提交。

## 0.0.5 打包与 Cursor 安装（2026-11-10）

- 用户要求发布新版本、commit并安装Cursor，补丁版本递增0.0.5。manifest、lockfile、MCP serverInfo、包名、README/CHANGELOG及验收说明已同步。
- 324项Vitest、36项Playwright（布局轮）、类型检查、全仓格式检查与构建通过。本轮不重复设备/IDE GUI验收。
- Cursor CLI --force安装成功，CLI已列出0.0.5；包内25项文件与当前源码/构建及安装目录逐项一致，manifest除Cursor元数据外一致。构建与安装桥接分别通过SDK stdio：0.0.5、19工具、4 Prompts、5资源、离线指南读取。报告artifacts/v0.0.5-install-report.json。
- 当前在main，无远端；提交本轮布局和版本改动，不推送。未启动IDE GUI、未访问钥匙串、未强制重载窗口，用户方便时执行Developer: Reload Window加载新版。

## Flutter 长生命周期 E2E：套件清单与 CLI（2026-12-11）

- 本地 HTML 和 `npm run e2e-session` 共用 `createFlutterBatch`。`PILOT_E2E_CONFIG` 从可信磁盘配置加载项目和设备；页面只传套件 ID。原生套件仅消费 Flutter JSON reporter；联跑套件冻结 v2 Scene 并核对独立 HTTP/WS 观察窗口；不通过当前 IDE 或持久激活场景。
- 用例 ID 与 Dart 的完整名称匹配；Loader、全局夹具事件不计为正常业务用例。CLI 和看板跨进程锁同一设备与 App 目录；结果未确认、Mock 错误或进程丢失时不重放。复用进程的边界是一个 Flutter 测试文件；真正的页面与持久状态要由业务测试显式重置。
- 执行和归档见 `docs/testing.md`。本轮证据只覆盖专用 iOS 模拟器上的本机夹具。

## 独立 Flutter Debug runner MVP（2026-12-12）

- `pilot-debug list/run/status/cancel/report/center` 与测试中心复用 `runDebugSuite`。可信项目登记 `.flutter-pilot/suites.json`，冻结 Scene 快照，先连 VM 启动扩展，再安装公共和用例 HTTP 规则，严格回环、不转发。用例内重启轮换通道凭据、保留 case ID 及 Mock 状态；例间换 ID、规则、状态和证据窗口。逐例 JSON/JSONL、批次 JSON/HTML 可离线读取。IDE 命令打开同一浏览器页面，不接管批次。
- iOS 27.2 专用模拟器 / Flutter 3.47.8 / Dart 3.13.7 验证：正序 `9d6fec31-2b80-4d63-96b6-f01a8501f9d0` 3/3（500 ms 延迟回执、成交后 reload/restart、Deposit、挂单），反序 `0bcc7aa2-11c6-4334-ad60-e785a5fba917` 3/3；先挂单后成交 `a8c700be-33c5-4894-84ea-9fd78e5e15f5` 1/1；模拟权限拒绝→允许 `84d51770-1ee8-4505-872b-2341bd2e64d8` 2/2。每个批次一次冷启动，报告保存在本机 `artifacts/debug-runner/`。本轮不把本机示例的沙箱订单/资金夹具声称为业务项目真实验收。操作与边界见 `docs/testing.md`。
- 构建产物最终正序复跑 `1dc7396d-b40b-46e2-a24f-9cba588df617`：3/3、一次冷启动、`simulator_confirmed`。Chrome 测试中心点击发起状态转换批次 `2e1d0b76-0b8d-480e-a9dc-81f008fc49a2`，1/1、一次启动，另开 Chrome 页面读取同一报告。952 项 Vitest、114 项 Playwright、类型/格式/构建及新增 Dart 文件分析通过；未安装或发布。

### 独立 Debug runner：系统权限和控制端验证（2026-12-12）

- 协议测试不能替代设备：示例 iOS 正序、反序和单跑均已通过；独立 WS 用例先验证挂单 UI 再单次推送并关联同订单。四个首次权限用例分别在 iOS 27.2 简体中文、Android 14 `en_US` 专用模拟器通过。另验证已授权不触发真实权限动作。批次 ID 和验证范围见本文件。
- 浏览器或 IDE 的启动请求只派发独立 CLI 子进程；中心退出不取消。队列调整按实际用例 occurrence 核对，不凭位置跨例操作；持久化失败或恢复时不推断终态。隔离 VS Code 实测从 IDE 创建、独立浏览器读取同一用例和报告，未改日常 IDE。
- 首次权限、批次运行和清理证据均区分模拟与真实系统；真实业务宿主需明确仓库、专用设备与授权，示例通过不能替代该阶段。

### EXIO 宿主预检与 monorepo 启动（2026-12-12）

- EXIO 的 `.flutter-pilot/` 位于 Git 根，而 Flutter app 位于 `apps/exio_app`。独立运行器以根目录冻结 Scene/用例、报告和项目锁；`flutterRoot` 仅改变 Flutter 子进程 cwd，`entry` 相对该子包。`flavor` 与非秘密 `dartDefines` 分开传 argv，不开放通用启动参数或网页编辑。解析真实路径后拒绝逃逸项目和包的 symlink。
- 独立 EXIO worktree 的正式 Dio 工厂预检通过：`76674804-f27c-4438-aad1-159d7e7974a9`，一次冷启动、两例跨代次通过、两次本轮 Mock、模拟器退出确认。此入口不是业务 `main`，不证明 EXIO 认证、WS、持久化或原生后台隔离。报告索引见本文件。

### EXIO 独立业务回归

- 套件可独立叠加 `commonScenes`；依赖闭包包含项目及所选套件公共 Scene。`network.wsReplyRules` 只对列出的 outbound replace 规则在原连接回包；`textEquals` 支持 LF 精确匹配。独立 HTTP JSON body 的完整字符串 token `${fixture.unixSeconds}` 在逐例开始绑定为 Unix 秒数值，例内热重启保持不变。
- v3 组合 UI 断言通过唯一祖先 Key 获取同帧子树，不因复杂页面的无关 Widget 数量大而截断。VM 对有异步按压回调的包装控件要求唯一已挂载指针识别器，仍做禁用、遮挡和命中检查；不直接调用回调。真实 EXIO 正序、反序和各单例报告见本文件。
- 独立测试中心只负责同项目的 FIFO 派发；关闭中心不撤销已派发的子进程。在线时 CLI 与 MCP 走同一入队入口；未确认清理则不继续派发。报告只存定义引用、Git 基准与冻结 SHA-256，恢复后通过 `verify-definition` 校验，不持久化凭据或敏感夹具副本。

## 独立 E2E 复用和规模验证（2026-12-15）

- 插件、CLI 和测试中心共用独立运行器及有序合批。纯 UI 明确使用 `offline_ui` 时复用普通 Debug 启动项或 `lib/main.dart`，自动捕获 VM。macOS 可自动选择唯一已启动的专用模拟器。`ui_reset` 同套件复用 isolate，在真实 UI 恢复后验证起点。预检和清理失败阻断后续派发。
- 默认严格 Mock 保留启动屏障。已声明 `residentReset` 的宿主逐例确认环境关闭，重新安装 Mock 凭证与运行 ID。EXIO 保持原 Debug 入口和热重启，未编辑其业务源文件及夹具。严格 Mock 的启动、例内热重启与惰性请求负例均跳过下一例，独立监听端连接数为零。适用范围按验证的传输通道记录。
- 冻结 Scene 和可静态编译的 Action，按 isolate 复用 UI 注入。点击前在 Flutter 端验证两帧稳定性，实际派发依旧重新检查目标。大批次索引限频并保留摘要，逐例保留 JSON、JSONL 和 PNG，移除批次及逐例截图张数上限。旧报告继续读取。
- 专用模拟器实测 2000 次离线 UI 执行全部通过，平均 340 ms，2000 个 PNG，清理确认。独立 Runner 将稳定 Key 可点击等待与指针派发合并到一次 VM 调用，带 `.dispatch` 断言锚点的流程保留派发前基线。EXIO 连续三轮 46/46，平均 4.284 秒，首次点击由 1.364 秒降到 1.057 秒，每轮保存 174 张截图。批次 ID、P95、漏 Mock 报告及性能缺口见本文件。
- 通用严格 Mock 的自动入口及完整用例质量检查未落地。后续验收包括随机顺序复验和持续内存采样。

## 0.0.41（2026-12-16）

刷新全部重读项目、启动配置、场景、测试和套件，刷新场景同步激活 Mock。搜索框支持清空。类型、格式、构建、22 项工作台回归通过。178 项相关测试中一项提示断言首次失败，恢复接入设置提示后单项复验通过。Cursor CLI 安装、构建与 VSIX 和安装目录核心文件比对通过。离线 MCP 发现通过。未重载活动窗口，未在真实设备检查网络命中。

已推送并核实远端分支与 v0.0.41 标签均指向 9f81ccb1816485477e37c3997f3880c663448bc4。

## Flutter Pilot 0.0.42 · 2026-12-16

Web 自动化批次支持托管 Chromium、Web 启动配置、逐例隔离和可选连续存储。类型检查和构建通过，Vitest 82 项、Web HTTP/WS/UI/E2E 157 项、Playwright 工作台与隔离 3 项通过。独立 Web 批次及隔离 VS Code 与 MCP 联调通过，批次 203139f6-0f9e-4a96-8061-360ad3a56764。安装到本机 Cursor，未重载活动窗口。核对 VSIX 与本地构建及安装目录共 15 个文件。安装版验证手册同步、差异备份、Web 示例两例与截图、离线 MCP 工具和 Prompt 发现。仅验证托管 Chromium，未发布扩展商店。VSIX SHA-256 为 ebe36a54385d63a870c17d2b576bbdbe795cf79936943a96c6926e3a9f2a8b2c。

已推送 origin 的 codex/flutter-pilot-independent-test-runner 分支及附注标签 v0.0.42。远端分支与标签解引用均核对到发布提交 21ebc24bfc91adc2f042795ccede5e209bb65f1e。

## Flutter Pilot 0.0.43 · 2026-12-17

子代理审查后修复复用握手失败继续派发、嵌套参数泄露、GoRouter push 顶层位置及旧代次清理问题。严格 Mock 同页复用需要宿主接入 residentReuse。测试使用独立 Flutter 测试进程，未在专用模拟器或 EXIO 上测量性能。

Vitest 1056 项、工作台 32 项、Flutter 示例 7 项通过。类型、格式、Dart 分析与构建通过。Cursor CLI 已安装，核对 62 个构建和资源文件、手册同步和差异备份，离线发现 70 个工具和 78 个 Prompt。发布目标为 origin/main 和附注标签 v0.0.43。VSIX SHA-256 为 09144da7c66616e42d1b78523d0f0d198889a9e5776b495d1e18216ce2f9bc12。

## Flutter Pilot 0.0.44 · 2026-12-17

合入 main 工作区的 Web 批次默认截图、HTML 报告和说明。默认 case_end，显式 false 关闭，Flutter 沿用原截图设置。补充报告统计、逐例视图及失败日志链接回归。类型、格式、构建、207 项 Vitest、3 项工作台与浏览器隔离测试及托管 Chromium 批次联调通过。安装与推送核对记录见本地 artifacts/remote-0.0.44.json。

## 0.0.45 · 2026-12-17

main 工作台 MCP 新增 Cursor 项目记忆预览、复制与随包指南。类型检查、扩展和 MCP 传输测试、项目文档同步测试、MCP 工作台测试通过。Cursor CLI 安装并比对 VSIX、构建、模板及随包文档。未重载 IDE；真实剪贴板和新对话调用未验收。

## 0.0.47 · 2026-12-17

更新项目记忆与空列表回归指南。类型检查、88 项项目与 MCP 测试、9 项工作台测试通过。Cursor 安装后核对 11 个文件并验证离线 Prompt 列表和 capabilities。宿主手册同步与备份通过项目测试，未重载实际 IDE。

## 0.0.48 · 2026-12-18

回归报告多图预览，Flutter 批次含秘密输入声明时禁用截图。刷新全部移入导航栏，MCP 首屏检查对准项目记忆。类型、格式、构建通过，相关 Vitest 241 项、工作台 123 项通过。已安装 Cursor，核对 16 项包内容和版本，离线 MCP 发现及 capabilities 读取通过。宿主手册同步和备份由项目测试覆盖；未重载 IDE，未做真机验收。main 与附注标签 v0.0.48 的远端核对结果见本机 artifacts/release-0.0.48.txt。

## 0.0.49 · 2026-12-18

main 快进合入 333a5f1、6cd79c6。类型、格式、构建、Vitest 1068 项、工作台 123 项通过。Cursor 已安装 VSIX，核对 16 项（清单仅多安装元数据）、离线 MCP 发现和项目文档同步备份测试。未执行真机回归或重载活动窗口。发布目标为 origin/main 和附注标签 v0.0.49。

## 0.0.52 VM 接管与按需登录（2026-12-18）

显式 after_attach、逐例登录及宿主夹具。拒绝重复登录命中、例内重启及非 UI isolate 的夹具。类型、格式、构建、1080 项 Vitest 和 124 项工作台测试通过；宿主初始化夹具验证示例、同步和差异备份。Cursor 已安装，构建和随包手册一致，使用空 registry 验证离线 MCP（70 工具、78 提示词）。未跑真机业务登录。分支 codex/zero-intrusion-vm 与附注标签 v0.0.52 的远端核验结果见 artifacts/v0.0.52-install-report.json。

## MCP 交互元素发现（2026-12-21，未发布）

- get_interactive_elements 默认只列交互候选，支持 flutter、device、web。用本次返回的 selector 和原 target 操作，临时引用不存入 Scene。Web 限主文档，引用绑定 Page 和 DOM 节点，支持 tap、enter_text、scroll。
- Flutter 注入模板夹具验证无 Key 点击、禁用、输入脱敏、去重、引用更新和输入。Chromium 验证点击、输入及替换拒绝。原生仅 Android/iOS XML 夹具，未实机确认遮挡和输入。
- typecheck、build、format:check 通过。首次全量 1073 通过，最终全量 1072 通过，local-browser-mock 请求体用例 ECONNRESET，单独复跑该文件 4/4 通过。未安装或重载 IDE。

### 交互元素发现文档同步（2026-12-21）

- 同步仓库 README、MCP、移动端、Web、Scene 编写与操作格式、测试指南，补齐离线 Prompt、工具导航和宿主手册。三通道调用示例随 ensureProjectDocs 同步到宿主 docs/example/interactive-elements.json。新功能完工前同步三类文档的约定已写入 PROJECT.md 和 AGENTS.md。
- project、mcp-guide、testcase-protocol 共 68 项通过，覆盖临时宿主初始化、差异备份、示例生产参数校验和离线发现。类型检查、构建、格式检查通过。vsce ls 确认手册、示例和初始化模板在打包清单内。未发布或改写现有业务项目。

## 2026-12-22 Viktor 集成

工作台与命令面板复制同一份 resources/memory/viktor-integration.md，项目手册同步 viktor-guide.md。类型检查、构建、宿主同步与备份、剪贴板、1280px 与 390px 工作台通过。全量测试首次四项失败，两个文件串行复跑 136 项通过。vsce ls 包含两份资源。未发布或安装 VSIX，未用其他工作树的设备会话做业务验收。

## 侧栏项目刷新

项目名右侧刷新图标复用 project.reload，按文件夹定位，保留启动项单独重读。类型、构建、格式、170 项扩展及项目与离线指南测试、6 项工作台测试通过。代理快速重连首次失败，单项和整组复验通过。未安装或重载 IDE，未在真实侧栏点击或同步具体宿主。

## 0.0.57 发布验收（2026-12-22）

Cursor 已安装，87 项扩展文件比对通过。离线 MCP 71 个工具、79 个提示词，capabilities 可读。发布阶段追加 93 项测试通过，覆盖宿主同步、备份、示例与协议。未重载活动窗口。远端 main 和附注标签核验见 artifacts/v0.0.57.txt。

## 2026-12-22 工作台业务测试多选

- 工作台按批次和用例选择，搜索只影响匹配项，未分组只读并保留单条调试。目录和计划读取不解析 Flutter 实际入口。运行仍按正式入口预检。整批沿用 suites，部分选择用 caseFilters 按套件和用例 ID 保存，批内重复按出现序号区分。配置冲突需重读。直接保存并运行时复核选择和套件版本，部分批次排队、执行用同一份带版本的筛选，旧测试中心不能静默放大范围。
- 仓库、随包宿主手册及示例、离线指南和 Prompt 已同步。类型、格式、构建通过，相关单元及协议 130 项、工作台 scene-actions 21 项通过。补充保存到启动的冲突保护后复验 quick-test 14 项，含缺入口和配置变化的实际空结果 HTML。Web 批次冒烟通过，测试中心派发两条重复用例中的第二条，终态为 passed 且报告只有一个执行项。临时宿主同步和差异备份通过。核对本地 VSIX 和构建产物、筛选示例一致。
- 只读检查 exio_app 目录，6 个批次、39 个执行项、4 条未分组。工作台浏览器预览使用实际目录数据。宿主仍缺 lib/main_flutter_pilot.dart，未替换启动入口、改写宿主、运行真实 Flutter 批次或安装发布。

## Viktor 跨工作树提示词验证

复制提示词内嵌完整阶段指南，工作台测试比对随包正文及清理、交付约束。临时 Git 宿主忽略 docs 后，新 linked worktree 的 startup、resume、clear、compact 与 SubagentStart 均返回完整区块。剪贴板、项目同步、MCP 指南共 66 项通过，类型检查通过。未执行真实交付和设备业务用例，未发布。

## 2026-12-28 · 本机 MCP 与插件同步

安装脚本与插件共享发布逻辑，校验版本头和完整内容，串行原子替换项目/全局共用桥接。IPC 双向校验插件版本，跳过旧会话并提示重连。审查 Live 路径时统一 setup / recovery 的会话和网络检查，并在 VM 清理异常时仍释放租约。类型、格式、MCP 和项目测试（166 项）通过。Cursor 0.0.59 本地覆盖安装，VSIX 与安装目录 96 文件一致；本机桥接与安装包一致，隔离空注册目录下项目及全局 initialize 均为 0.0.59，88 工具、99 Prompt。未重载已有窗口、未替换运行中客户端、未执行 Monkey 或验收真机，未发版。


## Monkey 控件忽略名单（2026-12-29）

- 项目 `launch.monkeyIgnoreTargets`、Profile 与单次 `ignoreTargets` 合并。测试中心每行录入一个标识。Flutter 比较真实字符串或整数 ValueKey，Web 比较 test-id 属性值；区分大小写、支持容器和重复标识。Monkey 发现和实际输入都检查名单；起始或恢复动作命中时保留明确失败码。动态命中且已有点击回执时保留待确认语义。
- Chromium 真实验收重复标识、容器、iframe、通过角色定位的起始动作、输入中动态标记及实际测试中心请求。iOS 专用模拟器 Flutter UI 冒烟 69 项，严格 Mock 一句话探索通过；同台模拟器接入运行中的合成 App 探索 60 步，受保护控件的请求未到达服务。Android、真机与具体业务宿主的名单未实测。
- 类型、格式、构建、5 项测试中心 Playwright 通过。排除扩展集成文件后 Vitest 82 文件、1074 项通过，4 项跳过。全量首次运行的文档和注入测试在修正夹具后通过；原有扩展集成在工作区的 MCP 同步改动下仍报会话缺失与模拟扩展上下文缺 `packageJSON`，未改动该同步逻辑。仓库、MCP 能力与离线 Prompt、随包宿主手册和示例已同步，临时项目验证初始化和差异备份。未发布或安装插件。

## 工作台项目 Monkey 忽略配置（2026-12-29）

- 连接与诊断可读取、编辑、保存和打开 `.flutter-pilot/monkey-ignore.json`。保存校验生产 schema、使用文件版本检查并原子替换。新 Monkey 任务合并独立文件、旧启动配置、Profile 和单次名单。空文件模板保留旧配置的行为，文件无效时预检说明配置位置。
- 156 项相关 Vitest 和 69 项工作台及测试中心 Playwright 通过，类型、格式、构建通过。Chromium 使用独立文件验证容器和 iframe 等受保护目标，iOS 专用模拟器接入运行中的合成 App 完成 60 步，受保护控件未发送请求。未在 exio_app 运行 Monkey。
- 已在 exio_app 创建空名单，同步手册与示例并核验备份。Cursor 0.0.59 本地覆盖安装，核对 VSIX、安装目录 97 项文件与项目／全局共用 MCP 桥接。两种 MCP 入口握手和离线指引通过。活动 Cursor 窗口尚未重载。

### 独立 Monkey 忽略控件标签页

- 工作台顶部在「测试」后增加「Monkey 忽略控件」。Flutter 可分别添加字符串和整数 ValueKey，Web 可添加 test-id。逐项移除、保存以及打开或重读 `.flutter-pilot/monkey-ignore.json` 使用同一份项目名单。
- 类型、格式、构建、156 项相关 Vitest 和 69 项工作台及测试中心 Playwright 通过。验证切换标签页保留草稿、窄窗口布局、同值异类型、移除、保存及文件重读。同步 exio_app 手册并备份旧副本，现有名单保持原内容。Cursor 0.0.59 已覆盖安装，97 个文件、共享 MCP 桥接和两种 MCP 入口的离线指引均核验通过。活动窗口尚未重载，本次未运行设备业务流程。

### 统一 Monkey 配置标签页

- 「Monkey 配置」覆盖项目默认值、Profile、接入限制、忽略名单及单次运行参数。表单由生产 schema 生成。项目配置可在工作台保存到 `.flutter-pilot/monkey.json`，也可直接打开文件编辑后重读。首次编辑带入旧测试启动配置，现有独立忽略名单继续使用 `.flutter-pilot/monkey-ignore.json`。
- 类型、格式、构建、157 项相关 Vitest 和 70 项工作台及测试中心 Playwright 通过。Chromium 冒烟从独立配置读取 Profile，验证旧名单、项目名单、Profile 和单次名单合并，以及起始动作和输入时检查。新增随包配置示例通过生产校验，exio_app 已同步手册、示例及空配置，未运行其业务 App。
- Cursor 0.0.59 本地覆盖安装，98 个包内文件与构建及安装目录一致。已同步并校验共享 MCP 桥接，修复 exio_app 内指向其他用户路径的 Cursor MCP 项目条目，项目和全局启动参数分别通过隔离的离线 initialize 和 `monkey_testing` Prompt 校验。活动 Cursor 窗口尚未重载。

## Flutter Pilot 0.0.60（2026-12-30）

- 交付 Flutter 和 Web Monkey 规划式探索、部分用例选择和严格 Mock 隔离宿主。发布引用为 `codex/monkey-testing` 和附注标签 `v0.0.60`，本地包为 `artifacts/flutter-pilot-0.0.60.vsix`。
- 通过类型、格式和生产构建，Vitest 1,222 项通过、4 项条件跳过，Playwright 132 项通过。Chromium 的常规和一句话 Monkey 报告入口均实跑通过。详见 [Monkey 验收](../../docs/monkey-acceptance.md)。
- Cursor 0.0.60 校验 98 个扩展文件。共享 MCP 桥接与安装文件、VSIX 字节一致，项目和全局 initialize 均返回 0.0.60，离线发现 88 项工具与 99 个 Prompt。临时 Git 宿主验证 20 个生成的手册和示例，旧副本直接覆盖，Git 忽略且无备份。
- 本轮未重跑 Flutter 设备或具体业务宿主，未重载活动 Cursor 窗口。
