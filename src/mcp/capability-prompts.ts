import type { GuideTopic } from './guide';
import { describeCapabilityRoutes } from './capabilities';
import { screenshotPromptSteps, instantPositionGuide } from '../automation/prompts';

export interface PromptTemplate {
  description: string;
  topics: readonly GuideTopic[];
  steps: readonly string[];
  referenceOnly?: boolean;
}

/** Shared by prompt discovery and the offline guide so entry points stay discoverable. */
export const capabilityPromptTemplates = {
  capabilities: {
    description:
      '只读能力总览：按用户任务查阅截图/长图、App 启动、HTTP/WS Mock、Widget Key、键盘、设备、Scene 操作和业务测试，以及全部工具和同名 Prompts；无需 IDE 或会话。',
    topics: ['overview'],
    referenceOnly: true,
    steps: [
      '本 Prompt 用于查阅能力，不执行 UI、不启动 App、不修改 Mock，无需 list_sessions、sessionId 或在线 IDE。下方工具清单由实际注册表生成，每个工具均可通过同名 prompts/get 查阅步骤与生产参数 schema。',
      '项目和全局适配共用本机桥接。安装脚本、受信任的本地插件激活及 MCP 开启、检查或适配时会校验并同步随包版本，不改客户端配置。已有进程需重连；如 list_sessions 返回 versionMismatchCount，请更新并重载对应 IDE 窗口，再重连 MCP。',
      '接入客户端可在工作台 MCP → Agent 适配中选择 Claude Code CLI、Codex CLI、Codex App 或 Cursor，再选择项目 / 全局并一键适配。Cursor 使用独立的 .cursor/mcp.json，在 Cursor MCP 设置中确认 flutter-pilot 已启用；详细路径见 overview.agentAdapters。配置成功和桥接自检不代表目标客户端已连接，实际握手单独显示；读取本 Prompt 不会写入配置。',
      `用户任务 → 功能 → 工具与前提：\n${describeCapabilityRoutes()}`,
      '截图、截屏、screenshot、长截图或布局验收的目标是当前 Flutter App 时，优先读取 app_screenshot 并使用 take_screenshot；普通截图不需要 Key、Scene、Mock 或 Appium。',
      'Flutter 业务测试按宿主用例选择默认 mock_scene 或真实链路 real_api，详见 workflow.testing.connectedFlutter。requiresLogin:true 时等用户登录并确认，使用 resume_test_run 继续原运行。',
      '已有登录、填表或导航操作：读取 scene_action_quick_run。它覆盖复用或 start_app 启动已有 Debug 配置、发现 actions、准备 Mock、后台执行、查询/取消及最终 UI 和本轮网络验证。工作台 Scene 详情的「UI 操作（Workflow）」也支持参数、通道、步骤 Key 预览、手动运行和取消。',
      '新增或整理操作：读取 scene_action_authoring。它覆盖目录资源、显式 v1 迁移、v2 交换包、分页搜索、摘要与详情分离、targets 别名到真实 Widget Key、hide_keyboard、跨 Scene call、秘密参数、公共操作归档和 Test Case v2 引用。操作来源与当前 Mock 独立，激活、重载、重连和重开 IDE 不自动执行 UI。',
      '网络目标先查阅 overview.runtimeTargets：list_sessions 返回 runtimeTargets，网络工具可传 target:{runtimeId,generation}。多连接目标必须明确选择；旧 sessionId 在唯一连接目标时兼容。VM 与代理历史分别路由，查询失败不回退另一库，代次失效不自动重放；此阶段尚未提供浏览器自动化。',
      '普通 Web HTTP 代理接入查阅 overview.webProxy / http.webProxy：在工作台显式保存本地 URL 与子项目目录，准备代理、用实际端口和专用浏览器 CA 信任接入；查询/指南不启动引擎。手动触发后核对本轮命中，缓存/Service Worker/CORS/SSR 有明确边界，当前代理不支持 WS 或网页 UI。',
      'HTTP 与 WS 分别查阅 http_mock / websocket_mock；界面探索和 Key 修复查阅 flutter_ui；需要组合 Mock、UI 和断言的完整任务查阅 mock_workflow。hot_reload 保留页面状态，hot_restart 重跑入口；原生或系统 UI 按需准备设备通道。',
      '等待或流程失败时查阅 wait_for_widget / get_scene_action_run / get_test_run：诊断包含实际 selector、condition、timeoutMs、attempts 和 lastObservation，区分当前未找到目标与目标已找到但状态不满足。先按失败证据排查，不盲目加长等待或重放提交。',
      'Monkey 自动扫描和规划走 monkey_testing，用 plan_quick_monkey 展示时长、阶段分配和重点入口的权重或目标秒数，尚未约定时等用户确认，再提交相同参数（含显式 seed）与 confirmedPlanHash。用 planning.focus 指定已核实的入口。随机模式保留均匀选择并在低收益循环时脱困，已知外跳可用 deferTargets。',
      '需要详细示例时读取 get_usage_guide 的 overview/screenshot/http/ws/ui/workflow 主题，或 resources/read 对应 flutter-pilot://guides/<topic>。仅查阅指南不需要运行时会话；具体能力是否可用在执行时检查，不把能力目录当作设备验收结果。',
    ],
  },
  app_screenshot: {
    description:
      '截图、截屏、screenshot、长截图或布局对比：优先用 Flutter Pilot 截取当前 Flutter App；区分 App PNG、滚动长图和含键盘/系统 UI 的设备整屏。',
    topics: ['screenshot'],
    steps: screenshotPromptSteps,
  },
  scene_action_quick_run: {
    description:
      '快速运行已有 Scene 操作：复用或启动 App、选择 Mock 与命名 action、传参、查询进度/取消，按真实 Widget Key 自动完成登录或导航并验证结果。',
    topics: ['workflow', 'ui'],
    steps: [
      '调用 list_sessions 选择任务对应项目、设备和已有 Debug 会话，再 list_scenes → list_scene_actions(sceneId) 查找名称、说明、起点、参数与 targets。优先复用保存的操作，不读取整份 Mock 正文或逐步探索；首次登录、最近账号页和已有登录会话应选各自入口。',
      'App 未运行才从 capabilities.appLaunch.configurations 选择 configurationName 调用 start_app，可传已确认的原生 deviceId。已有正确会话直接复用；TIMEOUT 先查 list_sessions 和 IDE，不重复启动、不清数据。启动不执行 Scene 操作，也不保证启动首请求被 Mock。',
      '网络调用从 runtimeTargets 固定选择 target:{runtimeId,generation}；多个连接目标必须明确指定，UI 与设备操作仍绑定 Flutter 目标。按目标查验 HTTP 来源，不依赖工作台当前选择。',
      '配置有修改时 reload_rules，按任务 activate_scene 选择所需 Mock，再 get_network_status 检查相关 HTTP/Dio 或 WS 接入；无需等待无关域。纯操作无需激活 Mock，公共操作可以来自另一 Scene，run_scene_action 不隐式切换当前 Mock。环境已就绪且文件未变时无需重复重载或激活。',
      '记录请求/消息的时间或 ID 基线，调用 run_scene_action({sessionId,sceneId,actionId,inputs?,backend?})，inputs 的值为字符串，Flutter Key 操作可显式 backend=flutter。预检全部引用、参数和限额后返回 runId，由插件在后台自动执行，每步将 target 别名绑定到真实 Key 并重新定位，无需 Agent 每步 find_widget、截图或模型判断。',
      'get_scene_action_run({sessionId,runId}) 查询进度直至终态，需要停止则 cancel_scene_action_run 后继续查终态。运行期间动作和测试共用设备锁，禁止环境修改和插入 UI 操作；WORKFLOW_BUSY 查询已有运行。失败即停，取消不回滚已发生业务，uncertain、断线或超时先查结果，不自动重跑。',
      '等待失败先查 failure.diagnostics 或步骤的 failure.diagnostics，读取真实 selector、condition、timeoutMs、attempts 和 lastObservation；根据 present 及 visible/enabled/actionable/textMatches 判断当前页面未挂载目标还是状态未满足，再按需查 Key/起点/键盘，不盲目增大超时或重跑整个操作。',
      'completed 仅代表操作完成：独立用 wait_for_widget 或 find_widget 确认最终页面，再核对基线后的 get_requests/get_request 或 WS 记录的 mocked、规则 ID、状态和正文。检查后台初始化漏 Mock 与 401/刷新循环，区分有意 Mock 503；applied 不等于实际命中。需要持久断言时使用 Test Case v2，只有 passed 代表测试通过。',
      '手动执行使用工作台 Scene 详情的「UI 操作（Workflow）」：选择操作、输入参数与通道，查看真实 Key 步骤预览后运行、查询进度或取消；同时核对操作来源和当前 Mock。操作结束保留当前 Mock；激活、reload、重连和 IDE 恢复都不重放操作。',
    ],
  },
  scene_action_authoring: {
    description:
      '编写与归档 Scene actions：真实 Widget Key targets、输入/点击/等待/滚动/收键盘、参数脱敏、公共操作 call 复用、预检及 Test Case v2。',
    topics: ['workflow', 'ui', 'http'],
    steps: [
      '先 list_scenes / list_scene_actions 检查已有操作与公共核心，只有没有合适操作、Key 失效或起点不符才用 get_interactive_elements 获取可操作 selector，或用 get_ui_snapshot / find_widget 探索。结合业务项目规范与源码确认真实稳定 ValueKey<String/int>；缺 Key 且任务允许改源码时补 Key，经 hot_reload 后复验唯一、可见、启用和实际交互区域，不直接调用业务回调。',
      '用 get_network_status 的 files.scenes 找到唯一运行配置 .flutter-pilot/scenes/index.json，根清单保持 version:2，增量编辑并保留其他场景与规则。Scene 可只含 Mock、操作、targets，或同时包含这些能力；不创建/读取 workflows.json。每个 action 包含 id、name、可选 description/inputs 和 steps，说明起点、账号要求、所需 Mock 及终点。',
      'Scene 的 targets 保存稳定选择器，例如 "emailInput":{"source":"flutter","key":"emailEntry.input"}；steps[].target="emailInput" 是别名。执行器自动按真实 Widget Key 匹配当前挂载控件，每步重新定位，不缓存页面对象，不保存临时 ref/坐标，也不在 Key 失败时静默换文字定位。',
      instantPositionGuide +
        '步骤支持 tap、enter_text、wait_for_widget、scroll、hide_keyboard、navigate 和 call。Flutter 导航先 get_router_info、list_routes，navigate 使用 path 和可选 router，核验守卫、页面 Key 与本轮请求。先等页面 visible 或按钮 actionable 再操作；enter_text 使用 text:"${inputs.email}"。输入影响布局时加入 {"id":"hide_email_keyboard","type":"hide_keyboard","timeoutMs":10000}，该步骤没有 target；确认键盘稳定隐藏后再等待并点击，不用固定 sleep 掩盖时序。',
      'inputs 声明 required/default/secret，运行输入为字符串。密码/验证码标记 secret:true；公共操作和所有入口保持秘密属性，通过 call 显式映射，例如 {"id":"login","type":"call","sceneId":"common_operations","actionId":"email_login","inputs":{"email":"${inputs.email}","code":"${inputs.code}"}}。省略 sceneId 引用同一 Scene；跨 Scene 只复用操作、不切换 Mock。',
      '把复用步骤放在 scenes/ 目录中的纯操作 Scene，按不同起始页保留稳定业务入口 ID，各入口 call 公共核心。目录只索引 sceneId/actionId、前提、参数、终点和验证状态，不复制步骤或另建运行 catalogue；可复用模板按项目约定归档。配置不写真实凭据、临时 sessionId 或认证 VM 地址。',
      '目录配置由 scenes/index.json version:2 映射到 Scene 目录，scene.json 映射 http/、ws/、actions/ 独立文件，targets.json 为选择器字典，非空正文默认 bodyFile/textFile 指向所属 bodies/；不可越界或用符号链接。list_scenes(offset,limit,search) 默认50、最多200。旧 scenes.json 使用显式迁移工具 --check / --apply，保留旧文件、拒绝覆盖已有目录；v2 自包含交换包正文内联，导出包含 call 依赖，追加导入不改变激活。overview.sceneStorage 与 workflow.reusable.storage 提供完整结构及冲突恢复说明。托管 Chromium 的 loopback HTTP 场景支持 dynamic JSONata，以 request 和 Context 内 state 生成响应，详见 http.fields.dynamic。',
      '保存后 reload_rules 加载快照，再 list_scene_actions 复核。无效 target、缺参数、坏引用、调用循环和展开限额必须在 UI 动作前预检拒绝；整理旧动作要比较展开后的原子工具、选择器、输入及 secret 传播。按 scene_action_quick_run 实际验证最终 UI 和本轮网络，分别记录 schema 校验、设备实测与未验证范围。',
      '宿主使用手册 .flutter-pilot/docs/README.md 介绍 Scene、API Mock、UI 操作与测试，配套模板在 .flutter-pilot/docs/example/。手册和模板由随包版本直接覆盖，并由 Git 忽略。环境和断言按 files.tests 定位到 tests/index.json 目录库或旧 tests.json，支持 v2/v3：mock_scene 下外层 sceneId 选择 Mock，real_api 只复用操作。action:{sceneId,actionId} 指定操作来源，setup 用同样 action 引用及显式输入映射。list_tests / run_test / get_test_run / resume_test_run / cancel_test_run 负责执行、证据及临时环境清理；工作台迁移旧 workflowId 时要求唯一匹配健康 Scene action。',
    ],
  },
} as const satisfies Record<string, PromptTemplate>;
