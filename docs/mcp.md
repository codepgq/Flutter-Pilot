# 通过 MCP 接入编码 Agent

项目和全局适配共用本机桥接。安装脚本、受信任的本地插件激活及 MCP 开启、检查或适配时会校验并同步随包版本，不改客户端配置。已有进程需重连；如 list_sessions 返回 versionMismatchCount，请更新并重载对应 IDE 窗口，再重连 MCP。

## 已连接 App 的真实请求与登录确认

`list_tests` 返回每条用例的 `mode` 和 `requiresLogin`。宿主在 `save_test.definition` 中保存选择，`run_test` 按 `testId` 执行。日常流程回归使用默认 `mock_scene`，上线前验证真实链路使用 `real_api`。[两种用例示例](testing.md#选择业务用例的请求方式)复用同一操作。独立批次 `run_debug_suite` 不支持 `real_api` 或人工登录等待。

通过 `run_test` 执行当前 Flutter Debug App 的 `real_api` 用例时，插件暂停 HTTP 和 WS Mock。用户在宿主 App 选择环境并手动登录，无需提供凭据。真实请求可能产生实际写入。

用 `get_test_run` 查询原 `runId`。若 `run.status` 为 `running` 且 `run.waitingForLogin` 为 `true`，等用户明确确认后调用 `resume_test_run({sessionId, runId})`。也可由用户在工作台或侧栏点击「已登录，继续测试」。重复确认或过期 ID 会报 `TEST_NOT_WAITING`。遇到取消、断线或响应丢失，查询原运行，无需再启动用例。若由工作台启动，先从 `list_tests.activeRunId` 获取运行 ID。详见[用例配置](testing.md#真实-api-与人工登录)。

## 连接与初始化

Flutter Pilot 的 MCP 服务名和客户端配置键均为 `flutter-pilot`，指南资源 URI 使用 `flutter-pilot://`。本次更名直接切换，已有旧服务配置不会自动转换；请在工作台重新适配，并在客户端移除旧条目后重连。

MCP 初始化会随服务信息返回专用的连接图标，PNG 以内嵌 data URI 提供，桥接离线时也可读取，无需访问网络或查找安装目录。客户端决定是否展示该图标；图标源文件位于 `resources/icons/mcp.svg`，发布图片位于 `resources/icons/mcp.png`。

MCP 让 Claude Code CLI、Codex CLI、Codex App 和 Cursor 复用插件已经连接的 Dart VM，在 Flutter Debug 应用中按 Key 定位、点击、输入和滚动，并读取 HTTP／WebSocket 记录验证结果。接入无需在应用中添加 Driver、测试入口或 helper。插件仍需在受信任的 macOS 本地 Cursor／VS Code 工作区中运行。

主要用于开发联调和多业务状态验证：API Mock 构造下单成功、失败、余额不足或不同资产数据，WS Mock 与主动消息驱动订单/资产事件，再通过 Key 精确操作目标组件。结构化快照和 Key 避免日常交互反复截图识别，减少耗时与 token；视觉样式与布局验收仍应补充截图。多状态任务按场景逐个切换并分别验证，防止规则和页面状态互相干扰。

## 开启与适配

1. 需要 Flutter 运行时操作时，用项目原来的入口启动 Debug 应用，在 **连接与诊断** 确认 VM 已连接；能力和指南可离线查阅。
2. 打开工作台 **MCP** Tab，开启 MCP。服务默认关闭，开关按当前工作区保存在 IDE 私有存储中。
3. 在目标 Agent 卡片中选择 **当前项目** 或 **全局**，默认当前项目，点击 **一键适配**。未开启服务时适配会同时开启当前工作区 MCP。
4. 按卡片提示在客户端加载配置。Claude Code 可能需要批准项目 MCP；Codex 可能需要信任项目、重新加载 MCP 或新建会话；Cursor 在 MCP 设置中确认 `flutter-pilot` 已启用，必要时重新连接。插件不会跳过这些客户端步骤。
5. 让 Agent 调用 `list_sessions`，确认项目与会话，然后执行后续工具。

全局适配允许指向同一可执行文件的别名，以及本机 nvm 安装的其他可用 Node.js 20+ 版本，保留已有启动路径。适配需要本机可用的 Node.js 20+；插件检测并保存其绝对路径，不自动安装运行时。桥接脚本存放在用户私有的稳定路径，升级插件后无需因为扩展安装目录变化重新配置 Agent。

**已配置，待客户端连接** 表示配置文件已就绪，不能证明 Agent 已加载。一键适配还会进行桥接自检，但自检不会使客户端被标记为已连接。只有实际 MCP 客户端握手后才显示连接信息。客户端信任、批准及组织策略无法仅从配置文件确认；状态未知时明确提示，不会静默改成全局配置。

## 在 Cursor 中初始化项目记忆

打开工作台 → MCP → Cursor 项目记忆，展开预览后点击「复制初始化提示词」，在目标业务项目的 Cursor Agent 中粘贴并发送。按钮只复制[提示词和模板](../resources/memory/init.md)，由 Agent 根据项目证据写入两个文件：

- `.cursor/rules/flutter-pilot.mdc`：说明何时优先调用 Flutter Pilot，以及如何选择运行目标。
- `.flutter-pilot/MEMORY.md`：记录启动配置、稳定 Key、场景和测试 ID、已验证经验及待验证项。不要写入凭证、响应正文或临时会话 ID。

无需启动 App 即可初始化。再次发送时核对变更是否保留了人工记录。要验证新对话能否主动调用工具，先确认 MCP 已连接并打开 Flutter Debug 页面，在新对话发送「请截取当前 Flutter 页面」。检查 Agent 是否通过 `list_sessions` 选中正确项目，并用 `take_screenshot` 返回实际画面。若没有调用，分别检查项目规则是否生效、客户端是否启用工具和 VM 是否在线。

要排查「首页为什么没有数据」，从[场景联调示例](scene.md#示例排查首页空列表)开始。

## 项目与全局范围

| 客户端          | 当前项目                    | 全局                                                  |
| --------------- | --------------------------- | ----------------------------------------------------- |
| Claude Code CLI | 项目 `.mcp.json`            | 用户级 Claude MCP 配置                                |
| Codex CLI       | 项目 `.codex/config.toml`   | `CODEX_HOME/config.toml`，默认 `~/.codex/config.toml` |
| Codex App       | 其实际加载的项目 Codex 配置 | 其实际加载的用户 Codex 配置                           |
| Cursor          | 项目 `.cursor/mcp.json`     | `~/.cursor/mcp.json`                                  |

Codex CLI 与 App 可能共用配置；卡片会显示共享来源，配置不会重复写入。是否支持项目配置以目标客户端实测为准。项目适配仅能访问绑定工作区，全局适配可以发现本机已开启 MCP 的工作区；全局适配不会为其他项目自动开启服务。所有有目标的操作均需传入明确的 `sessionId`。

Cursor 使用独立的 JSON 配置（兼容注释与尾逗号），在 `mcpServers.flutter-pilot` 下保存 `type:"stdio"`、Node 绝对路径和稳定桥接参数，保留其他服务及设置。项目与全局都有同名条目时，提示它们可能分别加载，不将任一范围标记为已覆盖；可在对应范围查看或移除本插件配置。客户端检测只检查 `cursor` 命令或 macOS 应用位置，不启动 IDE。当前已核对的 Cursor MCP 客户端名为 `cursor-vscode`，仅对应范围的实际握手会使卡片显示已连接；其他未知名称仍在客户端列表中展示。

Flutter 的 HTTP/WS、代理 HTTP 和 IDE 托管 Chromium 的 WS 历史保存在 IDE 私有存储中，按项目与 worktree 隔离。托管 Chromium 的 HTTP 历史可在当前 Context 内查询。见[读取网络正文和 Mock 命中](#读取网络正文和-mock-命中)及[私有存储结构](project-binding.md#复制worktree-与路径变化)。

路径及 stdio 字段依据 [Cursor 官方 MCP 文档](https://cursor.com/docs/mcp)。本机 Cursor 3.29.15 安装实现另确认客户端名及项目 / 用户配置独立标识；不将源码检查或合成 SDK 握手作为真实 Cursor Agent 业务验收。离线 `overview.agentAdapters`、`capabilities` 和 `get_usage_guide` 同名 Prompt 也可查阅接入入口。

已有其他 MCP 配置会保留。同名配置不匹配时显示冲突，点击 **修复本插件配置** 才替换该条目；**移除适配** 只移除确认属于本插件的配置。关闭 MCP 保留客户端配置，重新开启即可恢复。关闭工作台不停止后台服务；退出 IDE 或关闭工作区后会话不可用。

VM 认证地址不写入 Agent 配置。桥接进程通过私有 Unix socket 访问插件，每次请求校验本地会话凭证与工作区；注册文件、凭证和 socket 不进入项目仓库。

## 运行目标与网络来源

`sessionId` 选择项目；`list_sessions` 的 `runtimeTargets` 提供该项目内运行目标的 `runtimeId`、`generation`、种类、连接状态和能力。网络、Scene 工具可传 `target:{runtimeId,generation}`，同轮状态、历史和规则调用使用同一目标。多个连接目标必须明确指定；仅有一个连接目标时兼容原来的 `sessionId` 调用。离线 Scene 查询与配置可指定目标，旧调用沿用原默认目标。

```json
{
  "sessionId": "<从 list_sessions 取得>",
  "target": { "runtimeId": "<从 runtimeTargets 取得>", "generation": 1 },
  "limit": 20
}
```

以上是 `get_requests` 参数，`generation` 必须使用发现结果中的实际值。同目标工作台和 MCP 查询同一 HTTP 后端：Flutter 使用 VM 历史，代理使用代理历史；`get_requests` 返回摘要，使用 `get_request` 按同一目标的真实 ID 读取可用的原始/生效请求与响应快照（headers、body、状态、编码、字节数及截断标记）。查询失败或请求 ID 不存在均不回退另一库。代理 HTTP 采集和 Mock 只改变代理，停用 Mock 后仍可采集。WS、Widget Key、设备和热更新仍有 Flutter 专用语义，代理 WS 调用明确拒绝，不切换到 VM。

激活、临时状态、历史和执行快照按运行目标隔离；切换工作台选择不会重定向已启动运行。失效代次或已断开的运行时在副作用前失败，迟到结果不使旧目标恢复有效。先重新发现目标、核对实际业务结果，再决定下一步，不自动重放。离线指南、schema 和 Prompt 的读取不创建项目状态、不准备依赖、不启动进程。托管浏览器生命周期与 HTTP direct 入口见下方独立浏览器运行时。

## Agent 能力发现与使用指南

MCP 在连接初始化的 `instructions` 中发送功能介绍和“用户任务 → 工具 → 使用前提”指引。初始化说明、`overview.capabilityRoutes` 和 `capabilities` Prompt 共用[功能映射](../src/mcp/capabilities.ts)，`tools/list` 提供工具描述及实际参数 schema。

| 用户任务示例                               | 功能与主要入口                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| “截图”“截屏”“screenshot”“长截图”“对比布局” | 当前 Flutter App 优先 `take_screenshot`；长图先 `list_screenshot_targets`                                  |
| “启动 App”“热重载”“热重启”                 | `list_sessions` 确认已有会话，按需 `start_app`／`hot_reload`／`hot_restart`                                |
| “查接口报错”“模拟空数据、失败或资产数据”   | `get_network_status`、`get_requests`／`get_request`，需要 Mock 时重载并激活 Scene                          |
| “查 WS 正文和历史”“模拟推送”“发送消息”     | `get_ws_messages`／`get_ws_message`，断开后传 `history`。在线操作用 `inject_ws_message`／`send_ws_message` |
| “清理当前 HTTP/WS 历史”                    | `clear_network_history`（显式确认，限定当前 target）                                                       |
| “找控件”“点击”“滚动”“拖拽”“检查 Key”       | `get_interactive_elements`／`get_ui_snapshot`／`find_widget`、交互工具及 `inspect_key_issues`              |
| “输入”“清空”“复制粘贴”“收起键盘”           | `enter_text`／`edit_text`、`get_keyboard_state`／`hide_keyboard` 等键盘工具                                |
| “权限弹窗”“通知栏”“返回”“旋转设备”         | 按需检查设备通道，使用原生快照、交互或 `device_action`                                                     |
| “登录到主页”“执行已有操作”“保存复用流程”   | `list_scenes` → `list_scene_actions` → `run_scene_action`，查询或取消运行                                  |
| “验证真实 API”“我已登录，继续”             | [检查用例模式和等待状态](#已连接-app-的真实请求与登录确认)，按原运行 ID 继续                               |
| “回归测试”“验证 HTTP/WS/UI 关联结果”       | `list_tests` → `run_test` → `get_test_run`，需要时 `cancel_test_run`                                       |
| “支持什么功能”“查看参数”                   | 离线 `get_usage_guide`、`capabilities` 及工具同名 Prompt                                                   |

查看当前目标下所有 WS 服务端推送正文时，可先用 `get_ws_connections` 查看连接，再省略 `connectionId`、按 `direction:"inbound"` 和 `includeBodies:true` 调用 `get_ws_messages`，按 `total` 和 `limit`/`offset` 遍历所有页；若只查某条连接，再传其准确 `connectionId`。检查每条消息的 `original`、`effective`、`encoding`、`bytes` 和 `truncated`。大响应可减小页大小；二进制正文按 base64 表示，超出采集/存储上限的消息会标记截断。HTTP 则先从 `get_requests` 选 ID，再调用 `get_request` 读取详情。采集启用前的请求和消息无法追溯补录。

清理当前目标示例（不可恢复；需用户明确要求）：

```json
{
  "sessionId": "<当前项目 session>",
  "target": { "runtimeId": "<目标>", "generation": 1 },
  "domain": "all",
  "confirm": true
}
```

`domain` 可选 `http`、`ws` 或 `all`。HTTP 代理目标只支持清理 HTTP；WS 历史清理不关闭在线连接，并保留 API 目录、规则、Scene 和配置。清理结果会列出成功域与失败域，不应将部分成功报告为全部完成。

多项调试遇到异常，记录步骤和错误码，跳过依赖该结果的检查，继续独立任务，最后汇总失败和未验收项。仅确认 App 崩溃或进程退出才中止本轮运行时调试。UI_UNAVAILABLE 不代表崩溃；不要反复截图、自动 setup_automation、重启或切换设备。结果未知先核实，不重放。list_sessions 的 recentIssues 仅是本会话最近 20 条工具异常，不代表当前状态。

记录仅保存在当前项目 MCP 服务内存中，包含时间 `at`、工具名 `tool` 和错误码 `code`，服务停止即清空。Flutter 快照和普通截图复用的 UI 对象被 VM 拒绝时，仅在同一 isolate 自动重建并重试一次；长截图、输入、点击和超时不自动重试。普通 Flutter 截图或快照返回 UI_UNAVAILABLE、TIMEOUT 或 VM_DISCONNECTED 时保留 isError 并附带 continuation.action=continue_independent_checks。例如行情页截图失败，可继续查看本轮行情请求；视觉布局标为未验收。

单个 Scene 操作和测试仍失败即停，释放设备锁后再推进独立任务。MCP 独立批次默认在可恢复错误且清理完成后继续下一例，保留失败记录；崩溃、取消、结果未确认或清理失败时停止。通过 `run_debug_suite` 传 `continueOnError:false` 可关闭用例环境错误后继续；不改变 CLI 默认值。

例如用户在当前 Flutter App 上说“截图”，Agent 应选择对应项目并直接调用 `take_screenshot({sessionId,source:"flutter",mode:"screen"})`。普通截图无需先找 Key、读 Scene、激活 Mock 或安装 Appium。桌面、浏览器网页和其他目标使用对应工具；缺少目标上下文时先确认对象。仅截图不重启 App、不导航或切换 Mock；仅启动任务确认启动结果即可，后续按任务继续。

完整 Prompt 正文仍需 `prompts/get` 按需读取；`prompts/list` 只返回目录，启动时不会全量加载模板或执行运行时工具。客户端决定如何将初始化说明和工具提供给模型，服务端的指引不能保证 Agent 必然遵循，也不替代用户任务范围和客户端审批。

新增只读工具 `get_usage_guide`，无需 `sessionId`，插件未运行时也能读取：

```json
{ "topic": "http" }
```

| topic              | 内容                                                                            |
| ------------------ | ------------------------------------------------------------------------------- |
| `overview`（默认） | 能力场景、Prompt 导航、首次调用、规则文件和运行前提                             |
| `screenshot`       | App 普通截图、长图目标选择、设备整屏、图片返回与范围限制                        |
| `http`             | HTTP 详细请求/响应查阅、当前目标历史清理、Scene 规则与验证流程                  |
| `ws`               | WS 全消息正文分页查阅、当前目标历史清理、规则与双向消息验证                     |
| `ui`               | 快照发现真实 Key、父范围查找、点击／输入／滚动／等待、Key 诊断与修复            |
| `workflow`         | 保存并复用 Scene 操作、Test Case 关联 HTTP/WS/UI 断言、临时有状态 Mock 与热更新 |

同一份指南还可通过 `resources/list` 发现，URI 为 `flutter-pilot://guides/<topic>`，使用 `resources/read` 读取。工具入口兼容只使用 MCP tools 的 Agent，资源入口方便支持参考资料的客户端；两者返回相同内容。

支持 MCP Prompts 的客户端可通过 `prompts/list` 发现、通过 `prompts/get` 读取能力入口、`http_mock`、`websocket_mock`、`flutter_ui`、`mock_workflow` 四个场景模板，以及所有工具的同名模板。`get_ws_message`、`take_screenshot`、`start_app`、`hide_keyboard`、`hot_reload`、`hot_restart`、Scene 操作和测试工具可以直接按同名 Prompt 查找。

| Prompt                   | 查阅内容                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `capabilities`           | 用户任务到工具的功能映射，以及由当前注册表生成的全部工具和同名 Prompt 目录；只读查阅，无需任务或会话                |
| `app_screenshot`         | 当前 Flutter App 优先截图的最短路径；普通截图、滚动长图与包含键盘／系统 UI 的设备整屏及各自前提                     |
| `scene_action_quick_run` | 复用或启动 App、发现已有 actions、选择所需 Mock、传参运行、查询／取消、最终 UI 与本轮网络验证；包含工作台手动入口   |
| `scene_action_authoring` | `scenes/` 唯一来源、真实 Widget Key、无 target 的 `hide_keyboard`、公共 `call`、秘密参数、预检、归档及 Test Case v2 |

先只查阅能力：

```json
{ "name": "capabilities" }
```

再按任务读取快速运行流程：

```json
{
  "name": "scene_action_quick_run",
  "arguments": { "task": "复用当前项目的邮箱登录操作并验证主页与本轮 Mock 命中" }
}
```

例如读取热重启提示词：

```json
{ "name": "hot_restart", "arguments": { "task": "修改订单 Mock 后重启并验证空状态页面" } }
```

每个模板可传可选 `task`，描述具体目标；工具模板包含准备、操作及验证步骤，并直接引用生产工具 schema，`task` 本身不是工具调用参数。全部模板都可在 IDE 离线时读取，读取不会自行启动 App、修改 Mock 或执行 UI。`capabilities` 与 `get_usage_guide` 用于只读查阅；真正执行运行时任务时，再选择准确项目并检查对应能力与前提。

等待失败可分别查阅 `wait_for_widget`、`get_scene_action_run` 和 `get_test_run` 的同名 Prompt。直接等待的 `diagnostics`、Scene 运行的 `failure.diagnostics` 及测试步骤的 `steps[].failure.diagnostics` 包含 `selector`、`condition`、`timeoutMs`、`attempts` 和 `lastObservation`；先区分当前未找到目标与已找到但状态不满足，再检查页面、Key、键盘或网络，不盲目增加超时或重放操作。

工具和 Prompt 以客户端实际加载的 MCP 桥接版本为准。更新插件后，需让 IDE 加载新版插件，再按客户端要求刷新、重连或新建 MCP 会话，以重新获取初始化说明、工具与 `prompts/list`；安装文件更新不代表已经运行的桥接进程或客户端缓存同步更新。加载与重连本身不启动 App 或执行 UI。

Agent 的可调用能力由 `tools/list` 提供，Prompts 是可选的使用指导；未读取 Prompts 不等于工具不存在。初始化说明已明确列出所有工具及同名 Prompt 入口。不支持 Prompts 的客户端仍可通过工具描述和 `get_usage_guide` 发现用法。新增工具必须补齐同名提示词；重要使用流程也需进入场景 Prompt 与 `overview` 导航，类型检查及真实 MCP stdio 测试校验完整覆盖、离线发现和可读性。

指南明确由 Agent 文件工具增量编辑规则，先通过 `get_network_status` 获取准确路径并保留已有规则。HTTP Mock 响应正文必须序列化为字符串。原始 JSON 请求体可通过 `match.bodyJson` 完全匹配字段，通过 `match.bodyRegex` 对字符串字段做整值正则匹配，配置见[规则格式](scene.md#匹配-json-请求体)；WS 规则针对业务连接，连接临时规则不能写入持久文件。保存后调用 `reload_rules`，检查所需域加载及客户端接入，再用 `activate_scene` 激活目标场景并验证本次新记录。先通过 `list_scenes` / `list_scene_actions` 复用已有操作；只有首次编写、Key 失效或起始页不匹配时才探索快照。无 Key 时可显式使用文字、语义、类型、祖先范围或快照引用；不静默更换定位方式。完整步骤与失败处理见 [Scene 说明](scene.md)。

例如用户要求“模拟订单列表空数据并验证页面”，Agent 应先读取 `http`／`workflow` 指南，选择对应项目会话，读取并编辑规则，再完成重载、Mock、Key 操作和结果验证。具体是否主动调用仍由客户端 Agent 根据任务和上下文决定；MCP 说明提供发现与操作指引，不替代用户授权和客户端审批。

## 保存 Scene 操作并运行 Test Case

固定登录、填表、下单确认操作可由 Agent 首次探索并验证，再保存到 `files.scenes` 的 Scene targets/actions 中，`reload_rules` 更新快照。`list_scenes` 发现概要，`list_scene_actions({sessionId,sceneId})` 查询 targets、操作说明与参数。`run_scene_action({sessionId,sceneId,actionId,inputs?,backend?})` 显式启动后台运行；公共操作不会切换当前 Mock，也允许无 Mock 执行。`get_scene_action_run` 查询进度，`cancel_scene_action_run` 请求取消。等待失败的 `failure.diagnostics` 保留实际选择器、条件、期限、次数和最后观测，区分未找到目标与状态未满足；先核对起始页面、登录前提及本轮 Mock 命中。流程只在显式启动时执行；Scene 激活、重连或重开 IDE 不会触发 UI。完整格式见 [Scene 说明](scene.md)。

步骤的 `target` 是共享选择器名称。例如 `targets.emailInput = {"source":"flutter","key":"emailEntry.input"}`，`target:"emailInput"` 会编译为按该 Widget Key 精确定位。Agent 无需逐步截图或重新探索；运行时核对当前挂载控件的唯一性与可操作状态，避免沿用页面切换前的对象。工作台步骤预览展示对应 Widget Key 和来源。

[示例动作目录](scene.md#示例动作目录) 已归档不同登录起点和公共表单操作，步骤定义统一来自 [随包 Scene 示例](../resources/example.scenes.json)。业务项目采用同样的入口 → `call` → 公共操作结构，显式传递参数并保持秘密属性；修改后重载快照，每个动作使用独立 actions/*.json 文件。输入改变布局时显式 `hide_keyboard` 确认收起再继续。

执行前记录本轮请求基线，结束时分别检查操作终态、最终 UI 和新请求 Mock 命中。HTTP `applied` 不保证每个客户端或启动首请求被覆盖，`completed` 不保证后台初始化都成功；发现真实 401 / refresh 循环应停止触发、补齐实际漏接口再验证。有意模拟的 503 等失败应单独说明，不能当作完整业务通过，也不能与漏 Mock 混为一谈。

需要业务通过标准时，在 `list_tests` 返回的 `files.tests` 保存 Test Case，使用 version:2 引用同一 Scene action。测试可组合临时 Scene、有状态 HTTP Mock、原始请求参数断言、响应变量提取、关联 WS 和精确订单行 UI 断言。`run_test` 返回 `runId` 后后台执行，`get_test_run` 查询，`cancel_test_run` 取消；只有 `passed` 表示测试通过，操作的 `completed` 不代替业务断言。完整定义与示例见 [测试指南](testing.md)。

| 工具                                          | 行为                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `list_scene_actions` / `list_tests`           | 查询已加载 Scene 操作 / 测试定义和路径，不要求 VM 在线                                                        |
| `save_test`                                   | 在受信任本机项目写入单个用例，新增省略 revision，更新时按 list_tests 返回的 revision 检查冲突                 |
| `run_scene_action` / `run_test`               | 接受 `sessionId`、`sceneId` + `actionId` / `testId`、可选字符串 `inputs` 和 `backend`，显式启动并返回 `runId` |
| `resume_test_run`                             | 用户确认登录后用原 `sessionId` 和 `runId` 继续等待中的用例                                                    |
| `get_scene_action_run` / `get_test_run`       | 接受 `sessionId`、`runId`，只读查询进度、步骤与证据                                                           |
| `cancel_scene_action_run` / `cancel_test_run` | 接受 `sessionId`、`runId`，停止后续动作，等待当前动作结束和资源释放                                           |

测试观察以主流程触发前的本轮基线为准；事件在指定 HTTP 断言成功后注入，用响应 `orderId` 关联 WS 与订单行，不能以任意旧 pending 通过。测试结束恢复自身临时 Mock，已经发生的登录和订单不能回滚。超时、断线或取消后不自动再次点击 confirm 或注入事件；检查结果和证据后再决定下一步。模拟注入验证 App 处理事件，真实后端链路应等待真实事件。

## 从 Agent 启动 App 并执行场景

App 尚未运行时，`list_sessions` 的 `capabilities.appLaunch.configurations` 提供当前工作区可用的命名 Dart Debug launch 配置，仅读取名称，环境变量和启动参数不对 Agent 输出。调用 `start_app({sessionId,configurationName,deviceId?,timeoutMs?})` 让 IDE 启动该配置；多设备时可用原生 `deviceId` 明确选择模拟器或实体设备，只覆盖该次启动的设备字段，不修改 `launch.json`。同名已运行会话会复用，显式指定设备时要求能确认设备一致；其他项目、手动 VM、设备不同或无法确认、多个调试会话不会被替换。配置必须来自工作区已有配置，不接受任意命令或临时启动参数。首次编译超过等待时间时可能返回 `TIMEOUT`，应先查询 `list_sessions` 和 IDE 调试控制台，不能重复启动。

IDE 明确拒绝或抛出启动错误、目标调试会话结束时会释放启动状态，包括在两次轮询之间快速结束的会话。等待超时后的 `pendingConfiguration` 表示结果尚未确认，继续拦截重复启动；等待已结束后不因此锁住场景重载等其他工作台功能。后续启动或结束事件会解除待确认状态；若 IDE 没有产生调试会话，检查控制台后可重新加载当前 IDE 窗口恢复。IDE 启动请求本身仍在等待时，应先完成或取消 IDE 的设备／配置提示。

`capabilities.appLaunch.sessions` 返回当前项目会话的 ID、显示名称、已确认的 `configurationName` 和设备 ID，不包含环境变量或启动参数。匹配使用准确的配置名称，允许 IDE 为显示名称添加工作区后缀。重开窗口后从 IDE 当前会话恢复配置身份；仅经 DTD 发现、无法确认配置的会话返回 `APP_SESSION_UNCONFIRMED`，在 IDE 选中该会话后重新打开工作台再检查，不能按显示名称猜测或重复启动。

完整执行顺序：选择项目 → `reload_rules` → `activate_scene` → `start_app`（App 未运行时）→ 检查 VM 与 HTTP Mock 接入 → `list_scene_actions` → `run_scene_action` → `get_scene_action_run`，最后验证主页与本轮请求。App 启动完成只表示连接到对应 VM，启动首请求可能早于 Mock 注入；登录及进入主页由已保存操作执行。Scene 激活、文件重载和 IDE 恢复不会自行启动 App 或重放 UI。

VM HTTP 状态包含 `attachedDioInstances`、`coverageMessage` 和 `warnings`。已应用只证明现有 Dio 已接入。若客户端在提交回调中才创建，首次请求可能早于扫描；需要稳定的无人介入流程时，在 App 的 Debug 启动入口提前创建流程所需客户端，页面就绪后再 `reload_rules` 同步。固定等待不能解决回调内部才创建客户端的问题，也不能用重跑提交来代替确认结果。

## 通过 MCP 热重载与热重启

Agent 可以直接调用两个 MCP 工具控制当前应用：

- `hot_reload`：应用已保存的源码变更，保留当前内存和页面状态，不重新执行 `main` 或 `initState`，也不保证重新请求 API。
- `hot_restart`：重置应用内存状态并重新执行入口，页面回到应用定义的初始状态；磁盘持久化数据不会因此自动清除。

`list_sessions` 的 `capabilities.lifecycle` 返回当前会话是否支持热更新及繁忙状态。两者都需要 `sessionId`，可选 `timeoutMs` 为 100～30000 毫秒，默认 30000 毫秒。例如：

```json
{ "sessionId": "从 list_sessions 获取", "timeoutMs": 30000 }
```

首版仅控制当前已连接 VM 准确对应的 Cursor／VS Code Flutter Debug 会话。应用可由 IDE 启动或附加；无法绑定调试会话、会话已结束或不支持操作时返回明确诊断，不会操作其他项目或当前碰巧处于焦点的会话。仅手动输入 VM 地址且无法关联 IDE 会话时不可用。Agent 使用 MCP 入口即可，无需额外终端操作。

“修改 API → restart → 展示不同状态和 UI”的流程是：增量修改目标 Mock 文件，调用 `reload_rules` 检查加载和同步，激活所需场景，记录请求／消息基线，再调用 `hot_restart`。热重启不会代替规则文件重载；仅修改源码且需要保留页面状态时选择 `hot_reload`。编译失败时先修复源码，不自动改成热重启。

VM 连接未断时，已有采集／Mock 开关维持，并重新发现运行时对象。启动首请求可能早于 Mock 重新注入，因此不能保证拦截；检查工具返回的 `network` 及 `get_network_status`，必要时待接入后按 Key 再次触发请求。实际 VM 断线后停止运行时 Mock；重新连接后自动恢复已保存的激活场景，等待旧租约到期并检查分域状态。

热重载用当前 Flutter Isolate／Group 的成功事件确认，热重启用旧 Flutter Isolate 消失且新 Isolate 就绪确认。部分运行时在源码无变化时不发送重载事件，此时可能超时并返回 `completed=false`，需要检查当前 UI 和 IDE 诊断；不将调试协议响应本身当成更新成功。

工具完成表示热重载／重启流程完成，业务结果需要另行验证。重新读取 UI 快照和 WS 连接，不复用旧 UI 对象或 `connectionId`；检查本次新 HTTP／WS 记录的规则命中、有效正文及页面状态。超时、取消或断线后先查询当前状态和新记录，不自动重试重启。

## 移动交互与设备自动化

工作台 MCP Tab 提供设备自动化准备、设备选择、连接／断开、取消和诊断。VM 可独立使用，设备通道操作原生页面、权限弹窗、系统键盘和系统导航。Appium 3.9.0、UiAutomator2 8.7.3、XCUITest 12.22.8 由插件私有管理；首次准备才下载。iOS 真机使用用户预签名 WDA。完整接口、示例、坐标与取消约束见 [移动交互指南](mobile-automation.md)。

| 类别       | MCP 工具（均提供同名 Prompt）                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| 环境与设备 | `get_automation_status`、`setup_automation`、`connect_device`、`disconnect_device`                   |
| 手势       | `tap`、`double_tap`、`long_press`、`drag`、`swipe`、`pinch`、`rotate_gesture`、`perform_gesture`     |
| 编辑与键盘 | `enter_text`、`edit_text`、`press_key`、`get_keyboard_state`、`hide_keyboard`、`editor_action`       |
| 定位与系统 | `get_ui_snapshot`、`find_widget`、`wait_for_widget`、`scroll`、`device_action`、`inspect_key_issues` |
| 截图       | `list_screenshot_targets`、`take_screenshot`                                                         |

auto 在设备连接后使用设备输入；失败不会换通道重放。device 快照和整屏截图包含系统 UI。Flutter 转设备坐标要求 VM／设备／App 进程身份与窗口布局均可确认。动作已发送但未确认时先检查状态，不自动重试。

## Widget 定位与 Key 诊断

正式定位支持精确的 `ValueKey<String>` 与 `ValueKey<int>`，工具参数 `key` 使用字符串或整数。可用 `ancestorKey` 限定父节点范围；Key 在局部树中可重复，范围内多个匹配会报告 `AMBIGUOUS_KEY`。

```json
{ "sessionId": "从 list_sessions 获取", "key": "login.submit", "ancestorKey": "login.page" }
```

工具不会把 Key 的显示文本作为标识，也不会在失败后静默切换目标；可以显式选择文字、语义、类型、快照引用或坐标。`UniqueKey`、对象身份 Key 及自定义 Key 子类不作为稳定 Key 选择器。每次操作重新查找，Hot Restart 后不复用旧对象。

`find_widget` 返回 `NOT_FOUND` 只说明当前未找到：页面可能尚未进入，或者列表项尚未创建。`inspect_key_issues` 检查当前已挂载交互目标的缺失／不稳定 Key，不是全项目静态审计。稳定的外层 Key 能唯一定位内部交互节点时，不会要求给框架内部所有节点补 Key。诊断尽可能包含源码位置，无法可靠映射时会说明。编码 Agent 应结合业务源码补 Key，再热重载或重启并重新验证。

未连接设备时，点击与滚动通过 Flutter pointer 事件和命中测试执行，不直接调用按钮回调；遮挡、禁用、屏幕外目标可能无法操作。输入先取得焦点，再走 Flutter 文本编辑更新链路，支持 formatter 和 `onChanged`；它模拟文本编辑协议，**不覆盖真实系统键盘 IME 组合输入**。

同一会话的 UI 操作串行执行，多个 Agent 的一次手势不会穿插。多个工具调用组成的业务流程不持有跨调用锁。等待和滚动均有上限；操作超时可能已经触发业务，Agent 应先查询界面或网络结果，不能自动重试点击。

## App 截图

当前 Flutter App 的“截图／截屏／screenshot／长截图／布局对比”任务优先使用本 MCP。读取 `app_screenshot` Prompt 或 `get_usage_guide({topic:"screenshot"})` 可查看最短流程，无需先运行 Scene、配置 Mock 或探索 Key。

选择已连接 Flutter Debug VM 的项目会话，通过 `take_screenshot` 获取当前 Flutter App 的 PNG；无需 Appium，图片以 MCP 图片内容返回，需客户端支持显示图片。当前屏幕的参数示例：

```json
{ "sessionId": "从 list_sessions 获取", "source": "flutter", "mode": "screen" }
```

滚动长图先调用 `list_screenshot_targets` 查询当前可见的向下滚动区域，再将所选区域 ID 作为 `targetId` 传入：

```json
{
  "sessionId": "从 list_sessions 获取",
  "source": "flutter",
  "mode": "long",
  "targetId": "从 list_screenshot_targets 获取"
}
```

只有一个候选区域时，可以省略 `targetId`；存在多个区域时须指定。区域 ID 仅对当前页面有效，页面变化后应重新查询。长图从所选区域顶部采集到末尾，完成或失败后尝试恢复原滚动位置。它适用于普通向下滚动的 Flutter 列表和懒加载项；采集时保持页面与窗口稳定，动画或异步加载可能改变内容。嵌套、反向和横向滚动，以及原生平台视图暂不支持。`source=flutter` 图像仅包含 Flutter 渲染内容。设备连接后使用 `source=device, mode=screen` 获得包含系统栏、原生键盘和弹窗的整屏 PNG，并返回图片尺寸、方向与窗口坐标信息。

截图最高为 2 倍逻辑像素；长图最多 32 屏、30,000 像素高、2,400 万像素或 45 秒。MCP 图片传输上限为 32 MiB（含 Base64 和 JSON），客户端单次工具调用超时建议设置为至少 90 秒。超限或失败时不会返回不完整图片。

## 读取网络正文和 Mock 命中

1. 用 `list_sessions` 选择项目。查看当前流量时固定对应的 `target:{runtimeId,generation}`。读取已保存的 WS 历史时见下表。
2. HTTP 用 `get_requests` 列表，可传 `mocked:true` 或 `ruleId` 筛选实际命中。用返回的 ID 调用 `get_request`，检查原始与生效的请求、响应、headers、body、状态码和规则 ID。排查漏 Mock 时去掉命中过滤。
3. WS 用 `get_ws_connections` 查连接，`get_ws_messages` 可按 `connectionId`、`direction`、`search`、`ruleId` 或 `outcome` 分页筛选。省略 `connectionId` 可看所选范围内的所有连接。传 `includeBodies:true` 同页带正文，或用 `get_ws_message` 按 ID 读取单条。`replaced`、`dropped` 表示规则处置，`synthetic` 表示注入。检查 `bytes`、`encoding`、`truncated` 及 `original/effective`，丢弃消息无 `effective`。
4. 查看已有 Mock 时用 `get_network_status` 查看分域采集和应用状态，`list_scenes` 查看场景及激活情况，由 `files.scenes` 找到规则及正文。变更后 `reload_rules` 并按需 `activate_scene`。测试操作前记下请求或消息基线，结束后独立核对本轮命中及最终 UI。

| 查询范围                     | 传参方式                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 当前 Flutter 或托管 Chromium | 传当前 `target`。代理仅支持 HTTP。                                                                           |
| Flutter 本地 WS 历史         | 传 `history:"flutter"`，省略 `target`。                                                                      |
| 托管 Chromium 本地 WS 历史   | 传 `history:"browser"`。可省略 `target` 查本项目记录，或按历史返回的 `runtimeId/generation` 固定旧 Context。 |

历史查询需要 IDE 的 MCP 服务可用，即使 App 已断开或 Context 已关闭也可读。正文从开启采集后开始保存，受 `retentionDays`、`maxRecords` 和正文大小限制。WS 正文还受 256 KiB 上限约束，浏览器历史按项目最多保留 32 MiB 消息记录内容。高流量或存储失败时用 `get_network_status.ws.history.omitted` 检查未保存计数，浏览器关闭后可用 `get_browser_status.wsHistory` 查看本会话的计数。

清理当前目标用 `clear_network_history` 并传 `confirm:true` 与 `domain:"http"`、`"ws"` 或 `"all"`。清理旧浏览器 Context 用 `history:"browser"`、`domain:"ws"` 和准确的历史 `target`。WS 清理保留在线连接。规则、Scene、配置、API 目录统计和其他项目数据保留。

## WebSocket 主动消息

先开启 WS 采集并确认目标连接已接入，再调用 `get_ws_connections` 选择在线且 `capture=attached` 的准确连接。两个工具均复用 App 现有连接，不新建 WebSocket：

- `inject_ws_message`：向 App 接收链路注入模拟服务端事件，用于构造订单状态、资产更新等页面状态，不发给服务端。
- `send_ws_message`：经 App 当前真实连接发往服务端，适合发送指定订阅或测试消息；当前 outbound 规则仍会生效，消息可能被替换或丢弃。

公共参数是 `sessionId`、`connectionId`；正文选择 `text` 或 `topic` + `data`，两种方式互斥。`topic` + `data` 会序列化为 JSON 对象 `{"topic":"...","data":...}`，`data` 可以是任意 JSON 值；项目采用其他字段、数组信封或 Socket.IO 帧时，使用 `text` 提供符合真实协议的完整文本。正文受运行时 UTF-8 字节上限限制。

例如，调用 `inject_ws_message` 的参数如下，业务 topic 与字段应根据目标项目调整：

```json
{
  "sessionId": "从 list_sessions 获取",
  "connectionId": "从 get_ws_connections 获取",
  "topic": "assets.updated",
  "data": { "balance": "100.00" }
}
```

通过 `send_ws_message` 发送原始文本的参数示例：

```json
{
  "sessionId": "从 list_sessions 获取",
  "connectionId": "从 get_ws_connections 获取",
  "text": "{\"topic\":\"orders.subscribe\",\"data\":{\"orderId\":\"example\"}}"
}
```

调用前记录消息 ID 或时间基线，调用后使用 `get_ws_messages` 并传 `includeBodies=true` 核对新消息的方向、`original`、`effective`、`outcome` 和 `ruleId`，再验证页面或服务端业务响应。工具成功不等于服务端已收到或业务处理成功。连接重建后重新选择连接；超时、取消或断线后先查结果，避免自动重试造成重复业务事件。当前不提供定时消息或自动应答。

## 工具列表

| 工具                                               | 用途                                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `get_usage_guide`                                  | 按主题读取规则编辑、UI 定位和验证指南，无需在线 IDE                                                                       |
| `list_sessions`                                    | 获取已开启 MCP 的项目和能力                                                                                               |
| `start_app`                                        | 复用或启动当前项目已保存的命名 Debug 配置，可指定已确认的设备                                                             |
| `hot_reload` / `hot_restart`                       | 控制当前 VM 对应 IDE 调试会话的热重载／热重启                                                                             |
| `list_scene_actions` / `run_scene_action`          | 读取或显式运行保存的参数化操作流程                                                                                        |
| `get_scene_action_run` / `cancel_scene_action_run` | 查询或取消流程；completed 仅代表操作完成                                                                                  |
| `list_tests` / `run_test`                          | 读取或显式运行含本轮 HTTP/WS/UI 断言的 Test Case                                                                          |
| `resume_test_run`                                  | [人工登录后继续原运行](#已连接-app-的真实请求与登录确认)                                                                  |
| `get_test_run` / `cancel_test_run`                 | 查询或取消测试；只有 passed 表示测试通过                                                                                  |
| `get_interactive_elements`                         | 发现可交互控件，返回可直接操作的临时 selector                                                                             |
| `get_ui_snapshot`                                  | 获取有界的已挂载 UI 结构                                                                                                  |
| `find_widget`                                      | 按 Key 查询目标                                                                                                           |
| `scroll` 无动画定位                                | Flutter 稳定 Key 配 `offset:240`、`offset:"max"` 或 `pageIndex:2`，三选一。参见 [Scene 示例](scene.md#flutter-无动画定位) |
| `tap` / `enter_text` / `scroll`                    | 点击、替换输入内容、滚动                                                                                                  |
| `get_keyboard_state` / `hide_keyboard`             | 查询键盘状态或收起并确认稳定隐藏；之后再等待和点击目标                                                                    |
| `wait_for_widget`                                  | 等待出现、消失或可操作                                                                                                    |
| `inspect_key_issues`                               | 诊断当前界面交互目标的 Key                                                                                                |
| `list_screenshot_targets`                          | 查询当前可见的长图滚动区域                                                                                                |
| `take_screenshot`                                  | 截取当前 Flutter 屏幕或指定区域滚动长图，返回 MCP PNG 图片                                                                |
| `get_network_status`                               | 查询采集／Mock／规则加载状态和文件位置                                                                                    |
| `get_requests` / `get_request`                     | 分页查询 HTTP 记录与详情                                                                                                  |
| `get_ws_connections` / `get_ws_messages`           | 查询 WS 连接和消息；`includeBodies` 请求正文                                                                              |
| `get_ws_message`                                   | 按 ID 读 WS 原始和生效正文，支持在线目标及本地历史                                                                        |
| `inject_ws_message`                                | 向 App 注入模拟服务端消息，支持原始文本或 topic/data                                                                      |
| `send_ws_message`                                  | 经 App 真实 WS 连接发送消息，受当前 outbound 规则影响                                                                     |
| `reload_rules`                                     | 增量刷新目录摘要并装配当前激活 Scene，无 `domain` 参数                                                                    |
| `list_scenes`                                      | 列出场景摘要（ID、名称、规则数量）、激活场景和 HTTP/WS 应用状态，支持 VM 离线查询                                         |
| `activate_scene` / `deactivate_scene`              | 持久选择或停用场景；离线待应用，重连自动恢复                                                                              |
| `set_capture_enabled`                              | 控制指定 `http`／`ws` 域采集；关闭暂停该域 Mock，重新开启恢复                                                             |

除 `get_usage_guide`、`list_sessions` 外，工具均需 `sessionId`。正式参数及边界以客户端发现的工具 schema 为准。MCP 不提供任意 Dart 求值或规则增删改工具。

## Agent 操作示例

可以向编码 Agent 下达以下任务：

> 读取 Flutter Pilot 的 `get_usage_guide`（http／ui／workflow），调用 `list_sessions` 选择当前项目。查看 `get_network_status` 返回的规则路径，保留已有规则，只修改产品详情 Mock 正文。保存 `.flutter-pilot/scenes/` 后调用 `reload_rules`，确认加载成功，再用 `activate_scene` 激活目标场景并检查 HTTP 应用状态。通过 `get_ui_snapshot` 找到实际产品及详情 Key，确认目标唯一后点击产品，等待详情出现，查询对应 HTTP 请求并验证响应字段。无 Key 时可明确使用唯一的文字／语义选择器；歧义时限定范围后重新验证。

> 分别构造接口成功、失败和空数据三个场景。每次只激活对应场景，保存后 `reload_rules`，确认采集和 Mock 状态，再用 `hot_restart` 重置页面状态。检查重启返回的网络状态及本次新请求；如果启动请求早于 Mock 接入，待接入后按 Key 再次触发。最后核对接口命中和对应 UI，不把热重启完成当作场景通过。

HTTP 与 WS 规则使用 [Scene v2 目录存储](scene.md#目录存储)。`files.scenes` 返回 `scenes/index.json`；`list_scenes` 支持 `offset/limit/search`（默认50、最多200），列表不读正文；`list_scene_actions` 返回操作文件路径。`reload_rules` 增量刷新并隔离错误，激活 ID 保存到 IDE 项目私有存储。导入导出使用 v2 内联正文交换包，旧 scenes.json 需显式迁移。

## 可用性与验证边界

MCP 能连接不代表全部运行时能力均可用。请在 Tab 中查看 VM 状态和能力探测结果；不支持的 Flutter 运行时返回明确诊断。首次真实验证以 iOS 模拟器为基线，Android、真机及具体客户端版本通过范围以 [CHANGELOG](../CHANGELOG.md) 和 `.harness/momory/IMPLEMENTATION.md` 为准，不能用传输层单测替代设备验收。

未打开 IDE、当前工作区未开启 MCP 或 VM 尚未连接时，Agent 会获得可用性提示。配置已写入但工具尚未出现时，先按客户端卡片提示检查信任、加载及策略状态，再重新检测。

规则重载结果中 `loaded` 表示读取及校验通过；`status.scene.runtime.http` / `ws` 分别返回 `unneeded`、`pending`、`applied`、`error`、`unsupported` 或 `paused`。`pending` 表示仍需连接或发现 Dio / 目标 WS 连接，代理模式的 WS 为 `unsupported`。激活不等于实际命中，需查询本次新记录核验。

适配卡片提示项目、全局及 Claude local 配置的同名覆盖关系。未知 Codex 握手名只显示实际名称，不推断来自 CLI 还是 App。

MCP 配置和 stdio 连接不需要 macOS 钥匙串。隔离 IDE 验收可能触发宿主自身的钥匙串提示，因此 `test:ide:mcp` 默认跳过 GUI，不能作为日常自动回归运行。

## Web 手动浏览器 HTTP 代理

普通 Chrome 的本机同源、有状态 Mock 可改用 [普通浏览器专用入口](web-runtime.md#普通浏览器-http-mock)。离线 `overview.localBrowserMock`、`http.localBrowserMock` 可查操作；它不属于下述正向代理 target。

无 pubspec 的 React/Vue/Vite 项目可发现，普通 Node package.json 不自动识别。原生 HTML 或混合仓库在工作台「连接与诊断 → Web 项目接入」显式保存本地 HTTP/HTTPS URL 与子项目相对根目录，沿用项目 UUID、Scene v2 和同一 MCP。打开、查询状态或读取指南不会准备代理；先显式准备引擎和开启 HTTP 采集，再按实际监听端口配置专用浏览器。HTTPS 在专用测试浏览器信任该项目 CA，不关闭 TLS 校验或改全局证书。

使用 `list_sessions.runtimeTargets` 中的 proxy target 调用网络工具；`get_network_status.proxy` 返回实际端口、CA、错误与 `listener_only_no_page_identity` 归属。保存 Scene 后 `reload_rules`、按需 `activate_scene`，手动触发后用本轮请求 ID 核对工作台和 MCP 的原始/有效快照、mocked 与 requestRuleId/responseRuleId。取消激活保留采集；停采集同时暂停该目标 Mock，恢复采集恢复当前规则。Mock 在 request 阶段返回时记录 requestRuleId；不要假定一定有 responseRuleId。

此入口仅支持经过该监听端口的手动浏览器 HTTP/HTTPS 流量，不支持 WS、网页 UI 或页面业务测试，也不把 SSR/Node 服务端请求归为浏览器流量。缓存或 Service Worker 可能绕过代理；CORS 和 OPTIONS 须配置明确响应。激活、reload 或重连不导航、刷新页面。离线 `overview.webProxy`、`http.webProxy`、`capabilities`、`http_mock` 与同名网络 Prompt 均提供接入导航。

## 独立浏览器运行时

`save_test` 接收 `sessionId` 和完整单条 `definition` 对象。新库默认 v2，可传 `testVersion: 3`。对已有目录按清单版本校验，旧文件先迁移。更新同 ID 时携带读取时的 `revision`，冲突后重读合并。成功返回 `id`、`file`、新 `revision`，执行另调 `run_test`。

首次编写用例可阅读宿主的 `.flutter-pilot/docs/README.md`。手册和配套示例按随包版本直接覆盖，并由 Git 忽略。list_tests 返回 files.tests 指向 tests/index.json 时按 cases 映射读取单例。工作台支持自动迁移和业务流程图，失败后按[测试指南](testing.md#流程图和用例迁移)修复引用并预览。

Web 业务测试继续使用 `tests.json` v2 与 `run_test`，固定 Page target。setup、主动作与临时 Mock 使用同一冻结快照；主流程按 Worker 源时钟建立 HTTP/WS 观察边界，排除旧在途、setup 和其他页面记录。HTTP 断言支持原始请求、响应 JSON、mocked、ruleId，提取 orderId 后关联 WS 与最终 UI。运行证据包含目标、定义指纹、规则与业务 ID；清理结束后才暴露终态。清理失败保留 `cleanupPending` 并阻止新运行，`cancel_test_run` 重试清理，不重跑动作。只有 passed 代表测试通过，仍须说明 Mock 夹具范围。

Web WS/WSS 在 Page 创建时安装路由。`get_ws_connections` 返回 Context/Page/connectionId，`get_ws_messages` 列摘要，`get_ws_message` 读取单条原始/生效正文。`get_browser_ws_message` 仍可读取在线 Context 的单条消息。IDE 托管 Context 关闭后可通过 `history:"browser"` 查已保存记录。复用 Scene `wsRules` 的优先级、方向、replace/drop；`send_ws_message` 经真实连接和 outbound 规则，`inject_ws_message` 仅投递页面并标记 synthetic。submitted 不代表业务确认；取消、断线不重发。vite-hmr 子协议及常见开发端点不算业务连接；二进制和超过 256 KiB 内容不编辑，关闭采集暂停该域 Mock，重新开启不补抓旧消息。

WSS 默认校验证书。macOS 首个 `create_browser_context` 可传 `trustedCertificates:[PEM CA]`，只写自有临时 Chromium Profile，返回指纹；同 Worker 的 Context 共用这个显式信任范围，不能在已启动 Worker 中变更。不改系统证书、用户浏览器或使用 TLS 绕过；退出删除该 Profile。

网页 UI 使用同名 `get_ui_snapshot/find_widget/tap/enter_text/wait_for_widget/scroll/press_key`，传准确 Page `target`。选择器为 `{source:"web",testId:"entry"}` 或 `{source:"web",role:"button",name:"Submit"}`，可附 `frame:{testId:"checkout"}`。缺失、重复或失效 frame 不回退；点击检查真实可见、启用和遮挡，输入派发浏览器事件。Web 不支持设备手势或 `hide_keyboard`，Scene 会在任何操作前预检拒绝。

`take_screenshot` 使用 `source:web`、`mode:screen/full_page`；最大边长 16384、总计 3200 万像素、PNG 12 MiB，返回 MCP 图片。Scene v2 targets/actions 与跨 Scene call 继续复用，同 Context 操作和运行共用锁、参数 secret 逐层脱敏。示例见 `resources/example.web-scenes.json`。工作台显示明确 Page、截图和运行步骤结果。

`get_browser_status` 只读。显式 `prepare_browser` 安装锁定的私有 Playwright/Chromium 后，用 `create_browser_context` 创建隔离运行目标，再 `activate_scene`、`open_browser_page`。`list_browser_pages` 返回 Context 和 Page 身份；页面调用固定 `target:{runtimeId,generation,pageId}`，不按焦点选页。工作台「连接与诊断」提供相同生命周期控制。

独立 Worker 通过认证 IPC 执行；取消或超时后 Context 保持未确认锁，核对结果后显式关闭重建，不重放。退出清理自有 Chromium 进程组和临时 Profile。只读发现、离线 Prompt、打开 Flutter 项目不安装或启动浏览器。

HTTP direct 使用 Chromium 请求和响应拦截，保留真实 OPTIONS/CORS/TLS 检查，不叠加代理 Mock。显式页面首次导航前就绪；弹窗只承诺接入后的流量。Service Worker 阻止，HTTP cache 关闭。正文快照上限 1 MiB，历史上限 1000 条/32 MiB；上传、二进制、流式和超限响应不编辑，流式直接继续传输。历史保存原始/有效快照、命中规则与目标身份；不覆盖 SSR。生命周期和网络工具均有同名 Prompt，离线导航见 `overview.browserRuntime` 与 `capabilities`。

`run_debug_suite` 与 CLI、测试中心共用设备预检。iOS 独立批次只使用名为 `Flutter Pilot Test` 的专用模拟器。跨 iOS 运行时统计同名设备，包括已关机的设备。请先启动唯一的专用设备，再用完整 UDID 指定它。缺失、重名、不可用或选错设备时停止，不会创建、克隆、抹除或切换模拟器。

关闭 IDE 的 Flutter 测试批次不经 MCP 的 `run_test`。用终端的 `pilot-debug` 或本机宿主测试中心运行；在线本机项目可调用 `list_debug_tests`、`run_debug_suite`、`get_debug_batch`、`cancel_debug_batch` 控制同一批次执行器；关闭 MCP 不会停止已经派发的批次。独立入口、v3 步骤与覆盖边界见[独立 Debug runner](testing.md#独立-debug-runner终端和宿主测试中心)。`list_tests` 可查 v2/v3 和关联动作；已有运行目标继续用 `run_test`，显式 `runtime` 热更新步骤只由独立 runner 执行。

项目使用 [isolatedHost](testing.md#隔离测试宿主) 时，`list_debug_tests` 无需生成入口。`run_debug_suite` 自动准备副本。通过 `get_debug_batch` 查看补丁、入口和离线依赖的准备结果。准备失败时保持严格 Mock，先核对宿主配置。

测试列表工具 list_tests、list_debug_tests 支持 offset 和 limit（1–200）。按 totalTests 翻页，独立测试还提供 totalSuites。旧库自动迁移失败的处理步骤见[测试规范](testing.md)。

## Web 独立批次

在项目 tests/index.json 的 launch 或旧 suites.json 顶层声明 runtime 为 web 和本机 webUrl。通过 list_debug_tests 查询已保存套件，再用 run_debug_suite 传 suiteId 或有序 suiteIds。get_debug_batch 按 batchId 查看报告，cancel_debug_batch 请求取消。托管 Chromium 首次导航前应用规则，每例使用独立 Context。核对 HTTP、WS、DOM 断言和 browser_confirmed 清理状态。

## Flutter Debug 内部路由

用 `get_router_info` 查当前路径、框架与能力，`list_routes` 列出 GoRouter 嵌套路径及参数或 Navigator 静态名称。动态生成的名称无法穷举。两个工具只读，传 `sessionId` 和可选运行目标。通过 `navigate` 传应用内绝对 `path`、可选 `router`（`auto`、`go_router`、`navigator`）和 `timeoutMs`。只调用当前框架的正式接口。实例歧义、守卫重定向、未匹配或未确认时停止，保留现场。路径返回省略查询参数。无支持时另行编写公共 UI 操作。

Scene 中可保存 `{"id":"open","type":"navigate","path":"/orders/${inputs.orderId}","router":"auto","timeoutMs":10000}`。先声明非敏感字符串参数，按路径片段编码。调用后用 `wait_for_widget` 验证目标页的 Flutter Key 和业务状态。相同路径不触发刷新。要验证本轮首请求时在网络观察开始后执行跳转，用 `open.dispatch` 关联 v3 主操作的请求，核对实际命中。测试入口点击本身时保留指针动作。

## 发现当前页面可交互元素

首次探索时调用 `get_interactive_elements`。已有可复用业务流程时先查 Scene action。三个通道均返回 `source`、`snapshotId`、`total`、`truncated` 和 `elements`。默认只列交互候选，包含禁用控件。传 `interactiveOnly:false` 可补充静态内容，`detailed:true` 增加位置，`maxNodes` 默认 200，范围 1–1000。截断时 total 仅代表已扫描范围。

1. 从 `list_sessions` 确认会话，调用 `get_interactive_elements({"sessionId":"demo","source":"flutter"})`。Flutter 默认使用 Debug VM，原生系统界面用已绑定的 `source:"device"`。Web 使用 `source:"web"` 并固定 `target:{runtimeId,generation,pageId}`。
2. 根据 `type`、可用的 `label`、`key`、`testId`、`checked`、`selected`、`focused` 判断目标。检查 `enabled`、`actionable` 与 `actions`。将该项的 `selector` 原样传给同会话的 `tap`、`enter_text` 或 `scroll`，Web 保留相同 target。无需额外 find_widget。发现结果不返回输入值。
3. 页面变化或 `STALE_REFERENCE` 时重新发现并确认业务状态，不重放操作。临时 ref 不能写入 Scene。持久流程用稳定 Key 或 Web testId、role/name。

Flutter 依据挂载控件和中心命中测试，Web 扫描主文档可见 DOM，iframe 内仍使用显式 frame 选择器。原生候选依据 Appium XML 的类型、属性和窗口范围估计，不能仅靠 XML 确认遮挡。自绘区域及未暴露交互信息的控件可能无法识别。

## Viktor 集成

在命令面板复制 [Viktor 集成提示词](../resources/memory/viktor-integration.md)，由宿主 Agent 合并启动约定及完整执行流程。将集成文档和启动入口纳入 Git，避免新工作树缺少本地手册。无需新增 MCP 参数。离线时按项目文件初始化，连接后核对工作树。

## Monkey 智能探索

规划或定向测试先用 `plan_quick_monkey`（高级入口用 `preflight_monkey`）查看生效预算、阶段分配和重点入口。Agent 启动前展示时长或步数、重点及权重或目标时长。用户尚未约定时先让用户确认或调整，再用原参数派发，并可传 `confirmedPlanHash` 核对预检返回的 `definitionHash`。指定了 `seed` 时，修改或移除它后须重新预检才能使用计划确认。工作台和测试中心的预检会展示同一份计划。最终 HTML 先列异常、已执行与跳过步数、未确认的重点及计划与实际对照，异常详情包含已采集的时间线、现场截图和网络记录。

对「跑一下 Monkey 测试」，用 `list_sessions` 找到宿主后调用 `quick_run_monkey({sessionId})`。可以传步数或时长，环境检查使用只读的 `plan_quick_monkey`。终态用 `get_monkey_run` 读取异常分组、覆盖范围、清理结果及自动打开的 HTML 路径。高级配置使用 `list_monkey_profiles → preflight_monkey → run_monkey`。多个 Mock 用 `mockSceneIds`，预检检查全部所选 Scene；Replay 按异常所在运行段恢复 Mock。Flutter 预检必须明确登记额外出网通道；只有显式启用 `flutterDeviceLifecycle` 才检查准备好的私有 Appium，并在启动后确认 App 所属进程。Web 可选 `webCycleVisibility: true` 需同时传入 `headless: false`；`runnerTimeoutSeconds` 可单独限制整个运行器时间。离线发现 `monkey_testing`、`monkey_replay`、`monkey_issue_analysis`，详见 [Monkey 指南](monkey.md)。 仅分析既有任务使用只读查询；复现和缩减是独立任务，用返回的新 runId 查询。草稿导出仍使用原 runId 与 issueId，且要求已确认的实际复现轨迹。

在 Flutter Pilot 顶部「Monkey 配置」管理项目默认值、Profile、接入限制、忽略控件与单次运行。项目设置保存到 `.flutter-pilot/monkey.json`，项目忽略名单保存到 `.flutter-pilot/monkey-ignore.json`。两个文件都可直接编辑，下一次 Monkey 运行会读取。 [配置示例](monkey.md#忽略指定控件)。

Flutter 需要人工登录时用 `manualLogin: true`，探索完成后等人关闭用 `holdAfterRun: true`。`list_sessions.monkeySessions` 可按设备选择原 runId；`existingOnly: true` 不启动新 App。仅在用户确认对应阶段后传 deviceId 和 phase 给 `resume_monkey_run`。需要真实人机验证、真机或接入已运行的 App 时用 `live: true`，默认等待登录，不限制业务操作。`monkeyLive` 可选，由宿主手动填写，见 [Monkey 指南](monkey.md)。

Monkey 默认 `planned`。用 `plan_quick_monkey` 只读检查预算，用 `quick_run_monkey` 启动预探索和深度测试。定向测试可用 `planning.focus`，已知外跳用 `deferTargets`。运行时计划和覆盖经 `get_monkey_run.explorationPlan` 查阅。
