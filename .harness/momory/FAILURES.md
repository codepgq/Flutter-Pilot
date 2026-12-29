# 问题与验证记录

## 随包手册的备份混入宿主工作树

- 0.0.36 引入同步时，为保留可能被覆盖的本地修改，把旧副本写到宿主 `docs/backups/`。回归测试和随后发布核对了副本内容与同步结果，遗漏了备份位置及 Git 忽略规则。版本内容变化也会触发备份，造成旧批次随更新累积。
- 生成手册和示例按随包版本直接覆盖。用真实临时 Git 仓库验证忽略结果、覆盖时不生成备份、团队文档可跟踪。旧备份目录只保留 Git 忽略规则。

## 2026-12-27 把宿主的业务安全当成插件职责

- 接入模式首版强制登记测试环境和白名单，内置下单、转账等高风险词，默认拦截写请求；严格 Mock 也要求宿主先声明隔离。用户指出这越过了项目边界，已全部移除或改为可选。
- 设计约束时先区分“保护插件自身行为”和“替宿主做业务决定”，后者只提供可选配置。见 PROJECT.md 的“项目边界”。
- 只读网络采集每秒轮询一次，短任务会丢失末尾请求。取证前需主动调用 `pollNow`。网络记录已脱敏，冒烟按条数核对，不搜索域名或路径。

## 2026-12-27 接入模式的停止原因被覆盖

- 防护层在操作前发现越界写请求时，引擎先抛出通用的 `ACTION_UNCONFIRMED`，任务终态看不到真实原因。防护层现在自行保留停止原因，由会话优先采用。冒烟断言须核对 `reason`，不能只看 `uncertain`。
- `flutter run --machine` 的输出含以 `[` 开头的普通日志，解析事件前要匹配 `[{`。

## Monkey 启动异常断言与 CLI 原因缺失（2026-12-27）

- `--quick --fault=startup` 的产品结果正确，但冒烟脚本只接受 `state: startup`。观察起点阶段捕获的异常使用实际页面状态，脚本按两种起点分别核对。
- 只输出错误码会掩盖可直接处理的配置问题。用户可读的 TestError 应带原因，未知系统错误保持概括。

## Monkey 异常验收发现的问题（2026-12-25）

- Flutter VM `evaluate` 能返回不等于应用事件循环有响应。心跳用独立、只读的 Dart 回执，不排队到正在执行的输入后，也不使在途 tap 失效。专用宿主阻塞事件循环和调试 Socket 断开是不同故障，按证据分类。
- Playwright 默认的焦点仿真会让已切后台的页面保持 `visible`，不能用窗口焦点或 DOM 事件注入代替。显式有界面可见性测试使用自有 Chromium 私有 CDP 管道禁用该仿真，其余独立 Context、Service Worker 禁用、代理与拦截不变。
- Web 启动漏 Mock 能在起点检查后触发异步 Promise 拒绝。Worker 将首个隔离故障单独保留，读取运行时错误时优先返回环境故障，并阻止后续输入。真实 Chromium 已验证零探索步且报告 `MISSING_MOCK`。
- 测试中心会按既有逻辑迁移旧 Test Case 资源；一次性配置实跑应在迁移后比对有效 launch 索引，而非读取已弃用旧清单。并行合成宿主各自使用独立 esbuild 输出，不共享临时 CJS 文件。

## EXIO 严格 Mock 查询报入口不存在（2026-12-22）

- `list_debug_tests` 和一键测试共用的定义读取原先对开发树的 `entry` 直接调用 `realpath`。EXIO 用 `ios-host.patch` 仅在临时副本创建 `lib/main_flutter_pilot.dart`。手工脚本能跑并不表示从原树启动也有入口。
- 严格 Mock 的生成入口显式配置 `launch.isolatedHost`。查询只验证路径边界、配置和引用，运行时才校验副本内的普通 Dart 文件。未升级的测试中心和 IDE 内存实例仍需重新加载。禁止将宿主补丁应用到开发树或退回普通入口。
- 启动后若出现 `missing_mock`，单独对照本轮请求与业务读取链路。EXIO 交易首页刷新读取活跃订单、历史订单和随后请求的成交列表，需分别核验命中。

## 不完整 GIT_CONFIG 导致 Flutter 预检失败，以及同 URL 私有连接推送（2026-12-20）

- 宿主 shell 若设置了 `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_*` 却缺少对应 `GIT_CONFIG_VALUE_*`，git 以 128 退出。Flutter 启动会调用 git，设备预检因此失败，界面只显示「Flutter SDK 或设备枚举失败」。运行器现在丢弃不完整的 GIT_CONFIG 覆盖，并在预检失败时保留命令输出。
- EXIO 公私 WS 共用同一 feeds URL。只按 URL 推送会打到公共连接；私有连接握手未关联时 URL 为空，消息虽已投递，WS 断言仍失败。`outboundContains` 按本轮 outbound 原文选定唯一在线连接；投递成功后把事件声明的 URL 记到该连接。热重启前先暂停 VM 采集，避免在途 profile 让 Flutter 拒绝重启。
- 专用模拟器 `64CFBDF2-A795-4232-BC55-1893F342D77B` 上，EXIO trade-otc-01 至 trade-otc-05 连续两轮 24/24 通过。活动 Cursor 仍是已安装的 0.0.53，这些修复尚未重新打包安装。

## Flutter Runner 的表达式注入与逐例 WS 接入（2026-12-11）

- `flutter test` 能返回 VM PID，但默认集成测试未初始化用于表达式注入的编译器，Pilot `evaluate` 返回 113。Flutter 3.47.8 的专用模拟器联跑使用 `--start-paused` 保留表达式编译器，通过本轮 DDS 恢复 Runner。使用 `--no-dds` 会破坏 Flutter Runner 的内部 golden 事件订阅。
- 套件连续建立 WS 时，旧连接的 `readyState` 可能仍为 `OPEN`，而底层 transport 已关闭，读取 `remotePort` 抛 `SocketException`。元数据扫描按连接跳过这一过渡状态，注入模板直接使用已读取的 endpoint。Dart VM 的 WS/WSS smoke 与 iOS 模拟器真实批次均验证了修复。
- 等待新 WS 的连接条件须包含本用例唯一夹具 URL，并把确切连接 ID 写入证据。重复使用同一 URL 会让上一例的历史连接提前满足接入等待，导致后续原始消息绕过 Mock。

- CLI 实跑 Exio 时，曾发生 DDS 出现但未进入首条用例，Flutter 甚至在停止后报告 `done: true`。联跑只恢复 `_flutter.listViews` 确认的 UI isolate，等待 `ext.flutter.integrationTest` 和首例 `prepare`，超时停 Runner 并报告具体阶段；空批次不能被算作通过。修复后的 Exio CLI 批次 3/3。

## Web Scene 工作台误用 Flutter/设备通道（2026-12-01）

- Admin 的本地填表 Scene 使用 `source:web` / `testId`，目录校验通过。工作台仅有 Flutter/设备后端且未传浏览器 Page；device 因 Web schema 仅允许 auto 而在编译时报「步骤参数无效」，auto 因走 VM 而报 `VM_DISCONNECTED`。相同配置显式传托管 Page 可正常完成。
- 工作台按 Web 目标显示 Page 选择并经浏览器控制器执行，原生入口预检拒绝 Web 步骤。多个 Page 不猜测选择；无 Page 时提供显式打开托管页并运行的按钮。普通 Chrome 的 HTTP Mock 不代表有可操作 Page。
- Admin 两个本地 Scene 加入入口切换与唯一就绪标识等待，使用真实本机默认值分别从对侧登录页完成 6 步；无 POST、不提交登录。秘密默认值不写入本仓。

## Web 启动受项目 Node.js 版本约束（2026-11-26）

- Admin 的 Cursor 启动日志记录 `ERR_PNPM_UNSUPPORTED_ENGINE`。项目启用 pnpm `engine-strict`，要求 `>=22.22.2 <23`，IDE 环境实际使用 `v26.8.1`。侧栏只显示退出码 1。
- Web 启动独立校验 `engines.node`，在 IDE 的 `PATH` 中选择兼容版本，也可通过机器级用户设置 `flutterPilot.webNodePath` 指定。版本预检和子进程使用同一启动环境。pnpm 的脚本参数直接跟在脚本名后，避免把 `--` 传给开发服务器。
- 用真实 Admin 启动项的临时端口副本复验。默认 PATH 给出版本诊断，指定 Node `22.22.2` 后服务进入 `running`，首页及有状态 Mock 收件箱均返回 HTTP 200。停止后临时端口释放，Admin 已有的 `3001` 监听仍在运行。

## 普通 Chrome 与托管浏览器的 Mock 归属（2026-11-25，已解决）

Admin 默认 `3102` 只提供前端，未进入托管 Context 的登录 POST 对该 Context 不可见，直连返回 404；正向代理还受 Chromium 默认绕过本机地址限制。0.0.29 使用显式本机专用入口复用有状态规则，但用户通过原 Web 启动按钮仍只看到开发服务器地址。0.0.30 以 `mockSceneId` 将入口与启动项绑定，同时在卡片显示实际 Mock 地址。验收必须从正常启动入口进入用户现有 Chrome，并查看实际命中日志。Chrome 冒烟脚本等待的是请求路径 `/admin/v1/expert-applications`，不是前端路由 `/applications`；验收同时核对页面、真实 HTTP 状态和命中头。

## 规则防覆盖测试的启动同步竞态（2026-11-25）

- 0.0.28 首轮全量检查中，规则防覆盖测试的 `rules.sync` 计数混入代理启动后的后台同步。测试先显式激活基线场景，等工作台状态为 `applied` 并核对引擎规则，再记录计数并模拟外部修改，继续验证拒绝旧写入、保留磁盘规则以及重新读取后恢复编辑。

## MCP 集成测试在注册完成前读取会话（2026-11-25）

工作台收到状态消息不代表 MCP 注册文件已经落盘。合并运行浏览器和扩展测试时，目标路由测试曾拿到空的 session descriptor。该辅助方法现在等待注册表出现唯一会话再发 IPC 请求。

## Flutter VM 冒烟偶发的采集开关恢复断言（2026-11-25）

- 请求体匹配通过后，首次 Flutter 全量冒烟在同一 VM 重连后断开时读到 SDK HTTP 采集开关仍为 true。未改动的 HEAD 基线和当前源码各独立复跑一次均通过，暂未复现。再次出现时记录同一 VM 重连及 SDK 采集开关恢复的诊断，单独验证该问题。

## 侧栏打不开工作台（2026-11-17）

- 现象：0.0.24 安装后，活动栏“打开工作台”点击无反应。扩展宿主日志是 `Cannot find module './impl/format'`，随后 `command 'flutterPilot.open' not found`。
- 根因：`jsonc-parser` 的 package main 是 UMD。esbuild 把 `require("./impl/format")` 留在 `dist/extension.js` 里，扩展宿主按扩展目录解析该相对路径并在激活阶段失败，命令没有注册。欢迎页按钮本身没有坏。
- 修复：Node 包改为解析 `jsonc-parser/lib/esm/main.js`。侧栏改为 Webview，在原欢迎区域显示连接/记录状态和 launch.json 启动入口；打开侧栏仍不自动打开工作台。
- 验证：jsonc 打包回归确认产物不再残留 `require("./impl/format")` 且能解析带注释的 JSON；扩展整合覆盖侧栏状态、重新读取、编辑、打开工作台和错误启动项。修复已随 0.0.25 打包并安装到 Cursor；活动窗口需重新加载后才加载新扩展。

## Web 浏览器准备错误与项目启动入口（2026-11-17）

- 现象：工作台显示 `Browser preparation cancelled or timed out.`，Web 托管浏览器无法创建 Context。
- 根因：Playwright 1.65.0 的 Chromium 158 从 `cdn.playwright.dev` 下载时连续返回 `ECONNRESET`；旧 `BrowserDependencies` 对 300 秒计时和 AbortSignal 使用同一句错误，下载失败也未显式归类。npm 安装 Playwright 包本身仅约 0.3 秒。
- 修复：先安装锁定版 Playwright，再优先使用本机 Chrome/Chromium/Edge/Brave 的受支持绝对路径，仍由 Worker 启动隔离临时 Profile；超时改为 `BROWSER_PREPARE_TIMEOUT`，取消保持 `CANCELLED`，网络失败包含错误码。仅无系统浏览器时下载私有 Chromium。
- 验证：依赖生命周期 5/5、实际 Web HTTP 31/31、Web UI 74/74、WS 22/22、Web E2E 29/29；实际 receipt `source=system` 且成功创建 Context。代理 smoke 因环境未提供绝对 `MITMDUMP` 未运行，未宣称代理引擎复验。
- 项目启动：新增 `.flutter-pilot/launch.json`；Web 启动仅执行工作区 package script，禁止 shell 和任意可执行路径；Flutter 只接受 IDE 中已验证的 Debug 配置。当前活动 IDE 安装包未更新，需重新打包/安装并 reload 后才能在该窗口使用。

## Web 发布审核修复（2026-11-17）

- 直接浏览器只读工具的取消 / 超时被通用执行锁当作未确认输入，后续 Context 一直 WORKFLOW_BUSY。按工具是否只读区分，等待、快照、查找和截图失败释放锁；真实点击未确认继续阻止重放。控制器五类回归及 HTML/React/Vue 真实取消复验覆盖。
- MCP 宿主先处理 Flutter 运行查询 / 取消，导致显式浏览器 target 未经过 BrowserController。浏览器分发移至这些快捷分支之前，四种运行工具均经真实认证 IPC 验证；断线运行仍按旧 target 查询归档。只测浏览器控制器或夹具 MCP 服务不能替代扩展分发验证。

## Web 与双端验收发现并闭环（2026-11-17）

- Playwright route 会处理预检并补 CORS，不适合作为保留浏览器安全语义的 HTTP 核心；生产改为 CDP Fetch Request/Response，真实 HTTP/HTTPS/CORS/OPTIONS 回归。SSE 收到响应头立即继续，超限/二进制不改正文。
- Worker 强杀可能遗留 Chromium 进程树；父进程仅按认证 Worker 报告的 PID 清理自有进程组和临时 Profile，故障注入验证 Flutter 继续工作。断线运行报告单独有界保留，避免故障证据随 Context 消失。
- TestController 曾在 cleanup 前暴露终态；改为清理/释放完成后可见，清理失败阻止新 run，恢复只清理不重放。只读等待取消不再将整个 Context 标为未确认写锁。
- 双端真实 MCP 验收发现 Flutter UI schema 缺显式 target，proxy action/test 可误走 native 分支；补 native target schema、代次/能力及队列内检查，协议与宿主回归，双端实测通过。
- 旧 Flutter smoke 仍用 SceneStore.read/save 和 scenes.document；已迁移真实 v2 resource API。测试夹具必须用正式 AutomationController 执行文本等待，不能绕过路由层。示例缺 package_config 时需先 pub get；启动进程已退出应立即报告原因，不能盲等300秒。
- 实际 Agent 验收与 SDK 分开：忽略用户配置会丢自定义模型认证；仅复用选定模型端点/认证，固定本地 MCP 工具白名单，并为这些已授权夹具工具声明客户端允许策略。真实模型完成一次提交、查询及清理；不伪造模型返回或用握手替代业务证据。

## MCP 功能入口与任务范围指引不完整（2026-11-14）

- 状态：源码已修复。截图虽有工具和同名 Prompt，但初始化主要罗列工具，缺少明确用户措辞映射；启动 Prompt 无条件继续 Mock/Scene，状态查询和截图也套用交互步骤，设备验收脚本还保留旧固定数量。
- 统一类型化能力映射并检查覆盖全部真实工具；截图独立指南/Prompt，区分 App、长图、设备整屏及其他截图目标。准备与验证按任务选择，Key 诊断仅 Flutter VM 且不传原生参数，测试新增主题后同步旧协议断言。
- 预防：初始化、能力 Prompt、overview 和工具描述同步用户意图与实际 schema；只读查阅不得触发运行时操作。763 项单测、5 项 MCP 工作台测试及构建桥接离线 SDK 通过，详见本轮 validation；不将初始化说明成功发送当作真实模型必然选择 MCP 或设备业务通过。

## 已登录入口等待 App shell 超时（2026-11-14）

- 手动 `open_home` 首步等待 `app.shell.root` 可见，0/4 步、约 30 秒后 `WAIT_TIMEOUT`。失败前资料与刷新请求均 `mocked:false`、401；现场已回最近账号登录页，已登录导航的起始条件不成立。当前 HTTP `applied` 不代表先前请求被拦截；现有记录不足以区分重启注入窗口或宿主暂停 / 租约失效。
- 等待器此前只返回通用超时，运行器丢失最后观测。源码修复保留实际选择器、条件、期限、次数与最后定位结果，工作台显示真实 Key 和可读步骤；诊断按白名单脱敏，不保留控件文字或完整参数。定位时间是等待期间的累计子耗时，不能与等待时间相加。
- 现场重载原规则后显式运行既有最近账号登录入口，15/15 步、4091 ms；本轮 18 次 / 17 个唯一接口全部命中原 Mock，无新真实 401。随后原 `open_home` 4/4 步、271 ms，主页可见。证据：`artifacts/scene-timeout-recovery-2026-11-14.json`。
- 未修改业务源码或新增 Mock；不自动把导航转换成登录。启动首请求完整拦截仍未保证，地址 probe 的预期 Mock 503 与完整恢复 / 资金未验收边界保留。诊断源码未安装到活动 IDE。

## Scene 登录阻塞与防复发（2026-11-14）

- 已修复：详情嵌套滚动拦截、操作入口不清晰、输入后键盘遮挡、底栏 Key 位于非当前可见图层、IDE 在配置名后附加设备名导致会话识别失败。保留 Key 对应区域的实际指针操作与唯一性 / 禁用 / 遮挡检查。
- 已修复：VM 模板在 `editable_text.dart` 注入时不可见 umbrella 导入的类型。回归夹具必须模拟真实 imports，另在业务 SDK 验证；异步测试用事件 / 条件等待，不能依赖极短固定 sleep。
- 已补齐：登录后账号、地址、资产及恢复通知漏 Mock，导致假 token 请求真实后端并产生 401 → refresh → 429。动作成功不能证明后台 Mock 完整；先停止重复触发，按实际本轮接口补齐，重新验证 UI 和网络。
- 保留边界：启动首请求和惰性 Dio 首请求可能早于接入；地址 probe 当前明确 Mock 503 退避，不宣称地址恢复成功。取消 / uncertain 不自动重放，App 启动 TIMEOUT 先查现有会话。
- 预防规则集中于 [Scene 说明](../../docs/scene.md)，验证与证据见 [IMPLEMENTATION](IMPLEMENTATION.md)。本节提炼已验证经验，后续任务不得将旧成功记录当作本轮证据。

## 移动交互代码审查六项修复（2026-11-13）

- 状态：六项源码问题已修复并补回归。原始审查报告保留 fail 历史快照，新增修复跟踪；不得将历史 107 项设备结果当作修复后的复验。
- WDA startup.cleanupApps 会卸载其他团队的 WDA，旧 v2 适配器未覆盖；v3 跳过该路径并拒绝旧回执，继续只清理自身资源。
- 全局可见编辑菜单不能证明属于目标字段；复用前和点击前都须核验。iOS 无障碍字段整框可能大于 RenderEditable，生产模板同时输出所属 TextField／CupertinoTextField 边界，不能仅靠 mock 出来的 inputBounds 测试。
- 任意 UTF-16 选区可拆坏 emoji／组合字符；用完整字符串字符簇边界，拒绝簇内偏移及外部提供的非法选区。原生 /value 保留当前光标，不能声称 append；无法可靠移动到末尾时必须在输入前拒绝。
- 客户端超时变长不改变宿主 45 秒限制；认证后共享工具期限并留出宿主余量。50 秒真实 IPC setup／connect 与取消回归通过。
- 长截图会滚动实际 VM 设备，租约必须由操作目标设备决定，不能依赖 auto 输入后端。
- iOS /source 快照包含 AppiumAUT 作用域，WDA XPath 查询直接从 Application 开始。把快照路径原样查询会误报过期节点；仅移除 iOS 路径的开头包装层，Android 原路径保留，两平台回归与真实双字段身份核验通过。
- 修复后复验：505 项 Vitest／34 文件、70 项 Playwright 通过；完整生产模板另含 25 项 Dart／Flutter 内部测试。独立 iOS 模拟器 152／152 项检查通过、无清理错误，涵盖错字段 cut／paste、Unicode 与原生追加拒绝。设备报告 artifacts/automation-flutter-smoke-report.json，清理与源码哈希见 artifacts/automation-fix-cleanup-report.json 和 artifacts/automation-fix-validation-evidence.json；Android／物理 iOS 仍未验收。

## 移动交互真实设备验收（2026-11-13）

- 已修复：W3C 拖拽只发起终点不能稳定触发排序。增加中间采样和释放前停顿；按实际排序／滑动删除结果通过。
- 已修复：惯性滚动期间 Flutter 子节点命中被屏蔽，反复滚动越过目标。读取 ScrollableState.position.isScrollingNotifier 等待停止；查找按指定区域后代限定，加入区域外同名项，原生横纵嵌套查找通过。
- 已修复：iOS 返回成功的组合键不能证明选区／剪切生效，硬件键盘偏好会影响行为。剪贴板使用可见原生菜单；从 EditableTextState.renderEditable 计算选区内点，点击而不长按折叠现有选区，并在 Copy / Cut 前复核选区。用中文文本、formatter、onChanged 和实际文本结果验证。
- 已修复：手势包含双击识别器时普通 tap 业务回调会延迟。取消后的输入验收用状态等待确认，不能在系统接受输入后立即断言回调已运行；最终取消、等待释放及下一次 tap 通过。
- 已修复：默认 Appium 模拟器附着会重启 headless 设备、写入共享偏好，并可能清理其他 XCTest 进程／留下自身 WDA。固定版本连接适配器 v2 跳过这些行为，仅清理自身 WDA；最终无 Appium / WDA 残留。早期试验已写入共享偏好，原始值未知，不擅自覆盖用户当前值。
- 验收边界：Android 未提供可用设备；iOS 真机未提供专用验收设备与签名 WDA，用户已配对真机未操作。硬件修饰键／方向键、其他语言、多行／密码编辑菜单及物理断线不能按模拟器其余通过项目外推。

## 长图被 GPU 纹理尺寸限制缩放（2026-11-12）

- 状态：已修复。首次真实模拟器测试在 Flutter 内合成长图，期望 804 × 9082，实际 PNG 为 725 × 8192，末尾缺失；渲染器返回成功不等同完整输出。
- 改为 Flutter 逐条带界限裁取 PNG，校验每段尺寸；扩展端 pngjs 在 CPU 内存拼接并核验累计高度。真实输出 804 × 9082，目视确认 Item 79 和拼接处完整；超过 8192 高度的像素边界另有回归测试。

## API 最新详情陈旧与 Mock 接入计数残留（2026-11-11）

- 状态：源码已修复；402项Vitest、53项Playwright、类型、格式及构建通过。随后授权发布0.0.10并CLI安装，包与安装文件一致；用户活动Cursor窗口仍需重载后加载新源码。
- 已确认：API已打开详情不会随新请求刷新；Isolate变化或同步失败后旧instances可能继续显示已接入。前者以新响应自动更新集成测试闭环，后者以外部重启与失败状态回归闭环。用户截图中INDIVIDUAL也有实际未命中历史证据，不能将全部现象归为展示缓存。
- 已用当前已安装插件重载原规则并导航账户页，确认新记录命中MARKET_MAKER且RWA列表警告恢复。重启首请求可能早于注入；最新源码的真实IDE热重启恢复尚未验收，不把合成单测等同用户当前运行版本已修复。

## Cursor 设置入口卡死及已有 VM 补查无法恢复（2026-11-10）

- 状态：源码已修复，354 项单测、37 项 UI、类型、格式与构建通过；随后用户授权发布0.0.6及Cursor CLI安装，交付证据见artifacts/v0.0.6-install-report.json。未启动 IDE GUI 复验。
- 用户确认从工作台点击设置、尚未修改即卡死。Cursor main.log 在 15:55:49 记录窗口8阻塞15秒，随后无响应；6次采样均在 RPC serializeReplyOK / JSON.stringify，扩展宿主随后正常 exit0。本机 Cursor 的 openSettings 返回设置编辑器实例，宿主 executeCommand 会导致 renderer 序列化该对象图。
- 两处设置入口改为原生 command URI，仅放行 workbench.action.openSettings；移除 settings.open 消息处理。不能仅删除 await，因为序列化发生在宿主收到返回值之前。
- 用户确认先通过 Cursor Run/Debug 运行 Flutter。发现已有会话补查 start 一次性锁存，首次 API / DTD 查询失败或断线后再打开工作台无法恢复。改为每次打开重新补查、并发去重、恢复相同 URI 的 DTD 连接，失败关闭连接并阻止旧代结果回写。
- 合成 DTD / VM 的扩展整合已验证首次 Editor 未就绪后打开工作台自动连接已有会话，不需要新调试事件，Mock / WS 仍关闭且不泄漏认证地址。该证据不等于用户当前 Cursor 真实会话已复验。

## VM DDS 跳转失败与连接状态误导（2026-11-08）

- 状态：已修复；174 项单测、24 项 UI、真实 Flutter DDS 只读 RPC 及打包后的 Cursor 隔离宿主验证通过。安装已覆盖，活跃用户窗口等待手动重载。
- 用户在 EXIO worktree 输入 VM 地址后收到统一连接错误；原日志没有保留底层原因，无法从该截图确定当次输入或失败阶段。
- 实际复现：当前 Flutter 原始 VM WS 返回 HTTP 302 到本机 DDS，旧 client 设置 followRedirects:false 导致连接失败。新 client 受限跟随本机跳转后，只读 getVM 成功返回 VM 和 1 个 Isolate；未修改 EXIO 源码或触发业务请求，未记录认证路径。
- 状态缺陷：已连接仍允许再次输入并连接，隐式断开会重置 Mock；断开后保留旧 endpoint，截图端口可能是上次成功端点，不能据此断言用户当次地址过期。初始化期间 socket close 后存在回写 connected 竞态。
- 修复：安全的本机 DDS 跳转、脱敏分类提示、前后端重复连接保护、成功提交前核验实际 socket、断开/失败清运行态。用户确认已连接禁用输入且只保留断开，换地址先断开。

## EXIO 登录 MFA 在代理链路超时（2026-11-08）

- 状态：待归因、待修复；此前 HTTPS 首页和 Mock 验收不代表登录链路已经通过。
- 事实：密码登录接口返回 HTTP 200；随后同一组四条 `POST /api/v1/public/auth/login-mfa` 均无响应快照，约 10,003–10,007 ms 后记录 `client disconnected`。请求前后快照及目标地址一致，无规则命中、无 Mock。唯一教程规则停用。
- 四条开始时间相差约 13 / 15 / 20 秒，与 EXIO 的 10 秒超时及 3 / 5 / 10 秒重试间隔吻合；不能把四条历史直接解释成用户提交四次。
- 非认证对照：两个公开 GET 接口直连 HTTP 200（约 4–5 秒），同批经过当前代理均等待 15 秒无响应；指定可达 IP、保留域名和 TLS 校验后，代理可返回 200（约 1–2 秒）。后续普通域名代理请求又恢复 200，DNS 返回节点中也观察到连接超时。支持代理上游连接/节点选择存在间歇性问题，尚不能锁定 DNS、CDN 或引擎的单一根因。
- EXIO 提示缺陷：`TwoFactorErrorText.mfa` 未检查 `LoginMfaFailure.isNetworkError`，无业务 code 的网络异常显示为通用 `Verification failed`；该提示不能证明验证码错误。
- 下一步：用不含账号的公开接口继续采集代理 DNS、上游建连/握手阶段及失败节点信息；比较域名直连、代理和指定节点，验证恢复与超时行为；修复 EXIO 网络错误提示。登录成功需用户用有效验证方式实际验收，本次不重放认证请求、不修改业务代码、不保存认证正文或凭证。
- 临时恢复：停止当前调试，切回 EXIO 原 `exio_app` 启动项并重新运行，再停代理；不能在 App 仍指向代理时直接停止引擎。

## 0.0.2 VM 待验收边界（2026-11-08）

- 状态：VM 在真实 Flutter iOS 模拟器的零源码采集 / Mock 已通过，不代表所有设备或项目通过。
- 尚未实际验收 Android 模拟器、Android USB 真机、iOS 真机的 VM 路线；Profile/AOT/Release 注入不在当前承诺范围。
- 自定义 Dio adapter、原生插件 / WebView、应用拦截器提前 resolve/reject 的组合需逐项目验证；周期扫描无法保证新实例首请求已经接入。
- EXIO MFA 代理超时仍按上方条目待归因。VM 示例通过不构成 EXIO 登录修复结论，不重放认证请求或存储真实 VM 认证地址。

## WS 异步状态复活与旧 URL 误关联（2026-11-09）

- 状态：已修复并以回归测试验证。较早的历史刷新和scan等待SQLite期间断线可能回写在线/active；现使用epoch、refresh序号及每次await后校验。
- TCP端口可复用，单凭握手tuple不能把同一握手分配给新socket；仅成功101允许关联，维护握手所有权，不唯一时保持URL未知。关闭采集清握手缓存，不从历史导入运行时关联。
- 出站不能只包consumer._subscription，该订阅会被addStream更换；现使用协议transformer前稳定controller订阅。恢复handler前检查身份，外部工具持有的旧wrapper用record enabled再保证旁路。

## 热重载完成事件兼容（2026-11-10）

- 已修复：Dart3.13的IsolateReload成功事件可仅含isolateGroup而无isolate，按单个isolate匹配会误报TIMEOUT。现预读Flutter isolateGroupId并按准确group或isolate确认，补回归测试及真实Flutter验证。
- 已知边界：无源码变化时Flutter可能跳过VM reload事件；DAP返回也可能掩盖编译失败，因此保持completed=false并提示核对UI或IDE诊断，不声称成功、不自动重试。

## 独立 Debug 批次的 App 停止确认（2026-12-12）

- Flutter 3.47.8 的 iOS 模拟器实际出现逐例业务断言、宿主清理已完成，批末 `app.stop` 却未收到成功响应。机器进程退出和 VM 断开均不能单独证明 App 已停止；失败试验里看见过相同 Bundle ID 的 App 仍在模拟器运行。
- iOS 专用示例配 `appId`：冷启动后以模拟器 Bundle ID 对应 PID 与本轮 VM `getVM.pid` 交叉确认；退出异常时只定向处理持有的同 PID App，退出后再检查进程状态。PID 变化、设备身份不一致、仍运行或查不清时保留锁和 `uncertain`，不自动复跑/换设备。故障批次留原报告，不改成通过。

### iOS 系统弹窗同名无障碍节点（2026-12-12）

- XCUITest 会同时在 Alert 与其 StaticText 暴露同一标题。按全树标题节点数量拒绝会误报歧义；改为在 SpringBoard 系统所有者校验后按匹配的 Alert 身份去重，并强制弹窗内两个系统按钮各唯一。仍拒绝两个独立 Alert 或重复按钮，不按文字单独点按。允许和拒绝均已在专用模拟器实测。
- 模拟器并发启动时 `simctl spawn … launchctl list` 曾超过 5 秒，晚于 App 停止检查；在不放松 PID 交叉验证的前提下给独立状态检查 15 秒。App PID 或资源清理无法确认时保留租约与报告，不能按上一轮 PID 清理普通设备。

- 独立外发监听验收使用临时 Flutter 工程时，机器协议以 `--no-pub` 启动，需要先离线执行 `flutter pub get` 生成该工程的 package config，不复用源工程生成的 Xcode 路径。HTTP Mock 的 `match.host` 对照 hostname，已存在的 Test Case HTTP `match.host` 对照 authority（包含非默认端口）；带独立端口的监听端按各自的匹配约定写入临时夹具，不能误把匹配超时解释为漏 Mock。

### EXIO 干净 worktree：已禁用 SwiftPM 但 Xcode 仍解析 Swift 包（2026-12-12）

- CLI 在首次 VM 握手前退出，两例均未执行。独立 `flutter build ios` 证实原生工程还引用 `FlutterGeneratedPluginSwiftPackage`，令 `xcodebuild -list` 尝试解析 SwiftPM。保持项目既定 CocoaPods 模式，清理残留工程引用及 scheme pre-action，在 App 子包执行锁定依赖解析再安装 CocoaPods；没有改全局 SDK 配置或依赖锁定版本。修复后专用模拟器预检通过，原失败证据保留；不据此推断业务 E2E 通过。

### EXIO 真实控件与严格 Mock 联调（2026-12-12）

- 页签的 Key 可见不代表其标签对应实际点击目标；新交易表单依赖已核对的默认限价、价格字段及最终 LIMIT 请求，不点击装饰性标签。包装的异步按钮可能只有 `onPressedAsync` 非空；要核验真实已注册的指针识别器，不绕过遮挡或禁用。
- 一次资源编辑误把子树快照的局部变量用进 `inspect_key_issues` 分支，结果在真实 VM 编译报 `UI_UNAVAILABLE`；修复后用真实 Dart 模板测试、EXIO 上机均成功。关键模板改动不能只跑 TypeScript 测试；测试启动命令也须使用宿主需要的 Dart defines（EXIO `EXIO_ENV=dev`）。
- EXIO 挂单在严格价格合同下发现 UI 把整串替换误删数字。先核对本轮脱敏故障及源码，修复宿主 formatter；不要扩大 Mock 规则来掩盖错误订单，也不要在结果未确认时自动点击。

## 常驻 Flutter 等待模板的条件表达式（2026-12-15）

- EXIO 批次 `6638d412-41d2-4968-9256-03de394eca86` 在首例报告 `UI_UNAVAILABLE` 并停止。Dart 把三元表达式中未加括号的 `lastWidget?['bounds']` 解析为歧义语法。显式判定 `ready` 后读取 `lastWidget!['bounds']`，先对插值后的完整模板做 Dart 语法检查，再在专用模拟器验证真实 VM 注入。
