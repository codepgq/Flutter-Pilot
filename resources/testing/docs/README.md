# Flutter Pilot 宿主项目使用手册

项目和全局适配共用本机桥接。安装脚本、受信任的本地插件激活及 MCP 开启、检查或适配时会校验并同步随包版本，不改客户端配置。已有进程需重连；如 list_sessions 返回 versionMismatchCount，请更新并重载对应 IDE 窗口，再重连 MCP。

## Flutter 业务测试怎么选

宿主在每条用例顶层设置 `mode`。两种方式都能复用同一个 Scene 操作。比如从首页点击帮助按钮，日常回归可以检查固定标题，上线前可以检查真实接口和页面。

| 测试目的                           | 用例配置                                     | 如何验证                                                                                                              | 同一操作的示例                                                |
| ---------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 日常回归，覆盖流程、逻辑和异常分支 | `"mode": "mock_scene"`，旧用例省略时默认使用 | 指定 Mock Scene，核对 `mocked: true`、预设响应和页面结果                                                              | [Mock Scene 打开帮助页](example/tests/cases/help_mocked.json) |
| 上线前验证真实 API 全流程          | `"mode": "real_api"`                         | 在已连接的 Flutter Debug App 检查本轮 HTTP 路径、状态、`mocked: false` 和最终页面。验证 WS 时用 `outcome: "original"` | [Real API 登录后打开帮助页](example/help-real.json)           |

要为同一操作新增真实用例，复制 Mock 用例并换一个 ID，保留 `action.sceneId` 和 `action.actionId`，显式设置 `mode` 为 `real_api`。去掉顶层 `sceneId`、`mock`、注入事件、`runtime` 步骤及依赖 Mock 规则的断言。仅删除顶层 `sceneId` 仍可能沿用已激活的 Mock。按[创建测试用例](#创建测试用例)登记新用例，原有回归可以照常跑。

**运行真实用例前**，宿主选择环境、账号和测试范围，启动并连接 Flutter Debug App。运行一条用例时用[单条调试](#单条调试)或 MCP `run_test`。批量运行时用工作台或侧栏的[业务测试](#一键测试)。插件运行期间暂停当前目标的 HTTP 和 WS Mock，保留所需采集，结束时恢复原设置。外部代理、宿主自带的模拟数据和缓存由宿主检查。真实写入无法自动撤回。

### 需要手工登录时

1. 在需要暂停的用例顶层加 `"requiresLogin": true`。插件在该用例的 `setup` 前显示「等待登录」。每次执行都等一次，已登录时也要确认。省略该字段直接执行。
2. 在 App 内手动登录并回到用例要求的起始页。点击工作台或侧栏的「已登录，继续测试」，也可以告诉 Agent「我已登录，可以继续」。无需向 Agent 提供密码或验证码。
3. 确认后从原用例继续。插件只接收继续信号，宿主可在 `setup` 验证账号或页面 Key。主流程在 `setup` 后重新建立网络基线，登录流量不会满足主流程断言。

等待期间保留设备锁，不消耗用例执行超时。可以取消，断线或结果不明时先查原运行和业务结果，避免重复提交。

## 手册同步与升级

**0.0.60 · Flutter 与 Web Monkey 探索**　通过测试中心或 MCP 预检并运行探索，在「Monkey 配置」保存项目默认值和忽略控件。升级后重新加载插件并重连 MCP。现有 Scene 和用例无需迁移，可按需启用[部分用例选择](example/quick-test-partial.json)和[严格 Mock 隔离宿主](example/isolated-launch.json)。[Monkey 指南](monkey.md) · [计划参数](example/monkey-quick.json)

**0.0.59 · WebSocket 本地历史与 MCP 网络排查**　升级后重新加载插件并重连 MCP。托管 Chromium 开启 WS 采集后即可保存新消息。关闭页面后可用 `history: "browser"` 读取，Flutter 用 `history: "flutter"`。原有 Scene 和用例无需迁移。[网络排查示例](example/network-inspection.json)

**0.0.58 · 两种业务测试方式与人工登录**　旧用例默认沿用 `mock_scene`，无需迁移。真实 API 用例显式设置 `real_api`，与 Mock 分批运行。可按需启用 `requiresLogin`。[对照示例和登录步骤](#flutter-业务测试怎么选) · [真实套件登记](#一键测试)。升级后重新加载插件并重连 MCP，让 Agent 发现 `resume_test_run`。

**0.0.57 · 侧栏刷新**　无需迁移配置。外部修改文件后，点击 IDE 侧栏项目名右侧的刷新图标，等同于工作台「刷新全部」。它会重读当前项目设置、启动配置、场景、测试用例和套件，同步已激活的 Mock，不执行测试。若提示任务占用，等待任务结束后再刷新。

**0.0.54 · Flutter 预检与 VM WebSocket 投递修复**　Flutter 启动时忽略不完整的 `GIT_CONFIG_*` 配置，预检和热重启失败时显示具体原因。普通 VM 测试可用 `events[].outboundContains` 匹配主流程内唯一在线连接的出站原文；握手 URL 未知时，投递成功后记录事件 URL，已知时仍须一致。无需迁移 Scene 或用例。

**0.0.52 · VM 接管与按需登录**　普通 Flutter Debug 入口支持 `vm_mock` + `after_attach`。启动流量可能访问真实网络，要求首请求隔离时请使用 `strict_mock`。套件可按身份执行登录，或逐例准备和释放宿主夹具。WS 推送可按本轮 outbound 文本定位唯一连接。

**0.0.51 · 统一测试报告**　修复一键测试结束后自动打开旧版汇总页的问题。业务测试、功能验证、完整测试和独立批次共用新版报告，可按用例、错误信息和日志检索，按状态或耗时筛选。跨批次重复执行同一用例时，截图和日志按各自的执行序号关联。 在 Cursor 侧栏或工作台点击「测试」后，打开 `.flutter-pilot/reports/quick-<ID>/report.html` 即可查看。展开「测试范围」查看各套件和未选用例。升级后无需修改 `quick-test.json` 或用例定义；新版样式仅用于新生成的报告。

安装或升级后，重新打开受信任的宿主工作区，让新版扩展初始化。随包手册与示例会直接覆盖 `.flutter-pilot/docs/` 下的同名生成文件，这些文件由 Git 忽略。在打开的工作台中也可通过「测试 → 单条调试 → 使用手册」查看当前版本。

**从 0.0.52 升级：** 无需修改 Scene 或用例。若项目有两个或更多套件，请确认 `.flutter-pilot/quick-test.json` 的 `suites` 已列出本轮业务套件；也可在工作台点击「选择业务套件」后保存。只有一个套件时可省略该文件。

**从 0.0.45 升级：** 无需修改 Scene 或用例。重连 MCP 后，通过 `list_sessions` 查看当前项目会话最近 20 条工具异常（`recentIssues`），服务停止后清空。例如截图报 `UI_UNAVAILABLE` 时，将布局标为未验收，继续检查本轮网络记录。快照和普通截图的缓存调用被 VM 拒绝时，插件只在同一 isolate 重建并重试一次。不要重复点击或提交。

通过 MCP `run_debug_suite` 运行独立批次时，默认在可恢复错误且清理完成后继续下一例，使用 `get_debug_batch` 查看逐例结果。传 `continueOnError: false` 可在用例环境出错后停止。崩溃、取消、结果未确认或清理失败时仍会停止。此选项属于工具参数，无需写入 `example/` 下的套件文件，CLI 默认值不变。

你可以先观察 App 发出的请求，再让指定接口返回可控数据，最后把点击、输入和结果检查保存为可重复运行的测试。

**想往测试库加一条用例？** 直接看[创建测试用例](#创建测试用例)。新增一条用例只需保存一个 JSON 对象并在清单里登记。测试中心会根据文件建立查询索引，整个过程无需写 SQL。

| 我想做什么                               | 从哪里开始                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| 选择 Mock Scene 或真实 API，处理登录等待 | [两种测试方式](#flutter-业务测试怎么选) · [手工登录](#需要手工登录时)                     |
| 第一次连接 Flutter App                   | [连接调试与功能入口](#连接调试与功能入口)                                                 |
| 弄清场景、操作和测试的关系               | [认识 Scene](#认识-scene)                                                                 |
| 按示例跑通一个页面                       | [从首页打开帮助页](#从首页打开帮助页)                                                     |
| 查请求、造成功或失败响应                 | [模拟 HTTP API](#模拟-http-api)                                                           |
| 等待控件、点击、输入、滚动、复用步骤     | [编写 UI 操作](#编写-ui-操作)                                                             |
| 观察、替换或模拟推送                     | [调试 WebSocket](#调试-websocket)                                                         |
| 手动新增、复制、修改用例                 | [创建测试用例](#创建测试用例)                                                             |
| 判断接口和页面是否符合预期               | [设计断言](#设计断言)                                                                     |
| 运行一条用例或整组回归                   | [单条调试](#单条调试) · [一键测试](#一键测试) · [独立测试中心与批次](#独立测试中心与批次) |
| 看结果、修复错误                         | [报告与故障排查](#报告与故障排查)                                                         |
| 让 Agent 协助配置和验证                  | [通过 MCP 使用](#通过-mcp-使用)                                                           |
| 查每个文件的用途和更新方式               | [项目文件速查](#项目文件速查)                                                             |

在 Cursor 中打开 Flutter Pilot 工作台 → MCP → Cursor 项目记忆，复制初始化提示词并发送给当前项目的 Agent。升级后可再次发送以增量更新规则和调试记忆，无需启动 App。

## 连接调试与功能入口

1. 在 Cursor 或 VS Code 打开包含宿主 `.flutter-pilot/` 的工作区。使用项目已有的 **Flutter Debug** 配置启动 App，或附加到已经运行的 Debug 会话。运行时注入需要 Debug/JIT。
2. 从命令面板执行 **Flutter Pilot: 打开工作台**，进入「连接与诊断 → VM 连接」。多个会话同时存在时，按项目、启动项和设备核对目标，点击「连接此会话」。
3. 在 App 中回到待测页面。只做 UI 调试时，先确认所选 App 和页面正确。需要 HTTP 时打开采集，确认实际使用的 Dio 客户端已经接入，再触发一次请求。需要 WS 时单独开启 WebSocket 采集，检查对应连接。
4. 在「API 请求」按新增时间找到这次请求，记录方法、主机、路径、状态码及响应字段。下一次操作前记下最后一条记录的时间或 ID，便于从历史中划出本轮数据。

| 工作台入口 | 常用操作                                                             |
| ---------- | -------------------------------------------------------------------- |
| 连接与诊断 | 选择 VM 会话，检查连接、采集及规则同步状态，按需配置代理             |
| API 请求   | 按方法或路径筛选，打开请求、响应、修改对比和备注与信息               |
| WebSocket  | 查看在线连接、消息方向、原始内容和生效内容，验证推送                 |
| Mock 场景  | 导入或新建 Scene，编辑规则、激活环境、查看和运行 UI 操作             |
| 测试       | 单条调试、选择业务套件、打开测试配置和使用手册，运行已配置的批量测试 |
| 断点队列   | 使用代理连接时，检查被暂停的请求或响应，编辑后放行                   |
| MCP        | 接入 Agent，查询项目、运行已有操作和测试                             |

**截图与热更新。** 从活动栏或工作台顶部截取 Flutter 当前画面。长截图需要选择可滚动区域，过程中页面会滚动。键盘和系统权限弹窗要用已绑定设备的设备截图。修改 Dart 控件后可热重载并确认新 Key 已挂载。热重启会重新执行入口，磁盘上已有的登录状态和数据仍可能保留。

**代理与 Web。** 需要人工断点时，在「连接与诊断」选择代理连接，按向导配置引擎、设备和项目证书，用一条新请求确认接入。调试结束后撤销接入补丁、启动参数和设备代理，重启 App。Web 项目需要自动操作时用托管 Chromium，选定浏览器上下文和页面，通过 `source: "web"` 配合 `testId` 或 role/name 定位。只在普通浏览器看 HTTP Mock 时，执行 **Flutter Pilot: 普通浏览器 HTTP Mock**，选择本地开发地址与 Scene，再访问生成的回环地址。

## 认识 Scene

**Scene（场景）** 是一组有名字、可以保存和复用的调试配置。比如「帮助接口成功」提供网络环境，「页面导航」提供一组用户操作。一个 Scene 可以只存规则、只存操作，也可以同时包含两者。

| 概念              | 解决的问题                             | 帮助页示例                              |
| ----------------- | -------------------------------------- | --------------------------------------- |
| HTTP / WS 规则    | 哪些请求或消息要怎样处理               | GET 帮助接口返回指定标题                |
| `targets`         | 去哪里找控件                           | `helpButton` 指向首页按钮的 Flutter Key |
| Action（操作）    | 用户依次做什么                         | `open_help` 等待按钮可操作，再点击一次  |
| Test Case（用例） | 采用哪个环境，执行哪个操作，怎样算通过 | 本轮接口命中 Mock，页面显示对应标题     |
| Suite（套件）     | 按什么顺序执行哪些用例                 | `navigation_smoke` 执行帮助页回归       |
| Run（运行记录）   | 这一次实际发生了什么                   | 步骤、断言、耗时、失败原因和清理结果    |

在「Mock 场景」**选中**一个场景可以查看和编辑它。**启用**控制单条规则是否参加匹配。**激活**把这个场景的规则应用到目标，工作台会记住当前激活项。**运行操作**才会按步骤操作界面。重连、重载或重开 IDE 时，页面操作都需要显式触发。

例如先激活「帮助接口成功」，再选中「页面导航」运行 `open_help`。此时活动的 Mock 仍来自「帮助接口成功」。要测试另一种响应，只需换环境并从相同起始页执行同一操作。

## 从首页打开帮助页

下面用一次真实点击串起整套流程。示例约定首页有帮助按钮，点击后进入帮助页。若该页会请求接口，还可以检查应用是否正确显示响应里的标题。

| 示例文件                                                    | 复制后需要调整的内容                                            |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| [场景交换包](example/scene-package.json)                    | 首页按钮 Key、接口方法、主机、路径、响应结构                    |
| [只检查页面的用例](example/tests/cases/help_visible.json)   | 操作所属 Scene ID、目标页的可见 Key                             |
| [真实 API 用例](example/help-real.json)                     | 操作引用、接口路径、页面 Key 和是否需要手工登录                 |
| [Mock 接口和页面用例](example/tests/cases/help_mocked.json) | 另填 Mock Scene ID、接口匹配条件、响应字段和页面预期文字        |
| [完整测试清单](example/tests/index.json)                    | 用例与套件映射、独立 Debug 入口                                 |
| [导航冒烟套件](example/tests/suites/navigation_smoke.json)  | 本批次执行的用例 ID 和顺序                                      |
| [隔离测试宿主](example/isolated-launch.json)                | 在临时副本生成严格 Mock 入口的启动配置                          |
| [一键测试范围](example/quick-test.json)                     | 业务套件列表；多个套件时复制到 `.flutter-pilot/quick-test.json` |

### 第一次先跑通 UI

1. 找到首页真正可点击的按钮和帮助页独有的内容控件，确认它们的 Key。示例使用 `home.helpButton` 和 `help.content`。缺少 Key 时按[编写 UI 操作](#编写-ui-操作)补齐。
2. 在「Mock 场景 → UI 操作」查找从首页打开帮助页的已有操作。已有合适操作时，记下它的 Scene ID、操作 ID 和所需参数，直接进入第 4 步。
3. 复制场景交换包，替换按钮 Key。需要模拟接口时一并修改 `httpRules`。在「Mock 场景 → 导入场景」选择副本。导入会生成新的 Scene ID 和规则 ID，保留操作 ID。查看 `scenes/index.json` 中的 `id` 和 `directory`，按目录里的 `scene.json` 核对名称，也可用 `list_scenes` 查询。
4. 回到首页，选择导航场景，展开「查看操作步骤」，核对按钮和起始页，点击「运行操作」。确认进入帮助页且目标控件可见。用例执行前再回到首页。
5. 复制 `help_visible.json`，将 `action.sceneId` 换成导航场景的实际 ID，`action.actionId` 填实际操作 ID，示例为 `open_help`。将 `expect.ui[0].selector.key` 换成目标页的实际 Key。按[创建测试用例](#创建测试用例)登记并运行。预期 `help_content` 在 10 秒内通过。

### 用 Mock Scene 验证接口和标题

当 App 在点击帮助按钮后发起请求时，按下一节确认规则命中，然后复制 `help_mocked.json`。两个场景引用分别填写。

| 用例字段                       | 示例占位值                      | 换成什么                                                  |
| ------------------------------ | ------------------------------- | --------------------------------------------------------- |
| 顶层 `sceneId`                 | `example_help_api`              | 「示例 · 帮助接口成功」导入后的 ID，本轮临时使用这个 Mock |
| `action.sceneId`               | `example_navigation`            | 「示例 · 页面导航」导入后的 ID，提供操作定义              |
| `action.actionId`              | `open_help`                     | 导航场景内的操作 ID                                       |
| `expect.http[0].match`         | `GET api.example.test /v1/help` | App 发出的实际请求条件，与规则一起修改                    |
| `responseJson` 和 UI 的 `text` | `/data/title` 对应「帮助中心」  | 实际响应字段路径及页面预期展示文字                        |
| `expect.ui[0].selector.key`    | `help.content`                  | 绑定标题文字的真实控件 Key                                |

回到首页，确认这次打开会重新请求数据，再运行 `help_mocked`。预期 `help_response` 和 `help_title` 同时通过。若页面一直读取本地缓存，先确定能触发请求的入口，或只运行 `help_visible` 检查页面。

### 用真实 API 验证同一条路径

复制 [help-real.json](example/help-real.json)，将 `action.sceneId` 换成上面的导航场景 ID，按宿主实际接口修改 `GET /v1/help` 和 `help.content`。按[创建测试用例](#创建测试用例)保存为 `help_real`。示例没有加入默认 Mock 套件。

运行 `help_real`，按[手工登录](#需要手工登录时)回到首页并确认继续。检查 `help_response` 收到本轮未模拟的 200 响应，`help_content` 在页面可见。如果命中本地缓存导致没有新请求，只能确认页面结果，接口断言会超时。

## 模拟 HTTP API

Mock 让客户端在指定条件下收到预设响应。可以测试空列表、业务拒绝、服务异常等难以稳定复现的情况。下面的域名和字段都是占位值，按项目实际协议替换。

### 在工作台创建规则

1. 在「API 请求」找到实际调用。以 `GET https://api.example.test/v1/help?lang=zh` 为例，主机填 `api.example.test`，路径填 `/v1/help`。只模拟中文时，在查询条件中另填 `lang` 为 `zh`。
2. 在「Mock 场景」新建场景或打开目标场景。已经导入示例时可直接编辑「返回帮助标题」。新建时点击「新建规则」，核对目标场景，选择「直接 Mock」，填写规则名、方法、主机和路径。
3. 设优先级为 `100`、响应状态码为 `200`，响应头填 `{"content-type":"application/json"}`，在**正文编辑框**输入 `{"data":{"title":"帮助中心"}}`。按实际模型补齐 App 解析需要的其他字段。
4. 勾选「保存后启用」并保存，点击「激活此场景」。已激活时核对规则同步状态，必要时点「重新应用」。手工修改了文件时先在「连接与诊断 → 项目配置与规则文件」点击「读取项目文件」，或通过 MCP 执行 `reload_rules`。
5. 在 App 从首页重新打开帮助页。在「API 请求」核对**本轮**新增请求的方法、主机、路径、状态码、`MOCK` 标记、命中规则及最终响应。再核对页面标题。调试结束后可点「停用场景」或恢复原来的场景。

**正文有三种写法。** 表单里填原始响应文本。在「完整 JSON」或[交换包](example/scene-package.json)里，`mock.body` 是序列化的字符串，内部双引号要转义。导入后如规则使用 `bodyFile`，直接编辑本场景 `bodies/` 内引用的 UTF-8 文件，写原始正文。同一位置只能选 `body` 或 `bodyFile` 其中一个。

### 让同一接口返回不同结果

| 需求                     | 如何配置                                                  | 如何判断                                       |
| ------------------------ | --------------------------------------------------------- | ---------------------------------------------- |
| 区分查询参数和请求头     | 在「更多匹配条件」按实际请求填写 `query`、`headers`       | 保留一条其他参数的请求作对照                   |
| 区分 POST 的 JSON 字段   | `bodyJson` 填 `{"category":"faq"}`，只约束给出的顶层字段  | 值和类型都要一致，缺字段与 `null` 有区别       |
| 匹配一组字符串           | `bodyRegex` 填 `{"locale":"zh-[A-Z]{2}"}`，匹配整个字符串 | 使用完整、可读、类型为 JSON 的对象正文         |
| 模拟错误页               | 复制场景，设置 `503` 和项目的错误正文                     | 断言该状态和命中标记，再检查错误提示或重试按钮 |
| 模拟 HTTP 成功但业务失败 | 保持 `200`，按协议返回失败业务码                          | 断言 `/code` 与页面提示，避免只查状态码        |

各条件一起匹配**原始请求**。工作台每个阶段取优先级最高的首条命中规则。具体条件给高优先级，通用返回给低优先级。独立批次中多条相同优先级的规则一起命中会报 `MOCK_CONFLICT`。

直接 Mock 命中后由本地返回。若希望继续访问服务端并只修改一部分数据，可按需要选择请求改写、响应改写或转发，用「修改对比」查看原始和最终内容。转发可能携带原有认证头和 Cookie。独立测试夹具使用直接 Mock。

## 编写 UI 操作

### 查看当前页面可操作的控件

从 0.0.55 起可用。升级后重新加载插件并刷新 MCP 客户端工具列表。

先查已有 Scene action。只想了解页面时，可以告诉 Agent “列出当前页面可交互元素，不要点击”。从 `list_sessions` 选定项目，参考[三通道 MCP 调用示例](example/interactive-elements.json)。示例是独立请求，按当前环境选一条发现请求，替换会话、目标和页面 ID。不要把示例导入 Scene。

| 通道              | 前提与范围                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `flutter`（默认） | 已运行的 Debug App，无需 Appium。检查当前挂载控件，未加载的列表项需先滚动。                               |
| `device`          | 已绑定的原生设备，可查看系统弹窗。XML 和窗口范围只能估计可操作性，不能确认遮挡。                          |
| `web`             | 用 `list_browser_pages` 固定同一 Page 的 target。发现覆盖主文档，iframe 内使用稳定选择器和 frame.testId。 |

1. 调用 `get_interactive_elements`。默认只列交互候选，包含禁用控件。需要静态内容时传 `interactiveOnly:false`，查看位置传 `detailed:true`。默认最多返回 200 项，`truncated:true` 时可将 `maxNodes` 增至 1000。
2. 在 `elements` 中按类型、标签和状态识别目标，确认 `enabled` 和 `actionable` 为真且 `actions` 包含所需动作。获得操作授权后，把该项的整个 `selector` 替换进示例操作请求，保留会话和 target。可以直接点击、输入或滚动。密码内容不会出现在发现结果中。
3. 核对操作后的页面和业务结果。页面变化或返回 `STALE_REFERENCE` 时重新发现，不自动重放。临时引用不能写入 Scene、测试或长期记忆。已有稳定 Key 和 Web 选择器无需迁移。

### 保存可复用操作

### 给真实控件设置 Key

先找已有操作和 Key。需要新增时，将 Key 设在实际接收点击的按钮、唯一可编辑的输入框或需要断言的内容上。以下两段是分别放在首页和帮助页的 Flutter 控件片段。`openHelp` 是项目的导航回调，`title` 来自页面数据。

```dart
TextButton(
  key: const ValueKey<String>('home.helpButton'),
  onPressed: openHelp,
  child: const Text('帮助'),
)
```

```dart
Text(title, key: const ValueKey<String>('help.content'))
```

用 `get_ui_snapshot` 或 `find_widget` 确认当前页面只匹配到一个目标。滚动列表、页签副本和弹窗背后的控件尤其需要检查。重复列表行可给每行稳定的业务 ID，再用祖先范围限定子控件。

### 从 Key 写到操作

打开[场景交换包](example/scene-package.json)查看 `example_navigation`。`targets.helpButton` 保存 `{"source":"flutter","key":"home.helpButton"}`。步骤里的 `target` 使用别名 `helpButton`。运行时每步都在当前挂载的控件中重新匹配，不需要保存截图坐标或临时引用。

已有场景可以直接按 `scenes/index.json` 找到目录。在 `targets.json` 增加别名，将交换包中 `actions` 的单个对象保存到 `actions/open_help.json`，在同目录的 `scene.json` 的 `actions` 数组追加 `{"id":"open_help","file":"open_help.json"}`。已有同 ID 时按原映射修改。保存后重载，再在「UI 操作」检查步骤预览和参数。

| 步骤类型          | 用法                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `wait_for_widget` | 等待页面内容用 `visible`，准备点击用 `actionable`。`timeoutMs` 是最长等待毫秒数，条件满足会立即继续 |
| `tap`             | 指向实际按钮的别名，点击一次。禁用、遮挡或多匹配时检查当前页面                                      |
| `enter_text`      | `target` 指向编辑器，`text` 可引用参数，例如 `${inputs.keyword}`                                    |
| `hide_keyboard`   | 输入导致键盘改变布局时收起键盘，然后再等下一个按钮可操作                                            |
| `scroll`          | `target` 指向滚动容器，`untilTarget` 指向要找到的项，用 `maxSteps` 限制次数                         |
| `call`            | 引用已有 `actionId`。跨场景补充 `sceneId`，并在 `inputs` 中显式传参                                 |

**业务用例的快速定位**

目标为已挂载的 Flutter 容器时，在 `targets.json` 使用 `source:flutter` 和真实稳定 Key。按夹具确认 Tab 顺序，给 TabBarView 或 PageView 传从零开始的 `pageIndex`。列表传绝对逻辑像素 `offset` 或当前边界 `"min"`、`"max"`。两者互斥，省略方向、时长、距离和查找参数。嵌套列表定位实际滚动的那一层。确认落点后再检查业务数据。需要验证点击、手势或过渡时保留对应交互。

```json
{
  "id": "locate_statement",
  "name": "无动画切换到结单并定位记录",
  "description": "从历史页开始，夹具固定第 3 页为结单，列表支持偏移 240，核对记录 42 可见。仅验证定位后的页面。",
  "steps": [
    {
      "id": "switchPage",
      "type": "scroll",
      "target": "historyPages",
      "pageIndex": 2
    },
    {
      "id": "positionList",
      "type": "scroll",
      "target": "statementList",
      "offset": 240
    },
    {
      "id": "verifyRow",
      "type": "wait_for_widget",
      "target": "statementRow",
      "state": "visible"
    }
  ]
}
```

例如帮助页还支持搜索。先在同一场景的 `targets.json` 增加 `searchInput` 和 `searchSubmit` 两个别名，分别指向真实输入框和提交按钮。下面是可保存为 `actions/search_help.json` 的单个操作，登记方式同上。

```json
{
  "id": "search_help",
  "name": "在帮助页搜索",
  "description": "从帮助页开始，输入关键词并提交一次，等待结果由用例负责。",
  "inputs": { "keyword": { "required": true } },
  "steps": [
    { "id": "ready", "type": "wait_for_widget", "target": "searchInput", "state": "actionable" },
    { "id": "fill", "type": "enter_text", "target": "searchInput", "text": "${inputs.keyword}" },
    { "id": "hide", "type": "hide_keyboard" },
    { "id": "enabled", "type": "wait_for_widget", "target": "searchSubmit", "state": "actionable" },
    { "id": "submit", "type": "tap", "target": "searchSubmit" }
  ]
}
```

从首页执行搜索时，可在入口操作中先 `call` 调用 `open_help`，再调用 `search_help`。后一步可写成 `{"id":"search","type":"call","actionId":"search_help","inputs":{"keyword":"${inputs.keyword}"}}`。入口也要声明 `keyword`。把通用步骤集中到纯操作 Scene 后，跨场景调用仍保留当前 Mock。

输入值使用字符串。密码和验证码在入口与每层子操作都声明 `"secret": true`，运行时填写。为不同的起始页面分别保存入口，描述所需登录状态、参数、终点及 Mock 前提。操作失败时按步骤 ID 查看最后观测，检查页面变化和遮挡。

## 调试 WebSocket

1. 打开「WebSocket」，开启采集并触发 App 订阅。核对连接 URL、在线状态、连接 ID 和一条真实消息。`inbound` 表示服务端发给 App，`outbound` 表示 App 发给服务端。
2. 要修改后续消息，在「Mock 场景 → WS 消息规则」点击「新建 WS 规则」。选择业务 URL、方向和包含文本。例如匹配 `wss://api.example.test/help` 的入站消息中含 `help.updated` 的文本。按实际协议选择「整条替换」并填写完整消息，或选择「丢弃消息」。保存、启用并激活场景。
3. 再触发一次事件，查看原始与生效内容、规则 ID、方向和 App 页面变化。持久规则按 URL 匹配，临时规则只绑定本次连接。连接重建后重新确认 ID。二进制和控制帧保持直通。
4. 想主动模拟一条推送时，选择唯一正确的在线连接，在「模拟服务端推送」填入应用能解析的完整文本并注入一次。它直接进入 App 接收链路，记录为 `synthetic`。需要从客户端向真实服务器发送消息时使用 `send_ws_message`，另查服务端回执或业务变化。

Flutter 和 IDE 托管 Chromium 在开启采集后，将 WS 原始及生效正文、方向、处置结果和命中规则写到 IDE 私有 SQLite，按项目与工作目录隔离。采集开始前的消息无法补录。可参考[网络与 Mock 查询示例](example/network-inspection.json)，替换示例中的项目会话、目标和记录 ID，通过 `history:"flutter"` 或 `history:"browser"` 查断开后的记录。使用更新后的插件并重新连接 MCP 后可发现新增参数和 `get_ws_message`，已有 Scene 和用例格式继续适用。

例如「保存后收到更新」可以先在 `expect.http` 校验保存成功，提取返回的业务 ID，再用 `events[].after` 引用该 HTTP 断言的 ID，向指定 URL 注入带相同业务 ID 的消息。用 `expect.ws` 检查消息，最后核对同一条数据的页面状态。验证真实推送时省略注入，等待实际入站消息。

## 创建测试用例

所有正式路径都相对于宿主项目的 `.flutter-pilot/`。本手册旁的 `docs/example/` 供复制和学习。正式用例在 `tests/` 中登记后才参与查询和执行。SQLite 由测试中心自动维护。

### 用命令或 MCP 保存单条用例

先按[从首页打开帮助页](#从首页打开帮助页)准备好 Scene 和控件 Key。把[页面用例](example/tests/cases/help_visible.json)复制到手册目录之外，替换操作引用和目标 Key。保存成功后可在「单条调试」刷新确认。

**命令行。** 在构建好的 Flutter Pilot 仓库根目录运行。`DIR` 是宿主项目根目录，`FILE` 是改好的单条 JSON 文件绝对路径。首次创建省略版本指纹。空项目将建立 `testVersion: 2` 的目录库，需要 v3 时首次保存加 `--test-version 3`。

```sh
node dist/pilot-debug.mjs save-test --project "DIR" --file "FILE"
node dist/pilot-debug.mjs list --project "DIR" --offset 0 --limit 50
```

**修改已有用例。** 从保存结果或列表中取得该用例的 `revision`，在独立副本中修改内容并保留 `id`。将 `HASH` 换成刚才读取的指纹。

```sh
node dist/pilot-debug.mjs save-test --project "DIR" --file "FILE" --revision "HASH"
```

**MCP。** 用 `list_sessions` 选择项目，`list_tests` 查看用例、`revision` 和清单路径。在受信任的本机项目调用 `save_test`，传 `sessionId` 和 `definition`。`definition` 是用例文件解析后的单个对象。更新时附上 `revision`，首次建库可传 `testVersion`。可以把下面的任务交给 Agent。

> 复用现有导航场景中的 open_help 操作，参照 docs/example/tests/cases/help_visible.json，用 save_test 新增帮助页用例。核对真实 Key，保存后用 list_tests 检查 ID 和版本，先只保存。

保存会校验用例结构、操作和 Mock 场景引用、关联套件的系统权限触发步骤，成功后返回文件路径与新指纹。新增时自动登记，更新时保留原文件路径。遇到 `EDIT_CONFLICT` 时重新读取并合并修改。已有旧版配置先按下文迁移。实际执行仍需显式点击「运行测试」。

### 通过测试中心表单新增

已配置独立运行器的项目，从命令面板执行 **Flutter Pilot: 打开独立测试中心**。展开「管理用例和套件定义」，选择「用例 → 读取磁盘 → 新建」或「复制」。填写唯一 ID、名称、操作、Mock 环境和断言，点击「校验并保存」。表单会同步登记。发生并发修改提示时重新读取，再合并刚才的修改。

### 通过文件新增

先查看磁盘，已有配置也可用「测试 → 单条调试 → 打开测试配置」或 `list_tests` 返回的 `files.tests` 定位。空项目可直接按下面的首次建库步骤操作。若已点击「打开测试配置」生成空的 `tests.json`，先点「刷新」完成迁移，再向已有清单追加用例。

**第 1 步，写用例。** 复制[页面用例](example/tests/cases/help_visible.json)到 `tests/cases/help_visible.json`。单个文件只放一个用例对象。按实际起始页和页面控件改好引用。

| 字段              | 怎么填                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `id`、`name`      | 稳定且唯一的用例 ID 和便于阅读的名称。复制为新用例时两者都调整                                 |
| `groupId`、`tags` | 可选。用于流程图分组和搜索，例如 `navigation` 和 `["首页","帮助"]`                             |
| `mode`            | v2 和 v3 都支持 `mock_scene`（默认）或 `real_api`，详见[两种测试方式](#flutter-业务测试怎么选) |
| `requiresLogin`   | 可选。`true` 在已连接的 Flutter App 等待人工确认，适用于两种方式的单条调试和真实 API 业务批次  |
| `action`          | 指定 `sceneId` 与 `actionId`，对应已保存的主操作                                               |
| `inputs`          | 可选的主操作参数，例如 `{"keyword":"退款"}`。运行时输入可覆盖默认值                            |
| `sceneId`         | 仅 `mock_scene` 可选。连接当前 App 调试时省略此项会沿用当前激活环境                            |
| `setup`           | 需要登录、切换账号或进入起始页时，按顺序引用前置操作并传入参数                                 |
| `expect`          | 至少一项业务断言，按实际行为选择 `http`、`ws`、`ui`                                            |
| `events`、`mock`  | 仅 `mock_scene` 使用。按需声明关联推送，或使用状态机模拟保存后重新查询                         |

**第 2 步，登记用例。** 已有 `tests/index.json` 时，只往其中的 `cases` 数组追加下面的对象。保留其他用例、版本、`launch`、`suites` 和迁移信息。

```json
{ "id": "help_visible", "file": "help_visible.json" }
```

首次建库时，确认没有旧 `tests.json` 和现有清单。完成第 1 步后创建 `tests/index.json`，最小内容如下。

```json
{
  "version": 1,
  "testVersion": 2,
  "cases": [{ "id": "help_visible", "file": "help_visible.json" }],
  "suites": []
}
```

`version: 1` 是测试目录格式，`testVersion` 是用例格式。`file` 只填文件名，使用英文字母、数字、下划线或短横线加 `.json`。`id` 必须与文件内完全一致。清单和各资源均使用严格 JSON，避免注释和尾逗号。

**第 3 步，校验新增结果。** 在「单条调试」点「刷新」，按名称或 ID 查找 `help_visible`。再加一条时复制[接口与页面用例](example/tests/cases/help_mocked.json)到 `tests/cases/help_mocked.json`，替换两处场景引用和接口信息，追加 `{"id":"help_mocked","file":"help_mocked.json"}`，再次刷新。对照[完整清单](example/tests/index.json)核对两条映射。

修改已有用例时直接编辑映射指向的文件。更换 ID 时同步更新清单和引用它的套件。删除时先移除套件引用和清单映射，再移除对应文件。若 `tests/` 已有内容却缺少清单，先找回原映射，避免遗漏旧用例。

### 已有旧版配置

在受信任工作区进入「单条调试」或启动独立测试中心会尝试将 `tests.json` 和可选的 `suites.json` 迁移为目录库。迁移完成后以 `tests/index.json` 为准，保留旧文件用于回滚。仍使用旧 v2/v3 时，将单个用例对象追加到原 `tests.json` 的 `tests` 数组。

迁移失败时查看具体提示，核对重复 ID、套件成员、前置操作和主操作。旧 `workflowId` 需要能唯一对应到健康的 Scene action。修复后点击「修复后重试迁移」。也可以用已构建的 CLI 执行 `migrate-tests --project DIR --mode preview`，核对后再用 `--mode apply`。

## 设计断言

在独立运行器的 v3 回归草稿中，`expect.noRuntimeErrors: true` 检查实际捕获的运行时异常；`expect.noVisualStall: { "kind": "blank", "durationMs": 600 }` 检查操作后连续白屏，`kind: "loading"` 可检查长 Loading。阈值为 250–120000 毫秒；这些探测不替代业务断言。见 [Monkey 智能探索](monkey.md)。

用例执行前会应用本轮 HTTP 环境并运行 `setup`。主操作开始前重新划定网络观察范围。准备过程中的成功请求和历史记录不能满足本轮网络断言。

| 目标           | 写法和检查点                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 确认发对请求   | `expect.http[].match` 限定方法、主机、路径。用 `requestJson` 校验 App 发出的原始请求字段                                     |
| 检查实际响应   | 分开写 `status`、`mocked` 和 `responseJson`。例如 `{"/data/title":"帮助中心"}` 从 JSON 正文读取嵌套字段                      |
| 关联同一条数据 | HTTP 断言用 `extract` 提取 `{"articleId":"/response/body/data/id"}`，后续使用 `${vars.articleId}` 限定消息或页面行           |
| 判断 WS 消息   | `expect.ws` 可按 URL、方向、`contains`、`json` 和 `outcome` 匹配。来源可填 `original`、`replaced`、`dropped`、`synthetic`    |
| 判断页面       | `expect.ui` 使用稳定选择器。出现用 `visible`，消失用 `absent`，可以点击用 `actionable`，精确文字用 `text_equals` 配合 `text` |
| 控制等待       | `timeoutMs` 限制最长等待，`stableForMs` 可要求 UI 状态连续保持一段时间                                                       |

**如何写失败路径。** 复制 `help_mocked` 为 `help_unavailable`，换成返回 503 的场景，保留 `mocked: true`，将 `status` 改为 `503`。把成功标题断言改成业务定义的错误字段和错误页 Key，在清单中登记。应用正确展示预期错误时，这条测试可以通过。

**何时使用 v3。** 普通单动作在 `testVersion` 2 和 3 都可用。需要分阶段等待、精确请求次数、同一帧组合 UI 断言或热重启时，使用 v3 的 `steps` 编排，移除该用例顶层的 `action`。例如在唯一提交动作 `confirm.dispatch` 后等待回执，在回执 `accepted.passed` 后检查对应行。`count.exactly` 用于约束次数，`uiGroups` 用于在同一祖先快照里核对多个字段。含 `runtime` 热更新步骤的用例交给独立运行器。

## 单条调试

1. 连接目标 Flutter Debug App，进入用例要求的起始页，确认待验证的结果还没有出现。有登录前提时核对账号。需要本轮 HTTP 或 WS 证据时，确认对应客户端或订阅已接入。
2. 打开「测试 → 单条调试」，点击「刷新」，核对用例显示的「Mock Scene」或「Real API」和操作来源，按需填参数。单击「运行测试」。若显示「等待登录」，按[手工登录](#需要手工登录时)继续。本轮使用冻结的定义和设备锁，等运行结束再调整环境。
3. 查看运行 ID、步骤、断言和清理结果。`applied` 表示环境已同步，`completed` 表示操作步骤已完成。用例全部通过的状态是 `passed`。
4. 若需要中止，点击「取消测试」并等待清理结果。断线后先查本轮 UI 和请求，连接恢复后按提示「恢复测试环境」。清理只恢复测试环境，已发生的业务提交需要单独核对。

## 隔离测试宿主

如果严格 Mock 的 Dart 入口由补丁生成，在 `.flutter-pilot/tests/index.json` 的 `launch` 中合并[隔离启动示例](example/isolated-launch.json)，旧库写在 `suites.json` 顶层。使用支持 `isolatedHost` 的插件和 CLI。旧版无法识别该字段，已有固定入口的项目无需改动。

1. 保持 `runtime` 为 `strict_mock`，指定已有的 Flutter 包目录 `flutterRoot` 和相对该目录的 `entry`。把可信的 Git 补丁放在 `.flutter-pilot/` 下。
2. `isolatedHost.include` 逐项列出项目顶层目录和文件名。复制 Git 已跟踪文件的当前内容和未忽略的新文件，跳过本地已删除文件。仅支持普通文件，避免把本地配置、密钥或符号链接列入范围。
3. `patches` 按顺序应用。每项的 `file` 是一个以 `.patch` 结尾的文件名。可加 `"suites":["orders"]`，批次包含任一指定套件时才应用该项。合批共用同一个宿主，补丁必须兼容。
4. `list_debug_tests` 和测试中心查询无需生成入口。显式运行一键测试、CLI 或 `run_debug_suite` 时，每批在临时副本应用补丁，校验包内入口，从该包执行 `flutter pub get --offline` 后启动。Scene、用例、项目锁和报告仍在原项目，批次结束清理副本。

准备失败会在启动前停止。按报告检查 Git 工作树、补丁版本、生成路径和 SDK 依赖缓存。不要把补丁应用到开发目录，也不要切换到普通入口。若旧脚本已在副本完成准备，只在该副本中移除 `launch.isolatedHost`，避免重复应用。

## 一键测试

工作台「测试」页和 Cursor 侧栏都可以按类别运行批量测试。先核对所选套件内的用例模式。

- **Mock Scene 回归**使用独立运行器，先断开当前项目 VM。需要人工确认的 Mock 用例请在已连接 App 中单条调试。
- **真实 API 回归**保持 VM 连接，只选全部用例均为 `real_api` 的业务套件。在工作台点击「运行业务测试」，或在侧栏选择「业务测试」后点击「运行真实 API 测试」。在同一 App 串行执行，保留前一例的页面和登录状态，宿主安排每例起点。遇到失败、取消或断线即停止。真实用例和 Mock 用例分批运行。「功能验证」「完整测试」、独立测试中心、CLI 批次和 MCP `run_debug_suite` 不执行真实用例。

例如已登记 `help_real` 后，可将下面的单个套件保存到 `tests/suites/navigation_real.json`。在 `tests/index.json` 的 `suites` 中追加 `{"id":"navigation_real","file":"navigation_real.json"}`，保留原有 `launch`。首次添加套件时，清单需包含 `"launch":{"version":1}`。真实批次只读取套件定义，无需额外启动入口。

```json
{ "id": "navigation_real", "cases": ["help_real"] }
```

刷新后在「选择业务套件」只勾选 `navigation_real` 并保存。跑日常回归时选回 `navigation_smoke`。两者可以共存于同一测试库。

完成后打开 `.flutter-pilot/reports/quick-<ID>/report.html`。业务测试的范围写在 `.flutter-pilot/quick-test.json`。示例见 [一键测试范围](example/quick-test.json)。

```json
{ "suites": ["orders"], "functional": ["preflight", "storage", "startup"] }
```

`suites` 按数组顺序列出本轮业务套件，至少一项。`functional` 配置功能验证套件；旧字段 `selfCheck` 仍可用，二者只保留一个。套件 ID 必须已在测试库中登记，组内和跨组不可重复。项目只有一个套件时，可以省略该文件，运行器会执行这一个套件。项目有两个或更多套件时，必须指定 `suites`。缺少该文件时，业务测试会提示：请在 `.flutter-pilot/quick-test.json` 的 suites 数组中指定业务套件。

在工作台「测试 → 选择业务套件」中，点击左侧批次名称查看用例，勾选批次可全选，右侧可逐条勾选。支持跨批次选择、按名称或编号搜索和只看已选。筛选时全选只影响匹配项，清空选择影响全部批次。「保存选择」只写配置，「运行已选用例」保存后启动业务测试。Esc 取消。未分组用例可在下方单条调试，加入业务套件后才能批跑。功能验证套件单独配置。

已选套件保留原顺序，新增套件按项目定义顺序追加。整批选择沿用 `suites`，以后新增的用例也会执行。部分勾选会在 `quick-test.json` 额外写入 `caseFilters`，只运行对应批次内勾选的项。批内按定义顺序执行，同一 ID 第二次出现用 `#2` 标记，跨批次保留各自夹具并分别执行。命令行和 MCP 显式指定的独立批次不继承筛选。旧配置无需迁移，使用部分选择时请同步升级测试中心。

启动入口缺失时仍可选择和保存。运行前请核对 `tests/index.json` 的 `launch.flutterRoot` 和 `launch.entry`（旧项目在 `suites.json` 顶层），确认入口文件存在并满足当前 Mock 模式。若批次或用例已删除，重新加载、核对并保存选择，不会自动改跑整批。

[按用例筛选的配置示例](example/quick-test-partial.json) 只选中 `help_mocked`。功能验证套件需单独写入 `functional`。未配置功能验证时，功能验证和完整测试会拒绝启动。

## 独立测试中心与批次

独立运行器按套件启动专用 Flutter Debug 入口，适合需要控制启动请求、隔离数据、连续回归或查看历史报告的项目。只在当前 App 调试一条用例时，使用[单条调试](#单条调试)。

### 接入和登记套件

1. **准备入口。** 使用已接入 runner 的 Debug 入口替换[完整清单](example/tests/index.json)中 `launch.entry` 的 `lib/pilot_debug.dart`。多包项目通过 `launch.flutterRoot` 指定 Flutter 包，`entry` 相对该包。入口应在业务启动前等待运行器握手，装配测试传输、存储和权限夹具，再启动业务。可参考 Flutter Pilot 源码中的 `examples/flutter/lib/pilot_debug_example.dart` 和 `pilot_debug_dio.dart`。
2. **准备数据。** 为启动、登录、页面访问和懒加载客户端准备实际需要的规则。公共环境放在 `launch.commonScenes` 或套件的 `commonScenes`。用例之间按 `runId` 隔离业务存储。独立传输在规则缺失时报告 `missing_mock`，原生 SDK、WebView 或其他 isolate 的流量需分别接入验证。
3. **准备套件。** 确认已登记 `help_mocked`，复制[导航冒烟套件](example/tests/suites/navigation_smoke.json)到 `tests/suites/navigation_smoke.json`。在正式清单补齐 `launch` 和 `suites` 中的 `{"id":"navigation_smoke","file":"navigation_smoke.json"}`。已有套件直接在它的 `cases` 数组中按运行顺序添加用例 ID。示例只运行带显式 Mock 的 `help_mocked`。`betweenCases: "hot_restart"` 表示例间热重启。
4. **选择设备。** iOS 批次使用唯一名为 `Flutter Pilot Test` 的专用模拟器，启动后按完整 UDID 指定。普通权限分支由宿主逐例设置测试夹具，真实系统弹窗需满足首次授权条件。
5. **运行并查看流程。** 打开独立测试中心，在业务流程图按名称、用例 ID、分组、标签、直接引用的 Scene ID、Action ID 或所属套件 ID 查找，选节点查看共享操作与关联用例。选择套件或指定套件环境单跑。多选按选择顺序排队。按批次 ID 跟踪运行，关闭页面后已派发的批次仍可继续。

### 通过终端使用

在已构建的 Flutter Pilot 仓库根目录执行。将 `DIR` 换成宿主项目根目录的绝对路径，`DEVICE` 换成 `flutter devices` 显示的专用设备 ID，含空格的路径保留引号。先列出定义。后两条可按需选择启动网页中心或直接运行套件。

```sh
node dist/pilot-debug.mjs list --project "DIR"
node dist/pilot-debug.mjs center --project "DIR" --device "DEVICE"
node dist/pilot-debug.mjs run --project "DIR" --suite navigation_smoke --device "DEVICE"
```

中心在线时 `run` 可能先返回 `queued`。用同一项目参数执行 `status ID`、`report ID` 或 `cancel ID`，其中 `ID` 是返回的批次 ID。指定了自定义报告目录时查询也带上相同的 `--reports`。

## 报告与故障排查

**0.0.50 升级说明。** Flutter 和 Web 独立批次报告按用例展示执行时间线。失败时可查看失败步骤、断言和已记录的等待诊断，复制脱敏日志。支持按关键词、状态和耗时筛选，分项耗时用独立横条展示。

从测试中心或 CLI 完成新批次后，打开报告目录下的 `report.html`。默认定位到首个失败或运行错误的用例。搜索用例 ID、套件、目标 Key 或错误码，再按状态、耗时过滤。点击「耗时明细」比较分项；并行预热和累计截图与其他阶段可能重叠，不能直接相加。详见逐例 HTML、JSON 和已生成的 JSONL。检索只查本批次页面中的记录，不读取外部日志或原始网络正文。无需调整配置或更新宿主代码，Web 失败跟踪与敏感输入保护沿用原设置，旧报告不会改写。

**0.0.49 升级说明。** Flutter 独立批次合并连续相同的截图，保留各检查点。旧配置无需迁移。同 URL 多连接需要定向推送时，先更新宿主的 `pilot_debug_bootstrap.dart`，再按以下方式配置。

在 Debug 宿主用 `fixtures.connectWebSocket(uri, connectionKey: 'private')` 标识连接。连接名仅随本地握手头 `x-pilot-connection-key` 传递，使用 1–128 位字母、数字、点、下划线或连字符，以字母或数字开头。不要使用账户或凭据。`wsEndpoints` 只声明原始 URL，普通 WS 规则仍按原 URL 匹配。

例如 `events` 中配置 `{"id":"push","after":"ready","url":"wss://api.example.test/feeds","connectionKey":"private","text":"{}"}`。仅在本代在线连接中按 URL 和连接名精确匹配；省略连接名时仅按 URL。零条或多条均报 `WS_TARGET`，不广播、不重试。普通 VM 和浏览器测试不支持该字段，执行前拒绝。

**0.0.48 升级说明。** Flutter 独立批次默认保存未遮盖的检查点截图。批次所用 Scene 中有动作输入声明 `secret:true` 时，整批禁用截图，即使显式开启也不会保存。其他敏感页面请在升级前将 `launch.reportScreenshots` 设为 `false`。在 [测试目录](example/tests/index.json) 的 `launch` 中可改为 `"failure"`（仅失败）或 `"case_end"`（结束时）。打开一键报告或批次报告，点击用例封面，用左右方向键翻图。请保留原始截图目录。

单条调试在工作台查看运行结果。流程图选中用例后可看历史通过率和平均耗时，选择套件会缩小统计范围。通过率按通过次数除以通过与失败次数之和计算，平均耗时只统计其中有耗时记录的运行。独立测试中心按执行实例查历史，先看首个失败步骤，再沿时间线核对请求、消息、断言和清理。批次默认保存到 `.flutter-pilot/reports/<批次 ID>/`，打开 `report.html` 查看汇总，`batch.json` 与逐例 JSON 保存结构化结果。在 `launch` 设置 `"reportScreenshots": true` 保留完整截图检查点，使用 `"case_end"` 只采集终态，或用 `"failure"` 只在失败时采集。用完整截图模式做性能对比时保持同一批用例、设备和配置。

| 状态        | 怎么处理                                                   |
| ----------- | ---------------------------------------------------------- |
| `passed`    | 查看本轮实际验证到的断言和证据                             |
| `failed`    | 对照失败断言的预期和本轮结果，检查业务数据、定位和时间范围 |
| `error`     | 检查接入、配置引用、执行步骤及环境清理                     |
| `cancelled` | 检查取消前已经执行的步骤和清理结果                         |
| `uncertain` | 操作可能已发出。先核对页面与本轮业务结果，避免重复提交     |

| 现象                        | 优先检查                                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 列表中没有新用例            | 是否只改了 `docs/example/`，正式清单是否有映射，ID、文件名和 JSON 是否匹配，是否已刷新                                                               |
| 导入后提示找不到操作        | 按导入后的 Scene ID 更新用例，再检查操作 ID、`targets` 和 `call` 依赖                                                                                |
| VM 连接成功却没有 HTTP 记录 | 采集开关、当前会话、实际 Dio 实例。首请求可能早于注入或惰性客户端扫描，接入后重新触发可重复的读取请求                                                |
| 规则已应用却未命中          | 看本轮实际原始请求，逐项核对方法、主机、路径、请求字段、优先级、单条开关和当前激活场景                                                               |
| `401` 后重复刷新            | 停止触发。真实模式核对宿主环境和登录状态。Mock 模式检查登录、令牌刷新或初始化接口是否漏配                                                            |
| `missing_mock`              | 看独立报告中的阶段和候选规则，核对启动、认证和后台请求所需的公共场景                                                                                 |
| 等待超时或点不到            | 查看失败步骤、当前页面、Key 唯一性、滚动区域、键盘、禁用和遮挡状态                                                                                   |
| 模拟推送无效果              | 检查 URL、连接是否重建、订阅时机、实际消息格式，以及业务 ID 是否属于本轮                                                                             |
| 配置已改，运行仍用旧数据    | 先结束当前运行，再重载 Scene。出现 `runtime.stale` 时按诊断修复清单、规则或正文引用                                                                  |
| 业务测试提示指定业务套件    | 项目有多个套件时，在 `.flutter-pilot/quick-test.json` 的 `suites` 中列出要跑的套件，或在工作台点击「选择业务套件」后保存。只有一个套件时可省略该文件 |

## 通过 MCP 使用

在受信任项目的工作台进入「MCP」，开启服务，选择客户端并执行「一键适配」。确认客户端加载了 `flutter-pilot`。查功能时可以离线读取 `capabilities`、同名工具 Prompt 和 `get_usage_guide` 的 `overview`、`http`、`ws`、`ui`、`workflow`、`screenshot` 主题。执行前先用 `list_sessions` 确认项目和设备。

| 任务                 | 常用工具顺序                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 找到正确的目标和定义 | `list_sessions` → `get_network_status` → `list_scenes` → `list_scene_actions`                                                                                            |
| 修改或关闭 Mock      | 保存 Scene 文件 → `reload_rules` → `activate_scene`，结束时用 `deactivate_scene` 或恢复原场景                                                                            |
| 查本轮 HTTP 或 WS    | `get_requests` → `get_request`，或 `get_ws_messages` → `get_ws_message`。可按 HTTP `mocked`、WS `outcome` 和各自的 `ruleId` 筛选。                                       |
| 查看已经配置的 Mock  | `get_network_status` → `list_scenes` → 按 `files.scenes` 读规则与正文，结合本轮新流量核对命中。                                                                          |
| 探索当前页面         | `get_interactive_elements` → 按返回的 `actions` 选择工具并传入 `selector`                                                                                                |
| 执行已有操作         | `run_scene_action` → `get_scene_action_run`，需要停止时 `cancel_scene_action_run`                                                                                        |
| 继续等待登录的用例   | `get_test_run` 确认 `run.status` 为 `running` 且 `run.waitingForLogin` 为 `true`。用户明确确认后，用原 `sessionId` 和 `runId` 调用一次 `resume_test_run`，继续查询原运行 |
| 调试当前 App 的用例  | `list_tests` → `run_test` → `get_test_run`，需要停止时 `cancel_test_run`                                                                                                 |
| 独立套件             | `list_debug_tests` → `run_debug_suite` → `get_debug_batch`                                                                                                               |
| 查看画面或更新代码   | `take_screenshot`、`hot_reload`、`hot_restart`，按目标单独使用                                                                                                           |

从工作台或侧栏启动时，用 `list_tests` 返回的 `activeRunId` 找到当前用例。若用户已点击继续，直接查询进度。不要再次调用 `run_test`。

### 可直接交给 Agent 的任务示例

> 读取当前项目的 .flutter-pilot/docs/README.md，先找已有的帮助页操作和实际 Flutter Key。按本项目的接口协议新增一条帮助页测试，验证本轮 HTTP Mock、标题字段和页面文字。登记到已有清单，保留其他用例，先校验引用并列出改动。

> 在当前 Debug 会话从首页运行一次 help_mocked。记录运行 ID，等待终态，给出本轮请求、Mock 命中、页面标题和清理结果。若结果未确认，先核对业务状态。

> 在当前 Flutter Debug App 运行 help_real。先确认用例是 real_api。等我在 App 内登录并告诉你可以继续后，恢复同一次运行。最后核对本轮 GET /v1/help 未被 Mock、帮助页可见和清理结果。

### 在新对话中验证项目记忆

工作台的「复制初始化提示词」只写入剪贴板。发送给 Cursor Agent 后，在业务项目检查 `.cursor/rules/flutter-pilot.mdc`（工具调用规则）和 `.flutter-pilot/MEMORY.md`（本项目调试经验）。这两个文件由 Agent 维护，不在手册同步目录内。离线初始化时，未确认的运行信息应保留为待验证。

连接 MCP 和 Flutter Debug 后，新建对话发送「请截取当前 Flutter 页面」，核对项目和截图。再试「检查首页列表最近一次请求，说明实际响应是否被 Mock 改写」。如果没有记录，先确认采集状态和客户端接入。需要回归时，复用刷新操作，分别核对本轮 HTTP 命中与页面空状态。

## 项目文件速查

**手册更新。** 安装或升级后，扩展首次初始化宿主项目时同步当前安装包里的手册和示例。打开「使用手册」或启动独立测试中心也会检查内容。同名随包文件有差异时直接覆盖，无需备份。`.flutter-pilot/docs/.gitignore` 忽略生成文件及旧 `docs/backups/`。已跟踪的生成文件需先从 Git 索引移除。团队补充说明可另存为 `docs/team.md`。

**SQLite 缓存。** 宿主的 JSON 文件保存正式定义。独立测试中心在本机用户目录 `~/.flutter-pilot/test-index/` 缓存完整用例和文件指纹、执行摘要。重新打开时按文件信息检查缓存，运行前重新读取正式配置。需要重建缓存时关闭中心后移走对应缓存文件，再次启动。报告原件保存在项目或指定报告目录。用例中只放合成数据，秘密通过运行时输入。

以下路径均相对 `.flutter-pilot/`。

| 路径                                                | 用途                                                                                   |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `docs/README.md`、`docs/example/`                   | 随当前安装版本同步的本地手册和参考模板，由 Git 忽略                                  |
| `project.json`、`launch.json`                       | 项目标识、连接与设置，IDE 命名启动配置                                                 |
| `scenes/index.json`                                 | `version: 2` 的场景目录，按 `id` 找到 `directory`                                      |
| `scenes/<目录>/scene.json`                          | 场景名称、HTTP / WS 规则、动作的文件映射及顺序                                         |
| `scenes/<目录>/targets.json`                        | 本场景共享的控件别名与选择器                                                           |
| `scenes/<目录>/http/`、`ws/`、`actions/`、`bodies/` | 各规则、操作和正文资源。每条规则或操作各占一个文件                                     |
| `tests/index.json`                                  | `cases` 和 `suites` 映射、用例格式版本及独立批次 `launch`                              |
| `tests/cases/`、`tests/suites/`                     | 正式用例和套件，每个 JSON 存一项                                                       |
| `quick-test.json`                                   | 一键测试范围。`suites` 指定业务套件；多个套件时必须配置。`functional` 指定功能验证套件 |
| `reports/`                                          | 一键测试和独立批次结果、时间线与可选截图                                               |

手工修改 `scenes/` 后重载规则，修改 `tests/` 后刷新测试列表。导入交换包后，后续修改请落在正式目录。分享示例时使用合成数据，保留稳定的业务 ID，将运行时凭据、VM 认证地址和临时会话 ID 留在本机。

### 用例隔离与批量回归

以下是独立批次的启动策略。运行 `real_api` 时请按[一键测试](#一键测试)连接现有 App。

默认严格 Mock 使用现有 Debug 宿主的启动屏障。纯离线 UI 套件可在测试目录的 `launch` 设置 `runtime: "offline_ui"`，复用普通 Debug 入口和自动捕获的 VM。新套件的 `betweenCases` 默认为 `auto`。需要共享页面时，在离线套件的 `isolation.resetAction` 和 `isolation.verifyAction` 分别声明公共恢复动作和只读状态验证动作，均使用 `{ "sceneId": "...", "actionId": "..." }` 引用。起点验证动作仅使用 Flutter ValueKey 的 `wait_for_widget`。涉及全局、账户、持久化及原生状态的用例选择满足隔离需求的宿主或热重启策略。

离线 UI 模式下，省略 `entry` 会自动使用唯一的 `.vscode/launch.json` Flutter Debug 配置。有多个时使用 `launchConfiguration` 指定名称。找不到配置时使用 Flutter 工作目录的 `lib/main.dart`。严格 Mock 模式需要显式指定已接入启动屏障的 Debug 入口。同 isolate 复用要求宿主声明 `residentReset`，并逐例确认清理和新 Mock 代次。缺少常驻能力的 `auto` 批次保留热重启。显式 `host_reset` 在隔离前提不满足时停止。

用例应能单独运行，参数通过公共动作传递。提交步骤单独命名，使用 v3 `.dispatch` 锚点关联本轮请求和 Mock 命中，再验证最终界面。先验证单例，再交换顺序复验。批次结束后结合逐例报告核对动作、断言、截图、网络证据与清理。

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

[Web 示例](example/web-batch.json) 中的 scenePackage 用于导入 Scene，tests 和 suites 分别对应测试定义和套件。请在演示项目中使用，已有测试库请合并条目。先在本机 5173 端口提供示例中的 html，再从测试中心选择 web_smoke。每次执行点击按钮并核对结果，重复执行两次验证隔离。

Web 批次报告在 report.html 标明 WEB，汇总通过、失败、待确认和截图数量。逐例报告展示用例 ID，生成失败日志时提供日志链接。分享报告时保留完整批次目录。

### Flutter 内部路由（0.0.43）

在 Flutter Debug 会话中用 get_router_info 查看顶层路径，用 list_routes 查看可枚举的路由。确认项目支持 /help 后，可以调用 example_navigation 的 navigate_help。示例在 example/scene-package.json 中。登录守卫仍然生效，同路径需要显式刷新。导航后验证页面 Key 与本轮 Mock 命中。路由歧义或结果未确认时停止。升级时保留现有的点击入口，按用例目的选择操作。

### 严格 Mock 下保留页面和登录态

同一账号、同一页面的响应分支可在测试中心选择“保留页面和登录态”，或在套件中设置 `betweenCases: "reuse"`。仓库中的 examples/flutter 提供 resident_desk 套件和宿主回调示例。升级后先同步 Debug 入口，再选择复用模式。默认 `auto` 仍使用原有清理策略。

1. 在 Debug 入口的 `registerPilotBootstrap` 同时实现 `suspend` 和 `resume`，宿主才会声明 `residentReuse`。首例通过 `start` 正常启动。单例与首例可以用 `isolation.entryAction` 引用公共登录或导航操作。
2. 每例完成后撤销旧 HTTP 和 WS 通道，等待 `PilotFixtures.track` 登记的工作结束。宿主在 `suspend` 取消订阅和定时器，清理本例存储、表单与业务缓存，仅保留已验证可共享的身份和页面。无法保证隔离时抛错停批。
3. 下一例用新 runId、代次和凭据重新探测通道，确认后调用 `resume` 接入新客户端。同套件复用时执行 `isolation.resetAction` 恢复起点。每例都执行 `isolation.verifyAction`，仅允许等待 Flutter Key。用真实页面、账号标识和筛选条件检查起点。起点已满足时恢复动作可以是只读等待。
4. 在用例主步骤显式刷新或导航。在 v3 使用 `.dispatch` 绑定触发点，校验当前请求、Mock 规则、响应及最终页面。要验证首个页面请求时，不要把跳转放在入口动作、恢复动作或 setup。
5. 跨套件完整清理。换账号使用不同套件。权限、热重载和热重启专项保留 `hot_restart`。宿主不支持、恢复失败、结果未确认或断连时停止，不自动重放。报告中查看 `reuse`、恢复耗时、验证耗时及逐例证据。

### 普通 Debug 入口的逐例身份

`vm_mock` 是独立批次的 Mock 启动配置。需要[真实 API](#flutter-业务测试怎么选)时在用例中设置 `real_api`。

将 [VM 启动示例](example/vm-launch.json) 作为 `.flutter-pilot/tests/index.json` 的 `launch` 值，按项目修改入口。升级时已有 vm_mock 配置须补 `startupPolicy: "after_attach"`。在套件或其 cases 对象上二选一：

- `"loginProfile":"user-a"`：首个 setup 专用于登录，目标账号 Key 与访客 Key 互斥。已登录则仅跳过首项；访客需恰好一次成功的指定本地 HTTP Mock 和目标 Key。请将两个 Key 和规则 ID 换成实际值，所有启用的 HTTP 规则均使用直接 Mock。
- `"fixture":"guest"`：宿主在 UI isolate 注册 `ext.flutterPilot.fixture.` 前缀的 list、prepare、inspect、reset；每次返回 version 1、ok true 和本次 runId。list 返回 fixtures 和 active:null，inspect 确认 active 为目标且 ready:true，reset 确认 active:null。清理未确认即停止。

两种配置均不支持用例中途重启。用例之间热重启后重新核验。仅在隔离测试环境使用，Dio 接管前、其他客户端和 WS 不受 HTTP 兜底规则保护。

## Viktor 集成

从 0.0.56 起，Flutter 和 Web 项目升级后请重新加载窗口，在受信任的项目中初始化以同步指南。无需修改 Scene。

在工作台或使用命令「Flutter Pilot: 复制 Viktor 集成提示词」并交给宿主 Agent。升级后重新复制并执行提示词，把完整流程写入每次会话全文加载的 .harness/memory/integrations.md。请将启动入口、集成文档及调试记忆纳入版本管理。离线也可初始化，连接后核实会话再运行。详见 [操作指南](viktor-guide.md)。

## Monkey 智能探索

规划或定向测试先用 `plan_quick_monkey`（高级入口用 `preflight_monkey`）查看生效预算、阶段分配和重点入口。Agent 启动前展示时长或步数、重点及权重或目标时长。用户尚未约定时先让用户确认或调整，再用原参数派发，并可传 `confirmedPlanHash` 核对预检返回的 `definitionHash`。指定了 `seed` 时，修改或移除它后须重新预检才能使用计划确认。工作台和测试中心的预检会展示同一份计划。最终 HTML 先列异常、已执行与跳过步数、未确认的重点及计划与实际对照，异常详情包含已采集的时间线、现场截图和网络记录。

在已隔离的宿主里对 Agent 说「跑一下 Monkey 测试，先跑 100 步」，或在测试中心选「自动选择」。Runner 复用已有启动项、Mock、专用设备和可用的起始动作。缺少验证动作时会只读观察起点，隔离或起点无法确认时停止。结束后查阅自动打开的 HTML、异常分析和清理状态。见 [一句话测试指南](monkey.md)、[MCP 参数示例](example/monkey-quick.json) 与 [高级配置示例](example/monkey-profiles.json)。

在 Flutter Pilot 顶部「Monkey 配置」管理项目默认值、Profile、接入限制、忽略控件与单次运行。项目设置保存到 `.flutter-pilot/monkey.json`，项目忽略名单保存到 `.flutter-pilot/monkey-ignore.json`。两个文件都可直接编辑，下一次 Monkey 运行会读取。 [配置示例](monkey.md#忽略指定控件)。

Flutter 需要人工登录时用 `manualLogin: true`，探索完成后等人关闭用 `holdAfterRun: true`。`list_sessions.monkeySessions` 可按设备选择原 runId；`existingOnly: true` 不启动新 App。仅在用户确认对应阶段后传 deviceId 和 phase 给 `resume_monkey_run`。只支持严格隔离的专用模拟器，不接管普通会话。

Monkey 默认 `planned`。用 `plan_quick_monkey` 只读检查预算，用 `quick_run_monkey` 启动预探索和深度测试。定向测试可用 `planning.focus`，已知外跳用 `deferTargets`。运行时计划和覆盖经 `get_monkey_run.explorationPlan` 查阅。
