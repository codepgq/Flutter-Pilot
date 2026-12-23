import { instantPositionGuide, debugProgressGuide } from '../automation/prompts';
import type { GuideTopic } from './guide';
import type { McpToolName } from './tools';

interface CapabilityRoute {
  id: string;
  title: string;
  requests: readonly string[];
  tools: readonly McpToolName[];
  prompt: string;
  topics: readonly GuideTopic[];
  workflow: string;
}

/** Task vocabulary shared by initialization, offline discovery and capability prompts. */
export const capabilityRoutes = [
  {
    id: 'flutterRouter',
    title: 'Flutter 内部路由',
    requests: ['发现路由', '页面跳转', 'GoRouter', '命名路由'],
    tools: ['get_router_info', 'list_routes', 'navigate'],
    prompt: 'navigate',
    topics: ['ui', 'workflow'],
    workflow:
      '先只读识别框架与路径，明确跳转才 navigate。遵循守卫，随后验证页面 Key 和本轮网络。重复路径需显式刷新，未确认不重放。',
  },
  {
    id: 'debugTests',
    title: '独立 Flutter Debug 测试批次',
    requests: ['独立测试', 'Flutter 批量回归', '宿主项目测试中心', '逐例热重启', '离线 UI 测试与恢复'],
    tools: ['list_debug_tests', 'run_debug_suite', 'get_debug_batch', 'cancel_debug_batch'],
    prompt: 'run_debug_suite',
    topics: ['workflow', 'overview'],
    workflow:
      'CLI、测试中心和 MCP 共用独立 runner。Web 套件按 runtime=web 和本地 webUrl 启动 Chromium，逐例隔离 Context。每批一次启动，逐例隔离，热更新由 Flutter machine protocol 确认。iOS 批次只复用唯一已启动的 Flutter Pilot Test，省略设备时自动选择其 UDID。用 get_debug_batch 查报告，取消不重放。MCP 独立批次默认在可恢复错误且清理完成后继续下一例，保留失败记录；崩溃、取消、结果未确认或清理失败时停止。工作台和侧栏的一键业务测试读取 .flutter-pilot/quick-test.json；多个套件时必须指定 suites。',
  },
  {
    id: 'browser',
    title: '托管浏览器运行时',
    requests: ['Web 项目', '浏览器 HTTP Mock', '创建浏览器', '网页导航', '网页截图', '网页操作', 'Web Scene'],
    tools: [
      'get_browser_status',
      'prepare_browser',
      'create_browser_context',
      'list_browser_pages',
      'open_browser_page',
      'navigate_browser_page',
      'reload_browser_page',
      'close_browser_page',
      'close_browser_context',
      'get_browser_ws_message',
      'list_tests',
      'run_test',
      'get_test_run',
      'cancel_test_run',
      'get_ws_connections',
      'get_ws_messages',
      'send_ws_message',
      'inject_ws_message',
      'get_interactive_elements',
      'get_ui_snapshot',
      'find_widget',
      'tap',
      'enter_text',
      'wait_for_widget',
      'scroll',
      'press_key',
      'take_screenshot',
      'list_scene_actions',
      'run_scene_action',
      'get_scene_action_run',
      'cancel_scene_action_run',
    ],
    prompt: 'create_browser_context',
    topics: ['overview', 'http'],
    workflow:
      '先查阅 overview.browserRuntime；显式准备私有依赖，再创建 Context。固定 target 和 pageId，激活 HTTP 规则后首次导航。主文档探索用 get_interactive_elements，稳定 Web selector 使用 source:web 与 testId 或 role/name，可指定 frame.testId；截图 source:web、mode:screen/full_page。已有动作继续使用 Scene v2 和 run_scene_action，保持当前 Mock；不支持设备手势和 hide_keyboard，整条运行预检拒绝。',
  },
  {
    id: 'screenshot',
    title: 'App 截图与长截图',
    requests: ['截图', '截屏', '看当前页面', '长截图', '布局对比', 'screenshot'],
    tools: ['take_screenshot', 'list_screenshot_targets'],
    prompt: 'app_screenshot',
    topics: ['screenshot'],
    workflow:
      '目标是当前 Flutter App 时，优先使用 Flutter Pilot 的 take_screenshot。普通截图 mode=screen、source=flutter；长图 mode=long，先 list_screenshot_targets 明确滚动区域。无需 Key、Scene、Mock 或 Appium。包含键盘/系统 UI 的设备整屏使用 source=device、mode=screen，需已绑定设备。' +
      debugProgressGuide,
  },
  {
    id: 'app',
    title: 'App 会话、启动与热更新',
    requests: ['启动 App', '运行应用', '热重载', '热重启', '应用源码修改', 'hot reload', 'hot restart'],
    tools: ['list_sessions', 'start_app', 'hot_reload', 'hot_restart'],
    prompt: 'start_app',
    topics: ['workflow'],
    workflow:
      '先确认项目与已有 Debug 会话并复用；App 未运行且任务需要时才按保存的命名配置 start_app。源码变更保留状态用 hot_reload，重跑入口用 hot_restart；TIMEOUT 先查已有会话，不重复启动。只启动任务到此完成，无需激活 Mock 或运行 Scene。',
  },
  {
    id: 'http',
    title: 'HTTP 请求排查与 API Mock',
    requests: ['接口报错', '查请求响应', '空数据', '接口失败', '余额不足', '资产数据', 'API Mock'],
    tools: [
      'get_network_status',
      'get_requests',
      'get_request',
      'clear_network_history',
      'reload_rules',
      'set_capture_enabled',
      'list_scenes',
      'activate_scene',
      'deactivate_scene',
    ],
    prompt: 'http_mock',
    topics: ['http'],
    workflow:
      '日常 Chrome 的本机同源 HTTP Mock 见 overview.localBrowserMock 或 http.localBrowserMock，不使用 MCP target。其他场景先从 list_sessions.runtimeTargets 选择运行目标，网络工具可传 target:{runtimeId,generation}；多连接目标必须显式选择，HTTP 查询失败不回退另一库。VM 与代理的历史、采集和 Mock 分别路由。查 HTTP 详情需先 get_requests 再 get_request；清理当前目标历史须 clear_network_history 并传 confirm:true。只查请求无需开启 Mock。需要模拟时按实际接口契约增量编辑 files.scenes，请求体条件见 http.fields.bodyJson/bodyRegex，reload_rules 后激活所需场景；检查相关 Dio 接入，以本轮新请求、规则命中与页面验证，不能从 applied 推断命中。',
  },
  {
    id: 'ws',
    title: 'WebSocket 消息与业务事件',
    requests: [
      '查 WS 消息',
      '查看所有 WS 推送正文',
      '清理当前网络历史',
      '模拟推送',
      '订单状态变化',
      '注入消息',
      '向服务端发送',
      'WebSocket Mock',
    ],
    tools: ['get_ws_connections', 'get_ws_messages', 'inject_ws_message', 'send_ws_message'],
    prompt: 'websocket_mock',
    topics: ['ws'],
    workflow:
      '从 list_sessions.runtimeTargets 选择 Flutter 目标并固定 target:{runtimeId,generation}；代理 WS 不支持，不切换 VM 重试。确认准确业务连接及 WS 采集。查阅目标下所有服务端推送时省略 connectionId、设置 direction=inbound/includeBodies:true 并按 total/limit/offset 遍历所有页，读取 original/effective；清理须调用 clear_network_history 并明确确认。inject_ws_message 向 App 注入模拟服务端消息，send_ws_message 经 App 当前真实连接向服务端发送；text 与 topic/data 二选一，仅收发无需激活场景。规则替换/丢弃按场景配置，以本轮消息和业务结果验证。',
  },
  {
    id: 'ui',
    title: 'Widget 定位、交互与 Key 诊断',
    requests: [
      '列出当前页面可交互元素',
      '找控件',
      '点击按钮',
      '滚动列表',
      '无动画定位',
      '切换 Tab',
      '拖拽',
      '缩放',
      '等待页面',
      '检查 Key',
    ],
    tools: [
      'get_interactive_elements',
      'get_ui_snapshot',
      'find_widget',
      'tap',
      'double_tap',
      'long_press',
      'drag',
      'swipe',
      'pinch',
      'rotate_gesture',
      'perform_gesture',
      'scroll',
      'wait_for_widget',
      'inspect_key_issues',
    ],
    prompt: 'flutter_ui',
    topics: ['ui'],
    workflow:
      instantPositionGuide +
      '探索当前页面用 get_interactive_elements，按 actions 和 actionable 选择，直接传返回的 selector。重复流程先复用已有 Scene action；缺少操作或定位失效时才读取结构、确认真实稳定 Key。backend=flutter 可独立使用 VM；按实际指针交互，禁用或遮挡不绕过。等待失败先读 diagnostics 的实际选择器与最后状态。',
  },
  {
    id: 'text',
    title: '文本编辑与键盘',
    requests: ['输入文字', '清空输入框', '复制粘贴', '选中文字', '收起键盘', '提交搜索'],
    tools: ['enter_text', 'edit_text', 'press_key', 'get_keyboard_state', 'hide_keyboard', 'editor_action'],
    prompt: 'enter_text',
    topics: ['ui'],
    workflow:
      '输入需唯一真实目标；追加显式 backend=flutter，设备通道不能确认末尾光标时拒绝。输入影响布局时 hide_keyboard 确认隐藏，再等待按钮可操作；中文输入不等于真实 IME 候选验收。',
  },
  {
    id: 'device',
    title: '设备、原生与系统界面',
    requests: ['权限弹窗', '系统键盘', '通知栏', '设备返回', '切换前后台', '旋转设备'],
    tools: [
      'get_automation_status',
      'setup_automation',
      'connect_device',
      'disconnect_device',
      'device_action',
    ],
    prompt: 'connect_device',
    topics: ['ui'],
    workflow:
      '原生或系统 UI 才按需检查并准备私有 Appium，明确 deviceId/appId 后连接；设备快照和截图显式 source=device。只查询状态不安装、不连接；不把设备准备作为 Flutter VM 操作的前提。',
  },
  {
    id: 'scene',
    title: '复用与归档 Scene 操作',
    requests: ['登录到主页', '自动填表', '执行已有操作', '保存可复用流程', '运行 Scene action'],
    tools: ['list_scene_actions', 'run_scene_action', 'get_scene_action_run', 'cancel_scene_action_run'],
    prompt: 'scene_action_quick_run',
    topics: ['workflow', 'ui'],
    workflow:
      'list_scenes(offset,limit,search) 分页查目录资源 → list_scene_actions 查前提和输入，run_scene_action 显式启动并查询 runId；target 自动解析真实 Key，无需每步截图/find_widget。新增归档、目录 v2 与显式迁移查 scene_action_authoring 和 overview.sceneStorage；公共 call 不切换 Mock，completed 后独立核验 UI 与本轮网络。',
  },
  {
    id: 'test',
    title: '业务测试与关联断言',
    requests: [
      '运行测试用例',
      '真实 API 测试',
      '登录后继续测试',
      '验证下单结果',
      '回归测试',
      '关联 HTTP WS UI',
      '取消测试',
    ],
    tools: ['list_tests', 'save_test', 'run_test', 'get_test_run', 'resume_test_run', 'cancel_test_run'],
    prompt: 'run_test',
    topics: ['workflow'],
    workflow:
      'list_tests 读取 tests/index.json 目录库或旧 tests.json v2/v3，save_test 按 revision 新增或更新单条用例，编写示例见宿主 .flutter-pilot/docs/README.md，宿主测试中心提供业务流程图及自动迁移诊断，复用 Scene action 和本轮 HTTP/WS/UI 断言；同 URL 多连接的普通 VM 事件可用 outboundContains 定位。Flutter 流程回归默认 mock_scene，真实链路用 real_api，按用例 mode 执行。real_api 和 requiresLogin:true 需要已连接的 Flutter App。等待人工登录时收到用户确认后用 resume_test_run 继续原运行。run_test 显式运行，get_test_run 查询证据与清理，仅 passed 表示通过。MCP 运行使用已有 Debug App；关闭 IDE 的 Flutter 批次和 runtime 步骤走 pilot-debug CLI，不自动重放。',
  },
  {
    id: 'help',
    title: '离线能力与参数查阅',
    requests: ['支持什么功能', '怎么使用', '查看参数', '能力介绍'],
    tools: ['get_usage_guide'],
    prompt: 'capabilities',
    topics: ['overview'],
    workflow:
      'get_usage_guide、resources/read 与 prompts/get 可离线查阅，无需任务、sessionId 或 IDE；每个工具有同名 Prompt 与生产 schema，读取说明不执行运行时操作。',
  },
] as const satisfies readonly CapabilityRoute[];

export function describeCapabilityRoutes(): string {
  return capabilityRoutes
    .map(
      (route) =>
        `- ${route.title}：用户说“${route.requests.join(' / ')}” → ${route.tools.join('、')}。${route.workflow} 详见 Prompt ${route.prompt} / 指南 ${route.topics.join('、')}。`,
    )
    .join('\n');
}
