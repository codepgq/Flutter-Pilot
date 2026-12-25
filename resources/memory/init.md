请直接在当前业务项目初始化或增量更新 Flutter Pilot 运行调试记忆。只写下面两个文件，不修改 Viktor、业务源码、Scene 或测试配置。多项目无法确定目标时先问我。

先读项目规范、已有规则和记忆，检查启动配置、应用入口、网络客户端、稳定 Key 及 .flutter-pilot 下的场景和测试目录。已有 Viktor 时只引用相关知识，不复制架构和业务规范。MCP 可用时先用 get_usage_guide 查询 overview，再用 list_sessions 匹配项目，按需只读查询 list_scenes、list_scene_actions、list_tests、list_debug_tests。离线也要根据文件完成初始化。不要启动应用、切换 Mock、执行操作或测试。

按以下模板写入，结合项目证据替换说明文字。保留人工内容和已有有效经验，按主题合并去重；无新证据不改写，相互冲突的内容标记待核实。区分源码确认、运行验证和待验证，注明相对路径或资源 ID。不要保存凭证、个人信息、请求正文和临时运行身份。

### .cursor/rules/flutter-pilot.mdc

```mdc
---
description: Flutter Pilot 运行调试与验证
alwaysApply: true
---

涉及本项目运行、页面、接口联调或测试时，主动读取 .flutter-pilot/MEMORY.md 并优先使用 Flutter Pilot MCP，无需用户点名。纯静态任务不连接运行环境。

- 不熟悉能力时按需查 get_usage_guide。用 list_sessions 核对项目和目标，复用已有 Debug 会话；不可用时说明未验证范围。
- Flutter 页面查看优先 take_screenshot；交互优先稳定 Key 和真实输入。修改运行中页面后，适用时 hot_reload 并核对实际画面。
- 若严格 Mock 入口由补丁生成，检查 tests/index.json 的 launch.isolatedHost。list_debug_tests 不生成入口，一键测试和 run_debug_suite 自动在副本中准备。核对补丁和离线依赖，勿把补丁应用到开发目录。
- 接口问题先查 get_network_status，再用 get_requests / get_request 或 get_ws_messages / get_ws_message 查正文。App 或托管浏览器已关闭时，用 history:flutter 或 history:browser 查已保存 WS。核对现有 Mock 用 list_scenes 和 files.scenes，实际命中用 HTTP mocked/规则 ID 或 WS outcome/ruleId。复用操作查 list_scene_actions，回归查 list_tests 或 list_debug_tests。
- Flutter 用例按宿主定义选择 mock_scene（默认）或 real_api。真实请求使用已连接 App，可能写入业务数据。遇到 waitingForLogin 时等待用户在 App 登录并明确确认，再继续原运行。
- 仅在授权范围执行操作；超时先核实，不自动重放。联调前记录基线，分别核对运行终态、最终 UI 和本轮网络命中。
- 联调后将已验证且可复用的新经验增量合并到记忆中，保留人工内容，不写秘密、个人信息或临时身份。
```

### .flutter-pilot/MEMORY.md

```md
# Flutter Pilot 运行调试记忆

## 启动与目标

应用相对路径、入口、命名启动配置、设备选择约束。

## 页面与交互

首次探索可用 `get_interactive_elements` 读取可交互元素，按 `actions` 和 `actionable` 选择目标。只记录已验证的稳定定位信息，临时 ref 不写入记忆或 Scene。

稳定 Key 约定、页面前提、键盘与权限注意事项。

## 网络与 Mock

HTTP / WS 接入方式、采集前提、Mock 生效的验证依据。

## 可复用操作与测试

参考 .flutter-pilot/docs/README.md，分别列出日常 mock_scene 流程回归和上线前 real_api 真实链路的用例、套件与证据要求。两种方式分批运行。标明 requiresLogin 前提，登录后由用户点击继续或通知 Agent 对原运行调用 resume_test_run。

按业务目的列 Scene / Action ID、起点、Mock 要求、测试或套件 ID 和验收标准。不复制步骤和响应。工作台批跑可在「选择业务套件」按批次和用例勾选，核对 quick-test.json 的 suites 和 caseFilters，未分组用例只做单条调试。

## 已验证经验与待验证项

按现象记录原因、处理方法和验证依据；列出暂时无法确认的事项。
```

写完检查规则头、记忆引用路径及资源 ID，报告文件变更、证据和未验证项。给出一句适合在新对话中验证主动调用的请求，不要把写入文件当成运行验证通过。

## Monkey 智能探索

宿主需要 Monkey 时查阅 `.flutter-pilot/docs/monkey.md`。核对合成账号、隔离通道、Mock Scene 与只读起点验证；不得为业务测试绕过隔离检查。

Monkey 使用已有 Scene 和专用隔离宿主。Flutter 配置中逐一说明 `flutterChannels` 的原生 SDK、后台 isolate 和 WebView 是禁用还是接入回环夹具；缺证据不运行。多 Mock 每段独立启动、验证和清理。运行器保护上限与探索预算分别配置；Web 确需真实页面可见性切换时仅在独立有界面 Chromium 启用。
