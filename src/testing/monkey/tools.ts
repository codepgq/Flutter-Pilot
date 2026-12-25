import { z } from 'zod';
import { issueIdSchema, monkeyRequest, runIdSchema } from './model';

const session = z.object({ sessionId: z.string().min(1).max(256) });
const args = session.extend(monkeyRequest.shape).strict();
const run = session.extend({ runId: runIdSchema }).strict();
const issue = run.extend({ issueId: issueIdSchema }).strict();
const page = run
  .extend({
    offset: z.number().int().min(0).max(100000).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

export const monkeyTools = {
  list_monkey_profiles: {
    description: '列出本项目 Monkey 配置及平台。只读，不启动设备。',
    schema: session.strict(),
  },
  preflight_monkey: {
    description:
      '校验 Monkey 配置、Scene 依赖、含正向 UI 标识的只读起点验证、指定设备或独立 Chromium 安装状态。原生生命周期选项检查私有驱动，不启动设备；隔离通道在启动屏障确认。',
    schema: args,
  },
  run_monkey: {
    description:
      '启动独立 Flutter 或 Web Monkey，返回 runId。30 分钟用 durationSeconds:1800，10000 步用 maxSteps:10000；用 mockSceneIds 串行运行多个 Scene，各段独立使用预算和清理。runnerTimeoutSeconds 控制整个运行器时限。',
    schema: args,
  },
  get_monkey_run: { description: '按 runId 查询 Monkey 进度、终态、清理和 HTML 报告。', schema: run },
  list_monkey_runs: { description: '查阅本项目最近的 Monkey 历史。', schema: session.strict() },
  pause_monkey_run: { description: '请求在当前操作完成后暂停，随后查询状态。', schema: run },
  resume_monkey_run: { description: '继续已暂停的独立 Monkey 任务。', schema: run },
  cancel_monkey_run: { description: '停止 Monkey 并清理独立环境，查询终态后确认结果。', schema: run },
  get_monkey_issues: { description: '分页读取异常分类、次数和证据。', schema: page },
  get_monkey_graph: { description: '分页读取已发现状态及跳转关系。', schema: page },
  replay_monkey_issue: { description: '在新隔离环境按实际轨迹复现指定异常，返回新的 runId。', schema: issue },
  minimize_monkey_issue: { description: '对已确认复现的异常尝试缩减路径，返回新的 runId。', schema: issue },
  export_monkey_case: { description: '根据已验证路径生成可审阅的 Scene 和 Test Case 草稿。', schema: issue },
} as const;

export const monkeyInstructions = [
  '用 list_sessions 选择项目，list_monkey_profiles 读取已有配置。Flutter 选择 strict_mock 测试宿主及指定 Mock Scene，Web 使用已登记的本地入口和静态资源。setup 复用已有登录或导航动作，verify 仅包含 wait_for_widget，至少一个验证实际存在的 UI 标识。',
  '可选 profileId；若没有匹配配置，从现有测试启动项及 Scene 选择一次性参数。先 preflight_monkey，再 run_monkey。按请求传 durationSeconds 或 maxSteps，指定智能模式用 mode:smart；runnerTimeoutSeconds（1–14400 秒）可缩短包含启动、暂停和多 Mock 段的保护上限。探索在本地独立进程运行，使用 get_monkey_run 查终态、清理状态和 HTML，get_monkey_issues/get_monkey_graph 分页看证据。',
  'Flutter 需要明确 flutterChannels：nativeSdk、backgroundIsolate、webView 分别声明 disabled 或 loopback_fixture，实际存在且使用夹具的通道必须通过启动探测；声明不是设备防火墙。多个 Mock 使用 mockSceneIds（2–8 个），每段从同一起点单独启动，任一段运行或清理失败时不继续。',
  '可用 mockDelayMsByScene 为指定 Mock 的 HTTP 夹具设置延迟。Web 采用本地 Chromium Context，可设置 webLocale；显式开启 webRotateViewport 才允许切换可用的视口方向；webCycleVisibility:true 需要 headless:false，仅在 Chromium 确认真实隐藏和恢复时记为执行。Flutter 专用模拟器可选 flutterDeviceLifecycle（默认关闭，需要已有私有 Appium），使用前先预检。结果未确认时不重放。',
  '页面内允许操作的控件参加探索，无资金类别过滤。用户要求禁止某类交互时，只能选择不暴露对应入口的隔离宿主；无法确认时不启动或扩大范围。隔离失效、漏 Mock 或结果待确认时停止，先核对证据。用户明确要求复现时才调用 replay_monkey_issue，确认完成、已清理且复现成功后再 minimize_monkey_issue 和 export_monkey_case；草稿由用户审阅。',
  '已验证的运行时错误可生成 noRuntimeErrors 回归断言；满足阈值的白屏或长 Loading 可生成 noVisualStall 断言。Flutter 使用实际验证的 ValueKey；Web 优先稳定 testId，也可复用在 Scene 已配置且实际唯一命中的 role/name。不可验证的证据、临时引用和需补充的业务断言不得静默归档。',
];
