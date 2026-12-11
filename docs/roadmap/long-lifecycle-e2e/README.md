# 长生命周期 E2E 测试会话与可视化运行台

## 目标

基于现有测试代码提供可点击的本地测试目录、运行状态、失败原因和最终 HTML/JSON 报告；逐步验证并实现“单次启动承载多条 Flutter E2E”的会话模型。Flutter 测试本身仍负责 UI 操作和断言，Pilot 负责可控环境、状态边界和证据，不引入第二套测试 DSL。

## 头脑风暴结论与仓库事实

- 当前仓库是 Flutter Pilot 插件（TypeScript 扩展、React Webview、Python 代理），根 `package.json` 里存在 `test:*` npm 脚本及 `scripts/*-smoke.mjs`；仓库没有业务 App 的 `integration_test/` 测试套件。
- 现有 `.harness/momory` 强调结果必须逐项可追溯、失败/取消/不确定不可混报为通过；工作台用 React/Playwright，E2E Smoke 有独立脚本。因此首期可直接落地的是本仓库测试脚本的本地运行台，而不是声称已经把外部业务 Flutter E2E 接入长会话。
- Flutter Runner 是否复用同一进程、失败后是否继续、Pilot 状态能否在测试间切换，必须用目标 Flutter 项目及其 Debug/Integration Test 入口做验证；在未验证前，不允许宣称“一次编译/启动、多用例同 App”已实现。
- 运行台只暴露从 `package.json` 发现的测试脚本，不接受浏览器传入 shell 命令；同一时刻串行运行，保存每条脚本退出码、stdout/stderr、起止时间与失败摘要，并产出可离线打开的 HTML/JSON 报告。

## 当前进度

- 阶段 1 本地 npm 测试运行台已实现；首页可查看测试脚本、运行历史、失败原因及 HTML/JSON 报告。
- 阶段 2 首轮 `exio_app` 本地实验已完成；Flutter Integration Test 3/3、14 条断言通过。HTML 看板通过 Flutter Pilot MCP 在同一仍运行的 App/VM 中顺序执行 3 条 Test Case，从页面点击启动的批次 `aef96bbf-b4f4-467b-8dd7-45af77b4814e` 为 3/3、6/6 UI 断言通过，耗时 5.207 秒。同一 App/VM 保持运行时，通过看板接口再次发起批次 `cf5ff9fd-ea86-4452-a679-4e8089bb9008`，3/3 用例、6/6 UI 断言通过，耗时 4.711 秒。逐批 JSON/HTML 保存在本机 `artifacts/test-dashboard/`。
- 复用 `exio_app` 原启动入口并经 Develop 菜单打开交易实验台后，iPhone 17 系统画面与 Flutter UI 一致。浏览器点击的批次 `952e1b91-0486-4498-b9d5-41fc2ab770df` 显示运行中的步骤，3/3 用例、6/6 断言及 26 个步骤全部通过，并生成 HTML/JSON。此后同一会话连续两批复跑通过。
- 已验证失败归因：故意改错余额期望的批次 `a78548d2-91b1-43eb-a7f0-20f26db6cc69` 记录 `balance-unchanged` 断言超时并继续后续用例；跨页返回异常批次 `3fe5347f-ce0e-42b0-9a11-020d23211122` 记录 `WAIT_TIMEOUT` 后停止。增加等待历史页退出后，完整批次复跑通过。原始错误报告保留在本地运行台历史，测试定义已恢复。
- Runner 生命周期契约在专用 iPhone 17 模拟器实测，见下表。Runner + Pilot 同 VM 的验收记录见阶段 4。
- Flutter Pilot 一键批跑需使用 `PILOT_DASHBOARD_WORKSPACE=/绝对路径 npm run test:dashboard` 启动，并确保该工作区 Cursor/VS Code 已启用 Pilot MCP。使用现有 `exio_app` Debug 配置启动并连接 VM，在模拟器打开「头像 → Develop → 交易实验台」。执行前核验唯一 Flutter target、实验页可操作及固定的三个实验 Test Case；按序运行，遇 `error` / `cancelled` / `uncertain` 或清理异常停止，不重放当前用例。

## 实施步骤

### 阶段 1：测试目录与报告 MVP（本分支首期）

1. [x] 增加本地运行台命令和只读测试目录 API，测试目录由根 `package.json` 的测试脚本安全生成。
2. [x] 增加 HTML 界面：测试脚本、单项运行、运行中状态、历史运行与报告入口；Flutter/Pilot 区展示历史实验详情。
3. [x] 服务端限制单并发；启动子进程使用参数数组和仓库 cwd，不执行客户端提供的命令；退出码及启动异常形成明确终态。
4. [x] 每次运行生成机器可读 JSON 与独立 HTML 报告；失败日志有界并脱敏。
5. [x] 为目录发现、执行锁、失败归因、报告渲染和日志脱敏增加自动化测试；文档记录本地启动和报告位置。

### 阶段 2：Flutter 生命周期可行性验证

1. [x] 选取 `exio_app` 实验入口并记录目标模拟器、Flutter/Pilot 版本和启动路径。
2. [x] 验证 Integration Test Runner 的进程复用、失败后继续、名称筛选和逐例退出码关联。
3. [x] 归档本地实验的设备与逐例结果；当前证据证明 Pilot Test Case 可由 HTML 看板在同一仍运行 App/VM 会话中顺序执行，且报告保留失败原因与 Run ID，详见 [实验报告](flutter-pilot-experiment.json)。

#### iOS Runner 契约记录

实验使用 Flutter 3.47.8、Dart 3.13.7 和独立 iPhone 17 模拟器。`EXIO_E2E_LIFECYCLE` 由 Dart JSON Reporter 按测试 ID 归档。

| 验证                         | 观察结果                                                                                              | 进程退出码 |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | ---------- |
| 同一文件执行 3 条用例        | 同一 PID `12485`、Binding `877114205`、序号 `1 → 2 → 3`。每条用例看到新的页面 State，前一条页面已卸载 | `0`        |
| 第二条故意断言失败           | 同一 PID `8217` 内结果为通过、失败、通过，第三条完成。JSON 的 `done.success` 为 `false`               | `1`        |
| 使用 `--name` 精确筛选第三条 | 只产生一个业务测试 ID，序号从 `1` 开始，PID `9895`                                                    | `0`        |
| 一次命令选择两个测试文件     | 每文件选中一条。两条分别在 PID `15915` 与 `17506` 运行，各自序号为 `1`                                | `0`        |

同文件模式复用进程和 Binding，页面状态由测试边界重建。对跨文件复用有严格要求时，按原计划将相关场景函数聚合到一个测试文件，或在需要持续挂载状态时使用单个测试内的显式重置。

### 阶段 3：Pilot Test Session 编排

1. [x] 批次启动时读取并冻结两套 Scene，计算 SHA-256，构建和运行期间保持固定快照。使用当前 Flutter Runner 的 DDS，按 PID 核对 Dart 和 Pilot 实际连接的进程。
2. [x] 每例新建临时 Dio 状态机，关闭上一例的 WS 夹具连接，按快照应用当前规则并等待接入，再基于 App 时钟开启本轮观察。逐例收集两条 HTTP 状态转换、WS 替换和一次截图。
3. [x] 合并 Runner 用例 ID、退出码、断言及 PID、Binding、页面状态与本轮 Pilot 重置、网络记录、截图和清理结果。HTML 报告可打开逐例 JSON 和 PNG。
4. [x] 业务断言失败后，经已确认清理继续下一例。重置失败或环境中断时，后续用例不会获得执行授权。测试退出或停止后保留报告，后续运行需显式发起新批次。
5. [x] 用例通过现有 `testWidgets` 在同一 Flutter Runner 内执行，使用 `prepare`、`ready`、`finish` 等待环境和证据边界。看板的常驻 Debug 批跑继续使用原 MCP Test Case；整批冻结和逐例网络夹具由 Runner 联跑入口提供。

### 阶段 4：集成和验收

1. [x] 看板复用 `exio_app` 实验的用例目录，支持「运行 Dart E2E + Pilot」和已连接的 Debug App 批跑。
2. [x] 构建中与逐例显示状态和失败原因，结束后自动生成独立 HTML/JSON 及逐例 JSON 和截图。
3. [x] 实跑同一 VM 中的成功、断言失败、重置失败、断线、停止及恢复。回归覆盖证据缺失时拒绝把 Runner 通过归成联跑通过。
4. [x] 当前范围为专用 iOS 模拟器上的本地交易实验和本机 HTTP/WS 夹具。登录、设备前后台、真机、持久数据和真实交易服务需独立验收。

#### Runner + Pilot 模拟器复验（2026-12-11）

| 检查 | 观察结果 | 本机报告 ID |
| --- | --- | --- |
| 浏览器点击、冻结 Scene、打开报告 | `3/3`，退出码 `0`。三例共用 PID `20804`、Binding `939647638` 和 Pilot 目标。冻结后修改磁盘上的 HTTP 正文，仍按原 Scene 快照执行。每例两条 HTTP 状态转换、一条 WS 替换、一张 Flutter 截图。三条 WS 连接 ID 及观察窗口均独立。 | `4ff42656-8ca0-48b0-8fab-e7f736f5b5f6` |
| 第二条故意断言失败 | 通过、失败、通过，退出码 `1`。第二条报告记录故障断言 `EXIO_E2E_PROBE_FAILURE`，清理完成后第三条执行。 | `a43ac6e5-efca-4db7-bba1-8c6c09b2b5b1` |
| 第二条的 Mock 重置失败 | 通过、环境错误、未执行。第二条报告记录缺失的 HTTP 规则，完成清理，第三条未执行交易步骤。 | `51738046-4fc9-479f-8481-2ccfaa74b674` |
| 本轮 VM 进程断开 | 未确认、未执行、未执行。本轮无法确认清理完成，保留失败原因。 | `621dad22-c1c4-469e-badf-c854224e7fc9` |
| 主动停止运行 | 批次取消。当前用例结果未确认，后两例未执行。Runner 已退出，报告保留 VM 退出时无法确认清理的状态。 | `3e7a46d9-d7ce-4f25-8946-0bd3f4901986` |
| 停止后显式重开新批次 | 新 VM PID `36532`，`3/3` 通过，三例环境重置与清理均完成。 | `6be61440-4c40-4544-a30a-d9b8c88ee973` |

运行详情位于本机 `artifacts/test-dashboard/`。HTML 报告的逐例 JSON 与 PNG 使用同目录相对路径，复制报告时保留对应批次子目录。

## 首期验收标准

- [x] 使用一个项目命令即可启动仅监听 loopback 的 HTML 测试运行台。
- [x] 测试项来自仓库已有安全白名单；页面不具备任意命令执行入口。
- [x] 可点击运行单项 npm 测试，准确展示状态、耗时、退出码与失败原因。
- [x] 并行启动被拒绝，不会交错日志/证据。
- [x] 每次运行持久化 JSON 和独立 HTML 报告，刷新页面后可查阅历史。
- [x] 自动化测试覆盖批次顺序、失败归因、失败后继续、uncertain 停止、报告生成和脱敏；类型与格式最终验证见本轮交付。
- [x] 看板可启动固定的 Flutter Pilot 批次和专用模拟器中的 Dart Integration Test。Runner 联跑报告聚合逐例 Dart 结果与同 VM 的 Pilot 证据。
- [x] Flutter Pilot 仓库 930 条 Vitest 通过，类型、格式、构建、Dart 定向分析和 VM WS/WSS 冒烟通过。

## 首期非目标

不迁移现有 Dart 测试、不解析 Dart 源码、不在插件仓库伪造业务 integration_test、不新增 Scene Action 测试 DSL、不宣称跨测试操作系统隔离、不自动发布或安装插件。

## 阶段 5：通用套件、CLI 和交付

1. [x] 保留现有 Exio 实验提交，新增版本化项目清单。看板可选择显式套件或发现现有 `integration_test/**/*_test.dart`；不需要新业务入口，不解析 Dart，不允许浏览器传命令或任意文件。
2. [x] 增加 `e2e-session list / run / report`。CLI 的 `run` 与 HTML 共用编排及报告，前台拥有启动、运行、停止和清理，不启动额外 daemon；不同套件不能抢占同一设备或 App 构建目录。
3. [x] 区分原生 Runner 和 Pilot 联跑。Pilot 清单逐例引用 Scene 的 HTTP/WS 规则；`examples/flutter` 复用原请求页，用一个新测试套件覆盖两条本机 GET/POST，附可复用的最小 Dart 钩子。保持 Exio 老配置可用。
4. [x] 从 Flutter View 确认受控 UI isolate，仅恢复其 `PauseStart`，等待 Flutter 注册测试扩展和首用例握手；没有证据不把空批次标为通过。只有同一文件中的 `testWidgets` 复用 PID/Binding 已得到证明；多个文件仍是多个 Runner 会话。
5. [x] 独立项目复验：看板点击的 `examples/flutter` Pilot 批次 `46401c87-69d9-4303-aa06-5bf5c7a60570` 为 2/2，同一 PID/Binding，每例均有 1 条 HTTP 命中、1 条 WS 替换、1 张截图和已确认的重置/清理；CLI 原生批次 `8b96d668-2af9-4e1c-b59a-973d5de3ce62` 为 2/2，不含 Pilot 证据。新版 CLI 的 Exio 批次 `09b92368-32c0-4dfc-8429-d4ea7021ad90` 为 3/3；故意触发第二条断言失败的批次 `9e25d552-739c-41b1-8c2d-867a73db41fe` 为 2 通过、1 失败，报告显示原始原因，第三例在第二例已确认清理后继续。

6. [x] 复验 933 条 Vitest（`npm test -- --maxWorkers=2`）、TypeScript 类型、Prettier、扩展构建、示例 Dart 定向分析及 3 条 Widget Test；控制用例实测两个看板不会并发持有同一设备或项目目录锁。

真实服务、账号认证、持久库、真机及前后台恢复仍不是这个本机测试框架的已验收范围。需要有可回滚的非生产账号和业务夹具，明确授权的设备、账号及操作边界，然后按独立案例做验收；不使用真实资金操作验证自动化。
