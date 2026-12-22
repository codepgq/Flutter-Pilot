请直接在当前宿主项目完成 Viktor 与 Flutter Pilot 的集成，初始化或增量更新，无需先输出计划。

1. 识别项目。阅读现有 AGENTS.md、CLAUDE.md、.harness/memory/index.md、已有集成和调试记忆。检查应用入口、启动配置、网络、元素标识、.flutter-pilot/ 中的场景、动作和测试。区分仓库根目录与实际应用目录，多个目标无法判定才询问。只在目标宿主工作树操作。

2. 建立全局上下文。在 .harness/memory/index.md 和项目根 AGENTS.md、CLAUDE.md 中补齐下列启动要求，缺失时创建，复用已有等效约定，修正冲突的首次加载清单。索引内使用相对链接 integrations.md。
每个 Session 开始处理任务前必须全文加载 .harness/memory/integrations.md 并全程遵循，包括普通咨询、独立 Skill、Loop 和子 Agent。恢复、清空、压缩、切换工作树或文件更新后重新加载当前工作树全文。禁止按需筛选或仅看摘要。Hook 未完整注入时主动补读，失败需重试并报告缺口。

3. 发现 Flutter Pilot MCP，包括延迟加载工具。可用时调用 get_usage_guide(topic=overview)，用 list_sessions 核对工作树，再按需只读查询 list_scenes、list_scene_actions、list_tests、list_debug_tests。离线时根据文件完成集成，标记未验证能力。初始化期间不启动应用、切换 Mock、操作页面或执行测试。

4. 创建或更新 .harness/memory/integrations.md。将以下区块按本项目实际情况具体化，核心约定必须直接写在该文档，补充真实业务场景、动作及测试入口。

<!-- FLUTTER-PILOT:BEGIN -->
## Flutter Pilot
需求分析和复现优先观察现有页面与网络。开发联调优先用 Flutter Pilot 处理 UI 操作、HTTP 与 WebSocket Mock、网络排查。测试和交付优先复用已有场景、动作、测试套件及截图，验收须断言实际业务结果，区分模拟与真实证据。
调用前确认目标属于当前工作树及应用，目标变化重新核对。工具不可用时使用宿主等效入口，报告缺口。详细操作见 [调试记忆](../../.flutter-pilot/MEMORY.md)。
<!-- FLUTTER-PILOT:END -->

5. 创建或合并 .flutter-pilot/MEMORY.md。按项目事实记录平台、启动目录、会话选择、Mock、场景 ID、稳定 Key、截图、测试入口、异常恢复和已知限制。已有规则优先引用，若存在 .flutter-pilot/docs/viktor-guide.md 则链接它。区分源码确认、实测和待验证。保留手工内容及其他工具区块，标记损坏时先报告，不覆盖。无新证据不重复写入。不存凭证、个人信息、请求正文、临时会话 ID 或机器绝对路径。不改业务源码、插件、Mock、用例或启动配置，不提交或推送。

6. 核验所有启动入口、相对链接、资源及区块唯一性，全文加载更新后的 integrations.md。报告改动、流程关联、已验证和待验证能力，并给出可直接使用的示例指令。
