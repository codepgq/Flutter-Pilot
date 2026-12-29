# Scene 联调、操作与存储

先找已有动作，再补缺失能力。运行定义统一保存在业务项目的 `.flutter-pilot/scenes/`。本文覆盖联调流程、操作格式、示例动作索引和目录存储。工具用法见 [MCP 指南](mcp.md)，业务断言见 [测试指南](testing.md)。

Agent 在 MCP 初始化时收到功能及任务路由说明，也可通过 `prompts/get` 读取 `capabilities` 查阅能力。已有业务操作读取 `scene_action_quick_run`，编写归档读取 `scene_action_authoring`；当前 App 截图读取 `app_screenshot` 或 `screenshot` 指南。`overview.capabilityRoutes` 提供相同的用户任务到工具映射，具体工具还有同名 Prompt 和生产参数 schema。Prompt 可离线按需读取，初始化不会全量读取模板，读取本身不执行操作；实际运行时才选择项目、设备和操作。

仅截图或查阅能力不进入下方 Scene 流程。目标是当前 Flutter App 的“截图／截屏／screenshot／长截图／布局对比”时，优先使用 Flutter Pilot：普通图直接 `take_screenshot({sessionId,source:"flutter",mode:"screen"})`，无需 Key、Scene、Mock 或 Appium；长图才先 `list_screenshot_targets` 明确区域，会实际滚动并尝试恢复。包含键盘或系统 UI 时需已绑定设备，使用 `source=device,mode=screen`。桌面和网页等其他对象使用对应工具；目标不明时先确认。只截图不重启、不导航、不切换 Mock，只启动任务确认启动结果即可。

## 优先走已有操作

缺少合适操作、Key 失效或页面前提不符时，用 `get_interactive_elements` 查看当前可交互元素。临时 `selector.ref` 仅用于本次探索，归档前核实真实 Key 或稳定 Web 选择器。详见[元素发现](mcp.md#发现当前页面可交互元素)。

| 阶段 | 操作                                                                                        | 继续条件                                                    |
| ---- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 发现 | `list_sessions` 选择准确项目；`list_scenes` → `list_scene_actions` 找名称、前提、参数和 Key | 确认操作来源与所需 Mock，避免读取整份响应正文               |
| 启动 | 复用正确设备上的已有 Debug 会话；未运行才 `start_app` 选择已保存配置                        | 超时先查 `list_sessions` 和 IDE，不重复启动                 |
| 环境 | 配置有修改时 `reload_rules`；按任务激活 Mock，检查相关域及已接入 Dio 数                     | 所需客户端已接入；无关 WS 等域不阻塞                        |
| 运行 | 记录请求时间 / ID 基线，显式 `run_scene_action` 并保存 `runId`                              | 插件自动执行已保存步骤，不逐步截图或重新调用模型            |
| 确认 | `get_scene_action_run` 至终态，再核对最终 Key 与本轮网络；需要时取消                        | 最终 UI、请求和 Mock 命中符合目标；业务测试以 `passed` 为准 |
| 归档 | 更新原 Scene action、目录和验收边界                                                         | 定义可编译、可复用，配置中无临时运行信息                    |

没有修改配置且运行时已就绪时，不必反复重载或重新激活。纯操作也可以不激活 Mock；跨 Scene 运行公共操作保留当前 Mock。激活、reload、重连和重开 IDE 不会自动执行 UI。

可直接交给 Agent 的任务描述：

> 在指定模拟器上复用或启动此项目的 Debug 配置，激活指定 Mock，按名称执行已保存的 Scene 操作。先查动作参数和起始页面；完成后确认主页 Key 和本轮网络命中，报告预期失败 Mock 与未验证范围。

## 示例：排查首页空列表

1. 先保留现场：截取当前页面，检查 `get_network_status` 中的采集和 Mock 状态。用 `get_requests` 找到列表请求，再用 `get_request` 对照原始响应、生效响应和规则命中。若没有采集到请求，先检查目标和客户端接入，不能据此断定后端返回空列表。
2. 需要复现时，先找已有空列表场景和刷新操作，核对起始页及参数。确认可切换环境后再激活场景，记录网络基线，执行一次刷新。只在本轮新请求命中预期规则且页面显示空状态时，确认复现成功。
3. 将可重复的检查写成[回归用例](testing.md#示例把空列表复现变成回归用例)。在项目记忆中只引用已验证的场景和操作 ID，操作步骤仍维护在场景目录中。

## 没有合适动作时

先读业务项目规范，确认源码拥有包和当前页面。用一次结构化快照确认真实 Key 和交互区域，只针对缺失或歧义目标查询；视觉验收再截图。检查是否已有开发入口和 API 客户端，不从 VM 连接成功推断 Mock 全覆盖。

Flutter 目标保存为 `{ "source": "flutter", "key": "emailEntry.input" }`，步骤用 `target:"emailInput"` 引用。定位链是别名 → 所属 Scene 的稳定 Key → 当前挂载控件；内部仍做 Key 匹配，Agent 无需再探索，也不缓存跨页面 Widget 对象。文字、语义和祖先是显式选择器能力，不能在 Key 失败时静默代替。

缺 Key 时在获准修改的源码加 `ValueKey<String/int>`，确认唯一、可见、启用及实际指针接收。页面根 Key 适合等待；按钮 Key 适合点击；输入框 Key 对应唯一编辑器。复合底栏可能有可见图层和选中副本，应让 Key 跟随当前可见交互层，避免重复和裁剪。不要借全页收键盘手势把普通区域误认成按钮。

保存操作时：

- 描述起始页面、登录状态、参数、终点和所需 Mock；首次登录、最近账号页、已有登录会话分别提供入口。
- 通用表单 / 验证码 / 返回主页步骤放公共操作 Scene，入口通过 `call` 和显式参数映射复用。只保留一份通用步骤，保持对外 action ID 稳定。
- 输入使用字符串参数；密码、验证码声明 `secret:true`，公共操作和入口都保持秘密属性。不记录真实凭据、认证 VM 地址或运行 sessionId。
- 用 `wait_for_widget` 等待页面可见或按钮可操作。输入导致键盘改变布局时，`hide_keyboard` 确认收起，再等待下一控件；不用固定延时掩盖时序。
- 业务定位优先用直接入口或 [Flutter 无动画定位](#flutter-无动画定位)。根据夹具选择 `scroll.pageIndex` 或 `scroll.offset`，核验目标页和数据。滑动交互本身需使用真实手势。
- 预检本次依赖闭包、引用、参数和展开限额，再运行。对动作整理前后的入口，比较展开后的工具、选择器和参数，避免只校验 JSON 能解析。

## 网络验证和阻塞处理

通过 `get_network_status`、`list_scenes` 和 `files.scenes` 查看配置。用 `get_requests` 的 `mocked` 或 `ruleId` 查实际 HTTP 命中，用 `get_ws_messages` 的 `outcome` 或 `ruleId` 查 WS 规则处置，分别以 `get_request` 和 `get_ws_message` 读取正文。排查遗漏时也查看未命中记录。已关闭运行目标的 WS 读取见 [MCP 历史查询](mcp.md#读取网络正文和-mock-命中)。

`reload_rules` 成功只表示配置被加载；域 `applied` 只表示运行时同步；操作 `completed` 只表示步骤完成。每次触发前建立新请求基线，查询本轮 method / path / status / mocked / ruleId，再看最终 UI。分页历史只输出本轮唯一接口摘要，避免刷新循环把有效证据淹没。相关接口较多时按路径查验，不用旧成功记录代替。

| 现象                       | 处理                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `start_app` 超时           | 查已有会话、编译状态和 IDE 诊断；不得立即再次启动                                              |
| Key 缺失、重复、不可操作   | 检查失败步骤、当前页面、真实 Key、禁用及遮挡；修复后明确决定是否重跑                           |
| 输入后按钮偶发点不到       | 确认键盘收起和控件稳定状态，保持 Key 对应区域的实际点击位置                                    |
| HTTP 已应用但请求未 Mock   | 核对本轮 path / host / method、Dio 接入、惰性客户端和首请求窗口                                |
| 401 → refresh → 重复请求   | 停止触发或结束本轮后台重试，读实际漏接口，补齐认证后目录、资产及后台初始化链路后重载；不清数据 |
| 未确认、取消或断线         | 先查询终态和本轮业务结果；不自动再次点击提交、不换通道重放                                     |
| 测试通过但实际 VM 注入失败 | 在实际注入库 imports 和业务 SDK 上验证模板，检查公开类型是否可见                               |

Mock 使用假 token 时，登录后的账号详情、地址、组合、通知、目录和恢复任务也可能请求后端。先沿真实调用链盘点，再用新请求补漏；原规则、WS 和其他场景必须保留。提前创建正式 Dio 客户端可改善 UI 操作前的接入，但不保证启动首请求全部被拦截。

有意模拟的失败必须在 Scene 说明和验收记录中可见。例如 Wali 当前登录 Scene 的地址 probe 明确 Mock 503 并退避，保留本地钱包；这不是漏 Mock，也不代表完整地址恢复已验证。不能为消除报错而构造假的恢复成功或跳过正式认证。

Monkey 专用的起始与恢复动作会检查项目或本轮的控件忽略名单。配置和失败处理见 [Monkey 忽略指定控件](monkey.md#忽略指定控件)。

规划模式可以引用现有 Scene action 进入重点模块。在 `planning.focus[].entry` 填 `action` 与只读 `verify`，用 `start` 或入口首个输入前的正向 `wait_for_widget` 校验起点。入口无需额外必填输入，在同一 Mock 运行段最多自动派发一次。只有终点验证通过才进入重点模块。起始、恢复及重点入口均保留忽略和最终阶段延后规则。详见 [规划式探索](monkey.md#规划式探索与应用边界)。

## 目录存储

Mock、targets 与 actions 的持久来源是 `.flutter-pilot/scenes/`。旧 `scenes.json` 只由显式迁移工具读取；运行器不回退到旧文件。用例使用独立的 tests/index.json 目录库或旧 `tests.json`；既有 v2 兼容，独立 runner 另支持 v3，见 [测试指南](testing.md#v3-如何等待与判断成功)。

```text
.flutter-pilot/
  scenes/
    index.json
    <scene-directory>/
      scene.json
      targets.json
      http/<rule-file>.json
      ws/<rule-file>.json
      actions/<action-file>.json
      bodies/<body-file>.txt
  tests.json
```

根清单 `{ "version":2, "scenes":[{"id":"orders","directory":"uuid-directory"}] }` 的数组顺序就是展示顺序。Scene 清单 `{ "id":"orders", "name":"订单", "http":[{"id":"empty","file":"uuid.json"}], "ws":[], "actions":[] }` 只记录资源 ID、文件映射与顺序。`targets.json` 保存选择器字典。文件名不参与业务引用，新建文件默认 UUID；改名、移动文件需同时更新映射，保持业务 ID。`call.sceneId/actionId` 和 Test Case v2 引用不变。

每条 HTTP、WS 规则和每个 action 各一个 JSON 文件，使用既有规则与动作字段。HTTP `request/response/mock.bodyFile` 与 `body` 互斥；WS `action.textFile` 与 `text` 互斥。例如 `"bodyFile":"bodies/response.txt"`。文件保存原始 UTF-8 字节；空正文允许内联 `"body":""`，人工也可内联短文本。插件默认把非空正文外置。引用只能是所属 Scene 的 `bodies/<普通文件名>`，拒绝绝对路径、越界、嵌套路径和符号链接。规则与资源文件也禁止符号链接。

可复制的目录示例见 [example-scenes/index.json](../resources/example-scenes/index.json)。[example.scenes.json](../resources/example.scenes.json) 是正文内联的 v2 交换包，用于导入，不是运行配置文件。导出选定 Scene 会递归包含包外操作依赖；追加导入重建 Scene 与规则 ID，并重写组内跨 Scene 引用，保持 action ID 与当前激活状态。

## 发现、编辑与执行

`get_network_status.files.scenes` 返回根清单绝对路径，`storageVersion` 为 2。`list_scenes` 接受 `offset`、`limit`、`search`，默认 50 条、最多 200 条；搜索 Scene ID、名称和规则、动作名称。返回准确目录、清单路径、数量、健康状态及当前 Mock。`list_scene_actions` 返回指定 Scene 的 targets、操作概要、参数、文件路径和阻塞原因，不读取 Mock 正文。

打开 Scene 读取规则及动作概要；编辑规则和预览操作时才请求对应资源。详情响应携带请求序号和版本，旧响应不能覆盖快速切换后的选择。普通网络和运行进度消息不携带场景定义或持久规则正文；命中名称按当前历史 ID 查询轻量索引。

激活仅装配该 Scene 的 HTTP/WS 规则及正文。运行动作只读取根操作、递归 call 依赖与所属 targets。测试在执行前为 setup、主动作及 Mock 准备同一不可变快照；执行期间磁盘编辑不改变本轮。VM 和 Python 代理仍收到内联字符串，不解析文件引用。激活、reload、重连和 IDE 恢复不执行 UI。

激活 ID 和派生摘要缓存保存在按工作区隔离的 IDE 项目私有目录。切换场景不改 Git 文件；重开 IDE 恢复选择。缓存可删除重建，冷建索引跳过正文文件，摘要缓存按 Scene 分片，后续按资源文件签名刷新；单项保存只更新所属 Scene 摘要及缓存。Agent 编辑后调用 `reload_rules`。

## 匹配 JSON 请求体

在规则编辑器的「更多匹配条件」可配置「请求体字段完全匹配 JSON」和「请求体字段正则匹配 JSON」。也可直接编辑规则的 `match`：

```json
{
  "method": "POST",
  "path": "/back-office/v1/operator-sessions",
  "bodyJson": { "email": "aaaa@example.test" },
  "bodyRegex": { "password": "Demo[0-9]{3}" }
}
```

- `bodyJson` 按 JSON 类型和值完全匹配指定的顶层字段。对象值比较全部键和值，数组值按顺序比较，缺失字段与 `null` 分开处理。未配置的顶层字段可任意取值。
- `bodyRegex` 的值是正则字符串。每个表达式匹配整个字符串字段，匹配区分大小写。托管 Web 和 Flutter Dio 使用 ECMAScript 正则。用于 HTTP 代理时应选两种引擎通用的写法，例如字符组、量词和分组。
- 请求体条件与方法、路径、查询参数及请求头一起判断，均使用原始请求。完整可读的 JSON 对象才参与匹配，要求 `application/json`、`text/json` 或 `+json` 类型。格式错误、非对象、二进制、上传、流式或截断正文不会命中请求体条件。
- 同一个登录 API 可配置多条高优先级账号规则，并在低优先级配置错误凭证响应。示例凭证仅用于本地 Mock。

## 冲突、事务与错误

保存携带读取时的内容指纹，规则指纹同时涵盖关联正文。外部修改后必须重读，不能用旧编辑器覆盖。项目级跨进程写锁串行化插件写入；多文件写入先落临时文件和事务日志，再原子替换各文件，启动时继续完成未完成事务。恢复先核对所有文件的 before/after 指纹；发现人工修改则保留日志、临时文件和现有文件并报告冲突。

损坏 Scene 显示错误并拒绝新激活和运行；依赖它的操作标记阻塞，其他有效 Scene 可用。重复规则 ID 标记同协议所有冲突 Scene。缺失动作、循环、参数与目标错误在执行前拒绝；缺正文、非法 UTF-8 在读取正文时拒绝。当前配置损坏时保留最后有效运行快照，`runtime.stale` 说明新配置未生效。根清单损坏保留上版目录快照并阻止新执行；重开 IDE 可从私有目录摘要恢复上次列表，缓存不参与执行。

恢复会在整批预检和每项替换前复查目标与临时文件；坏日志、越界路径和超限写入在修改源文件前拒绝，回收写锁的进程再次退出也可恢复。项目锁串行化遵守锁协议的插件进程；外部编辑器不遵守该锁，文件系统无法把指纹检查与 rename 合成原子比较替换，仍存在两者之间的竞争窗口。

损坏的私有激活记录保留诊断并回退未激活；缓存分片携带完整性摘要，损坏时重建。无法解析清单的 Scene 被隔离，其他健康 Scene 仍可新增规则；修复后重新读取时统一检查全局 ID。导出在同一项目锁内读取并复查资源，保留无 action 的 Scene targets。

删除 Scene 从根清单移除，原目录保留供恢复；更新正文写入新的 UUID 文件，旧正文保留，避免误删人工复用文件。未引用文件不参与运行，可在确认引用后通过 Git 清理。

移除全库 1000 Scene / 5000 步骤限制。单资源上限 16 MiB，单操作最多 500 步、嵌套最多 16 层、单次快照最多 1000 个操作资源、展开最多 1000 原子动作。HTTP/WS 接入自身的执行限额继续适用；这些限额不限制整个场景库的正文总量。

## 迁移

安装后的 IDE 可直接运行命令 **Flutter Pilot: 迁移 Scene v1 到 v2**，先展示预检数量和正文字节数，再选择仅预检或正式转换；无需成功打开旧格式工作台。

也可在本仓库执行，参数是业务项目 `.flutter-pilot` 的绝对路径：

```sh
npm run scenes:migrate -- /path/to/project/.flutter-pilot --check
npm run scenes:migrate -- /path/to/project/.flutter-pilot --apply
```

预检用生产 v1 校验器读取旧文件，在临时目录拆分，再校验装配数据、UTF-8 正文和动作展开；正式转换再次执行相同校验，确认源文件未变后发布新目录。拒绝覆盖已有 `scenes/`，保留旧文件。迁移报告记录旧激活 ID，新工作区初始不激活，由用户首次选择。缺新结构但存在旧文件时提示迁移，不自动创建空配置。

## 保存配置

通过 `get_network_status` 获取 `files.scenes` 根清单的准确路径，再按 Scene 和资源映射编辑。增量编辑 Scene 后调用 `reload_rules` 更新加载快照；配置无效时保留上一份有效配置。所有操作只从目录资源加载。插件停止读取或创建 `workflows.json`，不会迁移或删除用户原文件。

以下为 v2 自包含导入交换包。以下 Key 是格式示例，必须替换为在实际 App 验证过的选择器：

```json
{
  "version": 2,
  "scenes": [
    {
      "id": "insufficient_balance",
      "name": "余额不足",
      "httpRules": [],
      "wsRules": []
    },
    {
      "id": "common_operations",
      "name": "公共操作",
      "httpRules": [],
      "wsRules": [],
      "targets": {
        "price": { "key": "order.price" },
        "submit": { "key": "order.submit" }
      },
      "actions": [
        {
          "id": "submit_order",
          "name": "提交订单",
          "description": "起始页面为下单页；点击一次提交。",
          "inputs": { "price": { "required": true } },
          "steps": [
            { "id": "price", "type": "enter_text", "target": "price", "text": "${inputs.price}" },
            { "id": "hide_keyboard", "type": "hide_keyboard" },
            { "id": "submit", "type": "tap", "target": "submit" }
          ]
        },
        {
          "id": "submit_default",
          "name": "提交默认价格",
          "steps": [
            { "id": "submit", "type": "call", "actionId": "submit_order", "inputs": { "price": "100.00" } }
          ]
        }
      ]
    }
  ]
}
```

完整登录、订单确认、同 Scene 调用及跨 Scene 邮箱验证码操作示例见 [example.scenes.json](../resources/example.scenes.json)。随包示例用于新项目参考，业务运行仍只读取本项目配置。`targets` 归 Scene 共享，每个操作只绑定实际使用的 targets，避免不同操作的参数相互影响。输入定义支持 `required`、字符串 `default` 和 `secret`；运行输入必须是字符串，金额与数量不转浮点数。秘密参数在运行记录中脱敏。

`steps[].target` 是 `targets` 中的名称。例如邮箱输入框可以保存为：

```json
{
  "targets": {
    "emailInput": { "source": "flutter", "key": "emailEntry.input" }
  },
  "actions": [
    {
      "id": "fill_email",
      "name": "填写邮箱",
      "inputs": { "email": { "required": true } },
      "steps": [
        { "id": "ready", "type": "wait_for_widget", "target": "emailInput", "state": "actionable" },
        { "id": "fill", "type": "enter_text", "target": "emailInput", "text": "${inputs.email}" }
      ]
    }
  ]
}
```

此处定位链为 `emailInput → targets.emailInput → Key("emailEntry.input")`。执行器自动在当前已挂载的 Flutter 控件树中精确匹配这个 Key 并操作，Agent 无需先调用 `find_widget` 或截图识别。源码中必须存在对应的真实 Key；上例仅展示 Scene 的操作字段。

对于显式 `source:flutter` 的目标，`tap` 前自动等待可操作，`enter_text` 和 `scroll` 前等待可见且启用。每次通过 Flutter 的 `endOfFrame` 等待渲染后重新定位，连续两次满足条件且目标位置和尺寸一致时执行。其他区域可持续播放动画。显式 `wait_for_widget` 每帧后检查目标条件，允许动画仍在运行。预等待默认最多 5 秒，可用该步的 `timeoutMs` 调整，实际操作单独使用该超时。等待超时即停。若原控件位置不变、仅内容异步刷新，仍需用 `wait_for_widget` 等待预期文字或加载标识消失。

每一步都会重新匹配当前控件，不能跨页面缓存 Widget 对象。`wait_for_widget` 负责等待目标挂载并达到指定状态；Key 重复、控件禁用或被遮挡时，执行器会等待或返回明确错误，不会改用其他控件继续点击。

| 步骤              | 必填字段              | 可选字段                                                                        |
| ----------------- | --------------------- | ------------------------------------------------------------------------------- |
| `tap`             | `id,type,target`      | `timeoutMs`                                                                     |
| `enter_text`      | `id,type,target,text` | `timeoutMs`                                                                     |
| `hide_keyboard`   | `id,type`             | `timeoutMs`                                                                     |
| `wait_for_widget` | `id,type,target`      | `state,text,timeoutMs`                                                          |
| `scroll`          | `id,type,target`      | `offset,pageIndex,untilTarget,direction,distance,durationMs,maxSteps,timeoutMs` |
| `call`            | `id,type,actionId`    | `sceneId,inputs`                                                                |

`hide_keyboard` 不需要 `target`，沿用本次运行的输入通道。输入文字后，如果键盘会改变后续按钮的位置，可显式收起键盘，再等待按钮可操作后点击。收起键盘本身不会提交表单，仍应验证后续页面或请求。

`call.sceneId` 省略时引用当前 Scene；跨 Scene 引用 `{id:"submit",type:"call",sceneId:"common_operations",actionId:"submit_order",inputs:{price:"${inputs.price}"}}` 只复用操作，不切换 Mock。参数必须显式映射。定位支持稳定 Key、文字、语义、类型及祖先范围，原生目标可显式指定 `source:device`；不能持久保存快照 ref、坐标或任意脚本。

每操作最多 500 步；无全库 Scene 数量和步骤总量限制，嵌套最多 16 层，一次展开最多 1000 原子动作；`timeoutMs` 为 100..30000，滚动 `maxSteps` 为 1..30。预检拒绝未知目标、缺失参数、无效引用、循环及超限，在 UI 动作前完成校验。

## Flutter 无动画定位

业务用例只需到达目标时，给可见容器配置稳定的 `source:flutter` Key。能直接点击的入口用 `tap`，已知页序或绝对位置用以下两种 `scroll` 写法。完整示例见 [locate_statement](../resources/example-scenes/ed45e9bf-9ebf-52a1-8d2c-22609fbec60f/actions/locate_statement.json)。

```json
[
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
```

- `pageIndex` 从 0 开始，目标是带独立分页控制器、页数已知的 `TabBarView` 或 `PageView`。按权限和 Mock 校对实际页序，切页后检查目标页 Key。分页定位不触发 Tab 按钮的 onTap，验证按钮行为时用真实点击。
- `offset` 是从滚动原点计算的绝对逻辑像素，也接受 `"min"`、`"max"` 表示当前布局边界。嵌套滚动给实际需要移动的外层或内层分别加 Key。目标范围里要有唯一最外层 Scrollable。懒加载条目位置未知时使用 `untilTarget` 有界查找。
- 两种定位互斥，均省略 `direction`、`distance`、`durationMs`、`untilTarget` 和 `maxSteps`。禁用、遮挡、越界或歧义时停止。跳转后等待渲染并核对实际位置，结果未确认时先检查页面。业务断言单独核对本轮请求和 UI。
- 只验证手势、动画或中间页时才逐页滑动。显式 Flutter 目标已自动等待可操作和布局稳定，紧邻同一目标的 `tap` 可直接带 `timeoutMs`。保留独立业务条件、键盘确认及跨页面等待。

## 发现和执行

1. `list_sessions` 选择项目，`list_scenes` 查看 Mock 与操作概要。
2. `list_scene_actions({sessionId,sceneId})` 查看指定 Scene 的 targets、操作说明和参数，无需读取完整 Mock 正文。
3. 按任务决定是否先 `activate_scene` 激活 Mock；操作来源 Scene 可以是其他公共 Scene，也允许未激活 Mock 时执行纯操作。
4. 显式调用 `run_scene_action`，保存返回的 `runId`。
5. `get_scene_action_run` 查询进度、耗时和终态，`cancel_scene_action_run` 请求取消。

```json
{
  "sessionId": "从 list_sessions 获取",
  "sceneId": "common_operations",
  "actionId": "submit_order",
  "inputs": { "price": "100.00" },
  "backend": "auto"
}
```

操作开始前按依赖闭包装配不可变快照，不隐式激活或切换 Mock。Agent 查看 HTTP/WS 状态并决定调用时机；运行器不强制等待所有网络域就绪，因为操作可能负责建立连接。运行记录同时保存操作来源 `sceneId/actionId` 和实际激活的 `mockSceneId`。

MCP 启动调用返回或连接结束后，后台运行继续。单设备串行，普通操作与 Test Case 共享设备锁；运行期间拒绝其他 UI 动作和环境修改。失败即停，不更换选择器或输入通道重放。结束保留当前 Mock。

取消只停止后续动作，等待当前动作结束后释放资源；已提交的订单或登录不能回滚。`uncertain` 表示结果未确认，应先检查页面及新网络记录，不自动再次点击 confirm 或重跑。运行记录有界保留在当前插件会话，IDE 重开不恢复执行。

工作台在 Scene 详情中提供操作选择、说明、参数、执行通道、运行进度和取消，同时显示操作来源与当前 Mock；“打开场景配置”可编辑文件。本版不提供可视化步骤编辑器。业务验证见 [测试指南](testing.md)。

等待失败会保留 `failure.diagnostics`：`selector` 为本轮实际选择器，`condition`、`timeoutMs` 为等待要求，`attempts` 和 `lastObservation` 为最后观测。`NOT_FOUND` 表示定位未找到目标；`FOUND` 表示已找到，但可见、启用、可操作或文字条件未满足。文字条件只保留匹配布尔值，不保存控件文字或期望文字。工作台显示失败步骤、真实 Key、定位来源、条件及观测；调用路径可展开，耗时按整数毫秒显示。旧记录缺少诊断时不会用当前配置补造运行证据。

例如“已有登录会话返回主页”等待 App shell 超时，应先检查是否已经退回登录页。Mock 激活不等于 App 已登录；若本轮资料或刷新请求未命中 Mock 并返回 401，先核对接入，再按实际起始页显式选择已保存登录入口，完成后复验导航。重启首请求仍可能早于 VM 注入；延长等待或重复执行导航不能恢复登录态。

## Flutter Debug 内部路由

用 `get_router_info` 查当前路径、框架与能力，`list_routes` 列出 GoRouter 嵌套路径及参数或 Navigator 静态名称。动态生成的名称无法穷举。两个工具只读，传 `sessionId` 和可选运行目标。通过 `navigate` 传应用内绝对 `path`、可选 `router`（`auto`、`go_router`、`navigator`）和 `timeoutMs`。只调用当前框架的正式接口。实例歧义、守卫重定向、未匹配或未确认时停止，保留现场。路径返回省略查询参数。无支持时另行编写公共 UI 操作。

Scene 中可保存 `{"id":"open","type":"navigate","path":"/orders/${inputs.orderId}","router":"auto","timeoutMs":10000}`。先声明非敏感字符串参数，按路径片段编码。调用后用 `wait_for_widget` 验证目标页的 Flutter Key 和业务状态。相同路径不触发刷新。要验证本轮首请求时在网络观察开始后执行跳转，用 `open.dispatch` 关联 v3 主操作的请求，核对实际命中。测试入口点击本身时保留指针动作。

## 示例动作目录

可复制的操作模板统一维护在 [example.scenes.json](../resources/example.scenes.json)，MCP 的 `workflow` 指南引用同一份文件。项目实际执行只读取自己的 `.flutter-pilot/scenes/`；复制需要的 Scene 后修改并核验 Key、补齐相应 Mock、重载配置。目录只索引操作，不另存步骤或创建 `workflows.json`。

模板中的 Key 必须在目标 App 源码及当前控件树中核验。邮箱操作采用本轮 Wali 已验证的 Key 模式，其他 App 不能直接照搬；模板通过生产 schema 和编译检查，不等于已在任意 App 完成设备验收。

| Scene / action                                     | 起点                                   | 参数                                | 终点与用途                                                            |
| -------------------------------------------------- | -------------------------------------- | ----------------------------------- | --------------------------------------------------------------------- |
| `common_operations / locate_statement`             | 历史分页已挂载，夹具固定页序和列表长度 | 无                                  | 无动画切到第 3 页，定位到 240 逻辑像素并核对记录 Key                  |
| `common_operations / login`                        | 通用账号密码登录页                     | `username`、`password`（秘密）      | 等待账号标识与输入用户名一致                                          |
| `common_operations / submit_order`                 | 下单页                                 | `price`、`quantity`，均为字符串     | 核对确认页价格、数量后仅提交一次                                      |
| `common_operations / login_and_submit_order`       | 通用账号密码登录页                     | 上述参数，`quantity` 默认 `2`       | 顺序复用登录和下单；须准备业务环境                                    |
| `email_entrypoints / email_login_to_home`          | 显示 Other options 的首次登录页        | `email`、`code`（秘密），均显式传入 | 选择邮箱入口，跨 Scene 调用公共登录步骤并等待主页                     |
| `email_entrypoints / switch_account_login_to_home` | 显示 Switch account 的最近账号登录页   | 同上                                | 切换账号、选择邮箱，再调用同一公共步骤                                |
| `email_operations / complete_email_login_to_home`  | 邮箱输入页已打开                       | 同上                                | 输入邮箱、稳定收起键盘、发送验证码、输入验证码、等待 App shell 和主页 |
| `email_operations / open_home`                     | 已登录 App，底栏可操作                 | 无                                  | 点击 Home Key 并等待主页；可在不同 Mock 环境复用                      |

首次登录和最近账号入口具有不同前提。优先根据已知页面选择入口，未知起点时检查一次 UI；不在失败后自动更换入口重跑。邮箱核心和 Home 导航位于纯操作 Scene，所有 `call` 均显式映射参数；调用它们不会激活该 Scene 或切换已有 Mock。

调试项目的 `.flutter-pilot/scenes/` 保存业务环境 `wali-wallet-logged-in` 与公共操作 `wali_common_operations`。`email_login_to_home` 与 `switch_account_login_to_home` 都复用 `complete_email_login_to_home`；`open_home` 复用同名公共操作。Wali 的 40 条 HTTP 规则与操作保存在同一目录库，登录后的资产初始化也须核对本轮命中。地址恢复 probe 有意模拟 503 退避，完整地址恢复与单独 NFT 刷新不属于登录验收；不能把后台退避描述成恢复成功。

## 归档和回归

动作定义保存在业务 `scenes/` 的公共操作 Scene；可复用模式整理进 [随包示例](../resources/example.scenes.json)，仅作为新项目的模板，不是业务项目的第二配置来源。示例动作目录只索引 ID、前提、参数和验证状态，不复制步骤或生成运行 catalogue。Test Case 使用独立的 `tests/index.json` 目录库或旧版 `tests.json` 管理环境与断言。首次编写可参考宿主的 `.flutter-pilot/docs/README.md`。

单次启动的批量回归把恢复动作与起点验证动作放在公共 Scene，由套件引用。验证应包含能区分初始业务状态的 Flutter Key 条件，例如筛选值或账户标识。提交动作保留实际指针步骤，在 v3 用例用 `.dispatch` 绑定本轮网络观察窗口。按单例、正序和反序核对通过状态、业务证据和清理。见 [批次配置](testing.md#单次启动的-ui-批次)。

协议和示例用生产目录 schema、`validateScenePackage` / `compileSceneAction` 校验。重构保持展开后的原子行为不变，并确认公共操作没有修改 `activeSceneId`；适当验证 secret 传播与执行锁。工作台涉及布局或操作交互时补相应 UI 回归；VM 模板变化同时验证真实注入上下文。

后续归档要求：

- 复用前先 `list_scenes`、`list_scene_actions`；动作说明包含起点、身份或页面前提、输入和终点。只在缺少已验证操作时探索和新增。
- `targets` 保存稳定真实 Key，公共步骤归操作所属 Scene。`target` 是别名；执行器自动解析并匹配当前挂载控件，Agent 无需为每一步再截图或 `find_widget`。
- 秘密参数标记 `secret:true`，不保存真实账号、token、会话 ID、设备 UUID 或快照 ref。示例邮箱和验证码由调用者显式传入。
- 输入后键盘可能影响按钮时，使用 `hide_keyboard`，再等按钮 `actionable`。不把固定延时当作页面就绪，也不缓存跨页面 Widget 对象。
- 修改后用生产 schema 和编译器检查各入口与子调用；实际运行记录终态、最终 UI 和本轮新网络证据，说明 Mock 503、未覆盖接口与首请求窗口。
- 步骤调整后更新同一配置和目录的前提、参数、验证状态；不复制第二份运行配置。运行器仍只执行已加载快照，需 `reload_rules` 更新，激活或重连不重放 UI。

交付记录分别注明 schema / 单元验证、模拟器实际流程、真实设备和未覆盖业务，不把某次成功耗时当作性能保证。历史证据不代替未来改动后的复验。

## 托管 Chromium 动态 HTTP Mock

在 `127.0.0.1` 或 `localhost` 的 HTTP 规则中添加 `dynamic` 动作。method、path 和请求体匹配沿用普通规则配置。每个 `store` 在同一浏览器 Context 的标签页之间共享 JSON 状态。多个规则可引用同一个 `store`。可以在一条规则声明 `initial`，其他规则省略即可。

```json
{
  "id": "add-item",
  "name": "追加模拟条目",
  "enabled": true,
  "priority": 100,
  "match": { "method": "POST", "host": "127.0.0.1", "path": "/api/items" },
  "dynamic": {
    "store": "items",
    "initial": "{\"items\":[]}",
    "expression": "($items := $append(state.items, [request.body]); {\"status\":201,\"body\":request.body,\"state\":{\"items\":$items}})"
  }
}
```

表达式使用 JSONata。输入包含 `request.method`、`request.path`、`request.query`、`request.headers`、`request.body`、`state`、毫秒时间戳 `now` 与创建存储时的 `startedAt`。可使用 `$uuid()` 生成演示令牌，`$digest(text)` 生成 SHA-256 演示摘要。响应返回 `{status, body, state?}`，其中 `body` 是 JSON 值。使用 `text` 代替 `body` 可返回带受限 CSP 的 HTML。省略 `state` 时保持当前状态。

`expressionFile`、`libraryFile` 和 `initialFile` 从场景下的 `bodies/` 读取内容，路由之间可复用 `libraryFile` 中的绑定。普通规则也可以在同一场景里以更高优先级返回故障响应。动态规则按 Context 串行执行，响应交付失败时丢弃本次状态更新，后续请求读取最近一次提交。切换到不包含该存储的场景、修改初始数据或新建 Context 会重新初始化。表达式按受信工作区配置执行。Web 运行时限制请求、状态、响应大小和表达式执行规模。

Playwright Chromium 测试可复用扩展内 `dist/browser-test-context.cjs` 的 `attachScene(context, rulesDirectory, sceneId)`。在首次导航前 `await pilot.ready(page)`。返回值还包含当前 Context 的 `history` 和 `override(rules)`，后者允许在测试中临时替换或补充规则。Playwright 测试使用相同的 HTTP 拦截器和状态引擎。此入口支持 HTTP 场景，Flutter Dio、代理和 WS 分别使用对应运行目标。

## Monkey 智能探索

一句话 Monkey 复用本目录的 Mock 和已有动作。已配置的 `verify` 只允许 `wait_for_widget`。缺少对应动作时，独立 Runner 可通过只读观察验证启动页面，临时起点和控件引用留在本次运行的证据中。工作台顶部「Monkey 配置」可维护起点与恢复动作的 Scene 引用，项目设置保存到 `.flutter-pilot/monkey.json`，忽略名单保存到 `.flutter-pilot/monkey-ignore.json`。详见 [Monkey](monkey.md)。
