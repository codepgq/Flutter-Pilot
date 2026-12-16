# Web 业务测试批次实施方案

2026-12-16 · 托管 Chromium 首版。目标是让用户从同一测试中心、CLI、IDE 或 MCP 选择普通 Web 项目和套件，一次启动 Chromium，逐例运行，查看每一步的业务证据和清理结果。

## 现状与决策

[历史单例验收](../web-flutter-runtime/evidence/phase-06.md)覆盖托管 Page、订单 HTTP 和 WS、最终 UI 及清理。当前[独立批次](../../testing.md)依赖 Flutter machine protocol。浏览器打开测试中心时，页面只负责管理任务，执行目标需要由套件明确声明。

沿用 Playwright Library 和独立 Worker。Locator 负责定位、可操作性检查和输入，BrowserContext 负责存储隔离。Pilot 负责 Scene、测试定义、队列、证据窗口、取消和报告。完全自研会重复实现浏览器交互，直接接管到 Playwright Test 会引入第二套用例发现、重试和报告生命周期。保留 CDP Fetch 双阶段 HTTP 拦截和文本 WS 路由，沿用现有预检、CORS 和 TLS 行为。

第一版覆盖托管 Chromium 中的 HTML、React、Vue。普通代理连接不能执行 UI。SSR 服务端请求、Flutter Web Canvas、日常浏览器 Profile、原生系统弹窗及其他浏览器内核不在首版验收范围。

## 数据契约与兼容

以下为目标契约，已接入的配置和覆盖范围见文末实施记录。

- 在现有 suites.json 套件启动配置增加显式 Web 分支，建议 launch.runtime 为 web，引用已登记项目启动 profile 和本地入口 URL。旧 Flutter 配置维持原解析路径。合批预检拒绝混合运行时、不同启动配置及空批次，错误定位到套件和用例。
- tests 目录继续引用 Scene action。唯一持久动作来源为 .flutter-pilot/scenes/，复用 v2 索引、公共 call、参数映射及 secret 传播。Web 使用 source=web、testId 或显式 role/name、frame。拒绝设备专属动作，不隐式回退文字或坐标。
- 调度按原顺序保留重复用例，以批次 ID 和出现位置关联事件。冻结测试、Scene 依赖闭包、规则正文及定义哈希。队列等待期间检查快照一致性，禁止执行时重新读取可变定义替换快照。
- 复用现有事件和报告格式，在适配层映射结果。每例记录位置、定义哈希、目标代次、断言结果、脱敏失败步骤、HTTP/WS 摘要、截图引用和清理结果。跳过、未确认、丢事件和清理失败均不能汇总为通过。

## 开发顺序与验收

| 阶段          | 修改位置与工作                                                                                                                         | 验收条件                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| P0 执行边界   | src/testing 新增逐例隔离执行函数，将上下文获取、执行、释放与批次顺序分开。再从 debug-runner.ts 的启动前分发接入，保留 Flutter 生命周期 | 重复用例顺序稳定，取消、执行异常和释放异常都有明确结果，清理失败不再分配下一例                                     |
| P1 Web CLI    | 为独立运行器接入 src/browser/controller.ts 与 worker.ts，复用依赖准备和项目启动。每批一个 Worker，每例一个 Context、一个固定 Page      | 无需 Flutter SDK 或 IDE，CLI 连续执行两例。第二例看不到第一例的 Cookie、存储、动态 Mock 和证据，退出无自有进程残留 |
| P2 统一入口   | 中心队列、IDE、CLI、独立 MCP 共享预检与派发。同步工具描述、同名 Prompt、离线指南、capabilities、overview 和协议测试                    | 四入口读到同一批次状态及报告。排队与运行中均能取消，断开界面不丢已派发任务                                         |
| P3 业务证据   | 复用 TestController、TestNetworkObserver 与批次报告生成器，验证 v2 及 v3 dispatch 窗口。逐例归档 JSON、HTML、PNG                       | 正序、反序及重复用例都验证最终 DOM、本轮 HTTP、WS 和 ruleId。旧请求、重复提交、错响应、取消和断线均不能误通过      |
| P4 诊断与吞吐 | 可选失败 Trace、Console 摘要、显式连续状态套件和有界并发                                                                               | 先验证秘密参数及响应脱敏，不能安全保留时禁用附件。仅独立 Context 允许并发，按原位置汇总                            |
| P5 兼容性     | 按需增加视口及其他内核适配                                                                                                             | 逐内核复验网络安全语义与首请求，未通过时明确拒绝该能力                                                             |

## P1 运行时序

1. 在启动设备或浏览器前按套件分派，校验可信项目、已声明启动项、浏览器依赖和动作能力。仅管理本批创建的进程，复用已有服务时不关闭它。
2. 创建空白 Context，阻止 Service Worker，关闭缓存。固定 runtimeId、generation、pageId。对创建中途失败的资源由创建方回收。
3. 在首次导航前安装本例 HTTP 和 WS 规则及采集器。现有单例若在 run_test 时才应用临时规则，需拆出准备阶段，避免首请求漏出。用本地计数服务器验证首请求确实被拦截。
4. 导航后执行 setup，按测试定义建立观察窗口。使用 Worker 源时钟和目标过滤排除旧在途请求。等待业务终态，分别验证最终 UI 和网络证据。预期业务拒绝按断言判定。
5. 取消信号传到创建和执行阶段，已派发输入未确认时停止并保留证据，禁止自动重放。先收集脱敏证据，再恢复临时规则并关闭 Context。清理使用独立超时，确认后才发布终态。
6. 普通断言失败可按批次策略继续。Worker 退出、资源创建失败、执行异常或清理未确认时停止派发，剩余位置由报告层标为未执行。批次 finally 回收 Worker 和自有服务。

## 验证与回退

每阶段运行 npm run typecheck、相关 Vitest、改动文件 Prettier 检查、npm run build 和 git diff --check。P1 起运行 test:web:http、test:web:ws、test:web:ui、test:web:e2e 并新增独立 CLI 真实浏览器夹具。P2 增加协议和工作台回归。保留 Flutter 独立批次回归，禁止用工作台页面测试代替业务浏览器验收。

按阶段记录命令、环境、通过数及未覆盖项。接入后可禁用 Web 分派并对 Web 套件明确报错，禁止回落到 Flutter，已有 Scene 和历史报告保留。

## 2026-12-16 实施记录

独立 CLI 已接入生产 BrowserController、Worker、TestController。当前使用已有本地服务，在 suites.json 顶层设置 version 为 1、runtime 为 web、webUrl 为本地 HTTP 或 HTTPS 地址。目录测试库对应 tests/index.json 的 launch。执行 npm run pilot-debug -- run --project 项目目录 --suite 套件名。通过 PILOT_BROWSER_STORAGE 指定浏览器依赖缓存。执行 npm run test:web:batch 可复验成功、业务拒绝、再次成功的顺序及启动请求上游计数。

类型和构建检查通过。Vitest 50 项通过。Web HTTP 32、WS 22、UI 74、单例 E2E 29 项通过。动态 Mock 编译时重写规则 ID，声明 ID 不能直接作为运行时命中 ID。

可用 webProfile 引用 .flutter-pilot/launch.json 中与 webUrl 同源的 Web 启动项。省略时复用已有服务。webViewport 接受 width 和 height，webEngine 仅接受 chromium。reportScreenshots 可设为 case_end、failure 或 true。截图隐藏文本并遮盖输入和媒体，冻结的 Scene 中声明秘密参数时整批跳过截图。对包含其他敏感视觉信息的页面保持默认关闭。

本地真实 Chromium 记录位于 artifacts/web-flutter-runtime/web-batch/2026-12-16T08-59-17-408Z。v2 成功、拒绝、成功和 v3 拒绝、重复派发均通过。首请求和订单未到上游，动态规则 ID 与 runId 对应。反序批次逐例核对了 888 × 600 PNG 与 HTML 引用。秘密输入夹具没有写出 PNG 或秘密值。自有服务退出后端口拒绝连接，外部服务仍监听。取消已派发的操作保留 uncertain，下一例跳过。错误定义哈希在启动浏览器前被拒绝。

### 四入口和异常路径

2026-12-16，macOS 上执行 npm run test:ide:web-batch。隔离 VS Code 打开测试中心，真实 SDK 客户端通过 stdio 与扩展 IPC 派发 Web 套件，MCP、中心和 CLI 均确认批次 b632ca95-a2ff-4833-893a-09dddc6e5bd1 通过，两例均执行且清理确认。隔离 IDE 项目由夹具退出时删除。

npm run test:web:batch 的产物位于 artifacts/web-flutter-runtime/web-batch/2026-12-16T09-13-33-772Z。测试覆盖错误参数拦截、哈希冲突、排队取消、派发后关闭中心、执行中取消和进程退出检查。exit-audit.json 记录取消前从 CLI 采样的进程树和结束后残留数。清理异常的并发回收另由 tests/isolated-batch.test.ts 验证。

双路并发核对执行时间重叠、原位置、独立 HTTP ID、控制台计数及逐例 PNG。连续套件中仅第二例读到先前存储，下一套件恢复隔离。错误响应触发失败，允许继续时下一例成功。仅保存脱敏结构事件，原始 Playwright Trace 可能包含 DOM、敏感输入或响应，未开启原始归档。非 Chromium 内核在预检拒绝。

### 最终回归

2026-12-16 本地通过 npm run typecheck、npm run build、改动文件 Prettier 和 git diff --check。Vitest 的 isolated-batch、testcase-protocol、debug-runner、mcp-adapters 共 55 项通过。Playwright 的 isolated-batch 和 debug-center 共 3 项通过。npm run test:web:http、test:web:ws、test:web:ui、test:web:e2e 分别通过 32、22、74、29 项。独立批次取消时采样 9 个进程，退出后残留 0 个。另见[配置与运行指南](../../testing.md#web-业务测试批次)。
