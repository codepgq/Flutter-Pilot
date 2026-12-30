# 复用 Scene 操作的业务测试

## 选择业务用例的请求方式

宿主按业务目标保存用例。两个示例复用 `example_navigation/open_help`，可分别登记到宿主的测试库。已有用例无需迁移。

| 目标                                   | 用例顶层 `mode`      | 证据                                              | 示例                                                                          |
| -------------------------------------- | -------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------- |
| 高频回归流程和逻辑，构造成功或失败分支 | `mock_scene`（默认） | 对指定接口断言 `mocked: true`，核对预设响应和页面 | [help_mocked](../resources/testing/docs/example/tests/cases/help_mocked.json) |
| 上线前检查真实端到端流程               | `real_api`           | 核对实际请求和响应、原始推送及页面结果            | [help_real](../resources/testing/docs/example/help-real.json)                 |

`mode` 随用例保存。执行时选择对应的用例 ID。独立启动配置的 `vm_mock`、`strict_mock`、`offline_ui` 与用例的请求方式各自独立。仅省略顶层 `sceneId` 无法保证真实请求。

## 真实 API 与人工登录

Flutter 用例 v2、v3 均可声明 `mode`。省略或写 `mock_scene` 保留原有 Scene 行为，包括沿用已激活的场景。写 `real_api` 时，插件只读取操作依赖，暂停本目标 HTTP 和 WebSocket Mock，运行结束恢复先前的环境。不要设置用例顶层 `sceneId`、`mock`、注入事件、规则命中断言或热更新步骤。操作的 `action.sceneId` 仍然必填。

1. 宿主自行启动普通 Flutter Debug App 并选择账号和环境。选中已连接的 VM，按[真实请求示例](../resources/testing/docs/example/help-real.json)保存用例。真实提交可能改变服务端数据，取消不会回滚。
2. 工作台单条调试或 MCP `run_test` 均使用保存的用例模式。设置 `requiresLogin: true` 的用例在 setup 前停下，已登录也需确认一次。每次运行只接受一次确认。等待期间保持设备锁，不计入执行超时，可随时取消。
3. 用户在 App 内手动登录后点击「已登录，继续测试」，或明确通知 Agent 通过 `resume_test_run` 继续。确认本身不验证身份。需要核实登录状态时，由宿主在 setup 中等待已登录页面的稳定 Key。主流程在 setup 之后才建立网络基线。
4. 工作台或侧栏一键业务测试按所选套件运行。真实用例单独组批，在同一个已连接 App 中按顺序执行，复用当前状态，无逐例重启、启动夹具或注入。每条用例自行声明起点。失败、取消或断线停止后续步骤，查看统一 HTML 报告。独立 Debug 批次及 CLI 不接管已登录 App。

真实模式约束插件自身的规则。外部代理、宿主缓存、接入前的流量及未接入的客户端无法由插件证明。要验证实际请求，请断言本轮业务 HTTP 路径、状态、`mocked: false`，需要时关联原始 WS 消息和最终 UI。只验证页面不代表真实网络已经验收。

## 用例与操作

外部修改文件后，点击 IDE 侧栏项目名右侧的刷新图标，等同于工作台「刷新全部」。它会重读当前项目设置、启动配置、场景、测试用例和套件，同步已激活的 Mock，不执行测试。若提示任务占用，等待任务结束后再刷新。

Test Case 组合环境、操作和业务断言。Scene 操作负责登录、输入、点击、等待和滚动；同一个 `submit_order` 可以用于成功或余额不足测试。`run_scene_action` 的 `completed` 表示操作完成，`run_test` 的 `passed` 才表示用例全部通过。

| 定义      | 保存位置                          | 职责                                      |
| --------- | --------------------------------- | ----------------------------------------- |
| Scene     | `.flutter-pilot/scenes/`          | HTTP/WS Mock、共享 targets 和命名 actions |
| Test Case | `.flutter-pilot/tests/index.json` | 环境、前置流程、本轮 HTTP/WS/UI 关联断言  |
| Run       | 当前插件会话                      | 步骤、断言、耗时、失败证据及清理结果      |

## 在宿主项目创建第一条用例

打开工作台「测试 → 单条调试 → 使用手册」，或直接阅读宿主的 `.flutter-pilot/docs/README.md`。[使用手册](../resources/testing/docs/README.md) 以帮助页为例，介绍 Scene、HTTP 和 WebSocket Mock、UI 操作、断言、批次与报告。配套文件在宿主的 `.flutter-pilot/docs/example/`。项目初始化、打开手册和独立测试中心启动时用随包版本直接覆盖同名手册和示例，生成文件默认由 Git 忽略。将用例副本放入正式目录、替换实际 Scene ID 与 Flutter Key 并登记后，再刷新验证。SQLite 缓存由测试中心维护。

编写 UI 断言前可用 `get_interactive_elements` 探索当前页面，参阅[三通道调用示例](../resources/testing/docs/example/interactive-elements.json)。返回的临时引用仅在当前交互中使用。测试定义和 Scene 使用已验证的稳定选择器，操作后仍需核验 UI 及本轮网络证据。

在 Flutter Pilot 仓库构建后执行 `node dist/pilot-debug.mjs save-test --project DIR --file FILE`。FILE 指向完整单条用例副本。首次创建默认 v2，v3 新库加 `--test-version 3`。修改已有用例须附 `--revision HASH`，指纹从 CLI list、MCP list_tests 或上次保存结果取得。对应 MCP 工具为 `save_test`。独立测试中心表单、CLI 和 MCP 更新同 ID 的单条用例时共用项目写锁、版本校验和文件原子替换。遇到 EDIT_CONFLICT 先重读合并。

## 示例：把空列表复现变成回归用例

复用[首页刷新操作](scene.md#示例排查首页空列表)，在测试用例中引用已有操作，并配置本轮空列表 Mock。将以下两项分别作为验收条件：

- HTTP：本轮列表请求命中指定规则，生效响应中的业务列表为空。使用项目实际的字段路径，不能只检查 HTTP 200。
- UI：刷新结束后，空状态控件的稳定 Key 可见。若缺少可靠的定位依据，标记 UI 待验证。

已连接的应用可用 `list_tests` 找到用例，`run_test` 启动后通过 `get_test_run` 核对断言和清理结果。独立批次使用 `list_debug_tests`、`run_debug_suite` 和 `get_debug_batch`，从批次结果查看报告。不要用操作的 `completed` 代替测试的 `passed`。

## 流程图和用例迁移

目录模式中编辑一条已有用例或套件时按资源版本保存，其他条目的并发更新可保留。增删、重排、修改格式版本及批量编辑使用清单版本检查。跨页时点击“上游”回到父节点。选择共享节点后可比较关联用例的配置编号、环境与逐步执行统计，编号在当前查询内有效。

打开宿主项目测试中心，在业务流程图按名称、ID、标签 tags 或分组搜索。用例可写可选的 groupId，默认使用入口 Action Scene。点击分组查看共享路径，点击节点筛选关联用例，选择单例查看断言、事件、清理和最近一次报告。Action 详情展开公共调用，参数值脱敏。点击节点可折叠和展开分支。IDE 的来源详情可打开 Scene 和 Action 文件。历史记录按套件和执行实例筛选。单例运行可指定套件环境，多选按选择顺序逐项加入独立批次队列，队列容量 20，每个套件最多 100 次执行。

list_tests 和 list_debug_tests 支持 offset 和 limit（1–200），返回 totalTests，独立批次列表还返回 totalSuites。CLI list 可用 --offset 和 --limit。省略两个参数时保留全量返回，只传 offset 时默认每页 100 条。受信任工作区进入单条调试页或启动测试中心时会自动迁移旧 tests.json 和可选 suites.json。v1 的主操作和 setup 在 workflowId 唯一匹配健康 Scene action 时转为 v2。v2/v3 保留原始步骤。迁移先校验再发布整个目录，原文件作为回滚备份。只读 MCP、CLI list 无需触发迁移。

目录入口为 .flutter-pilot/tests/index.json，version 为 1，testVersion 为 2 或 3，launch 保存套件公共启动配置。cases 和 suites 是有序的 {id,file} 数组，对应同名子目录里的独立 JSON。用例和套件文件各自最多 2 MiB，资源 ID 与清单一致。手工增量编辑时先写资源，最后更新清单。测试中心编辑单条同 ID 用例时原子替换该文件，增删或重排时最后切换清单。独立中心在用户目录 .flutter-pilot/test-index 缓存完整用例 JSON、文件指纹和执行历史摘要。搜索支持中文、标签、分组及直接引用的操作、场景与套件 ID。SQLite 不可用时在内存查询。单例详情按当前套件筛选历史，统计 passed / (passed + failed) 和有记录的平均运行耗时。执行始终重读正式定义。

工作台报告迁移失败时，将提示交给 Agent，核对损坏字段、重复 ID、套件成员及旧操作映射。按真实 Scene 显式填写 action 的 sceneId 和 actionId，修复所有 setup 后改为 version 2。保留断言和夹具。构建后在 Flutter Pilot 仓库执行下列命令，DIR 指向宿主项目根目录。

    npm run pilot-debug -- migrate-tests --project DIR --mode preview
    npm run pilot-debug -- migrate-tests --project DIR --mode apply

刷新工作台核对用例和套件。需要回滚时执行 npm run pilot-debug -- migrate-tests --project DIR --mode rollback。校验旧文件指纹后，目录库移动到 tests-backup-UUID，tests.keep-legacy 阻止重复自动迁移。显式 apply 可重新迁移旧定义。

Scene 激活、VM 重连及 IDE 重开不会执行 UI 或重跑测试。运行器使用当前已运行的 Debug App，单设备串行；不启动 App、清数据或替用户创建测试账号。

本版业务测试要求使用 VM 连接模式，以同一 Debug App 的本地记录完成网络关联。临时状态在同一个 Dart isolate 的 Dio 实例之间共享，跨 isolate 的状态编排暂不支持。

HTTP 环境先于 `setup` 应用。若登录等前置流程负责创建 WS 连接，运行器会在前置流程后重新发现目标连接，再启用相应 WS Mock 和开始主流程；事件投递前也会等待唯一的在线目标，但消息只投递一次。依赖 WS 的测试须在主流程前建立订阅。

本轮观察使用 App 的源时钟和独立内存窗口，不依赖历史列表分页或保留条数；旧的未完成请求不能跨越观察边界。观察最多保存 10,000 条、32 MiB，来源报告遗漏或窗口溢出会使测试失败。

清理失败会保留恢复信息，原运行仍报告失败或结果未确认。连接恢复后，可在“业务测试”点击“恢复测试环境”，或再次调用该运行的 `cancel_test_run` 仅重试环境清理；启动新测试也会先尝试恢复遗留环境。清理不会重放 UI、confirm 或 WS 事件。

## 保存与运行

1. `get_usage_guide(topic="workflow")` 读取离线指南，`list_sessions` 选择项目。
2. `list_scenes` 发现操作概要，`list_scene_actions({sessionId,sceneId})` 获取参数。首次探索并验证控件后在 `scenes/` 保存 targets/actions，再 `reload_rules`。起始页面、目标账号和按钮可操作条件应明确；完整格式见 [Scene 说明](scene.md)。
3. `list_tests` 获取 `files.tests` 的准确绝对路径，使用 Agent 文件工具增量维护用例。缺文件返回空列表，不会写入默认测试或覆盖已有定义。
4. 再次 `list_tests` 校验定义，`run_test` 显式启动，保存返回的 `runId`。
5. `get_test_run` 查询终态和证据；需要停止时 `cancel_test_run`，继续查询直到资源释放与临时环境清理完成。

```json
{
  "sessionId": "从 list_sessions 获取",
  "testId": "order_pending",
  "inputs": { "price": "100.00", "quantity": "2" },
  "backend": "auto"
}
```

测试文件每次启动重读并预检；Scene 操作使用已加载快照，修改 `scenes/` 后必须 `reload_rules`。运行中的快照不受后续文件编辑影响。运行期间其他 UI 操作和环境修改会被拒绝，避免步骤之间插入动作。

## 用例结构

目录库中每个文件保存单条用例对象。旧版 v2 文件使用 `{ "version": 2, "tests": [...] }`。每个用例包含 `id`、`name`、`action:{sceneId,actionId}` 和至少一项 `expect` 业务断言；可配置 `inputs`、`setup`、`sceneId`、`mock`、`events` 和 `timeoutMs`。

完整示例见 [example.tests.json](../resources/example.tests.json)，与 [example.scenes.json](../resources/example.scenes.json) 配套，演示同一提交流程的 pending 成功和 HTTP 200 业务拒绝。**示例 Key、URL、JSON 字段和页面结构都是占位，必须依据实际 App 和协议调整。不要将示例当作已有业务能力。**

`inputs` 给主流程提供字符串默认参数，`run_test.inputs` 可以覆盖。price、quantity 始终作为字符串，不做浮点转换。测试模板只支持以下引用，不执行表达式或脚本：

| 模板              | 用途                                           |
| ----------------- | ---------------------------------------------- |
| `${inputs.price}` | 本轮解析后的输入                               |
| `${run.id}`       | 本轮唯一标识，可用作 Mock 订单 ID              |
| `${vars.orderId}` | 本轮 HTTP 响应提取的变量，供后续断言和事件使用 |

JSON Mock 正文和事件 `text` 仍保存为 JSON 字符串。执行时先解析 JSON，再绑定字符串值并重新序列化，参数包含引号、反斜线时仍保持合法 JSON。模板应放在 JSON 的字符串值内；不支持拼接任意代码或非 JSON 事件模板。

`setup` 显式引用前置流程，例如：`[{"action":{"sceneId":"common_operations","actionId":"login"},"inputs":{"username":"fixture@example.test","password":"${inputs.password}"}}]`。先在主流程声明并通过运行参数传入所需输入，避免把真实密码写入测试文件。登录流程应等待实际目标账号标识；Mock 响应带 token 不能证明 App 已登录。主流程开始前重新建立本轮网络基线，前置流程和旧历史不能替主流程满足断言。

## HTTP、WS 与 UI 关联

`expect.http` 按主流程开始后的请求观察。`match` 支持 `method`、`host`、`path`，至少指定一项；以实际方法、域名和路径缩小范围。`requestJson` 和 `responseJson` 都是 JSON Pointer 到预期值的字典：前者检查 App 原始请求正文，后者检查响应正文，`status` 与 `mocked` 另外断言 HTTP 状态和 Mock 命中。

```json
{
  "id": "createOrder",
  "match": { "method": "POST", "host": "api.example.test", "path": "/v1/orders" },
  "requestJson": { "/price": "${inputs.price}", "/quantity": "${inputs.quantity}" },
  "status": 200,
  "mocked": true,
  "responseJson": { "/data/orderId": "${run.id}" },
  "extract": { "orderId": "/response/body/data/orderId" },
  "timeoutMs": 15000
}
```

HTTP 断言 ID 唯一，`extract` 变量名不能重复；提取指针从包含 `request`、`response` 的记录视图开始，例如 `/response/body/data/orderId`。正文断言的指针从 JSON 正文本身开始，例如 `/price`；空指针表示整个值，`~0` 和 `~1` 分别转义 `~` 与 `/`。HTTP 200 中的业务错误应按协议断言 `code` 等字段。

`expect.ws` 可配置 `url`、`direction`、`json`、`contains`、`outcome`、`timeoutMs`，至少指定 URL、JSON 或文字条件。`json` 以有效消息正文的 JSON Pointer 为键；使用 `${vars.orderId}` 关联本轮订单。`outcome` 为 `original`、`replaced`、`dropped` 或 `synthetic`，模拟注入应明确断言 `synthetic`。

`expect.ui` 指定稳定 `selector`、`state` 和可选 `text`、`timeoutMs`、`stableForMs`。状态包括 `present`、`absent`、`visible`、`enabled`、`actionable`、`text_equals`、`text_contains`；文字断言必须提供 `text`。禁止临时 ref、坐标或保存控件对象。订单行应按 `${vars.orderId}` 限定祖先，再分别核对 price、quantity 和 pending，不能只查任意旧 pending。

## pending 的来源

| App 实际使用的链路   | 测试配置                                                               |
| -------------------- | ---------------------------------------------------------------------- |
| 下单响应直接更新列表 | 检查请求与响应，按响应订单 ID 断言 UI                                  |
| 下单后重新查询列表   | 使用状态一致的 Mock，或等待真实查询响应                                |
| WS 推送更新列表      | 建立本轮 WS 观察；模拟事件关联成功下单响应后注入，或等待真实服务端事件 |

`events` 每项包含 `id`、`after`、`url`、`text`。`after` 必须指向本例 HTTP 断言；只有该断言验证成功并提取变量后，运行器才向匹配 URL 的唯一已接入连接注入一次事件。缺连接、连接歧义或注入未确认会报告错误，不新建业务连接或自动重放。

```json
{
  "id": "pushPending",
  "after": "createOrder",
  "url": "wss://api.example.test/orders",
  "text": "{\"topic\":\"order.pending\",\"data\":{\"orderId\":\"${vars.orderId}\",\"status\":\"pending\"}}"
}
```

这能避免“没有正确下单请求却直接收到 pending”的假通过。全 Mock 加模拟事件验证客户端集成行为；若要验证真实服务端推送，则省略 `events`、等待真实 WS 消息并关联同一订单 ID。不能将模拟注入测试报告为真实前后端链路通过。

## 运行范围的有状态 Mock

在 `mock_scene` 模式下，外层 `sceneId` 选择测试 Mock 环境，省略沿用当前激活场景；`action.sceneId` 则选择操作定义来源，两者可以不同。主操作例如 `action:{sceneId:"common_operations",actionId:"submit_order"}`。旧 version:1 请先按上方说明迁移。测试以临时内存覆盖应用，不改写持久激活 ID。`mock` 则声明本轮状态机：

```json
{
  "initialState": "empty",
  "states": [
    { "id": "empty", "httpRules": [] },
    { "id": "pending", "httpRules": [] }
  ]
}
```

每个状态的 `httpRules` 使用标准直接 HTTP `mock` 规则，可用 `nextState` 指向已有状态。不接受请求改写、响应改写、重定向或人工断点。运行时为规则和状态范围生成唯一标识，每轮从 `initialState` 开始；命中带 `nextState` 的规则时，在返回 Mock 响应前切换状态，App 立即刷新列表会读取新状态。

示例在 `empty` 状态返回空列表，创建订单后进入 `pending`，后续 GET 返回同一 `${run.id}` 订单；同时为重复 POST 返回明确拒绝响应。状态机只覆盖声明的匹配范围，其他接口仍遵循实际环境。按真实链路选择响应、列表或 WS 观察，不要求 App 不会发生的事件。

## 结果、取消与边界

| 结果        | 含义                                                 |
| ----------- | ---------------------------------------------------- |
| `passed`    | 操作及本例全部断言通过                               |
| `failed`    | 业务断言不满足；查看失败断言、错误码与证据           |
| `error`     | 流程或环境执行失败，或临时环境清理失败；查看错误诊断 |
| `cancelled` | 取消后停止后续动作，查看已发生步骤和清理结果         |
| `uncertain` | 动作可能已发出但结果未确认，需要核查页面与本轮记录   |

具体结果以 `get_test_run` 的状态、错误分类、断言和清理记录为准。测试超时、取消或断线不会自动再次点击 confirm、重发事件或重跑整个测试。定位失败直接停止；修复定义后应明确启动新一轮，不能沿用失败运行宣称通过。

结束后恢复自身临时 Scene、Mock 和采集状态；页面默认保留供继续调试。已经发生的登录、真实订单和注入事件不能当作自动回滚。清理失败会保留诊断，不能仅凭主流程完成报告通过。

运行记录有界保留在当前插件会话中，IDE 重开不恢复执行。当前没有手动录制器、复杂分支语言、另一套 Dart 测试生成系统，或 CI 的 App 启动、测试账号与数据隔离。真实设备和业务链路验证需单独报告，源码回归不能替代设备验收。

## 本地 HTML 测试运行台

在仓库根目录运行 `npm run test:dashboard`，然后打开终端输出的 `http://127.0.0.1:4189`。页面从 `package.json` 发现 `test` / `test:*` 脚本；点击“开始测试”即可运行对应脚本。运行台仅绑定 loopback，不接受自定义命令，并且同一时间只运行一个测试。首页提供 Flutter Pilot 批跑按钮及归档的 [Flutter/Pilot 实验结果](../tests/fixtures/flutter-pilot-experiment.json)。Pilot 批跑需以 `PILOT_DASHBOARD_WORKSPACE=/绝对路径 npm run test:dashboard` 启动，并在该工作区连接 Flutter Debug App。`exio_app` 使用现有 Debug 配置，登录前后均可通过「头像 → Develop → 交易实验台」进入模拟页面。按钮旁显示 Flutter 连接状态，VM 连接后即可点击。每批次有独立 HTML/JSON 报告。

每次执行会记录状态、退出码、耗时、失败原因及有界 stdout/stderr，并在 `artifacts/test-dashboard/` 生成一份 JSON 和一份独立 HTML 报告。刷新页面可查看运行历史；报告可直接在浏览器打开。测试脚本可能操作 IDE、模拟器或本机服务，运行前仍应确认其具体范围。

Pilot 批跑固定运行 `.flutter-pilot/tests.json` 中经白名单核对的 3 条实验 Test Case，不接受浏览器提交命令、目标或用例 ID。批次开始时检查唯一 Flutter target、实验页是否可操作及固定的 Test Case 清单。看板展示每条正在执行的操作步骤，并在 `artifacts/test-dashboard/` 保存逐例状态、操作步骤、失败断言、清理状态、耗时及 Run ID；可归因的断言失败后继续下一条，环境错误、取消、不确定或清理失败则停止。它不启动 App；需预先连接正确工作区中的实验 VM。此实验使用内存数据的交易实验台，不覆盖真实业务 API/WS Mock、认证或业务交易链路。

### 从 HTML 或 CLI 运行现有 Flutter Integration Test

使用本机已准备好依赖的 Flutter SDK 和**专用 iOS 模拟器**。不要与 IDE 中正在调试的 App 共用该模拟器；Runner 需要安装并启动测试 App，Pilot 批跑不会替换现有业务 `main.dart`。

```bash
export PILOT_DASHBOARD_FLUTTER_BIN="$(command -v flutter)"
export PILOT_DASHBOARD_FLUTTER_DEVICE='替换为 flutter devices 显示的精确设备 ID'
export PILOT_E2E_CONFIG=examples/flutter/pilot-e2e.example.json
npm run test:dashboard
```

看板的「测试套件」选择 `请求示例 · Dart + Pilot` 或 `请求示例 · 仅 Dart`，然后点击运行。页面显示构建、用例进度、失败原因和通过 / 断言失败 / 运行错误 / 未确认 / 未执行数；报告在 `artifacts/test-dashboard/`。现有 Exio 实验仍可用之前的 `PILOT_DASHBOARD_WORKSPACE` 配置启动；新版也可把 `PILOT_E2E_CONFIG` 设为 Exio 实验分支的 `apps/exio_app/pilot-e2e.example.json`。此配置不要求 IDE 预先启动，和上面的常驻 Debug App 批跑是独立的。

```bash
npm run e2e-session -- list
npm run e2e-session -- run --suite example-pilot
npm run e2e-session -- report <批次ID>
```

CLI 可用 `--config FILE` 替代 `PILOT_E2E_CONFIG`，`--reports DIR` 指定报告目录。`run` 在前台持有测试会话（启动、逐例运行、清理），按 Ctrl-C 停止；没有独立后台进程或自动重放。退出码：`0` 至少有用例通过且没有失败、`1` 有业务断言失败、`2` 配置/环境/报告错误或全部跳过、`130` 主动取消。CLI 和看板对同一用户的同一设备 ID 和 App 构建目录使用本机锁；进程异常强杀遗留锁时，先确认锁目录 `owner` 中的 PID 和该设备的 Runner 均已退出，再人工清理该锁。不要自动删除或换设备重试。

#### 套件配置

| 字段                             | 说明                                                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                        | 固定为 `1`。                                                                                                                                                                                         |
| `projectRoot`, `appDir`          | `projectRoot` 以清单文件所在目录为基准；单包可用 `.`。`appDir` 是仓库根下的 Flutter App 相对目录，默认 `.`；工作区根用于读取 `.flutter-pilot/scenes/`。                                              |
| `flutterBin`, `device`           | Flutter SDK 绝对路径和单一设备 ID。可用上述环境变量覆盖；公开示例不保存机器专用路径。                                                                                                                |
| `discover`, `suites`             | 没有显式套件时默认发现 `integration_test/**/*_test.dart`；显式配置同时想发现其他文件需设 `discover: true`。发现只枚举文件，不解析 Dart。显式套件须有 `id`、`label`、`file`，`mode` 默认为 `runner`。 |
| `noPub`, `flavor`, `dartDefines` | 可选的构建设置。`dartDefines` 只放非敏感字符串；不得放认证或 Mock 握手凭据。浏览器不能指定命令、文件路径或参数。                                                                                     |

- **`runner`**：对未改造的现有 Dart 测试直接运行，按 Flutter JSON 事件发现用例、报告真实结果，不注入 Pilot，不记录虚构的 reset 或网络证据。只运行可信工作区的测试。
- **`pilot`**：在同一个 Dart 文件里批跑 2–100 个已有 `testWidgets`。按 Dart 声明顺序映射 `cases`，包括显示名 `name`（与进出边界时用的名称一致）、完整 `runnerName`（含 group 前缀）、`sceneId`、有序 `httpRules`、可选 `httpPath` 和可选的入站替换 `wsRule`。仅运行列出的名称。清单只引用 Scene，Mock 规则和响应正文仍只保存在 `.flutter-pilot/scenes/`。
- [测试侧薄适配器](../examples/flutter/integration_test/pilot_session.dart) 可以复制到项目的 `integration_test/`。它只负责 loopback `prepare` / `ready` / `finish`、快照 WS 及记录实际页面生命周期；Dart 测试仍负责创建 Dio、重置项目自己的页面/Provider、触发请求、操作页面和断言。HTTP 规则须限定 `127.0.0.1`，默认路径 `/pilot-e2e-fixture/http`；需要保留业务 API 路径时可显式提供 `/api/...` 的精确 `httpPath`（不允许通配、查询或跳转），Dart 客户端必须以握手端口为回环基址。HTTP 按声明次序实际命中；配置 `wsRule` 时必须命中本例独立连接上的入站替换规则，不配置时 `prepare` 后直接 `ready`，不启动 WS，也不要求 WS 证据。参见 [示例测试](../examples/flutter/integration_test/request_session_test.dart) 和 [示例配置](../examples/flutter/pilot-e2e.example.json)。

Pilot 在批次开始冻结 Scene，并在每例前开启新的状态机和网络观察窗口；汇总 HTML/JSON 与逐例 JSON（Pilot 模式另含截图）保留各自的 Runner ID、VM PID、Binding、重置/清理、HTTP/WS 证据和失败原因。断言失败且已确认清理后才继续，并在后续用例标注前序失败；Mock 错误或 VM 断开会阻止后续业务步骤。若 VM 已退出，无法确认清理的已放行用例标为「未确认」。VM 恢复后未收到首条用例握手会报环境错误而不是把空批次标为成功；不会自动重试。

**验收边界：** 一个文件是一个 Runner 会话。不同文件会启动不同进程；不汇报为跨文件共享状态。已验证 Flutter 3.47.8、专用 iOS 模拟器、本机 HTTP/WS 与示例页面；没有用 Mock 代替真实认证、准备金、交易、业务持久化、前后台恢复或真机验收。后者需独立的沙箱账号、明确可回滚的业务夹具与指定设备。

## 独立 Debug runner（终端和宿主测试中心）

这条链路与上面的 `flutter test` 实验分开。它不会使用 IDE 的 `start_app`、DAP、Agent 或已有 App。先在宿主执行 `flutter pub get`，连接一台明确的 Flutter Debug 设备；再在 Flutter Pilot 仓库执行：

```bash
npm run build
npm run pilot-debug -- list --project examples/flutter
npm run pilot-debug -- run --project examples/flutter --suite trading --device '<精确设备 ID>' --reports artifacts/debug-runner
npm run pilot-debug -- run --project examples/flutter --suite reverse --device '<精确设备 ID>' --reports artifacts/debug-runner
npm run pilot-debug -- run --project examples/flutter --suite transition --test btc_pending_to_filled --device '<精确设备 ID>' --reports artifacts/debug-runner
npm run pilot-debug -- center --project examples/flutter --device '<精确设备 ID>' --reports artifacts/debug-runner
```

构建产物也可以直接用 `node dist/pilot-debug.mjs ...`，不要求 npm 或 IDE 进程。`center` 打印专用的本机地址。打开后可单跑、选择下一例、取消、按套件／用例／结果检索报告；表单支持新建、复制、编辑、删除、动作和 Mock 选择、HTTP/WS/UI 与组合 UI 断言、等待锚点、热更新及套件排序。JSON Pointer 和结果分支等高级字段仍可编辑 JSON。删除被引用的用例、Scene 或 action 前会列出引用并阻止写入。保存复用生产 schema、验证引用，并用文件修订号拒绝覆盖并发编辑。IDE 命令 **Flutter Pilot: 打开独立测试中心** 显示项目专用 IDE 标签页；使用同一个本机中心服务。中心启动时派发独立 CLI 子进程，关闭浏览器、IDE 或中心服务都不会取消批次。`status ID`、`cancel ID`、`report ID` 与 `run` 使用相同 `--project` / `--reports`；无法连接运行器时，显示最后持久化的逐例证据，标明批次和清理未确认；不自动接管租约或重跑。测试中心合并项目默认报告和显式 `--reports` 的历史；中心在线时 MCP 也可查询本项目的报告。Ctrl-C 请求取消，不自动重放。默认报告目录是宿主的 `.flutter-pilot/reports/`，请保持忽略；每例有 JSON、JSONL 时间线与网络证据；批次有 `batch.json`、脱敏 `definition.json` 和 `report.html`。不保存 VM 地址、认证头和原始敏感正文。页面截图按下方策略单独保存。

### 隔离测试宿主

如果严格 Mock 的 Dart 入口由补丁生成，在 `.flutter-pilot/tests/index.json` 的 `launch` 中合并[隔离启动示例](../resources/testing/docs/example/isolated-launch.json)，旧库写在 `suites.json` 顶层。使用支持 `isolatedHost` 的插件和 CLI。旧版无法识别该字段，已有固定入口的项目无需改动。

1. 保持 `runtime` 为 `strict_mock`，指定已有的 Flutter 包目录 `flutterRoot` 和相对该目录的 `entry`。把可信的 Git 补丁放在 `.flutter-pilot/` 下。
2. `isolatedHost.include` 逐项列出项目顶层目录和文件名。复制 Git 已跟踪文件的当前内容和未忽略的新文件，跳过本地已删除文件。仅支持普通文件，避免把本地配置、密钥或符号链接列入范围。
3. `patches` 按顺序应用。每项的 `file` 是一个以 `.patch` 结尾的文件名。可加 `"suites":["orders"]`，批次包含任一指定套件时才应用该项。合批共用同一个宿主，补丁必须兼容。
4. `list_debug_tests` 和测试中心查询无需生成入口。显式运行一键测试、CLI 或 `run_debug_suite` 时，每批在临时副本应用补丁，校验包内入口，从该包执行 `flutter pub get --offline` 后启动。Scene、用例、项目锁和报告仍在原项目，批次结束清理副本。

准备失败会在启动前停止。按报告检查 Git 工作树、补丁版本、生成路径和 SDK 依赖缓存。不要把补丁应用到开发目录，也不要切换到普通入口。若旧脚本已在副本完成准备，只在该副本中移除 `launch.isolatedHost`，避免重复应用。

### 分类批量测试

在 Flutter Pilot 工作台的「测试」页选择批量测试类别并点击运行。Cursor 侧栏也可选择类别后点击「一键测试」或「运行真实 API 测试」。单条调试按功能验证、业务测试及其他用例分组。两个入口共享运行进度和报告。

- **真实 API 业务测试**保持 Flutter VM 连接，在「业务测试」中只选 `real_api` 用例组成的套件。整批沿用当前 App，保持 IDE 打开。遇到登录等待按[人工登录流程](#真实-api-与人工登录)继续。混合模式、功能验证和完整测试不支持这条路径。
- **独立批次**先断开当前项目 VM。需要人工确认的 Mock 用例请改用已连接 App 的单条调试。独立运行器会查找唯一的 `Flutter Pilot Test`，必要时启动这台已有的 iOS 模拟器。显式 SDK 配置优先，其次读取 `.fvmrc` 对应的本地 FVM 安装。同一轮业务测试按选择顺序合并为一个批次，只冷启动一次，例间按套件隔离策略执行。每条用例使用所属套件的公共 Scene 和自身夹具。功能验证仍逐套件独立启动。

时间线按执行顺序显示每次运行的状态、耗时和失败原因。总耗时从一键测试开始计至清理结束，包含模拟器准备、套件启动和切换。单例耗时从用例运行开始计至该例清理结束，重复用例分别计时。逐例 HTML 报告可展开「步骤耗时」，其中包含操作前的控件等待。独立批次在测试中心打开时沿用中心队列。完成后自动打开 `.flutter-pilot/reports/quick-<ID>/report.html`，与批次报告共用可检索的用例列表、耗时图和执行时间线。可以跨套件筛选用例，查看失败原因、脱敏日志和截图；展开「测试范围」可查看套件状态和范围外用例。独立批次关闭 IDE 后仍可继续执行，报告保留在该目录。

在工作台「测试 → 选择业务套件」中，点击左侧批次名称查看用例，勾选批次可全选，右侧可逐条勾选。支持跨批次选择、按名称或编号搜索和只看已选。筛选时全选只影响匹配项，清空选择影响全部批次。「保存选择」只写配置，「运行已选用例」保存后启动业务测试。Esc 取消。未分组用例可在下方单条调试，加入业务套件后才能批跑。功能验证套件单独配置。

已选套件保留原顺序，新增套件按项目定义顺序追加。整批选择沿用 `suites`，以后新增的用例也会执行。部分勾选会在 `quick-test.json` 额外写入 `caseFilters`，只运行对应批次内勾选的项。批内按定义顺序执行，同一 ID 第二次出现用 `#2` 标记，跨批次保留各自夹具并分别执行。命令行和 MCP 显式指定的独立批次不继承筛选。旧配置无需迁移，使用部分选择时请同步升级测试中心。

启动入口缺失时仍可选择和保存。运行独立批次前，请核对 `tests/index.json` 的 `launch.flutterRoot` 和 `launch.entry`（旧项目在 `suites.json` 顶层）。入口由补丁生成时，按[隔离测试宿主](#隔离测试宿主)配置。运行真实 API 用例时，选择已连接的 Flutter App。若批次或用例已删除，重新加载、核对并保存选择，不会自动改跑整批。

默认「业务测试」按 `.flutter-pilot/quick-test.json` 的 `suites` 顺序执行。通过 `functional` 配置功能验证套件。配置示例为 `{"suites":["orders"],"functional":["preflight","storage","startup"]}`。旧配置字段 `selfCheck` 仍可使用。套件 ID 必须存在，组内和跨组不可重复。原有仅含 `suites` 的配置沿用原顺序。项目只有一个套件时可以省略该文件。项目有两个或更多套件时必须指定 `suites`；缺少该文件时，业务测试会提示「请在 `.flutter-pilot/quick-test.json` 的 suites 数组中指定业务套件。」

下列 CLI 命令只适用于独立批次。

- `node dist/pilot-debug.mjs quick --project <项目根目录> --mode business` 只运行业务。省略 `--mode` 同效。
- `--mode selfCheck` 仅执行功能验证。`--mode all` 先执行功能验证，再执行业务。断言失败或执行错误且清理完成后继续，汇总报告保留失败原因。取消、结果不确定或清理未确认时停止，并标记未执行项。未配置功能验证时拒绝这两种模式。
- 完整测试只包含显式配置的两组套件。预期阻断、需要首次授权的专项场景应独立执行。模式选择不会自动启动测试。

### 复用一台 iOS 测试模拟器

iOS 独立批次只使用名为 `Flutter Pilot Test` 的专用模拟器。跨 iOS 运行时统计同名设备，包括已关机的设备。请先启动唯一的专用设备，再用完整 UDID 指定它。缺失、重名、不可用或选错设备时停止，不会创建、克隆、抹除或切换模拟器。同一批次的用例按套件隔离策略切换。不同批次沿用相同 UDID。语言和普通权限场景优先使用宿主夹具，真实系统弹窗前提不满足时单独记录未验收。此检查约束 Pilot 的测试启动，不管理外部工具创建的设备。

### 宿主接入

- 目录库在 `.flutter-pilot/tests/index.json` 的 `launch` 中声明启动字段，每个套件按清单映射写入 `tests/suites/`。旧版在 `.flutter-pilot/suites.json` 声明 `version:1`、项目内 Debug Dart `entry`、可选 `flutterBin`/`device`/`appId`/`androidAppId`、公共启动 Mock 的 `commonScenes`、`suites:[{id,betweenCases:"hot_restart",cases:[...]}]`。`cases` 可写用例 ID 或 `{testId,delayMs?,permissions?}`；`delayMs` 是测试夹具延迟，不是固定等待。`permissions` 为逐例 `granted` / `denied` 值，宿主的测试权限接口按该配置返回；默认不触碰系统权限。
- Monorepo 可以在根目录保留同一份 Scene、用例及套件目录，`flutterRoot` 指定项目内相对包目录，`entry` 相对于该包；`flavor` 选择 Flutter flavor，`dartDefines` 仅填写非秘密的编译值，首次构建较慢时可调整 `startupTimeoutMs`（默认 240 秒，最长 1200 秒）。请先在宿主解析依赖。浏览器编辑套件顺序不会更改这些启动字段。
- 复制[薄测试入口](../examples/flutter/lib/pilot_debug_bootstrap.dart)的握手契约，参照[完整示例 App](../examples/flutter/lib/pilot_debug_example.dart)。在 Debug main 中先注册 `ext.flutterPilot.bootstrap`，不提前调用业务入口。Runner 用 machine protocol 持有一次 `flutter run`；冻结配置后，在 VM 上下发用例 ID、启动代次、当前通道及权限夹具。`prepare` 安装传输和数据空间，`adapter_ready` 后 runner 检查实际探针，显式 `start` 才开启正式业务；页面初始化完成后报告 `ready`。iOS 模拟器建议填写 `appId`（Bundle ID），以便用 VM PID 与模拟器进程交叉确认启动归属和最终退出；身份不符不终止其他 App。
- 让所有必须 Mock 的 Dart 客户端走测试传输，含懒加载客户端。[Dio 示例 adapter](../examples/flutter/lib/pilot_debug_dio.dart) 保留标准 Dio 请求选项、拦截器和状态校验，将转换后的 UTF-8 请求发给夹具；示例启动、下单、惰性 deposit 客户端均复用该工厂。当前 demo adapter 不支持非 UTF-8 上传，超限或不支持的正文直接失败。保留真实业务 URL / method / body 作匹配输入，但桥接器只回复本机夹具，永不代理到目标域名。示例在启动钩子安装 `HttpOverrides`，拒绝该 isolate 中新建的 Dart HttpClient 连接到非夹具 socket；它不是设备防火墙，不覆盖 raw socket、独立 isolate、WebView 和原生 SDK。宿主必须自行禁用或接入这些通道，不能用示例结果证明整个项目零外发。初次启动和例间重启都先装夹具；未命中报 `missing_mock`，附阶段、方法、脱敏路径和候选规则。显式 401 或业务拒绝仍是有命中的夹具响应，另行判断。
- 项目级 `commonScenes` 应用于所有套件；每个 `suites[]` 的 `commonScenes` 则只在选中该套件时生效。两级公共 Scene 和用例 Scene 一起冻结；选择单例时若套件夹具不同，显式选择套件。组合时使用明确优先级；同优先级多重命中在请求发送前报 `MOCK_CONFLICT`。批次执行中改文件不会影响冻结配置。用例 ID 标识定义，`runId` 标识本次执行，宿主应按 `runId` 分隔数据库、文件和其他测试存储。例内热重启保留同一 `runId` 和夹具状态；例间使用新 `runId`。每次重启换通道凭据和 VM 代次，旧回调不能满足新例断言。例内重启仍在原用例证据窗口内，`count.exactly` 会计入重启后的请求；若只想验证重启后的新请求，用 `restart.ready` 作观察起点。
- 独立 HTTP Scene 的 JSON 响应可用完整字符串值 `"${fixture.unixSeconds}"` 生成数值型 Unix 秒，例如 `{"ts":"${fixture.unixSeconds}"}`；每例开始冻结，例内热重启不变。用于会被日期筛选的合成记录，不用于断言超时。
- `network.wsEndpoints` 只放宿主已接入的业务地址。需要模拟 STOMP `CONNECT → CONNECTED` 或心跳时，在 Scene 中给 outbound `replace` 规则固定 ID，并在 `network.wsReplyRules` 引用；其替换帧只回到原发送连接，即使同一地址有多个连接。单个 LF 心跳用 `match.textEquals:"\n"`，不要用 `contains` 匹配所有含换行的业务帧。
- 首次系统权限对话框不是 Flutter Widget，不能用 `ValueKey` 点击。普通回归用权限夹具；需要验收真实弹窗时，单独准备未授权的明确设备状态，通过已有 Appium 设备通道观察系统 UI，核对实际包名、系统和语言，选择允许或拒绝后再验证业务结果；已经授权不算通过首次弹窗测试。真实模式先运行 `pilot-debug prepare-permissions` 准备私有 Appium，再将 `systemPermission` 配在套件用例项上。

### v3 如何等待与判断成功

Monkey 草稿可使用独立运行器的 v3 健康断言：`expect.noRuntimeErrors: true` 记录实际捕获的运行时错误；`expect.noVisualStall: { "kind": "blank", "durationMs": 600 }` 在动作结束后采样白屏，另支持 `kind: "loading"`，阈值为 250–120000 毫秒。只有连续观测达到阈值才报告 `ASSERTION_VISUAL_STALL`。它不是截图像素对比，也不替代页面 Key、业务结果和网络断言。详见 [Monkey 指南](monkey.md)。

完整可运行定义见[示例 tests.json](../examples/flutter/.flutter-pilot/tests.json)；Mock 仍来自[同一个 Scene v2 目录](../examples/flutter/.flutter-pilot/scenes/index.json)。v2 用例继续保持原执行语义。v3 普通用例可用 `action`；编排用例用 `steps`，动作引用可来自不同 Scene。动作保存真实 `source:"flutter"` / `ValueKey<String/int>`，数字与金额使用字符串。独立 runner 不用坐标、文字兜底或重放点击。

- `{"await":"accepted","since":"confirm.dispatch","timeoutMs":10000}` 的预算从 `confirm` 中唯一的实际派发动作开始。若操作既填表又点击，拆成两个动作；填表不占用回执预算。等待依据网络证据与同源时钟，而非固定 sleep。`accepted.passed` 从已验证回执并提取变量后开始。后续 WS 断言仍可用较早的 `confirm.dispatch` 关联提前抵达的推送（仅限已接入 WS 的运行时）。
- 创建请求必须匹配 `BTC-USDT`、`buy`、`limit`、`20`、`25000`；HTTP 200 之外还要核对业务 `OK` 和本轮订单 ID。`count.exactly:1` 在最后的观察窗口结算，按匹配的原始 method/host/path 计数，另一个 409 请求也算重复。`settleMs` 默认 500 ms，为该断言记录首次匹配后至少观察的时长；它不能证明无限时间内不会有重复请求。
- `uiGroups` 在当前挂载树中用本轮订单 ID 唯一定位祖先，再在同一次未截断的子树快照内核对可见子项。挂单验证委托数及限价；成交要求同单的累计成交数、成交均价和 `filled`。旧订单、部分成交、挂单消失、不同帧凑齐字段均不算成功。「先挂单后成交」示例等挂单 UI 通过后才查询下一状态。
- 热更新是步骤，例如 `{"id":"restart","runtime":"hot_restart","timeoutMs":30000}`，之后可用 `{"await":"restoredRow","since":"restart.ready","timeoutMs":10000}`。`hot_reload` 保留原 isolate，`hot_restart` 要求不同 isolate、相同本例 ID、新代次就绪。记录运行确认、等待耗时、关联请求 ID / Mock 规则 / 订单 ID / UI 快照；只以用例终态 `passed` 加已确认清理作为成功。未确认或清理失败会停批次，后续例标为未执行。

### 独立 WS、通道探针与分支

- `network.wsEndpoints` 枚举精确的原始业务 WS URL。宿主 WS 客户端通过 `PilotFixtures.connectWebSocket`（或同协议的测试 adapter）连接本机 peer；请求地址只是匹配元数据，不拨真实端点。Scene WS 规则仍定义替换或丢弃；未声明端点及未命中规则的出站文本都会阻断。服务器方向只接收显式夹具事件，亦经过 Scene 规则；不支持二进制 WS 或真实后台同步。例内重启关闭旧 peer 并撤销凭据，保留本例历史但新检查点只读其后的证据。
- v3 `events[].after` 可以引用 HTTP 回执，也可以引用 `steps` 中显式等待的 UI 断言。示例 `ws-transition`：查到同一订单的挂单行后，只投递一次 `order.filled`。再按本轮订单 ID 核对 WS、累计成交数量、成交均价和成交 UI。客户端没有处理事件或部分成交，都不通过。
- `network.channels` 登记额外通道（`client_factory`、`background_isolate`、`native_startup` 或 `webview`）。`install` 回调必须从实际接入通道发出 `probeChannel`，并在返回集合中确认安装；必需通道未达到 `verified`，App 不会收到 `start`。探针仅证明该通道能到达夹具，并不证明任意启动 SDK 或旁路套接字被拦截。宿主测试模式还应禁止未适配通道；按真实启动拓扑准备独立监听端进行漏外发验收。例内热重启前 `quiesce` 关闭旧传输、等待宿主阻断晚任务并保留存储；例末 `finish` 删除本例命名空间。
- 可选 `outcomes` 用于允许多种业务路径的用例。给 v3 `steps` 增加 `{"id":"result","selectOutcome":true,"since":"accepted.passed","timeoutMs":10000}`（如果状态可早于 HTTP，使用 `confirm.dispatch`）。每项分支含 `{id,when,action?,inputs?,ui?,uiGroups?}`；`when` 是关联本轮业务 ID 的一条 HTTP 或 WS 断言，必须同时提供该分支 UI 断言。仅执行实际选中的分支导航和断言；同一窗口有歧义证据、不匹配 UI 或超时均失败，不回退其它分支。报告的 `outcome.id` 只代表本次覆盖。

### 首次系统权限

`systemPermission` 声明 `{id,initial:"not_determined",trigger,choice,timeoutMs,ios?,android?}`。`trigger` 用 `startup` 或 v3 action 步骤 ID。`ios` 的 `{title,allow,deny}` 使用对应语言中的精确标题及按钮；`android` 使用精确标题及系统资源 ID 的尾部，例如 `permission_allow_button` / `permission_deny_button`。宿主提供 `readPermission` 获取 OS 状态；Runner 从指定设备的系统 UI 寻找本 App 唯一对话框、两个按钮及系统归属，先观察再触发，仅点一次。只有弹窗消失、OS 状态匹配、且测试后置业务断言成功才通过。已授权／已拒绝直接报 `PERMISSION_PRECONDITION`，不要清除日常设备的数据或权限。允许与拒绝运行在分别准备的模拟器或权限状态上。示例 `native-notifications-allow`、`native-notifications-deny` 采用 Debug 原生通知桥；iOS 示例配置简体中文，Android 配置英文，其他语言按宿主设备实际弹窗填写。

**报告边界：** 默认省略断言实际值、原始正文和认证头；项目显式设置 `reportAssertionValues:true` 可保留选中断言的有限标量，已知秘密和敏感字段仍脱敏。`definition.json` 保留 Git 基准（若存在）、定义引用和冻结配置哈希，不复制原始夹具或秘密。可在独立 checkout 恢复该 Git 基准和合法的宿主夹具，然后运行 `node dist/pilot-debug.mjs verify-definition <批次 ID> --project <恢复目录> --reports <原报告目录>`。只有 `matches:true` 才说明套件、用例和本次选中的 Scene 与历史报告一致。未提交文件不一定能从 Git 恢复；定义校验不等于 App 源码、编译环境或二进制相同。平台实测只证明示例和指定模拟器，不代表真实资金、认证后端或整个设备零外发。

在 `.flutter-pilot/tests/index.json` 的 `launch` 中或旧版 `.flutter-pilot/suites.json` 顶层设置 `"reportScreenshots": true` 可保存 Flutter 页面截图。运行器在 UI 断言通过时采集，同一用例、同一代次连续相同的 PNG 只保存一张，其余断言编号、时间及快照引用记录在 `sharedCheckpoints`。画面变化后返回原页仍保留截图。失败时尝试保存清理前现场。没有保存 UI 检查点截图的通过用例会补拍结束画面。每例最多五个断言截图，另留一个位置记录失败或结束画面。批次总报告和逐例 HTML 均直接展示截图，同一用例只显示一张封面，多图时右上角显示总数。点击封面或角标可在弹窗中使用按钮或左右方向键翻图。采集失败时显示原因，未执行的用例单独标明。分享报告请保留同目录的 PNG 文件，逐例 JSON 记录检查点、启动代次和采集结果。截图包含页面上可见的内容，适用于使用合成数据的测试。截图发生在检查点之后，截图结果独立于业务断言。

`reportScreenshots` 也支持 `"case_end"`（每例清理前拍摄一次）和 `"failure"`（仅失败现场）。Flutter 独立批次默认保存未遮盖的检查点截图。批次所用 Scene 中有动作输入声明 `secret:true` 时，整批禁用截图，即使显式开启也不会保存。其他敏感页面请在升级前将 `launch.reportScreenshots` 设为 `false`。单张 PNG 校验尺寸和 CRC 后直接保存，多分段长图仍拼接。

一键报告按批次列出校验、设备与环境、Flutter 启动、VM 连接及接入后准备时间。批次详情另列每例热重启、初始化、首个 UI 请求和累计截图耗时。UI 预热与初始化并发，首个 UI 请求通常是操作前的连续帧检查。截图计入断言或结束阶段，各项存在重叠。

### 同项目排队

测试中心在线时，浏览器、IDE、独立批次 MCP 入口和终端的 `run --project ... --suite ...` 统一进入该中心的 FIFO 队列。终端先返回 `queued` 和批次 ID，用 `status ID`、`cancel ID` 或 `report ID` 查询与控制；SDK 和报告目录在启动中心时指定，不接受每次提交覆盖。中心离线时，`run` 仍可独立启动并等待终态。已派发的批次独立运行，未派发的队列驻留在中心服务内存中；关浏览器或 IDE 不丢队列，退出中心服务不保留等待项。前批运行或清理未确认时，中心不派发剩余排队项。

一个批次同时产出 `report.html` 和每例独立的 `<位置>.html`；归档时一并保留 PNG。报告可记录已安装 Android APK 组的 SHA-256，以及 iOS 模拟器已安装主程序、App framework 和 Dart kernel 的 SHA-256。这是所列产物的指纹，不是全 App bundle、签名或运行环境的等价证明。

### 验证与接入范围

- `npm run test:ide:center` 用隔离 VS Code 配置验证真正的 Webview、用例编辑和浏览器端共享报告，不修改日常 IDE。
- `PILOT_E2E_DEVICE=<专用示例模拟器 ID> npm run test:debug:center:device` 验证中心派发、调整下一例、关闭中心后从 CLI 查询并保持一次冷启动，以及中心取消。不要使用日常调试设备。
- `PILOT_E2E_DEVICE=<专用 iOS 模拟器 ID> npm run test:debug:network:device` 在临时工程故意制造启动、热重启和惰性请求漏 Mock，并用独立监听端验证没有连接。

### 单次启动的 UI 批次

插件一键测试的独立批次、CLI 和 Web 测试中心使用同一个独立运行器。可在 Web 测试中心勾选套件合批运行，或使用 CLI 的 `--suites` 与 MCP 的 `suiteIds` 指定相同的运行顺序。运行器从本轮 Flutter machine protocol 读取 VM 地址，业务用例按原顺序执行。

离线 UI 模式省略 `entry` 时会查找 `.vscode/launch.json` 中的 Flutter Debug 配置。只有一个有效配置时直接使用。有多个时在 `launch.launchConfiguration` 保存名称。无配置时使用 Flutter 工作目录的 `lib/main.dart`。可读取配置的 `cwd`、`program`、`deviceId` 及 `toolArgs` 中的 `--flavor`、`--dart-define`。测试清单的设备、flavor 和同名 define 优先。引用 IDE 环境变量、任务或其他参数的启动项会在预检中报错。

macOS 未指定设备时，使用唯一已启动的专用 iOS 模拟器「Flutter Pilot Test」。Android 模拟器使用完整设备 ID。

- 默认 `launch.runtime: "strict_mock"`。显式指定已接入启动屏障的 Debug 入口，在启动前安装并验证必需通道。漏 Mock 或夹具传输故障停止整批。普通 VM 的 Dio/WS 实例发现仍可能错过启动和惰性请求，需要首请求隔离的项目使用已经验证的宿主。原生、WebView 和后台 isolate 的覆盖以该宿主通道验证为准。
- 明确无需业务网络、权限夹具或重启步骤的 UI 套件，可使用 `launch.runtime: "offline_ui"` 直接启动普通入口。该模式依赖 App 在用例涉及的路径上保持离线，预检拒绝网络规则和断言。
- `betweenCases: "auto"` 根据运行方式选择已配置的恢复策略。无恢复能力时执行 Hot Restart。显式 `hot_restart` 强制重建 Dart isolate。涉及持久化或原生状态的用例应保留原有宿主隔离。
- `ui_reset` 适用于同一离线套件内的共享页面。配置真实 UI 恢复动作与只读起点验证动作，首例同样验证起始状态。跨套件执行 Hot Restart。恢复或验证失败即停止，恢复动作不计入业务步骤。
- 严格 Mock 的 `host_reset` 需要宿主明确支持 `residentReset` 握手，清理上一例的 Widget、传输、后台任务和存储后才装载下一例。每例仍有新凭证、运行 ID 和通道探针。权限和例内重启专项使用 `hot_restart`。

离线套件配置示例使用现有 v3 测试定义和 Scene 动作引用。

```json
{
  "id": "assets_ui",
  "betweenCases": "ui_reset",
  "isolation": {
    "resetAction": { "sceneId": "assets_operations", "actionId": "back_to_assets_home" },
    "verifyAction": { "sceneId": "assets_operations", "actionId": "verify_assets_home" }
  },
  "cases": ["assets_empty", "assets_filtered"]
}
```

将返回流程保存在公共 Scene。验证动作使用 Flutter ValueKey 的 `wait_for_widget` 检查页面和实际业务基线，例如选中筛选条件。每例独立运行，再验证正序和反序。提交动作单独命名，在 v3 检查点用 `.dispatch` 锚定本轮请求，核对真实请求参数、Mock 规则 ID、业务响应和最终 UI。

批次报告提供平均、P95、最慢单例以及逐例隔离策略。单例计时包含恢复和清理。完整步骤、截图与脱敏证据按例保存在编号文件中。通过批次 HTML 打开对应的逐例报告。超过 100 例时，批次 JSON 保存摘要及活动用例索引，Web 时间线分页显示。

### 严格 Mock 下保留页面和登录态

同一账号、同一页面的响应分支可在测试中心选择“保留页面和登录态”，或在套件中设置 `betweenCases: "reuse"`。参考示例套件 `resident_desk`。默认 `auto` 仍使用原有清理策略。

1. 在 Debug 入口的 `registerPilotBootstrap` 同时实现 `suspend` 和 `resume`，宿主才会声明 `residentReuse`。首例通过 `start` 正常启动。单例与首例可以用 `isolation.entryAction` 引用公共登录或导航操作。
2. 每例完成后撤销旧 HTTP 和 WS 通道，等待 `PilotFixtures.track` 登记的工作结束。宿主在 `suspend` 取消订阅和定时器，清理本例存储、表单与业务缓存，仅保留已验证可共享的身份和页面。无法保证隔离时抛错停批。
3. 下一例用新 runId、代次和凭据重新探测通道，确认后调用 `resume` 接入新客户端。同套件复用时执行 `isolation.resetAction` 恢复起点。每例都执行 `isolation.verifyAction`，仅允许等待 Flutter Key。用真实页面、账号标识和筛选条件检查起点。起点已满足时恢复动作可以是只读等待。
4. 在用例主步骤显式刷新或导航。在 v3 使用 `.dispatch` 绑定触发点，校验当前请求、Mock 规则、响应及最终页面。要验证首个页面请求时，不要把跳转放在入口动作、恢复动作或 setup。
5. 跨套件完整清理。换账号使用不同套件。权限、热重载和热重启专项保留 `hot_restart`。宿主不支持、恢复失败、结果未确认或断连时停止，不自动重放。报告中查看 `reuse`、恢复耗时、验证耗时及逐例证据。

## Web 业务测试批次

在 .flutter-pilot/suites.json 顶层声明启动配置。使用目录测试库时，把除 suites 之外的启动配置放到 tests/index.json 的 launch。测试定义引用 Scene action，选择器显式使用 source=web 和 testId 或 role/name。把示例中的用例 ID 改为项目已有用例。

```json
{
  "version": 1,
  "runtime": "web",
  "webUrl": "http://127.0.0.1:5173/",
  "webConcurrency": 1,
  "reportScreenshots": "failure",
  "webFailureTrace": true,
  "suites": [{ "id": "orders", "cases": ["submit", "refusal", "submit"] }]
}
```

通过 npm run pilot-debug -- run --project 项目目录 --suite orders 执行。也可以从 IDE 打开测试中心，或经 list_debug_tests、run_debug_suite、get_debug_batch 操作。取消使用 cancel_debug_batch。已派发且结果未确认时先核对业务状态，避免重复操作。

- webUrl 仅接受本地入口。已有服务由调用方管理。需要批次启动服务时，webProfile 指向 .flutter-pilot/launch.json 中同源的 Web 启动项，Mock 由测试接管。
- webEngine 目前只接受 chromium。webViewport 可指定 width 和 height，每项 240 至 4096。每例新建 Context 和 Page，首次导航前配置规则。浏览器端 Mock 不覆盖服务端渲染请求。
- webConcurrency 默认为 1，独立用例最多 4 路并行。按输入位置查看重复用例。套件显式设置 webState 为 continuous 时只允许串行，Worker 在同一套件相邻用例间传递 Cookie、localStorage 和 IndexedDB，重新建立页面、sessionStorage、网络观察窗口和 Mock。连续套件失败后停止。
- webFailureTrace 开启结构化 JSONL 失败记录。控制台仅保留级别计数。从 0.0.44 起，Web 批次的 reportScreenshots 默认为 case_end，支持 true、failure、case_end 和 false。升级后如需禁用截图，请显式设置 false。截图遮盖文本、输入和媒体，包含秘密参数的 Scene 快照禁用附件。页面存在其他敏感图形时请显式关闭截图。
- 查看报告时核对逐例断言、规则命中、目标代次和清理状态。browser_confirmed 表示运行器已完成浏览器清理。出现 uncertain 或 unconfirmed 时不要自动重放。

仅在本机合成演示数据中，可同时设置 `webMaskedDemoScreenshots: true` 和 `reportScreenshots: "case_end"`，允许含秘密参数声明的用例保留遮盖表单控件的截图。页面其他文本仍可见，涉及真实身份或敏感信息时请关闭截图。

## Web HTML 报告

Web 批次使用 renderDebugReport 生成 report.html 和逐例 HTML，保留用例卡片、步骤耗时、截图预览和 JSON。交付时保留完整批次目录。单独调用 run_test 后需先汇总 get_test_run 的最终记录再导出，关闭页面前逐例采集截图并关联 runId。Web 批次默认按 case_end 保存成功页或失败现场，显式设置 reportScreenshots 为 false 可禁用。敏感输入保护仍生效。

### 严格 Mock 批次的截图与续跑

`reportScreenshots: true` 时用例断言、结束或失败检查点可保存截图。启动时尚无可用界面会记录 `UI_UNAVAILABLE`，跳过的用例没有截图。汇总页与逐例 HTML 要和 PNG 保存在同一目录。

`--continue-on-error` 不会放行网络请求。若严格传输拒绝未匹配的 Mock，当前例仍报错；只有结果明确、清理完成且下一例显式使用 `hot_restart` 才可在新代次继续。未确认、取消和隔离异常停止。明确访客的启动夹具应在宿主区分空会话与自动恢复会话，不能靠补发刷新请求构造访客。

### 独立严格 Mock：同 URL 多条 WS 连接

在 Debug 宿主用 `fixtures.connectWebSocket(uri, connectionKey: 'private')` 标识连接。连接名仅随本地握手头 `x-pilot-connection-key` 传递，使用 1–128 位字母、数字、点、下划线或连字符，以字母或数字开头。不要使用账户或凭据。`wsEndpoints` 只声明原始 URL，普通 WS 规则仍按原 URL 匹配。

例如 `events` 中配置 `{"id":"push","after":"ready","url":"wss://api.example.test/feeds","connectionKey":"private","text":"{}"}`。仅在本代在线连接中按 URL 和连接名精确匹配；省略连接名时仅按 URL。零条或多条均报 `WS_TARGET`，不广播、不重试。普通 VM 和浏览器测试不支持该字段，执行前拒绝。

### 在批次报告中排查失败

打开新生成的 report.html，默认定位到首个未通过或运行错误的用例。左侧按执行序号区分同名用例，右侧显示失败原因、执行时间线和截图；窄屏改为上下排列。搜索本批次的套件、用例名称或 ID、目标别名、已记录的 Key、错误码和脱敏日志，可以叠加状态和耗时条件。耗时阈值为严格大于，未记录时长的用例不参与阈值匹配。耗时明细按最长分项缩放，预热和累计截图等可能重叠。

时间线按步骤开始、断言和 WS 事件结束的时间排列，缺少时间戳的记录明确标注。等待诊断可用时展示条件、期限、检查次数和最后观测。复制诊断包含用例名称、原因和执行时间线。检索在本地完成，范围为页面内的结构化记录，不读取原始网络正文、应用控制台或外部文件。逐例 JSON 和已生成的 JSONL 可从详情打开；Web 仍遵循原有失败跟踪开关和敏感输入限制。已归档的旧报告不会自动改写。

### 普通 VM 测试的同地址 WS 事件

已连接 VM 的 run_test 可在 events[] 中设置 outboundContains（1–512 字符，去除首尾空格），匹配主观察窗口内完整 outbound 文本原文。仅在已接入且在线的连接中唯一匹配时推送；连接 URL 已知时必须与事件 URL 一致，握手尚未关联时仍可按该出站原文选定，并在投递成功后把事件声明的 URL 记到该连接，供本轮 WS 断言匹配。setup 之前的订阅不参与匹配，不支持与 connectionKey 混用。用例须在主流程内触发可识别的订阅。选定后若连接在投递前关闭，则继续等待下一条匹配连接，不把未发出的帧记为已投递。

独立批次在 launch 中声明 `"runtime":"vm_mock","startupPolicy":"after_attach","readyTimeoutMs":30000`，使用普通 Debug 入口。先正常启动，按用例安装场景并等待 Dio，前置动作后再检查所需连接；主观察窗口不计启动流量。启动和未被接管的连接仍可能访问真实网络，不能用于要求完全离线的用例。独立批次自行启动；已连接 VM 使用 run_test。严格宿主的应答规则、connectionKey 和权限夹具不能直接复用。

### vm_mock 按需登录

在 launch.loginProfiles 中定义 `{"user-a":{"accountKey":"fixture.a","guestKey":"guest","loginRuleId":"local-login"}}`，套件或套件内的用例对象声明 `loginProfile: "user-a"`。用例的第一项 setup 必须是独立的登录 UI action，后续 setup 始终执行。两个 Key 必须对应互斥的稳定状态，accountKey 只标识目标虚构账号，不能用通用首页标志。账号相符时跳过首次 setup；访客执行一次，核对目标状态和本次成功的本地 HTTP Mock；冲突或未知时停止。batch.json 中 login 为 reused 或 logged_in。仅使用隔离测试环境；兜底规则只覆盖已接管 Dio，不覆盖启动、其他客户端或 WS。热重启后重新判断身份。

### 普通 Debug 入口的逐例身份

将 [VM 启动示例](../resources/testing/docs/example/vm-launch.json) 作为 `.flutter-pilot/tests/index.json` 的 `launch` 值，按项目修改入口。升级时已有 vm_mock 配置须补 `startupPolicy: "after_attach"`。在套件或其 cases 对象上二选一：

- `"loginProfile":"user-a"`：首个 setup 专用于登录，目标账号 Key 与访客 Key 互斥。已登录则仅跳过首项；访客需恰好一次成功的指定本地 HTTP Mock 和目标 Key。请将两个 Key 和规则 ID 换成实际值，所有启用的 HTTP 规则均使用直接 Mock。
- `"fixture":"guest"`：宿主在 UI isolate 注册 `ext.flutterPilot.fixture.` 前缀的 list、prepare、inspect、reset；每次返回 version 1、ok true 和本次 runId。list 返回 fixtures 和 active:null，inspect 确认 active 为目标且 ready:true，reset 确认 active:null。清理未确认即停止。

两种配置均不支持用例中途重启。用例之间热重启后重新核验。仅在隔离测试环境使用，Dio 接管前、其他客户端和 WS 不受 HTTP 兜底规则保护。

## Monkey 智能探索

对已经隔离的 Flutter / Web 宿主，可以说「跑一下 Monkey 测试」，也可在测试中心选择「自动选择」。可选的 `launch.monkeyDefaults` 登记共用条件，`monkeyProfiles` 保留高级配置。运行状态、问题发现与清理分别记录。详见 [Monkey 智能探索](monkey.md)。探索时长不含暂停；`runnerTimeoutSeconds` 则覆盖启动、暂停和多 Mock 段。也可按多个 Scene 串行探索，每段单独验收清理，不改变普通 Test Case 默认行为。

默认 `planned` 将预探索计入总预算。测试中心在任务运行中显示阶段、模块预算、动作覆盖、脱困与低收益重复率。统一 HTML 展示提交时的阶段预算、实际用例、异常证据与清理状况，并补充页面和模块跳转、采样趋势及预算调整。重点入口的终点验证失败时仍展示已执行步数和耗时。覆盖分母来自本轮观察到的可探索动作。不同 Mock 段的图和预算独立统计。算法和实际宿主数据见 [Monkey 验收清单](monkey-acceptance.md)。

在 Flutter Pilot 顶部「Monkey 配置」管理项目默认值、Profile、接入限制、忽略控件与单次运行。项目设置保存到 `.flutter-pilot/monkey.json`，项目忽略名单保存到 `.flutter-pilot/monkey-ignore.json`。两个文件都可直接编辑，下一次 Monkey 运行会读取。 [配置示例](monkey.md#忽略指定控件)。

Flutter 需要人工登录时用 `manualLogin: true`，探索完成后等人关闭用 `holdAfterRun: true`。`list_sessions.monkeySessions` 可按设备选择原 runId；`existingOnly: true` 不启动新 App。仅在用户确认对应阶段后传 deviceId 和 phase 给 `resume_monkey_run`。需要真实人机验证、真机或接入已运行的 App 时用 `live: true`，默认等待登录，不限制业务操作。`monkeyLive` 可选，由宿主手动填写，见 [Monkey 指南](monkey.md)。
