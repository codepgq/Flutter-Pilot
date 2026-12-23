请直接在当前宿主项目完成 Viktor 与 Flutter Pilot 的集成，初始化或增量更新，无需先输出计划。

1. 识别项目。阅读现有 AGENTS.md、CLAUDE.md、.harness/memory/index.md、已有集成和调试记忆。检查应用入口、启动配置、网络、元素标识、.flutter-pilot/ 中的场景、动作和测试。区分仓库根目录与实际应用目录，多个目标无法判定才询问。只在目标宿主工作树操作。

2. 建立全局上下文。在 .harness/memory/index.md 和项目根 AGENTS.md、CLAUDE.md 中补齐下列启动要求，缺失时创建，复用已有等效约定，修正冲突的首次加载清单。索引内使用相对链接 integrations.md。
每个 Session 开始处理任务前必须全文加载 .harness/memory/integrations.md 并全程遵循，包括普通咨询、独立 Skill、Loop 和子 Agent。恢复、清空、压缩、切换工作树或文件更新后重新加载当前工作树全文。禁止按需筛选或仅看摘要。Hook 未完整注入时主动补读，失败需重试并报告缺口。

3. 发现 Flutter Pilot MCP，包括延迟加载工具。可用时调用 get_usage_guide(topic=overview)，用 list_sessions 核对工作树，再按需只读查询 list_scenes、list_scene_actions、list_tests、list_debug_tests。离线时根据文件完成集成，标记未验证能力。初始化期间不启动应用、切换 Mock、操作页面或执行测试。

4. 在 .harness/memory/integrations.md 中写入下方完整区块。它是以后执行任务的约定，初始化期间不要执行其中的业务操作。将全部阶段、具体工具、先后顺序、失败与清理要求直接写进文件，不能缩成摘要或只链接外部手册。保留平台条件分支，注明本项目实际可用的平台。补充宿主已核实的入口与约束，未接入的能力标为待验证。若区块已存在，原位合并、去重，保留人工经验和更严格的宿主要求。标记缺少配对或重复时先报告，不覆盖。其他工具和区块外正文保持原样。

<!-- FLUTTER-PILOT:BEGIN -->
## Flutter Pilot 开发与验证

每个会话开始前全文加载本文件并全程遵循。恢复、清空、压缩、子 Agent 启动、切换工作树或更新文件后重新加载当前树全文。普通咨询与文档任务保持运行环境原样。

覆盖所有业务，包括无场景、动作或套件的新功能。由本次需求决定验收范围，按 ID 核实场景、动作输入、套件成员和实际断言。快捷选择只代表当前选择，不能推断覆盖。GitLab Delivery 阶段一主动发现工具，读完工单正文、评论与附件再复现。首次了解能力查 `get_usage_guide(topic=overview)`。创建或刷新 linked worktree 后先重读目标树集成文档，再核对运行目标。

Web 和 Flutter 项目按以下优先级选择工具。只执行当前验收和开发需要的操作，遵循宿主交付流程。

### 阶段一至二 · 发现工具与复现问题

1. 阶段一在当前 Agent 的工具列表中搜索 `flutter-pilot` 或 `flutter_pilot`，包括延迟加载工具。复用本轮发现结果，仅在需要时按主题查 `get_usage_guide`。离线指南可读不代表应用已连接。用户禁用时跳过，缺少适用能力时由 Agent 自主回退，不要求安装。
2. 阶段二先完成复现前的事实收集，确认输入、操作顺序和预期结果。只有需要运行时才用 `list_sessions` 核对本轮 linked worktree、设备与目标。所有会话操作显式传 `sessionId`，多目标固定 `target` 的 `runtimeId` 和 `generation`。目标失效时重新核对，禁止使用主 checkout 的运行结果。无匹配会话时，已配置的独立 Flutter 测试可走下文 CLI，其余步骤自主回退。
3. **Flutter** 按宿主 UI 交付规则先选设备，再选会话。移动端优先复用匹配的模拟器会话。需要交互且模拟器上应用未运行时，优先按已有模拟器配置调用 `start_app`，超时先查会话。仅有真机会话也先尝试可自动启动的模拟器。独立批次由运行器启动。真机锁屏、断连或 VM 未就绪时，普通任务直接改用可用的自动化入口，无法截图就按截图规则记录缺失并继续。**Web** 用 `get_browser_status` 检查托管浏览器，复用本轮隔离环境或按需 `create_browser_context`。用 `list_browser_pages` 或 `open_browser_page` 确定 `pageId`，页面操作固定目标和页面。首屏需 Mock 时先激活规则，再用 `navigate_browser_page` 访问本轮开发服务。
4. 按原始输入和操作顺序复现 Bug。优先复用 `list_scene_actions` 找到的操作，用 `run_scene_action` 启动并通过 `get_scene_action_run` 查结果。缺少适用动作时用 `get_ui_snapshot`、`find_widget` 定位稳定 Key 或 Web testId、角色和名称，用 `tap`、`enter_text`、`scroll` 操作，`wait_for_widget` 等待目标状态。以状态等待代替固定延时，复用符合要求的前图和网络记录。

### 阶段三至四 · 联调、自动化与回归

按测试策略选择最低充分层级。纯逻辑用单元测试，局部交互用项目已有的 Flutter Widget Test 或 Web 组件测试。只需这些测试时无需启动应用。需要完整应用时优先复用 Flutter Pilot，用同一次执行采集断言、相关网络记录和截图。按验收编号标明真实或模拟边界。

例如防重复提交，Widget Test 验证首次点击后按钮禁用、连续点击只触发一次回调，失败后按钮恢复。若还需验证跨页提交结果，E2E 跑一条代表性路径，核对请求次数和返回列表后的记录数。仅验证按钮行为时，Widget Test 即可。

- **网络排查与 API Mock** 在触发前记录基线，用 `get_network_status`、`get_requests`、`get_request` 核对本轮原始与生效请求和响应。用 mocked 或 ruleId 筛 HTTP 命中，通过 list_scenes 和 files.scenes 查看已有规则。只排查时保持环境原样。需要构造状态时用 `list_scenes` 复用规则，按项目约定修改规则后用 `reload_rules`，再用 `activate_scene` 激活。核对新增请求、规则实际命中和 UI 结果。
- **WebSocket Mock** 用 `get_ws_connections` 和 `get_ws_messages` 确认业务连接及消息基线，按 outcome 或 ruleId 筛命中，用 `get_ws_message` 读原始和生效正文。已断开时用 history:flutter 或 history:browser 读本地记录。用 `inject_ws_message` 模拟入站事件，或按场景规则替换、丢弃消息。核对本轮实际消息与业务状态变化。禁止用向真实服务端发消息的 `send_ws_message` 代替本地注入。
- **实时验证与截图** 修改代码后按需用 `hot_reload` 保留状态或 `hot_restart` 重跑入口，Web 使用项目热更新或 `reload_browser_page`。确认新代码生效并重新验证相关状态。普通 UI 前后图及 Figma 对应的实现图优先用 `take_screenshot`，按目标选 `source=flutter` 或 `source=web`。沿用截图规范与 Figma 逐项对照，设计图仍由原设计流程采集。
- **元素定位** Flutter 改动涉及交互时，在验证途经的关键状态优先用 `inspect_key_issues` 检查已挂载控件，聚焦改动范围。复用已有动作中的唯一匹配和结果断言，有歧义时用 `find_widget` 核实。Web 使用 `source=web` 和 `role`／`name` 或 `testId`。列表重排后仍应命中同一业务对象。诊断无告警不能替代操作断言。

#### 按场景选择一个测试入口

Flutter 业务测试先用 `list_tests` 核对宿主用例的 `mode` 和 `requiresLogin`。两种方式可复用同一 Scene 操作。

- **流程与逻辑回归** 默认 `mock_scene`，核对本轮预期的 Mock 命中和 UI。省略顶层 `sceneId` 时可能沿用已激活场景。
- **真实 API 验证** 选择 `real_api`，宿主确定环境和账号，连接已启动的 Flutter Debug App。插件暂停 HTTP 和 WS Mock。按授权执行并核对本轮 `mocked: false` 和业务结果。真实提交可能改变业务数据。批量使用工作台或侧栏「业务测试」，只选真实用例组成的套件。
- **手工登录** `requiresLogin: true` 在 `setup` 前暂停。遇到 `waitingForLogin: true` 时等用户手工登录并确认，以同一 `sessionId` 和 `runId` 调用 `resume_test_run`，或由用户点击继续。只查询原运行，不重复提交。独立批次和 CLI 不执行真实 API 或人工等待用例。

已有运行目标、批量套件和 CLI 均遵循同一设备顺序。执行前核对实际目标，优先选择模拟器配置。默认配置绑定真机时，先查找可用的模拟器配置或等效自动化入口，不改写用户的默认配置。

- **已有运行目标** 用 `list_tests` 找到适用用例，按需在项目允许的范围内用 `save_test` 保存可复用用例。用 `run_test` 启动，按 `runId` 调用 `get_test_run` 查询终态并核实断言和清理结果，只有 `passed` 可记为通过。
- **Flutter Mock 或 Web 独立批次** 优先用 `list_debug_tests` 查已保存的套件与设备配置。选择能覆盖受影响用例的最小 `suiteId` 或单个 `testId`，用 `run_debug_suite` 执行，按 `batchId` 用 `get_debug_batch` 核对逐例结果、遗漏和报告。按套件约定核实逐例隔离与清理。Web 先确认托管浏览器和本地服务，首屏 Mock 必须早于导航。无需先连接 VM 或另跑一遍单条用例。
- **IDE 离线或需要独立 runtime 步骤** 本轮 worktree 已配置 `pilot-debug` 时，按本机帮助使用 `pilot-debug list` 和 `pilot-debug run`，核对逐例报告。不可用时由 Agent 选择等效入口。
- **无合适用例** 可直接自动操作并断言 UI 和相关 HTTP／WS 结果。动作完成、批次启动、规则激活和截图本身都不能证明业务通过。

#### 修复后自动回归

同一设备的动作、测试和批次串行执行，运行中不切换 Mock。失败时先区分产品缺陷和工具故障。按恢复预算修复，恢复初始条件后重跑受影响用例，追加失败与重验记录。断线、超时或结果不明时先查运行终态和业务副作用，禁止换工具重复提交或盲目重放。工具能力缺失时，仅将该步交由 Agent 按原策略处理。不得用工具切换抹去失败，也不得用 Mock 证明真实集成。

每轮结束或异常退出时，恢复本轮改动的 Mock 和采集状态，按需用 `deactivate_scene` 停用本轮场景，保留原有设置。只关闭本轮创建且不再需要的页面或上下文。临时产物按原目录保存，不把本机配置或临时规则加入交付。

### 阶段五至七 · 审查与交付

使用 GitLab Delivery 时，在本轮 `delivery.md` 简记发现结果、实际能力及证据 ID，适用却未使用时写清原因。复用运行报告中的耗时，区分首轮与重验。按证据约定保存脱敏结果，关联验收编号、基线、用例、运行或批次 ID（如有）、Mock 范围、定位与业务断言。审查时核对逐例结果，区分未执行、失败和通过。MR 沿用 `Tests` 和 `Evidence`。缺少工具可回退，必需验收证据缺失仍阻断交付。

### 其他任务的验证记录

使用 Viktor Run 时将可观察条件写入 `verification.md` 并冻结，最终 verify 后在同一快照逐项验证，用 accept 关联证据，通过后再 complete。Loop 切换工作树后沿用原验收条件并重新核对目标。普通任务直接报告。所有流程逐项说明前置条件、操作、预期与实际、证据、未覆盖范围和结论。静态检查不能替代运行结果。

宿主入口和已确认的调试经验见 [调试记忆](../../.flutter-pilot/MEMORY.md)。
<!-- FLUTTER-PILOT:END -->

5. 合并 .flutter-pilot/MEMORY.md，按事实记录宿主与应用相对路径、启动配置、会话选择、稳定元素标识、测试入口、异常恢复、如何动态查找场景及用例。没有资源的项目说明手动交互与断言方式。保留已有经验，区分源码确认、实测和待验证。只引用存在的资源，不依赖 .flutter-pilot/docs/ 或本机插件目录。禁止保存凭证、个人信息、请求正文、临时会话 ID 和机器绝对路径。

6. 验证并报告。检查启动链、区块唯一性、所有相对链接和资源，重新全文加载 integrations.md。逐项核对发现、隔离、复现、HTTP/WS、定位、单条与批量终态、回退、重验、清理和交付记录。假设没有已安装插件和本地手册，核实仍能从启动入口获得完整流程。Git 项目用 git ls-files、git check-ignore 和 git status 区分已跟踪、被忽略、未跟踪与未提交的文件。调试记忆被忽略时改用 .harness/memory/flutter-pilot.md 并同步相对链接，保留原文件。启动入口或集成文件被忽略时报告阻塞，不擅自修改忽略规则。列出需要纳入版本管理的文件，未提交前不能声称新工作树已生效。

只改上述启动和记忆文档，无新证据时再次执行应无差异。不修改源码、插件、Mock、用例或启动配置，不提交或推送。报告改动、已验证与待验证项，给出本项目可直接使用的示例指令。
