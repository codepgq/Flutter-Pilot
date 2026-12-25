# Monkey 智能探索测试

Monkey 在独立进程里对可发现、可操作的控件执行真实输入。Agent 负责选项目、配置和证据审阅，不参与逐步点击。探索不会按“下单”“删除”“转账”等按钮名称过滤，因此**只能在已验证隔离、使用合成账号与数据的测试宿主运行**。如本轮要求禁止某类操作，应提供不会暴露对应入口的测试宿主；不要在真实业务环境启动全量探索。

## 准备

1. 在现有 `.flutter-pilot/scenes/` 中准备 Mock 和起点。可选的 `setup` 复用登录或模块导航；必需的 `verify` 仅包含 `wait_for_widget`，至少一项确认控件实际存在，不能只断言控件缺席。可选的 `reset` 用于探索受阻时恢复，之后重新执行 verify。业务模式 `scenario` 需要 setup。
2. Flutter 复用严格 Mock 独立启动和专用模拟器（iOS 使用明确 UDID，Android 使用专用模拟器 ID）。设置 `mockSceneId`、`flutterIsolation: "verified_test_host"` 和完整的 `flutterChannels`。后者需为 `nativeSdk`、`backgroundIsolate`、`webView` 逐一声明 `disabled` 或 `loopback_fixture`。只有确实未启用的通道才能声明 `disabled`；`loopback_fixture` 必须在 `launch.network.channels` 注册对应来源（`native_startup`、`background_isolate`、`webview`），并由实际适配器完成该代次的回环探测。Monkey 不跳过声明为可选的运行通道。缺少声明、配置冲突、探测缺失均停止。声明和探测**不是设备防火墙**：宿主维护者仍需核对 SDK、WebView、独立 isolate、原始 Socket、启动首请求，以及独立数据空间；不能证明隔离的宿主不得运行。
3. Web 使用项目独立测试配置的本地 `webUrl`。如有测试启动项，由独立 Runner 使用；否则提前启动隔离测试服务。将入口和静态文件精确路径登记为 `webAssets`，例：`["/", "/app.js", "/styles.css"]`。仅无查询串的已声明文件允许从本地服务读取；不得登记业务 API，也不要经由此服务转发生产流量。其他 HTTP 请求由 Scene 静态 Mock 返回，未匹配时阻断。WebSocket 仅为声明的 Scene WS URL 建立本地连接，无真实上游。外部导航受限，不继承日常浏览器 Profile。动态响应、重定向式 Mock、依赖热更新或 SSR/API 直连的宿主不适合直接运行。
4. 在已有测试启动配置（`.flutter-pilot/suites.json` 或引用的 `launch.json` 配置）中按项目结构填写 `monkeyProfiles`，或一次性提供参数。随包的 `example/monkey-profiles.json` 展示两端的 profile 字段，Scene ID 需要替换为宿主实际定义。

## 启动及控制

| 入口         | 操作                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Agent / MCP  | `list_sessions` → `list_monkey_profiles` → `preflight_monkey` → `run_monkey`。传 `sessionId` 和 `profileId`，或一次性传配置。 |
| 工作台       | 测试 → Monkey 测试，使用当前项目的配置，可检查环境、派发或查看运行报告。                                                      |
| 独立测试中心 | Monkey 测试，选择已保存配置或「一次性配置」，查看历史、实时进度、异常和页面图，可暂停、继续或停止。                           |
| CLI          | 从 Flutter Pilot 仓库运行下列命令；`--project` 指宿主根目录。                                                                 |

```bash
npm run pilot-debug -- monkey run --project /path/to/flutter-host --profile flutter-monkey --duration 1800
npm run pilot-debug -- monkey run --project /path/to/web-host --profile web-monkey --mode smart --steps 10000 --seed 77
npm run pilot-debug -- monkey run --project /path/to/web-host --profile web-monkey --steps 100 --mock-scene normal --mock-scene empty --mock-scene failure
npm run pilot-debug -- monkey status --project /path/to/web-host --run-id <runId>
npm run pilot-debug -- monkey replay --project /path/to/web-host --run-id <runId> --issue-id <issueId>
```

CLI 用 `monkey --help` 查看子命令参数；`run` 和 `preflight` 可用 `--file` 读一次性 JSON，重复 `--mock-scene` 会替换其中的选场方式。冲突与不适用的参数直接报错。测试中心的一次性配置填写现有 Scene ID / Action ID，不写回项目；高级选项可调整策略权重、证据、Flutter 专用设备、隔离声明及设备生命周期开关，或 Web 静态资源和浏览器显示方式。项目运行类型取自已有测试启动项。

仅指定步数不会自动加上 30 分钟预算；同时指定步数和时长时取先达到的预算。未指定时采用配置的预算，没有配置则默认探索 30 分钟；独立运行器默认有 4 小时保护上限，包含启动和暂停，可通过 `runnerTimeoutSeconds`（CLI `--runner-timeout`、测试中心高级选项，1–14400 秒）缩短。到达上限标记为 `MONKEY_RUNNER_TIMEOUT` 并清理，不算完成步数预算。模式为 `random`、`smart`、`scenario`、`stress`、`hybrid`（默认 60/25/15）。每次运行记录实际种子，但相同种子不会消除网络时序、动画或宿主状态差异。可配置合成输入、长度限制、允许的正常轮询路径与面向健康探测的阈值。不要在自定义输入中使用秘密。

预检不运行起始 Scene，不等于环境实测通过。Flutter 预检只读检查模拟器、SDK 和所请求的私有 Appium；启动时另外确认夹具握手和进程归属。Web 预检只读核对独立 Runner 的浏览器安装凭证和本地启动配置；未准备时显示 `preparationRequired`，由显式派发的独立任务准备浏览器；启动时另行检查实际服务和隔离。Runner 自启动服务的就绪探测和 Web 静态资源仅直连回环，不使用系统代理或跟随重定向。就绪地址重定向时，在零步停止并记录环境异常。派发后使用 `get_monkey_run` 查询任务。暂停发生在步骤边界，不计入探索时长，但独立运行器保护上限仍计时；跨 Mock 暂停不会启动下一段。取消后仍需等待并核对清理结果。遇到漏 Mock、登录刷新循环、隔离失败或操作结果未确认时，先核对证据，不自动重试原操作。关闭派发客户端不会主动停止独立进程。

### 可选 Flutter 设备生命周期

默认不使用 Appium。在已准备私有 Appium 的专用模拟器上，可开启 `flutterDeviceLifecycle: true`，也可在 CLI 加 `--device-lifecycle`，或在测试中心高级选项开启。使用 `stress`，或让 `hybrid` 分配压力操作。旋转要求设备和 Flutter 布局都达到目标方向，运行结束恢复原方向；短暂离开前台后只允许恢复原有的所属进程。Android 返回仅在能确认存在可返回的路由时尝试，不能确认新路由便停止；iOS 使用可见的 App 返回控件。原生系统弹窗不自动应答。Appium 未准备时可另行运行 `npm run pilot-debug -- prepare-permissions`，预检及探索本身不安装驱动。

### 可选 Web 页面可见性

设置 `webCycleVisibility: true` 和 `headless: false`，或 CLI 使用 `--headed --page-visibility`，也可通过测试中心高级选项开启。在显式压力或混合策略中使用同一隔离 Context 内的空白标签页：只有 Chromium 真实报告页面先隐藏再恢复可见才算执行成功；不把失焦当成隐藏，也不伪造事件。未确认的结果停止该路径，不自动重试。此模式仍使用一次性 Chromium Profile、阻断出网代理和 Scene 拦截，不触碰日常浏览器。

## 多 Mock 和崩溃处理

使用 `mockSceneIds`（2–8 个不同的 Scene ID），CLI 可重复传 `--mock-scene`，测试中心可用逗号分隔。每个 Scene 预检相同的 setup、verify 和 reset 引用，串行使用新的环境、单独消耗该段预算。报告和异常带运行段；复现和导出绑定原段的 Mock，不能用另一段的响应证明复现。运行或清理失败时，未开始的段标为跳过。整个任务仍受 `runnerTimeoutSeconds` 上限约束。不能和单个 `mockSceneId` 一起传入。用 `mockDelayMsByScene: { "slow": 450 }` 在指定 Scene 的 HTTP 夹具中加入 0–5000 毫秒延迟，不改 Scene 规则、不增加 WS 延迟。只有完成的 HTTP 响应才记录最终状态及耗时。

Chromium 的单 Mock 任务可显式设置 `crashRestarts: 1`（最多 2）。只有已记录 renderer Crash、没有未确认动作且清理完成才开启新环境，复用原起点验证和**剩余**预算，不重放原操作。Flutter App 退出或 VM 断开时留证停止；不能确认宿主夹具已清理时不重启。

## 证据与回归

报告在宿主的 `.flutter-pilot/reports/<runId>/report.html`。状态 `completed` 不等于无异常；分别看测试发现与 `cleanup`。覆盖率是已发现的可执行操作中的实际覆盖，不代表所有页面、代码或业务分支已验收。报告以脱敏分组区分同一路由与其 Tab、弹窗等交互状态；未知路由则按结构近似分组。探测类告警（白屏、长 Loading、请求频繁、页面反复导航、内存趋势等）需要结合证据复核。Flutter 输入等待期间仍探测 UI isolate 的事件循环；调试连接丢失不等于确认 App 退出。Flutter 错误监听随 UI 代次更新，旧代次的事件不计入当前任务；异常栈仅保留有限的应用符号，不记录本机源码路径。已隔离的 WS 异常关闭保留关闭码，不保存原因正文；Web 不跟随服务端重定向，另识别本地页面的重复导航。为保证结果可追溯，始终保存操作轨迹（可显式设置 `evidence.trace: true`）；轨迹不保存临时控件 ref 或实际输入字符串。网络凭证只保留脱敏摘要，不包含请求正文或认证头。通过起点验证后，Flutter 的原始 HTTP/WS 数据滚动保留，长跑不会只因累计已完成的流量越过旧的原始证据上限而停测；未匹配请求、超大单次载荷或并发资源超限仍阻断。报告注明摘要采集或存储遗漏，并限量展示已采样的状态、网络和内存趋势。默认仅在异常时采集截图，可设置 `evidence.screenshots: "off"`。涉及 Scene 秘密输入的快照禁止截图；只对合成数据宿主启用。异常详情保留首末及有界触发路径样本，报告不会补造未采集的证据。

用户明确提出复现后，调用 `replay_monkey_issue`。检查有效 profile、Scene、测试定义和设备的一致性；Flutter 还检查本地入口与可用的依赖锁。不能替代对整个宿主构建产物/应用版本的检查。回放检查每步派发及结果回执、目标身份、路径和同一异常签名；轨迹不完整、未复现或目标歧义时不猜测点击。成功后可用 `minimize_monkey_issue` 生成预算内的最短已验证路径，再调用 `export_monkey_case` 导出草稿。任何候选路径出现未确认操作或未确认清理时停止缩减，不用早先成功覆盖。导出以已复现且清理确认的实际轨迹为准。不直接写入正式库；Flutter 归档需要已验证的稳定 ValueKey，Web 优先使用稳定 testId，也可复用当前 Scene 快照内已有、由 Chromium 验证唯一且指向命中控件的 role/name。不会将页面文字自动持久化为定位器。运行时错误可使用 `expect.noRuntimeErrors`。白屏和长 Loading 可以生成 v3 独立运行器的 `expect.noVisualStall: { "kind": "blank" | "loading", "durationMs": 600 }`，在动作后采样判断是否持续异常（250–120000 毫秒）；其他异常可能需要补业务断言。匹配等待期间只读刷新页面，不重派发已确认操作。按可见能力探索清空输入和聚焦控件的真实按键。Chromium 支持同源有效历史返回、下拉选择和原生范围输入拖动；Flutter 支持已命中手势区域的拖动、双指缩放与旋转。Chromium 支持在测试配置中通过 `webViewport` 固定视口、在 Monkey profile 中通过 `webLocale` 固定语言；显式开启 `webRotateViewport: true` 后可交换非正方形视口的宽高并确认实际布局。系统弹窗和真机操作不视作已覆盖。Web 可探索首层同源且可见的 iframe；嵌套、跨域、不在命中范围内及无法识别的自绘控件不视作覆盖。

专项验证：`npm run test:monkey`。已准备浏览器依赖时运行 `npm run test:monkey:web`；Flutter 示例需离线依赖和明确专用设备 `PILOT_E2E_DEVICE=<id> npm run test:monkey:flutter`。这些脚本构造临时宿主，不访问生产服务。

Flutter 示例可用 `--gestures` 检查可见手势处理回执；`--isolate-probe` 验证独立 Dart isolate 的回环探测（不证明任意 isolate 全局禁止出网）；`--native-probe --webview-probe` 测试示例中的原生及嵌入式 WebView 回环适配器与未声明路径拒绝，不证明任意 SDK 或第三方 WebView 均已隔离；`--channel-preflight-failure` 验证错误声明阻止启动。用 `--fault=overflow|dispose|blank|loading|loop|hang|expected|missing|exit|unhandled|ws-close|heap|network-volume` 单独运行相应的合成异常宿主（每次传其中一个值）。用 `--egress` 在本地监听端验证业务启动屏障，用 `--regression` 验证草稿在缺陷存在时失败、移除缺陷后通过。长测用 `npm run test:monkey:soak`，分别为 iOS、Android 指定专用设备；单独执行某端可给对应专项脚本传 `--soak`。

Flutter：`--lifecycle` 在准备好私有 Appium 的模拟器上验证实际前后台、方向和 Android 返回，`--compare-modes` 比较固定宿主相同步数的随机和智能覆盖，同时跑五种模式并检查临时控件更换、遮挡、禁用；`--disconnect-vm` 在专用宿主中仅切断 Runner 的调试连接，检查分类及不重试。另用 `--multi` 走正常、预期失败、空数据及延迟 Mock；`--recover` 核对 Scene 恢复；`--reduce` 验证可减少真实操作的路径；`--fault=blank --visual-regression` 验证白屏草稿在缺陷/修复构建上的失败/通过。Chromium：`--owned-server` 验证 Runner 启停配置中的本地静态服务；`--headed` 实跑可见性事件、确认 Service Worker 未注册且未匹配请求未到达监听端；`--business` 运行五种模式、合成删除/退出/重复提交、临时控件替换和响应式视口；`--network-diagnostics` 核对本地 WS 异常关闭、重复导航和重定向拒绝；`--heap` 验证内存趋势告警；`--role-regression` 核对角色定位器唯一性并实跑导出的回归用例；`--report-ui` 在真实浏览器用一次性配置派发任务并打开各终态的最终报告。独立 Cursor 测试可运行 `npm run test:monkey:ide`，使用专属临时用户目录，验证关闭 IDE 后恢复同一任务，不安装或重载日常窗口。
