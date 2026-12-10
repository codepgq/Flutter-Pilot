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
- 已验证范围不包括真实 HTTP/WS Mock、认证、交易 API、Integration Test runner 进程复用/失败继续/筛选退出码契约、设备前后台恢复及异常取消。不得据此宣称这些能力验收通过。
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
2. [ ] 继续验证 Integration Test runner 的进程复用、失败继续、名称筛选及退出码关联；当前实验不覆盖这些 Runner 契约。
3. [x] 归档本地实验的设备与逐例结果；当前证据证明 Pilot Test Case 可由 HTML 看板在同一仍运行 App/VM 会话中顺序执行，且报告保留失败原因与 Run ID，详见 [实验报告](flutter-pilot-experiment.json)。

### 阶段 3：Pilot Test Session 编排

1. 明确 session/test-case/result/evidence 数据模型及状态机，session 固定 Flutter target、Scene 快照和证据根目录。
2. 提供显式 start/run/collect/report/stop 生命周期；每例执行前重置可控 Mock/测试状态并记录网络基线，执行后切分 HTTP/WS/截图证据。
3. 将 Flutter Runner 原始结果与 Pilot 环境/断言证据分栏保存；记录 reset 失败、前例失败后的污染风险、未重置状态和无法隔离原因。
4. 失败后按策略继续后续用例，但不得将失败会话汇总为全通过；取消/超时/结果不确定先核实，不自动重放有副作用操作。
5. 仅在确有中途切换 Mock 需求时提供薄 Dart Client，不提供 UI 操作或断言 DSL。

### 阶段 4：集成和验收

1. 将已验证的业务 Flutter E2E 元数据接入运行台，展示前提、目标、Mock/真实后端范围及隔离限制。
2. HTML 运行台可启动/观察测试、展示逐例失败原因和证据链接；完成后同时产出汇总及逐例报告。
3. 覆盖通过、断言失败、环境失败、取消、不确定、reset 失败、后续继续及报告重开；执行相关 npm、Playwright、Flutter 测试。
4. 验收只对实际跑过的目标、设备、Mock 和业务边界作结论；不因页面呈现成功就宣称测试通过。

## 首期验收标准

- [x] 使用一个项目命令即可启动仅监听 loopback 的 HTML 测试运行台。
- [x] 测试项来自仓库已有安全白名单；页面不具备任意命令执行入口。
- [x] 可点击运行单项 npm 测试，准确展示状态、耗时、退出码与失败原因。
- [x] 并行启动被拒绝，不会交错日志/证据。
- [x] 每次运行持久化 JSON 和独立 HTML 报告，刷新页面后可查阅历史。
- [x] 自动化测试覆盖批次顺序、失败归因、失败后继续、uncertain 停止、报告生成和脱敏；类型与格式最终验证见本轮交付。
- [x] 看板可启动固定的 Flutter Pilot 批次，并展示逐例结果。Dart Integration Test 通过独立命令执行。

## 首期非目标

不迁移现有 Dart 测试、不解析 Dart 源码、不在插件仓库伪造业务 integration_test、不新增 Scene Action 测试 DSL、不宣称跨测试操作系统隔离、不自动发布或安装插件。
