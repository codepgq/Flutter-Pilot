import {
  monkeyIgnoreGuide,
  monkeyPlanningGuide,
  monkeyPlanConfirmationGuide,
  monkeyInstructions,
  monkeySettingsGuide,
} from '../testing/monkey/tools';
import {
  automationGuide,
  instantPositionGuide,
  debugProgressGuide,
  readRecoveryGuide,
} from '../automation/prompts';
import { capabilityRoutes, describeCapabilityRoutes } from './capabilities';
import savedScenesExample from '../../resources/example.scenes.json';
import testExample from '../../resources/example.tests.json';
import { capabilityPromptTemplates } from './capability-prompts';
/** Agent-facing reference, bundled into MCP so it is available even without an IDE session. */
export const guideTopics = ['overview', 'screenshot', 'http', 'ws', 'ui', 'workflow'] as const;
export type GuideTopic = (typeof guideTopics)[number];

export const monkeyAnalysisSteps = [
  '仅分析已有证据，不启动或控制任务。分析时无需调用计划或启动任务的工具。',
  '用 list_monkey_runs 和 get_monkey_run 定位原任务，分别报告 status、result、cleanup。completed 仅表示运行结束，不代表没有异常。断线后查原任务，不重发。',
  '用 get_monkey_issues 和 get_monkey_graph 分页读取（offset 从 0 开始，limit 1–200）。按运行段、步骤、级别和签名核对 HTML 与轨迹；用异常记录的 id 作为 issueId，不把列表序号或步数当作 ID。',
  '分别核对记录的步骤结果和重点入口证据。已配置的权重或预算不能证明模块实际覆盖。漏 Mock、隔离失效、受阻和结果未确认不等于应用缺陷。标明截断、遗漏及未采集的证据；UI 探索覆盖只针对已发现范围。',
];
export const monkeyReplaySteps = [
  '仅在用户明确要求复现或缩减时执行相应任务。使用原探索的 runId 与 get_monkey_issues 返回的 id（issueId）；原任务应已结束，非 uncertain 且 cleanup 为 confirmed。无需用 preflight_monkey 或 run_monkey 重建原任务。',
  'replay_monkey_issue 返回新的 runId；用 get_monkey_run 查询新任务。只有 replay 为 reproduced、完成且清理已确认才报告复现。path_invalid、not_reproduced、断线或结果待确认不自动重试。',
  '显式缩减用 minimize_monkey_issue，显式导出用 export_monkey_case，均传原探索 runId 和原 issueId。缩减后的 shortestVerifiedSteps 仅为已验证路径。导出 ready:false 时即使返回 file 也要说明缺失的选择器或断言；未经用户审阅不写入正式库。',
];
export const monkeyHandoffGuide =
  'Flutter 人机验证或手动登录：先查 list_sessions.monkeySessions 和 list_monkey_runs。要求只接续时传 existingOnly:true 和可选 deviceId（只选择，不确认），无匹配就停止，不自动启动。新建用 manualLogin:true，需保留现场加 holdAfterRun:true。waiting_login 时向用户展示平台、设备 ID、runId，请用户自行登录并到达起点，不索取凭证。waiting_release 时询问是否结束保留。只有用户明确确认当前阶段后，才用原 sessionId、runId 及 handoff 的 deviceId 和 phase 调用 resume_monkey_run，再查原任务。严格隔离会话不能接管日常 App 或真机，需要时改用 live。MONKEY_START_RUNTIME_ERROR 查启动异常，不猜为登录失败。';
export const monkeyLiveGuide =
  '需要真实后端、真实人机验证、真机，或不希望 Monkey 开关 App 时，传 live:true。先由用户打开 Debug App，在 list_sessions 选中已连接会话，再调用 quick_run_monkey({sessionId, live:true, deviceId})。环境、账号和业务操作由宿主项目管理，默认不限制，下单等操作会真实发生，不因此拒绝或追加声明。默认进入 waiting_login，展示平台、设备 ID、runId，由用户登录并确认后开始；已登录时可传 manualLogin:false。monkeyLive 可选，由宿主手动填写，缺少时照常运行，不代填：denyActions 排除控件，allowedHosts 启用 Dio 拦截，allowedWrites 放行写接口。仅启用拦截时可能出现 LIVE_WRITE_ESCAPED，先核对业务结果，不重试。可用 setup、verify、reset。结束后只断开连接，App 保持打开。无法恢复原起点，因此不支持 replay、minimize 和导出。';
export const quickMonkeySteps = [
  monkeyHandoffGuide,
  monkeyLiveGuide,
  '先用 list_sessions 选当前宿主。用 plan_quick_monkey 读取本项目候选和生效计划；普通一句话测试可用 quick_run_monkey({sessionId})，明确要求规划或重点时先按下文向用户展示方案。已有准备的项目无需创建 Profile、Scene 操作或测试用例。',
  '用户指定时长或步数时，传 durationSeconds 或 maxSteps。指定登录或模块时，从 list_scenes 和 list_scene_actions 按前提匹配真实的 setup 和对应的只读 verify，确认所需 Mock，说明后续探索范围取决于宿主暴露的页面。不要按名字猜选择器、Mock、账号或设备。',
  monkeySettingsGuide,
  monkeyIgnoreGuide,
  monkeyPlanningGuide,
  monkeyPlanConfirmationGuide,
  '「先扫描整个 App，再自动规划」用 planned 和 durationSeconds:1800。「交易 30 分钟、资产 15 分钟、其余自动」先确认真实入口，再用 planning.focus 的 targetSeconds:1800 和 900。「随机测试 20 分钟，避免死循环」用 mode:random、durationSeconds:1200。「内部优先，外跳最后」沿用所有模式的默认边界，补充已确认的 deferTargets。',
  '配置、Mock、入口或设备有多个可信选项且上下文无法判断时，只询问对应决策。Flutter 自启动需要 strict_mock 启动项和 Mock Scene，否则用 live。Web 复用已登记的静态路径。收到 WEB_STATIC_ASSETS_REQUIRED 时，从构建产物或本地服务查出实际静态路径，一次性传入 webAssets。没有 verify 时 Runner 在隔离启动后只读观察稳定且可操作的起点，失败即停。',
  '派发后保存 runId，通过 get_monkey_run 按原任务查到终态。默认自动打开统一 HTML。向用户总结发现的问题、步骤证据、配置重点与实际覆盖的偏差、清理及报告路径，必要时用 get_monkey_issues / get_monkey_graph 看实际证据。掉线或超时先查原 runId。仅分析时不运行，明确要求才复现。',
];
export const monkeyAdvancedSteps = [
  '仅按用户明确请求执行当前步骤。读取配置或预检不等于授权启动。除 live:true 外，独立任务不复用日常 App 或浏览器，不调用 start_app。',
  ...monkeyInstructions,
  '预检返回 preparationRequired 时浏览器依赖尚未就绪，显式派发后才准备。预检不执行起始操作或证明出网隔离。单个 Mock 用 mockSceneId，不能同时传 mockSceneIds；一次性参数仍需 verify。',
  '顶层 maxSteps 或 durationSeconds 替代配置预算，两者都传则先到为止；多个 Mock 分段各自计量，runnerTimeoutSeconds 包含全部段和暂停。按 runId 查询 status、result 和 cleanup，completed 不表示无异常。',
];

export const monkeyRunSteps = [
  ...quickMonkeySteps,
  '下面是显式高级配置流程，用户要求一次性高级参数或保存配置时使用。',
  ...monkeyAdvancedSteps,
];

export const agentInstructions = `Flutter Pilot 是当前 Flutter Debug App 的运行时联调 MCP。用户提出截图、UI 操作、API/WS Mock、网络排查、应用启动/热更新或业务测试任务时，优先主动调用本 MCP 对应能力完成任务，不只提供手工建议。
截图优先：用户说“截图”“截屏”“screenshot”“长截图”或要求查看布局，且上下文指向当前 Flutter App 时，先选择正确项目，再用 take_screenshot；普通截图 source=flutter、mode=screen。只有长图才先 list_screenshot_targets。截图无需先查 Key、运行 Scene、激活 Mock 或准备 Appium。桌面、浏览器网页和其他目标使用对应工具；没有目标上下文时先确认截图对象，不截取无关 App。
按用户意图选择能力（只执行当前任务需要的步骤）：
${describeCapabilityRoutes()}
只读查网络和已配置 Mock 时，优先用 get_requests/get_request 读 API，get_ws_messages/get_ws_message 读 WS 正文，get_network_status/list_scenes 与 files.scenes 查当前开关和规则。查断线后的 WS 使用 history:flutter 或 history:browser，可在应用离线时读取同一项目的已保存记录。
首次运行时调用 list_sessions，按 workspace、设备和用户上下文选择 sessionId；网络工具从 runtimeTargets 选择 target:{runtimeId,generation}，多个连接目标必须明确选择，不能用工作台焦点猜测。只有唯一连接目标时兼容旧 sessionId；失效代次、断开或不支持的运行时操作在副作用前拒绝，HTTP 查询失败不回退其他库。离线 Scene 配置仍可查阅和准备。所有有目标的工具都显式传 sessionId，不猜 ID。已有 App 直接复用；未运行且任务需要时才 start_app，启动 TIMEOUT 先查询会话和 IDE，不重复启动、不改设备、不清数据。只截图不重启 App、不导航页面、不切换 Mock；前提不满足时报告诊断，不自动换通道或改用其他工具截图。
按需 get_usage_guide 读取 overview/screenshot/http/ws/ui/workflow；无需 sessionId 或在线 IDE。也可 resources/list → resources/read。prompts/list 仅列目录，prompts/get 按需读取完整模板；capabilities 查阅全部功能，app_screenshot 提供截图最短路径，scene_action_quick_run 复用操作，scene_action_authoring 编写归档。全部工具均有同名 Prompt 和生产 schema。初始化仅提供本说明，不自动读取所有 Prompt，也不执行任何运行时操作。
重复操作先 list_scenes → list_scene_actions；targets 别名自动按当前挂载真实 Key 重新匹配，无需 Agent 每步 find_widget 或截图。缺少操作或定位失效时才用 get_interactive_elements 获取可操作 selector，或用 get_ui_snapshot / find_widget 探索，优先真实稳定 ValueKey；不得绕过禁用、遮挡或直接调用业务回调。输入影响布局时 hide_keyboard 确认稳定隐藏，再等待 actionable。等待失败读取 diagnostics / failure.diagnostics 的 selector、condition、timeoutMs、attempts、lastObservation，不用固定延时掩盖问题。
Mock/targets/actions 唯一持久来源为 files.scenes 指向的 scenes/ 目录 v2；由 Agent 增量编辑并保留已有内容，修改后 reload_rules，需要 Mock 时才 activate_scene。公共操作放纯操作 Scene，call 显式映射 inputs，秘密参数逐层 secret:true；不保存临时 ref/坐标，不维护第二份运行配置。run_scene_action 不切换 Mock；激活、reload、重连或 IDE 恢复不执行 UI。
HTTP/WS 按本任务所需域和 Dio 接入检查，无需等待无关域；触发前记录请求/消息基线，结束独立核验最终 UI 和本轮实际 Mock 命中或真实响应。applied/completed/dispatched 不等于业务通过；测试只有 passed 表示通过。启动和惰性 Dio 首请求可能早于注入；401/refresh 循环先停止触发，real_api 核对登录和环境，mock_scene 补齐实际漏接口，区分预期失败 Mock 与漏 Mock，不伪造恢复或资金验收。
动作和测试共享设备锁，运行期间不改环境、不插入 UI；单个动作或测试内部失败即停，释放锁后继续独立任务。超时、取消、断线或 uncertain 先查终态与业务结果，不自动重放提交、消息或整个流程。hot_reload 保留状态，hot_restart 重跑入口，仅控制当前 VM 对应 IDE 会话，不代替 reload_rules。仅需原生/系统界面时按需准备设备通道；backend=flutter 无需 Appium。
只在用户任务范围内操作；说明由 MCP 客户端决定如何提供给模型，不能替代用户授权、客户端审批或保证 Agent 一定遵循。`;

export const httpExample = {
  version: 1,
  rules: [
    {
      id: 'orders-empty',
      name: '订单列表空数据',
      enabled: false,
      priority: 10,
      match: { method: 'GET', host: 'api.example.test', path: '/v1/orders' },
      mock: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: [] }),
      },
    },
  ],
};
export const wsExample = {
  version: 1,
  rules: [
    {
      id: 'orders-status',
      name: '模拟订单状态消息',
      enabled: false,
      priority: 10,
      match: { url: 'wss://api.example.test/orders*', direction: 'inbound', contains: 'order_status' },
      action: { type: 'replace', text: JSON.stringify({ type: 'order_status', status: 'paid' }) },
    },
  ],
};
export const sceneExample = {
  version: 2,
  scenes: [
    { id: 'orders-empty-scene', name: '订单空数据', httpRules: httpExample.rules, wsRules: wsExample.rules },
  ],
};
const step = (tool: string, args: Record<string, unknown> = {}) => ({ tool, arguments: args });
const selected = { sessionId: '<从 list_sessions 选择的会话ID>' };

export const sceneStorageGuide = {
  version: 2,
  root: '.flutter-pilot/scenes/index.json',
  index: { version: 2, scenes: [{ id: 'example', directory: 'scene-directory' }] },
  manifest: {
    id: 'example',
    name: '示例',
    http: [{ id: 'rule', file: 'rule.json' }],
    ws: [],
    actions: [{ id: 'hide', file: 'action.json' }],
  },
  targets: {},
  http: {
    id: 'rule',
    name: '示例规则',
    enabled: false,
    priority: 1,
    match: { path: '/example' },
    mock: { status: 200, headers: {}, bodyFile: 'bodies/response.txt' },
  },
  action: { id: 'hide', name: '收起键盘', steps: [{ id: 'hide', type: 'hide_keyboard' }] },
  bodies: { 'bodies/response.txt': '{"data":[]}' },
  rules: [
    'list_scenes 使用 offset/limit/search；默认50、最多200。返回目录、清单路径、数量和健康状态，不读取正文。list_scene_actions 返回 targets 和 action 概要、准确文件路径，不加载 Mock 正文。',
    'scene.json 清单只保存 ID/文件映射和顺序；每条 HTTP/WS 规则及 action 独立文件。名称、文件名与业务 ID 解耦，默认 UUID 文件名。tests/index.json 或旧 tests.json 独立于 Scene，支持 v2 与 v3。',
    'HTTP request/response/mock 的 bodyFile 与 body 互斥；WS action.textFile 与 text 互斥。引用只能为所属 Scene 的 bodies/<普通文件名>，UTF-8 原文，不允许越界和符号链接。空字符串允许内联。',
    '编辑后 reload_rules。IDE 用户也可点击侧栏项目名右侧的刷新图标，同时重读场景、测试用例与套件。保存冲突需重新读取，不覆盖外部修改；坏 Scene 禁止新激活和运行，依赖动作阻塞，其余 Scene 可用。当前快照损坏保留最后有效运行状态并标记 stale，根清单损坏保留上版目录。',
    '激活状态位于按工作区隔离的 IDE 私有存储；切换不会修改 Git 文件。摘要缓存也在私有目录，可删除重建。运行前收集所需操作、递归 call、targets 与 Mock 为不可变快照。',
    '旧 scenes.json 必须显式迁移：IDE 命令 Flutter Pilot: 迁移 Scene v1 到 v2，或在源码仓执行 npm run scenes:migrate -- /path/to/.flutter-pilot --check，再 --apply。校验ID、顺序、正文和动作展开后发布，拒绝已有目标并保留旧文件；迁移报告保留旧激活ID，新工作区由用户首次选择。',
    '导入导出是 version:2 自包含 JSON 交换包，正文内联；导出包含包外 call 依赖，追加导入重建 Scene/规则 ID 并重写组内 call，当前激活不变。事务冲突时保留日志和文件，处理后重读。',
  ],
};

export const runtimeTargetGuide = {
  discovery:
    'list_sessions 返回项目 sessionId 和 runtimeTargets；运行目标包含 runtimeId、generation、kind、connected 与能力。项目身份与运行目标身份分别选择。',
  selection:
    '网络工具可传 target:{runtimeId,generation}。同项目多个连接目标必须明确选择，不采用焦点、最近目标或第一个目标；只有唯一连接目标时保留旧 sessionId 调用兼容。离线 Scene 查阅/配置可指定目标，旧调用使用原默认目标；读取说明不创建项目状态、不下载依赖或启动进程。',
  routing:
    '同一 target 的 HTTP 工作台、get_requests 和 get_request 使用相同后端；get_request 返回完整可用的原始/生效请求响应快照及截断标记。clear_network_history 仅清理当前目标的 HTTP/WS 历史，不影响 API 目录、规则或其他项目。flutter 读取 VM 历史，proxy 读取代理历史。错误不回退另一库，请求 ID 只在原目标中查详情。Flutter UI 也可显式 target:{runtimeId,generation} 固定代次，proxy UI 在执行前拒绝。采集、激活、临时状态和执行快照按运行目标隔离；切换工作台不会重定向已启动操作。',
  invalidation:
    'generation 来自发现结果，不自行递增。目标断开或代次失效时运行时副作用在执行前拒绝；迟到结果不能复活旧目标。重新发现并核对业务结果后再决定下一步，不自动重放。',
  support:
    '支持 Flutter、HTTP Proxy 和显式准备的托管 Chromium Context。浏览器生命周期与 HTTP direct 拦截见 overview.browserRuntime；Widget Key、设备和热更新保持 Flutter 专用语义，代理 WS 调用明确拒绝，不隐式切换 VM。',
  examples: [
    step('get_network_status', {
      ...selected,
      target: { runtimeId: '<从 runtimeTargets 选择>', generation: 1 },
    }),
    step('get_requests', { ...selected, target: { runtimeId: '<同一运行目标>', generation: 1 }, limit: 20 }),
  ],
};

const localBrowserMockGuide = {
  entry:
    '普通 Chrome 测本机同源 HTTP：在 Web launch.json profile 配置 mockSceneId，点击启动项目后打开或复制卡片上的 Mock 地址。已有开发服务器也可从 Cursor 命令面板执行「Flutter Pilot: 普通浏览器 HTTP Mock」，确认上游 URL 和 Scene。使用新的 127.0.0.1 端口，无需修改系统代理或 CA。',
  boundary:
    '支持静态或动态直接响应；状态按本机入口共享，停止重开清空并换端口。规则编辑后停止并重新创建。请使用演示数据；不转发 Cookie，不支持 HTTPS、WS/HMR、绝对跨源 API、断点或改写。该入口没有 MCP Page/HTTP 历史身份。',
  verification:
    '在 Chrome Network 核对 HTTP 状态及响应头 X-Flutter-Pilot-Mock-Rule，或查看 IDE Flutter Pilot 输出。不使用 activate_scene 切换该入口。启动项入口随项目停止；命令面板独立入口可再次执行命令复制地址或停止。',
};

export const webProxyGuide = {
  entry:
    '打开本地工作区的 Flutter Pilot → 连接与诊断 → Web 项目接入，保存本地 HTTP/HTTPS URL 与子项目相对根目录；原生 HTML 需显式登记，React/Vue/Vite 声明可发现，普通 Node package.json 不自动接入。',
  preparation:
    '打开/发现/读取指南不准备引擎。显式准备代理并开启 HTTP 采集后，以实际监听端口配置专用浏览器代理，HTTPS 在专用测试浏览器信任项目 CA；不改系统代理、全局证书或关闭 TLS 校验。',
  verification:
    '同一 flutter-pilot MCP，list_sessions 发现项目和 proxy target，get_network_status 检查 capture/Mock，reload_rules 后 activate_scene；触发前存基线，get_requests/get_request 与工作台核对本轮 ruleId、mocked、状态、详情。deactivate_scene 保留采集，set_capture_enabled(false) 同时暂停该目标 Mock。',
  boundary:
    '手动浏览器 + HTTP 代理；未提供网页 UI、WS 或页面业务测试。只有经过端口的流量属于此代理目标，无 DOM page 身份。缓存/Service Worker 可能绕过代理，CORS/OPTIONS 由规则明确配置，浏览器无法观察服务端 SSR/Node 请求。重载和激活不刷新网页。',
};

const guides: Record<GuideTopic, Record<string, unknown>> = {
  overview: {
    viktor:
      '需要关联 Viktor 时，在命令面板复制 Viktor 集成提示词，粘贴到宿主 Agent。每个会话全文加载 .harness/memory/integrations.md，其中包含完整流程。将启动入口、集成文档和调试记忆纳入版本管理，避免依赖本机手册。',
    browserRuntime: {
      tests:
        'Test Case v2 复用 setup/action、临时状态 Mock 与 HTTP/WS/UI 断言。run_test 传准确 Page target。源时钟基线排除 setup/旧在途/其他页面；HTTP 可检查 ruleId、原始请求、响应并提取 orderId，再关联 WS/UI。get_test_run 返回目标、指纹、证据和清理；只有 passed 才通过。cleanupPending 时 cancel_test_run 重试清理，不重跑 UI。',
      websocket:
        'Page 创建时安装 WS 路由，只采集接入后消息；vite-hmr 子协议和常见开发端点排除。复用 Scene wsRules、get_ws_connections/get_ws_messages、send_ws_message/inject_ws_message；get_browser_ws_message 读取原始/有效正文。准确 connectionId 与 Context/Page 关联，禁止 URL 歧义猜测。二进制/超过256KiB只直通；关闭采集同时暂停 Mock。发送仅 submitted，需页面/服务端确认。',
      tls: '默认正常校验 TLS。macOS 首个 create_browser_context 可显式提供 trustedCertificates:[PEM CA]，仅当前 Worker 的临时 Chromium Profile 信任，不改系统或用户配置；状态返回指纹，Worker 启动后不能改变信任。未信任 WSS 必须失败。',
      ui: 'Web UI 必须固定 target:{runtimeId,generation,pageId}。get_interactive_elements 发现主文档可见控件，临时 selector 仅用于同一 Page 的 tap、enter_text、scroll。稳定定位使用 selector:{source:"web",testId:"submit"} 或 {source:"web",role:"button",name:"Submit"}，可加 frame:{testId:"checkout-frame"}；真实输入，不 force，不直接业务回调。get_ui_snapshot 返回有界 DOM。wait_for_widget 失败返回最后观测。scroll 仅选定区域。press_key 为浏览器键盘；hide_keyboard/设备手势不支持。',
      screenshot:
        'take_screenshot({sessionId,target,source:"web",mode:"screen"或"full_page"}) 返回 PNG。每边最多16384像素，总计3200万像素/12MiB。Web full_page 与 Flutter long 含义不同；仅截图不导航、不切 Mock。',
      actions:
        'Scene v2 targets 保存 Web selector，actions 继续 tap/enter_text/wait_for_widget/scroll 与跨 Scene call。run_scene_action 显式传 Page target，backend 省略或 auto。整条预检拒绝设备步骤，执行逐步重新定位，同 Context 共用锁；secret 跨 call 脱敏；completed 不是业务 passed。',
      preparation:
        'get_browser_status 只读；prepare_browser 显式安装私有锁定 Playwright/Chromium，可取消和重试。create_browser_context 才启动独立 Worker；不附着日常 Profile。',
      identity:
        'list_browser_pages 列 Context 和 Page，网络 target:{runtimeId,generation}，导航还需 pageId；失效/歧义拒绝，不按焦点选页。',
      network:
        '先 activate_scene，再 open_browser_page 导航；显式页面首次导航前拦截就绪，弹窗仅覆盖接入后流量。direct 后端不叠加代理 Mock。Service Workers block，CDP 显式关闭 HTTP cache；上传/二进制/流式/超限只直通并记录限制，不编辑。保留真实 OPTIONS/CORS/TLS 检查，无 SSR 请求覆盖。',
      failure:
        'Context 锁隔离；取消或超时结果未确认时先查询，不重放。Worker 崩溃只作废浏览器身份，Flutter 继续；显式关闭 Context/重建，重连与激活不刷新页面。',
    },
    webProxy: webProxyGuide,
    localBrowserMock: localBrowserMockGuide,
    runtimeTargets: runtimeTargetGuide,
    sceneStorage: sceneStorageGuide,
    title: '什么时候使用 Flutter Pilot MCP',
    capabilityRoutes,
    monkeyTesting: monkeyRunSteps,
    agentAdapters: {
      sync: '项目和全局适配共用本机桥接。安装脚本、受信任的本地插件激活及 MCP 开启、检查或适配时会校验并同步随包版本，不改客户端配置。已有进程需重连；如 list_sessions 返回 versionMismatchCount，请更新并重载对应 IDE 窗口，再重连 MCP。',
      clients: ['Claude Code CLI', 'Codex CLI', 'Codex App', 'Cursor'],
      entry: '工作台 MCP → Agent 适配，选择当前项目或全局，再点击目标客户端的一键适配。',
      cursor: {
        project: '<workspace>/.cursor/mcp.json',
        global: '~/.cursor/mcp.json',
        server: 'mcpServers.flutter-pilot',
        transport: 'stdio',
        loading: '在 Cursor MCP 设置中确认 flutter-pilot 已启用，必要时重新连接；同名冲突需显式修复。',
      },
      verification:
        '配置写入、桥接自检与目标客户端实际握手分别报告；只读查阅不写入配置、不启动客户端或运行 App。',
    },
    promptDiscovery: {
      protocol:
        'prompts/list 查看名称和能力说明；prompts/get({name,arguments:{task?}}) 读取。task 是可选提示参数，不是工具参数。读取不执行操作，也无需 IDE 或 sessionId。',
      entrypoints: Object.entries(capabilityPromptTemplates).map(([name, template]) => ({
        name,
        description: template.description,
        topics: template.topics,
      })),
      toolPrompts:
        '每个 tools/list 工具均有同名 Prompt，包含操作步骤与实际生产 JSON Schema。capabilities 自动列出全部注册工具，新增能力会进入目录。',
      scenarios: [
        'http_mock',
        'websocket_mock',
        'flutter_ui',
        'mock_workflow',
        'monkey_testing',
        'monkey_replay',
        'monkey_issue_analysis',
      ],
    },
    scenarios: [
      '当前 Flutter App 的截图、截屏、screenshot、长截图或布局对比：优先 take_screenshot，读取 screenshot；无需先探索 Key、激活 Mock 或准备 Appium。',
      '需要查阅详细 HTTP 请求/响应、排查接口问题、清理当前目标 HTTP/WS 历史，或构造 Mock 状态时，读取 http。',
      '需要查阅当前目标所有 WS 服务端推送正文、检查双向消息、清理当前 WS 历史或模拟业务事件时，读取 ws。',
      '需要按Key快速精确定位组件并点击/输入/滚动，减少截图识别的耗时和token，或检查Key缺陷时，读取 ui。',
      '需要完成 Mock 配置 → 页面操作 → 网络与界面验证时，读取 workflow。',
      '登录、填表、下单确认等固定操作需要加速时，读取 workflow：探索一次保存 Scene 操作，后续参数化执行，无需逐步模型判断。',
      '需要沉淀业务测试时，读取 workflow.testing。Flutter 流程回归用 mock_scene，真实链路用 real_api，登录接续见 workflow.testing.connectedFlutter。Test Case 复用 Scene 操作并关联 HTTP、WS 和 UI 证据。',
      '严格 Mock 的入口由补丁生成时，查看 workflow 的 isolatedHost。只读列举无需准备副本。',
      'Flutter / Web 一句话探索使用 quick_run_monkey，只读检查用 plan_quick_monkey。在工作台顶部「Monkey 配置」维护 .flutter-pilot/monkey.json 和项目忽略名单 .flutter-pilot/monkey-ignore.json。默认 planned。规划或定向测试先展示 review 中的预算和重点，缺少用户决策时等确认再派发；可用 confirmedPlanHash 核对预检计划及显式 seed。按需传 planning.focus、deferTargets 或 ignoreTargets。运行计划见 get_monkey_run.explorationPlan。详见 overview.monkeyTesting 和 monkey_testing。',
      '工作台或侧栏一键业务测试读取 .flutter-pilot/quick-test.json 的 suites。项目只有一个套件时可省略该文件；有两个或更多套件时必须指定 suites。工作台「选择业务套件」可跨批次勾选用例，部分选择保存在 quick-test.json 的 caseFilters，未分组仅支持单条调试。独立批次仍用 run_debug_suite 显式指定套件。',
      '需要通过MCP热重载源码、热重启应用以展示不同状态和UI时，读取 workflow 的 lifecycle；无需额外终端操作入口。',
    ],
    networkInspection: {
      http: '固定当前 target，get_requests 可按 mocked 或 ruleId 筛选，再用 get_request 读原始/生效请求和响应。',
      ws: 'get_ws_messages 按 direction、outcome、ruleId 分页，get_ws_message 读原始/生效正文。history:flutter 或 history:browser 查 IDE 私有存储中的已保存消息，无需 App 或 Context 在线。',
      mock: 'get_network_status 查分域采集和应用状态，list_scenes 查已配置场景，按 files.scenes 查看 Scene 规则正文。触发前记录基线，触发后以新的 HTTP mocked/规则 ID 或 WS outcome/ruleId 核对实际命中。',
    },
    start: [
      '按 capabilityRoutes 选择当前任务的指南和工具；只查能力无需会话，已有足够指引时无需反复读取。',
      step('list_sessions'),
      '确认项目与前提后只调用任务所需能力。普通截图直接 take_screenshot；仅涉及 Mock/网络才查 get_network_status，重复业务操作才查 list_scenes/list_scene_actions。',
    ],
    files: {
      scenes: '.flutter-pilot/scenes/index.json',
      manual: '.flutter-pilot/docs/README.md',
      testIndex: '.flutter-pilot/tests/index.json',
      tests: '.flutter-pilot/tests.json',
      quickTest: '.flutter-pilot/quick-test.json',
    },
    boundaries: [
      '指南只读且不需要运行中的插件；实际运行需本机 IDE 对应项目已开启 MCP。Flutter 结构和 VM 操作需 Debug VM，原生与系统操作需设备通道。',
      '文件由编码 Agent 编辑，MCP 负责加载、开关、UI 操作与验证；不修改无关规则，不猜测会话ID或VM地址。',
      '没有可用会话时报告需在插件开启MCP；需要运行 App 且 VM 未连接时检查 capabilities.appLaunch，按任务显式 start_app 启动已保存的命名 Debug 配置。仅截图不重启、不导航、不切换 Mock；不能确认对象时先澄清。不声称未执行的运行时验证已通过。',
    ],
  },
  screenshot: {
    title: '优先使用 Flutter Pilot 截取当前 App、长图或设备整屏',
    intent:
      '用户说截图、截屏、screenshot、长截图或要求布局对比，且目标是当前 Flutter App 时，优先 take_screenshot。桌面、浏览器网页或其他对象使用对应工具；没有对象上下文时先确认目标。',
    prompt: 'app_screenshot',
    recovery: [readRecoveryGuide, debugProgressGuide],
    preparation: [
      step('list_sessions'),
      '按 workspace 和设备选择用户任务对应 sessionId，复用当前 App。source=flutter 需要 Debug VM；普通截图无需 Key、Scene、Mock 或 Appium，不需要先 get_ui_snapshot/find_widget。仅截图不自动启动、重启或导航；App 未运行时说明前提，任务明确需要启动时再按保存的命名配置 start_app。',
    ],
    examples: [
      step('take_screenshot', { ...selected, mode: 'screen', source: 'flutter' }),
      step('list_screenshot_targets', selected),
      step('take_screenshot', {
        ...selected,
        mode: 'long',
        source: 'flutter',
        targetId: '<从 list_screenshot_targets 选择的 targetId>',
      }),
      step('take_screenshot', { ...selected, mode: 'screen', source: 'device' }),
    ],
    modes: {
      screen: 'mode=screen、source=flutter 获取当前 App PNG，不传 targetId，也不需要先查滚动区域。',
      long: 'mode=long、source=flutter 前先 list_screenshot_targets。多个候选须明确选择 targetId；仅一个候选可以省略。长图会实际滚动并在结束时尝试恢复原位置，不能承诺没有页面状态影响。',
      device:
        '需要系统键盘、权限弹窗或系统 UI 时，明确 source=device、mode=screen。先 get_automation_status 检查目标设备绑定，仅缺少所需设备通道时按需准备和连接；设备不支持长图，不把 Flutter 图当作整屏系统图。',
    },
    verification:
      '成功应返回 MCP image/png 图片内容与结构化尺寸信息，向用户展示实际图片。失败按诊断报告，不用旧图、局部图或占位图冒充成功；不自动换工具、设备或启动第二次截图。单次截图无需 UI 操作或网络断言。',
    limits:
      'Flutter 长图最多32屏、30000像素高、2400万像素，MCP 图片传输上限32 MiB（含 Base64/JSON）；客户端调用超时建议至少90 秒。超限或恢复失败按真实结果说明，不能宣称完整成功；横向、反向、嵌套滚动和原生平台视图按实际支持边界报告。',
  },
  http: {
    readOnly: [
      step('get_network_status', selected),
      step('list_scenes', selected),
      step('get_requests', { ...selected, mocked: true, ruleId: 'orders-empty', limit: 10 }),
      step('get_request', { ...selected, id: '<get_requests 返回的请求 ID>' }),
      '按 files.scenes 和 Scene 清单查已配置规则，按独立的请求记录核对实际命中。排查漏 Mock 时去掉 mocked 和 ruleId 过滤。',
    ],
    webProxy: webProxyGuide,
    localBrowserMock: localBrowserMockGuide,
    runtimeTargets: runtimeTargetGuide,
    title: '编辑 .flutter-pilot/scenes/index.json：HTTP/Dio 规则',
    preparation:
      '先 get_network_status 取得 files.scenes 根清单路径，用 list_scenes 定位 Scene 目录，再按 scene.json 的 http 映射编辑单条规则。正文可用 bodyFile 引用 bodies/ 文件；exampleDocument 是 v2 自包含交换包，导入会拆分落盘。',
    exampleDocument: sceneExample,
    httpRuleFragment: httpExample,
    bodyMatchExample: {
      ...httpExample.rules[0],
      id: 'fixture-admin-login',
      name: '测试管理员登录',
      match: {
        method: 'POST',
        host: 'api.example.test',
        path: '/v1/sessions',
        bodyJson: { email: 'aaaa@example.test' },
        bodyRegex: { password: 'Demo[0-9]{3}' },
      },
      mock: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'ADMIN' }),
      },
    },
    businessScenarios: [
      '依据真实接口契约构造下单成功、下单失败、余额不足或资产信息等状态，HTTP状态与业务code分别核对，不能假设业务失败一定返回HTTP 4xx/5xx。',
      '任务需要多种状态时逐个激活目标场景、触发请求并验证，避免同一接口的多个场景规则同时命中；使用新记录和当前页面判断结果。',
    ],
    fields: {
      id: '非空且唯一，更新原规则时保留ID。',
      name: '可读规则名。',
      enabled: '规则开关。示例默认false；需要执行此场景时将目标规则设true，再保存和重载。',
      priority: '安全整数，较大者优先，每阶段首条匹配规则执行；避免依赖相同优先级的顺序。',
      match:
        'method/host/path/query/headers/bodyJson/bodyRegex 均可选，组合条件同时满足；按原始请求匹配。method建议大写，host不带协议，path不带query，支持路径glob；不要用空match无意拦截所有请求。',
      bodyJson:
        '非空 JSON 对象。对原始请求体的顶层字段按值和类型完全匹配，忽略未指定的顶层字段。例如匹配测试账号 {"email":"admin@example.test","password":"demo-only"}。',
      bodyRegex:
        '非空 JSON 对象，值是正则字符串。字段必须是字符串，整个值必须匹配。可与 bodyJson 合用。两者都要求完整可读的 JSON 对象正文和 JSON Content-Type。无效正则保存失败。',
      dynamic:
        '托管 Chromium loopback 场景可用 dynamic:{store,expression,library?,initial?}。JSONata 读取 request、state、now、startedAt，返回 {status,body,state?} 或 {status,text,state?}。支持同场景 bodies/ 下的 expressionFile/libraryFile/initialFile。规则命中仍沿用 match。按 Context 隔离，Flutter Dio 和 HTTP 代理不支持。',
      mock: '直接返回响应，status为200..599，headers为字符串字典，body必须是字符串；JSON正文先序列化，不可直接放对象。',
      request: '可修改method/url/headers/query/body；headers和query以null删除项，正文为字符串。',
      response: '可修改status/headers/body；正文为字符串。',
      redirect:
        '格式为 {url:"/path"} 或 {url:"https://..."}。/path保留原站点和查询参数，带?时替换查询参数；完整URL替换整个地址。真实发送并保留方法、正文及Authorization/Cookie等请求头，Host随目标更新；不是HTTP301/302，不能与mock同时存在。',
      breakpoint: 'VM模式不支持人工断点；不要用它构建MCP的VM操作流程。',
    },
    variants: {
      request: {
        request: { headers: { 'x-test-scenario': 'empty', 'x-obsolete': null }, query: { page: '1' } },
      },
      response: {
        response: {
          status: 503,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ error: 'test-unavailable' }),
        },
      },
      redirect: { redirect: { url: 'https://staging.example.test/v1/orders' } },
    },
    workflow: [
      '先list_scenes确认目标场景，读取现有文件，在该场景按ID增量修改或追加规则；核对匹配范围、priority和enabled后保存。',
      step('reload_rules', selected),
      '确认loaded和status.scene.runtime.http；pending时尚未实际应用。校验失败时修文件，插件保留上一份有效规则。',
      step('set_capture_enabled', { ...selected, domain: 'http', enabled: true }),
      step('activate_scene', { ...selected, sceneId: '<从 list_scenes 选择的场景ID>' }),
      'get_network_status检查 attachedDioInstances、coverageMessage 和 warnings；runtimeApplied 只证明已接入现有客户端，不保证惰性创建客户端的首请求。需要无人介入的 Mock 流程时，在 App 启动阶段创建流程所需 Dio，再 reload_rules 同步；按 UI Key 触发请求并验证本轮记录，不重放未知业务请求。',
      '需要从应用入口重新构造场景时，按workflow.lifecycle调用hot_restart；它不会读取规则文件。检查返回的network和本次新请求，启动首请求可能早于重新注入，必要时待接入后按Key再次触发请求。',
      step('get_requests', { ...selected, path: '/v1/orders', limit: 10 }),
      step('get_request', { ...selected, id: '<新产生记录ID>' }),
      '核对新记录的mocked、requestRuleId/responseRuleId、response.status/body和页面结果。避免把历史旧记录当本次结果。',
      '登录还会触发目录、资产账号、地址和后台初始化读取；检查这些新记录，漏 Mock 的无效测试 token 可能引发真实 401、刷新循环和 429。补齐已确认的读取契约；有意模拟 503 退避须记录范围，不能算作该业务成功。',
    ],
    limitations:
      'Debug/JIT、兼容Dio实例；新实例扫描前首请求可能未拦截，上传/流/二进制正文有编辑限制。规则需启用且所属场景激活；实际应用仍需运行时接入。',
  },
  ws: {
    runtimeTargets: runtimeTargetGuide,
    title: '业务 WebSocket 规则、模拟推送与真实连接发送',
    localHistory: {
      storage:
        'Flutter WS 与 IDE 托管 Chromium WS 分别保存在 IDE 私有 SQLite，按项目和工作区隔离。只保留开启采集后的消息，正文受大小、保留天数和条数约束。浏览器归档还限制为 32 MiB 的消息记录内容。',
      discovery:
        'list_sessions 选择项目。Flutter 历史省略 target，读取项目的 Flutter 记录；浏览器历史可按 runtimeId/generation 筛选旧 Context，也可以先省略 target 发现。读取需要 IDE MCP 服务可用，无需 App 或 Context 在线。',
      examples: [
        step('get_ws_connections', { ...selected, history: 'browser', limit: 20 }),
        step('get_ws_messages', { ...selected, history: 'flutter', direction: 'inbound', limit: 10 }),
        step('get_ws_messages', {
          ...selected,
          history: 'browser',
          outcome: 'replaced',
          ruleId: 'orders-status',
          limit: 10,
        }),
        step('get_ws_message', { ...selected, history: 'browser', id: '<get_ws_messages 返回的消息 ID>' }),
        step('clear_network_history', {
          ...selected,
          history: 'browser',
          target: { runtimeId: '<历史 Context ID>', generation: 1 },
          domain: 'ws',
          confirm: true,
        }),
      ],
      verification:
        'original 是原始消息，effective 是实际转发或投递的内容；dropped 无 effective，synthetic 是注入。使用 ruleId 检查规则，truncated 为 true 时检查已保存片段。仅查历史无需修改任何运行状态。',
    },
    preparation:
      '先 get_network_status 取得 files.scenes 根清单路径，再按目标 Scene 的 scene.json/ws 映射编辑单条业务 WS 规则。action.textFile 可引用 bodies/ 文件，与 text 互斥；exampleDocument 是 v2 自包含交换包。',
    exampleDocument: sceneExample,
    wsRuleFragment: wsExample,
    fields: {
      common:
        'id唯一、name非空、enabled布尔值、priority安全整数且较大优先；需要执行示例时把enabled从false改true。',
      'match.url':
        '持久规则使用ws://或wss://的URL，支持*和?通配；单独的*会匹配所有已知URL，建议使用明确业务URL缩小范围。只对可明确关联URL的连接命中，未知URL不能猜测或强制匹配。',
      'match.direction': 'inbound表示服务端到App，outbound表示App到服务端，可省略表示两向。',
      'match.contains': '文本子串匹配，不是正则表达式；可省略。',
      action:
        '整条替换使用 {type:"replace",text:"..."}，text必须是字符串，JSON需序列化；丢弃使用 {type:"drop"}。',
      temporary:
        'connectionId规则是当前激活场景内的内存临时规则，切换场景或连接失效时清除，不写入scenes/ 目录；本MCP不提供临时规则CRUD。',
    },
    variants: { drop: { action: { type: 'drop' } } },
    workflow: [
      '增量编辑并保存规则文件，不覆盖已有无关规则。',
      step('reload_rules', selected),
      step('set_capture_enabled', { ...selected, domain: 'ws', enabled: true }),
      step('get_ws_connections', selected),
      '检查目标连接的URL、capture和status；URL未知或未接入时说明限制。',
      step('activate_scene', { ...selected, sceneId: '<从 list_scenes 选择的场景ID>' }),
      '按Key操作App或等待任务要求的业务事件；需要主动消息时按manualMessages选择注入App或真实发送。Test Case 可在本轮指定 HTTP 断言成功后注入关联事件，见 workflow.testing；不提供通用定时消息或自动应答。',
      step('get_ws_messages', {
        ...selected,
        connectionId: '<目标连接ID>',
        direction: 'inbound',
        includeBodies: true,
        limit: 10,
      }),
      '核对新消息的original/effective、outcome（original/replaced/dropped/synthetic）、ruleId和UI变化。二进制只读；采集开始前的消息无法补抓。',
    ],
    switches:
      '激活场景统一开启必要采集和Mock；关闭采集暂停该域Mock，重新开启恢复。持久激活场景在VM重连和IDE重开后自动恢复。',
    manualMessages: {
      preparation:
        '先开启WS采集，通过get_ws_connections选择在线、capture=attached的准确连接；不新建连接。先记录消息ID或时间基线，连接重建后重新选择。',
      payload:
        'text与topic/data二选一；topic/data序列化为JSON对象{topic,data}，data可为任意JSON值。实际协议有其他信封字段、数组或Socket.IO帧时，用text传入完整文本，不能猜测业务协议。正文受运行时UTF-8字节上限限制。',
      inject: step('inject_ws_message', {
        ...selected,
        connectionId: '<目标连接ID>',
        topic: 'assets.updated',
        data: { balance: '100.00' },
      }),
      injectMeaning:
        '向App当前连接的接收链路注入模拟服务端消息，便于测试资产更新、订单状态变化等业务状态；不会把该消息发送给服务端。',
      send: step('send_ws_message', {
        ...selected,
        connectionId: '<目标连接ID>',
        text: '{"topic":"orders.subscribe","data":{"orderId":"example"}}',
      }),
      sendMeaning:
        '通过App已有真实WS连接发往服务端，经过当前outbound规则，可能被替换或丢弃。工具成功不等于服务端收到或业务成功；检查消息outcome、effective、ruleId和业务响应。',
      verification:
        '调用get_ws_connections查看连接；若需目标下全部服务端推送，调用get_ws_messages时省略connectionId，设置direction=inbound、includeBodies=true，按total/limit/offset遍历所有页面，读取original/effective正文及truncated标记；单页结果过大时减小limit继续分页，再核对页面变化；超时、取消或断线后先查询结果，不自动重试发送或注入，避免重复业务事件。',
    },
  },
  ui: {
    ...automationGuide(),
    recovery: [readRecoveryGuide, debugProgressGuide],
    instantPosition: instantPositionGuide,
    screenshots:
      '仅截图直接按 screenshot 指南 / app_screenshot Prompt 调用 take_screenshot，无需先查 Key、Scene 或网络；普通 Flutter App 截图无需 Appium，系统 UI 截图才需要设备通道。',
    waitDiagnostics: {
      tools: ['wait_for_widget', 'get_scene_action_run', 'get_test_run'],
      locations:
        '直接等待失败读取 diagnostics；Scene 操作读取 failure.diagnostics 或 steps[].failure.diagnostics；Test Case 的前置和主操作读取 steps[].failure.diagnostics。',
      fields: ['selector', 'condition', 'timeoutMs', 'attempts', 'lastObservation'],
      interpretation:
        'lastObservation.present:false 表示当前已挂载界面未找到目标，先检查起始页、懒加载与 Key；present:true 时核对 visible/enabled/actionable/textMatches。等待 absent 时目标仍存在也会超时；歧义等定位错误会直接返回，不统一重试。',
      next: '优先按失败步骤与最后观测查必要的页面、键盘或源码；不要盲目加长等待，不绕过禁用或遮挡，不自动重放登录、提交或整个操作。',
    },
    reusableActions:
      '先 list_scenes / list_scene_actions 复用已有操作。仅缺少操作、定位失效或结果异常时探索当前界面，再用真实稳定 Key 编写 Scene 操作；后续 run_scene_action 由插件完成每步定位、动作和等待，无需 Agent 每步 find_widget 或整页快照。保存临时 ref、坐标或跨界面缓存控件对象均不支持。格式与执行见 workflow 指南。',
  },
  workflow: {
    monkeyTesting: { run: monkeyRunSteps, analysis: monkeyAnalysisSteps, replay: monkeyReplaySteps },
    runtimeTargets: runtimeTargetGuide,
    title: '按需主动调用：规则文件 → UI 操作 → 网络与页面验证',
    quickRun: {
      title: '已有场景的最短执行路径',
      discover: [
        step('list_sessions'),
        '确认项目与设备，复用已连接的 App；未运行时按 lifecycle.launch 启动已保存配置。TIMEOUT 先查询会话，不重复启动。',
        step('list_scenes', selected),
        step('list_scene_actions', { ...selected, sceneId: '<操作来源 Scene ID>' }),
        '按操作说明确认起始页、账号和参数；已有操作不逐步重新探索。缺少定义或定位失效时才进入 reusable.authoring。',
      ],
      prepare: [
        step('get_network_status', selected),
        '需要修改定义时仅增量编辑 files.scenes，然后 reload_rules；需要 Mock 时激活目标业务 Scene。确认本次所需域及 HTTP attachedDioInstances，不强制等待无关 WS；纯操作可无 Mock。',
        step('get_requests', { ...selected, limit: 10 }),
        '保存请求 ID 或时间基线；涉及 WS 时另存对应连接和消息基线。公共操作的来源与当前 Mock 分别记录。',
      ],
      execute: [
        step('run_scene_action', {
          ...selected,
          sceneId: '<操作来源 Scene ID>',
          actionId: '<已确认的操作 ID>',
          inputs: {},
          backend: 'flutter',
        }),
        step('get_scene_action_run', { ...selected, runId: '<run_scene_action返回的runId>' }),
        '保存 runId 并查询到终态；运行中不插入点击或修改环境。需要停止时 cancel_scene_action_run，再确认终态与资源释放。',
      ],
      verify: [
        step('get_requests', { ...selected, limit: 20 }),
        '按基线筛选新记录并按需 get_request；用 wait_for_widget 或 find_widget 独立确认最终页面和业务结果。检查初始化漏 Mock、401/刷新循环和有意退避，报告未覆盖范围。',
      ],
    },
    reusable: {
      storage: sceneStorageGuide,
      title: 'Agent 探索一次，保存 Scene 操作，插件确定性执行',
      files: { scenes: '.flutter-pilot/scenes/index.json' },
      exampleDocument: savedScenesExample,
      fields: {
        document:
          '交换包严格 JSON：{version:2,scenes:[{id,name,httpRules:[],wsRules:[],targets?,actions?}]}，正文内联；持久化使用 scenes/index.json 与独立资源。action 含 id/name/description?/inputs?/steps。支持纯 Mock、纯操作及 targets-only，没有自动执行字段。',
        inputs:
          '输入定义为 {参数名:{required?:boolean,default?:string,secret?:boolean}}；运行 inputs 为字符串字典。模板仅支持 ${inputs.name}，可用于 text、选择器字符串及子流程参数，不执行表达式。',
        targets:
          '目标名称到稳定组合 Selector 的字典，如 {priceInput:{source:"flutter",key:"order.price"},confirm:{key:"confirm",ancestor:{key:"dialog"}}}；steps[].target 引用字典名称，编译后自动按真实 Key 精确匹配当前挂载控件，无需额外 find_widget。每步重新定位，重复、禁用或遮挡不绕过。每个操作只绑定实际使用的 targets，互不要求对方输入。原生目标可显式 source=device。禁用 ref 与 point。示例 Key 必须替换为源码中已验证的真实 Key。',
        steps:
          '每步必须有唯一 id 和 type。type 仅允许 tap、enter_text、hide_keyboard、wait_for_widget、scroll、navigate、call；需要控件的步骤通过 target 引用 targets 中的名称。hide_keyboard 不需要 target，沿用运行输入通道，用于输入后显式收起键盘再等待并点击按钮。显式 source:flutter 的 tap、enter_text、scroll 在操作前通过 endOfFrame 连续检查目标位置、尺寸和可交互状态，异步业务结果用 wait_for_widget 等待具体状态。',
        tap: '{id,type:"tap",target,timeoutMs?}；点击一次，不自动重试。',
        enter_text:
          '{id,type:"enter_text",target,text,timeoutMs?}；text 可为 ${inputs.price}，替换输入内容。',
        wait_for_widget:
          '{id,type:"wait_for_widget",target,state?,text?,timeoutMs?}；state 为 present/absent/visible/enabled/actionable/text_equals/text_contains/text_changed，文字条件必须有 text。',
        scroll:
          '{id,type:"scroll",target,offset?,pageIndex?,untilTarget?,direction?,distance?,durationMs?,maxSteps?,timeoutMs?}；target 为容器，untilTarget 为同一 targets 中的滚动查找目标。' +
          instantPositionGuide,
        call: '{id,type:"call",sceneId?,actionId,inputs?}；省略 sceneId 引用同 Scene。跨 Scene 仅复用操作，不切换 Mock；inputs 显式映射参数，如 {price:"${inputs.price}"}，预检引用、参数、循环和展开限额。',
        limits:
          'Scene 单资源最多16 MiB，每操作最多500步；无全库1000 Scene / 5000步骤限制；嵌套最多16层，一次展开最多1000动作。timeoutMs 为100..30000，maxSteps 为1..30。',
      },
      concepts: {
        scene: '统一保存可选 HTTP/WS Mock、共享 targets 和多个命名 actions。激活只应用 Mock，绝不执行操作。',
        action:
          '参数化的输入、收起键盘、点击、等待、滚动和子操作。显式启动，失败停止；来源 Scene 与当前 Mock 可以不同，运行记录保存实际 mockSceneId。',
        testCase:
          '独立组合 Mock Scene、Scene action、网络关联和业务断言；操作的 completed 只说明操作完成，不是测试 passed。使用 run_test 与本轮关联断言判断业务结果。',
      },
      authoring: [
        '先 get_network_status 获取 files.scenes；list_scenes 读取概要，list_scene_actions(sceneId) 查询操作和参数。用 Agent 文件工具增量维护 scenes/ 目录。停止读取或创建 workflows.json，不迁移或删除用户旧文件。',
        '已有操作满足需求时直接复用；仅缺少操作或定义失效时在目标 App 探索并验证。优先真实稳定 Widget Key，缺 Key 时在任务授权范围补源码并 hot_reload 复验；无源码可改时再显式选择稳定语义或祖先，不使用未验证的示例 Key。',
        'exampleDocument 是 version:2 自包含交换包，导入后拆为目录资源；手工编写按 storage 中的清单保存；共享 targets 在 Scene 上，actions 含 id/name、可选 description/inputs 和 steps。输入值均为字符串，price/quantity 不转换为浮点数；可复用子流程。示例名称和 Key 仅为格式演示，需先确认实际控件。',
        '把跨业务状态通用的登录、填表和导航保存为scenes/ 目录中的纯操作 Scene；业务入口用 call 和显式 inputs 复用，避免复制步骤。description 写明起始页面、账号要求和预期终点，秘密输入标记 secret。输入后需点按钮时，按实际遮挡加入 hide_keyboard；它确认稳定收起后继续。归档说明只索引 sceneId/actionId、参数和验证范围，不增加第二份动作配置。',
        '保存后 reload_rules 校验并更新已加载 Scene 快照。run_scene_action 使用该快照完整预检引用、输入及展开步骤；文件中途编辑不会改变本轮。激活、reload、重连和 IDE 恢复都不执行操作。',
      ],
      execution: [
        step('list_scene_actions', { ...selected, sceneId: 'common_operations' }),
        '选择流程并核对起始页面与登录账号，记录触发前的网络基线；需要 Mock 时独立准备业务 Scene，检查相关域及所需 Dio 接入，不等待无关域。运行器只执行所选步骤，不隐式切换场景或添加登录。',
        step('run_scene_action', {
          ...selected,
          sceneId: 'common_operations',
          actionId: 'submit_order',
          inputs: { price: '100.00', quantity: '2' },
        }),
        '保存返回的 runId；后台执行不会因该 MCP 调用结束而取消。运行中独占 UI 操作并锁定环境修改，使用查询和取消工具管理，不能插入点击或重启。',
        step('get_scene_action_run', { ...selected, runId: '<run_scene_action返回的runId>' }),
        '查询到终态后独立检查最终 UI 和基线后的新请求，报告实际步骤、耗时及当前 Mock。completed 不替代订单参数、HTTP/WS 命中及业务断言；检查登录后初始化请求，按需补齐漏 Mock，明确有意 503 退避及启动首请求窗口。',
        '等待失败时读取 failure.diagnostics：selector 是本轮实际目标，condition/timeoutMs 是等待要求，attempts/lastObservation 是观测结果。NOT_FOUND 表示未找到，FOUND 表示已找到但状态未满足。先核对当前页面和登录前提；401 时检查实际 Mock 命中，不自动重跑。旧记录无诊断时不根据后来修改的配置补造运行证据。',
      ],
      cancellation: {
        call: step('cancel_scene_action_run', { ...selected, runId: '<run_scene_action返回的runId>' }),
        meaning:
          '取消后等待当前动作结束并释放资源；已经发生的订单或登录不回滚。结果 uncertain 时先检查界面与新网络记录，不自动重试 confirm、下单或整个流程。',
      },
      boundaries: [
        '只允许已保存的线性步骤和子流程，不接收任意脚本、坐标或临时 ref；持久化稳定选择器，执行时重新定位。',
        '首版单设备串行；每步沿用原子动作的命中、窗口和设备防护。运行有界记录保留在当前插件会话，IDE 重开不恢复运行或自动重跑。',
        'Scene 操作自身不执行网络断言或注入事件；需要这些能力时引用同一流程建立 Test Case，见 testing。手动录制器、复杂分支语言与 CI 启动/数据隔离仍不提供。',
      ],
    },
    testing: {
      title: '复用 Scene 操作的 Test Case 与本轮关联断言',
      connectedFlutter: {
        mode: '宿主在用例中选择 mode。日常流程和逻辑回归默认 mock_scene，省略顶层 sceneId 可沿用已激活的 Mock。上线前验证真实链路显式选 real_api，环境和账号由宿主管理。',
        realApi:
          '复用已连接的 Flutter App 和 action.sceneId，暂停插件 HTTP 和 WS Mock，结束恢复。去掉顶层 sceneId、mock、注入事件、runtime 步骤和规则命中断言。核对本轮 HTTP mocked:false、WS outcome:original 和最终 UI。真实写入不会回滚。',
        examples: [
          '.flutter-pilot/docs/example/tests/cases/help_mocked.json',
          '.flutter-pilot/docs/example/help-real.json',
        ],
        batch:
          '工作台或侧栏业务测试只选 real_api 组成的套件，保持 VM 连接，串行执行，失败即停。独立 CLI 批次和 run_debug_suite 不支持 real_api 或人工登录等待。',
        login:
          'requiresLogin:true 在 setup 前暂停。用 run_test 返回的 runId 或 list_tests.activeRunId 查询 get_test_run。run.status 为 running 且 run.waitingForLogin 为 true 时，等用户登录并点击继续，或收到明确确认后用原 sessionId 和 runId 调用一次 resume_test_run。取消用 cancel_test_run，不重放。',
        resume: step('resume_test_run', { ...selected, runId: '<get_test_run返回的等待中runId>' }),
      },
      independentFlutterRuntime:
        'vm_mock 须显式配置 after_attach，启动可能访问真实网络；套件 loginProfile 按需登录与宿主 fixture 互斥，均禁止例内重启。Web 套件使用 runtime=web 和本地 webUrl，托管 Chromium 在首次导航前应用 Mock，逐例创建独立 Context。Flutter 独立批次默认严格 Mock 并验证宿主启动屏障。显式 offline_ui 可以直接运行普通 Debug 入口，自动捕获 VM。严格 Mock 套件 betweenCases=reuse 需要宿主 residentReuse 和 isolation 中的恢复、只读起点校验，例内显式刷新并核对本轮命中。ui_reset 使用 Scene 恢复动作和只读起点验证，host_reset 使用经宿主声明的同 isolate 清理能力。批次索引提供摘要，完整证据见逐例报告。run_debug_suite 的 suiteIds 以显式顺序合批。MCP 独立批次默认在可恢复错误且清理完成后继续下一例，保留失败记录；崩溃、取消、结果未确认或清理失败时停止。可传 continueOnError:false 关闭环境错误后继续。',
      independentFlutter:
        'list_tests 和 list_debug_tests 支持 offset 和 limit（1–200），返回 totalTests，独立批次列表还返回 totalSuites。CLI list 可用 --offset 和 --limit。关闭 IDE 使用 pilot-debug list/run/center。iOS 批次只复用唯一已启动的 Flutter Pilot Test，省略设备时自动选择其 UDID。在线 MCP 用 list_debug_tests → run_debug_suite → get_debug_batch，cancel_debug_batch 请求取消。已有运行目标使用 run_test。',
      isolatedHost:
        'strict_mock 的 launch.isolatedHost.include 列出 Git 工作树顶层文件或目录，patches 按序声明 .flutter-pilot 下的补丁文件名 file，可用 suites 限定套件。list_debug_tests 不生成入口。一键测试和 run_debug_suite 每批在临时副本应用补丁、检查 entry 并从 flutterRoot 执行 flutter pub get --offline。准备失败时查看报告，不改用普通入口。示例见 .flutter-pilot/docs/example/isolated-launch.json。',
      independentFlutterLaunch:
        'Monorepo 在项目根保留 .flutter-pilot 目录；目录库的 tests/index.json 在 launch 中配置启动项，旧版为 suites.json 顶层。可用 flutterRoot 选子包、entry 选子包内 Debug 入口，另可设置 flavor、非秘密 dartDefines 和 startupTimeoutMs；项目与套件级 commonScenes 共同冻结，network.wsReplyRules 引用需要原连接应答的 outbound replace 规则。',
      files: {
        manual: '.flutter-pilot/docs/README.md',
        testIndex: '.flutter-pilot/tests/index.json',
        tests: '.flutter-pilot/tests.json',
        scenes: '.flutter-pilot/scenes/index.json',
        quickTest: '.flutter-pilot/quick-test.json',
      },
      exampleDocument: testExample,
      authoring: [
        '首次编写参考宿主 .flutter-pilot/docs/README.md。手册和 example/ 按随包版本直接覆盖并由 Git 忽略，正式用例按 files.tests 定位。save_test 接收单条 definition，新增省略 revision，更新传 list_tests 返回的该用例 revision。CLI 使用 save-test --project DIR --file FILE，可选 --revision HASH。先 list_tests 获取 files.tests 准确路径，list_scene_actions(sceneId) 确认 actionId。目录库按 tests/index.json 的 cases 和 suites 映射编辑单个文件。工作台自动迁移失败时，按提示修复引用，先 migrate-tests --mode preview 再 --mode apply。旧文件增量保存严格 JSON {version:2,tests:[...]} 或 {version:3,tests:[...]}；有序 await 及 .dispatch/.passed 检查点、请求次数、同一快照组合 UI 只属于 v3。缺文件返回空列表，读取不创建文件，保存后无需 reload_rules。',
        '用例包含 id/name/action:{sceneId,actionId}、字符串 inputs、可选 setup 子流程、sceneId 或 mock、timeoutMs、expect 和 events。每次运行校验文件并冻结定义；示例协议、URL 和 Key 为占位，必须替换为实际已验证内容。',
        'setup 显式准备登录和页面，每项 {action:{sceneId,actionId},inputs?}，登录流程必须核对账号。主流程应只提交操作，不绑定成功结果；成功、拒绝和确认取消使用各自断言。',
      ],
      fields: {
        action:
          'action:{sceneId,actionId} 指定操作来源；mock_scene 模式下外层 sceneId 选择测试 Mock，省略沿用当前激活场景。setup 使用相同引用和显式 inputs 映射。工作台迁移 version:1 时，workflowId 须唯一匹配健康 Scene action，主操作和 setup 均须核对。',
        inputs:
          '测试 inputs 为主流程字符串参数，run_test.inputs 可覆盖；金额和数量不转浮点数。模板仅支持 ${inputs.name}、${run.id} 和已提取的 ${vars.name}，不执行表达式。Mock 和 JSON 事件模板先解析 JSON、按字符串值绑定再序列化，避免参数引号破坏协议。',
        http: 'expect.http:[{id,match:{method?,host?,path?},requestJson?,responseJson?,status?,mocked?,extract?,timeoutMs?}]。match 至少有一个条件；JSON 断言字典以 JSON Pointer 为键，指向请求/响应正文。requestJson 检查 App 原始提交；extract 例如 {orderId:"/response/body/data/orderId"}。',
        ws: 'expect.ws:[{id,url?,direction?,json?,contains?,outcome?,timeoutMs?}]。至少设置 URL、JSON 或文字条件；json 使用有效消息 JSON Pointer，outcome 为 original/replaced/dropped/synthetic。以 ${vars.orderId} 关联当前订单，真实事件不能用 synthetic 注入替代。',
        ui: 'expect.ui:[{id,selector,state,text?,timeoutMs?,stableForMs?}]。使用稳定选择器，state 为 present/absent/visible/enabled/actionable/text_equals/text_contains；文字条件需要 text。订单行用 orderId 祖先范围，分别核对价格、数量和 pending。',
        events:
          'events:[{id,after,url,text,outboundContains?}]。after 引用本例 HTTP 或 UI 断言 id；该断言验证成功并提取变量后，才向唯一准确的在线 WS 连接注入 JSON text 一次。同 URL 多连接时，普通 VM 可用 outboundContains 匹配本轮完整 outbound 原文；URL 已知须一致，握手未关联时仍可按该原文选定，投递成功后把事件 URL 记到该连接供断言匹配。它证明 App 处理模拟事件，不能证明真实服务端会推送。',
        mock: 'mock:{initialState,states:[{id,httpRules:[...]}]}；只支持直接 HTTP Mock，规则可有 nextState 指向其他状态。运行生成唯一场景标识，初始状态独立；命中下单规则后在返回响应前转换状态，避免立即 GET 读到旧列表。',
      },
      execution: [
        step('list_tests', selected),
        step('run_test', {
          ...selected,
          testId: '<已确认的测试ID>',
          inputs: { price: '100.00', quantity: '2' },
        }),
        '保存 runId，运行器独占 UI 并建立主流程触发前的网络基线；仅本轮新请求/消息参与断言，响应 orderId 继续关联 WS 和同一订单行，避免旧 pending 假通过。',
        step('get_test_run', { ...selected, runId: '<run_test返回的runId>' }),
        '若 run.waitingForLogin 为 true，按 connectedFlutter.login 继续原运行。',
        '只有 passed 表示全部操作和断言通过。失败需报告 HTTP/WS/UI 证据、失败断言或环境错误及清理状态；流程 completed 或事件已提交均不能单独作为通过证据。',
      ],
      cancellation: {
        call: step('cancel_test_run', { ...selected, runId: '<run_test返回的runId>' }),
        meaning:
          '取消、断线或确认超时停止后续动作，保留结果未确认的证据，不自动重试提交或事件；等待终态和资源释放。自身临时 Scene/Mock 结束恢复，已经发生的登录、真实订单或事件不能回滚，页面默认保留供调试。',
      },
      boundaries: [
        '默认使用当前已运行的 Debug App，单设备串行；不启动 App、不清用户数据、不自动登录或创建真实测试账号。Scene 激活和重连不会自动运行测试。',
        '工作台和侧栏的一键业务测试读取 .flutter-pilot/quick-test.json 的 suites。项目只有一个套件时可省略该文件；有两个或更多套件时必须指定 suites，否则提示请在该文件的 suites 数组中指定业务套件。functional 配置功能验证套件。工作台「选择业务套件」可跨批次勾选用例，部分选择保存在 quick-test.json 的 caseFilters，未分组仅支持单条调试。独立批次仍用 run_debug_suite 显式指定套件。',
        '全 Mock 测试证明客户端集成行为；使用真实后端与真实推送才覆盖相应前后端链路。需要真实推送时省略 events，等待真实 WS 并断言对应 outcome。',
        '失败时不临场改选择器继续沿用结论。运行记录有界保留在当前会话，IDE 重开不恢复；手动录制、复杂分支与 CI 环境隔离留待后续。',
      ],
    },
    steps: [
      '当用户请求涉及API/WS Mock、Flutter UI查找与交互或Key诊断时，主动读取对应get_usage_guide主题并执行任务范围内操作。',
      '多场景任务按指定状态逐个执行：API构造成功/失败/资产数据，或WS注入/发送业务事件，再按Key操作并验证，防止上个场景的规则和页面状态污染当前结果。',
      step('list_sessions'),
      '按用户项目选择会话；多个候选无法确定时询问用户，不选择无关项目。',
      step('get_network_status', selected),
      step('list_scenes', selected),
      step('list_scene_actions', { ...selected, sceneId: '<操作来源 Scene ID>' }),
      '优先按 quickRun 复用已保存操作；只在缺少操作、选择器失效或结果异常时读取 UI 快照探索。只有需要修改配置时才用 Agent 文件工具增量编辑 files.scenes，保留其他规则；格式按 http/ws 指南核对。',
      step('reload_rules', selected),
      '检查loaded和status.scene.runtime，修复错误；使用activate_scene激活目标场景。',
      '场景需要重新执行应用入口时，按lifecycle调用hot_restart；仅修改源码且需保留页面状态时选择hot_reload。两者都通过MCP调用，无需另开终端。',
      '执行前保存请求/消息基线；已有操作显式 run_scene_action 后查询终态，无需每步 find_widget 或整页快照。首次探索时从当前快照选择真实 Key 或显式选择器，确认唯一后操作及等待。',
      '独立查询最终目标及基线后新 HTTP/WS 详情，核对规则 ID 和响应，检查后台初始化漏 Mock 或刷新循环；单纯 loaded、runtimeApplied 或 completed 不等于业务通过。',
      '需要稳定业务 Key 时可修改源码并复验；无 Key 页面可使用显式选择器。完成后报告改动、命中证据、当前开关和未验证项；按用户要求恢复临时开关或规则。',
    ],
    lifecycle: {
      launch: step('start_app', {
        ...selected,
        configurationName: '<capabilities.appLaunch.configurations 中的名称>',
        timeoutMs: 30000,
      }),
      launchMeaning:
        'App 未运行且任务需要启动时，显式选择当前工作区命名且唯一的 Dart Debug launch 配置，可选 deviceId 指定原生设备。工具仅覆盖该配置的设备字段，调用 IDE 启动并等待匹配会话的 VM，不接受任意命令或参数，不清数据、不执行 UI；已有同名会话仅在请求设备可确认且一致时复用。超时返回未确认时可能仍在编译，先查询 list_sessions/IDE，勿重复启动。pendingConfiguration 只拦截重复启动；若 IDE 未产生会话，检查控制台后由用户决定是否重载当前 IDE 窗口恢复。只启动任务确认结果即可，后续仅按任务截图、准备 Mock 或运行 Scene。',
      scope:
        'hot_reload/hot_restart只控制当前项目已连接VM准确对应的Cursor/VS Code Flutter Debug会话；无法绑定、会话结束或能力不支持时报告诊断，不操作其他会话。仅手动VM地址且无法关联IDE会话时不可用。',
      parameters:
        '均传sessionId，可选timeoutMs为100..30000毫秒，默认30000毫秒。需要应用源码变更时先保存文件。工具不编辑源码、不提供任意求值，也不会自动读取Mock规则文件。',
      reload: step('hot_reload', { ...selected, timeoutMs: 30000 }),
      reloadMeaning:
        '保留现有内存与页面状态并应用可热重载的源码变更；不重新执行main或initState，也不保证重新请求API。无法热重载的变更需由Agent判断是否按任务改用hot_restart。',
      restart: step('hot_restart', { ...selected, timeoutMs: 30000 }),
      restartMeaning:
        '重置应用内存状态并重新执行入口，页面会回到应用定义的初始状态；磁盘持久化数据不会因此自动清除。修改API Mock后，先reload_rules检查加载/同步，再activate_scene激活所需场景，记录请求/消息基线后调用hot_restart。',
      runtime:
        '连接未断时，已有采集/Mock开关维持并重新发现运行时对象；启动首请求可能早于Mock重新注入，不能保证拦截。检查返回的network及get_network_status；实际VM断线后暂时停止Mock，持久激活场景在重连后自动恢复。',
      confirmation:
        'hot_reload以当前Flutter Isolate/Group的成功重载事件确认；hot_restart确认旧Flutter Isolate消失且新Isolate就绪。无源码变化时部分运行时不发送重载事件，可能返回TIMEOUT及completed=false；先检查UI/IDE诊断，不自动重试。',
      verification:
        '工具完成只说明热重载/重启流程完成，不表示业务状态已验证。重新获取UI快照和WS连接，不复用旧UI对象或connectionId；检查本次新HTTP/WS记录的规则命中和有效正文，再按Key验证页面。超时、取消或断线后先查询当前状态，不自动重试重启。',
    },
    relatedTopics: ['http', 'ws', 'ui'],
  },
};

export function getUsageGuide(
  topic: GuideTopic = 'overview',
): Record<string, unknown> & { topic: GuideTopic; topics: typeof guideTopics } {
  return { topic, topics: guideTopics, ...guides[topic] };
}
export const guideResources = guideTopics.map((topic) => ({
  uri: `flutter-pilot://guides/${topic}`,
  name: `flutter-pilot-${topic}-guide`,
  description: String(guides[topic].title),
  mimeType: 'application/json',
}));
