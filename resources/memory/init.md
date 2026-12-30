请直接在当前业务项目初始化或增量更新 Flutter Pilot 运行调试记忆。只写下面两个文件，不修改 Viktor、业务源码、Scene 或测试配置。多项目无法确定目标时先问我。

项目和全局适配共用本机桥接。安装脚本、受信任的本地插件激活及 MCP 开启、检查或适配时会校验并同步随包版本，不改客户端配置。已有进程需重连；如 list_sessions 返回 versionMismatchCount，请更新并重载对应 IDE 窗口，再重连 MCP。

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

`.flutter-pilot/docs/` 中随插件同步的手册和示例按随包版本直接覆盖，并由 Git 忽略。将宿主自己的操作和正式用例登记到相应目录库。

按业务目的列 Scene / Action ID、起点、Mock 要求、测试或套件 ID 和验收标准。不复制步骤和响应。工作台批跑可在「选择业务套件」按批次和用例勾选，核对 quick-test.json 的 suites 和 caseFilters，未分组用例只做单条调试。

## 已验证经验与待验证项

按现象记录原因、处理方法和验证依据；列出暂时无法确认的事项。
```

写完检查规则头、记忆引用路径及资源 ID，报告文件变更、证据和未验证项。给出一句适合在新对话中验证主动调用的请求，不要把写入文件当成运行验证通过。

## Monkey 智能探索

规划或定向测试先用 `plan_quick_monkey`（高级入口用 `preflight_monkey`）查看生效预算、阶段分配和重点入口。Agent 启动前展示时长或步数、重点及权重或目标时长。用户尚未约定时先让用户确认或调整，再用原参数派发，并可传 `confirmedPlanHash` 核对预检返回的 `definitionHash`。指定了 `seed` 时，修改或移除它后须重新预检才能使用计划确认。工作台和测试中心的预检会展示同一份计划。最终 HTML 先列异常、已执行与跳过步数、未确认的重点及计划与实际对照，异常详情包含已采集的时间线、现场截图和网络记录。

用户说「跑一下 Monkey 测试」时，定位本项目后调用 `quick_run_monkey`。只读检查用 `plan_quick_monkey`。复用已有启动项和 Scene，运行结束按 runId 汇报异常、覆盖与清理。详见 `.flutter-pilot/docs/monkey.md`。

在 Flutter Pilot 顶部「Monkey 配置」管理项目默认值、Profile、接入限制、忽略控件与单次运行。项目设置保存到 `.flutter-pilot/monkey.json`，项目忽略名单保存到 `.flutter-pilot/monkey-ignore.json`。两个文件都可直接编辑，下一次 Monkey 运行会读取。 [配置示例](.flutter-pilot/docs/monkey.md#忽略指定控件)。

Flutter 需要人工登录时用 `manualLogin: true`，探索完成后等人关闭用 `holdAfterRun: true`。`list_sessions.monkeySessions` 可按设备选择原 runId；`existingOnly: true` 不启动新 App。仅在用户确认对应阶段后传 deviceId 和 phase 给 `resume_monkey_run`。需要真实人机验证、真机或接入已运行的 App 时用 `live: true`。插件和 MCP 只提供能力与配置，环境、账号和业务操作由本项目管理，默认不限制。`monkeyLive`（排除控件、限定域名和写接口）可选，由项目手动填写。

Monkey 自启动使用已有 Scene 和 `strict_mock` 启动项，通道状态从 `network.channels` 推导，无需额外声明。多 Mock 每段独立启动、验证和清理。运行器保护上限与探索预算分别配置；Web 确需真实页面可见性切换时仅在独立有界面 Chromium 启用。

Monkey 默认 `planned`。用 `plan_quick_monkey` 只读检查预算，用 `quick_run_monkey` 启动预探索和深度测试。定向测试可用 `planning.focus`，已知外跳用 `deferTargets`。运行时计划和覆盖经 `get_monkey_run.explorationPlan` 查阅。
