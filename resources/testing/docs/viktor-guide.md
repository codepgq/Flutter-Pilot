# Flutter Pilot 开发与验证

Web 和 Flutter 项目按以下优先级选择工具。只执行当前验收和开发需要的操作，遵循宿主交付流程。

## 阶段一至二 · 发现工具与复现问题

1. 阶段一在当前 Agent 的工具列表中搜索 `flutter-pilot` 或 `flutter_pilot`，包括延迟加载工具。复用本轮发现结果，仅在需要时按主题查 `get_usage_guide`。离线指南可读不代表应用已连接。用户禁用时跳过，缺少适用能力时由 Agent 自主回退，不要求安装。
2. 阶段二先完成复现前的事实收集，确认输入、操作顺序和预期结果。只有需要运行时才用 `list_sessions` 核对本轮 linked worktree、设备与目标。所有会话操作显式传 `sessionId`，多目标固定 `target` 的 `runtimeId` 和 `generation`。目标失效时重新核对，禁止使用主 checkout 的运行结果。无匹配会话时，已配置的独立 Flutter 测试可走下文 CLI，其余步骤自主回退。
3. **Flutter** 按宿主 UI 交付规则先选设备，再选会话。移动端优先复用匹配的模拟器会话。需要交互且模拟器上应用未运行时，优先按已有模拟器配置调用 `start_app`，超时先查会话。仅有真机会话也先尝试可自动启动的模拟器。独立批次由运行器启动。真机锁屏、断连或 VM 未就绪时，普通任务直接改用可用的自动化入口，无法截图就按截图规则记录缺失并继续。**Web** 用 `get_browser_status` 检查托管浏览器，复用本轮隔离环境或按需 `create_browser_context`。用 `list_browser_pages` 或 `open_browser_page` 确定 `pageId`，页面操作固定目标和页面。首屏需 Mock 时先激活规则，再用 `navigate_browser_page` 访问本轮开发服务。
4. 按原始输入和操作顺序复现 Bug。优先复用 `list_scene_actions` 找到的操作，用 `run_scene_action` 启动并通过 `get_scene_action_run` 查结果。缺少适用动作时用 `get_ui_snapshot`、`find_widget` 定位稳定 Key 或 Web testId、角色和名称，用 `tap`、`enter_text`、`scroll` 操作，`wait_for_widget` 等待目标状态。以状态等待代替固定延时，复用符合要求的前图和网络记录。

## 阶段三至四 · 联调、自动化与回归

按测试策略选择最低充分层级。纯逻辑用单元测试，局部交互用项目已有的 Flutter Widget Test 或 Web 组件测试。只需这些测试时无需启动应用。需要完整应用时优先复用 Flutter Pilot，用同一次执行采集断言、相关网络记录和截图。按验收编号标明真实或模拟边界。

例如防重复提交，Widget Test 验证首次点击后按钮禁用、连续点击只触发一次回调，失败后按钮恢复。若还需验证跨页提交结果，E2E 跑一条代表性路径，核对请求次数和返回列表后的记录数。仅验证按钮行为时，Widget Test 即可。

- **网络排查与 API Mock** 在触发前记录基线，用 `get_network_status`、`get_requests`、`get_request` 核对本轮原始与生效请求和响应。用 mocked 或 ruleId 筛 HTTP 命中，通过 list_scenes 和 files.scenes 查看已有规则。只排查时保持环境原样。需要构造状态时用 `list_scenes` 复用规则，按项目约定修改规则后用 `reload_rules`，再用 `activate_scene` 激活。核对新增请求、规则实际命中和 UI 结果。
- **WebSocket Mock** 用 `get_ws_connections` 和 `get_ws_messages` 确认业务连接及消息基线，按 outcome 或 ruleId 筛命中，用 `get_ws_message` 读原始和生效正文。已断开时用 history:flutter 或 history:browser 读本地记录。用 `inject_ws_message` 模拟入站事件，或按场景规则替换、丢弃消息。核对本轮实际消息与业务状态变化。禁止用向真实服务端发消息的 `send_ws_message` 代替本地注入。
- **实时验证与截图** 修改代码后按需用 `hot_reload` 保留状态或 `hot_restart` 重跑入口，Web 使用项目热更新或 `reload_browser_page`。确认新代码生效并重新验证相关状态。普通 UI 前后图及 Figma 对应的实现图优先用 `take_screenshot`，按目标选 `source=flutter` 或 `source=web`。沿用截图规范与 Figma 逐项对照，设计图仍由原设计流程采集。
- **元素定位** Flutter 改动涉及交互时，在验证途经的关键状态优先用 `inspect_key_issues` 检查已挂载控件，聚焦改动范围。复用已有动作中的唯一匹配和结果断言，有歧义时用 `find_widget` 核实。Web 使用 `source=web` 和 `role`／`name` 或 `testId`。列表重排后仍应命中同一业务对象。诊断无告警不能替代操作断言。

### 按场景选择一个测试入口

Flutter 业务测试先用 `list_tests` 核对宿主用例的 `mode` 和 `requiresLogin`。两种方式可复用同一 Scene 操作。

- **流程与逻辑回归** 默认 `mock_scene`，核对本轮预期的 Mock 命中和 UI。省略顶层 `sceneId` 时可能沿用已激活场景。
- **真实 API 验证** 选择 `real_api`，宿主确定环境和账号，连接已启动的 Flutter Debug App。插件暂停 HTTP 和 WS Mock。按授权执行并核对本轮 `mocked: false` 和业务结果。真实提交可能改变业务数据。批量使用工作台或侧栏「业务测试」，只选真实用例组成的套件。
- **手工登录** `requiresLogin: true` 在 `setup` 前暂停。遇到 `waitingForLogin: true` 时等用户手工登录并确认，以同一 `sessionId` 和 `runId` 调用 `resume_test_run`，或由用户点击继续。只查询原运行，不重复提交。独立批次和 CLI 不执行真实 API 或人工等待用例。

已有运行目标、批量套件和 CLI 均遵循同一设备顺序。执行前核对实际目标，优先选择模拟器配置。默认配置绑定真机时，先查找可用的模拟器配置或等效自动化入口，不改写用户的默认配置。

- **已有运行目标** 用 `list_tests` 找到适用用例，按需在项目允许的范围内用 `save_test` 保存可复用用例。用 `run_test` 启动，按 `runId` 调用 `get_test_run` 查询终态并核实断言和清理结果，只有 `passed` 可记为通过。
- **Flutter Mock 或 Web 独立批次** 优先用 `list_debug_tests` 查已保存的套件与设备配置。选择能覆盖受影响用例的最小 `suiteId` 或单个 `testId`，用 `run_debug_suite` 执行，按 `batchId` 用 `get_debug_batch` 核对逐例结果、遗漏和报告。按套件约定核实逐例隔离与清理。Web 先确认托管浏览器和本地服务，首屏 Mock 必须早于导航。无需先连接 VM 或另跑一遍单条用例。
- **IDE 离线或需要独立 runtime 步骤** 本轮 worktree 已配置 `pilot-debug` 时，按本机帮助使用 `pilot-debug list` 和 `pilot-debug run`，核对逐例报告。不可用时由 Agent 选择等效入口。
- **无合适用例** 可直接自动操作并断言 UI 和相关 HTTP／WS 结果。动作完成、批次启动、规则激活和截图本身都不能证明业务通过。

### 修复后自动回归

同一设备的动作、测试和批次串行执行，运行中不切换 Mock。失败时先区分产品缺陷和工具故障。按恢复预算修复，恢复初始条件后重跑受影响用例，追加失败与重验记录。断线、超时或结果不明时先查运行终态和业务副作用，禁止换工具重复提交或盲目重放。工具能力缺失时，仅将该步交由 Agent 按原策略处理。不得用工具切换抹去失败，也不得用 Mock 证明真实集成。

每轮结束或异常退出时，恢复本轮改动的 Mock 和采集状态，按需用 `deactivate_scene` 停用本轮场景，保留原有设置。只关闭本轮创建且不再需要的页面或上下文。临时产物按原目录保存，不把本机配置或临时规则加入交付。

## 阶段五至七 · 审查与交付

使用 GitLab Delivery 时，在本轮 `delivery.md` 简记发现结果、实际能力及证据 ID，适用却未使用时写清原因。复用运行报告中的耗时，区分首轮与重验。按证据约定保存脱敏结果，关联验收编号、基线、用例、运行或批次 ID（如有）、Mock 范围、定位与业务断言。审查时核对逐例结果，区分未执行、失败和通过。MR 沿用 `Tests` 和 `Evidence`。缺少工具可回退，必需验收证据缺失仍阻断交付。
