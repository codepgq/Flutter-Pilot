# Flutter 与 Web 统一运行时

当前开发源码在一个插件、一个默认 `flutter-pilot` MCP 中提供 Flutter Debug、HTTP 代理和托管 Chromium。插件标识、项目 UUID、`.flutter-pilot/scenes/` v2 与 `tests.json` v2 保持兼容。安装与发布单独执行；开发分支不会更改活动 IDE。

## 接入

1. React/Vue/Vite package 可被识别。原生 HTML 或混合仓库在「连接与诊断 → Web 项目接入」保存本地 URL，必要时指定相对子项目根；普通 Node package 不自动当作 Web。
2. 项目启动配置位于 `.flutter-pilot/launch.json`。「连接与诊断 → 项目启动」可直接启动 Web 开发服务器或现有 Flutter Debug 配置；也可手动编辑该文件后点击「重新读取」。示例见 [example.launch.json](../resources/example.launch.json)。
3. Web profile 仅接受工作区内相对 `root`、`npm/pnpm/yarn/bun` 与 `package.json` 中存在的脚本，使用无 shell 子进程；Flutter profile 引用 `.vscode/launch.json` 中命名且唯一的 Dart Debug 配置。
4. 准备浏览器时先安装锁定版 Playwright 运行时；若本机已安装 Chrome/Chromium/Edge/Brave，则以其启动隔离临时 Profile 并跳过 190 MB 的 Chromium 下载。仅在没有受支持系统浏览器时下载私有 Chromium。显式准备后再创建 Context；仅使用 Flutter 无需准备浏览器。
5. MCP 先 `list_sessions`，再按目标调用 `get_browser_status`、`create_browser_context`。记录返回的 runtimeId/generation；按需激活 Scene 后 `open_browser_page`，后续 UI 固定传 runtimeId/generation/pageId。
6. 一个项目多个目标时显式选择，不能靠当前窗口、焦点或最近页面推断。纯操作 Scene 的 `call` 不切换 Mock；激活、reload、重连均不操作页面。
7. 按新请求的 mocked、requestRuleId/responseRuleId、响应内容及最终 UI 验证。动作 completed 仅代表步骤结束；业务测试以 passed 和本轮关联证据为准。

工作台 Mock 场景的 UI 操作区识别 Web 选择器，显示托管 Page 而非 Flutter/设备通道。只有一个 Page 时显示该明确目标；多个 Page 必须选择，失效的显式选择不会回退到另一页。没有 Page 时可核对开发 URL，点击「打开托管页面并运行」显式创建隔离 Context、打开 Page 并执行所选操作。依赖尚未准备时先点击准备按钮；不会自动安装依赖或附着普通 Chrome。新页面不复制其他运行目标的 Mock，已有 Page 的操作保留所属 Context 的激活 Mock。

MCP 只读指南与 Prompts 无在线会话前提，入口为 `capabilities`、`overview.browserRuntime`、`http`、`ws`、`ui`、`workflow`。全部工具均有同名 Prompt。可执行 Scene 示例见 `resources/example.web-scenes.json`。

## 项目启动配置

工作台打开项目时会让 `.flutter-pilot/launch.json` 保持存在；首次创建会尽力生成可用的 Web profile 和现有 Dart Debug profile。也可直接手工编辑：

```json
{
  "version": 1,
  "selectedProfileId": "web-dev",
  "profiles": [
    {
      "id": "web-dev",
      "name": "Web · dev:pilot",
      "type": "web",
      "root": ".",
      "packageManager": "pnpm",
      "script": "dev:pilot",
      "args": [],
      "url": "http://localhost:3000/",
      "readyTimeoutMs": 120000
    },
    {
      "id": "flutter-ios",
      "name": "Flutter · iOS",
      "type": "flutter",
      "configuration": "App (local)",
      "deviceId": "simulator-device-id"
    }
  ]
}
```

- `web.root` 必须是工作区内普通相对目录；`script` 必须存在于该目录 `package.json`。
- Web 启动只调用固定 package manager 的 `run` 子命令，不经过 shell，不执行 launch.json 中任意可执行路径。
- `package.json` 声明 `engines.node` 时，插件在 IDE 的 `PATH` 中按顺序选择兼容的 Node.js。也可在 IDE 的用户设置中用 `flutterPilot.webNodePath` 指定本机 Node.js 可执行文件的绝对路径。版本不兼容时，启动器在运行脚本前提示项目要求与检测到的版本。插件使用已有的本机安装，不下载 Node.js。
- Flutter `configuration` 必须来自当前工作区命名且唯一的 Dart Debug 启动配置；省略时要求当前只有一个可用配置。
- 侧栏和工作台会检查 Web `url` 的本机 TCP 端口。Flutter 从对应 Debug 配置的 `toolArgs` 读取固定的本机调试端口，支持 `--host-vmservice-port`、`--dds-port` 和旧版 `--vm-service-port`。端口 `0` 由系统动态分配，`--device-vmservice-port` 属于设备侧。
- 启动遇到端口冲突且能确认唯一监听进程时，点击「结束进程并重新启动」，核对弹窗里的地址、进程名和 PID。确认后，插件会重新核对进程身份，等端口释放后再运行原启动项。macOS 和 Linux 使用 `lsof` 查询监听进程，Windows 使用系统 PowerShell。查询失败或进程身份不明确时，启动卡片会保留端口冲突提示。
- 工作台「项目启动」会等待 Web URL 就绪，展示有界日志并支持停止；脚本提前退出时也可在 IDE 的「输出 → Flutter Pilot」查看日志。手动编辑后点击「重新读取」。

## 操作与测试

用 `list_browser_pages` 选定页面，传 `source:"web"` 和 `target:{runtimeId,generation,pageId}` 调用 `get_interactive_elements`。它列出主文档的可见交互候选。保持 target 不变，将返回的 `selector` 用于 `tap`、`enter_text` 或 `scroll`。重新发现、导航或节点替换后应重新获取引用。遇到 `STALE_REFERENCE` 先确认页面状态，不按相同文字猜测替代目标。iframe 内的控件、等待和持久化操作使用稳定选择器。

稳定 Web selector 使用 `{source:"web",testId:"submit"}` 或显式 `{source:"web",role:"button",name:"Submit"}`；frame 可用 `{testId:"checkout"}` 限定。缺失和重复目标明确失败，不退回坐标或任意 JavaScript。输入、点击、按键和滚动均通过真实浏览器输入；禁用、不可见、被遮挡控件不能触发业务回调。

`take_screenshot` 支持 `source:web, mode:screen/full_page`，返回 PNG；上限单边 16384、3200 万像素、PNG 12 MiB。Flutter 继续使用其 VM/设备截图和 Widget Key，Web DOM selector 不映射 Flutter Key。

Test Case v2 的 setup、主动作和 Mock 使用冻结快照。同一 Context 内测试、Scene action 与直接操作共享锁；其他 Context 和 Flutter 独立。setup 创建 WS 后才启用测试 WS，主流程用采集器源时钟建立观察窗口；HTTP 提取的 orderId 可以关联 WS 注入与最终 UI。HTTP 200 仍需业务 code 断言。

运行结果含 target、定义指纹、实际请求/规则/连接/消息和业务 ID；声明 `secret:true` 的参数逐层脱敏。结束先清理再发布终态；`cleanupPending` 时禁止新运行，`cancel_test_run` 重试清理，不重新提交。取消、超时和断线后的 uncertain 必须先核对业务结果，不自动重放。Worker 退出/Context 关闭后，当前会话保留最近最多 100 条断线运行报告，按原目标查询；IDE 重启不恢复旧运行。

## 网络与证书

托管 Context 使用直接 HTTP 拦截，首次显式导航前安装；与代理 Mock 分别选择，不叠加。真实 OPTIONS/CORS/TLS 规则仍执行，Service Worker 被阻止，HTTP cache 关闭。HTTP 正文快照上限 1 MiB，历史 1000 条/32 MiB；二进制、流式及超限正文透传，不能据截断内容判定完整业务数据。

WS/WSS 仅覆盖 Page 接入且开启采集后的业务消息。支持文本方向匹配、优先级替换/丢弃、准确 connectionId 发送和本地 synthetic 注入。发送只表示投递，需另查业务确认。二进制及超过 256 KiB 内容只读，HMR socket 排除。在线 Context 最近记录为 1000 条/16 MiB。IDE 托管浏览器同时保存项目私有 WS 历史，Context 关闭后用 `get_ws_messages` 和 `get_ws_message` 的 `history:"browser"` 查询，历史可按 Context 身份筛选。独立 Web 批次继续通过测试报告查看本轮证据。详见 [MCP 历史查询](mcp.md#读取网络正文和-mock-命中)。

默认校验 TLS。测试私有 CA 可在首个 Context 显式传 `trustedCertificates` PEM；只写本轮私有 Chromium Profile，同 Worker Context 共享此明确范围，返回指纹。关闭 Worker 清理 Profile，不修改系统信任或用户浏览器。

手动浏览器代理使用实际监听端口与项目 CA，仅归属于 listener，不能识别具体 Page，也不支持 WS/UI/业务测试。缓存或 Service Worker 可能使流量不经过代理。详见 [MCP 指南](mcp.md)。

## 普通浏览器 HTTP Mock

日常启动时，在 Web profile 中设置 `"mockSceneId": "已有 HTTP Scene ID"`，点击侧栏或工作台的「启动项目」。开发服务器就绪且 Mock 入口启动成功后，卡片显示场景及 Mock 地址，提供「打开 Mock 地址」「复制 Mock 地址」。使用此地址进入 Chrome，原 `url` 是开发服务器上游。停止项目或进程退出时同时关闭入口。规则变化或切换场景需重新启动项目，状态重新初始化。省略 `mockSceneId` 保持普通 Web 启动行为。

已独立启动开发服务器时，也可使用命令面板入口：

1. 先启动项目开发服务器。在该项目的 Cursor 窗口打开命令面板，执行 **Flutter Pilot: 普通浏览器 HTTP Mock**。
2. 确认本机开发 URL（例如 `http://127.0.0.1:3102/login`），选择含启用 HTTP 规则的 Scene（例如 `admin-stateful`）。复制生成的 `http://127.0.0.1:<新端口>/login` 到日常 Chrome，或选择「用默认浏览器打开」。原 `3102` 地址不会被拦截。
3. 在 Chrome Network 检查本轮响应的状态及 `X-Flutter-Pilot-Mock-Rule`；也可在 IDE 的 Flutter Pilot 输出通道查看命中。再次执行命令可复制地址或停止。关闭项目时自动停止；规则编辑或切换场景需要停止并重新创建入口，JSON 状态也会重新初始化。

入口仅监听 IPv4 loopback，转发未命中的请求到显式指定的本机 HTTP 开发服务器。命中支持静态/动态直接响应，按上游 hostname 匹配规则；同一入口的标签页共享状态，不与托管 Context 或正向代理共享。仅用于本地测试数据，勿用于生产。它不拦截页面硬编码的跨源 API，且不会收发 Cookie（Chrome 的 Cookie 不按端口隔离）；支持 Admin 使用的 Bearer 会话，不支持 Cookie 鉴权、HTTPS、WS/HMR、断点和请求/响应改写。网页缓存或 Service Worker 可能使请求不经过入口。不提供 MCP Page 或 HTTP 历史身份；自动化、截图及完整历史仍用托管浏览器。

## 支持矩阵

| 范围                      | 当前范围与限制                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------ |
| macOS 本地 VS Code/Cursor | 保留原插件；本轮不自动安装或重载 IDE                                                 |
| Flutter Debug             | VM/Dio、Key actions、截图和原有设备能力；本轮独立 iOS 模拟器实测，Android/真机未复验 |
| HTML/React/Vue            | 托管 Chromium 真实 DOM、HTTP/WS、Scene actions 与业务测试夹具                        |
| HTTP/HTTPS                | 实际代理与托管直接拦截分别验证，CORS/预检/TLS 保留                                   |
| Flutter Web               | 仅浏览器网络接入范围；不承诺 Canvas/语义层 UI、Widget Key 或 VM 注入                 |
| SSR/Node 后台             | 不采集、不 Mock 非浏览器进程流量                                                     |
| 浏览器与系统              | 不附着日常 Profile/任意 CDP，不覆盖 Firefox/WebKit、移动浏览器、系统权限 UI          |
| 平台与部署                | 未扩展 Windows/Linux、SSH、容器或远程宿主；无独立 CI 服务                            |
| 多端业务                  | 各 run 固定单运行时，不提供跨端分布式事务编排                                        |

测试使用本地受控夹具，不能替代真实后端、资金、认证恢复或跨设备验收。

## Monkey 智能探索

[Web Monkey](monkey.md) 使用独立 Chromium Context、入口静态资产精确路径、阻断出网的 Worker 和静态 Scene Mock；普通托管浏览器运行行为不变。可选 `webCycleVisibility` 仅在有界面模式使用，切换隔离标签页，要求真实的隐藏和可见回执。

Monkey 的静态资源和运行器自启动服务就绪检查只直连回环，不使用系统代理或跟随重定向；这不改变普通开发启动行为。

Monkey Chromium 续跑需显式设置 `crashRestarts`，并在已确认 renderer 崩溃且已完成清理后从新 Context 验证起点；不对未确认操作重试。
