# Monkey 智能探索测试

Monkey 在独立进程里对可发现、可操作的控件执行真实输入。Agent 负责选项目、配置和证据审阅，不参与逐步点击。

**项目边界**：插件和 MCP 只提供能力与配置。App 连哪个环境、用什么账号、能否下单或删除数据，都由宿主项目决定和管理。Monkey 默认不按“下单”“删除”“转账”等名称过滤，这些操作会真实发生。需要跳过指定控件时，填写下方的忽略名单。接入已运行的 App 另外支持宿主配置 `monkeyLive`。

## 规划式探索与应用边界

未指定模式时使用 `planned`。保留显式 `random`、`smart`、`scenario`、`stress`、`hybrid`。随机模式在正常探索中均匀选择，确认低收益循环后优先寻找其他分支，获得新覆盖后恢复随机。压力模式保留同页有意重复。每次运行及每个 Mock 段独立建图。

规划任务默认分配 10% 预探索、80% 深度探索和 10% 压力与边界测试。按时间或步数分配，双预算先到为止。已知外跳最多预留 2% 总预算，优先来自压力阶段。仅可在最终阶段执行当前仍可唯一定位的延后目标，每个目标最多一次。探索和预定压力目标完成后可提前结束。

在工作台「Monkey 配置」或测试中心设置 `planning.scanPercent`、`planning.stressPercent`、`planning.focus`、`deferTargets`。一次性参数优先于 Profile 和项目默认值。规划字段逐项覆盖，重点列表整体替换。延后标识合并，重合时忽略名单优先。

重点入口四选一。Flutter 使用 `entry.widgetKey`，支持字符串和整数。Web 使用 `entry.testId`。路由用 `entry.route` 匹配观测路径。Scene 使用 `entry.action` 和只读 `entry.verify`，可选 `entry.start`，或复用入口开头的正向只读等待作为起点。Scene 入口每个运行段尝试一次实际派发，不切换 Mock。选 `weight`（1–100）或 `targetSeconds`，仅步数任务用权重。目标时长超过深度探索预算时，预检返回配置错误。

```bash
npm run pilot-debug -- monkey run --project /path/to/host --mode planned --duration 1800
npm run pilot-debug -- monkey plan --project /path/to/host --duration 3600 \
  --focus '[{"name":"交易","entry":{"widgetKey":"trade_tab"},"targetSeconds":1800}]' \
  --defer-targets '{"widgetKeys":["open_system_settings"]}'
```

规划或定向测试先用 `plan_quick_monkey`（高级入口用 `preflight_monkey`）查看生效预算、阶段分配和重点入口。Agent 启动前展示时长或步数、重点及权重或目标时长。用户尚未约定时先让用户确认或调整，再用原参数派发，并可传 `confirmedPlanHash` 核对预检返回的 `definitionHash`。指定了 `seed` 时，修改或移除它后须重新预检才能使用计划确认。工作台和测试中心的预检会展示同一份计划。最终 HTML 先列异常、已执行与跳过步数、未确认的重点及计划与实际对照，异常详情包含已采集的时间线、现场截图和网络记录。

`plan_quick_monkey` 和 `preflight_monkey` 返回 `review`、结构化预算及静态校验。独立 Runner 运行后写入 `explorationPlan`，测试中心和 `get_monkey_run` 展示当前阶段、模块、覆盖、脱困和调整。已有 GUI 或 CI 显式运行入口仍可直接派发。权重影响相对预算，入口不可达、分支耗尽和动态分配会影响实际用时。覆盖率以本轮已发现的状态与动作为分母。保留现有原始重复计数，同时区分必要导航、主动压力和低收益重复。旧任务仍可读取原有报告和证据。配置或页面与操作签名不匹配时，复现返回 `EDIT_CONFLICT`。

最终报告沿用提交计划的阶段预算，包括启用的设备后台切换或浏览器可见性切换。重点 Scene 已执行的步骤和耗时在终点未通过验证时仍会展示。异常列表按异常类型链接到详情，运行中断时首页会标明证据只保留到最后一次持久化。

正常结束原因包括 `COVERAGE_EXHAUSTED` 和 `BUDGET_EXHAUSTED`。存在未覆盖目标且无已验证路径时为 `NO_REACHABLE_FRONTIER`，脱困上限为 `LOOP_ESCAPE_EXHAUSTED`。Flutter 通过 VM 生命周期观测前台。已具备原生控制且能确认原进程时，最多尝试一次切回。无法确认前台时报告 `APP_FOREGROUND_LOST` 并停止。Web 继续使用浏览器隔离；延后规则不放开外网。Live 沿用已运行进程和现有控制权限。

## Monkey 一句话测试（One-Prompt Monkey）

在已有测试启动项的宿主项目中，打开接入 Flutter Pilot MCP 的 Agent 并输入：

> 帮我对当前项目跑一下 Monkey 测试，先跑 100 步。

Agent 通过 `list_sessions` 找到当前项目，再调用 `quick_run_monkey`。只想检查条件时用 `plan_quick_monkey`。工作台的「测试 → Monkey 测试」和独立测试中心可直接选「自动选择」。终态报告由本机默认浏览器打开，状态查询和测试中心保留同一份 HTML 的入口。可以用 `openReport: false` 关闭自动打开，例如在 CI 中。

自动入口复用唯一匹配的平台 Profile 或已有宿主测试启动项。没有保存 Profile 时，从已有用例、套件和 Scene 选取可信的 Mock 与起始操作，也支持明确指定 Mock 或动作。没有验证动作时，Runner 在隔离启动及可选 setup 后，以只读观测确认稳定、可操作的起点。连续三次观测一致后才探索，采样窗口有界。起点不稳定、白屏、持续加载或运行时错误可能使任务在零步结束。若指定登录后或进入某业务页面，Agent 应选择有明确前提的动作和匹配的正向验证。探索可沿宿主导航离开起始页面。复现临时起点时必须重新观测到原起点。

- Flutter 自启动需要 `strict_mock` 启动项和 Mock Scene，不需要额外的隔离声明。没有严格 Mock 入口时用 `live: true` 接入已运行的 App。自动复用启动项指定设备，或唯一的「Flutter Pilot Test」iOS 专用模拟器。用户发起运行时可启动这台已有模拟器，查看计划时只读。Android 使用已登记的专用模拟器 ID。
- Web 使用独立测试启动项的本地入口，复用已登记的静态资源清单。没有清单时，从构建产物或本地服务查出实际路径，一次性传入 `webAssets`（测试中心「高级选项」也可填写）。入口与分离的 JS、CSS、字体等都应列出。其他请求仍由静态 Mock 接管，未匹配请求被阻断。
- 多个配置、Mock 或起点同样适用时，按 Agent 提示选择已有资源。运行不需要创建 Monkey Profile、Monkey 专属动作或正式 Test Case。
- 完成后在 `get_monkey_run` 同时检查终态、清理状态、`analysis.findings`、`analysis.coverage` 和报告路径。每项异常的证据可通过报告或 `get_monkey_issues` 查看。

CLI 在插件源码仓库运行，`--project` 指向宿主根目录。可执行的 MCP 参数见宿主随包的 `docs/example/monkey-quick.json`。

```bash
npm run pilot-debug -- monkey plan --project /path/to/host
npm run pilot-debug -- monkey quick --project /path/to/host --steps 100
```

### Flutter：人工登录和保留现场

> 在专用模拟器跑 100 步 Monkey，等我手动登录，跑完先别关 App。

在「测试中心 → Monkey 测试 → 高级选项」也能选择启动方式、登录方式、探索完成后的处理。默认新建隔离会话，探索完成后清理。仅限已接入严格 Mock 的单场景 Flutter 测试宿主。

1. 新建时传 `manualLogin: true`。Runner 建立隔离后进入 `waiting_login`，不执行自动 setup、reset 或探索输入。Agent 用 `list_sessions.monkeySessions` 或 `get_monkey_run` 告知平台、设备 ID 和 runId。你在指定模拟器里完成登录，进入目标页。不要把密码或验证码发给 Agent。严格 Mock 会话不连外网，真实人机验证请用下文的接入模式。
2. 如果已有等待中的会话，说「只接续这台模拟器上的 Monkey，不要启动新 App」。`existingOnly: true` 只允许附加可选 `deviceId`，仅返回匹配的原任务；不改变预算，不自动确认，找不到就停止。也可从测试中心任务列表直接选择对应设备和 runId。这种会话不会接管普通 Debug App、真机或日常浏览器，需要时见下文「接入已运行的 App」。
3. 你明确确认后，Agent 用 `resume_monkey_run` 传原 sessionId、runId、`handoff.deviceId` 和 `phase: login`，或点击「已登录，验证并探索」。继续同一进程，先复查隔离，再执行只读 verify 或稳定性观测。人工确认或页面稳定本身不能证明已登录，指定业务起点时应提供已有的登录后正向验证。人工模式不采集 Monkey 截图。
4. `holdAfterRun: true` 在正常探索完成后进入 `waiting_release`，确认 `phase: release` 或点「关闭并生成报告」才结束。等待期间保留设备租约和隔离环境，每阶段最多 30 分钟，仍受整个 Runner 保护时限约束。取消、失败、超时走清理；不是永久驻留。普通暂停仍按原方式继续。

CLI：`monkey quick --manual-login --hold-after-run --steps 100`，只选择已有会话用 `monkey quick --existing-only --device DEVICE`；人工确认用 `monkey resume --run-id ID --device DEVICE --phase login`，结束保留用 `--phase release`。均可指定 `--project`。两个布尔选项也可以写在 Profile 或 `monkeyDefaults` 中。

**测试入口由补丁生成**：源码里没有 `entry` 指向的文件时，`plan` / `quick` 返回 `INVALID_SUITE` 并给出缺失路径。在测试启动项配置 `isolatedHost`（见随包 `docs/example/isolated-launch.json`），Runner 会在临时副本应用补丁，不改开发目录。Monkey 只应用没有 `suites` 限制的补丁。已自行准备副本的旧脚本需在副本中移除 `isolatedHost`，避免重复应用。

**起点控件通过但运行时断言失败**：旧报告可能显示 `ASSERTION_RUNTIME_ERROR`。Flutter 探索前捕获异常时记录 `MONKEY_START_RUNTIME_ERROR`、第 0 步的 `FLUTTER_ERROR` 及可用的脱敏类型和栈摘要，不将其判为登录失败或忽略。先查异常详情与启动夹具，不自动重新登录或重试。普通业务用例的断言规则不变。

## 工作台配置

在 Flutter Pilot 顶部打开「Monkey 配置」。

- **项目默认值**设置自动选择用的 Mock Scene、公共 Scene、起始/验证/恢复动作、登录方式与平台条件。
- **Profile**可新增、编辑或移除 Flutter / Web Profile，包括探索模式、预算、策略权重、证据、异常阈值、合成输入、Mock 延迟和平台选项。
- **接入限制**按需维护 `monkeyLive`。**忽略控件**维护项目共用名单。
- **单次运行**可切换自动选择与高级参数，用「检查配置」做只读预检，或显式开始探索。设备、随机种子、串行 Mock 等参数只对当次请求生效。登录、暂停、取消和任务报告仍可在 Monkey 测试中心查看。已打开的测试中心可点「重新读取配置」刷新 Profile。

前三类项目设置写入 `.flutter-pilot/monkey.json`。可以在工作台直接打开文件，编辑保存后点「从文件重新读取」。文件内容会用运行器的参数规则校验，格式错误时修复后重读，外部修改冲突时先重新读取。未创建该文件时兼容 `.flutter-pilot/tests/index.json` 的 `launch` 或旧版 `.flutter-pilot/suites.json` 中的 `monkeyDefaults`、`monkeyProfiles`、`monkeyLive`。首次保存或打开配置文件会带入这三项旧值。文件存在后，以该文件的三项配置为准。新任务读取保存值，执行中的任务继续使用原快照。工作台配置可以先保存，运行仍按已有测试启动配置预检。

完整项目文件见 [monkey.json](../resources/testing/docs/example/monkey.json)。

### 项目默认值示例

自动选择读取 `monkeyDefaults` 的字段。

Flutter：

```json
{
  "mockSceneId": "debug_boot"
}
```

Web（路径应与静态服务实际文件匹配）：

```json
{
  "webAssets": ["/", "/app.js", "/styles.css"]
}
```

也可用 `setup`、`verify`、`reset` 引用已存在的 Scene action。项目提供明确默认值时，「自动选择」优先采用该默认值。指定已保存 Profile 可沿用高级配置。

## 忽略指定控件

在「测试中心 → Monkey 测试 → 高级选项」输入要忽略的标识，每行一个。Flutter 分别填写字符串或整数 `ValueKey`，Web 填写 `data-testid`、`data-test-id` 或 `test-id` 的属性值。标识精确匹配且区分大小写，Flutter 的字符串 `"42"` 和整数 `42` 分别匹配。给容器填写标识会排除容器内的控件，重复标识全部生效。

在 Flutter Pilot 顶部打开「Monkey 配置 → 忽略控件」。Flutter 区域选择字符串或整数后添加 ValueKey，Web 区域添加 test-id。点击要删除的标识旁的「移除」，然后点「保存忽略名单」。也可点击「打开配置文件」直接编辑宿主根目录的 `.flutter-pilot/monkey-ignore.json`，保存后点「从文件重新读取」更新页面。首次打开配置文件会创建空名单。保存后下次运行自动读取，正在运行的任务继续使用启动时的名单。文件可省略或保存空数组。格式错误时 Monkey 会在派发前报出文件名，修正后可重新预检。

```json
{
  "widgetKeys": ["monkey.delete", "42", 42],
  "testIds": ["delete", "confirm-delete"]
}
```

已有 `.flutter-pilot/tests/index.json` 中的 `launch.monkeyIgnoreTargets`（旧版 `.flutter-pilot/suites.json` 顶层）仍会与独立文件合并。已保存 Profile 和单次 MCP 请求继续通过 `ignoreTargets` 添加标识。CLI 可用 `monkey quick --file request.json` 或 `monkey run --file request.json` 传单次名单。

Flutter 自启动、接入运行中的 App 和 Web Monkey 都使用这份名单。开始前可用 `plan_quick_monkey` 或 `preflight_monkey` 查看合并结果。Monkey 会跳过命中的探索候选，并在输入派发时重新检查。起始或恢复 Scene 若要操作已标记的目标，该步骤会返回 `MONKEY_TARGET_IGNORED`，可选用其他起始或恢复动作。普通手动操作与单独运行的 Scene、Test Case 仍按原配置执行。

## 接入已运行的 App

需要真实后端、人机验证、真机，或不希望 Monkey 开关 App 时，用 `live: true`。Monkey 只连接你已打开的 Debug App，不启动、不重启、不关闭它。环境和账号沿用 App 当前状态，默认不限制任何操作。

运行步骤：

1. 用平时的方式打开 Debug App，并在 IDE 连接它。IDE 里的 Mock 开关保持你的设置。
2. 对 Agent 说「在这台设备上接入当前 App 跑 Monkey」，对应 `quick_run_monkey({sessionId, live: true, deviceId})`。测试中心在「启动方式」选「接入已运行的 App」，再填设备 ID 和 VM 地址。CLI 用环境变量传地址：`PILOT_VM_URI=… pilot-debug monkey quick --live --device ID`。
3. 默认进入 `waiting_login`，显示平台、设备 ID 和 runId。你在 App 里完成登录和人机验证，进入要测的页面，再确认开始。已经登录时可传 `manualLogin: false` 直接开始。指定了 `setup` 动作且没有设置 `manualLogin` 时也不等待。
4. 探索结束只断开连接，App 保持打开。

可以复用 `setup`、`verify`、`reset` 引用的 Scene 动作。截图按 `evidence.screenshots` 采集，默认仅在异常时保存。截图可能包含账号信息，不需要时设为 `"off"`。

### 可选：由宿主限定范围

`monkeyLive` 完全可选，由宿主手动填写和维护，插件不会自动生成。在工作台「Monkey 配置 → 接入限制」填写，保存到 `.flutter-pilot/monkey.json` 的 `monkeyLive`。每个字段都可省略，不填就不限制：

```jsonc
"monkeyLive": {
  "denyActions": ["wallet", "退出登录"],
  "allowedHosts": ["api.example.com"],
  "allowedWrites": [{ "method": "*", "path": "/v1/orders/*" }]
}
```

- `denyActions`：按控件文字、Key 或 testId 包含匹配，不区分大小写。命中的控件不参与探索。
- `allowedHosts`：填写后才启用请求拦截。值为准确域名，不支持通配符。Dio 只放行这些域名的 GET、HEAD、OPTIONS 请求，其余返回 403。
- `allowedWrites`：需与 `allowedHosts` 一起使用，列出允许的写接口。`method` 可用 `*`，`path` 支持 `*` 通配。只填 `allowedHosts` 时写请求全部拦截。

启用 `allowedHosts` 后，每次操作前会核对 `dart:io` 请求记录。发现未放行的写请求已离开 App 时，任务以 `LIVE_WRITE_ESCAPED` 停止，状态为待确认。拦截只覆盖 Dio，不含 WebSocket、WebView 和原生 SDK，也可能让页面显示失败提示。它与 IDE Mock 同时开启的组合尚未验证，建议二选一。

宿主没有严格 Mock 入口时，在同一 `launch` 声明 `"runtime": "vm_mock"` 和 `"startupPolicy": "after_attach"`。已有 `strict_mock` 配置的宿主不用改。

功能限制：

- 不支持 Monkey 自带的 Mock 选场、崩溃重启和 Appium 设备生命周期。
- 接入模式无法把 App 恢复到原起点，因此不支持复现、缩减和导出。
- App 断开或重启时任务停止，结果未确认的操作不会重放。
- VM 地址含访问令牌，只交给本机 Runner，启动后立即删除，不写入报告。

## 手动和高级配置

1. 在现有 `.flutter-pilot/scenes/` 中准备 Mock 和起点。可选的 `setup` 复用登录或模块导航；必需的 `verify` 仅包含 `wait_for_widget`，至少一项确认控件实际存在，不能只断言控件缺席。可选的 `reset` 用于探索受阻时恢复，之后重新执行 verify。业务模式 `scenario` 需要 setup。
2. Flutter 复用严格 Mock 独立启动和专用模拟器（iOS 使用明确 UDID，Android 使用专用模拟器 ID）。设置 `mockSceneId` 即可。原生 SDK、后台 isolate 和 WebView 三个通道的状态从 `launch.network.channels` 推导：已注册对应来源（`native_startup`、`background_isolate`、`webview`）的按 `loopback_fixture` 处理，启动时必须完成回环探测；未注册的按 `disabled` 记录。旧配置中的 `flutterIsolation` 和 `flutterChannels` 仍可使用，显式填写的 `flutterChannels` 与注册情况不一致时停止。严格 Mock 只阻断 Dart HTTP 出网，**不是设备防火墙**，未注册通道的流量不受控制。
3. Web 使用项目独立测试配置的本地 `webUrl`。如有测试启动项，由独立 Runner 使用；否则提前启动本地测试服务。将入口和静态文件精确路径登记为 `webAssets`，例：`["/", "/app.js", "/styles.css"]`。仅无查询串的已声明文件允许从本地服务读取；其他 HTTP 请求由 Scene 静态 Mock 返回，未匹配时阻断。WebSocket 仅为声明的 Scene WS URL 建立本地连接，无真实上游。外部导航受限，不继承日常浏览器 Profile。动态响应、重定向式 Mock、依赖热更新或 SSR/API 直连的宿主不适合直接运行。
4. 在工作台「Monkey 配置 → Profile」编辑 `monkeyProfiles`，也可一次性提供参数。宿主手册的 `example/monkey-profiles.json` 展示两端的 profile 字段，将 Scene ID 替换为宿主实际定义。

## 启动及控制

| 入口         | 操作                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| Agent / MCP  | 一句话走 `quick_run_monkey`。高级流程使用 `list_monkey_profiles` → `preflight_monkey` → `run_monkey`。 |
| 工作台       | 测试 → Monkey 测试，使用当前项目的配置，可检查环境、派发或查看运行报告。                               |
| 独立测试中心 | Monkey 测试，选择已保存配置或「一次性配置」，查看历史、实时进度、异常和页面图，可暂停、继续或停止。    |
| CLI          | 从 Flutter Pilot 仓库运行下列命令；`--project` 指宿主根目录。                                          |

```bash
npm run pilot-debug -- monkey run --project /path/to/flutter-host --profile flutter-monkey --duration 1800
npm run pilot-debug -- monkey run --project /path/to/web-host --profile web-monkey --mode smart --steps 10000 --seed 77
npm run pilot-debug -- monkey run --project /path/to/web-host --profile web-monkey --steps 100 --mock-scene normal --mock-scene empty --mock-scene failure
npm run pilot-debug -- monkey status --project /path/to/web-host --run-id <runId>
npm run pilot-debug -- monkey replay --project /path/to/web-host --run-id <runId> --issue-id <issueId>
```

CLI 用 `monkey --help` 查看子命令参数；`run` 和 `preflight` 可用 `--file` 读一次性 JSON，重复 `--mock-scene` 会替换其中的选场方式。冲突与不适用的参数直接报错。测试中心的一次性配置填写现有 Scene ID / Action ID，不写回项目；高级选项可调整策略权重、证据、Flutter 专用设备、设备生命周期开关，或 Web 静态资源和浏览器显示方式。项目运行类型取自已有测试启动项。

仅指定步数不会自动加上 30 分钟预算；同时指定步数和时长时取先达到的预算。未指定时采用配置的预算，没有配置则默认探索 30 分钟；独立运行器默认有 4 小时保护上限，包含启动和暂停，可通过 `runnerTimeoutSeconds`（CLI `--runner-timeout`、测试中心高级选项，1–14400 秒）缩短。到达上限标记为 `MONKEY_RUNNER_TIMEOUT` 并清理，不算完成步数预算。默认模式为 `planned`。显式 `hybrid` 使用默认权重 60/25/15。每次运行记录实际种子，但相同种子不会消除网络时序、动画或宿主状态差异。可配置合成输入、长度限制、允许的正常轮询路径与面向健康探测的阈值。不要在自定义输入中使用秘密。

预检不运行起始 Scene，不等于环境实测通过。Flutter 预检只读检查模拟器、SDK 和所请求的私有 Appium；启动时另外确认夹具握手和进程归属。Web 预检只读核对独立 Runner 的浏览器安装凭证和本地启动配置；未准备时显示 `preparationRequired`，由显式派发的独立任务准备浏览器；启动时另行检查实际服务和隔离。Runner 自启动服务的就绪探测和 Web 静态资源仅直连回环，不使用系统代理或跟随重定向。就绪地址重定向时，在零步停止并记录环境异常。派发后使用 `get_monkey_run` 查询任务。暂停发生在步骤边界，不计入探索时长，但独立运行器保护上限仍计时；跨 Mock 暂停不会启动下一段。取消后仍需等待并核对清理结果。遇到漏 Mock、登录刷新循环、隔离失败或操作结果未确认时，先核对证据，不自动重试原操作。关闭派发客户端不会主动停止独立进程。

### 可选 Flutter 设备生命周期

默认不使用 Appium。在已准备私有 Appium 的专用模拟器上，可开启 `flutterDeviceLifecycle: true`，也可在 CLI 加 `--device-lifecycle`，或在测试中心高级选项开启。旋转可用于压力探索，切后台仅在最终外跳阶段执行。旋转要求设备和 Flutter 布局都达到目标方向，运行结束恢复原方向；短暂离开前台后只允许恢复原有的所属进程。Android 返回仅在能确认存在可返回的路由时尝试，不能确认新路由便停止；iOS 使用可见的 App 返回控件。原生系统弹窗不自动应答。Appium 未准备时可另行运行 `npm run pilot-debug -- prepare-permissions`，预检及探索本身不安装驱动。

### 可选 Web 页面可见性

设置 `webCycleVisibility: true` 和 `headless: false`，或 CLI 使用 `--headed --page-visibility`，也可通过测试中心高级选项开启。所有模式只在最终外跳阶段使用同一隔离 Context 内的空白标签页。只有 Chromium 真实报告页面先隐藏再恢复可见才算执行成功；不把失焦当成隐藏，也不伪造事件。未确认的结果停止该路径，不自动重试。此模式仍使用一次性 Chromium Profile、阻断出网代理和 Scene 拦截，不触碰日常浏览器。

## 多 Mock 和崩溃处理

使用 `mockSceneIds`（2–8 个不同的 Scene ID），CLI 可重复传 `--mock-scene`，测试中心可用逗号分隔。每个 Scene 预检相同的 setup、verify 和 reset 引用，串行使用新的环境、单独消耗该段预算。报告和异常带运行段；复现和导出绑定原段的 Mock，不能用另一段的响应证明复现。运行或清理失败时，未开始的段标为跳过。整个任务仍受 `runnerTimeoutSeconds` 上限约束。不能和单个 `mockSceneId` 一起传入。用 `mockDelayMsByScene: { "slow": 450 }` 在指定 Scene 的 HTTP 夹具中加入 0–5000 毫秒延迟，不改 Scene 规则、不增加 WS 延迟。只有完成的 HTTP 响应才记录最终状态及耗时。

Chromium 的单 Mock 任务可显式设置 `crashRestarts: 1`（最多 2）。只有已记录 renderer Crash、没有未确认动作且清理完成才开启新环境，复用原起点验证和**剩余**预算，不重放原操作。Flutter App 退出或 VM 断开时留证停止；不能确认宿主夹具已清理时不重启。

## 证据与回归

报告在宿主的 `.flutter-pilot/reports/<runId>/report.html`。状态 `completed` 不等于无异常；分别看测试发现与 `cleanup`。覆盖率是已发现的可执行操作中的实际覆盖，不代表所有页面、代码或业务分支已验收。报告以脱敏分组区分同一路由与其 Tab、弹窗等交互状态；未知路由则按结构近似分组。探测类告警（白屏、长 Loading、请求频繁、页面反复导航、内存趋势等）需要结合证据复核。Flutter 输入等待期间仍探测 UI isolate 的事件循环；调试连接丢失不等于确认 App 退出。Flutter 错误监听随 UI 代次更新，旧代次的事件不计入当前任务；异常栈仅保留有限的应用符号，不记录本机源码路径。已隔离的 WS 异常关闭保留关闭码，不保存原因正文；Web 不跟随服务端重定向，另识别本地页面的重复导航。为保证结果可追溯，始终保存操作轨迹（可显式设置 `evidence.trace: true`）；轨迹不保存临时控件 ref 或实际输入字符串。网络凭证只保留脱敏摘要，不包含请求正文或认证头。通过起点验证后，Flutter 的原始 HTTP/WS 数据滚动保留，长跑不会只因累计已完成的流量越过旧的原始证据上限而停测；未匹配请求、超大单次载荷或并发资源超限仍阻断。报告注明摘要采集或存储遗漏，并限量展示已采样的状态、网络和内存趋势。默认仅在异常时采集截图，可设置 `evidence.screenshots: "off"`。涉及 Scene 秘密输入的快照禁止截图。异常详情保留首末及有界触发路径样本，报告不会补造未采集的证据。

用户明确提出复现后，调用 `replay_monkey_issue`。检查有效 profile、Scene、测试定义和设备的一致性；Flutter 还检查本地入口与可用的依赖锁。不能替代对整个宿主构建产物/应用版本的检查。回放检查每步派发及结果回执、目标身份、路径和同一异常签名；轨迹不完整、未复现或目标歧义时不猜测点击。成功后可用 `minimize_monkey_issue` 生成预算内的最短已验证路径，再调用 `export_monkey_case` 导出草稿。任何候选路径出现未确认操作或未确认清理时停止缩减，不用早先成功覆盖。导出以已复现且清理确认的实际轨迹为准。不直接写入正式库；Flutter 归档需要已验证的稳定 ValueKey，Web 优先使用稳定 testId，也可复用当前 Scene 快照内已有、由 Chromium 验证唯一且指向命中控件的 role/name。不会将页面文字自动持久化为定位器。运行时错误可使用 `expect.noRuntimeErrors`。白屏和长 Loading 可以生成 v3 独立运行器的 `expect.noVisualStall: { "kind": "blank" | "loading", "durationMs": 600 }`，在动作后采样判断是否持续异常（250–120000 毫秒）；其他异常可能需要补业务断言。匹配等待期间只读刷新页面，不重派发已确认操作。按可见能力探索清空输入和聚焦控件的真实按键。Chromium 支持同源有效历史返回、下拉选择和原生范围输入拖动；Flutter 支持已命中手势区域的拖动、双指缩放与旋转。Chromium 支持在测试配置中通过 `webViewport` 固定视口、在 Monkey profile 中通过 `webLocale` 固定语言；显式开启 `webRotateViewport: true` 后可交换非正方形视口的宽高并确认实际布局。系统弹窗和真机操作不视作已覆盖。Web 可探索首层同源且可见的 iframe；嵌套、跨域、不在命中范围内及无法识别的自绘控件不视作覆盖。

专项单元与协议验证运行 `npm run test:monkey`。Chromium 忽略名单专项使用 `npm run test:monkey:web -- --ignore-targets`。Web 使用 `npm run test:monkey:web -- --quick --report-ui`，Flutter 使用 `PILOT_E2E_DEVICE=<id> npm run test:monkey:flutter -- --quick`，独立 Cursor 使用 `npm run test:monkey:ide -- --quick`。这些实测使用临时合成宿主。去掉 `--quick` 可回归高级入口。

Flutter 示例可用 `--gestures` 检查可见手势处理回执；`--isolate-probe` 验证独立 Dart isolate 的回环探测（不证明任意 isolate 全局禁止出网）；`--native-probe --webview-probe` 测试示例中的原生及嵌入式 WebView 回环适配器与未声明路径拒绝，不证明任意 SDK 或第三方 WebView 均已隔离；`--channel-preflight-failure` 验证错误声明阻止启动。用 `--fault=overflow|dispose|blank|loading|loop|hang|expected|missing|exit|unhandled|ws-close|heap|network-volume` 单独运行相应的合成异常宿主（每次传其中一个值）。用 `--egress` 在本地监听端验证业务启动屏障，用 `--regression` 验证草稿在缺陷存在时失败、移除缺陷后通过。长测用 `npm run test:monkey:soak`，分别为 iOS、Android 指定专用设备；单独执行某端可给对应专项脚本传 `--soak`。

Flutter：`--lifecycle` 在准备好私有 Appium 的模拟器上验证实际前后台、方向和 Android 返回，`--compare-modes` 在固定宿主实跑六种模式并检查临时控件更换、遮挡和禁用；`--unexpected-background` 验证 Android 恢复原进程，加 `--without-native` 验证停止；`--disconnect-vm` 在专用宿主中仅切断 Runner 的调试连接，检查分类及不重试。另用 `--multi` 走正常、预期失败、空数据及延迟 Mock；`--recover` 核对 Scene 恢复；`--reduce` 验证可减少真实操作的路径；`--fault=blank --visual-regression` 验证白屏草稿在缺陷/修复构建上的失败/通过。Chromium：`--owned-server` 验证 Runner 启停配置中的本地静态服务；`--headed` 实跑可见性事件、确认 Service Worker 未注册且未匹配请求未到达监听端；`--business` 运行六种模式并核对合成删除/退出/重复提交、临时控件替换和响应式视口；`--network-diagnostics` 核对本地 WS 异常关闭、重复导航和重定向拒绝；`--heap` 验证内存趋势告警；`--role-regression` 核对角色定位器唯一性并实跑导出的回归用例；`--report-ui` 在真实浏览器用一次性配置派发任务并打开各终态的最终报告。独立 Cursor 测试可运行 `npm run test:monkey:ide`，使用专属临时用户目录，验证关闭 IDE 后恢复同一任务，不安装或重载日常窗口。
