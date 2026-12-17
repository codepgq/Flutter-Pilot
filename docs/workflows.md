# Scene 操作

Scene 在 `.flutter-pilot/scenes/` 中统一保存 HTTP/WS Mock、共享 `targets` 和多个命名 `actions`。可以只保存 Mock、只保存操作，或只保存 targets。根清单使用 `version:2`，规则、targets、action 与正文独立保存。旧文件需要显式迁移。详见 [目录存储、迁移与交换包](scene-storage.md)。

Agent 首次探索并验证控件后保存稳定选择器；后续调用 `run_scene_action`，由插件顺序执行输入、收起键盘、点击、等待、滚动与子操作，无需再次逐个探索控件。激活、重载、重连或重开 IDE 都不会自动执行操作。`completed` 仅说明操作完成；业务通过应使用 Test Case 的 `passed`。

已有动作优先按 [联调流程](scene-authoring.md) 发现和执行；[动作目录](scene-actions-catalogue.md) 按起始页、参数和终点索引可复用示例。公共动作与业务入口均保存在同一目录库，目录只提供说明，不是第二个配置来源。

工作台的运行结果可点击标题展开或收起，也支持聚焦标题后按 Enter / Space。收起后保留操作名称、状态、操作来源与本轮 Mock，隐藏耗时和步骤详情；同一次运行刷新时保留当前展开状态，新运行默认展开。运行中的取消按钮始终可用。

Mock 场景页的运行状态、场景列表、场景详情、UI 操作、HTTP 规则和 WS 规则也可分别通过标题展开或收起，默认展开。规则数量、当前激活状态、分域错误和操作来源仍可查看；折叠不重置搜索、参数和编辑草稿。新建 HTTP / WS 规则会展开对应区域；展示切换不会激活场景或执行操作。

## 保存配置

通过 `get_network_status` 获取 `files.scenes` 根清单的准确路径，再按 Scene 和资源映射编辑。增量编辑 Scene 后调用 `reload_rules` 更新加载快照；配置无效时保留上一份有效配置。所有操作只从目录资源加载。插件停止读取或创建 `workflows.json`，不会迁移或删除用户原文件。

以下为 v2 自包含导入交换包；运行目录格式见 [目录存储](scene-storage.md)。以下 Key 是格式示例，必须替换为在实际 App 验证过的选择器：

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

| 步骤              | 必填字段              | 可选字段                                                       |
| ----------------- | --------------------- | -------------------------------------------------------------- |
| `tap`             | `id,type,target`      | `timeoutMs`                                                    |
| `enter_text`      | `id,type,target,text` | `timeoutMs`                                                    |
| `hide_keyboard`   | `id,type`             | `timeoutMs`                                                    |
| `wait_for_widget` | `id,type,target`      | `state,text,timeoutMs`                                         |
| `scroll`          | `id,type,target`      | `offset,pageIndex,untilTarget,direction,distance,durationMs,maxSteps,timeoutMs` |
| `call`            | `id,type,actionId`    | `sceneId,inputs`                                               |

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
