import { z } from 'zod';
import { issueIdSchema, monkeyRequest, quickMonkeyRequest, runIdSchema } from './model';

const session = z.object({ sessionId: z.string().min(1).max(256) });
const args = session.extend(monkeyRequest.shape).strict();
const confirmedPlanHash = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe('计划预检返回的 definitionHash，用于核对生效计划及显式指定的 seed。')
  .optional();
const quick = session.extend(quickMonkeyRequest.shape).strict();
const run = session.extend({ runId: runIdSchema }).strict();
const issue = run.extend({ issueId: issueIdSchema }).strict();
export const monkeySettingsGuide =
  '在工作台顶部「Monkey 配置」管理项目默认值、Profile、接入限制和单次参数。长期设置保存到 .flutter-pilot/monkey.json；未创建该文件时兼容测试启动项的旧配置。新运行读取已保存配置，查询和预检不启动 App。';
export const monkeyIgnoreGuide =
  '在工作台顶部「Monkey 配置 → 忽略控件」添加、移除项目标识，或直接编辑 .flutter-pilot/monkey-ignore.json，新任务自动读取。按用户给出的准确标识设置 widgetKeys（Flutter ValueKey，区分字符串和整数）或 testIds（Web）。旧 launch.monkeyIgnoreTargets、Profile 和单次请求的 ignoreTargets 会与文件合并。匹配区分大小写，命中的控件及其后代会跳过，起始或恢复动作命中时返回 MONKEY_TARGET_IGNORED。文件错误需修正后再预检。';

export const monkeyPlanConfirmationGuide =
  '用户要求有规划或定向探索时，先只读检查计划，把总时长或步数、各阶段预算、重点入口及权重或目标秒数、设备和 Mock/Live 设置展示给用户。侧重点或预算未约定时，提供可编辑的建议并等用户确认；用户已明确给定这些参数或授权使用默认方案时可直接按约定执行，启动前仍应告知生效配置。提交时沿用预检参数（含显式 seed），传 confirmedPlanHash 等于返回的 definitionHash；参数或配置变化时重新检查。不要代填宿主限制。';

export const monkeyPlanningGuide =
  '默认 mode:planned，自动预探索、建图、分配预算并运行，默认比例 10% / 80% / 10%。只读 plan_quick_monkey 返回预计预算，扫描在实际运行中执行。指定 mode:random 可保留均匀随机并在低收益循环时脱困。planning.focus 可按 widgetKey、testId、route 或已有 Scene 动作指定重点，weight 或 targetSeconds 二选一。单次可传 deferTargets，把已知外跳留到最终阶段，重合时 ignoreTargets 优先。用 get_monkey_run.explorationPlan 查看当前阶段、模块、覆盖、脱困、外跳和调整。';

const page = run
  .extend({
    offset: z.number().int().min(0).max(100000).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

export const monkeyTools = {
  plan_quick_monkey: {
    description:
      '只读推导一句话 Monkey 的项目配置、Mock、设备与起点。可仅传 sessionId。不启动探索。' +
      monkeySettingsGuide +
      monkeyIgnoreGuide +
      monkeyPlanningGuide +
      monkeyPlanConfirmationGuide,
    schema: quick,
  },
  quick_run_monkey: {
    description:
      '一句话运行 Flutter / Web Monkey。仅需 sessionId，自动复用宿主启动项与已有 Scene，预检、验证起点并派发。可指定时长、步数、已选 Mock 或已验证动作，existingOnly:true 仅选原待登录会话（可传 deviceId），不启动或确认。Flutter 可设 manualLogin 等人登录、holdAfterRun 保留现场。live:true 接入当前连接的已运行 App（含真机），使用 App 当前环境和账号，默认不限制操作，不启动或关闭 App；宿主可选填 monkeyLive 限定范围。返回 runId，默认打开最终 HTML。' +
      monkeySettingsGuide +
      monkeyIgnoreGuide +
      monkeyPlanningGuide +
      monkeyPlanConfirmationGuide,
    schema: quick.extend({ confirmedPlanHash }),
  },
  list_monkey_profiles: {
    description: '列出本项目 Monkey Profile 及平台。只读，不启动设备。' + monkeySettingsGuide,
    schema: session.strict(),
  },
  preflight_monkey: {
    description:
      '校验 Monkey 配置、Scene 依赖、含正向 UI 标识的只读起点验证、指定设备或独立 Chromium 安装状态。原生生命周期选项检查私有驱动，不启动设备；隔离通道在启动屏障确认。' +
      monkeySettingsGuide +
      monkeyIgnoreGuide +
      monkeyPlanningGuide +
      monkeyPlanConfirmationGuide,
    schema: args,
  },
  run_monkey: {
    description:
      '启动独立 Flutter 或 Web Monkey，返回 runId。30 分钟用 durationSeconds:1800，10000 步用 maxSteps:10000；用 mockSceneIds 串行运行多个 Scene，各段独立使用预算和清理。live:true 改为接入已运行的 App，不支持 Mock 和自动复现。runnerTimeoutSeconds 控制整个运行器时限。' +
      monkeySettingsGuide +
      monkeyIgnoreGuide +
      monkeyPlanningGuide +
      monkeyPlanConfirmationGuide,
    schema: args.extend({ confirmedPlanHash }),
  },
  get_monkey_run: {
    description: '按 runId 查询 Monkey 进度、运行时 explorationPlan、结束原因、清理和 HTML 报告。',
    schema: run,
  },
  list_monkey_runs: {
    description: '列出本项目 Monkey 会话及历史。按 handoff.deviceId、平台和 runId 选择等待登录或释放的会话。',
    schema: session.strict(),
  },
  pause_monkey_run: { description: '请求在当前操作完成后暂停，随后查询状态。', schema: run },
  resume_monkey_run: {
    description:
      '继续暂停。人工接续必须先获用户确认，再原样传 handoff 的 deviceId 和 phase（login 登录完成或 release 结束保留并清理），不会重启 App。',
    schema: run
      .extend({
        deviceId: z.string().min(1).max(200).optional(),
        phase: z.enum(['login', 'release']).optional(),
      })
      .strict(),
  },
  cancel_monkey_run: { description: '停止 Monkey 并清理独立环境，查询终态后确认结果。', schema: run },
  get_monkey_issues: {
    description: '分页读取异常分类、次数和证据，包含循环、前台丢失及对应运行段。',
    schema: page,
  },
  get_monkey_graph: { description: '分页读取已发现状态、模块、未覆盖动作及验证过的跳转关系。', schema: page },
  replay_monkey_issue: { description: '在新隔离环境按实际轨迹复现指定异常，返回新的 runId。', schema: issue },
  minimize_monkey_issue: { description: '对已确认复现的异常尝试缩减路径，返回新的 runId。', schema: issue },
  export_monkey_case: { description: '根据已验证路径生成可审阅的 Scene 和 Test Case 草稿。', schema: issue },
} as const;

export const monkeyInstructions = [
  '用 list_sessions 选择项目，list_monkey_profiles 读取已有配置。Flutter 选择 strict_mock 测试宿主及指定 Mock Scene，Web 使用已登记的本地入口和静态资源。setup 复用已有登录或导航动作，verify 仅包含 wait_for_widget，至少一个验证实际存在的 UI 标识。',
  '可选 profileId；若没有匹配配置，从现有测试启动项及 Scene 选择一次性参数。先 preflight_monkey，再 run_monkey。按请求传 durationSeconds 或 maxSteps，默认 mode:planned，显式随机用 mode:random；runnerTimeoutSeconds（1–14400 秒）可缩短包含启动、暂停和多 Mock 段的保护上限。探索在本地独立进程运行，使用 get_monkey_run 查终态、清理状态和 HTML，get_monkey_issues/get_monkey_graph 分页看证据。',
  'Flutter 自启动的 nativeSdk、backgroundIsolate、webView 通道状态从 launch.network.channels 推导，无需声明；已注册的通道必须通过启动探测，未注册通道的流量不受控制。多个 Mock 使用 mockSceneIds（2–8 个），每段从同一起点单独启动，任一段运行或清理失败时不继续。',
  '可用 mockDelayMsByScene 为指定 Mock 的 HTTP 夹具设置延迟。Web 采用本地 Chromium Context，可设置 webLocale；显式开启 webRotateViewport 才允许切换可用的视口方向；webCycleVisibility:true 需要 headless:false，仅在 Chromium 确认真实隐藏和恢复时记为执行。Flutter 专用模拟器可选 flutterDeviceLifecycle（默认关闭，需要已有私有 Appium），使用前先预检。结果未确认时不重放。',
  monkeySettingsGuide,
  monkeyIgnoreGuide,
  monkeyPlanningGuide,
  monkeyPlanConfirmationGuide,
  '业务操作由宿主项目管理。接入模式还可由宿主填写 monkeyLive.denyActions。隔离失效、漏 Mock 或结果待确认时停止，先核对证据。用户明确要求复现时才调用 replay_monkey_issue，确认完成、已清理且复现成功后再 minimize_monkey_issue 和 export_monkey_case；草稿由用户审阅。',
  '已验证的运行时错误可生成 noRuntimeErrors 回归断言；满足阈值的白屏或长 Loading 可生成 noVisualStall 断言。Flutter 使用实际验证的 ValueKey；Web 优先稳定 testId，也可复用在 Scene 已配置且实际唯一命中的 role/name。不可验证的证据、临时引用和需补充的业务断言不得静默归档。',
];
