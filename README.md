# Flutter Pilot

项目和全局适配共用本机桥接。安装脚本、受信任的本地插件激活及 MCP 开启、检查或适配时会校验并同步随包版本，不改客户端配置。已有进程需重连；如 list_sessions 返回 versionMismatchCount，请更新并重载对应 IDE 窗口，再重连 MCP。

**0.0.60 · Flutter 与 Web Monkey 探索**　从测试中心、CLI 或 MCP 预检并运行规划式探索，查看页面关系、覆盖及异常报告。一键测试可按用例选择，Flutter 严格 Mock 可使用显式配置的隔离宿主。[Monkey 指南](docs/monkey.md) · [测试指南](docs/testing.md)

**0.0.58 · Flutter 业务测试支持两种方式**　日常流程和逻辑回归用 [Mock Scene](resources/testing/docs/example/tests/cases/help_mocked.json)（默认 `mock_scene`），上线前验证真实链路用 [Real API](resources/testing/docs/example/help-real.json)（`real_api`）。宿主按用例选择，复用同一套操作。需要手工登录时设置 `requiresLogin: true`，登录后点击继续或通知 Agent。[宿主手册](resources/testing/docs/README.md#flutter-业务测试怎么选) · [运行与登录](docs/testing.md#真实-api-与人工登录)

**0.0.57 · 侧栏刷新**　点击项目名右侧的刷新图标即可重读场景、测试和套件。

**0.0.56 · Viktor 集成**　从工作台或命令面板复制集成提示词，交给宿主 Agent 初始化。升级后重新加载窗口，在受信任的项目中初始化即可同步 [操作指南](resources/testing/docs/viktor-guide.md)。

**0.0.55 · 页面元素发现**　用 `get_interactive_elements` 列出 Flutter、原生设备和托管 Web 页面的交互控件。确认目标后可直接点击、输入或滚动，无需提前配置 Key。

**0.0.54 · Flutter 预检与 VM WebSocket 投递修复**　Flutter 启动时忽略不完整的 `GIT_CONFIG_*` 配置，预检和热重启失败时显示具体原因。普通 VM 测试可用 `events[].outboundContains` 匹配主流程内唯一在线连接的出站原文；握手 URL 未知时，投递成功后记录事件 URL，已知时仍须一致。无需迁移 Scene 或用例。

**0.0.52 · VM 接管与按需登录**　普通 Flutter Debug 入口支持 `vm_mock` + `after_attach`。启动流量可能访问真实网络，要求首请求隔离时请使用 `strict_mock`。套件可按身份执行登录，或逐例准备和释放宿主夹具。WS 推送可按本轮 outbound 文本定位唯一连接。

**0.0.51 · 统一测试报告**　修复一键测试结束后自动打开旧版汇总页的问题。业务测试、功能验证、完整测试和独立批次共用新版报告，可按用例、错误信息和日志检索，按状态或耗时筛选。跨批次重复执行同一用例时，截图和日志按各自的执行序号关联。 在 Cursor 侧栏或工作台点击「测试」后，打开 `.flutter-pilot/reports/quick-<ID>/report.html` 即可查看。展开「测试范围」查看各套件和未选用例。升级后无需修改 `quick-test.json` 或用例定义；新版样式仅用于新生成的报告。

<img src="resources/icons/plugin.png" width="96" height="96" alt="Flutter Pilot 图标">

Flutter Pilot 用于 **Flutter 和 Web 的本地调试、网络 Mock 与业务回归**。在 Cursor / VS Code 里可查看 HTTP 和 WebSocket、模拟业务状态、操作界面；测试用例保存后，也能在**没有 IDE、没有 Agent**的情况下从终端运行 Flutter 批次，按例切换夹具并生成报告。

- [Monkey 规划式探索](docs/monkey.md#规划式探索与应用边界)默认预探索、按模块分配预算并留到最终阶段执行已知外跳。显式随机模式也会主动脱困。
- [批次报告与失败排查](docs/testing.md#在批次报告中排查失败)：Flutter 和 Web 独立批次报告按用例展示执行时间线。失败时可查看失败步骤、断言和已记录的等待诊断，复制脱敏日志。支持按关键词、状态和耗时筛选，分项耗时用独立横条展示。
- 首次在宿主项目编写用例，可从工作台「测试 → 单条调试 → 使用手册」打开 `.flutter-pilot/docs/README.md`，按[宿主项目使用手册](resources/testing/docs/README.md)配置场景、操作和断言。插件用随包版本直接覆盖同名手册和示例，并为生成文件添加 Git 忽略规则。可通过测试中心、CLI `save-test` 或 MCP `save_test` 保存单条用例。
- 想调试 App 或做一条 Mock：[安装插件](#安装插件) → [连接 Flutter](#vm-快速上手无需修改-flutter-源码) → [创建场景](#mock-场景)。
- 想跑可重复的 Flutter 回归：[构建 runner](#构建独立运行器) → [运行示例套件](#运行示例套件) → [接入自己的项目](#接入自己的-flutter-项目)。
- 想用浏览器或 Agent 联调：[Web 运行时](#web-运行时) · [MCP 与编码 Agent](#mcp-与编码-agent)。
- 想确认当前能测到哪里：[支持与验收 checklist](#支持与验收-checklist)。
- 当前仓库文档索引：[docs/README.md](docs/README.md)。

> Flutter Pilot 插件和内置 MCP 共用版本 `0.0.60`。Flutter Debug 支持[内部路由导航](docs/scene.md#flutter-debug-内部路由)，严格 Mock 套件可[保留页面和登录态](docs/testing.md#严格-mock-下保留页面和登录态)。在测试中心、CLI、IDE 或 MCP 启动[Web 自动化批次](docs/testing.md#web-业务测试批次)，每批启动一次 Chromium，按用例查看页面截图和 HTTP、WS 断言。侧栏项目名右侧的刷新图标和工作台「刷新全部」均可重新读取项目设置、启动配置、场景、测试用例与套件。在 Mock 场景页点击「刷新场景」即可重新读取磁盘目录并同步当前激活的 Mock，无需重启 Cursor。搜索框独占一行，支持一键清空。独立 Runner 将稳定 Key 等待与真实点击合并到 Flutter VM。离线批次可通过经验证的 UI 恢复复用运行环境，严格 Mock 批次可使用宿主声明的隔离能力。使用下文的 npm 命令运行示例套件时，请检出 `v0.0.60` 对应的源码。

调试时如果 Flutter 快照或截图失败，Agent 可通过 `list_sessions` 的 `recentIssues` 回看异常，继续核对网络等独立项目。MCP 独立批次默认在可恢复错误且清理完成后继续下一例。[查看调试策略](docs/mcp.md)。

## 核心功能

Flutter Pilot is a debugging and automation toolkit for Flutter and Web apps. Its built-in MCP server lets AI agents inspect network traffic, interact with running apps, and verify fixes with screenshots and regression tests.

| 功能            | 你可以用它做什么                                                                        |
| --------------- | --------------------------------------------------------------------------------------- |
| AI Agent 集成   | 通过 MCP 连接 Cursor、Codex 或 Claude Code，用自然语言查看页面、排查接口和执行测试。    |
| 网络分析        | 查看 HTTP 请求参数、请求头、状态码和响应正文，按连接追踪 WebSocket 收发消息。           |
| API Mock        | 模拟空列表、异常响应和网络延迟，验证页面在不同数据下的表现。                            |
| HTTP/HTTPS 代理 | 对经过代理的流量设置断点，检查、修改并放行请求或响应。                                  |
| UI 自动化       | 用稳定的 Flutter Key 定位控件，执行点击、输入、滚动和拖拽；通过设备自动化执行多指手势。 |
| 截图与界面分析  | 获取 Flutter 页面截图或滚动长图，检查控件结构和 Key；绑定设备后可查看键盘和系统弹窗。   |
| Scene 场景管理  | 将 Mock 规则、控件目标和操作步骤保存为可复用场景，按相同路径复现问题。                  |
| 自动化测试      | 在测试中心或 CLI 运行用例和套件，检查 HTTP、WebSocket 和 UI 断言，查看 HTML 报告。      |
| 应用调试        | 复用已有 Flutter Debug 会话，或按已保存的配置启动应用，修改代码后热重载或热重启。       |
| AI 项目记忆     | 用初始化提示词让 Cursor Agent 记录项目启动方式、常用场景和验证经验，供后续对话复用。    |

### 可以直接对 Agent 说什么？

连接 [MCP 与编码 Agent](#mcp-与编码-agent) 后，按项目已有的运行环境、场景和测试选择示例：

- 「帮我看看首页为什么没有数据。先截图，再检查最近一次列表请求的响应和 Mock 命中情况。」
- 「查看登录接口实际返回了什么，指出哪些字段影响了页面跳转。」
- 「用 Mock 模拟账户余额为零，截图确认页面显示。」
- 「复用已有操作进入个人中心，核对页面数据和接口响应。」
- 「调整按钮间距，热重载后对比修改前后的截图。」
- 「用已有场景复现这个 Bug，修复后运行相关回归测试。」
- 「运行登录测试套件，给我 HTML 报告路径和失败步骤。」
- 「在已连接的 Flutter App 上跑已保存的 real_api 帮助页用例。等我登录并确认后继续，核对本轮真实响应和页面。」

## 关联 Viktor

在 MCP 工作台或命令面板选择「复制 Viktor 集成提示词」，粘贴到宿主 Agent 并发送。也可直接复制[完整提示词](resources/memory/viktor-integration.md)。提示词自带完整执行指南，写入每次会话全文加载的 `.harness/memory/integrations.md`。将启动入口、集成文档和调试记忆纳入版本管理后，新工作树无需本地手册即可读取流程。升级后可重复执行。详见[操作指南](resources/testing/docs/viktor-guide.md)。

## 初始化 Cursor 项目记忆

打开 Flutter Pilot 工作台 → **MCP → Cursor 项目记忆**，点击 **复制初始化提示词**，粘贴到当前业务项目的 Cursor Agent 并发送。可展开预览完整提示词和模板。

也可以在业务项目打开命令面板，运行 **Flutter Pilot: 复制项目记忆初始化提示词**，粘贴到 Cursor Agent 并发送。也可以直接复制[提示词与模板全文](resources/memory/init.md)。命令只复制文本，Agent 按项目实际情况生成 `.cursor/rules/flutter-pilot.mdc` 和 `.flutter-pilot/MEMORY.md`，重复使用时要求合并已有经验。无需 Viktor 或在线 App。

验证时连接 Flutter Debug，在新对话发送「帮我看一下当前 Flutter 页面」，检查 Agent 是否选择正确项目并调用截图工具。

## 功能与入口

| 入口                        | 用途                                               | 关键能力                                                                                                                      |
| --------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Flutter Debug VM 工作台** | 调试已经运行的 Flutter App                         | 无需修改源码即可采集已接入 Dio 的请求；主动激活 Scene 应用 HTTP/WS Mock。VM 支持 Flutter Key 操作与截图，不提供代理人工断点。 |
| **HTTP/HTTPS 代理工作台**   | 调试确实经代理的客户端，或需要人工断点的 HTTP 流量 | 查看请求、响应、改写和规则命中；支持直接 Mock、双向改写、转发及请求/响应断点。没有 Flutter Widget 或浏览器 Page 身份。        |
| **Web 运行时**              | 调试本地 Web 项目                                  | 托管 Chromium 支持隔离 Context、HTTP/WS 采集和 Mock、DOM 操作、截图及业务测试；普通浏览器也有轻量的本地 HTTP Mock 入口。      |
| **Flutter 独立 runner**     | 不依赖 IDE 的确定性 Flutter 回归                   | 每批一次 Flutter Debug 启动；通过 machine protocol 热重载、热重启；逐例隔离数据、Mock 和证据，执行 HTTP/WS/UI 断言。          |
| **宿主测试中心**            | 管理、运行和查看历史                               | 浏览器与 IDE 共用用例、套件、执行队列、时间线及报告。支持单跑、调整下一例、取消、搜索历史和同页截图预览。                     |
| **MCP**                     | 在支持的编码客户端调用同一套联调能力               | 发现项目和运行目标、执行已保存的 Scene 操作或测试、查证据及截图。测试逻辑仍由代码执行，Agent 不是运行前置条件。               |

## 环境要求与兼容范围

| 场景                           | 需要准备                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 桌面工作台                     | 本地受信任的 macOS 工作区；VS Code 扩展 API `^1.96.0` 或兼容的 Cursor 桌面版。                                              |
| 从源码构建、打包或运行独立 CLI | Node.js 22.12+、npm；按宿主锁定版本准备 Flutter SDK 和原生工具链。示例验收使用 Flutter 3.47.8。                             |
| VM 模式                        | 可访问的 Flutter Debug VM Service；运行时 Dio 接入以已验证的原生 Dio 5 与 `IOHttpClientAdapter` 为基准。无需代理引擎或 CA。 |
| iOS / Android 模拟器           | iOS：Xcode、`xcrun` 与对应模拟器运行时；Android：Android SDK、模拟器与 `adb`。真实系统权限用例另需私有 Appium 驱动。        |
| HTTPS 代理                     | 可用的 mitmdump 和本轮调试 CA；仅在选用代理时显式准备。已验证 Apple Silicon 引擎完整运行，Intel 引擎并未做同等运行验收。    |
| MCP                            | 本机 Node.js 20+ 和已加载 `flutter-pilot` 配置的客户端。                                                                    |

独立 runner 用于**原生 Flutter Debug**。托管 Chromium 面向 Web 项目，不等于支持在浏览器里用 Flutter Widget Key 或跑独立 Flutter 批次。不同设备、网络通道和应用的验证范围以文末清单为准。

## 安装插件

### 从当前源码一键安装到 Cursor 或 VS Code

在仓库根目录运行 `npm run install:cursor` 或 `npm run install:vscode`。脚本需要 Bash、Node.js、npm 和 Python 3.9+。首次缺少构建依赖时会执行 `npm ci`，随后构建 VSIX、覆盖安装当前版本并校验安装文件。安装成功后，在方便时执行 `Developer: Reload Window`。

脚本优先使用 PATH 中的 `cursor` 或 `code`，也会查找 macOS 应用内的 CLI。自定义 CLI 和扩展目录可分别设置 `CURSOR_CLI`、`CURSOR_EXTENSIONS_DIR` 或 `VSCODE_CLI`、`VSCODE_EXTENSIONS_DIR`。

### 从 VSIX 安装

有安装包时，在 Cursor / VS Code 的扩展面板选择 **Install from VSIX… / 从 VSIX 安装…**。也可以在 Flutter Pilot 仓库根目录运行下列命令之一：

```sh
cursor --install-extension artifacts/flutter-pilot-0.0.60.vsix --force
# 或：code --install-extension artifacts/flutter-pilot-0.0.60.vsix --force
```

安装后，按 IDE 提示在方便时重新加载窗口。打开受信任的宿主项目，通过活动栏 **Flutter Pilot**、状态栏或命令面板 **Flutter Pilot: 打开工作台** 进入。扩展 ID 是 `flutter-pilot.flutter-pilot`。打开工作台不会静默安装代理引擎或浏览器依赖。

### 从源码构建安装包

从本 README 所在分支或提交检出源码，在 **Flutter Pilot 仓库根目录**运行：

```sh
npm ci
npm run typecheck
npm run package
```

产物为 `artifacts/flutter-pilot-0.0.60.vsix`。`package` 会构建扩展，但不会发布。安装包不包含本机 CA、宿主业务夹具或原生设备构建结果。

### 构建独立运行器

只使用终端或浏览器测试中心时，**不需要安装 VSIX**。在 Flutter Pilot 仓库根目录运行：

```sh
npm ci
npm run build
node dist/pilot-debug.mjs list --project examples/flutter
```

保留仓库的 `dist/` 和 `resources/`，CLI 会从构建目录读取 runner，从资源目录读取宿主测试中心和运行时资源。设备、SDK 及报告目录按下面的示例指定。

## 独立 Flutter 回归

### 运行示例套件

严格 Mock 项目若用补丁生成测试入口，可配置 [isolatedHost](docs/testing.md#隔离测试宿主)。查询用例无需生成入口。一键测试和独立批次会在临时副本中准备宿主，报告仍写回原项目。

iOS 独立批次只使用名为 `Flutter Pilot Test` 的专用模拟器。跨 iOS 运行时统计同名设备，包括已关机的设备。请先启动唯一的专用设备，再用完整 UDID 指定它。缺失、重名、不可用或选错设备时停止，不会创建、克隆、抹除或切换模拟器。

先启动一台专用模拟器，再从 Flutter Pilot 仓库根目录执行。将 `DEVICE` 换成 `flutter devices` 显示的**精确设备 ID**。如果 PATH 中的 Flutter SDK 不是宿主要求的版本，使用 `--flutter /绝对路径/bin/flutter`。

```sh
(cd examples/flutter && flutter pub get)
flutter devices
DEVICE='替换为专用模拟器的设备 ID'

# 正序：BTC 立即成交（夹具延迟 500 ms）→ deposit → BTC 挂单
node dist/pilot-debug.mjs run --project examples/flutter --suite trading --device "$DEVICE"

# 换序或单跑，可独立重复执行
node dist/pilot-debug.mjs run --project examples/flutter --suite reverse --device "$DEVICE"
node dist/pilot-debug.mjs run --project examples/flutter --suite trading --test btc_pending --device "$DEVICE"

# 需要管理套件、查看进度或报告时，启动本机测试中心
node dist/pilot-debug.mjs center --project examples/flutter --device "$DEVICE"
```

在浏览器打开 `center` 打印的本机地址；IDE 中可用 **Flutter Pilot: 打开独立测试中心** 访问同一宿主项目。浏览器、IDE、MCP 和终端都可以向已运行的项目中心提交批次，按 FIFO 等待。**中心离线**时 `run` 直接运行并等待终态；**中心在线**时 `run` 先返回 `queued` 和批次 ID，SDK 与输出目录由中心统一配置，不在单次提交覆盖。关闭浏览器或 IDE 不影响已派发批次；关闭中心服务不会取消已派发批次，但尚未派发的队列不持久化。

```sh
BATCH_ID='替换为 run 返回的批次 ID'
node dist/pilot-debug.mjs status "$BATCH_ID" --project examples/flutter
node dist/pilot-debug.mjs report "$BATCH_ID" --project examples/flutter
# 仅在需要取消时执行；不会自动重放业务步骤
node dist/pilot-debug.mjs cancel "$BATCH_ID" --project examples/flutter
```

默认报告目录为宿主的 `.flutter-pilot/reports/<批次 ID>/`。独立执行时，`run` 和后续查询可使用同一个 `--reports` 自定义目录。Web 批次默认按 case_end 保存页面截图，敏感页面请设置 `reportScreenshots: false`。Flutter 独立批次默认保存未遮盖的检查点截图。批次所用 Scene 中有动作输入声明 `secret:true` 时，整批禁用截图，即使显式开启也不会保存。其他敏感页面请在升级前将 `launch.reportScreenshots` 设为 `false`。以下是最终报告的主要证据：

| 文件                                                  | 内容                                                                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `batch.json`、`report.html`                           | 批次和逐例结果、冷启动次数、热更新、断言、失败首因与清理确认。                                             |
| `<位置>.json`、`<位置>.jsonl`、`<位置>.evidence.json` | 逐例结果、时间线、网络证据（有证据时生成）。                                                               |
| `<位置>.html`、`<位置>.screen-*.png`                  | 逐例 HTML；启用 `reportScreenshots` 时保存 UI 证据。点缩略图在**当前页居中**看原图，不开新标签页。         |
| `definition.json`                                     | 脱敏定义、哈希和可用的 Git 基准，不保存敏感夹具副本。用 `verify-definition <批次 ID>` 校验恢复后的原配置。 |

判断通过时，先看用例 `passed`，再看批次清理是否确认；`queued`、`running`、操作 `completed` 或 HTTP 200 都不是业务通过。遇到 `uncertain`，先查最后动作、网络证据和设备状态，不重发提交。不要将真实秘密、设备截图或本机运行报告提交到 Git。

### 接入自己的 Flutter 项目

1. **准备独立 Debug 入口。** 在正式业务启动前等待 runner 握手；收到本轮配置后才接入 Mock 客户端、权限与测试存储，再启动业务。不要用普通生产入口运行完整 Mock 回归。最小宿主参见 [Debug 示例入口](examples/flutter/lib/pilot_debug_example.dart) 和 [Dio 测试 adapter](examples/flutter/lib/pilot_debug_dio.dart)。
2. **准备 Scene 与 Key。** 在 `.flutter-pilot/scenes/` 中保存公共启动和认证夹具、业务夹具、操作及 `targets`。给实际交互控件添加稳定、唯一的 `ValueKey<String/int>`，用 `source: "flutter"` 显式定位；列表按本轮对象 ID 限定祖先。无 key、重复或遮挡时不改用坐标重试。
3. **准备套件与用例。** [示例 suites.json](examples/flutter/.flutter-pilot/suites.json) 声明入口、公共 Scene、用例顺序、`betweenCases: "hot_restart"`、权限和截图。[示例 tests.json](examples/flutter/.flutter-pilot/tests.json) 是独立 runner 的完整可运行 v3 用例；既有 v2 用例仍保持原执行语义。Monorepo 用 `flutterRoot` 指定项目内的 Flutter 包。
4. **装配并核对网络。** 从宿主实际的 HTTP 客户端工厂、WS 与其他必要通道接入测试传输，包括懒加载实例。独立通道未命中时在发送前报 `missing_mock`；保留第一条错误，不让后续登录页、401 或重试覆盖首因。用独立监听端验证本轮受测通道没有意外外发。
5. **按例隔离。** 宿主按 `runId` 分隔数据库、偏好、文件、安全存储及后台任务。例内重启保留本例夹具和变量；例间重启使用新运行 ID、新 Mock 状态和证据窗口。无法确认清理、设备锁或提交结果时停止批次。

#### 业务断言如何判断成功

示例用相同的 BTC 限价买入参数 `20 @ 25000`，分别验证挂单、立即成交、先挂单后成交。实际 v3 用例中的挂单 `steps`：

```json
[
  { "id": "fill", "action": { "sceneId": "debug_actions", "actionId": "fill" } },
  { "id": "confirm", "action": { "sceneId": "debug_actions", "actionId": "confirm" } },
  { "await": "accepted", "since": "confirm.dispatch", "timeoutMs": 12000 },
  { "await": "orderRow", "since": "accepted.passed", "timeoutMs": 12000 }
]
```

- `accepted` 核对原始请求的业务字段、Mock 规则、业务成功码，以及创建请求恰好一次，并提取 `orderId`。从实际派发确认开始等待，响应 500 ms 后到达就能继续，不写固定 sleep，也不因超时重发。
- `orderRow` 按 `pending-order-${vars.orderId}` 定位本轮订单，在同一次 UI 快照核对数量、限价和状态。成交用例改为核对同一订单在历史里的累计成交数量及状态，并独立检查成交均价。旧订单、部分成交、挂单消失都不算全成交。
- 跨 HTTP/WS 判断时，先打开观察窗口，提前到达的 WS 可以等提取 ID 后再匹配。例内可写 `{"id":"restart","runtime":"hot_restart","timeoutMs":30000}`，然后从 `restart.ready` 等新证据；`hot_reload` 用相同方式声明。

完整字段、组合 UI、可选结果分支、事件边界及错误处理见 [测试指南](docs/testing.md)。

#### 首次系统权限

普通业务例使用逐例权限夹具，不触发系统弹窗。真实权限例先运行 `node dist/pilot-debug.mjs prepare-permissions --project examples/flutter`，再分别用专用模拟器运行 `native-notifications-allow` 和 `native-notifications-deny`。需要设备初始权限为 `not_determined`、系统语言匹配配置。Appium 核对唯一系统弹窗与按钮，点一次，确认弹窗关闭并核对 OS 权限和 Flutter 后置状态。已授权／已拒绝时会报 `PERMISSION_PRECONDITION`，不会清除设备权限或重复触发。参数见 [首次系统权限](docs/testing.md#首次系统权限)。

## VM 快速上手：无需修改 Flutter 源码

1. 在 Cursor / VS Code 按原有配置启动 **Flutter Debug**，或把 IDE 附加到已有会话。
2. 打开 **Flutter Pilot: 打开工作台 → 连接与诊断 → VM 连接**；多会话时选准确的项目目标。也可填写本次 VM Service WebSocket 地址。详见 [VM 自动发现](docs/vm-auto-discovery.md)。
3. 在 App 触发 API，在 **API 请求** 查看这次请求的状态、耗时、原始与生效快照。只连接和采集不会改变客户端的业务结果。
4. 需要 Mock 时按下面步骤激活 Scene。WS 采集与 HTTP 分域，在 **WebSocket** 查看连接、方向、原始与生效消息；发送或注入成功不等于业务结果通过。
5. **截图**在活动栏或工作台顶部。用 VM 截取 Flutter 当前屏幕或向下滚动长图；原生键盘和权限弹窗使用设备截图能力，不属于 Flutter 渲染图。长图不支持嵌套、反向或横向滚动。[截图和设备接入](docs/mcp.md#app-截图)

VM 运行时注入限 Debug/JIT。启动或懒加载的 Dio 首次请求可能早于 VM 接入；需要严格覆盖时走上面的独立 Debug 入口，不把手动采集模式当成 Mock 屏障。

### Mock 场景

在 **Mock 场景** 创建或选择一个 Scene，在规则表单填写精确方法、主机、路径和必要的请求字段，再保存并启用规则。例如 `GET https://flutter-pilot.test/hello`，返回 200 JSON `{"message":"Hello from Flutter Pilot"}`。先**激活 Scene**，确认目标运行时已接入、规则已应用，然后在 App 再次发出请求，在本轮记录核对 `MOCK`、规则 ID 和响应内容。启用单条规则不会自动激活 Scene；编辑本地文件后需要读取或重载。停用 Scene 不会自动执行 UI，也不等于停止采集。

对应的单条 HTTP 规则（放在所属 Scene 的 `http/`，并在 `scene.json` 引用）：

```json
{
  "id": "hello-mock",
  "name": "Hello Mock",
  "enabled": true,
  "priority": 100,
  "match": { "method": "GET", "host": "flutter-pilot.test", "path": "/hello" },
  "mock": {
    "status": 200,
    "headers": { "content-type": "application/json" },
    "body": "{\"message\":\"Hello from Flutter Pilot\"}"
  }
}
```

HTTP 匹配支持方法、主机、路径、查询、请求头及 [JSON 请求字段](docs/scene.md#匹配-json-请求体)。`mock.body` 是序列化字符串，也可通过 `bodyFile` 引用同一 Scene 下的正文文件。独立 runner 的 HTTP 夹具只使用直接 Mock，不使用代理转发、人工断点或双向改写。

通过工作台导入整个 Scene 时，使用自包含的 v2 交换包。下面的示例返回空订单列表。交换包仅用于导入导出，请勿直接写入 `scenes/index.json`。

```json
{
  "version": 2,
  "scenes": [
    {
      "id": "empty-orders",
      "name": "订单空列表",
      "httpRules": [
        {
          "id": "orders-empty",
          "name": "查询订单",
          "enabled": true,
          "priority": 10,
          "match": { "method": "GET", "host": "flutter-pilot.test", "path": "/orders" },
          "mock": { "status": 200, "headers": { "content-type": "application/json" }, "body": "[]" }
        }
      ],
      "wsRules": []
    }
  ]
}
```

持久配置以 [Scene 说明](docs/scene.md) 为准；可从 [示例目录](resources/example-scenes/index.json) 复制结构。HTTP/WS 规则、正文、Key selector 和 action 分文件保存。常用操作归档在纯操作 Scene，通过 `call` 复用，不随调用切换 Mock。详见 [Scene 联调与操作](docs/scene.md)。

## HTTP/HTTPS 代理

仅在确实需要代理能力时使用。在工作台选择 **代理连接** 并初始化引擎；可按需下载锁定的 mitmproxy，也可将 `flutterPilot.enginePath` 指向本机 `mitmdump` 的绝对路径。用向导选择项目实际使用的 Dio、查看并显式应用 Debug 接入补丁。设备地址以实际拓扑为准：iOS 模拟器通常使用宿主回环，Android 模拟器通常使用 `10.0.2.2`，Android USB 用向导配置 `adb reverse` 后使用设备的回环。使用真实设备网络时须确认该设备能访问电脑的调试端口。

1. 按向导提供的地址运行 Debug App，例如已建立 USB 转发时：`flutter run -d "$DEVICE" --dart-define=FLUTTER_PILOT_PROXY=127.0.0.1:8080`。替换为实际端口。
2. 按 [Mock 场景](#mock-场景) 添加规则。在请求页验证发出的调用经过代理并命中指定规则。需要人工拦截时从工作台启用断点并明确放行或终止；关闭工作台会释放等待中的断点。
3. 结束后，停止 Debug 并移除启动参数，按向导撤销补丁，恢复设备代理设置和调试 CA，再停止代理。已有 HTTP 客户端不会自动改回直连，需重启 App。不要关闭 TLS 校验，不提交或分享 CA 私钥。

直接 Mock 命中时不会请求上游；改写或转发与 Mock 是不同动作。转发可能保留原始认证头和 Cookie，勿把含真实凭据的流量转发到非受信任的目标。超限、二进制及流式内容只保留有界快照，不能据截断数据做完整正文断言。详见 [示例设备接入](examples/flutter/README.md)、[代理协议及正文限制](proxy/README.md) 和 [版本变更](CHANGELOG.md)。

## Web 运行时

- **托管 Chromium**：在 `.flutter-pilot/launch.json` 配置 Web 启动项，或用已运行的本地开发服务。显式准备浏览器依赖，创建隔离 Context 并打开目标 Page；使用 `testId` 或明确的 role/name 操作真实 DOM。HTTP/WS 历史、Mock 和执行锁按目标隔离，Web 与 Flutter 不共用 selector。需要浏览器操作、截图、WS 或关联业务证据时使用此模式。
- **普通浏览器 HTTP Mock**：可在 Web 启动项配置 `mockSceneId`，或在 IDE 执行 **Flutter Pilot: 普通浏览器 HTTP Mock**，选择已有本地开发 URL 和 Scene。在日常浏览器中访问生成的新回环地址，不是原开发服务器地址。该入口只处理 HTTP，不等于托管 Page，不覆盖硬编码跨源请求、Cookie 鉴权或 WS/HMR。
- **手动浏览器 HTTP 代理**：显式接入监听端口和项目 CA。可采集经过代理的 HTTP 流量，不提供具体 Page 身份、DOM 操作或 WS。

启动配置示例、证书与支持矩阵见 [Web 使用指南](docs/web-runtime.md)。

## MCP 与编码 Agent

想知道当前页面有哪些按钮、输入框或滚动区域，可以直接让 Agent “列出当前页面可交互元素，先不要操作”。`get_interactive_elements` 支持 Flutter、已绑定的原生设备和托管 Web 页面。确认目标后可把返回的 `selector` 直接交给 `tap`、`enter_text` 或 `scroll`。重复流程优先复用 Scene action。

参阅 [元素发现与操作](docs/mcp.md#发现当前页面可交互元素)、[移动端定位](docs/mobile-automation.md) 和 [Web 操作](docs/web-runtime.md#操作与测试)。

在受信任工作区打开工作台 **MCP**，开启服务，选择 Cursor、Claude Code CLI、Codex CLI 或 Codex App，并对当前项目执行 **一键适配**。服务名 `flutter-pilot`，使用 MCP stdio；在客户端确认已加载配置，不把 VM 认证地址或本机连接文件提交到 Git。

| 场景                   | 推荐顺序                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 首次使用               | `get_usage_guide` / MCP Prompt → `list_sessions`，明确项目、运行目标及当前代次。                                                        |
| 读取 API / WS 正文     | `get_requests` → `get_request`，或 `get_ws_messages` → `get_ws_message`。可按 HTTP `mocked`、WS `outcome` 或规则 ID 筛选。              |
| 查已保存的 WS          | `history:"flutter"` 或 `history:"browser"` 可读取 IDE 私有历史，App 或托管 Chromium Context 关闭后仍可查询。                            |
| Mock 和网络            | `list_scenes` → `activate_scene` → `get_network_status` → 触发一次 → 查 `get_requests` / `get_ws_messages`。修改文件后 `reload_rules`。 |
| 已保存的 UI 操作与测试 | `list_scene_actions` → `run_scene_action` → `get_scene_action_run`；已有 VM / Web 目标的测试走 `run_test` → `get_test_run`。            |
| 独立 Flutter 批次      | `list_debug_tests` → `run_debug_suite` → `get_debug_batch`；用 `cancel_debug_batch` 请求取消。关 IDE 时用 CLI 或测试中心。              |

真实权限、原生输入与截图详见 [移动交互](docs/mobile-automation.md)；完整工具和 Prompt 见 [MCP 指南](docs/mcp.md)。IDE 联调入口的 `start_app` / `hot_reload` / `hot_restart` 与独立 runner 持有的 Flutter machine 会话是两个入口，不混用运行控制。

## 项目文件与升级

| 文件                                                  | 用途                                                                                                                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.flutter-pilot/project.json`                         | 项目标识和工作台接入配置。                                                                                                                                       |
| `.flutter-pilot/launch.json`                          | IDE 中 Web/Flutter 的命名启动项。                                                                                                                                |
| `.flutter-pilot/scenes/index.json`                    | Scene v2 根清单，引用规则、正文、targets 和 actions。                                                                                                            |
| `.flutter-pilot/docs/README.md`                       | [使用手册](resources/testing/docs/README.md)，工作台「测试 → 单条调试」可直接打开。                                                                              |
| `.flutter-pilot/tests/index.json`                     | [测试目录清单](docs/testing.md#流程图和用例迁移)，按 cases 和 suites 映射定位资源，launch 保存启动配置。                                                         |
| `.flutter-pilot/quick-test.json`                      | 一键测试范围。在「测试 → 选择业务套件」跨批次多选。多套件时必须指定 `suites`，部分选择由 `caseFilters` 记录。详见 [分类批量测试](docs/testing.md#分类批量测试)。 |
| `.flutter-pilot/tests.json`                           | 旧版测试用例；v2 保持既有语义，独立 runner 支持有序检查点和运行时步骤的 v3。                                                                                     |
| `.flutter-pilot/suites.json`                          | 旧版独立 runner 的 Debug 入口、套件、公共夹具及权限配置。                                                                                                        |
| `.flutter-pilot/test-center.local.json` 与 `reports/` | 本机发现信息和运行产物，不进版本库。                                                                                                                             |

### 升级现有项目

配置仍使用 `.flutter-pilot/`。旧 `scenes.json` 不被运行时读取；先备份，再通过 **Flutter Pilot: 迁移 Scene v1 到 v2** 迁移，或用 `npm run scenes:migrate -- /绝对路径/.flutter-pilot --check` 预检，确认后改用 `--apply`。检查迁移后的定义与引用再启用。旧扩展名称下的设置、CA、历史和 Agent 配置不会自动迁移；停用旧扩展，必要时撤销旧代理接入，再加载新 MCP 配置。详见 [项目绑定](docs/project-binding.md) 与 [Scene 迁移](docs/scene.md#迁移)。

## 常见问题

| 现象                     | 检查                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| VM 没有请求记录          | 确认是本机 Debug 会话、VM 已连接、HTTP 采集开启，应用实际使用的 Dio 已接入。                                                       |
| 规则已保存但未命中       | 确认选的是正确工作区、运行目标与 Scene，再比对**本轮**的请求方法、主机、路径、正文条件及命中规则。代理还要确认请求确实经过监听端。 |
| 独立批次 `missing_mock`  | 从报告首条未命中请求看发生阶段和候选规则。补齐启动、认证刷新、后台或惰性客户端需要的规则；不要用通配或直连掩盖缺口。               |
| 测试失败后停批次         | `uncertain`、清理未确认或失锁时，先核对设备与已发送请求，不直接重放下单等操作。                                                    |
| 业务测试提示指定业务套件 | 项目有多个套件时，在 `.flutter-pilot/quick-test.json` 的 `suites` 中列出要跑的套件，或在工作台点击「选择业务套件」后保存。         |
| 截图或历史报告找不到     | 确认当前项目和 `--reports`；截图需显式开启。代理和 VM 采集历史按 IDE、项目与具体工作目录分别保存，不是独立 runner 的报告。         |

工作台历史可能保存请求头和正文，**不等同于脱敏的独立测试报告**。提交 issue 前移除认证地址、令牌、Cookie、业务正文与敏感截图；只提交必要的版本、目标类型、脱敏日志和复现步骤。

## 支持与验收 checklist

`[x]` 表示有实现及下述范围内的证据；`[ ]` 表示**当前不作为支持承诺**，可能是尚未接入、尚未验收，或明确不在范围内。

### 已支持并验证

- [x] Flutter 独立 runner 在指定 iOS 模拟器完成示例正序、反序、单跑、热重载／热重启；批次只冷启动一次。
- [x] Flutter Pilot 示例在指定 iOS / Android 模拟器验证通知权限的首次允许、拒绝；Android 示例验证已安装 APK 指纹。不是 EXIO Android 业务验收。
- [x] EXIO iOS 模拟器实测 BTC 立即成交 → USD 收款指引 → BTC 挂单，正反序各 3/3；实测 EXIO 首次通知权限允许／拒绝。
- [x] EXIO 测试入口接入的 Dio REST 和公共／私有 STOMP。故意漏掉一条真实 Dio 请求时报告 `missing_mock`、后续用例不执行，独立监听端收到零连接。
- [x] 浏览器与 IDE 管理同一宿主定义及历史报告；CLI 入队、FIFO、取消、逐例证据以及当前页截图预览。

### 当前不支持或未验收

- [ ] **EXIO Android 业务回归（未验收）：** 尚未在 EXIO Android 入口跑完三条业务用例、逐例 Mock 切换与数据隔离。不能用 Flutter Pilot Android 示例替代。
- [ ] **EXIO iOS / Android 真机独立回归（未验收）：** 不承诺 EXIO 真机夹具可达性、权限自动化、热重启恢复与清理已经通过；不影响独立的设备／代理联调能力。
- [ ] **原生 SDK 网络自动 Mock（未接入）：** Swift/Kotlin 侧 KYC、钱包、推送、遥测等自行发出的请求不会自动经过 Dart 夹具。测试入口需明确禁用，或通过原生启动钩子接入并验证，早于 Dart 入口的流量亦然。
- [ ] **App 内嵌 WebView 网络自动 Mock（未接入）：** WebView 导航、资源和 JS `fetch` 不由 Dio／STOMP 接管；托管 Chromium 能力不能替代 App 内 WebView 验收。
- [ ] **独立后台 isolate（未接入／未验收）：** 主 isolate 的客户端拦截不会自动继承到其他 isolate；需单独装配传输，并验证迟到任务不能读写下一例数据或满足断言。
- [ ] **任意旁路连接或全设备零外发（不支持）：** 未接入的 HTTP 客户端、直接 WS、raw socket 和其他进程不在保证之内。通道探针和监听端证据只覆盖所测链路，不是设备防火墙。
- [ ] **真实资金和生产后端（不在范围）：** Mock 成交不代表真实交易，EXIO USD 用例只验证创建、回读与显示收款指引，不验证真实汇款或资金到账。
- [ ] **等待队列跨中心服务重启（不支持）：** 仅已派发的批次独立于中心；未派发队列在内存里。历史报告不含敏感夹具，不能单靠它重建当时完整环境。
- [ ] **独立 runner 的其他宿主环境（未验收）：** 不把本地 macOS 与上述原生 Debug 模拟器结果外推到 Flutter Web、Release、Windows/Linux、远程 IDE 或容器环境。

复现环境、真实批次 ID 与证据见 [版本变更](CHANGELOG.md) 和 `.harness/momory/IMPLEMENTATION.md`。

## 开发与验证

```sh
npm run typecheck
npm test
npm run build
npm run test:ui -- tests/ui/debug-center.spec.ts
# 代理单元测试需要 Python；真实 mitmdump 测试另需本机引擎
npm run test:proxy
```

在具备对应工具链的机器上，可运行 `npm run test:ide:center` 验证 IDE 与浏览器联动；使用 `PILOT_E2E_DEVICE` 指定专用设备后可运行 `npm run test:debug:center:device` 和 `npm run test:debug:network:device`。详见 [文档索引](docs/README.md)、[测试指南](docs/testing.md#验证与接入范围) 和 [Flutter 示例](examples/flutter/README.md)。历史版本变更见 [CHANGELOG](CHANGELOG.md)。

## 许可证与第三方组件

本仓库采用 [MIT License](LICENSE)。第三方组件声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## Monkey 一句话测试（One-Prompt Monkey）

规划或定向测试先用 `plan_quick_monkey`（高级入口用 `preflight_monkey`）查看生效预算、阶段分配和重点入口。Agent 启动前展示时长或步数、重点及权重或目标时长。用户尚未约定时先让用户确认或调整，再用原参数派发，并可传 `confirmedPlanHash` 核对预检返回的 `definitionHash`。指定了 `seed` 时，修改或移除它后须重新预检才能使用计划确认。工作台和测试中心的预检会展示同一份计划。最终 HTML 先列异常、已执行与跳过步数、未确认的重点及计划与实际对照，异常详情包含已采集的时间线、现场截图和网络记录。

在已隔离的 Flutter / Web 宿主中说「跑一下 Monkey 测试」，或在测试中心选「自动选择」。使用已有测试资源，运行结束自动打开 HTML。[Monkey 智能探索](docs/monkey.md) 支持限时或限步、独立超时保护、多个 Mock 串行探索、页面状态图、异常证据、显式复现、路径缩减与回归草稿。当前真实设备验收范围见 [验收清单](docs/monkey-acceptance.md)。

在 Flutter Pilot 顶部「Monkey 配置」管理项目默认值、Profile、接入限制、忽略控件与单次运行。项目设置保存到 `.flutter-pilot/monkey.json`，项目忽略名单保存到 `.flutter-pilot/monkey-ignore.json`。两个文件都可直接编辑，下一次 Monkey 运行会读取。 [配置示例](docs/monkey.md#忽略指定控件)。

Flutter 需要人工登录时用 `manualLogin: true`，探索完成后等人关闭用 `holdAfterRun: true`。`list_sessions.monkeySessions` 可按设备选择原 runId；`existingOnly: true` 不启动新 App。仅在用户确认对应阶段后传 deviceId 和 phase 给 `resume_monkey_run`。需要真实人机验证、真机或接入已运行的 App 时用 `live: true`，默认等待登录，不限制业务操作。`monkeyLive` 可选，由宿主手动填写，见 [Monkey 指南](docs/monkey.md)。
