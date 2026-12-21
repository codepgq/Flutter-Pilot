import { automationMcpTools } from './tools';
import { webUiTools } from '../browser/ui-schema';

export const instantPositionGuide =
  'Flutter 无动画定位用 scroll，稳定 Key 指向唯一列表时传 offset（绝对逻辑像素、min 或 max），指向 TabBarView/PageView 时传 pageIndex（从 0 开始）。二者互斥，省略手势和查找参数。按夹具确认页序，随后验证目标 Key 和业务结果。需要验证点击、拖动或过渡时保留真实手势。';

export const debugProgressGuide =
  '多项调试遇到异常，记录步骤和错误码，跳过依赖该结果的检查，继续独立任务，最后汇总失败和未验收项。仅确认 App 崩溃或进程退出才中止本轮运行时调试。UI_UNAVAILABLE 不代表崩溃；不要反复截图、自动 setup_automation、重启或切换设备。结果未知先核实，不重放。list_sessions 的 recentIssues 仅是本会话最近 20 条工具异常，不代表当前状态。';
export const readRecoveryGuide =
  'Flutter 快照和普通截图复用的 UI 对象被 VM 拒绝时，仅在同一 isolate 自动重建并重试一次；长截图、输入、点击和超时不自动重试。';

export const screenshotPromptSteps = [
  '用户要求当前 Flutter App 截图、截屏、screenshot、长截图或布局对比时，优先使用 Flutter Pilot 的 take_screenshot；先 list_sessions 选择正确项目和当前设备，已有 App 直接复用。桌面、浏览器网页或其他目标使用对应工具，无目标上下文时先确认对象。',
  '普通截图直接 take_screenshot({sessionId,source:"flutter",mode:"screen"})，无需 Key、Scene、Mock 或 Appium，不需要先 get_ui_snapshot/find_widget，也不传 backend、key 或 selector。只截图不重启、不导航、不切换 Mock；缺少 VM 时说明前提，只有任务需要启动 App 时才按已有命名配置 start_app。',
  readRecoveryGuide,
  debugProgressGuide,
  '长截图先 list_screenshot_targets；多个滚动区域必须明确 targetId，只有唯一候选时可省略。再 take_screenshot({sessionId,source:"flutter",mode:"long",targetId})；会实际滚动，结束时尝试恢复原位置，失败或超限不能把局部图片宣称为完整长图。',
  '包含键盘、权限弹窗或系统 UI 时使用 take_screenshot({sessionId,source:"device",mode:"screen"})；先 get_automation_status 检查绑定，按需准备和连接准确设备。source=device 只支持 screen，Flutter 截图不保证包含系统 UI；不自动换通道或改截无关设备。',
  'Flutter 长图最多32屏、30000像素高、2400万像素。MCP 传输上限32 MiB（含 Base64/JSON），客户端调用超时建议至少90 秒。截图应返回 image/png 图片内容及结构化尺寸信息，并向用户展示；失败报告真实诊断，不使用旧图或占位图，不自动重试。',
] as const;

const common = [
  '已有 Flutter Debug VM 且使用 backend=flutter 时直接操作，无需安装 Appium 或连接设备。需要原生/系统界面、设备输入或确认 auto 路由时，先 get_automation_status 检查绑定和分项能力，再按需 setup_automation / connect_device；连接需明确 deviceId 和 appId。',
  '优先使用实际 Key；无 Key 时可显式使用文字、语义、类型、祖先范围或快照引用。source=device 用于原生与系统界面。组合条件必须唯一，歧义时进一步限定，不静默更换选择器。',
  '根据工具 JSON Schema 传参。backend=auto 连接设备后使用系统输入，device 动作失败不自动换通道重放；坐标显式提供，布局/方向变化后重新定位。',
  '操作后通过 wait_for_widget、重新快照和需要时的新网络记录验证。dispatched 不代表业务成功；超时或取消先检查结果，不自动重试。',
] as const;

function preparation(name: string): readonly string[] {
  switch (name) {
    case 'get_router_info':
    case 'list_routes':
    case 'navigate':
      return [
        '仅 Flutter Debug VM。先用 get_router_info 和 list_routes 只读识别已挂载框架和路由，实例歧义时停止。仅明确要求跳转时调用 navigate，传应用内 path，可选 router=auto/go_router/navigator。守卫重定向或未确认时检查页面，禁止重放。同路径不刷新。先建网络基线，再跳转或显式刷新，随后用 wait_for_widget 验证真实 Key、身份和本轮 Mock 命中。',
      ];
    case 'take_screenshot':
      return screenshotPromptSteps;
    case 'list_screenshot_targets':
      return [
        '只读取当前 Flutter App 的可见滚动区域，需 Debug VM，无需 Key、Scene、Mock 或 Appium。只查询区域时到此完成；需要长截图时再明确目标调用 take_screenshot，不自动滚动或截图。失败报告诊断，不自动重试。',
      ];
    case 'get_automation_status':
      return [
        '只读检查设备绑定、准备进度和分项能力，不安装、不连接设备、不执行 UI；状态未知或失败如实报告，不自动重试安装。',
      ];
    case 'setup_automation':
      return [
        '仅任务需要设备通道且尚未准备时安装插件私有 Appium；Flutter VM 操作和 App 截图无需安装。检查状态和取消结果，不自动重试或重新连接设备。',
      ];
    case 'connect_device':
      return [
        '先 get_automation_status，明确本项目 deviceId/appId 后连接；已有正确绑定直接复用，缺少环境时才 setup_automation。只附着已运行 App，不自动启动、清数据或接受权限。失败先查设备和现有绑定，不自动重试。',
      ];
    case 'disconnect_device':
      return [
        '仅释放本插件持有的设备会话与租约，确认断开结果；不终止 App、不重新连接、不执行界面验证或自动重试。',
      ];
    case 'get_interactive_elements':
      return [
        '只列元素时读取后停止。默认列交互候选，含禁用项。interactiveOnly:false 可补充静态内容，detailed:true 返回 bounds。检查 truncated，maxNodes 默认 200，最大 1000。原生 XML 无法确认遮挡。Web 只发现主文档，iframe 内使用稳定 frame 选择器。',
        '在 elements 中按标签和状态确认目标。已授权操作才传整项 selector，保持原 sessionId 和 target。STALE_REFERENCE 时重新发现，临时 ref 不写入 Scene 或测试。',
        '只读发现当前可交互元素。Flutter 默认无需 Appium，device 需已绑定，web 需固定 Page target。按 actions 和 actionable 选择，用返回的 selector 调用 tap、enter_text 或 scroll。界面变化后重新发现，不自动重放，不持久化 ref。',
        readRecoveryGuide,
        debugProgressGuide,
      ];
    case 'get_ui_snapshot':
      return [
        readRecoveryGuide,
        debugProgressGuide,
        '只读取当前界面结构，不点击、不改 Mock。source=flutter 需要 VM，无需 Appium；source=device 的原生结构需要已绑定设备。仅后续任务要求交互时才继续，Agent 不额外重试或改通道。',
      ];
    case 'find_widget':
      return [
        '只定位当前界面目标，不点击、不改 Mock。Flutter 目标需要 VM，无需 Appium；原生目标显式 selector.source=device，需已绑定设备。歧义先读候选，不自动重试或静默换选择器。',
      ];
    case 'inspect_key_issues':
      return [
        '只诊断当前挂载的 Flutter Widget Key，需要 Debug VM，无需 Appium；参数仅 sessionId 和可选 maxNodes，不接受 source、selector 或 backend，不支持原生界面或全仓源码扫描。仅任务要求源码修复时才继续；查询失败不自动重试。',
      ];
    case 'get_keyboard_state':
      return [
        '只查询键盘和焦点状态，不聚焦输入框、不收键盘。Flutter 可显式 backend=flutter，无需 Appium；设备通道需已有绑定。未知状态如实报告，不自动重试或改通道。',
      ];
    case 'hide_keyboard':
    case 'press_key':
    case 'editor_action':
      return [common[0], common[2], common[3]];
    case 'device_action':
      return [
        '确认目标设备绑定及 action 分项支持后执行一次系统操作；仅 iOS back 需要明确返回按钮或边缘手势。按当前界面验证结果，超时或取消先查状态，不自动重试。',
      ];
    default:
      return common;
  }
}

export const automationPromptPlans = Object.fromEntries(
  Object.entries(automationMcpTools).map(([name, tool]) => [
    name,
    {
      topics: [
        name === 'take_screenshot' || name === 'list_screenshot_targets' ? 'screenshot' : 'ui',
      ] as const,
      steps: [
        'Flutter 工具可显式传 target:{runtimeId,generation} 固定运行代次；target 从 list_sessions.runtimeTargets 获取。proxy 目标不支持 UI/Scene action/Test，不会回退 Flutter；旧 sessionId 调用保持兼容。',
        ...(Object.hasOwn(webUiTools, name)
          ? [
              '托管 Web 页面先 list_browser_pages 明确 target:{runtimeId,generation,pageId}，查阅 overview.browserRuntime。临时操作可将 get_interactive_elements 的 selector 原样传给 tap、enter_text、scroll。稳定 DOM 选择器显式 source:web，使用 testId 或 role/name，可加 frame:{testId}；不混用 Flutter 字段，不回退坐标或 force 点击。网页截图使用 source:web、mode:screen/full_page；网页 press_key 发送浏览器按键，不支持设备 hide_keyboard。以下 Flutter/设备说明只适用于相应目标。',
            ]
          : []),
        tool.description,
        ...preparation(name),
        ...(name === 'connect_device'
          ? [
              'iOS 真机须提供已签名 WDA 路径和 Bundle ID，并完成开发者模式、配对与信任。不得自动签名或操作钥匙串。',
            ]
          : []),
        ...(name === 'hide_keyboard'
          ? [
              '输入后可能有键盘显示动画或遮挡时，调用 hide_keyboard({sessionId,backend?,timeoutMs?})；Flutter VM 可显式 backend=flutter，设备键盘使用已连接设备通道，auto 在设备连接后选设备。此工具不需要 key、selector 或 target。',
              '成功需确认 shown:false：已显示键盘会收起并等待连续隐藏观测，后续才 wait_for_widget(state=actionable) 和点击；设备键盘原本未显示时可返回 dispatched:false。Scene 中保存 {"id":"hide_email_keyboard","type":"hide_keyboard","timeoutMs":10000}，该步骤无 target，后端由运行参数决定。',
              'KEYBOARD_NOT_HIDDEN、KEYBOARD_STATE_UNCONFIRMED、超时或 uncertain 时停止后续点击，先 get_keyboard_state 和必要的界面查询确认实际状态，不自动重放输入、提交或切换后端；收起键盘不代表表单已提交或业务成功。',
            ]
          : []),
        ...(name === 'scroll'
          ? [
              instantPositionGuide,
              '示例 {"sessionId":"demo","backend":"flutter","key":"orders.list","offset":240} 或 {"sessionId":"demo","backend":"flutter","key":"history.pages","pageIndex":2}。越界或结果未确认时检查页面，勿自动重放。',
            ]
          : []),
        ...(name === 'wait_for_widget'
          ? [
              '失败时读取 diagnostics.selector、condition、timeoutMs、attempts 与 lastObservation；NOT_FOUND 表示本次定位未找到目标，FOUND 表示目标存在但等待条件未满足。文字匹配只记录布尔结果，不保存控件文字或期望文字。先核对当前页面、操作前提和新网络记录，再决定下一步。',
            ]
          : []),
      ],
    },
  ]),
) as unknown as {
  [K in keyof typeof automationMcpTools]: {
    topics: readonly ['ui' | 'screenshot'];
    steps: readonly string[];
  };
};
export function automationGuide() {
  const sessionId = '<从 list_sessions 选择的会话ID>';
  return {
    purpose: 'Flutter VM 定位 + 插件托管 Appium 设备输入，覆盖移动应用与系统常用交互。',
    setup: [
      '以下准备仅在需要设备输入、原生或系统 UI 时执行；已有 Flutter VM 的 backend=flutter 操作无需 Appium。',
      { tool: 'get_automation_status', arguments: { sessionId } },
      { tool: 'setup_automation', arguments: { sessionId } },
      { tool: 'connect_device', arguments: { sessionId, deviceId: '<设备ID>', appId: 'com.example.app' } },
      '首次准备才下载；私有 Appium 与驱动固定版本，状态查询不安装。iOS 真机需已签名 WDA。',
    ],
    discovery: [
      { tool: 'get_interactive_elements', arguments: { sessionId, source: 'flutter' } },
      { tool: 'get_interactive_elements', arguments: { sessionId, source: 'device', detailed: true } },
      {
        tool: 'get_interactive_elements',
        arguments: {
          sessionId,
          source: 'web',
          target: { runtimeId: 'browser', generation: 1, pageId: 'page' },
        },
      },
      { tool: 'get_router_info', arguments: { sessionId } },
      { tool: 'list_routes', arguments: { sessionId } },
      { tool: 'navigate', arguments: { sessionId, path: '/orders/42', router: 'auto' } },

      { tool: 'get_ui_snapshot', arguments: { sessionId, source: 'flutter', maxNodes: 200 } },
      { tool: 'get_ui_snapshot', arguments: { sessionId, source: 'device', maxNodes: 200 } },
      {
        tool: 'find_widget',
        arguments: { sessionId, selector: { text: '登录', type: 'Text', ancestor: { key: 'login.page' } } },
      },
      '选择器按组合条件精确匹配。设备端可用 accessibilityId/resourceId/text/type/ref 与 ancestor。ref 只对当前快照和会话有效，界面变化后重新读取。',
    ],
    examples: [
      { tool: 'tap', arguments: { sessionId, key: 'login.submit', backend: 'auto' } },
      {
        tool: 'long_press',
        arguments: { sessionId, selector: { text: '消息', type: 'Text' }, durationMs: 700 },
      },
      { tool: 'double_tap', arguments: { sessionId, key: 'photo', intervalMs: 100 } },
      { tool: 'drag', arguments: { sessionId, key: 'item.1', to: { key: 'item.3' }, holdMs: 600 } },
      { tool: 'pinch', arguments: { sessionId, key: 'map', scale: 1.5 } },
      { tool: 'rotate_gesture', arguments: { sessionId, key: 'map', angleDegrees: 45 } },
      {
        tool: 'enter_text',
        arguments: { sessionId, key: 'search', text: '中文', mode: 'append', backend: 'flutter' },
      },
      { tool: 'hide_keyboard', arguments: { sessionId, backend: 'flutter', timeoutMs: 10000 } },
      {
        tool: 'edit_text',
        arguments: { sessionId, key: 'search', action: 'select_range', start: 0, end: 2 },
      },
      { tool: 'editor_action', arguments: { sessionId, action: 'search' } },
      {
        tool: 'scroll',
        arguments: { sessionId, backend: 'flutter', key: 'history.pages', pageIndex: 2 },
      },
      { tool: 'scroll', arguments: { sessionId, backend: 'flutter', key: 'orders.list', offset: 240 } },
      {
        tool: 'scroll',
        arguments: {
          sessionId,
          key: 'orders.list',
          direction: 'down',
          targetSelector: { key: 'order.42' },
          maxSteps: 10,
        },
      },
      {
        tool: 'wait_for_widget',
        arguments: { sessionId, key: 'status', state: 'text_equals', text: '完成', timeoutMs: 5000 },
      },
      { tool: 'device_action', arguments: { sessionId, action: 'home' } },
      { tool: 'take_screenshot', arguments: { sessionId, mode: 'screen', source: 'device' } },
    ],
    routing:
      'auto 在设备连接后优先设备输入；未连接时使用 VM。Flutter Key、文字、语义和 Widget 类型由 VM 定位；device 选择器定位原生/系统 UI。Flutter 转设备坐标需目标 App 在前台、窗口比例一致、布局及方向稳定；无法确认返回明确错误，可在 connect_device 提供经过验证的 viewport。',
    text: 'enter_text 默认替换；追加显式使用 backend=flutter，设备通道在输入前返回不支持。Flutter 精确选区/光标走编辑协议，UTF-16 offset 必须位于完整字符簇边界，保留 formatter/onChanged 并返回 inputMethod；中文输入不等于验证真实 IME 候选。原生精确选区不支持时明确报错。iOS 剪贴板使用可见中英文编辑菜单，点击前核验目标编辑器与选区；无法确认时要求重新快照。硬件组合键依赖设备设置。',
    waitDiagnostics:
      'wait_for_widget 失败返回 diagnostics：selector、condition、timeoutMs、attempts 和 lastObservation（code、present 及可用的 visible/enabled/actionable/textMatches）。NOT_FOUND 与 FOUND 区分未找到和状态未满足；文字匹配只保存布尔结果。超时不自动重放触发动作。',
    boundaries:
      '仅用户任务范围内操作。不直接调用业务回调，不静默换定位或后端。设备租约独占；动作已发送但未确认时 uncertain=true，先检查结果，不自动重试。平台不支持则报告，不虚构通过。系统权限弹窗需读取 device 快照后显式点击。',
  };
}
