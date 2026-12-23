import { z } from 'zod';
import { browserPageSchema, browserTargetSchema } from '../browser/protocol';

const session = {
  sessionId: z.string().min(1).max(256),
  target: z.union([browserPageSchema, browserTargetSchema]).optional(),
};
const run = { ...session, runId: z.string().min(1).max(128) };
const inputs = z
  .record(
    z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z][A-Za-z0-9_]*$/),
    z.string().max(16384),
  )
  .refine((value) => Object.keys(value).length <= 64, '测试参数最多 64 个。');

/** Test definitions are project files; execution always starts explicitly. */
export const testMcpTools = {
  list_tests: {
    description:
      '可用 offset 和 limit（1–200）分页读取 tests/index.json 目录库或旧 tests.json 的 v2/v3 Test Case、mode、requiresLogin、关联 Scene 操作、目录用例 revision 及 files.tests 路径；离线也可查询定义。Flutter 流程回归默认 mock_scene，真实链路用 real_api。activeRunId 可定位当前运行。保存或重连不会执行 UI。',
    schema: z
      .object({
        ...session,
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
  },
  save_test: {
    description:
      '在受信任本机项目新增或更新一条测试用例，校验 Scene 引用并登记目录。definition 为单个用例对象。Flutter 用例的 mode 默认 mock_scene。真实链路设置 real_api，仅保留操作引用和真实断言。手工登录等待用 requiresLogin:true。新增省略 revision，更新须传 list_tests 返回的该用例 revision。首次建库可选 testVersion 2 或 3，默认 2。保存后不运行。',
    schema: z
      .object({
        sessionId: session.sessionId,
        definition: z.record(z.string(), z.unknown()),
        revision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        testVersion: z.union([z.literal(2), z.literal(3)]).optional(),
      })
      .strict(),
  },
  run_test: {
    description:
      '在已接入目标校验并启动保存的 Test Case，Flutter 按用例 mode 使用 mock_scene 或 real_api，后者可能真实提交业务。requiresLogin 会等待人工或 resume_test_run。立即返回 runId；独立批次及 runtime 热更新步骤使用 pilot-debug CLI。后台准备临时环境、建立本轮网络基线、执行 Scene 操作并验证关联断言；用 get_test_run 查询，只有 passed 表示测试通过。超时不自动重放提交或事件。',
    schema: z
      .object({
        ...session,
        testId: z.string().min(1).max(128),
        inputs: inputs.optional(),
        backend: z.enum(['auto', 'flutter', 'device']).optional(),
      })
      .strict(),
  },
  get_test_run: {
    description:
      'waitingForLogin:true 表示正在等待登录确认。查询本会话 Test Run 的步骤、HTTP/WS/UI 断言、证据、耗时和清理结果。操作等待失败可查 steps[].failure.diagnostics 的选择器、条件和最后状态；不执行或恢复动作。区分 passed、断言失败、环境错误、取消与结果未确认，不把旧记录或任意 pending 当作本轮成功。',
    schema: z.object(run).strict(),
  },
  resume_test_run: {
    description:
      '仅在已确认用户完成登录且 get_test_run 返回 waitingForLogin:true 时调用。按原 runId 继续一次，不启动新用例，不代替登录或业务断言。',
    schema: z.object({ sessionId: session.sessionId, runId: run.runId }).strict(),
  },
  cancel_test_run: {
    description:
      '请求取消指定 Test Run，停止后续动作并清理自身临时 Mock，查询 get_test_run 确认终态。已经发生的登录、订单或注入事件不能回滚；结果未确认时不自动重试 confirm 或整个测试。',
    schema: z.object(run).strict(),
  },
} as const;

const debugSession = { sessionId: session.sessionId };
const savedId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
const batch = z.object({ ...debugSession, batchId: z.string().uuid() }).strict();
export const debugTestMcpTools = {
  list_debug_tests: {
    description:
      '配置 isolatedHost 后，查询不要求生成的入口存在，也不会准备副本。可用 offset 和 limit（1–200）分页。从 tests/index.json 目录库或旧清单读取项目独立 Flutter Debug 测试套件、用例及设备设置；不需要连接 Flutter VM，不执行 App 或用例。',
    schema: z
      .object({
        ...debugSession,
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
  },
  run_debug_suite: {
    description:
      'real_api 或 requiresLogin:true 需在已连接 Flutter App 使用 run_test。vm_mock 须显式配置 after_attach，启动可能访问真实网络；套件 loginProfile 按需登录与宿主 fixture 互斥，均禁止例内重启。严格 Mock 同页换场景与登录态复用须在套件启用 betweenCases=reuse 并接入 residentReuse。strict_mock 的 isolatedHost 在每批启动前复制源码、应用补丁并离线解析依赖。显式在当前本机项目启动独立 Debug 批次，不继承工作台 quick-test.json 的 caseFilters。Web 套件在 launch 声明 runtime=web 和本地 webUrl，托管 Chromium 首次导航前安装 Mock，逐例使用独立 Context，无需 Flutter 设备。可选择单个 suiteId、按序合批的 suiteIds 或单条 testId。iOS 批次只复用唯一已启动的 Flutter Pilot Test，省略设备时自动选择其 UDID。运行器自动捕获 VM，每批最多冷启动一次。严格 Mock 默认走宿主握手，显式离线 UI 可直接运行普通入口并使用 Scene 恢复和验证。关闭 IDE 或 MCP 不停止已派发批次；使用 batchId 查询，不自动重试。MCP 独立批次默认在可恢复错误且清理完成后继续下一例，保留失败记录；崩溃、取消、结果未确认或清理失败时停止。',
    schema: z
      .object({
        ...debugSession,
        suiteId: savedId.optional(),
        suiteIds: z.array(savedId).min(1).max(100).optional(),
        continueOnError: z.boolean().default(true),
        testId: savedId.optional(),
        deviceId: z
          .string()
          .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/)
          .optional(),
      })
      .strict()
      .refine(({ suiteId, suiteIds, testId }) =>
        suiteIds ? !suiteId && !testId && new Set(suiteIds).size === suiteIds.length : !!(suiteId || testId),
      ),
  },
  get_debug_batch: {
    description:
      '查询独立 Debug 批次状态、用例证据和本地报告；也可查询 CLI 或测试中心发起的同项目批次，只读，不启动设备。',
    schema: batch,
  },
  cancel_debug_batch: {
    description:
      '请求同项目的独立 Debug 批次安全退出，不回滚已发生的业务，不重放；随后查询 get_debug_batch 确认实际终态。',
    schema: batch,
  },
} as const;
export const testToolNames = new Set([...Object.keys(testMcpTools), ...Object.keys(debugTestMcpTools)]);
