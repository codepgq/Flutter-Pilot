/** Same-name prompts describe test authoring, execution and evidence boundaries. */
export const testPromptPlans = {
  list_debug_tests: {
    topics: ['workflow'],
    steps: [
      '用例和套件模板见宿主 .flutter-pilot/docs/README.md。测试中心流程图读取 tests/index.json 目录库或旧清单。自动迁移失败时按工作台提示修复引用。list_debug_tests 支持 offset 和 limit（1–200），分别返回 totalTests 和 totalSuites。确定宿主项目 sessionId，读取已保存的独立测试套件、用例与默认设备。无需接入已有 App；只查定义，不自动重试启动。',
      '已配置 isolatedHost 时，只读查询无需生成 Dart 入口，不执行补丁。列出用例不能证明启动或 Mock 已通过。',
      'Monorepo 仍以 .flutter-pilot 所在项目为入口，不以启动子包为项目；tests/index.json 的 launch 或旧 suites.json 顶层可用 flutterRoot 选择包，entry 相对该包。',
    ],
  },
  run_debug_suite: {
    topics: ['workflow'],
    steps: [
      '独立批次不支持 real_api 或 requiresLogin:true。请用已连接的 Flutter App 和 run_test，真实 API 批量回归可在工作台或侧栏单独选择全真实业务套件。',
      'MCP 独立批次默认在可恢复错误且清理完成后继续下一例，保留失败记录；崩溃、取消、结果未确认或清理失败时停止。如需在用例环境错误时停下，显式设置 continueOnError:false。',
      '工作台「选择业务套件」可跨批次勾选用例，部分选择保存在 quick-test.json 的 caseFilters，未分组仅支持单条调试。run_debug_suite 独立指定执行范围，不继承工作台筛选。',
      'strict_mock 可在 launch.isolatedHost 声明 include 和 patches。运行时在临时副本按序应用匹配的补丁，再从 flutterRoot 执行 flutter pub get --offline。失败时检查 Git 文件、补丁、入口及缓存，不向开发目录打补丁或改用普通入口。',
      '先 list_debug_tests。Web 套件在 launch 声明 runtime=web 和本地 webUrl，托管 Chromium 首次导航前安装 Mock，逐例使用独立 Context，无需 Flutter 设备。使用已保存的套件或用例，合批使用有序 suiteIds。iOS 批次只复用唯一已启动的 Flutter Pilot Test，省略设备时自动选择其 UDID。不按用例创建或克隆设备。查询 get_debug_batch 直到终态，区分环境错误、业务失败和未确认。',
      'vm_mock 须显式配置 after_attach，启动可能访问真实网络；套件 loginProfile 按需登录与宿主 fixture 互斥，均禁止例内重启。普通入口可用 vm_mock + after_attach，启动流量不受控，接管 Dio 后执行，已连接 VM 可用 run_test。需要覆盖启动首请求的测试使用默认 strict_mock 和已接入启动屏障的宿主。纯离线 UI 套件在 launch 声明 offline_ui，省略 entry 时自动读取 Flutter Debug 启动项或使用 lib/main.dart。多个启动项用 launchConfiguration 指定。VM 地址自动捕获。严格 Mock 同页换 Mock 或登录态复用使用 betweenCases=reuse、宿主 residentReuse 和 isolation。每例检查身份，在主步骤显式刷新并断言本轮命中。ui_reset 需引用公共恢复动作与只读起点验证动作。核对逐例验收、截图、实际 Mock 命中与清理。',
      '套件可用 commonScenes 冻结公共启动 Mock。需要同连接模拟 WebSocket 回包时，在 network.wsReplyRules 引用明确的 outbound replace 规则；单帧可按 textEquals 精确匹配。',
    ],
  },
  get_debug_batch: {
    topics: ['workflow'],
    steps: [
      '按真实 batchId 查询项目内终态与逐例报告。没有在线运行器时仅有磁盘快照，不把 running 当成功；不自动重试。',
    ],
  },
  cancel_debug_batch: {
    topics: ['workflow'],
    steps: [
      '取消指定项目真实 batchId，随后 get_debug_batch 检查清理完成。取消不回滚已提交操作，不自动重试。',
    ],
  },
  list_tests: {
    topics: ['workflow'],
    steps: [
      '按宿主目标核对 mode 和 requiresLogin。流程和逻辑回归默认 mock_scene，验证真实链路选 real_api。工作台发起的用例可通过 activeRunId 查询，等待登录时请勿重新启动。',
      '可用 offset 和 limit（1–200）分页查询。目录模式按 tests/index.json 中 cases 映射定位单条 JSON；旧项目由工作台自动迁移，失败按提示运行 migrate-tests 预览。调用 list_tests 读取测试 ID、Scene 操作引用及 files.tests 准确路径；list_scene_actions 传入操作所属 sceneId 确认复用操作。缺文件返回空列表。新增和更新单条用例可调用 save_test。',
      '先读宿主 .flutter-pilot/docs/README.md，按实际 Scene、接口和控件替换示例。手动维护时先写单个用例 JSON，再登记清单。SQLite 缓存从项目文件重建。Scene 管环境和可复用操作，Test Case 管本轮关联断言；version:2 保留 action:{sceneId,actionId}；有序 await、组合 UI、计数使用 version:3；格式见 workflow 指南，示例 Key、URL 和字段不能直接当作真实协议。',
    ],
  },
  save_test: {
    topics: ['workflow'],
    steps: [
      '先阅读宿主 .flutter-pilot/docs/README.md，通过 list_tests 取得清单版本和目标用例 revision，list_scene_actions 核对操作。definition 传单条完整用例，不含清单、运行时秘密或临时引用。旧文件先迁移。',
      'definition.mode 默认 mock_scene。另存真实用例时换 ID，设置 real_api，复用 action.sceneId 和 actionId，去掉顶层 sceneId、mock、注入事件、runtime 步骤和规则命中断言。HTTP 核对 mocked:false，WS 使用 outcome:original。需要人工登录时设置 requiresLogin:true。',
      '新增省略 revision，更新传读取时的 revision。冲突先重读并核对外部修改，不自动重试。保存后 list_tests 核对 ID 和 revision，仅在明确要求时运行。',
    ],
  },
  run_test: {
    topics: ['workflow', 'http', 'ws', 'ui'],
    steps: [
      'Flutter 用例默认 mock_scene。mode:real_api 在已启动的 App 暂停 HTTP/WS Mock，仅复用 Scene 操作，可能产生真实写入。requiresLogin:true 时先等待人工登录，get_test_run 返回 waitingForLogin 后等用户确认，用 resume_test_run 继续原运行。',
      'Web 测试先 list_browser_pages，固定 target:{runtimeId,generation,pageId}，backend 省略或 auto。复用 Test Case v2 与 Web selectors；setup/主操作/Mock 共用冻结快照，所有步骤预检后再输入。同 Context 锁阻止环境修改；其他 Context 独立。HTTP 可断言 ruleId，响应提取的订单 ID 需同时关联 WS 和最终 UI。',
      '先 list_tests 选择已保存用例，list_scene_actions 传入 action.sceneId 核对操作参数、明确起始页面和登录账号。需要验证登录结果时在 setup 核对账号或页面 Key。手工确认只允许流程继续。',
      '独立 Flutter Debug 批次与 v3 runtime 步骤不使用 IDE 或 MCP 的 run_test；构建 Pilot 后使用 npm run pilot-debug -- list/run/center --project DIR，详情见 testing 文档。',
      '调用 run_test 传 testId、字符串 inputs 和可选 backend。运行器在触发主流程前建立网络观察基线，持有操作权；临时 Scene 和有状态 Mock 不写入持久激活状态，结束恢复自身环境。',
      '保存 runId，使用 get_test_run 查询终态。仅 mock_scene 可在指定本轮断言成功后注入事件，以同一 orderId 关联响应、WS 和订单行；同 URL 多连接时普通 VM 用 outboundContains 匹配本轮 outbound 原文。仅存在 pending 或收到工具成功返回不能算通过。',
      '只有 passed 才报告测试通过，同时说明 Mock/真实后端范围。failed、环境错误、cancelled 或 uncertain 逐项报告证据和清理结果；不修改失败步骤后继续沿用原结论，不自动重试提交、注入或整个测试。',
    ],
  },
  get_test_run: {
    topics: ['workflow'],
    steps: [
      'waitingForLogin:true 时等待用户确认，工作台继续或调用 resume_test_run，不重跑。',
      '使用 run_test 返回的真实 runId 查询进度、流程步骤、HTTP/WS/UI 断言与证据。查询不会执行或恢复步骤，不为获取结果重新启动测试。',
      '前置或主操作的等待失败在 steps[].failure.diagnostics 中查看 selector、condition、timeoutMs、attempts 和 lastObservation；按 present 及 visible/enabled/actionable/textMatches 区分缺失目标与状态不满足。诊断随操作秘密参数脱敏，先核对失败步骤和起点，不自动延长超时、重放操作或注入事件。',
      '区分操作 completed 与测试 passed；检查原始请求参数、本轮响应提取的订单 ID、同一订单事件及精确订单行，说明失败或未确认位置与清理结果。结果未确认时先检查页面和新网络记录，不自动重试有副作用的动作。',
    ],
  },
  resume_test_run: {
    topics: ['workflow'],
    steps: [
      '先 get_test_run 确认同一 sessionId、runId 仍为 running 且 waitingForLogin:true。请用户在当前 App 手工登录，无需提供凭据。',
      '仅在用户确认可以继续后调用一次 resume_test_run。工作台也可点击「已登录，继续测试」。并发或过期确认会被拒绝。查询原运行直到终态，不重新启动用例。',
    ],
  },
  cancel_test_run: {
    topics: ['workflow'],
    steps: [
      'Web 终态 cleanupPending 时再次 cancel_test_run 仅重试清理，返回 cleanupRecovered；不会重放 UI 或注入。清理失败阻止该 Context 新测试，旧失败运行不能改报 passed。',
      '使用真实 runId 调用 cancel_test_run，随后 get_test_run 等待终态及临时 Mock 清理。当前动作可能已经发出，取消不能回滚登录、真实订单或注入事件。',
      '终态前不要插入 UI 操作或启动另一个运行；uncertain 表示结果未确认，先检查当前页面和本轮记录，不自动重试 confirm、事件或整个用例。',
    ],
  },
} as const;
