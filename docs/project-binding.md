# 项目 UUID、配置与规则文件

插件以 Cursor / VS Code 打开的工作区文件夹为项目根。首次初始化时创建 `.flutter-pilot/`，生成并保存一个 UUID；重新打开项目时读取已有 UUID。多根工作区分别绑定所选文件夹，Dart workspace 则沿用 IDE 打开的根目录。

项目身份不再只由路径决定。项目的配置和规则可以随文件夹保留，而本机请求历史仍按实际目录隔离，避免多个副本或 worktree 混用数据。

## 文件分工

```text
项目根目录/
└── .flutter-pilot/
    ├── project.json    # 格式版本、项目 UUID、显示名称、接入配置与项目设置
    ├── launch.json     # IDE 命名启动项
    ├── docs/README.md  # 宿主项目使用手册
    ├── docs/example/   # 参考场景、用例、套件和清单
    ├── scenes/         # HTTP/WS 规则、控件定位和操作
    └── tests/          # 创建用例或迁移后使用的测试目录
```

安装或升级后首次初始化项目时同步[使用手册和示例](../resources/testing/docs/README.md)。同名随包文件有差异时直接覆盖，无需备份。请求历史、业务 WS 消息、API 目录、CA 私钥和设备相关的连接记录保存在本机。Flutter VM Service 的认证连接地址仅保留在当前会话内存。

插件在 `.flutter-pilot/docs/.gitignore` 忽略生成的手册、`example/` 和旧 `backups/`。已跟踪的生成文件需由宿主从 Git 索引移除。团队自己编写的文档以及 `.flutter-pilot/` 下的项目配置和规则可按团队约定纳入版本控制。各自的请求历史与 CA 保存在本机。

## project.json

示例：

```json
{
  "version": 1,
  "projectId": "edb038d8-0a2a-4b1f-a974-d39e1a5af278",
  "name": "commerce_app",
  "connection": {
    "mode": "vm"
  },
  "settings": {
    "retentionDays": 7,
    "maxRecords": 10000,
    "maxBodyBytes": 1048576,
    "breakpointTimeout": 60,
    "autoStart": true,
    "autoConnectVm": true
  }
}
```

新项目由插件生成自己的 `projectId`，不要将上例 UUID 当作所有项目的固定值。

| 字段                        | 含义                                                   |
| --------------------------- | ------------------------------------------------------ |
| `version`                   | 文件格式版本，当前为 `1`                               |
| `projectId`                 | 项目的 UUID，后续读取和保存时复用                      |
| `name`                      | 项目显示名称，初次使用文件夹名称                       |
| `connection.mode`           | `vm` 或 `proxy`，新项目默认 `vm`                       |
| `connection.lan`            | 代理是否允许局域网连接；VM 路线不需要此项              |
| `connection.connectionHost` | 已选择的代理连接地址，不是 VM WS 地址                  |
| `connection.port`           | 已选择或分配的代理端口                                 |
| `connection.configuredPort` | 与已保存端口对应的配置值，用于判断端口偏好是否仍适用   |
| `settings`                  | 可选的项目设置；没有指定的值使用 IDE 工作区 / 用户设置 |

项目 `settings` 使用不带 `flutterPilot.` 前缀的字段名：

| 字段                | 默认值    | 范围与说明                                                                         |
| ------------------- | --------- | ---------------------------------------------------------------------------------- |
| `retentionDays`     | `7`       | 1–365 天                                                                           |
| `maxRecords`        | `10000`   | 1–100000 条请求历史                                                                |
| `maxBodyBytes`      | `1048576` | 1024–10485760 字节；VM 注入正文另有 256 KiB 上限                                   |
| `breakpointTimeout` | `60`      | 10–300 秒，人工断点仅代理模式支持                                                  |
| `autoStart`         | `true`    | 已选择代理模式时，自动启动已安装 / 配置引擎                                        |
| `autoConnectVm`     | `true`    | VM 模式唯一 Flutter Debug 会话自动连接；读取项目文件后立即应用，关闭时保留已有连接 |

项目设置优先于对应 IDE 设置；未指定字段回退 IDE 设置，再使用插件默认值。引擎可执行文件路径仍由本机 IDE 的 `flutterPilot.enginePath` 管理，避免把某台电脑的绝对路径当成项目通用配置。

`autoConnectVm` 是独立设置，项目值覆盖 IDE 值；手动断开会暂停本次调试会话自动重连。认证 VM / DTD 地址始终只在内存，不保存供下次复用。

未激活场景时，VM 默认连接后只记录 API；在工作台激活场景后统一开启所需 HTTP/WS Mock，激活状态持久保存并在重连和重开 IDE 后恢复。`autoStart: true` 不会保存认证 WS，也不代表在重新打开 IDE 后自动连接到上一次 App。

## 场景与用例目录

`scenes/index.json` 按 ID 映射到场景子目录。每个场景的 `scene.json` 登记 HTTP、WS 规则和 UI 操作。激活状态按工作区保存在 IDE 私有目录。旧 `scenes.json` 通过命令 **Flutter Pilot: 迁移 Scene v1 到 v2** 显式迁移。资源路径、导入导出和迁移过程见[Scene 说明](scene.md#目录存储)。

正式用例与套件在 `tests/index.json` 登记。工作台「测试 → 单条调试 → 使用手册」打开宿主的 `docs/README.md`。首次建库或向已有清单追加用例可参考 `docs/example/`。旧测试配置的迁移和恢复见[测试指南](testing.md#流程图和用例迁移)。

## 读取与配置修改

连接页的项目绑定卡显示项目名称与 UUID，并提供三个操作：

- **项目配置**：打开 `.flutter-pilot/project.json`。
- **规则文件**：打开 `.flutter-pilot/scenes/index.json`。
- **读取项目文件**：重新校验并读取磁盘文件，加载规则并同步到运行中的会话。

打开工作区时读取项目文件。已有配置或规则不是合法 JSON、格式版本不支持或字段值无效时，插件显示配置错误，保留原文件，不重新生成 UUID 或用空规则覆盖。

在外部编辑器修改项目文件后，先保存文件，再点击 **读取项目文件**。如果规则文件已被其他编辑更新，插件会阻止未更新的工作台保存覆盖磁盘内容；重新读取后再继续操作。

规则可以在读取后同步生效。接入方式、端口、容量和保留策略使用会话启动时的配置快照；外部修改后，工作台提示 **重载窗口后生效**，当前活动连接继续运行。仅关闭工作台不会重启后台连接。

如果修改了 `projectId`，当前会话不会立即切换到另一个项目存储；应重新加载窗口，让新身份建立独立会话。如果需要把复制项目视为新的逻辑项目，先结束对应调试会话，再为它建立新 UUID；不同目录即使保留相同 UUID，本机历史也不会混用。

## 复制、worktree 与路径变化

| 操作                          | 项目配置和规则                   | 本机历史与 API 目录       |
| ----------------------------- | -------------------------------- | ------------------------- |
| 重新打开同一路径              | 读取原有 UUID 与文件             | 接续同一目录的数据        |
| 同一目录换用 VS Code / Cursor | 两款 IDE 读取同一份项目文件      | 分别保存在各 IDE 私有存储 |
| 复制项目，保留 UUID           | 读取副本自己的文件，后续各自编辑 | 按副本路径独立记录        |
| 新建 Git worktree，保留 UUID  | 读取该 worktree 的配置与规则     | 按 worktree 路径独立记录  |
| 移动或重命名项目目录          | UUID 与规则可以随文件保留        | 不承诺自动接续旧路径历史  |

UUID 用来表达逻辑项目身份，不用来强制合并多个开发目录的运行数据。每个目录拥有独立 VM / 代理会话和 SQLite，避免一处停止代理、清空历史或修改本机连接影响另一目录。

私有存储结构：

```text
<IDE globalStorage>/flutter-pilot.flutter-pilot/
└── projects/<项目 UUID>/<工作区 URI 哈希前 24 位>/
    ├── history.sqlite3
    ├── vm-history.sqlite3
    ├── ws-history.sqlite3
    ├── browser-ws-history.sqlite3
    ├── connection.json
    └── ca/
```

规则以项目文件为准，不再以私有目录中的旧 `rules.json` 作为日常编辑入口。本机设备记录保持私有，不随项目配置分发。

## 更名后的配置切换

Flutter Pilot 使用独立扩展 ID `flutter-pilot.flutter-pilot`、IDE 设置前缀 `flutterPilot` 和项目目录 `.flutter-pilot/`。本次按直接切换方案实施，不读取或自动迁移旧名称下的配置、规则、历史、CA 或 MCP 适配。

更名后首次打开项目会在新目录生成项目 UUID 和默认文件；请重新配置规则、连接和本机设置。先停用旧插件，再安装新插件，避免两者同时接管应用。MCP 也需在工作台重新适配，并在客户端移除旧服务配置。完整步骤见 [升级说明](../README.md#升级现有项目)。

后续重新打开项目继续使用 `.flutter-pilot/` 内的 UUID 和规则。复制或 worktree 读取各自目录的文件，不会因为 UUID 相同而自动导入其他目录的历史。项目文件不包含 VM 认证地址或 CA 私钥，示例只使用合成域名与数据。
