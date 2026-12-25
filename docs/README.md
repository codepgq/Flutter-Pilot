# Flutter Pilot 文档

[发现当前页面可交互元素](mcp.md#发现当前页面可交互元素) 支持 Flutter、原生设备和托管 Web 页面。版本变更见 [CHANGELOG](../CHANGELOG.md)，实现与验收记录见 `.harness/momory/`。

| 文档                                | 用途                                               |
| ----------------------------------- | -------------------------------------------------- |
| [Scene 联调、操作与存储](scene.md)  | 复用已有动作、编写 Scene、目录存储、迁移和示例动作 |
| [MCP](mcp.md)                       | 接入编码 Agent、工具与 Prompt、运行目标和网络查询  |
| [业务测试](testing.md)              | 用例、套件、独立 runner、测试中心和报告            |
| [Web 运行时](web-runtime.md)        | 托管 Chromium、普通浏览器 HTTP Mock 和启动配置     |
| [移动交互](mobile-automation.md)    | 设备通道、原生输入、权限弹窗和系统截图             |
| [项目绑定](project-binding.md)      | 项目 UUID、`project.json` 和本机历史隔离           |
| [VM 自动发现](vm-auto-discovery.md) | IDE 内 Flutter Debug 会话发现与自动连接            |

宿主项目首次编写用例时，阅读随包同步的 `.flutter-pilot/docs/README.md`，源文件为 [resources/testing/docs/README.md](../resources/testing/docs/README.md)。

## Monkey 智能探索

[Monkey 智能探索](monkey.md)：隔离要求、Flutter 与 Web 配置、任务控制及复现流程。
