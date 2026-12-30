import { monkeyTools } from './testing/monkey/tools';
import { planQuickMonkey, quickRunMonkey } from './testing/monkey/quick';
import {
  activeMonkeySessions,
  controlMonkey,
  exportMonkeyCase,
  getMonkeyRun,
  listMonkeyProfiles,
  listMonkeyRuns,
  monkeyEvidence,
  preflightMonkey,
  startMonkey,
} from './testing/monkey/service';
import type { MonkeyRequest, QuickMonkeyRequest } from './testing/monkey/model';
import {
  monkeyIgnoreFile,
  readMonkeyIgnoreEditor,
  saveMonkeyIgnoreFile,
  type MonkeyIgnoreEditorState,
} from './testing/monkey/ignore-file';
import { monkeySettingsFile, type MonkeySettingsEditor } from './testing/monkey/settings';
import { readMonkeySettingsEditor, saveMonkeySettings } from './testing/monkey/settings-file';
import { matchingOutboundPeers } from './testing/ws-selector';
import { quickMode, type QuickMode, type QuickPlans } from './testing/quick-modes';
import {
  businessPicker,
  pickerSelection,
  quickRevision,
  quickGroups,
  quickTimeline,
  saveBusinessSuites,
  renderQuickReport,
  type Row as QuickRow,
} from './testing/quick-test';
import { freezeSceneActions } from './workflows/model';
import { summarizeDebugCaseForHtml } from './testing/debug-report';
import { safePath, readText as readProjectText } from './scene-files';
import { debugBatch, findDebugCenter, launchDebugProcess, startDebugBatch } from './testing/debug-client';
import {
  listTestDefinitions,
  readDebugProject,
  readQuickProject,
  autoMigrateTests,
  saveTestCase,
} from './testing/debug-runner';
import { setTimeout as wait } from 'node:timers/promises';
import { TestError, testActionReferences } from './testing/model';
import { AutomationController } from './automation/controller';
import { AutomationRuntime } from './automation/runtime';
import { automationTools } from './automation/model';
import { WorkflowController } from './workflows/controller';
import { sceneActionMcpTools } from './workflows/tools';
import { TestController, testNetworkRequirements } from './testing/controller';
import { TestStore, hasDebugSuites } from './testing/store';
import { debugTestMcpTools, testMcpTools } from './testing/tools';
import { compileTestMock, type TestMock } from './testing/mock-model';
import { TestNetworkObserver } from './testing/network';
import { readVmClock } from './testing/vm-clock';
import { McpToolError, parseTool } from './mcp/tools';
import * as vscode from 'vscode';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { EngineManager } from './engine';
import { RuntimeManager } from './runtime';
import { RuntimeTargetRegistry, runtimeGenerationKey, type RuntimeTarget } from './runtime/targets';
import type { RuntimeHttpAdapter } from './runtime/network';
import { BrowserController } from './browser/controller';
import { startLocalMock } from './browser/local-mock';
import { browserMcpTools, browserUrl } from './browser/protocol';
import { webUiTools } from './browser/ui-schema';
import { SceneMigrationRequired, SceneStore } from './scenes';
import type { SceneDocument } from './scene-model';
import { migrateScenes } from './scene-migration';
import { SceneController } from './scene-controller';
import { discoverWebProject, isFlutterWorkspace } from './discovery';
import { VmSession } from './vm/session';
import { VmUiController } from './vm/ui';
import { executeMcpScreenshot, takeAppScreenshot } from './screenshot';
import { McpSessionServer } from './mcp/server';
import { AgentAdapterManager, detectNodeRuntime } from './mcp/adapters';
import { McpNetworkController } from './mcp/network';
import { McpLifecycleController } from './mcp/lifecycle';
import { appLaunchConfiguration, McpAppLaunchController } from './mcp/app-launch';
import type { McpAgentId, McpScope, McpWorkbenchState } from './mcp/model';
import { syncBridge, bridgeRoot } from '../scripts/sync-mcp.cjs';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { VmDiscovery, createVscodeDiscoveryHost } from './vm/discovery';
import { VmAutoConnector } from './vm/autoConnect';
import { isWebSocketHandshake } from './vm/profiler';
import { validateWsRuleDocument, wsUrlMatches } from './ws/rules';
import type { WsRule, WsMessage, WsMessageQuery } from './ws/model';
import { ensureProjectDocs, openProjectBinding, type ProjectBinding, type ProjectSettings } from './project';
import { prepareProjectStorage } from './projectStorage';
import { LaunchPortOccupiedError, ProjectLaunchController } from './project-launch';
import { LauncherView, launcherSessionFrom, type QuickState } from './launcher-view';
import {
  ApiCatalogQuery,
  ApiCatalogResult,
  HistoryEntry,
  HistoryQuery,
  HistoryResult,
  PendingBreakpoint,
  Rule,
  WorkbenchState,
  ruleFromHistory,
  validateRuleDocument,
} from './model';
import * as setup from './setup';
import * as devices from './devices';

let active: Workbench | undefined;
let output: vscode.OutputChannel;
let status: vscode.StatusBarItem;
let launcherView: LauncherView | undefined;
let shuttingDown = false;
let lifecycle = 0;
let vmDiscovery: VmDiscovery | undefined;
const sessions = new Map<string, Workbench>();
const previewDocuments = new Map<string, string>();
const debugPanels = new Map<string, vscode.WebviewPanel>();
function updateStatus() {
  if (!status) return;
  const list = [...sessions.values()];
  const running = list.filter((session) => session.recording);
  status.text = running.length
    ? `$(record) Flutter Pilot · ${running.length} 记录中`
    : '$(radio-tower) Flutter Pilot';
  status.tooltip = running.length
    ? running.map((session) => session.summary).join('\n') + '\n点击打开工作台；关闭工作台仍继续记录。'
    : '打开 Flutter Pilot 工作台；连接当前项目的 Flutter VM WS 开始记录。';
  launcherView?.refresh();
}
export async function activate(context: vscode.ExtensionContext) {
  if (vscode.workspace.isTrusted && !vscode.env.remoteName)
    await syncBridge(context.extensionPath, context.extension.packageJSON.version).catch((error) => {
      void vscode.window.showWarningMessage(`MCP 同步失败：${messageOf(error)}`);
    });
  context.subscriptions.push(
    vscode.commands.registerCommand('flutterPilot.copyViktorIntegration', async () => {
      const uri = vscode.Uri.joinPath(context.extensionUri, 'resources', 'memory', 'viktor-integration.md');
      const prompt = await vscode.workspace.fs.readFile(uri);
      await vscode.env.clipboard.writeText(Buffer.from(prompt).toString('utf8'));
      void vscode.window.showInformationMessage('已复制 Viktor 集成提示词，请粘贴到宿主项目的 Agent。');
    }),
    vscode.commands.registerCommand('flutterPilot.copyMemoryPrompt', async () => {
      const uri = vscode.Uri.joinPath(context.extensionUri, 'resources', 'memory', 'init.md');
      const prompt = await vscode.workspace.fs.readFile(uri);
      await vscode.env.clipboard.writeText(Buffer.from(prompt).toString('utf8'));
      void vscode.window.showInformationMessage(
        '已复制初始化提示词和模板，请粘贴到业务项目的 Cursor Agent。',
      );
    }),
  );
  shuttingDown = false;
  const epoch = ++lifecycle;
  const manifestVersion: unknown = context.extension?.packageJSON?.version;
  const extensionVersion = typeof manifestVersion === 'string' ? manifestVersion : undefined;
  output = vscode.window.createOutputChannel('Flutter Pilot');
  context.subscriptions.push(output);
  // Register debug listeners before any asynchronous workspace initialization.
  vmDiscovery = new VmDiscovery(createVscodeDiscoveryHost(vscode));
  context.subscriptions.push(
    vmDiscovery.subscribe(() => {
      for (const session of sessions.values()) session.updateVmDiscovery();
    }),
  );
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider('flutter-pilot-preview', {
      provideTextDocumentContent: (uri) => previewDocuments.get(uri.toString()) ?? '',
    }),
  );
  const creating = new Map<string, Promise<Workbench>>();
  async function sessionFor(folder: vscode.WorkspaceFolder): Promise<Workbench> {
    const key = folder.uri.toString();
    const current = sessions.get(key);
    if (current) return current;
    const pending = creating.get(key);
    if (pending) return pending;
    const task = (async () => {
      const legacy = join(
        context.globalStorageUri.fsPath,
        'workspaces',
        createHash('sha256').update(key).digest('hex').slice(0, 24),
      );
      const web = await discoverWebProject(folder.uri.fsPath);
      const flutter = await isFlutterWorkspace(folder.uri.fsPath).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      });
      const project = await openProjectBinding(folder.uri.fsPath, legacy, {
        defaultMode: web && !flutter ? 'proxy' : 'vm',
        deferScenes: true,
        web,
      });
      const storage = await prepareProjectStorage(context.globalStorageUri.fsPath, key, project.projectId);
      if (
        shuttingDown ||
        epoch !== lifecycle ||
        !vscode.workspace.workspaceFolders?.some((f) => f.uri.toString() === key)
      )
        throw new Error('工作区已关闭，项目会话未启动。');
      const session = new Workbench(context, folder, updateStatus, project, storage, extensionVersion);
      sessions.set(key, session);
      session.updateVmDiscovery();
      return session;
    })();
    creating.set(key, task);
    try {
      return await task;
    } finally {
      if (creating.get(key) === task) creating.delete(key);
    }
  }
  const open = async () => {
    if (process.platform !== 'darwin') throw new Error('首版支持 macOS 本地桌面 IDE。');
    if (vscode.env.remoteName) throw new Error('首版暂不支持远程扩展宿主，请在本机打开 Flutter 项目。');
    if (!vscode.workspace.isTrusted) throw new Error('请先信任当前工作区，再启动调试代理。');
    const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file') ?? [];
    void vmDiscovery?.start();
    if (!folders.length) throw new Error('请先打开本地 Flutter 项目文件夹。');
    const folder =
      folders.length === 1
        ? folders[0]
        : (
            await vscode.window.showQuickPick(
              folders.map((f) => ({ label: f.name, description: f.uri.fsPath, folder: f })),
              { title: '选择本次 Flutter Pilot 工作区' },
            )
          )?.folder;
    if (!folder || shuttingDown) return;
    const session = await sessionFor(folder);
    active = session;
    await session.reveal();
    return session;
  };
  const command = (name: string, fn: (...args: any[]) => Promise<unknown>) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(name, (...args: any[]) =>
        fn(...args).catch((error) => vscode.window.showErrorMessage(messageOf(error))),
      ),
    );
  command('flutterPilot.open', open);
  command('flutterPilot.openTestCenter', async (directory?: string, section?: string) => {
    if (!vscode.workspace.isTrusted || vscode.env.remoteName)
      throw new Error('测试中心只支持受信任的本机工作区。');
    const folders = vscode.workspace.workspaceFolders?.filter(({ uri }) => uri.scheme === 'file') ?? [];
    const folder =
      folders.find((item) => item.uri.fsPath === directory) ??
      (folders.length === 1
        ? folders[0]
        : (
            await vscode.window.showQuickPick(
              folders.map((folder) => ({ label: folder.name, folder })),
              { title: '选择测试中心所在工作区' },
            )
          )?.folder);
    if (!folder) return;
    const workspace = folder.uri.fsPath;
    const existing = debugPanels.get(workspace);
    if (existing) {
      existing.reveal();
      if (section === 'monkey') void existing.webview.postMessage({ type: 'pilot.center.monkey' });
      return;
    }
    let url = await findDebugCenter(workspace);
    if (!url) {
      const node = await detectNodeRuntime();
      if (!node) throw new Error('找不到受支持的 Node.js，请先准备命令行环境。');
      const child = await launchDebugProcess(
        { workspace, node, entry: join(context.extensionPath, 'dist', 'pilot-debug.mjs') },
        ['center'],
      );
      for (let i = 0; !url && i < 150 && child.exitCode === null; i++) {
        await wait(100);
        url = await findDebugCenter(workspace);
      }
      if (!url) throw new Error('无法连接此工作区测试中心。请从终端运行 pilot-debug center 并查看诊断。');
    }
    const base = url;
    const resource = vscode.Uri.joinPath(context.extensionUri, 'resources', 'testing');
    const panel = vscode.window.createWebviewPanel(
      'flutterPilotTestCenter',
      `测试中心 · ${folder.name}`,
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        localResourceRoots: [resource],
      },
    );
    debugPanels.set(workspace, panel);
    const nonce = randomBytes(24).toString('base64');
    const js = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(resource, file)).toString();
    const html = await readFile(join(resource.fsPath, 'debug-center.html'), 'utf8');
    panel.webview.html = html
      .replace('<body>', section === 'monkey' ? '<body data-start-section="monkey">' : '<body>')
      .replace(
        '<head>',
        `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; style-src 'unsafe-inline';">`,
      )
      .replace(
        '<script type="module" src="center.mjs"></script>',
        `<script nonce="${nonce}" src="${js('debug-center-ide.js')}"></script><script nonce="${nonce}" type="module" src="${js('debug-center.mjs')}"></script>`,
      );
    let disposed = false;
    panel.onDidDispose(() => {
      disposed = true;
      debugPanels.delete(workspace);
    });
    panel.webview.onDidReceiveMessage(async (message) => {
      if (disposed || typeof message?.path !== 'string') return;
      const path = message.path;
      if (message.type === 'pilot.center.source') {
        try {
          const root = join(workspace, '.flutter-pilot');
          const scenes = new SceneStore(root, join(root, '.debug-center-cache'));
          await scenes.load();
          const file = message.actionId
            ? (await scenes.getAction(path, message.actionId)).file
            : scenes.getScene(path).file;
          await vscode.window.showTextDocument(vscode.Uri.file(file), {
            viewColumn: vscode.ViewColumn.Beside,
          });
        } catch {
          void vscode.window.showErrorMessage('无法定位 Scene 或 Action，请刷新测试中心。');
        }
        return;
      }
      if (
        message.type === 'pilot.center.openReport' &&
        /^(?:monkey-report\/)?[a-f0-9-]{36}\/(?:report\.html|batch\.json)$/.test(path)
      ) {
        await vscode.env.openExternal(vscode.Uri.parse(`${base}${path}`));
        return;
      }
      if (message.type !== 'pilot.center.request' || !Number.isSafeInteger(message.id)) return;
      const { method, body, id } = message;
      const read =
        method === 'GET' &&
        /^(monkey\/(?:profiles|runs|[a-f0-9-]{36}(?:\/(?:issues|graph))?)|api(?:\?suiteOffset=\d+)?|definitions|[a-f0-9-]{36}\/(?:batch|[1-9]\d{0,2})\.json)$/.test(
          path,
        );
      const write =
        method === 'POST' &&
        /^(monkey\/(?:preflight|run|quick-plan|quick-run|[a-f0-9-]{36}\/(?:pause|resume|cancel|replay|minimize|export))|flow|flow-run|definitions|(?:suite|test|cancel|next)\/[A-Za-z0-9_.-]{1,128}(?:\?suite=[A-Za-z0-9_.-]{1,128})?)$/.test(
          path,
        ) &&
        (body === undefined ||
          (typeof body === 'string' &&
            Buffer.byteLength(body) <= (path === 'definitions' ? 64 : 4) * 1024 * 1024));
      if (!read && !write) return;
      let status = 503,
        result = JSON.stringify({ error: '此项目测试中心已断开。' });
      try {
        const response = await fetch(`${base}${path}`, {
          method,
          body,
          headers: {
            'x-pilot-center': '1',
            'content-type': 'application/json',
            ...(Number.isInteger(message.next) && message.next > 0 && message.next < 100
              ? {
                  'x-pilot-next': String(message.next),
                  ...(typeof message.occurrence === 'string' && /^[a-f0-9-]{36}$/.test(message.occurrence)
                    ? { 'x-pilot-occurrence': message.occurrence }
                    : {}),
                }
              : {}),
          },
          redirect: 'error',
          signal: AbortSignal.timeout(path.startsWith('monkey/quick-') ? 55000 : 7000),
        });
        result = await response.text();
        status = response.status;
      } catch {
        /* Read-only display of the connection error. */
      }
      if (!disposed)
        void panel.webview.postMessage({ type: 'pilot.center.response', id, status, body: result });
    });
  });
  command('flutterPilot.localBrowserMock', async () => {
    const session = await open();
    await session?.configureLocalBrowserMock();
  });
  const migrateProjectScenes = async (target?: string) => {
    if (!vscode.workspace.isTrusted) throw new Error('请先信任当前工作区');
    const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file') ?? [];
    const folder = target
      ? folders.find((f) => f.uri.fsPath === target)
      : folders.length === 1
        ? folders[0]
        : (
            await vscode.window.showQuickPick(
              folders.map((folder) => ({ label: folder.name, folder })),
              { title: '选择待迁移的工作区' },
            )
          )?.folder;
    if (!folder) return;
    const directory = join(folder.uri.fsPath, '.flutter-pilot');
    const report = await migrateScenes(directory, false);
    const choice = await vscode.window.showQuickPick(
      [
        { label: '仅预检', apply: false },
        { label: '正式转换', apply: true },
      ],
      {
        title: `预检通过：${report.sceneCount} 个 Scene、${report.actionCount} 个操作、${report.bodyBytes} 字节正文`,
      },
    );
    if (!choice) return;
    const result = choice.apply ? await migrateScenes(directory, true) : report;
    output.appendLine(JSON.stringify(result, null, 2));
    if (choice.apply) await sessions.get(folder.uri.toString())?.initialize();
    await vscode.window.showInformationMessage(
      choice.apply
        ? 'Scene v2 转换完成；旧文件已保留，请重新打开工作台并手动选择激活场景。'
        : 'Scene v2 预检通过，详情已写入 Flutter Pilot 输出。',
    );
  };
  command('flutterPilot.migrateScenes', () => migrateProjectScenes());
  const screenshot = async () => {
    const session = await open();
    await session?.screenshot();
  };
  command('flutterPilot.screenshot', screenshot);
  const sessionByFolder = (folder: string) => {
    const session = [...sessions.values()].find((item) => item.workspaceUri.fsPath === folder);
    if (!session) throw new Error('找不到对应的项目会话，请先打开受信任的本地工作区。');
    return session;
  };
  launcherView = new LauncherView(
    {
      sessions: () => [...sessions.values()].map((session) => session.launcherState()),
      open,
      screenshot,
      quick: (folder, report, mode) => sessionByFolder(folder).quickTest(report, mode),
      resumeLogin: (folder, runId) => sessionByFolder(folder).resumeLogin(runId),
      migrate: migrateProjectScenes,
      start: (folder, profileId) => sessionByFolder(folder).launchStart(profileId),
      restart: (folder, profileId, conflictId) =>
        sessionByFolder(folder).launchRestart(profileId, conflictId),
      stop: (folder) => sessionByFolder(folder).launchStop(),
      refreshProject: (folder) => sessionByFolder(folder).refreshProject(),
      reload: (folder) => sessionByFolder(folder).launchReload(),
      edit: (folder) => sessionByFolder(folder).openLaunchFile(),
      openMock: (folder) => sessionByFolder(folder).openLaunchMock(),
      copyMock: (folder) => sessionByFolder(folder).copyLaunchMock(),
    },
    extensionVersion,
  );
  launcherView.register(context);
  command('flutterPilot.start', async () => {
    const session = await open();
    await session?.start();
  });
  command('flutterPilot.stop', async () => {
    // With no panel, stop every background workspace; a selected panel targets its own workspace.
    if (active?.hasPanel) await active.stop();
    else await Promise.all([...sessions.values()].map((session) => session.stop()));
  });
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 40);
  status.command = 'flutterPilot.open';
  updateStatus();
  status.show();
  context.subscriptions.push(status);
  const discover = async () => {
    if (shuttingDown || process.platform !== 'darwin' || vscode.env.remoteName || !vscode.workspace.isTrusted)
      return;
    const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file') ?? [];
    void vmDiscovery?.start();
    await Promise.all(
      folders.map(async (folder) => {
        try {
          if (
            (!(await isFlutterWorkspace(folder.uri.fsPath).catch((error) => {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
              throw error;
            })) &&
              !(await discoverWebProject(folder.uri.fsPath))) ||
            shuttingDown ||
            !vscode.workspace.workspaceFolders?.some(
              (current) => current.uri.toString() === folder.uri.toString(),
            )
          )
            return;
          const session = await sessionFor(folder);
          await session.initialize();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
            output.appendLine(`${folder.name}: ${messageOf(error)}`);
        }
      }),
    );
  };
  context.subscriptions.push(
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      void discover();
    }),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders((event) => {
      for (const folder of event.removed) {
        const key = folder.uri.toString();
        const session = sessions.get(key);
        sessions.delete(key);
        if (active === session) active = undefined;
        void session?.dispose();
      }
      void discover();
      updateStatus();
    }),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      for (const session of sessions.values())
        if (event.affectsConfiguration('flutterPilot.autoStart', session.workspaceUri)) {
          void session.applyAutoStart().catch((error) => session.report(error));
        }
      for (const session of sessions.values())
        if (event.affectsConfiguration('flutterPilot.autoConnectVm', session.workspaceUri))
          session.updateVmAutoConnect();
    }),
  );
  context.subscriptions.push({
    dispose: () => {
      void deactivate();
    },
  });
  await discover();
}
export async function deactivate() {
  shuttingDown = true;
  launcherView = undefined;
  lifecycle++;
  vmDiscovery?.dispose();
  vmDiscovery = undefined;
  const current = [...sessions.values()];
  sessions.clear();
  active = undefined;
  await Promise.allSettled(current.map((session) => session.dispose()));
  previewDocuments.clear();
  await devices.cleanupAndroidReverses().catch(() => undefined);
}
function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

class Workbench {
  private mode: 'proxy' | 'vm' = 'vm';
  private readonly vm: VmSession;
  private readonly ui: VmUiController;
  private readonly automation: AutomationController;
  private readonly workflows: WorkflowController;
  private workflowOwner?: string;
  private workflowRunId?: string;
  private workflowError?: string;
  private executionEpoch = 0;
  private workflowLaunch?: { key: string; store: SceneStore; signal?: AbortSignal };
  private testLaunch?: { key: string; store: SceneStore; signal?: AbortSignal };
  private readonly tests: TestController;
  private readonly testStore: TestStore;
  private readonly testObserver: TestNetworkObserver;
  private testRunId?: string;
  private testList: Awaited<ReturnType<TestController['list']>> | undefined;
  private testError?: string;
  private readonly testEnvironments = new Map<
    string,
    { target: RuntimeTarget; http: boolean; ws: boolean; needsWs: boolean; realApi?: boolean }
  >();
  private readonly testCleanup = new Map<string, Promise<void>>();
  private readonly networks = {} as Record<'vm' | 'proxy', McpNetworkController>;
  private readonly targetRegistry = new RuntimeTargetRegistry();
  private readonly targetEpochs = new Map<string, number>();
  private get mcpNetwork() {
    return this.networks[this.mode];
  }
  private readonly mcpLifecycle: McpLifecycleController;
  private readonly mcpAppLaunch: McpAppLaunchController;
  private readonly projectLaunch: ProjectLaunchController;
  private monkeyIgnore?: MonkeyIgnoreEditorState;
  private monkeySettings?: MonkeySettingsEditor;
  private monkeyRunMessage?: string;
  private monkeyPreview?: { request: string; hash: string };
  private localBrowserMock?: Awaited<ReturnType<typeof startLocalMock>>;
  private localBrowserMockBusy = false;
  private mcpServer?: McpSessionServer;
  private readonly mcpSessionId = randomUUID();
  private readonly bridgeRoot = bridgeRoot();
  private mcpGeneration = 0;
  private readonly mcpClients = new Map<
    string,
    { name: string; version?: string; lastSeen: number; scope?: McpScope }
  >();
  private mcpState: McpWorkbenchState = {
    enabled: false,
    running: false,
    scope: 'project',
    agents: [],
    clients: [],
    ui: { supported: false, reason: '尚未探测' },
  };
  private readonly vmAuto: VmAutoConnector;
  private initialized = false;
  private readonly engine = new EngineManager();
  private readonly runtime: RuntimeManager;
  private readonly browser: BrowserController;
  private readonly legacySceneOwner: 'vm' | 'proxy';
  private readonly stores = {} as Record<'vm' | 'proxy', SceneStore>;
  private readonly sceneControllers = {} as Record<'vm' | 'proxy', SceneController>;
  private get store() {
    return this.stores[this.mode];
  }
  private get scenes() {
    return this.sceneControllers[this.mode];
  }
  private sceneQuery: { offset?: number; limit?: number; search?: string } = {};
  private sceneQueryRequestId = 0;
  private sceneRequestId = 0;
  private sentScenePage?: string;
  private sentSceneDetail?: string;
  private sceneTimer?: ReturnType<typeof setTimeout>;
  private vmEpoch = 0;
  private panel?: vscode.WebviewPanel;
  private sceneFailure?: { message: string; migrationRequired: boolean };
  private initialization?: Promise<void>;
  private connectionDevices: string[] = [];
  private preferredPort?: number;
  private readonly projectSettings: ProjectSettings;
  private readonly configuredPort?: number;
  private readonly targetRules: Record<'vm' | 'proxy', Rule[]> = { vm: [], proxy: [] };
  private get rules() {
    return this.targetRules[this.mode];
  }
  private pending = new Map<string, PendingBreakpoint>();
  private history: HistoryResult = { items: [], total: 0 };
  private selected?: HistoryEntry;
  private selectedSource: 'apis' | 'history' = 'history';
  private selectedApi?: { method: string; host: string; path: string };
  private apiDetailRevision = 0;
  private historyReloadRevision = 0;
  private sentSelected?: HistoryEntry;
  private sentPreview?: setup.SetupPreview;
  private apis: WorkbenchState['apis'] = [];
  private apiTotal = 0;
  private apiQuery: ApiCatalogQuery = { limit: 30, offset: 0 };
  private query: HistoryQuery = { limit: 30, offset: 0 };
  private proxyActive = false;
  private engineEpoch = 0;
  private engineConnected = false;
  private lan = false;
  private connectionHost = '127.0.0.1';
  private addresses = devices.discoverConnectionAddresses();
  private discovered: devices.Device[] = [];
  private logs: string[] = [];
  private busy = 0;
  private lastError?: string;
  private readonly targetErrors: Partial<Record<'vm' | 'proxy', string>> = {};
  private get ruleSyncError() {
    return this.targetErrors[this.mode];
  }
  private set ruleSyncError(value: string | undefined) {
    this.targetErrors[this.mode] = value;
  }
  private projectNotice?: string;
  private inspection?: setup.FlutterInspection;
  private preview?: setup.SetupPreview;
  private disposed = false;
  private messageQueue: Promise<void> = Promise.resolve();
  private historyTimer?: ReturnType<typeof setTimeout>;
  private eventTimer?: ReturnType<typeof setTimeout>;
  private ruleRevision = 0;
  private ownedReverses: Array<{ serial: string; port: number }> = [];
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly folder: vscode.WorkspaceFolder,
    private readonly onChange: () => void,
    private readonly project: ProjectBinding,
    private readonly storage: string,
    private readonly extensionVersion: string | undefined,
  ) {
    this.projectSettings = { ...project.config.settings };
    this.configuredPort = project.config.connection.configuredPort;
    this.mode = project.config.connection.mode;
    const historySettings = {
      retentionDays: this.config().get<number>('retentionDays', 7),
      maxRecords: this.config().get<number>('maxRecords', 10000),
      maxBodyBytes: this.config().get<number>('maxBodyBytes', 1048576),
    };
    this.browser = new BrowserController({
      project: { projectId: project.projectId, workspacePath: folder.uri.fsPath },
      rulesDirectory: project.rulesDirectory,
      storage,
      resources: join(context.extensionPath, 'resources/browser'),
      workerPath: join(context.extensionPath, 'dist/browser-worker.cjs'),
      wsHistorySettings: historySettings,
    });
    this.browser.on('changed', () => this.push());
    this.browser.on('log', (message) => this.log(message));
    let owner = this.mode;
    try {
      const saved = JSON.parse(readFileSync(join(storage, 'runtime-legacy-owner.json'), 'utf8'));
      if (saved.version !== 1 || !['vm', 'proxy'].includes(saved.mode))
        throw new Error('运行目标激活归属记录无效');
      owner = saved.mode;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    this.legacySceneOwner = owner;
    for (const mode of ['vm', 'proxy'] as const)
      this.stores[mode] = new SceneStore(
        project.rulesDirectory,
        mode === this.legacySceneOwner ? storage : join(storage, 'targets', mode),
      );
    this.vm = new VmSession(
      this.storage,
      historySettings,
      join(this.context.extensionPath, 'resources', 'vm', 'interceptor.dart.txt'),
    );
    this.ui = new VmUiController(this.vm.client, {
      templatePath: join(context.extensionPath, 'resources', 'vm', 'ui.dart.txt'),
    });
    this.automation = new AutomationController(
      new AutomationRuntime({
        root: join(this.context.globalStorageUri.fsPath, 'automation'),
        resources: join(context.extensionPath, 'resources', 'automation'),
      }),
      {
        vmExecute: (tool, args) => this.ui.execute(tool, args),
        vmInvalidate: () => this.ui.invalidate(),
        vmConnected: () => this.vm.state.status === 'connected',
        vmIdentity: () => ({
          generation: String(this.vmEpoch),
          deviceId: this.connectedVmDevice(),
        }),
        vmProcessId: async () => (await this.vm.client.call<{ pid?: number }>('getVM')).pid,
        projectSessionId: () => this.mcpSessionId,
        changed: () => this.push(),
      },
    );
    this.workflows = new WorkflowController(
      {
        read: async (sceneId, actionId) =>
          (this.workflowLaunch?.store ?? this.store).prepareSnapshot(
            sceneId && actionId ? [{ sceneId, actionId }] : [],
            this.sceneControllers.vm.activeSceneId,
          ),
        list: async (sceneId) => {
          const detail = this.store.getScene(sceneId);
          return {
            ok: true,
            sceneId,
            sceneName: detail.name,
            id: sceneId,
            name: detail.name,
            file: detail.file,
            directory: detail.directory,
            targets: detail.targets,
            actions: detail.actions,
            health: detail.health,
            errors: detail.errors,
            mockSceneId: this.sceneControllers.vm.activeSceneId,
            ...this.workflows.snapshot,
          };
        },
      },
      {
        mockSceneId: () => this.sceneControllers.vm.activeSceneId,
        preflight: (compiled) => {
          if (
            compiled.steps.some(
              (step) => (step.args.selector as { source?: string } | undefined)?.source === 'web',
            )
          )
            throw new McpToolError(
              'TARGET_REQUIRED',
              'Web 场景操作需要明确托管浏览器 Page，不能使用 Flutter VM 或设备输入。',
            );
        },
        acquire: async (owner) => {
          const launch = this.workflowLaunch;
          if (
            this.workflowLaunch &&
            (this.workflowLaunch.key !== this.executionKey() || this.workflowLaunch.signal?.aborted)
          )
            throw new McpToolError('SESSION_INVALIDATED', '流程预检期间会话已取消或变更，未执行 UI。');
          if (this.testEnvironments.size)
            throw new McpToolError(
              'TEST_CLEANUP_REQUIRED',
              '上次测试环境尚未恢复，请先在业务测试中恢复环境。',
            );
          if (this.workflowOwner && this.workflowOwner !== owner)
            throw new McpToolError('WORKFLOW_BUSY', '已有流程或测试正在运行。');
          this.workflowOwner = owner;
          try {
            await this.automation.acquireWorkflow(owner);
            if (launch && (launch.key !== this.executionKey() || launch.signal?.aborted)) {
              await this.automation.releaseWorkflow(owner);
              throw new McpToolError('SESSION_INVALIDATED', '获取设备锁期间目标已变更或取消，未执行 UI。');
            }
          } catch (error) {
            if (this.workflowOwner === owner) this.workflowOwner = undefined;
            throw error;
          }
        },
        execute: (owner, tool, args, signal) => this.automation.executeWorkflow(owner, tool, args, signal),
        release: async (owner) => {
          await this.automation.releaseWorkflow(owner);
          if (this.workflowOwner === owner) this.workflowOwner = undefined;
        },
        changed: () => this.push(),
      },
    );
    for (const mode of ['vm', 'proxy'] as const)
      this.sceneControllers[mode] = new SceneController(this.stores[mode], {
        snapshot: () => ({
          targetKey: runtimeGenerationKey(this.runtimeTarget(mode)),
          key:
            mode === 'vm'
              ? `vm:${this.vmEpoch}:${this.vm.state.status}:${this.vm.state.isolates}`
              : `proxy:${this.engineEpoch}:${this.engine.state.status}:${this.proxyActive}`,
          mode,
          connected:
            mode === 'vm'
              ? this.vm.state.status === 'connected'
              : this.engine.state.status === 'running' && this.proxyActive,
          proxyRulesUnreachable:
            mode === 'proxy' && this.proxyActive && this.engine.state.status !== 'running',
          httpApplied:
            mode === 'vm'
              ? this.vm.state.mockEnabled && this.vm.state.instances > 0
              : this.proxyActive && !this.targetErrors[mode],
          wsApplied:
            mode === 'vm' &&
            this.vm.websocket.state.mockEnabled &&
            this.vm.websocket.state.connections.some(
              (connection) =>
                connection.status === 'open' &&
                connection.capture === 'attached' &&
                this.vm.websocket.state.rules.some(
                  (rule) =>
                    rule.enabled &&
                    (rule.match.connectionId === connection.id ||
                      (!!connection.url && !!rule.match.url && wsUrlMatches(rule.match.url, connection.url))),
                ),
            ),
          httpError: this.targetErrors[mode],
          wsError:
            mode === 'vm'
              ? (this.vm.websocket.state.ruleSyncError ?? this.vm.websocket.state.error)
              : undefined,
        }),
        disable: async (domain) => {
          const target = this.runtimeTarget(mode);
          if (domain === 'http') {
            if (mode === 'vm') await this.vm.setMockEnabled(false);
            if (mode === 'proxy' && this.engine.state.status === 'running') {
              try {
                await this.engine.rpc('rules.sync', { version: 1, rules: [], revision: ++this.ruleRevision });
              } catch (error) {
                this.assertRuntimeCurrent(target);
                this.targetErrors.proxy = `代理规则未能安全清除，引擎已停止：${messageOf(error)}`;
                await this.engine.stop();
                throw error;
              }
            } else if (mode === 'proxy' && this.proxyActive) await this.engine.stop();
          } else if (mode === 'vm') await this.vm.websocket.setMockEnabled(false);
        },
        project: async (http, ws) => {
          const target = this.runtimeTarget(mode);
          if (http.some((rule) => rule.enabled && rule.dynamic)) {
            this.targetRules[mode] = [];
            throw new Error('动态 HTTP Mock 仅支持托管浏览器。');
          }
          this.targetRules[mode] = http.filter((rule) => !rule.dynamic);
          this.targetErrors[mode] = undefined;
          if (mode === 'vm') {
            await this.vm.updateRules(http);
            this.assertRuntimeCurrent(target);
            await this.vm.websocket.updateRules(ws);
          }
        },
        enable: async (domain) => {
          const target = this.runtimeTarget(mode);
          if (domain === 'http') {
            if (mode === 'vm') {
              await this.vm.setCaptureEnabled(true);
              this.assertRuntimeCurrent(target);
              await this.vm.setMockEnabled(true);
            } else await this.syncRules();
          } else if (mode === 'vm') {
            await this.vm.websocket.setCaptureEnabled(true);
            this.assertRuntimeCurrent(target);
            await this.vm.websocket.setMockEnabled(true);
          }
        },
        capture: async (domain, enabled) => {
          const target = this.runtimeTarget(mode);
          if (mode === 'proxy') {
            if (domain !== 'http') throw new McpToolError('TARGET_UNSUPPORTED', 'HTTP 代理不支持 WS 采集。');
            this.requireEngine();
            await this.engine.rpc(enabled ? 'proxy.start' : 'proxy.stop', {});
            this.assertRuntimeCurrent(target);
            await this.health();
          } else if (domain === 'http') await this.vm.setCaptureEnabled(enabled);
          else await this.vm.websocket.setCaptureEnabled(enabled);
        },
        stopUnreachableProxy: () => this.engine.stop(),
        changed: () => this.push(),
      });
    this.testStore = new TestStore(project.rulesDirectory);
    this.testObserver = new TestNetworkObserver({
      clock: () => readVmClock(this.vm.client),
      subscribe: (callbacks) => {
        const http = (entry: HistoryEntry) => callbacks.http(entry);
        const ws = (entry: WsMessage) => callbacks.ws(entry);
        const loss = () => callbacks.loss();
        this.vm.on('observation.http', http);
        this.vm.on('observation.loss', loss);
        this.vm.websocket.on('observation.ws', ws);
        this.vm.websocket.on('observation.loss', loss);
        return () => {
          this.vm.off('observation.http', http);
          this.vm.off('observation.loss', loss);
          this.vm.websocket.off('observation.ws', ws);
          this.vm.websocket.off('observation.loss', loss);
        };
      },
      connections: () => this.vm.websocket.store.connections(),
    });
    this.tests = new TestController(this.testStore, {
      connectedFlutter: true,
      mockSceneId: () => this.sceneControllers.vm.active?.id ?? null,
      acquire: async (owner) => {
        const launch = this.testLaunch;
        if (
          this.testLaunch &&
          (this.testLaunch.key !== this.executionKey() || this.testLaunch.signal?.aborted)
        )
          throw new McpToolError('SESSION_INVALIDATED', '测试预检期间会话已取消或变更，未执行 UI。');
        if (this.workflowOwner && this.workflowOwner !== owner)
          throw new McpToolError('WORKFLOW_BUSY', '已有流程或测试正在运行。');
        this.workflowOwner = owner;
        try {
          await this.automation.acquireWorkflow(owner);
          if (launch && (launch.key !== this.executionKey() || launch.signal?.aborted)) {
            await this.automation.releaseWorkflow(owner);
            throw new McpToolError('SESSION_INVALIDATED', '获取设备锁期间目标已变更或取消，未执行 UI。');
          }
        } catch (error) {
          if (this.workflowOwner === owner) this.workflowOwner = undefined;
          throw error;
        }
      },
      execute: (owner, tool, args, signal) => this.automation.executeWorkflow(owner, tool, args, signal),
      release: async (owner) => {
        await this.automation.releaseWorkflow(owner);
        if (this.workflowOwner === owner) this.workflowOwner = undefined;
      },
      changed: () => this.push(),
      loadScenes: async (test, resolveMock) => {
        if (!test) throw new Error('测试快照需要明确操作引用');
        return (this.testLaunch?.store ?? this.store).prepareSnapshot(
          testActionReferences(test),
          null,
          test.mode === 'real_api'
            ? undefined
            : (actions) => resolveMock?.(actions) ?? this.sceneControllers.vm.activeSceneId,
        );
      },
      prepare: async (runId, sceneId, mock, requirements, snapshot) => {
        if (this.realBatchId) {
          if (!requirements.realApi) throw new TestError('INVALID_TEST', '真实请求批次禁止加载 Mock。');
          const batch = this.testEnvironments.get(this.realBatchId)!;
          this.assertRuntimeCurrent(batch.target);
          batch.needsWs = requirements.ws;
          return;
        }
        await this.prepareTest(runId, sceneId, mock, requirements, snapshot);
      },
      ready: (runId, signal) => this.prepareTestReady(this.realBatchId ?? runId, signal),
      cleanup: async (runId) => {
        if (this.realBatchId) this.testObserver.close();
        else await this.cleanupTest(runId);
      },
      baseline: () => this.testObserver.baseline(),
      http: (baseline) => this.testObserver.http(baseline),
      ws: (baseline) => this.testObserver.ws(baseline),
      supportsWsOutboundSelector: true,
      injectWs: async (url, text, signal, _key, pattern, baseline) => {
        const target = this.runtimeTarget('vm');
        const connectionId = await this.resolveTestSocket(url, signal, pattern, baseline);
        this.assertRuntimeCurrent(target);
        await this.vm.websocket.push(connectionId, text, signal);
        this.assertRuntimeCurrent(target);
        return { connectionId };
      },
      clock: () => readVmClock(this.vm.client),
    });
    const testStore = this.testStore;
    for (const mode of ['vm', 'proxy'] as const) {
      const scenes = this.sceneControllers[mode];
      this.networks[mode] = new McpNetworkController({
        scenesPath: this.store.file,
        get testsPath() {
          return testStore.file;
        },
        listScenes: (query) => scenes.summary(query),
        activateScene: (id) => scenes.activate(id),
        reloadScenes: () => scenes.reload(),
        status: () => ({
          target: this.runtimeTarget(mode),
          ...(mode === 'proxy'
            ? {
                proxy: {
                  ...this.engine.state,
                  address: this.engine.state.proxyPort
                    ? `http://${this.connectionHost}:${this.engine.state.proxyPort}`
                    : undefined,
                  web: this.project.config.web,
                  attribution: 'listener_only_no_page_identity',
                },
              }
            : {}),
          vmConnected: this.vm.state.status === 'connected',
          scene: { activeSceneId: scenes.activeSceneId, runtime: scenes.runtime },
          http: {
            captureEnabled: mode === 'proxy' ? this.proxyActive : !!this.vm.state.captureEnabled,
            mockEnabled:
              mode === 'proxy' ? scenes.runtime.http.status === 'applied' : this.vm.state.mockEnabled,
            runtimeApplied: scenes.runtime.http.status === 'applied',
            rules: this.targetRules[mode].length,
            syncError: this.targetErrors[mode],
            ...(mode === 'vm'
              ? {
                  attachedDioInstances: this.vm.state.instances,
                  coverage: 'existing_dio_instances',
                  coverageMessage:
                    '仅覆盖已接入的 Dio 实例。惰性创建客户端的首请求可能早于扫描；自动操作前应在 App 启动阶段创建所需客户端，再 reload_rules 同步，并以本轮请求验证命中。',
                  warnings: this.vm.state.warnings,
                }
              : {}),
          },
          ws:
            mode === 'proxy'
              ? {
                  supported: false,
                  captureEnabled: false,
                  mockEnabled: false,
                  runtimeApplied: false,
                  rules: 0,
                  reason: 'HTTP 代理不支持 WS。',
                }
              : {
                  captureEnabled: this.vm.websocket.state.captureEnabled,
                  mockEnabled: this.vm.websocket.state.mockEnabled,
                  history: { local: true, omitted: this.vm.websocket.state.omitted },
                  runtimeApplied: scenes.runtime.ws.status === 'applied',
                  rules: this.vm.websocket.state.rules.length,
                  syncError: this.vm.websocket.state.ruleSyncError,
                },
        }),
        listHttp: (query) =>
          this.historyCall<HistoryResult>('history.list', query as Record<string, unknown>, mode),
        getHttp: (id) => this.historyCall<HistoryEntry>('history.get', { id }, mode),
        clearHttp: () => this.historyCall('history.clear', {}, mode),
        clearWs: () => {
          if (mode !== 'vm')
            throw new McpToolError('TARGET_UNSUPPORTED', 'HTTP 代理目标不支持 WS 历史清理。');
          return this.vm.websocket.store.clear();
        },
        connections: (query) => this.vm.websocket.store.connections(undefined, query.limit, query.offset),
        messages: (query) => this.vm.websocket.store.list(query),
        getWsMessage: (id) => this.vm.websocket.store.get(id),
        setCapture: (domain, enabled) => scenes.setCapture(domain, enabled),
        injectWs: (connectionId, text, signal) => this.vm.websocket.push(connectionId, text, signal),
        sendWs: (connectionId, text, signal) => this.vm.websocket.send(connectionId, text, signal),
      });
    }
    this.vm.client.on('disconnected', () => {
      this.vmEpoch++;
      this.ui.invalidate();
      this.cancelCurrentWorkflow();
      this.mcpState.ui = { supported: false, reason: 'VM 已断开，请连接后重新探测' };
    });
    this.vmAuto = new VmAutoConnector({
      status: () => this.vm.state.status,
      connect: async (url) => {
        await this.vm.connect(url, this.targetRules.vm);
        await this.reloadHistory().catch((error) => this.report(error));
      },
      disconnect: () => this.vm.disconnect(),
    });
    this.mcpLifecycle = new McpLifecycleController({
      target: () => {
        const id = this.vmAuto.snapshot.connectedSessionId;
        const candidate = vmDiscovery
          ?.snapshot()
          .candidates.find((item) => item.id === id && item.workspaceId === this.folder.uri.toString());
        const url = candidate && vmDiscovery?.address(candidate.id);
        return candidate && url && this.vmAuto.owns(candidate.id, url)
          ? { debugSessionId: candidate.id }
          : undefined;
      },
      connected: () => this.vm.state.status === 'connected',
      rpc: this.vm.client,
      control: async (target, action) => {
        if (!vmDiscovery) throw new Error('IDE 调试发现已关闭');
        await vmDiscovery.control(target.debugSessionId, action);
      },
      invalidateUi: () => {
        this.ui.invalidate();
        this.mcpState.ui = { supported: false, reason: '热更新后请重新探测并读取界面' };
      },
      refresh: (signal) => this.vm.refreshAfterLifecycle(signal),
      networkStatus: () => this.networks.vm.status(),
    });
    this.mcpAppLaunch = new McpAppLaunchController({
      workspace: this.folder.uri.fsPath,
      configurations: () =>
        vscode.workspace.getConfiguration('launch', this.folder.uri).get('configurations', []),
      state: () => ({
        mode: this.mode,
        connected: this.vm.state.status === 'connected',
        connectedSessionId: this.vmAuto.snapshot.connectedSessionId,
        sessions: vmDiscovery?.debugSessions(this.folder.uri.toString()) ?? [],
        candidates: this.vmAuto.snapshot.candidates,
      }),
      assertMutable: () => this.ensureEnvironmentMutable(),
      lifecycleBusy: () => this.mcpLifecycle.status().busy,
      changed: () => this.push(),
      start: async (name, deviceId) => {
        const configuration = appLaunchConfiguration(
          vscode.workspace.getConfiguration('launch', this.folder.uri).get('configurations', []),
          this.folder.uri.fsPath,
          name,
          deviceId,
        );
        return vscode.debug.startDebugging(this.folder, configuration as vscode.DebugConfiguration);
      },
      subscribeSessions: (listener) =>
        vmDiscovery?.subscribeDebugSessions((event) => {
          if (event.workspaceId === this.folder.uri.toString()) listener(event);
        }) ?? { dispose() {} },
      connect: async (id) => {
        if (this.vm.state.status === 'disconnected') await this.vmAuto.select(id);
      },
      networkStatus: () => this.networks.vm.status(),
    });
    this.projectLaunch = new ProjectLaunchController({
      workspace: this.folder.uri.fsPath,
      file: this.project.launchFile,
      assertMutable: () => this.ensureEnvironmentMutable(),
      webNodePath: () => vscode.workspace.getConfiguration('flutterPilot').get<string>('webNodePath'),
      assertMockReady: () => {
        const error = this.sceneFailure?.message ?? this.stores.proxy.error;
        if (error) throw new Error(`无法启动 HTTP Mock：${error}`);
      },
      startWebMock: (profile) => this.startBrowserMock(profile.url, profile.mockSceneId!),
      assertFlutterLaunchable: (name, deviceId) => this.mcpAppLaunch.checkLaunch(name, deviceId),
      flutterConfigurations: () => this.mcpAppLaunch.status().configurations,
      flutterConfiguration: (name, deviceId) =>
        appLaunchConfiguration(
          vscode.workspace.getConfiguration('launch', this.folder.uri).get('configurations', []),
          this.folder.uri.fsPath,
          name,
          deviceId,
        ),
      confirmRestart: async ({ port, host, pid, name, profileId }) => {
        const address = host === '::1' ? `[::1]:${port}` : `${host}:${port}`;
        const action = '结束进程并重新启动';
        return (
          (await vscode.window.showWarningMessage(
            `结束监听 ${address} 的 ${name}（PID ${pid}）并重新启动 ${profileId}？`,
            { modal: true },
            action,
          )) === action
        );
      },
      flutterSessions: () =>
        (vmDiscovery?.debugSessions(this.folder.uri.toString()) ?? []).map((session) => ({
          id: session.id,
          configurationName: session.configurationName,
        })),
      startFlutter: (configurationName, deviceId) =>
        this.mcpAppLaunch.execute(configurationName, 30000, undefined, () => !this.disposed, deviceId),
      stopFlutter: async (configurationName) => {
        const session = vscode.debug.activeDebugSession;
        if (!session || session.configuration.name !== configurationName)
          throw new Error('当前活动调试会话与启动项不一致，请在该 Flutter 调试面板中手动停止');
        await vscode.debug.stopDebugging(session);
      },
    });
    this.projectLaunch.on('changed', () => this.push());
    this.projectLaunch.on('log', (message) => this.log(message));
    this.vmAuto.on('change', () => this.push());
    this.vm.on('change', () => {
      this.vmAuto.connectionChanged();
      if (this.vm.state.status !== 'connected' && this.tests.snapshot.activeRunId)
        this.tests.failActive(new TestError('SESSION_INVALIDATED', 'Flutter VM 已断开，测试停止。'));
      this.sceneControllers.vm.expireTemporary(
        this.vm.websocket.state.connections
          .filter((connection) => connection.status === 'open')
          .map((connection) => connection.id),
      );
      this.scheduleSceneRestore();
      this.push();
    });
    this.vm.on('history', () => {
      if (this.mode === 'vm' && this.panel && !this.historyTimer)
        this.historyTimer = setTimeout(() => {
          this.historyTimer = undefined;
          void this.reloadHistory().catch((error) => this.report(error));
        }, 300);
    });
    this.runtime = new RuntimeManager(
      context.globalStorageUri.fsPath,
      join(context.extensionPath, 'resources', 'engine-manifest.json'),
    );
    this.runtime.on('progress', (text: string) => {
      this.log(text);
    });
    this.engine.on('log', (text: string) => this.log(text));
    this.engine.on('status', (state) => {
      if (this.engineConnected && state.status !== 'running') ++this.engineEpoch;
      this.engineConnected = state.status === 'running';
      this.proxyActive = state.proxyActive;
      if (state.status !== 'running') this.pending.clear();
      this.scheduleSceneRestore();
      if (state.error) this.lastError = state.error;
      this.push();
    });
    this.engine.on('event', (event: { event: string; data: unknown }) => this.onEvent(event));
  }
  get recording() {
    return this.proxyActive || this.vm.state.status === 'connected';
  }
  get hasPanel() {
    return !!this.panel;
  }
  get workspaceUri() {
    return this.folder.uri;
  }
  get summary() {
    if (this.mode === 'vm')
      return `${this.folder.name} · VM ${this.vm.state.endpoint ?? '未连接'}${this.proxyActive ? ' · 代理仍在运行' : ''}`;
    return `${this.folder.name} · ${this.connectionHost}:${this.engine.state.proxyPort ?? 8080}`;
  }
  private quick?: QuickState;
  private realBatchId?: string;
  private quickFile?: string;
  private quickPlans?: QuickPlans;
  private quickScope?: NonNullable<WorkbenchState['tests']>['plan'];
  private async runRealBusiness(expectedRevision?: string) {
    const id = randomUUID(),
      startedAt = Date.now(),
      key = this.executionKey();
    const root = this.project.directory;
    const rows: QuickRow[] = [];
    let excluded: string[] = [];
    let error: string | undefined;
    const progress = (message: string) => {
      this.quick = {
        mode: 'business',
        running: true,
        startedAt,
        message,
        timeline: rows.map(({ suite, cases, stage }) => ({ suite, cases, stage })),
      };
      this.push();
    };
    this.quickFile = undefined;
    progress('Real API · 预检用例和已连接的 App');
    try {
      const project = await readQuickProject(root);
      const raw = await readProjectText(root, 'quick-test.json', 65536);
      if (expectedRevision && expectedRevision !== quickRevision(raw, project.config.suites))
        throw new TestError('EDIT_CONFLICT', '业务套件或选择已改变，请刷新后再运行。');
      const groups = quickGroups(
        raw,
        project.config.suites.map((s) => s.id),
      );
      const timeline = quickTimeline(project, groups, 'business');
      const plan = this.quickPlans?.business;
      if (!plan || JSON.stringify(timeline) !== JSON.stringify(plan.timeline))
        throw new TestError('EDIT_CONFLICT', '业务套件已改变，请刷新后再运行。');
      for (const row of timeline) rows.push({ ...row, status: 'skipped', details: [] });
      const byId = new Map(project.tests.tests.map((test) => [test.id, test]));
      const cases = rows.flatMap((row) =>
        row.cases.map((item) => ({ row, item, test: byId.get(item.testId)! })),
      );
      const selected = new Set(cases.map(({ test }) => test.id));
      excluded = [...byId.keys()].filter((testId) => !selected.has(testId));
      const scenes = freezeSceneActions(
        await this.store.prepareSnapshot(
          [...selected].flatMap((testId) => testActionReferences(byId.get(testId)!)),
          null,
        ),
      );
      const queue = [];
      for (const { test, item, row } of cases)
        queue.push({ item, row, test, start: await this.tests.prepareRealCase(test, scenes) });
      const checkTarget = () => {
        if (this.disposed || this.executionKey() !== key)
          throw new TestError('SESSION_INVALIDATED', '测试会话发生变化，已停止后续用例。');
      };
      checkTarget();
      this.ensureEnvironmentMutable();
      this.realBatchId = id;
      try {
        // One empty rule set for the entire batch, including all human waits.
        const required = cases.map(({ test }) => testNetworkRequirements(test));
        await this.prepareTest(
          id,
          undefined,
          undefined,
          {
            realApi: true,
            http: required.some((item) => item.http),
            ws: required.some((item) => item.ws),
          },
          scenes,
        );
        for (const { item, row, test, start } of queue) {
          checkTarget();
          const { runId } = start();
          this.testRunId = runId;
          item.status = 'running';
          item.startedAt = Date.now();
          progress('Real API · ' + test.name);
          await this.tests.waitForIdle();
          const run = this.tests.get(runId).run;
          item.status = run.status;
          item.durationMs = run.durationMs;
          item.reason = run.failure?.message;
          row.status = run.status;
          row.details!.push(
            summarizeDebugCaseForHtml({
              occurrence: runId,
              testId: test.id,
              suiteId: row.suite,
              status: run.status,
              run,
            }),
          );
          if (run.status !== 'passed') break;
        }
      } finally {
        try {
          await this.cleanupTest(id);
        } finally {
          this.realBatchId = undefined;
        }
      }
    } catch (reason) {
      error =
        reason instanceof TestError || reason instanceof McpToolError
          ? reason.message
          : '测试准备或恢复失败，请检查套件和当前连接。';
    }
    for (const row of rows)
      for (const item of row.cases)
        if (item.status === 'pending') {
          item.status = 'skipped';
          item.reason = error ?? '前序用例未通过，已停止。';
        }
    if (error && rows.length) {
      rows[rows.length - 1].status = 'error';
      rows[rows.length - 1].reason = error;
    }
    const passed =
      !error && rows.length > 0 && rows.every((row) => row.cases.every((item) => item.status === 'passed'));
    const durationMs = Date.now() - startedAt;
    const message = 'Real API · ' + (error ?? (passed ? '全部通过' : '测试停止，请查看报告'));
    try {
      const file = await safePath(root, 'reports/quick-' + id + '/report.html', true);
      await writeFile(file, renderQuickReport(rows, excluded, message, 'business', durationMs, startedAt), {
        flag: 'wx',
        mode: 0o600,
      });
      this.quickFile = file;
    } finally {
      this.quick = {
        ...this.quick,
        mode: 'business',
        message,
        startedAt,
        durationMs,
        running: false,
        report: !!this.quickFile,
        passed,
      };
      this.push();
    }
    if (!this.disposed) await vscode.env.openExternal(vscode.Uri.file(this.quickFile));
  }
  async quickTest(reportOnly: boolean, requestedMode?: unknown, expectedRevision?: string) {
    if (!vscode.workspace.isTrusted || vscode.env.remoteName || this.disposed || !this.quick)
      throw new Error('请打开已接入测试的受信任本机项目。');
    if (reportOnly) {
      if (this.quickFile) await vscode.env.openExternal(vscode.Uri.file(this.quickFile));
      return;
    }
    if (this.savingBusiness) throw Error('正在保存业务测试选择，请稍后再运行。');
    if (this.quick.running) return;
    this.ensureEnvironmentMutable();
    const mode = quickMode(requestedMode);
    const network = this.quickPlans?.[mode]?.network;
    if (network === 'mixed') throw Error('请分开运行真实请求和 Mock 套件。');
    if (network === 'real_api') {
      if (mode !== 'business' || this.mode !== 'vm' || this.vm.state.status !== 'connected')
        throw Error('请选择业务测试并连接已启动的 Flutter App。');
      return this.runRealBusiness(expectedRevision);
    }
    if (this.vm.state.status === 'connected')
      throw new Error('独立测试需要单独启动 App，请先断开当前项目 VM。');
    this.quick = { mode, running: true, message: '准备测试环境…' };
    this.quickFile = undefined;
    this.push();
    try {
      const node = await detectNodeRuntime(this.mcpState.nodePath);
      if (!node) throw new Error('找不到运行独立测试所需的 Node.js。');
      const workspace = this.folder.uri.fsPath;
      const id = randomUUID();
      const dir = join(workspace, '.flutter-pilot', 'reports', `quick-${id}`);
      const child = await launchDebugProcess(
        { workspace, node, entry: join(this.context.extensionPath, 'dist', 'pilot-debug.mjs') },
        [
          'quick',
          '--batch-id',
          id,
          '--mode',
          mode,
          ...(expectedRevision ? ['--quick-revision', expectedRevision] : []),
        ],
      );
      let previous = '';
      while (!this.disposed) {
        const exited = child.exitCode !== null || child.signalCode !== null;
        const raw = await readFile(join(dir, 'progress.json'), 'utf8').catch(() => undefined);
        if (raw && raw !== previous) {
          previous = raw;
          const state = JSON.parse(raw);
          if (state.done) {
            this.quickFile = join(dir, 'report.html');
            this.quick = {
              mode,
              running: false,
              message: state.message,
              timeline: state.timeline,
              startedAt: state.startedAt,
              durationMs: state.durationMs,
              passed: state.passed,
              report: true,
            };
            this.push();
            await vscode.env.openExternal(vscode.Uri.file(this.quickFile));
            return;
          }
          this.quick = {
            mode,
            running: true,
            message: state.message,
            timeline: state.timeline,
            startedAt: state.startedAt,
          };
          this.push();
        }
        if (exited) throw new Error('未收到测试终态，请检查报告目录，不要重复运行。');
        await wait(750);
      }
    } finally {
      if (this.quick.running) {
        this.quick = { mode, running: false, message: '未确认测试结果，请检查运行状态。', passed: false };
        this.push();
      }
    }
  }
  launcherState() {
    return launcherSessionFrom({
      loginRunId: this.tests.loginRunId,
      busy: this.busy > 0,
      folder: this.folder.uri.fsPath,
      name: this.folder.name,
      recording: this.recording,
      mode: this.mode,
      connection: this.connectionLabel(),
      quick: this.quick && { ...this.quick, plans: this.quickPlans },
      sceneFailure:
        this.sceneFailure ??
        (this.store.error ? { message: this.store.error, migrationRequired: false } : undefined),
      launch: this.projectLaunch.snapshot(),
    });
  }
  private connectionLabel() {
    const vm =
      this.vm.state.status === 'connected'
        ? 'VM 已连接'
        : this.vm.state.status === 'connecting'
          ? 'VM 连接中'
          : 'VM 未连接';
    if (this.mode === 'vm') return this.proxyActive ? `${vm} · 代理仍在采集` : vm;
    if (this.proxyActive) {
      const port = this.engine.state.proxyPort;
      return port ? `代理采集中 · ${this.connectionHost}:${port}` : '代理采集中';
    }
    return this.engine.state.status === 'running' ? '代理已就绪，未采集' : '代理未启动';
  }
  async launchStart(profileId: string) {
    await this.projectLaunch.start(profileId);
  }
  async launchRestart(profileId: string, conflictId: string) {
    await this.projectLaunch.restart(profileId, conflictId);
  }
  async launchStop() {
    await this.projectLaunch.stop();
  }
  async refreshProject() {
    if (this.busy || this.quick?.running) throw new Error('项目正在执行任务，请稍后刷新。');
    await this.handle({ action: 'project.reload' });
  }
  async launchReload() {
    await this.projectLaunch.reload();
  }
  private launchMockUrl() {
    const { mockUrl, status } = this.projectLaunch.snapshot();
    if (status !== 'running' || !mockUrl) throw new Error('普通浏览器 HTTP Mock 尚未启动。');
    return mockUrl;
  }
  async openLaunchMock() {
    await vscode.env.openExternal(vscode.Uri.parse(this.launchMockUrl()));
  }
  async copyLaunchMock() {
    await vscode.env.clipboard.writeText(this.launchMockUrl());
  }
  private async startBrowserMock(url: string, sceneId: string) {
    const store = this.stores.proxy;
    await store.reload();
    const document = await store.prepareSnapshot([], sceneId);
    const scene = document.scenes.find((item) => item.id === sceneId);
    if (!scene) throw new Error(`找不到普通浏览器 HTTP Mock 场景：${sceneId}`);
    if (scene.wsRules.some((rule) => rule.enabled)) throw new Error('普通浏览器 HTTP Mock 不支持 WS 规则。');
    if (this.disposed) throw new Error('项目会话已关闭。');
    const running = await startLocalMock({
      upstream: url,
      rules: scene.httpRules,
      onHit: (rule, status) => this.log(`普通浏览器 HTTP Mock · ${rule} → ${status}`),
      onFailure: (rule) => this.log(`普通浏览器 HTTP Mock · ${rule} 执行失败`),
    });
    this.log(`普通浏览器 HTTP Mock · ${sceneId} · ${running.url}`);
    return running;
  }
  async configureLocalBrowserMock() {
    if (this.localBrowserMockBusy) throw new Error('普通浏览器 HTTP Mock 正在配置，请稍后重试。');
    this.localBrowserMockBusy = true;
    try {
      await this.initialize();
      if (this.disposed) return;
      if (this.localBrowserMock) {
        const running = this.localBrowserMock;
        const action = await vscode.window.showQuickPick(
          [
            { label: '复制 Mock 地址', id: 'copy' },
            { label: '停止 Mock', id: 'stop' },
          ],
          { title: `普通浏览器 HTTP Mock · ${running.url}` },
        );
        if (action?.id === 'copy' && !this.disposed) await vscode.env.clipboard.writeText(running.url);
        if (action?.id === 'stop') {
          this.localBrowserMock = undefined;
          await running.stop();
          this.log('普通浏览器 HTTP Mock 已停止。');
        }
        return;
      }
      const launch = this.projectLaunch.snapshot();
      if (launch.mockUrl && launch.status === 'running') {
        const action = await vscode.window.showQuickPick(['复制 Mock 地址', '用默认浏览器打开'], {
          title: `项目启动 HTTP Mock · ${launch.mockUrl}`,
        });
        if (action === '复制 Mock 地址') await this.copyLaunchMock();
        if (action === '用默认浏览器打开') await this.openLaunchMock();
        return;
      }
      const selected = launch.profiles.find(
        (profile) =>
          profile.type === 'web' && profile.id === (launch.activeProfileId ?? launch.selectedProfileId),
      );
      const url = await vscode.window.showInputBox({
        title: '普通浏览器 HTTP Mock · 本地开发服务器地址',
        value: launch.url ?? (selected?.type === 'web' ? selected.url : this.project.config.web?.url),
        prompt: '先启动开发服务器。可填写页面路径，例如 http://127.0.0.1:3102/login。',
      });
      if (!url || this.disposed) return;
      const store = this.stores.proxy;
      await store.reload();
      const { scenes, total, error } = store.listScenes({ limit: 200 });
      if (error) throw new Error(error);
      for (let offset = scenes.length; offset < total; offset += 200) {
        scenes.push(...store.listScenes({ limit: 200, offset }).scenes);
      }
      const choices = scenes
        .filter((scene) => scene.health === 'valid' && scene.enabledHttpRuleCount > 0)
        .map((scene) => ({ label: scene.name, description: scene.id, id: scene.id }));
      if (!choices.length) throw new Error('当前工作区没有含启用 HTTP 规则的有效 Scene。');
      const choice = await vscode.window.showQuickPick(choices, { title: '选择普通浏览器 HTTP Mock 场景' });
      if (!choice || this.disposed) return;
      const running = await this.startBrowserMock(url.trim(), choice.id);
      if (this.disposed) {
        await running.stop();
        return;
      }
      this.localBrowserMock = running;
      void Promise.resolve(
        vscode.window.showInformationMessage(
          `普通浏览器 HTTP Mock 已启动：${running.url}`,
          '复制地址',
          '用默认浏览器打开',
        ),
      )
        .then(async (action) => {
          if (this.disposed || this.localBrowserMock !== running) return;
          if (action === '复制地址') await vscode.env.clipboard.writeText(running.url);
          if (action === '用默认浏览器打开') await vscode.env.openExternal(vscode.Uri.parse(running.url));
        })
        .catch((error) => this.log(messageOf(error)));
    } finally {
      this.localBrowserMockBusy = false;
    }
  }
  async openLaunchFile() {
    await vscode.window.showTextDocument(vscode.Uri.file(this.project.launchFile), { preview: false });
  }
  async reveal() {
    if (this.disposed) return;
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel('flutterPilot', 'Flutter Pilot', vscode.ViewColumn.One, {
      enableScripts: true,
      // Open settings in the renderer: its editor instance must not be serialized back over RPC.
      enableCommandUris: ['workbench.action.openSettings'],
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    });
    this.panel = panel;
    this.sentSelected = undefined;
    this.sentPreview = undefined;
    panel.webview.html = this.html();
    panel.onDidDispose(() => {
      if (this.panel !== panel) return;
      this.panel = undefined;
      this.pending.clear();
      void this.enqueue(async () => {
        if (this.engine.state.status === 'running')
          await this.engine.rpc('breakpoint.setInteractive', {
            enabled: this.mode === 'proxy' && !!this.panel,
          });
      }).catch((error) => this.report(error));
      this.onChange();
    });
    panel.webview.onDidReceiveMessage((message: unknown) => {
      if (this.panel !== panel || !message || typeof message !== 'object') return;
      const input = message as { action?: string; payload?: { enabled?: boolean; mode?: unknown } };
      if (input.action === 'mcp.enable' && input.payload?.enabled === false) {
        this.cancelCurrentWorkflow();
        ++this.mcpGeneration;
        this.ui.invalidate();
        this.mcpState.enabled = false;
      }
      if (input.action === 'automation.cancel') {
        if (this.workflowOwner) {
          this.cancelCurrentWorkflow();
          return;
        }
        this.automation.cancel();
        return;
      }
      if (input.action === 'scenes.actions.cancel') {
        try {
          const runId = (input.payload as { runId?: unknown } | undefined)?.runId;
          if (typeof runId === 'string') this.workflows.cancel(runId);
        } catch (error) {
          this.report(error);
        }
        return;
      }
      if (input.action === 'tests.quick' || input.action === 'tests.report') {
        void this.quickTest(input.action === 'tests.report', input.payload?.mode).catch((error) =>
          this.report(error),
        );
        return;
      }
      if (input.action === 'tests.cancel') {
        try {
          const runId = (input.payload as { runId?: unknown } | undefined)?.runId;
          if (typeof runId === 'string') this.tests.cancel(runId);
        } catch (error) {
          this.report(error);
        }
        return;
      }
      if (input.action === 'automation.inspect') {
        void this.automation
          .execute('get_automation_status', {})
          .then(() => this.push())
          .catch((error) => this.report(error));
        return;
      }
      void this.enqueue(() => this.handle(message as Record<string, unknown>)).catch((error) => {
        if (!(error instanceof LaunchPortOccupiedError)) this.report(error);
      });
    });
    this.push();
    try {
      await this.initialize();
      await this.enqueue(async () => {
        if (this.disposed || this.panel !== panel) return;
        if (this.mode === 'proxy' && this.engine.state.status === 'running') {
          await this.engine.rpc('breakpoint.setInteractive', { enabled: true });
        }
        await this.reloadHistory();
        this.push();
      });
    } catch (error) {
      this.report(error);
    }
  }
  private enqueue(operation: () => Promise<void>) {
    const next = this.messageQueue.then(async () => {
      if (!this.disposed) await operation();
    });
    this.messageQueue = next.catch(() => undefined);
    return next;
  }
  /** Describes a backend without preparing dependencies or opening a connection. */
  private runtimeTarget(mode: 'vm' | 'proxy'): RuntimeTarget {
    const runtimeId = `${this.mcpSessionId}:${mode}`;
    const epoch = mode === 'vm' ? this.vmEpoch : this.engineEpoch;
    const connected =
      !this.disposed &&
      (mode === 'vm' ? this.vm.state.status === 'connected' : this.engine.state.status === 'running');
    const previous = this.targetRegistry.list({ runtimeId })[0];
    if (!previous || this.targetEpochs.get(runtimeId) !== epoch || (connected && !previous.connected)) {
      this.targetEpochs.set(runtimeId, epoch);
      return this.targetRegistry.register({
        runtimeId,
        projectId: this.project.config.projectId,
        workspacePath: this.folder.uri.fsPath,
        kind: mode === 'vm' ? 'flutter' : 'proxy',
        connected,
        ...(mode === 'vm'
          ? { sessionId: this.mcpSessionId, executionScope: `flutter:${this.folder.uri.fsPath}` }
          : {}),
        capabilities: {
          'http.history': { supported: true },
          'http.capture': { supported: true },
          'http.mock': { supported: true },
          ...Object.fromEntries(
            [
              'ws.history',
              'ws.capture',
              'ws.mock',
              'ws.send',
              'ws.inject',
              'ui.actions',
              'ui.screenshot',
            ].map((name) => [
              name,
              mode === 'vm'
                ? { supported: true }
                : { supported: false, reason: 'HTTP 代理目标仅支持 HTTP；请明确选择 Flutter 目标。' },
            ]),
          ),
        },
      });
    }
    if (!connected) this.targetRegistry.invalidate(previous);
    const [target] = this.targetRegistry.list({ runtimeId });
    if (!target) throw new McpToolError('TARGET_NOT_FOUND', '运行目标已失效，请重新发现目标。');
    return target;
  }
  private assertRuntimeCurrent(target: RuntimeTarget) {
    const current = this.runtimeTarget(target.kind === 'flutter' ? 'vm' : 'proxy');
    if (current.generation !== target.generation || current.connected !== target.connected || this.disposed)
      throw new McpToolError('TARGET_STALE', '运行目标已换代或断开，旧操作已停止，不自动重放。');
  }
  private networkMode(args: Record<string, unknown>): 'vm' | 'proxy' {
    const targets = [this.runtimeTarget('vm'), this.runtimeTarget('proxy')];
    const selector = args.target as { runtimeId: string; generation: number } | undefined;
    if (selector) {
      const target = targets.find((target) => target.runtimeId === selector.runtimeId);
      if (!target) throw new McpToolError('TARGET_NOT_FOUND', '运行目标不属于此项目会话。');
      if (target.generation !== selector.generation)
        throw new McpToolError('TARGET_STALE', '运行目标代次已失效，请重新 list_sessions。');
      return target.kind === 'flutter' ? 'vm' : 'proxy';
    }
    const connected = targets.filter((target) => target.connected);
    if (connected.length > 1)
      throw new McpToolError(
        'TARGET_AMBIGUOUS',
        '项目有多个运行目标，请从 list_sessions.runtimeTargets 显式传入 target。',
      );
    return connected[0] ? (connected[0].kind === 'flutter' ? 'vm' : 'proxy') : this.mode;
  }
  private assertNetworkTarget(target: RuntimeTarget, tool: string, args: Record<string, unknown>) {
    const mode = target.kind === 'flutter' ? 'vm' : 'proxy';
    const current = this.runtimeTarget(mode);
    if (current.generation !== target.generation || this.disposed)
      throw new McpToolError('TARGET_STALE', '运行目标代次已失效，未重放操作，请重新发现目标。');
    if (
      !current.connected &&
      !['get_network_status', 'list_scenes', 'reload_rules', 'activate_scene', 'deactivate_scene'].includes(
        tool,
      )
    )
      throw new McpToolError('TARGET_DISCONNECTED', '运行目标已断开，请重新发现并连接目标。');
    if (
      mode === 'proxy' &&
      (tool.includes('_ws_') ||
        (tool === 'set_capture_enabled' && args.domain === 'ws') ||
        (tool === 'clear_network_history' && args.domain !== 'http'))
    )
      throw new McpToolError('TARGET_UNSUPPORTED', 'HTTP 代理不支持 WS，请明确选择 Flutter 目标。');
  }
  private httpAdapter(mode: 'vm' | 'proxy'): RuntimeHttpAdapter {
    const target = this.runtimeTarget(mode);
    return {
      target,
      status: () => ({
        target,
        connected: target.connected,
        captureEnabled: mode === 'vm' ? !!this.vm.state.captureEnabled : this.proxyActive,
        mockEnabled:
          mode === 'vm'
            ? this.vm.state.mockEnabled
            : this.sceneControllers.proxy.runtime.http.status === 'applied',
        applied: this.sceneControllers[mode].runtime.http.status === 'applied',
        error: this.targetErrors[mode],
      }),
      listHttp: (query) =>
        mode === 'vm'
          ? this.vm.store.list(query)
          : this.engine.rpc('history.list', query as Record<string, unknown>),
      getHttp: (id) => (mode === 'vm' ? this.vm.store.get(id) : this.engine.rpc('history.get', { id })),
      setCapture: (enabled) => this.sceneControllers[mode].setCapture('http', enabled),
    };
  }
  private config() {
    const base = vscode.workspace.getConfiguration('flutterPilot', this.folder.uri);
    return {
      get: <T>(key: string, fallback?: T): T => {
        if (Object.prototype.hasOwnProperty.call(this.projectSettings, key))
          return this.projectSettings[key as keyof ProjectSettings] as T;
        if (key === 'proxyPort' && this.configuredPort !== undefined) return this.configuredPort as T;
        return base.get<T>(key, fallback as T);
      },
    };
  }
  updateVmDiscovery() {
    if (this.disposed || !vmDiscovery) return;
    const snapshot = vmDiscovery.snapshot();
    this.vmAuto.setAvailability(
      snapshot.status === 'starting' ? 'waiting' : snapshot.status,
      snapshot.message,
    );
    this.vmAuto.setCandidates(
      snapshot.candidates
        .filter((candidate) => candidate.workspaceId === this.folder.uri.toString())
        .flatMap((candidate) => {
          const url = vmDiscovery?.address(candidate.id);
          return url ? [{ ...candidate, url }] : [];
        }),
    );
  }
  updateVmAutoConnect() {
    this.vmAuto.setMode(this.vm.state.status === 'connected' ? 'vm' : this.mode);
    this.vmAuto.setEnabled(this.initialized && this.config().get<boolean>('autoConnectVm', true));
  }
  private log(text: string) {
    const clean = String(text).slice(0, 4000);
    output.appendLine(clean);
    this.logs = [...this.logs.slice(-99), clean];
    if (!this.eventTimer)
      this.eventTimer = setTimeout(() => {
        this.eventTimer = undefined;
        this.push();
      }, 100);
  }
  report(error: unknown) {
    this.lastError = messageOf(error);
    this.log(this.lastError);
    this.push();
  }
  private push() {
    this.onChange();
    if (this.disposed || !this.panel) return;
    const activeWorkflow = this.workflows.snapshot.activeRunId;
    if (activeWorkflow) this.workflowRunId = activeWorkflow;
    const activeTest = this.tests.snapshot.activeRunId;
    if (activeTest) this.testRunId = activeTest;
    const state: WorkbenchState = {
      extensionVersion: this.extensionVersion,
      mode: this.mode,
      vm: { ...this.vm.state },
      vmDiscovery: this.vmAuto.snapshot,
      ws: {
        ...this.vm.websocket.state,
        rules: this.vm.websocket.state.rules.filter((r) => !!r.match.connectionId),
      },
      mcp: this.mcpState,
      automation: this.automation.snapshot,
      sceneActions: {
        ...(this.workflowRunId ? { run: this.workflows.get(this.workflowRunId).run } : {}),
        running: !!activeWorkflow,
        locked: !!this.workflowOwner,
        error: this.workflowError,
      },
      tests: {
        file: this.testStore.file,
        catalogue: this.testList,
        quick: this.quick && { ...this.quick, plans: this.quickPlans },
        plan: this.quickScope,
        ...(this.testRunId ? { run: this.tests.get(this.testRunId).run } : {}),
        running: !!activeTest,
        locked: !!this.workflowOwner,
        error: this.testError,
        cleanupPending: [...this.testEnvironments.keys()].filter(
          (id) => id !== activeTest && id !== this.realBatchId,
        ),
      },
      rules: [],
      ruleNames: this.store.ruleNames(
        [...this.history.items, ...(this.selected ? [this.selected] : [])]
          .flatMap((r) => [r.requestRuleId, r.responseRuleId].filter((id): id is string => !!id))
          .concat(this.vm.websocket.state.messages.items.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))
          .concat(this.query.ruleId ? [this.query.ruleId] : []),
      ),
      selectedSceneId: this.scenes.selected?.id,
      sceneRuntime: this.scenes.runtime,
      history: this.history,
      apis: this.apis,
      apiTotal: this.apiTotal,
      pending: [...this.pending.values()],
      engine: this.engine.state,
      proxyActive: this.proxyActive,
      lan: this.lan,
      addresses: this.addresses,
      devices: this.discovered as unknown as WorkbenchState['devices'],
      connectionHost: this.connectionHost,
      workspace: this.folder.uri.fsPath,
      project: {
        id: this.project.projectId,
        name: this.project.config.name,
        web: this.project.config.web,
        configPath: this.project.file,
        rulesPath: this.store.file,
        notice: this.projectNotice,
      },
      launch: this.projectLaunch.snapshot(),
      browser: this.browser.snapshot(),
      monkeyIgnore: this.monkeyIgnore,
      monkeySettings: this.monkeySettings,
      monkeyRunMessage: this.monkeyRunMessage,
      logs: this.logs,
      busy: this.busy > 0 || this.mcpAppLaunch.status().busy,
      lastError: this.lastError,
      setup: this.inspection,
      ruleSyncError: this.ruleSyncError,
    };
    const message: Record<string, unknown> = { type: 'state', state };
    if (this.sentSelected !== this.selected) {
      message.selected = this.selected ?? null;
      message.selectedSource = this.selectedSource;
      this.sentSelected = this.selected;
    }
    if (this.sentPreview !== this.preview) {
      message.preview = this.preview
        ? {
            id: this.preview.id,
            files: this.preview.files.map((f) => ({ path: f.path })),
            manualSnippet: this.preview.manualSnippet,
          }
        : null;
      this.sentPreview = this.preview;
    }
    void this.panel.webview.postMessage(message);
    const pageKey = JSON.stringify([
      this.store.revision,
      this.scenes.activeSceneId,
      this.sceneQuery,
      this.sceneQueryRequestId,
    ]);
    if (pageKey !== this.sentScenePage) {
      this.sentScenePage = pageKey;
      void this.panel.webview.postMessage({
        type: 'scene.page',
        page: this.scenes.summary(this.sceneQuery),
        requestId: this.sceneQueryRequestId,
      });
    }
    const detailKey = JSON.stringify([this.store.revision, this.scenes.selectedSceneId, this.sceneRequestId]);
    if (detailKey !== this.sentSceneDetail) {
      this.sentSceneDetail = detailKey;
      void this.panel.webview.postMessage({
        type: 'scene.detail',
        detail: this.scenes.detail ?? null,
        requestId: this.sceneRequestId,
        version: this.store.revision,
      });
    }
  }
  initialize(): Promise<void> {
    if (!this.initialization)
      this.initialization = this.initializeSession().catch((error) => {
        this.initialization = undefined;
        throw error;
      });
    return this.initialization;
  }
  private async initializeSession() {
    await mkdir(this.storage, { recursive: true, mode: 0o700 });
    await mkdir(join(this.storage, 'targets'), { recursive: true, mode: 0o700 });
    await writeFile(
      join(this.storage, 'runtime-legacy-owner.json'),
      JSON.stringify({ version: 1, mode: this.legacySceneOwner }),
      { flag: 'wx', mode: 0o600 },
    ).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!this.quick && (await hasDebugSuites(this.project.directory).catch(() => false)))
      this.quick = { running: false, message: '使用专用模拟器，完成后自动打开报告' };
    await this.projectLaunch.initialize();
    this.monkeyIgnore = await readMonkeyIgnoreEditor(this.project.directory);
    this.monkeySettings = await readMonkeySettingsEditor(this.project.directory);
    try {
      await this.sceneControllers[this.mode].initialize();
      await this.sceneControllers[this.mode === 'vm' ? 'proxy' : 'vm'].initialize();
      this.sceneFailure = undefined;
    } catch (error) {
      this.sceneFailure = {
        message: messageOf(error),
        migrationRequired: error instanceof SceneMigrationRequired,
      };
      throw error;
    } finally {
      this.onChange();
    }
    await this.refreshTests();
    await this.vm.websocket.init();
    // Existing HTTP facts stay intact; only positively identified upgrade records are projected.
    for (let offset = 0; offset < 100000; offset += 100) {
      const old = await this.vm.store.list({ status: 101, limit: 100, offset }, false);
      for (const entry of old.items) {
        if (entry && isWebSocketHandshake(entry)) await this.vm.websocket.addHandshake(entry);
      }
      if (offset + old.items.length >= old.total) break;
    }
    const connection = this.project.config.connection;
    this.mode = connection.mode;
    this.vmAuto.setMode(this.vm.state.status === 'connected' ? 'vm' : this.mode);
    this.lan = connection.lan === true;
    if (connection.connectionHost && this.addresses.some((a) => a.host === connection.connectionHost))
      this.connectionHost = this.lan ? connection.connectionHost : '127.0.0.1';
    this.preferredPort = connection.port;
    try {
      const savedMcp = JSON.parse(await readFile(join(this.storage, 'mcp.json'), 'utf8'));
      if (savedMcp.enabled === true) await this.setMcpEnabled(true, false);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.log('MCP 设置或服务恢复失败，请在 MCP 页面重新开启。');
    }
    try {
      const saved = JSON.parse(await readFile(join(this.storage, 'connection.json'), 'utf8'));
      if (Array.isArray(saved.androidDevices))
        this.connectionDevices = saved.androidDevices.filter((id: unknown) => typeof id === 'string');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.log(`连接设置读取失败：${messageOf(error)}`);
    }
    this.push();
    if (this.mode === 'vm') {
      await this.vm.store.init();
      await this.reloadHistory();
      this.log(
        'VM 模式已就绪：自动发现本项目的 Flutter Debug 会话，也可手动输入 VM WS。地址仅在本次会话使用。',
      );
      this.initialized = true;
      this.updateVmAutoConnect();
      return;
    }
    // Web proxy preparation is always explicit, including when an engine is cached.
    if (
      this.project.config.web ||
      !(await isFlutterWorkspace(this.folder.uri.fsPath).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }))
    ) {
      this.initialized = true;
      this.updateVmAutoConnect();
      this.push();
      return;
    }
    const executable = await this.runtime.findExecutable(
      this.config().get<string>('enginePath') || undefined,
    );
    if (executable) {
      await this.ensureEngine(executable);
      if (this.config().get<boolean>('autoStart', true)) await this.startInternal();
      if (this.panel) await this.reloadHistory();
    } else this.log('首次使用请打开工作台安装引擎并完成 Flutter 接入，之后打开项目即可后台自动记录。');
    this.initialized = true;
    this.updateVmAutoConnect();
    this.push();
  }
  async applyAutoStart() {
    await this.initialize();
    this.ensureEnvironmentMutable();
    if (
      this.mode === 'vm' ||
      this.project.config.web ||
      !(await isFlutterWorkspace(this.folder.uri.fsPath).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }))
    )
      return;
    if (!this.config().get<boolean>('autoStart', true)) {
      await this.stop();
      return;
    }
    await this.enqueue(async () => {
      this.ensureEnvironmentMutable();
      const executable = await this.runtime.findExecutable(
        this.config().get<string>('enginePath') || undefined,
      );
      if (executable) {
        await this.ensureEngine(executable);
        await this.startInternal();
      }
    });
  }
  private async saveConnection() {
    await this.project.saveConnection({
      mode: this.mode,
      lan: this.lan,
      configuredPort: this.config().get<number>('proxyPort', 8080),
      connectionHost: this.connectionHost,
      port: this.engine.state.proxyPort ?? this.preferredPort,
    });
    await mkdir(this.storage, { recursive: true, mode: 0o700 });
    await writeFile(
      join(this.storage, 'connection.json'),
      JSON.stringify(
        {
          androidDevices: this.connectionDevices,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
  }
  private async restoreAndroidConnections() {
    if (!this.connectionDevices.length) return;
    const discovered = await devices.discoverDevices();
    this.discovered = discovered.devices;
    for (const serial of this.connectionDevices) {
      if (
        !discovered.devices.some(
          (device) => device.id === serial && device.platform === 'android' && device.state === 'device',
        )
      )
        continue;
      const port = this.engine.state.proxyPort!;
      try {
        if (await devices.createAndroidReverse(serial, port)) this.ownedReverses.push({ serial, port });
      } catch (error) {
        this.log(`Android USB 恢复失败：${messageOf(error)}`);
      }
    }
  }
  private async startInternal() {
    this.ensureEnvironmentMutable();
    if (this.disposed) return;
    await this.engine.rpc('proxy.start', {});
    await this.health();
    this.preferredPort = this.engine.state.proxyPort;
    await this.saveConnection();
    await this.restoreAndroidConnections();
    this.log(`后台自动记录已启动：${this.connectionHost}:${this.engine.state.proxyPort}`);
  }
  private async ensureEngine(executable?: string) {
    if (this.disposed) throw new Error('工作台已关闭。');
    if (this.engine.state.status === 'running') return;
    const config = this.config();
    const file =
      executable ?? (await this.runtime.ensureExecutable(config.get<string>('enginePath') || undefined));
    if (this.disposed) throw new Error('工作台已关闭，未启动代理引擎。');
    ++this.engineEpoch;
    await this.engine.start({
      executable: file,
      addonPath: join(this.context.extensionPath, 'proxy', 'addon.py'),
      storagePath: this.storage,
      listenHost: this.lan ? '0.0.0.0' : '127.0.0.1',
      preferredPort: this.preferredPort ?? config.get<number>('proxyPort', 8080),
      settings: {
        retentionDays: config.get<number>('retentionDays', 7),
        maxRecords: config.get<number>('maxRecords', 10000),
        maxBodyBytes: config.get<number>('maxBodyBytes', 1048576),
        breakpointTimeout: config.get<number>('breakpointTimeout', 60),
      },
      startPaused: true,
    });
    if (this.disposed) {
      await this.engine.stop();
      return;
    }
    await this.engine.rpc('rules.sync', { version: 1, rules: [], revision: ++this.ruleRevision });
    this.scheduleSceneRestore();
    await this.engine.rpc('breakpoint.setInteractive', { enabled: this.mode === 'proxy' && !!this.panel });
    await this.health();
  }
  private async health() {
    const target = this.runtimeTarget('proxy');
    const h = await this.engine.rpc<{ proxyActive: boolean; caCertPath?: string }>('health', {});
    this.assertRuntimeCurrent(target);
    this.proxyActive = h.proxyActive;
    this.scheduleSceneRestore();
    this.push();
    return h;
  }
  private async syncRules() {
    const target = this.runtimeTarget('proxy');
    try {
      await this.engine.rpc('rules.sync', {
        version: 1,
        rules: this.targetRules.proxy,
        revision: ++this.ruleRevision,
      });
      this.assertRuntimeCurrent(target);
      this.targetErrors.proxy = undefined;
    } catch (e) {
      this.assertRuntimeCurrent(target);
      this.targetErrors.proxy = `已保存，但未生效：${messageOf(e)}`;
      throw e;
    }
  }
  async start() {
    await this.initialize();
    this.ensureEnvironmentMutable();
    if (this.mode === 'vm') throw new Error('VM 模式请在“连接与诊断”输入本次 Flutter VM WS 并点击连接。');
    await this.enqueue(() =>
      this.operation(async () => {
        this.ensureEnvironmentMutable();
        await this.ensureEngine();
        await this.startInternal();
        if (this.panel) await this.reloadHistory();
      }),
    );
  }
  async stop() {
    this.cancelCurrentWorkflow();
    await Promise.all([this.workflows.waitForIdle(), this.tests.waitForIdle()]);
    await this.initialize();
    await this.enqueue(() =>
      this.operation(async () => {
        await this.vmAuto.manualDisconnect();
        await this.stopInternal();
      }),
    );
  }
  private async stopInternal() {
    if (this.engine.state.status === 'running') {
      await this.engine.rpc('breakpoint.releaseAll', {});
      await this.engine.rpc('proxy.stop', {});
      await this.health();
    }
    await this.cleanupReverses();
    this.pending.clear();
    this.log('代理已停止。设备仍配置代理时，请移除代理配置或不携带 FLUTTER_PILOT_PROXY 参数重启应用。');
  }
  private async cleanupReverses() {
    const entries = this.ownedReverses.splice(0);
    const results = await Promise.allSettled(
      entries.map((x) => devices.removeAndroidReverse(x.serial, x.port)),
    );
    for (const [i, entry] of entries.entries())
      if (results[i]?.status !== 'fulfilled') {
        this.ownedReverses.push(entry);
        this.log(`Android 转发清理失败：${entry.serial} tcp:${entry.port}`);
      }
  }
  private async operation(fn: () => Promise<void>) {
    this.busy++;
    this.lastError = undefined;
    this.push();
    try {
      await fn();
    } finally {
      this.busy--;
      this.push();
    }
  }
  private cancelCurrentWorkflow() {
    ++this.executionEpoch;
    const id = this.workflows.snapshot.activeRunId;
    if (id) this.workflows.cancel(id);
    const testId = this.tests.snapshot.activeRunId;
    if (testId) this.tests.cancel(testId);
  }
  private executionKey() {
    return `${this.mode}:${this.mcpGeneration}:${runtimeGenerationKey(this.runtimeTarget('vm'))}:${this.executionEpoch}`;
  }
  private ensureEnvironmentMutable() {
    this.ensureAppLaunchIdle();
    if (this.workflowOwner || this.workflows.snapshot.activeRunId || this.tests.snapshot.activeRunId)
      throw new McpToolError('WORKFLOW_BUSY', '操作或测试运行期间不能修改网络环境，请先取消或等待完成。');
    this.ensureTestCleanupComplete();
  }
  private ensureAppLaunchIdle() {
    if (this.mcpAppLaunch?.status().busy)
      throw new McpToolError('BUSY', 'App 启动结果尚未确认，请先检查调试会话与 list_sessions。');
  }
  private ensureTestCleanupComplete() {
    if (this.testEnvironments.size && !this.tests.snapshot.activeRunId)
      throw new McpToolError('TEST_CLEANUP_REQUIRED', '上次测试环境尚未恢复，请先在业务测试中恢复环境。');
  }
  private savingBusiness = false;
  private async chooseBusinessSuites(payload: Record<string, unknown>) {
    const reply = (result: object) =>
      this.panel?.webview.postMessage({ type: 'tests.business', requestId: payload.requestId, ...result });
    let revision: string;
    const saving = payload.selection !== undefined;
    try {
      if (!vscode.workspace.isTrusted || this.quick?.running)
        throw Error('请在受信任的工作区且批量测试空闲时配置套件。');
      this.savingBusiness = saving;
      const root = this.project.directory;
      const [raw, library] = await Promise.all([
        readProjectText(root, 'quick-test.json', 65536),
        listTestDefinitions(this.folder.uri.fsPath, 0),
      ]);
      const data = businessPicker(library, raw);
      if (!saving) {
        void reply({ data });
        return;
      }
      if (payload.revision !== data.revision) throw Error('测试目录或配置已更改，请重新加载后选择。');
      if (this.disposed || this.quick?.running) throw Error('当前无法更改选择。');
      if (
        vscode.workspace.textDocuments.some(
          (doc) => doc.isDirty && doc.uri.fsPath === join(root, 'quick-test.json'),
        )
      )
        throw Error('请先保存 quick-test.json 中的编辑。');
      const { suites, filters } = pickerSelection(data, payload.selection);
      const saved = await saveBusinessSuites(
        root,
        raw,
        library.suites.map((s) => s.id),
        suites,
        filters,
      );
      revision = quickRevision(saved, library.suites);
      await this.refreshTests();
      void reply({ saved: true });
    } catch (error) {
      void reply({ error: messageOf(error) });
      return;
    } finally {
      this.savingBusiness = false;
    }
    if (payload.run === true)
      void this.quickTest(false, 'business', revision).catch((error) => this.report(error));
  }
  private async refreshTests(auto = false) {
    const migration =
      auto && vscode.workspace.isTrusted && !this.tests.snapshot.activeRunId && !this.quick?.running
        ? await autoMigrateTests(this.folder.uri.fsPath)
        : undefined;
    if (!this.quick?.running) {
      this.quickScope = undefined;
      this.quickPlans = undefined;
      if (await hasDebugSuites(this.project.directory).catch(() => false)) {
        this.quick ??= { running: false, message: '使用专用模拟器，完成后自动打开报告' };
        try {
          const definition = await readQuickProject(this.project.directory);
          const { config } = definition;
          const groups = quickGroups(
            await readProjectText(this.project.directory, 'quick-test.json', 65536),
            config.suites.map((s) => s.id),
          );
          this.quickPlans = {};
          for (const mode of ['business', 'selfCheck', 'all'] as const) {
            if (mode !== 'business' && !groups.selfCheck.length) continue;
            const suites = groups[mode];
            const timeline = quickTimeline(definition, groups, mode);
            const ids = timeline.flatMap((row) => row.cases.map((item) => item.testId));
            const selected = new Set(ids);
            const modes = new Set(
              definition.tests.tests
                .filter((test) => selected.has(test.id))
                .map((test) => test.mode ?? 'mock_scene'),
            );
            this.quickPlans[mode] = {
              network: modes.size > 1 ? 'mixed' : modes.has('real_api') ? 'real_api' : 'mock_scene',
              timeline,
              suites,
              unique: new Set(ids).size,
              total: ids.length,
              caseIds: [...new Set(ids)],
            };
          }
          this.quickScope = this.quickPlans.business;
        } catch {
          /* Quick runner provides detailed configuration errors in its report. */
        }
      } else if (!this.quick?.report) this.quick = undefined;
    }
    try {
      this.testList = await this.tests.list();
      this.testError = migration;
    } catch (error) {
      this.testList = undefined;
      this.testError = migration ?? messageOf(error);
    }
    this.push();
  }
  private connectedVmDevice() {
    return vmDiscovery
      ?.snapshot()
      .candidates.find(
        (item) =>
          item.id === this.vmAuto?.snapshot.connectedSessionId &&
          item.workspaceId === this.folder.uri.toString(),
      )?.device;
  }
  private assertRealNetwork() {
    if (
      this.vm.state.mockEnabled ||
      this.vm.websocket.state.mockEnabled ||
      this.vm.mockLeasePending ||
      this.vm.websocket.leasePending
    )
      throw new McpToolError('TEST_MOCK_ACTIVE', '无法确认 HTTP / WS Mock 已停用，请检查当前连接和旧租约。');
  }
  private async prepareTest(
    runId: string,
    sceneId: string | undefined,
    mock: TestMock | undefined,
    requirements: { http: boolean; ws: boolean; realApi?: boolean } = { http: true, ws: false },
    snapshot?: SceneDocument,
  ) {
    if (this.mode !== 'vm' || this.vm.state.status !== 'connected')
      throw new McpToolError(
        'TEST_VM_REQUIRED',
        '业务测试需要当前已连接的 Flutter Debug VM，并使用 VM 模式采集本轮网络。',
      );
    const target = this.runtimeTarget('vm');
    this.testEnvironments.set(runId, {
      target,
      http: this.vm.state.captureEnabled === true,
      ws: this.vm.websocket.state.captureEnabled,
      needsWs: requirements.ws,
      realApi: requirements.realApi,
    });
    const source = requirements.realApi
      ? undefined
      : snapshot?.scenes.find((scene) => scene.id === (sceneId ?? snapshot.activeSceneId));
    const wsRules = (source?.wsRules ?? []).filter((rule) => rule.enabled);
    const sockets = this.vm.websocket.state.connections.filter(
      (connection) => connection.status === 'open' && connection.capture === 'attached',
    );
    const deferWs = wsRules.some(
      (rule) =>
        !sockets.some(
          (connection) =>
            rule.match.connectionId === connection.id ||
            (!!rule.match.url && wsUrlMatches(rule.match.url, connection.url)),
        ),
    );
    this.testEnvironments.get(runId)!.needsWs ||= wsRules.length > 0;
    await this.sceneControllers.vm.beginRun(runId, sceneId, mock ? compileTestMock(mock, runId) : [], {
      deferWs,
      snapshot,
      realApi: requirements.realApi,
    });
    this.assertRuntimeCurrent(target);
    if (requirements.realApi) this.assertRealNetwork();
    if (requirements.http) await this.vm.setCaptureEnabled(true);
    this.assertRuntimeCurrent(target);
    if (this.testEnvironments.get(runId)!.needsWs) {
      await this.vm.websocket.setCaptureEnabled(true);
    }
    if (requirements.realApi) {
      this.assertRuntimeCurrent(target);
      return;
    }
    const requiresDio = !!mock || !!source?.httpRules.some((rule) => rule.enabled);
    const deadline = Date.now() + 30000;
    while (true) {
      this.assertRuntimeCurrent(this.testEnvironments.get(runId)!.target);
      if (this.disposed || this.tests.get(runId).run.cancelRequested || this.vm.state.status !== 'connected')
        throw new McpToolError('TEST_PREPARATION_CANCELLED', '测试准备已取消或 VM 已断开。');
      const runtime = this.sceneControllers.vm.runtime;
      const pending = [runtime.http].filter((domain) => domain.status === 'pending');
      if (requiresDio && this.vm.state.mockEnabled && !this.vm.state.instances) {
        if (Date.now() >= deadline)
          throw new McpToolError('DIO_NOT_READY', '未接管 Dio 实例，未执行测试流程。');
        await this.vm.rescan();
        await new Promise((resolve) => setTimeout(resolve, 150));
        continue;
      }
      if (!pending.length) {
        const failure = [runtime.http].find((domain) =>
          ['error', 'unsupported', 'paused'].includes(domain.status),
        );
        if (failure) throw new McpToolError('TEST_MOCK_NOT_READY', '临时 Mock 未实际应用，请检查接入状态。');
        break;
      }
      if (Date.now() >= deadline)
        throw new McpToolError('TEST_MOCK_NOT_READY', '临时 Mock 接入超时，尚未执行测试流程。');
      await new Promise((resolve) => setTimeout(resolve, 100));
      await this.sceneControllers.vm.reconcile();
    }
  }
  private async prepareTestReady(runId: string, signal: AbortSignal) {
    const environment = this.testEnvironments.get(runId);
    if (!environment?.needsWs) return;
    if (environment.realApi) {
      // A real connection may only be opened by the next action. Its assertion owns the deadline.
      signal.throwIfAborted();
      await this.vm.websocket.rescan();
      this.assertRuntimeCurrent(environment.target);
      return;
    }
    const deadline = Date.now() + 30000;
    while (true) {
      this.assertRuntimeCurrent(this.testEnvironments.get(runId)!.target);
      signal.throwIfAborted();
      if (this.vm.state.status !== 'connected')
        throw new McpToolError('VM_DISCONNECTED', '等待 WS 接入时 VM 已断开。');
      await this.vm.websocket.rescan();
      this.assertRuntimeCurrent(this.testEnvironments.get(runId)!.target);
      signal.throwIfAborted();
      const rules = this.sceneControllers.vm
        .wsRules(this.sceneControllers.vm.active)
        .filter((rule) => rule.enabled);
      const socketsReady = () => {
        const sockets = this.vm.websocket.state.connections.filter(
          (connection) => connection.status === 'open' && connection.capture === 'attached',
        );
        return (
          sockets.length > 0 &&
          rules.every((rule) =>
            sockets.some(
              (connection) =>
                rule.match.connectionId === connection.id ||
                (!!rule.match.url && wsUrlMatches(rule.match.url, connection.url)),
            ),
          )
        );
      };
      if (socketsReady()) {
        await this.sceneControllers.vm.activateRunWs(runId);
        signal.throwIfAborted();
        const runtime = this.sceneControllers.vm.runtime.ws;
        if (['error', 'unsupported', 'paused'].includes(runtime.status))
          throw new McpToolError('TEST_WS_NOT_READY', '测试 WS 规则未实际应用，未执行主流程。');
        if (socketsReady() && (!rules.length || runtime.status === 'applied')) return;
      }
      if (Date.now() >= deadline)
        throw new McpToolError('TEST_WS_NOT_READY', '前置流程结束后仍未确认目标 WS 接入，未执行主流程。');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  private async resolveTestSocket(
    url: string,
    signal: AbortSignal,
    pattern?: string,
    baseline?: import('./testing/controller').NetworkBaseline,
  ): Promise<string> {
    const target = this.runtimeTarget('vm');
    const deadline = Date.now() + 10000;
    while (true) {
      this.assertRuntimeCurrent(target);
      signal.throwIfAborted();
      if (this.vm.state.status !== 'connected')
        throw new McpToolError('VM_DISCONNECTED', '等待事件目标时 VM 已断开。');
      if (pattern && !baseline) throw new McpToolError('WS_CONNECTION_NOT_READY', '缺少本轮 WS 观察基线。');
      const ids =
        pattern && baseline
          ? matchingOutboundPeers(await this.testObserver.ws(baseline), pattern)
          : undefined;
      this.assertRuntimeCurrent(target);
      signal.throwIfAborted();
      const matches = this.vm.websocket.state.connections.filter(
        (connection) =>
          connection.status === 'open' &&
          connection.capture === 'attached' &&
          connection.url === url &&
          (!ids || ids.has(connection.id)),
      );
      if (matches.length > 1)
        throw new McpToolError('AMBIGUOUS_WS_CONNECTION', '事件 URL 匹配多个在线连接，未投递事件。');
      if (matches[0]) return matches[0].id;
      if (Date.now() >= deadline)
        throw new McpToolError('WS_CONNECTION_NOT_READY', '事件 URL 未匹配已接入在线连接，未投递事件。');
      await this.vm.websocket.rescan();
      this.assertRuntimeCurrent(target);
      signal.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  private cleanupTest(runId: string): Promise<void> {
    const existing = this.testCleanup.get(runId);
    if (existing) return existing;
    const operation = this.restoreTestEnvironment(runId).finally(() => {
      this.testCleanup.delete(runId);
      this.push();
    });
    this.testCleanup.set(runId, operation);
    return operation;
  }
  private async restoreTestEnvironment(runId: string) {
    this.testObserver.close();
    const capture = this.testEnvironments.get(runId);
    const results = await Promise.allSettled([this.sceneControllers.vm.endRun(runId)]);
    if (capture) {
      try {
        this.assertRuntimeCurrent(capture.target);
      } catch {
        this.sceneControllers.vm.abandonInvalidatedRun(runId);
        this.testEnvironments.delete(runId);
        throw new McpToolError(
          'TEST_TARGET_INVALIDATED',
          '测试目标已换代，本地占用已释放；旧目标业务和清理结果未确认，未向新目标恢复采集或重放操作。',
        );
      }
      // Restore both domains even if restoring one fails or the VM disconnected.
      results.push(
        ...(await Promise.allSettled([
          this.vm.setCaptureEnabled(capture.http),
          this.vm.websocket.setCaptureEnabled(capture.ws),
        ])),
      );
    }
    if (capture) {
      try {
        this.assertRuntimeCurrent(capture.target);
      } catch {
        this.sceneControllers.vm.abandonInvalidatedRun(runId);
        this.testEnvironments.delete(runId);
        throw new McpToolError(
          'TEST_TARGET_INVALIDATED',
          '恢复期间目标已换代，本地占用已释放；旧目标清理结果未确认，未向新目标重试恢复。',
        );
      }
    }
    const failures = results.filter((result) => result.status === 'rejected');
    if (failures.length)
      throw new McpToolError('TEST_CLEANUP_FAILED', '测试临时环境未能完整恢复，请检查连接与场景状态。');
    this.testEnvironments.delete(runId);
  }
  private async executeMonkeyTool(tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    if (!vscode.workspace.isTrusted || vscode.env.remoteName)
      throw new McpToolError('DEBUG_LOCAL_ONLY', 'Monkey 只支持受信任的本机项目。');
    const workspace = this.folder.uri.fsPath;
    const { sessionId: _session, runId, issueId, limit, offset, confirmedPlanHash, ...input } = args;
    const id = runId as string,
      issue = issueId as string;
    // A live session attaches to the App connected in this window. Its device is known here.
    const connected = this.vm.state.status === 'connected';
    if (input.live === true && connected) {
      const device = this.connectedVmDevice();
      if (device && input.deviceId && input.deviceId !== device)
        throw new McpToolError('DEVICE_MISMATCH', '当前窗口连接的 Debug App 不在所选设备上。');
      input.deviceId ??= device;
    }
    if (tool === 'list_monkey_profiles') return listMonkeyProfiles(workspace);
    if (tool === 'plan_quick_monkey')
      return planQuickMonkey(
        workspace,
        input as QuickMonkeyRequest,
        signal,
        join(this.context.extensionPath, 'resources'),
      );
    if (tool === 'preflight_monkey')
      return preflightMonkey(
        workspace,
        input as MonkeyRequest,
        signal,
        join(this.context.extensionPath, 'resources'),
      );
    if (tool === 'list_monkey_runs') return listMonkeyRuns(workspace);
    if (tool === 'get_monkey_run') return getMonkeyRun(workspace, id);
    if (tool === 'get_monkey_issues' || tool === 'get_monkey_graph')
      return monkeyEvidence(
        workspace,
        id,
        tool === 'get_monkey_issues' ? 'issues' : 'graph',
        offset as number,
        limit as number,
      );
    if (tool === 'pause_monkey_run' || tool === 'resume_monkey_run' || tool === 'cancel_monkey_run')
      return controlMonkey(
        workspace,
        id,
        tool === 'pause_monkey_run' ? 'pause' : tool === 'resume_monkey_run' ? 'resume' : 'cancel',
        { deviceId: args.deviceId, phase: args.phase },
      );
    if (tool === 'export_monkey_case') return exportMonkeyCase(workspace, id, issue);
    this.ensureAppLaunchIdle();
    if (this.tests.snapshot.activeRunId || this.workflowOwner)
      throw new McpToolError('PROJECT_BUSY', '先结束此项目已有的运行会话。');
    const node = await detectNodeRuntime(this.mcpState.nodePath);
    if (!node) throw new McpToolError('NODE_UNAVAILABLE', '找不到独立 Monkey 所需的 Node.js。');
    const host = {
      workspace,
      node,
      entry: join(this.context.extensionPath, 'dist', 'pilot-debug.mjs'),
      vmUri: connected ? this.vm.client.address : undefined,
      confirmedPlanHash: typeof confirmedPlanHash === 'string' ? confirmedPlanHash : undefined,
    };
    if (tool === 'quick_run_monkey')
      return quickRunMonkey(
        host,
        input as QuickMonkeyRequest,
        signal,
        join(this.context.extensionPath, 'resources'),
      );
    return startMonkey(
      host,
      input as MonkeyRequest,
      signal,
      tool === 'run_monkey'
        ? undefined
        : {
            sourceRunId: id,
            issueId: issue,
            minimize: tool === 'minimize_monkey_issue',
          },
    );
  }
  private async executeDebugTestTool(tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    if (!vscode.workspace.isTrusted || vscode.env.remoteName)
      throw new McpToolError('DEBUG_LOCAL_ONLY', '独立测试只支持受信任的本机 Flutter 项目。');
    const workspace = this.folder.uri.fsPath;
    try {
      if (tool === 'list_debug_tests') {
        const { config, tests } = await readDebugProject(workspace);
        const offset = Number(args.offset ?? 0);
        const end =
          args.limit === undefined && args.offset === undefined
            ? undefined
            : offset + Number(args.limit ?? 100);
        return {
          totalSuites: config.suites.length,
          totalTests: tests.tests.length,
          runtime: config.runtime,
          suites: config.suites.slice(offset, end).map(({ id, cases, betweenCases }) => ({
            id,
            betweenCases,
            cases: cases.map((item) => (typeof item === 'string' ? item : item.testId)),
          })),
          tests: tests.tests
            .slice(offset, end)
            .map(({ id, name, groupId, tags }) => ({ id, name, groupId, tags })),
          device: config.device,
        };
      }
      if (tool === 'run_debug_suite') {
        this.ensureAppLaunchIdle();
        if (this.tests.snapshot.activeRunId || this.workflowOwner || this.vm.state.status === 'connected')
          throw new McpToolError(
            'PROJECT_BUSY',
            '先结束或断开此项目已有的运行会话；独立批次不接管已有会话。',
          );
        const node = await detectNodeRuntime(this.mcpState.nodePath);
        if (!node) throw new McpToolError('NODE_UNAVAILABLE', '找不到运行独立测试所需的 Node.js。');
        return await startDebugBatch(
          { workspace, node, entry: join(this.context.extensionPath, 'dist', 'pilot-debug.mjs') },
          {
            suiteIds: args.suiteIds as string[] | undefined,
            continueOnError: args.continueOnError === true,
            suiteId: args.suiteId as string | undefined,
            testId: args.testId as string | undefined,
            deviceId: args.deviceId as string | undefined,
          },
          signal,
        );
      }
      return await debugBatch(
        workspace,
        args.batchId as string,
        tool === 'cancel_debug_batch' ? 'cancel' : 'status',
      );
    } catch (error) {
      if (error instanceof McpToolError) throw error;
      if (error instanceof Error && typeof (error as { code?: unknown }).code === 'string')
        throw new McpToolError((error as Error & { code: string }).code, error.message);
      throw new McpToolError('DEBUG_UNAVAILABLE', '无法访问本项目独立测试；核对 suites.json、运行器和报告。');
    }
  }
  async resumeLogin(runId: string) {
    const env = this.testEnvironments.get(this.realBatchId ?? runId);
    if (env) {
      this.assertRuntimeCurrent(env.target);
      if (env.realApi) this.assertRealNetwork();
    }
    return this.tests.resumeLogin(runId);
  }
  private async executeTestTool(tool: string, args: Record<string, unknown>, signal?: AbortSignal) {
    try {
      if (tool === 'save_test') {
        if (!vscode.workspace.isTrusted || vscode.env.remoteName)
          throw new McpToolError('DEBUG_LOCAL_ONLY', '用例保存需要受信任的本机项目。');
        const saved = await saveTestCase(
          this.folder.uri.fsPath,
          args.definition,
          args.revision as string | undefined,
          args.testVersion as 2 | 3 | undefined,
        );
        return { ok: true, id: saved.id, revision: saved.resourceRevision, file: saved.file };
      }
      if (tool === 'list_tests') {
        if (args.offset !== undefined || args.limit !== undefined)
          return await this.tests.list(Number(args.offset ?? 0), Number(args.limit ?? 100));
        const result = await this.tests.list();
        this.testList = result;
        this.testError = undefined;
        this.push();
        return result;
      }
      if (tool === 'run_test') {
        if (this.quick?.running) throw new McpToolError('PROJECT_BUSY', '一键测试正在运行，请等待完成。');
        this.ensureAppLaunchIdle();
        if (!this.tests.snapshot.activeRunId)
          for (const id of this.testEnvironments.keys()) await this.cleanupTest(id);
        this.testLaunch = { key: this.executionKey(), store: this.store, signal };
        let result;
        try {
          result = await this.tests.start(
            args.testId as string,
            args.inputs as Record<string, string> | undefined,
            args.backend as 'auto' | 'flutter' | 'device' | undefined,
          );
        } finally {
          this.testLaunch = undefined;
        }
        this.testRunId = result.runId;
        this.push();
        return result;
      }
      if (tool === 'resume_test_run') return this.resumeLogin(args.runId as string);
      if (tool === 'cancel_test_run') {
        const result = this.tests.cancel(args.runId as string);
        if (result.status !== 'running' && this.testEnvironments.has(args.runId as string))
          await this.cleanupTest(args.runId as string);
        return result;
      }
      return this.tests.get(args.runId as string);
    } catch (error) {
      if (error instanceof Error && typeof (error as Error & { code?: string }).code === 'string')
        throw new McpToolError((error as Error & { code: string }).code, error.message);
      throw error;
    }
  }
  private async executeSceneActionTool(tool: string, args: Record<string, unknown>, signal?: AbortSignal) {
    try {
      if (tool === 'list_scene_actions') return this.workflows.list(args.sceneId as string);
      if (tool === 'run_scene_action') {
        this.ensureAppLaunchIdle();
        this.workflowError = undefined;
        this.workflowLaunch = { key: this.executionKey(), store: this.store, signal };
        let result;
        try {
          result = await this.workflows.start(
            args.sceneId as string,
            args.actionId as string,
            args.inputs as Record<string, string> | undefined,
            args.backend as 'auto' | 'flutter' | 'device' | undefined,
          );
        } finally {
          this.workflowLaunch = undefined;
        }
        this.workflowRunId = result.runId;
        this.push();
        return result;
      }
      if (tool === 'cancel_scene_action_run') return this.workflows.cancel(args.runId as string);
      return this.workflows.get(args.runId as string);
    } catch (error) {
      this.workflowError = messageOf(error);
      this.push();
      if (error instanceof Error && typeof (error as Error & { code?: string }).code === 'string')
        throw new McpToolError((error as Error & { code: string }).code, error.message);
      throw error;
    }
  }
  async screenshot(): Promise<void> {
    if (this.busy) return;
    this.ensureTestCleanupComplete();
    await this.operation(async () => {
      if (this.mode !== 'vm' || this.vm.state.status !== 'connected')
        throw new Error('请先在“连接与诊断”连接 Flutter Debug VM，再截取 App 页面。');
      await takeAppScreenshot({
        execute: (tool, args) => this.automation.execute(tool, args ?? {}),
        chooseMode: async () =>
          (
            await vscode.window.showQuickPick(
              [
                { label: '当前屏幕', description: '截取 Flutter App 当前可见页面', mode: 'screen' as const },
                {
                  label: '滚动长截图',
                  description: '从顶部滚动到底部，拼接后恢复滚动位置',
                  mode: 'long' as const,
                },
              ],
              { title: '截取 Flutter App', placeHolder: '选择截图模式' },
            )
          )?.mode,
        chooseTarget: async (targets) =>
          vscode.window.showQuickPick(targets, { title: '选择长截图的滚动区域' }),
        destination: async (mode) =>
          (
            await vscode.window.showSaveDialog({
              title: '保存 Flutter App 截图',
              defaultUri: vscode.Uri.joinPath(
                this.folder.uri,
                `flutter-${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}.png`,
              ),
              filters: { 'PNG 图片': ['png'] },
              saveLabel: '截图并保存',
            })
          )?.fsPath,
        capture: async (args) =>
          vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Notification,
              title:
                args.mode === 'long' ? '正在截取 Flutter 长图，请保持页面不变…' : '正在截取 Flutter App…',
              cancellable: true,
            },
            async (_progress, token) => {
              const controller = new AbortController();
              const cancellation = token.onCancellationRequested(() => controller.abort());
              try {
                if (token.isCancellationRequested) return { ok: false, code: 'CANCELLED' };
                const result = await this.automation.execute(
                  'take_screenshot',
                  { ...args, rawParts: true },
                  controller.signal,
                );
                return token.isCancellationRequested ? { ok: false, code: 'CANCELLED' } : result;
              } finally {
                cancellation.dispose();
              }
            },
          ),
        save: async (path, png) => {
          await vscode.workspace.fs.writeFile(vscode.Uri.file(path), png);
        },
        preview: async (path) => {
          await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path));
        },
      });
    });
  }
  private requireEngine() {
    if (this.engine.state.status !== 'running')
      throw new Error('请先点击“安装 / 初始化引擎”，也可以在设置中指定本地 mitmdump。');
  }
  private requireHistory() {
    if (this.mode === 'proxy') this.requireEngine();
  }
  private async historyCall<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    mode = this.mode,
  ): Promise<T> {
    const target = this.runtimeTarget(mode);
    const result = await this.backendHistoryCall<T>(method, params, mode);
    const current = this.runtimeTarget(mode);
    if (target.generation !== current.generation || (target.connected && !current.connected))
      throw new McpToolError('TARGET_STALE', '历史查询目标已失效，已丢弃迟到结果。');
    return result;
  }
  private async backendHistoryCall<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    mode = this.mode,
  ): Promise<T> {
    const http = this.httpAdapter(mode);
    if (method === 'history.list') return (await http.listHttp(params as HistoryQuery)) as T;
    if (method === 'history.get') return (await http.getHttp(String(params.id))) as T;
    if (mode === 'proxy') return this.engine.rpc<T>(method, params);
    const db = this.vm.store;
    let result: unknown;
    switch (method) {
      case 'history.list':
        result = await db.list(params as HistoryQuery);
        break;
      case 'history.apis':
        result = await db.apiPage(params as ApiCatalogQuery);
        break;
      case 'history.get':
        result = await db.get(String(params.id));
        break;
      case 'history.update':
        result = await db.update(String(params.id), String(params.note ?? ''), params.tags as string[]);
        break;
      case 'history.delete':
        result = await db.delete(params.ids as string[]);
        break;
      case 'history.clear':
        result = await db.clear();
        break;
      case 'api.delete':
        result = await db.deleteApi(String(params.method), String(params.host), String(params.path));
        break;
      default:
        throw new Error('VM 模式不支持此操作');
    }
    return result as T;
  }
  private async reloadHistory() {
    if (this.mode === 'proxy' && this.engine.state.status !== 'running') return;
    const revision = ++this.historyReloadRevision;
    const mode = this.mode;
    const historyQuery = this.query;
    const apiQuery = this.apiQuery;
    const [history, apis] = await Promise.allSettled([
      this.historyCall<HistoryResult>('history.list', { ...historyQuery }),
      this.historyCall<ApiCatalogResult>('history.apis', { ...apiQuery }),
    ]);
    if (mode !== this.mode || revision !== this.historyReloadRevision) return;
    if (history.status === 'fulfilled' && historyQuery === this.query) this.history = history.value;
    if (apis.status === 'fulfilled' && apiQuery === this.apiQuery) {
      this.apis = apis.value.items;
      this.apiTotal = apis.value.total;
    }
    try {
      await this.refreshSelectedApi();
    } finally {
      this.push();
    }
    if (history.status === 'rejected') throw history.reason;
    if (apis.status === 'rejected') throw apis.reason;
  }
  private async refreshSelectedApi() {
    const api = this.selectedApi;
    if (!api || this.selectedSource !== 'apis') return;
    const revision = ++this.apiDetailRevision;
    const latest = await this.historyCall<HistoryResult>('history.list', { ...api, limit: 1, offset: 0 });
    const current = () =>
      this.selectedApi === api && this.selectedSource === 'apis' && revision === this.apiDetailRevision;
    if (!current()) return;
    const id = latest.items[0]?.id;
    const detail = id ? await this.historyCall<HistoryEntry>('history.get', { id }) : undefined;
    if (current()) this.selected = detail;
  }
  private onEvent(event: { event: string; data: unknown }) {
    const d = event.data as Record<string, unknown> | undefined;
    if (event.event === 'control.disconnected') {
      // The child can keep serving old rules while its control socket is down.
      // A new generation forces the active scene to be synchronized on reconnect,
      // even if the disconnect and reconnect occur within one debounce interval.
      ++this.engineEpoch;
      this.pending.clear();
      this.log('控制连接中断，等待中的断点已释放；引擎将自动重连。');
    }
    if (event.event === 'control.connected') {
      void this.health()
        .then(async () => {
          if (this.engine.state.status === 'running')
            await this.engine.rpc('breakpoint.setInteractive', {
              enabled: this.mode === 'proxy' && !!this.panel,
            });
        })
        .catch((e) => this.report(e));
    }
    if (event.event === 'status' && d && typeof d.proxyActive === 'boolean') this.proxyActive = d.proxyActive;
    if (event.event === 'breakpoint' && d?.id)
      this.pending.set(String(d.id), d as unknown as PendingBreakpoint);
    if (event.event === 'breakpoint.resolved' && d?.id) this.pending.delete(String(d.id));
    if (
      (event.event === 'history' || event.event === 'history.updated' || event.event === 'api.updated') &&
      this.panel &&
      this.mode === 'proxy'
    ) {
      if (!this.historyTimer)
        this.historyTimer = setTimeout(() => {
          this.historyTimer = undefined;
          void this.reloadHistory().catch((e) => this.report(e));
        }, 300);
    }
    if (event.event === 'log')
      this.log(typeof event.data === 'string' ? event.data : JSON.stringify(event.data));
    this.push();
  }
  private scheduleSceneRestore() {
    if (this.sceneTimer || this.disposed) return;
    this.sceneTimer = setTimeout(() => {
      this.sceneTimer = undefined;
      if (!this.disposed)
        void this.enqueue(async () => {
          for (const scenes of Object.values(this.sceneControllers)) await scenes.reconcile();
        }).catch((error) => this.report(error));
    }, 500);
    this.sceneTimer.unref?.();
  }
  private async editRule(kind: 'http' | 'ws', action: string, payload: Record<string, any>) {
    const sceneId = String(payload.targetSceneId ?? payload.sceneId ?? this.scenes.selectedSceneId ?? '');
    const id = String(payload.id ?? payload.rule?.id ?? '');
    const address = { sceneId, kind, id };
    if (action === 'save') {
      await this.scenes.saveResource(
        address,
        payload.rule,
        typeof payload.expectedHash === 'string' ? payload.expectedHash : null,
      );
      void this.panel?.webview.postMessage({ type: 'scene.saved', sceneId, id });
      return;
    }
    const resource = await this.store.getRule(sceneId, kind, id);
    if (
      payload.expectedHash &&
      payload.expectedHash !== resource.files[resource.file.slice(this.store.directory.length + 1)]
    )
      throw new Error('规则已被修改，请重新读取');
    if (action === 'delete') return this.scenes.deleteResource(address, resource.hash);
    if (action === 'toggle')
      return this.scenes.saveResource(
        address,
        { ...resource.value, enabled: !resource.value.enabled },
        resource.hash,
      );
    if (action === 'duplicate') {
      const newId = randomUUID();
      return this.scenes.saveResource(
        { ...address, id: newId },
        { ...resource.value, id: newId, name: `${resource.value.name}（副本）`, enabled: false },
        null,
      );
    }
    if (action === 'move') {
      const detail = this.store.getScene(sceneId),
        rules = [...detail[kind]].sort((a, b) => b.priority - a.priority);
      const index = rules.findIndex((r) => r.id === id),
        next = index + (payload.direction === 'up' || payload.delta === -1 ? -1 : 1);
      if (index < 0) throw new Error('待排序规则已不存在，请重新读取');
      const neighbor = rules[next];
      if (!neighbor) return;
      const other = await this.store.getRule(sceneId, kind, neighbor.id);
      await this.store.reorderRules(sceneId, kind, id, neighbor.id, resource, other);
      await this.scenes.reload();
    }
  }
  private async editTemporaryWs(action: string, payload: Record<string, any>): Promise<boolean> {
    const temporary = this.scenes.wsRules().filter((rule) => !!rule.match.connectionId);
    const id = String(payload.id ?? payload.rule?.id ?? '');
    const existing = temporary.find((rule) => rule.id === id);
    if (!existing && !(action === 'save' && payload.rule?.match?.connectionId)) return false;
    const sceneId = String(
      payload.targetSceneId ??
        payload.sceneId ??
        (action === 'save' ? this.scenes.selectedSceneId : this.scenes.activeSceneId) ??
        '',
    );
    if (!this.scenes.active || sceneId !== this.scenes.activeSceneId)
      throw new Error('临时 WS 规则只能保存到当前激活场景');
    let rules = structuredClone(temporary);
    if (action === 'save') {
      const rule = validateWsRuleDocument({ version: 1, rules: [payload.rule] }).rules[0];
      if (!rule?.match.connectionId) throw new Error('请新建 URL 规则，不能直接改变临时规则的归属');
      if (!existing && this.scenes.active.wsRules.some((item) => item.id === id))
        throw new Error('临时 WS 规则 ID 与持久规则重复');
      rules = [...rules.filter((item) => item.id !== id), rule];
    } else {
      if (!existing) throw new Error('临时 WS 规则不存在');
      if (action === 'delete') rules = rules.filter((rule) => rule.id !== id);
      if (action === 'toggle')
        rules = rules.map((rule) => (rule.id === id ? { ...rule, enabled: !rule.enabled } : rule));
      if (action === 'duplicate')
        rules.push({
          ...structuredClone(existing),
          id: randomUUID(),
          name: `${existing.name}（副本）`,
          enabled: false,
        });
      if (action === 'move') {
        rules.sort((a, b) => b.priority - a.priority);
        const index = rules.findIndex((rule) => rule.id === id);
        const next = index + (payload.delta === -1 ? -1 : 1);
        const current = rules[index],
          neighbor = rules[next];
        if (!current || !neighbor) return true;
        [rules[index], rules[next]] = [neighbor, current];
        rules = rules.map((rule, position) => ({ ...rule, priority: rules.length - position }));
      }
    }
    for (const rule of rules)
      if (
        !this.vm.websocket.state.connections.some(
          (connection) =>
            connection.id === rule.match.connectionId &&
            connection.status === 'open' &&
            connection.capture === 'attached',
        )
      )
        throw new Error('临时 WS 规则只能绑定当前已接入的在线连接');
    await this.scenes.saveTemporary(rules, sceneId);
    if (action === 'save') void this.panel?.webview.postMessage({ type: 'scene.saved', sceneId, id });
    return true;
  }
  private adapters() {
    return new AgentAdapterManager({
      workspace: this.folder.uri.fsPath,
      bridgeRoot: this.bridgeRoot,
      nodePath: this.mcpState.nodePath,
    });
  }
  private async inspectMcp(scope: McpScope = 'project') {
    await this.publishBridge();
    this.mcpState.nodePath = await detectNodeRuntime(this.mcpState.nodePath);
    const manager = this.adapters();
    const states = await manager.all(scope);
    this.mcpState.scope = scope;
    this.mcpState.agents = states.map((item) => ({
      ...item,
      configPath: item.path,
      connected:
        item.configured &&
        !item.shadowed &&
        this.mcpState.clients.some(
          (client) => client.scope === scope && this.clientMatches(item.agent, client.name),
        ),
    }));
    this.push();
  }
  private clientMatches(agent: McpAgentId, name: string) {
    if (agent === 'claude') return /claude/i.test(name);
    if (agent === 'cursor') return /^cursor-vscode$/i.test(name);
    if (agent === 'codex-app') return /^codex[-_ ](?:app|desktop|vscode)$/i.test(name);
    return /^codex[-_ ]cli$/i.test(name);
  }
  private async publishBridge() {
    await syncBridge(this.context.extensionPath, this.context.extension.packageJSON.version, this.bridgeRoot);
  }
  private async verifyBridge() {
    const node = await detectNodeRuntime(this.mcpState.nodePath);
    if (!node) throw new Error('未找到 Node.js 20+，请安装后重新适配');
    this.mcpState.nodePath = node;
    const client = new McpClient({ name: 'flutter-pilot-selftest', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: node,
      args: [
        join(this.bridgeRoot, 'bridge.cjs'),
        '--registry',
        join(this.bridgeRoot, 'sessions'),
        '--workspace',
        this.folder.uri.fsPath,
      ],
      stderr: 'pipe',
    });
    try {
      await client.connect(transport, { timeout: 10000 });
      const result = await client.callTool({ name: 'list_sessions', arguments: {} }, undefined, {
        timeout: 10000,
      });
      const sessions = (result.structuredContent as { sessions?: { sessionId?: string }[] } | undefined)
        ?.sessions;
      if (result.isError || !sessions?.some((item) => item.sessionId === this.mcpSessionId))
        throw new Error('MCP 桥接自检失败');
    } finally {
      await client.close();
    }
  }
  private async setMcpEnabled(enabled: boolean, persist = true) {
    if (this.workflowOwner) {
      this.cancelCurrentWorkflow();
      await Promise.all([this.workflows.waitForIdle(), this.tests.waitForIdle()]);
    }
    ++this.mcpGeneration;
    this.ui.invalidate();
    this.mcpState.error = undefined;
    this.mcpState.enabled = enabled;
    if (this.mcpServer) await this.mcpServer.stop();
    this.mcpServer = undefined;
    this.mcpState.running = false;
    this.mcpClients.clear();
    this.mcpState.clients = [];
    if (enabled) {
      try {
        await this.publishBridge();
        const epoch = this.mcpGeneration;
        this.mcpServer = new McpSessionServer({
          registryRoot: join(this.bridgeRoot, 'sessions'),
          workspace: this.folder.uri.fsPath,
          sessionId: this.mcpSessionId,
          name: this.project.config.name,
          describe: async () => ({
            monkeySessions:
              vscode.workspace.isTrusted && !vscode.env.remoteName
                ? await activeMonkeySessions(this.folder.uri.fsPath).catch(() => [])
                : [],
            vmConnected: this.vm.state.status === 'connected',
            web: this.project.config.web,
            runtimeTargets: [
              this.runtimeTarget('vm'),
              this.runtimeTarget('proxy'),
              ...this.browser.targets(),
            ],
            browser: this.browser.snapshot(),
            capabilities: {
              ui: this.mcpState.ui,
              automation: this.automation.snapshot,
              network: true,
              lifecycle: this.mcpLifecycle.status(),
              appLaunch: this.mcpAppLaunch.status(),
              sceneActions: { supported: true, file: this.store.file, running: !!this.workflowOwner },
              tests: {
                debugBatch: true,
                supported: true,
                file: this.testStore.file,
                running: !!this.tests.snapshot.activeRunId,
              },
            },
          }),
          call: async (tool, args, context) => {
            if (
              this.disposed ||
              context.signal.aborted ||
              epoch !== this.mcpGeneration ||
              !this.mcpState.enabled
            )
              return { ok: false, code: 'SESSION_INVALIDATED', message: 'MCP 会话已关闭，操作未执行。' };
            if (Object.hasOwn(monkeyTools, tool)) return this.executeMonkeyTool(tool, args, context.signal);
            if (Object.hasOwn(debugTestMcpTools, tool))
              return this.executeDebugTestTool(tool, args, context.signal);
            if (tool === 'get_automation_status') return this.automation.execute(tool, args, context.signal);
            if (args.history === 'browser') return this.browser.execute(tool, args, context.signal);
            if (
              args.history === 'flutter' &&
              ['get_ws_connections', 'get_ws_messages', 'get_ws_message'].includes(tool)
            )
              return this.networks.vm.execute(tool, args, context.signal);
            const isNetwork = [
              'get_network_status',
              'get_requests',
              'get_request',
              'clear_network_history',
              'get_ws_connections',
              'get_ws_messages',
              'get_ws_message',
              'inject_ws_message',
              'send_ws_message',
              'reload_rules',
              'set_capture_enabled',
              'list_scenes',
              'activate_scene',
              'deactivate_scene',
            ].includes(tool);
            if (isNetwork && !args.target && this.browser.targets().length) {
              const connected = [
                this.runtimeTarget('vm'),
                this.runtimeTarget('proxy'),
                ...this.browser.targets(),
              ].filter((target) => target.connected);
              if (connected.length !== 1 || !connected[0])
                throw new McpToolError(
                  'TARGET_AMBIGUOUS',
                  'Multiple runtime targets are connected; specify target explicitly.',
                );
              args = {
                ...args,
                target: { runtimeId: connected[0].runtimeId, generation: connected[0].generation },
              };
            }
            const targetId = (args.target as any)?.runtimeId;
            if (
              Object.hasOwn(browserMcpTools, tool) ||
              (targetId &&
                targetId !== `${this.mcpSessionId}:vm` &&
                targetId !== `${this.mcpSessionId}:proxy`)
            )
              return this.browser.execute(tool, args, context.signal);
            if (['get_scene_action_run', 'cancel_scene_action_run'].includes(tool))
              return this.executeSceneActionTool(tool, args);
            if (['get_test_run', 'cancel_test_run'].includes(tool)) return this.executeTestTool(tool, args);
            const networkMode = isNetwork ? this.networkMode(args) : undefined;
            const networkTarget = networkMode ? this.runtimeTarget(networkMode) : undefined;
            const nativeTarget = targetId && !isNetwork ? this.runtimeTarget('vm') : undefined;
            if (nativeTarget) {
              if (targetId !== nativeTarget.runtimeId)
                throw new McpToolError(
                  'TARGET_UNSUPPORTED',
                  'HTTP proxy targets do not support UI, Scene actions or tests.',
                );
              if ((args.target as any).generation !== nativeTarget.generation)
                throw new McpToolError(
                  'TARGET_STALE',
                  'Flutter runtime generation expired; discover the target again.',
                );
            }
            const run = this.messageQueue.then(async () => {
              if (nativeTarget) this.assertRuntimeCurrent(nativeTarget);
              if (
                this.disposed ||
                context.signal.aborted ||
                epoch !== this.mcpGeneration ||
                !this.mcpState.enabled
              )
                return { ok: false, code: 'SESSION_INVALIDATED', message: 'MCP 会话已关闭，操作未执行。' };
              if (tool === 'hot_reload' || tool === 'hot_restart') {
                this.ensureAppLaunchIdle();
                this.ensureTestCleanupComplete();
                if (this.workflowOwner)
                  return {
                    ok: false,
                    code: 'WORKFLOW_BUSY',
                    message: '流程运行期间不能热更新，请先取消流程。',
                  };
                try {
                  return await this.mcpLifecycle.execute(
                    tool,
                    args.timeoutMs as number | undefined,
                    context.signal,
                    () => !this.disposed && epoch === this.mcpGeneration && this.mcpState.enabled,
                  );
                } finally {
                  this.push();
                }
              }
              if (tool === 'start_app') {
                try {
                  return await this.mcpAppLaunch.execute(
                    args.configurationName as string,
                    args.timeoutMs as number | undefined,
                    context.signal,
                    () => !this.disposed && epoch === this.mcpGeneration && this.mcpState.enabled,
                    args.deviceId as string | undefined,
                  );
                } finally {
                  this.push();
                }
              }
              if (Object.hasOwn(sceneActionMcpTools, tool))
                return this.executeSceneActionTool(tool, args, context.signal);
              if (Object.hasOwn(testMcpTools, tool)) return this.executeTestTool(tool, args, context.signal);
              if (automationTools.has(tool)) {
                this.ensureAppLaunchIdle();
                this.ensureTestCleanupComplete();
                return this.automation.execute(tool, args, context.signal);
              }
              if (
                this.workflows.snapshot.activeRunId &&
                [
                  'reload_rules',
                  'activate_scene',
                  'deactivate_scene',
                  'set_capture_enabled',
                  'inject_ws_message',
                  'send_ws_message',
                ].includes(tool)
              )
                return {
                  ok: false,
                  code: 'WORKFLOW_BUSY',
                  message: '场景操作运行期间不能修改网络环境，请先取消或等待完成。',
                };
              if (
                (this.tests.snapshot.activeRunId || this.testEnvironments.size) &&
                [
                  'reload_rules',
                  'activate_scene',
                  'deactivate_scene',
                  'set_capture_enabled',
                  'inject_ws_message',
                  'send_ws_message',
                ].includes(tool)
              )
                return {
                  ok: false,
                  code: 'TEST_BUSY',
                  message: '测试环境尚未释放，请先取消、等待完成或恢复测试环境。',
                };
              try {
                if (
                  [
                    'reload_rules',
                    'activate_scene',
                    'deactivate_scene',
                    'set_capture_enabled',
                    'clear_network_history',
                    'inject_ws_message',
                    'send_ws_message',
                  ].includes(tool)
                )
                  this.ensureAppLaunchIdle();
                if (!networkMode || !networkTarget) throw new McpToolError('UNKNOWN_TOOL', '未知工具');
                this.assertNetworkTarget(networkTarget, tool, args);
                const result = await this.networks[networkMode].execute(tool, args, context.signal);
                if (tool === 'clear_network_history') await this.reloadHistory();
                this.assertNetworkTarget(networkTarget, tool, args);
                return result;
              } finally {
                this.push();
              }
            });
            this.messageQueue = run.then(
              () => undefined,
              () => undefined,
            );
            const result = await run;
            if (nativeTarget) this.assertRuntimeCurrent(nativeTarget);
            return result;
          },
          onClient: (client) => {
            if (epoch !== this.mcpGeneration || /selftest/i.test(client.name)) return;
            if (client.event === 'disconnected') this.mcpClients.delete(client.connectionId);
            else
              this.mcpClients.set(client.connectionId, {
                name: client.name,
                version: client.version,
                scope: client.scope,
                lastSeen: Date.now(),
              });
            this.mcpState.clients = [...this.mcpClients.values()];
            this.mcpState.agents = this.mcpState.agents.map((agent) => ({
              ...agent,
              connected:
                agent.configured &&
                !agent.shadowed &&
                this.mcpState.clients.some(
                  (item) => item.scope === agent.scope && this.clientMatches(agent.agent, item.name),
                ),
            }));
            this.push();
          },
        });
        await this.mcpServer.start();
        this.mcpState.running = true;
      } catch (error) {
        this.mcpState.error = messageOf(error);
        this.mcpState.enabled = false;
        await this.mcpServer?.stop();
        this.mcpServer = undefined;
        throw error;
      } finally {
        this.push();
      }
    }
    if (persist) {
      const temp = join(this.storage, `mcp-${randomUUID()}.tmp`);
      await writeFile(temp, JSON.stringify({ enabled: this.mcpState.enabled }), { mode: 0o600 });
      await rename(temp, join(this.storage, 'mcp.json'));
    }
    this.push();
  }
  private async handle(message: Record<string, unknown>) {
    if (this.disposed) return;
    const action = String(message.action ?? '');
    const payload = (message.payload ?? {}) as Record<string, unknown>;
    if (action === 'ready') {
      this.sentScenePage = undefined;
      this.sentSceneDetail = undefined;
      this.sentSelected = undefined;
      this.sentPreview = undefined;
      this.push();
      return;
    }
    await this.initialize();
    if (action === 'scenes.actions.run') {
      await this.executeSceneActionTool(
        'run_scene_action',
        parseTool('run_scene_action', { ...payload, sessionId: this.mcpSessionId }),
      );
      return;
    }
    if (action === 'scenes.actions.cancel') {
      this.workflows.cancel(String(payload.runId));
      return;
    }
    if (action === 'scenes.query') {
      this.sceneQueryRequestId = Number(payload.requestId ?? 0);
      this.sceneQuery = {
        offset: Number(payload.offset ?? 0),
        limit: Number(payload.limit ?? 50),
        search: String(payload.search ?? ''),
      };
      this.push();
      return;
    }
    if (action === 'scenes.resource') {
      const sceneId = String(payload.sceneId),
        id = String(payload.id);
      const resource =
        payload.kind === 'actions'
          ? await this.store.getAction(sceneId, id)
          : await this.store.getRule(sceneId, payload.kind === 'ws' ? 'ws' : 'http', id);
      const value = structuredClone(resource.value);
      if (payload.kind === 'actions')
        for (const spec of Object.values((value as import('./workflows/model').SceneAction).inputs ?? {}))
          if (spec.secret && spec.default !== undefined) spec.default = '[REDACTED]';
      void this.panel?.webview.postMessage({
        type: 'scene.resource',
        resource: { ...resource, value },
        requestId: payload.requestId,
      });
      return;
    }
    if (action === 'scenes.migrate') {
      const report = await migrateScenes(this.project.rulesDirectory, payload.apply === true);
      if (payload.apply) await this.scenes.initialize();
      void this.panel?.webview.postMessage({ type: 'scene.migration', report });
      this.push();
      return;
    }
    if (action === 'scenes.open') {
      await vscode.window.showTextDocument(vscode.Uri.file(this.scenes.detail?.file ?? this.store.file), {
        preview: false,
      });
      return;
    }
    if (action === 'tests.action') {
      const sceneId = String(payload.sceneId),
        actionId = String(payload.actionId);
      let detail;
      try {
        detail = this.store.getScene(sceneId);
      } catch {
        /* Return a missing reference. */
      }
      void this.panel?.webview.postMessage({
        type: 'test.action',
        requestId: payload.requestId,
        sceneId,
        actionId,
        sceneName: detail?.name,
        action: detail?.actions.find((item) => item.id === actionId) ?? null,
      });
      return;
    }
    if (action === 'tests.chooseBusiness') return this.chooseBusinessSuites(payload);
    if (action === 'tests.refresh') {
      await this.refreshTests(true);
      return;
    }
    if (action === 'tests.cleanup') {
      if (this.tests.snapshot.activeRunId || this.realBatchId)
        throw new Error('请先取消或等待当前测试结束。');
      for (const id of this.testEnvironments.keys()) await this.cleanupTest(id);
      return;
    }
    if (action === 'tests.resume') {
      await this.executeTestTool(
        'resume_test_run',
        parseTool('resume_test_run', { ...payload, sessionId: this.mcpSessionId }),
      );
      return;
    }
    if (action === 'tests.run') {
      await this.executeTestTool(
        'run_test',
        parseTool('run_test', { ...payload, sessionId: this.mcpSessionId }),
      );
      return;
    }
    if (action === 'tests.manual') {
      const guide = await ensureProjectDocs(this.project.directory);
      await vscode.window.showTextDocument(vscode.Uri.file(guide), { preview: false });
      return;
    }
    if (action === 'tests.monkey') {
      await vscode.commands.executeCommand('flutterPilot.openTestCenter', this.folder.uri.fsPath, 'monkey');
      return;
    }
    if (action === 'tests.open') {
      if (this.testStore.file.endsWith('index.json')) {
        await vscode.window.showTextDocument(vscode.Uri.file(this.testStore.file), { preview: false });
        return;
      }
      try {
        await writeFile(this.testStore.file, JSON.stringify({ version: 2, tests: [] }, null, 2) + '\n', {
          flag: 'wx',
          mode: 0o600,
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      await vscode.window.showTextDocument(vscode.Uri.file(this.testStore.file), { preview: false });
      return;
    }
    if (
      this.workflowOwner &&
      ['vm.disconnect', 'vm.connect', 'vm.discovery.connect', 'connection.mode', 'mcp.probe'].includes(action)
    )
      throw new Error('流程正在运行，请先取消流程再更改连接或探测 UI。');
    if (
      this.mcpAppLaunch.status().busy &&
      /^(scenes\.(?!select|open)|rules\.(?!open|export)|ws\.|vm\.|connection\.|automation\.|project.reload|launch\.(?:start|stop)|install$|start$|stop$|proxy.stop|setLan$|selectHost$|connectAndroid$|setup\.)/.test(
        action,
      )
    )
      this.ensureAppLaunchIdle();
    if (
      this.workflows.snapshot.activeRunId &&
      /^(scenes\.(?!select|open)|rules\.(?!open|export)|ws\.(rules\.(?!open)|capture|mock|push|send|clear|rescan)|vm\.(capture|rescan)|project.reload|launch\.(?:start|stop)|install$|start$|stop$|proxy.stop|setLan$|selectHost$|connectAndroid$|setup\.(apply|revert))/.test(
        action,
      )
    )
      throw new Error('场景操作运行期间不能修改网络环境，请先取消或等待完成。');
    if (
      (this.tests.snapshot.activeRunId || this.testEnvironments.size) &&
      /^(scenes\.(?!select)|rules\.|ws\.(rules\.|capture|mock|push|send|clear|rescan)|vm\.(capture|rescan)|history\.(delete|clear)|project.reload|install$|start$|stop$|proxy.stop|setLan$|selectHost$|connectAndroid$|setup\.(apply|revert))/.test(
        action,
      )
    )
      throw new Error('测试环境尚未释放，请先取消、等待完成或恢复测试环境。');
    if (action === 'screenshot.capture') {
      await this.screenshot();
      return;
    }
    if (action === 'start') {
      if (this.mode === 'vm') throw new Error('请输入 Flutter VM WS 并点击“连接 VM”。');
      await this.operation(async () => {
        await this.ensureEngine();
        await this.startInternal();
        await this.reloadHistory();
      });
      return;
    }
    if (action === 'stop') {
      await this.operation(() => this.stopInternal());
      return;
    }
    await this.operation(async () => {
      if (
        (action.startsWith('rules.') || action.startsWith('ws.rules.')) &&
        typeof payload.sceneId === 'string' &&
        payload.sceneId !== this.scenes.selected?.id
      )
        throw new Error('目标场景已切换，请重新打开规则编辑器');
      switch (action) {
        case 'browser.runSceneOnNewPage': {
          // A single explicit UI click creates only an owned browser page, never attaches to daily Chrome.
          const url = browserUrl(String(payload.url ?? ''));
          const args = parseTool('run_scene_action', {
            sessionId: this.mcpSessionId,
            sceneId: payload.sceneId,
            actionId: payload.actionId,
            inputs: payload.inputs,
            backend: 'auto',
          });
          const context = await this.browser.execute('create_browser_context', { headless: false });
          const target = { runtimeId: context.runtimeId, generation: context.generation };
          let page;
          try {
            page = await this.browser.execute('open_browser_page', { target, url });
          } catch (error) {
            await this.browser.execute('close_browser_context', { target }).catch(() => undefined);
            throw error;
          }
          const pageTarget = { ...target, pageId: page.pageId };
          const result = await this.browser.execute('run_scene_action', { ...args, target: pageTarget });
          void this.panel?.webview.postMessage({
            type: 'browser.result',
            tool: 'run_scene_action',
            target: pageTarget,
            result,
          });
          break;
        }
        case 'browser.call': {
          const tool = String(payload.tool);
          if (
            !Object.hasOwn(browserMcpTools, tool) &&
            !Object.hasOwn(webUiTools, tool) &&
            !Object.hasOwn(sceneActionMcpTools, tool) &&
            !Object.hasOwn(testMcpTools, tool) &&
            !['get_ws_connections', 'get_ws_messages', 'set_capture_enabled'].includes(tool)
          )
            throw new Error('Unknown browser tool');
          const args = parseTool(tool, { sessionId: this.mcpSessionId, ...((payload.args as object) ?? {}) });
          const result = await this.browser.execute(tool, args);
          void this.panel?.webview.postMessage({ type: 'browser.result', tool, target: args.target, result });
          break;
        }
        case 'scenes.reload': {
          const result = await this.mcpNetwork.reload();
          this.sentScenePage = undefined;
          this.sentSceneDetail = undefined;
          if ('error' in result) throw new Error(result.error || '场景刷新失败');
          break;
        }
        case 'scenes.select':
          this.sceneRequestId = Number(payload.requestId ?? 0);
          this.scenes.select(String(payload.id));
          break;
        case 'scenes.activate':
          await this.scenes.activate(String(payload.id));
          break;
        case 'scenes.deactivate':
          await this.scenes.activate(null);
          break;
        case 'scenes.create':
          await this.scenes.create(String(payload.name ?? '新场景'));
          break;
        case 'scenes.duplicate': {
          const pkg = await this.store.exportPackage([String(payload.id)]);
          const ids = await this.store.importPackage(pkg);
          if (!ids[0]) throw new Error('复制场景失败，未返回新场景 ID。');
          this.scenes.select(ids[0]);
          break;
        }
        case 'scenes.rename':
          await this.scenes.rename(
            String(payload.id),
            String(payload.name ?? ''),
            String(payload.expectedHash),
          );
          break;
        case 'scenes.delete': {
          const answer = await vscode.window.showWarningMessage(
            '删除场景？激活场景将同时停用，原资源目录保留供恢复。',
            { modal: true },
            '删除场景',
          );
          if (answer === '删除场景')
            await this.scenes.remove(String(payload.id), String(payload.expectedHash));
          break;
        }
        case 'automation.inspect':
        case 'automation.setup':
        case 'automation.connect':
        case 'automation.disconnect': {
          this.ensureTestCleanupComplete();
          const tool = {
            'automation.inspect': 'get_automation_status',
            'automation.setup': 'setup_automation',
            'automation.connect': 'connect_device',
            'automation.disconnect': 'disconnect_device',
          }[action]!;
          const result = await this.automation.execute(
            tool,
            parseTool(tool, { ...payload, sessionId: this.mcpSessionId }),
          );
          if (!result.ok) throw new Error(result.message);
          break;
        }
        case 'memory.copyViktor':
          await vscode.commands.executeCommand('flutterPilot.copyViktorIntegration');
          break;
        case 'memory.copyPrompt':
          await vscode.commands.executeCommand('flutterPilot.copyMemoryPrompt');
          break;
        case 'mcp.enable':
          await this.setMcpEnabled(payload.enabled === true);
          break;
        case 'mcp.inspect':
          await this.inspectMcp(payload.scope === 'global' ? 'global' : 'project');
          break;
        case 'mcp.probe':
          this.mcpState.ui = await this.ui.probe();
          break;
        case 'mcp.adapt': {
          const agent = String(payload.agent) as McpAgentId;
          if (!['claude', 'codex-cli', 'codex-app', 'cursor'].includes(agent)) throw new Error('未知 Agent');
          const scope = payload.scope === 'global' ? 'global' : 'project';
          if (!this.mcpState.enabled) await this.setMcpEnabled(true);
          else await this.publishBridge();
          const current = await this.adapters().inspect(agent, scope);
          if (current.status === 'conflict' && payload.repair !== true) {
            this.mcpState.notice = current.message;
            await this.inspectMcp(scope);
            break;
          }
          const result = await this.adapters().adapt(agent, scope, payload.repair === true);
          if (result.configured) await this.verifyBridge();
          this.mcpState.notice =
            result.message + (result.configured ? ' 桥接握手自检通过；等待目标客户端实际加载。' : '');
          await this.inspectMcp(scope);
          break;
        }
        case 'mcp.remove': {
          const agent = String(payload.agent) as McpAgentId;
          if (!['claude', 'codex-cli', 'codex-app', 'cursor'].includes(agent)) throw new Error('未知 Agent');
          const scope = payload.scope === 'global' ? 'global' : 'project';
          const result = await this.adapters().remove(agent, scope);
          this.mcpState.notice = result.message;
          await this.inspectMcp(scope);
          break;
        }
        case 'mcp.config.open': {
          const agent = String(payload.agent) as McpAgentId;
          if (!['claude', 'codex-cli', 'codex-app', 'cursor'].includes(agent)) throw new Error('未知 Agent');
          const path = this.adapters().configPath(agent, payload.scope === 'global' ? 'global' : 'project');
          await vscode.window.showTextDocument(vscode.Uri.file(path), { preview: false });
          break;
        }
        case 'ws.capture':
          if (this.mode !== 'vm') throw new Error('WS 采集仅支持 VM 模式');
          await this.scenes.setCapture('ws', payload.enabled === true);
          break;
        case 'ws.rescan':
          await this.vm.websocket.rescan();
          break;
        case 'ws.query': {
          const query: WsMessageQuery = { limit: 30, offset: Number(payload.offset) || 0 };
          if (typeof payload.connectionId === 'string' && payload.connectionId)
            query.connectionId = payload.connectionId;
          if (payload.direction === 'inbound' || payload.direction === 'outbound')
            query.direction = payload.direction;
          if (typeof payload.search === 'string') query.search = payload.search.slice(0, 1000);
          await this.vm.websocket.refresh(query);
          break;
        }
        case 'ws.select': {
          const selected = await this.vm.websocket.store.get(String(payload.id));
          void this.panel?.webview.postMessage({ type: 'ws.detail', message: selected ?? null });
          break;
        }
        case 'ws.push':
          if (typeof payload.text !== 'string') throw new Error('推送正文必须为文本');
          await this.vm.websocket.push(String(payload.connectionId), payload.text);
          break;
        case 'ws.clear': {
          const confirmed = await vscode.window.showWarningMessage(
            '清空 WS 消息历史？此操作不关闭连接或删除规则。',
            { modal: true },
            '清空',
          );
          if (confirmed === '清空') {
            await this.vm.websocket.store.clear(
              typeof payload.connectionId === 'string' ? payload.connectionId : undefined,
            );
            await this.vm.websocket.refresh();
            void this.panel?.webview.postMessage({ type: 'ws.detail', message: null });
          }
          break;
        }
        case 'ws.rules.open':
          await vscode.window.showTextDocument(vscode.Uri.file(this.store.file), { preview: false });
          break;
        case 'ws.rules.save':
        case 'ws.rules.toggle':
        case 'ws.rules.delete':
        case 'ws.rules.duplicate':
        case 'ws.rules.move':
          if (!(await this.editTemporaryWs(action.slice('ws.rules.'.length), payload)))
            await this.editRule('ws', action.slice('ws.rules.'.length), payload);
          break;
        case 'project.open': {
          await this.project.reload();
          const file =
            payload.kind === 'rules'
              ? this.store.file
              : payload.kind === 'launch'
                ? this.project.launchFile
                : this.project.file;
          await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
          break;
        }
        case 'project.reload': {
          const errors: string[] = [];
          const refresh = async (name: string, read: () => Promise<void>) => {
            try {
              await read();
            } catch (error) {
              errors.push(name + '：' + messageOf(error));
            }
          };
          await refresh('项目设置', async () => {
            await this.project.reload();
            this.projectSettings.autoConnectVm = this.project.config.settings?.autoConnectVm;
            if (this.projectSettings.autoConnectVm === undefined) delete this.projectSettings.autoConnectVm;
            this.updateVmAutoConnect();
          });
          await refresh('启动配置', async () => {
            await this.projectLaunch.reload();
          });
          this.monkeyIgnore = await readMonkeyIgnoreEditor(this.project.directory);
          this.monkeySettings = await readMonkeySettingsEditor(this.project.directory);
          await refresh('场景', async () => {
            const result = await this.mcpNetwork.reload();
            this.sentScenePage = undefined;
            this.sentSceneDetail = undefined;
            if ('error' in result) throw new Error(result.error || '场景刷新失败');
          });
          await refresh('测试用例与套件', async () => {
            await this.refreshTests();
            if (this.testError) throw new Error(this.testError);
          });
          this.projectNotice = errors.length
            ? errors.join('；')
            : '已刷新项目、启动配置、场景、测试用例、套件和 Monkey 配置。仅修改接入方式或启动时采集参数时，需重新加载窗口使这些设置生效。';
          if (errors.length) throw new Error(this.projectNotice);
          break;
        }
        case 'monkey.settings.reload':
          this.monkeySettings = await readMonkeySettingsEditor(this.project.directory);
          break;
        case 'monkey.settings.save': {
          const { settings, revision } = payload;
          if (typeof revision !== 'string') throw new Error('请先读取 Monkey 配置。');
          const file = join(this.project.directory, monkeySettingsFile);
          if (vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath === file && doc.isDirty))
            throw new Error('请先保存编辑器中的 Monkey 配置，再回到工作台重新读取。');
          this.monkeySettings = await saveMonkeySettings(this.project.directory, settings, revision);
          break;
        }
        case 'monkey.settings.open': {
          const file = await safePath(this.project.directory, monkeySettingsFile);
          this.monkeySettings = await readMonkeySettingsEditor(this.project.directory);
          if (!this.monkeySettings.hasFile) {
            const { settings, revision, error } = this.monkeySettings;
            if (!settings || !revision) throw new Error(error ?? '无法读取 Monkey 配置。');
            this.monkeySettings = await saveMonkeySettings(this.project.directory, settings, revision);
          }
          await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
          break;
        }
        case 'monkey.plan':
        case 'monkey.run': {
          this.monkeyRunMessage = undefined;
          const method =
            action === 'monkey.plan'
              ? payload.quick === true
                ? 'plan_quick_monkey'
                : 'preflight_monkey'
              : payload.quick === true
                ? 'quick_run_monkey'
                : 'run_monkey';
          const request = JSON.stringify([payload.quick === true, payload.request]);
          const confirmedPlanHash =
            action === 'monkey.run' && this.monkeyPreview?.request === request
              ? this.monkeyPreview.hash
              : undefined;
          this.monkeyPreview = undefined;
          const result = await this.executeMonkeyTool(
            method,
            parseTool(method, {
              ...(payload.request as object),
              sessionId: this.mcpSessionId,
              ...(confirmedPlanHash ? { confirmedPlanHash } : {}),
            }),
            AbortSignal.timeout(55000),
          );
          if (result && typeof result === 'object') {
            if ('runId' in result)
              this.monkeyRunMessage = `任务 ${result.runId} · ${'status' in result ? result.status : '已找到'}`;
            else {
              const profile = 'profile' in result ? result.profile : result;
              const runtime = 'runtime' in profile ? profile.runtime : '';
              const mode = 'mode' in profile ? profile.mode : '';
              const device = 'device' in result ? result.device : '';
              if ('definitionHash' in result) this.monkeyPreview = { request, hash: result.definitionHash };
              const review = 'review' in result ? result.review : [];
              this.monkeyRunMessage = [
                ['检查完成', runtime, mode, device].filter(Boolean).join(' · '),
                ...review,
              ].join('\n');
            }
          }
          break;
        }
        case 'monkey.ignore.reload':
          this.monkeyIgnore = await readMonkeyIgnoreEditor(this.project.directory);
          break;
        case 'monkey.ignore.save': {
          const { text, revision } = payload;
          if (typeof text !== 'string' || (revision !== null && typeof revision !== 'string'))
            throw new Error('请先读取 Monkey 忽略配置。');
          const file = join(this.project.directory, monkeyIgnoreFile);
          if (vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath === file && doc.isDirty))
            throw new Error('请先保存编辑器中的 Monkey 忽略配置，再回到工作台重新读取。');
          this.monkeyIgnore = await saveMonkeyIgnoreFile(this.project.directory, text, revision);
          break;
        }
        case 'monkey.ignore.open': {
          const file = await safePath(this.project.directory, monkeyIgnoreFile);
          this.monkeyIgnore = await readMonkeyIgnoreEditor(this.project.directory);
          if (this.monkeyIgnore.revision === null) {
            const created = await saveMonkeyIgnoreFile(this.project.directory, '{}', null);
            this.monkeyIgnore = { targets: created.targets, revision: created.revision };
          }
          if (this.monkeyIgnore.revision === undefined) throw new Error(this.monkeyIgnore.error);
          await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
          break;
        }
        case 'web.register': {
          this.ensureEnvironmentMutable();
          await this.project.registerWeb({ url: payload.url, root: payload.root ?? '.' });
          this.mode = 'proxy';
          this.updateVmAutoConnect();
          this.selected = undefined;
          this.history = { items: [], total: 0 };
          this.apis = [];
          this.apiTotal = 0;
          await this.scenes.reload();
          this.sentScenePage = undefined;
          this.sentSceneDetail = undefined;
          this.projectNotice =
            'Web 本地入口已保存。显式准备代理后，将专用浏览器代理指向实际监听端口；不会自动导航或修改系统代理。';
          break;
        }
        case 'launch.reload':
          await this.projectLaunch.reload();
          break;
        case 'launch.start':
          await this.projectLaunch.start(String(payload.profileId ?? ''));
          break;
        case 'launch.restart':
          await this.projectLaunch.restart(String(payload.profileId ?? ''), String(payload.conflictId ?? ''));
          break;
        case 'launch.stop':
          await this.projectLaunch.stop();
          break;
        case 'launch.openMock':
          await this.openLaunchMock();
          break;
        case 'launch.copyMock':
          await this.copyLaunchMock();
          break;
        case 'connection.mode': {
          const mode = payload.mode === 'vm' ? 'vm' : 'proxy';
          if (mode === this.mode) break;
          if (this.proxyActive && this.engine.state.status !== 'running')
            throw new Error('代理控制连接已断开，旧规则可能仍在生效。请等待重连或停止代理后再切换连接模式。');
          if (this.engine.state.status === 'running')
            await this.engine.rpc('breakpoint.setInteractive', { enabled: mode === 'proxy' && !!this.panel });
          this.mode = mode;
          this.updateVmAutoConnect();
          this.selectedApi = undefined;
          this.selected = undefined;
          this.query = { limit: 30, offset: 0 };
          this.apiQuery = { limit: 30, offset: 0 };
          this.history = { items: [], total: 0 };
          this.apis = [];
          this.apiTotal = 0;
          if (mode === 'vm') await this.vm.store.init();
          await this.saveConnection();
          await this.scenes.reload();
          this.sentScenePage = undefined;
          this.sentSceneDetail = undefined;
          await this.reloadHistory();
          break;
        }
        case 'vm.connect':
          if (this.mode !== 'vm') throw new Error('请先切换到 VM 连接模式');
          if (this.vm.state.status !== 'disconnected')
            throw new Error('VM 已连接或正在连接，请先断开当前连接后再更换地址。');
          await this.vmAuto.manualConnect();
          await this.vm.connect(String(payload.url ?? ''), this.targetRules.vm);
          await this.scenes.reconcile();
          await this.reloadHistory();
          break;
        case 'vm.discovery.connect':
          if (this.mode !== 'vm') throw new Error('请先切换到 VM 连接模式');
          await this.vmAuto.select(String(payload.id ?? ''));
          break;
        case 'vm.disconnect':
          await this.vmAuto.manualDisconnect();
          break;
        case 'vm.capture':
          await this.scenes.setCapture('http', payload.enabled === true);
          break;
        case 'vm.rescan':
          await this.vm.rescan();
          this.ruleSyncError = undefined;
          break;
        case 'proxy.stop':
          await this.stopInternal();
          break;
        case 'install':
          await this.ensureEngine();
          if (this.config().get<boolean>('autoStart', true)) await this.startInternal();
          await this.reloadHistory();
          break;
        case 'setLan': {
          const enabled = payload.enabled === true;
          if (enabled === this.lan) break;
          const wasActive = this.proxyActive;
          await this.cleanupReverses();
          await this.engine.stop();
          this.proxyActive = false;
          this.pending.clear();
          this.lan = enabled;
          this.addresses = devices.discoverConnectionAddresses();
          this.connectionHost = enabled
            ? (this.addresses.find((a) => a.host !== '127.0.0.1')?.host ?? '127.0.0.1')
            : '127.0.0.1';
          await this.ensureEngine();
          if (wasActive) {
            await this.engine.rpc('proxy.start', {});
            await this.health();
          }
          await this.saveConnection();
          break;
        }
        case 'selectHost':
          if (this.addresses.some((a) => a.host === payload.host)) {
            this.connectionHost = String(payload.host);
            await this.saveConnection();
          }
          break;
        case 'devices': {
          const result = await devices.discoverDevices();
          this.discovered = result.devices;
          result.diagnostics.forEach((x) => this.log(x));
          break;
        }
        case 'connectAndroid': {
          this.requireEngine();
          if (!this.proxyActive) throw new Error('请先启动代理。');
          const id = String(payload.id);
          if (!this.discovered.some((d) => d.id === id && d.platform === 'android' && d.state === 'device'))
            throw new Error('请刷新并选择已授权的 Android 设备。');
          const port = this.engine.state.proxyPort!;
          if (await devices.createAndroidReverse(id, port)) this.ownedReverses.push({ serial: id, port });
          this.connectionHost = '127.0.0.1';
          if (!this.connectionDevices.includes(id)) this.connectionDevices.push(id);
          await this.saveConnection();
          this.log(
            `Android USB 已连接。运行 Flutter 时添加 --dart-define=FLUTTER_PILOT_PROXY=127.0.0.1:${port}`,
          );
          break;
        }
        case 'rules.save':
        case 'rules.toggle':
        case 'rules.delete':
        case 'rules.duplicate':
        case 'rules.move':
          await this.editRule('http', action.slice('rules.'.length), payload);
          break;
        case 'rules.import': {
          const uris = await vscode.window.showOpenDialog({
            canSelectMany: false,
            filters: { 'Mock 场景': ['json'] },
            title: '导入场景（追加，不改变激活场景）',
          });
          if (!uris?.[0]) break;
          await this.store.importPackage(JSON.parse(await readFile(uris[0].fsPath, 'utf8')));
          await this.scenes.reload();
          break;
        }
        case 'rules.export': {
          const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(join(this.folder.uri.fsPath, 'flutter-pilot.scenes.json')),
            filters: { 'Mock 场景': ['json'] },
          });
          if (uri)
            await writeFile(uri.fsPath, JSON.stringify(await this.store.exportPackage(), null, 2), 'utf8');
          break;
        }
        case 'history.query': {
          this.requireHistory();
          const q = payload as HistoryQuery;
          this.query = {
            host: typeof q.host === 'string' ? q.host : undefined,
            path: typeof q.path === 'string' ? q.path : undefined,
            search: typeof q.search === 'string' ? q.search : undefined,
            method: typeof q.method === 'string' ? q.method : undefined,
            status: typeof q.status === 'number' ? q.status : undefined,
            mocked: typeof q.mocked === 'boolean' ? q.mocked : undefined,
            ruleId: typeof q.ruleId === 'string' ? q.ruleId : undefined,
            from: typeof q.from === 'number' ? q.from : undefined,
            to: typeof q.to === 'number' ? q.to : undefined,
            limit: 30,
            offset: typeof q.offset === 'number' ? Math.max(0, Math.trunc(q.offset)) : 0,
          };
          await this.reloadHistory();
          break;
        }
        case 'api.query': {
          this.requireHistory();
          this.apiQuery = {
            search: typeof payload.search === 'string' ? payload.search.slice(0, 1000) : undefined,
            method: typeof payload.method === 'string' ? payload.method.slice(0, 32) : undefined,
            limit: 30,
            offset:
              typeof payload.offset === 'number' && Number.isFinite(payload.offset)
                ? Math.max(0, Math.trunc(payload.offset))
                : 0,
          };
          await this.reloadHistory();
          break;
        }
        case 'api.select': {
          this.requireHistory();
          const { method, host, path } = payload;
          if ([method, host, path].some((value) => typeof value !== 'string'))
            throw new Error('API 标识无效');
          this.selectedSource = 'apis';
          this.selectedApi = { method: method as string, host: host as string, path: path as string };
          this.selected = undefined;
          await this.refreshSelectedApi();
          break;
        }
        case 'api.delete': {
          this.requireHistory();
          const { method, host, path } = payload;
          if ([method, host, path].some((value) => typeof value !== 'string'))
            throw new Error('API 标识无效');
          const answer = await vscode.window.showWarningMessage(
            `从 API 目录移除 ${method} ${host}${path}？请求历史会保留，之后再次调用会重新发现。`,
            { modal: true },
            '移除 API',
          );
          if (answer === '移除 API') {
            await this.historyCall('api.delete', { method, host, path });
            if (
              this.selectedApi &&
              this.selectedApi.method === method &&
              this.selectedApi.host === host &&
              this.selectedApi.path === path
            ) {
              this.selectedApi = undefined;
              this.selected = undefined;
            }
            await this.reloadHistory();
          }
          break;
        }
        case 'history.select':
          this.requireHistory();
          this.selectedSource = 'history';
          this.selectedApi = undefined;
          this.selected = await this.historyCall<HistoryEntry>('history.get', { id: payload.id });
          break;
        case 'history.update':
          this.requireHistory();
          await this.historyCall('history.update', {
            id: payload.id,
            note: payload.note,
            tags: payload.tags,
          });
          if (this.selected?.id === payload.id)
            this.selected = await this.historyCall<HistoryEntry>('history.get', { id: payload.id });
          await this.reloadHistory();
          break;
        case 'history.delete':
          this.requireHistory();
          await this.historyCall('history.delete', { ids: [payload.id] });
          if (this.selected?.id === payload.id) this.selected = undefined;
          await this.reloadHistory();
          break;
        case 'history.clear': {
          this.requireHistory();
          const answer = await vscode.window.showWarningMessage(
            '清空当前项目的全部 HTTP 请求历史（包含筛选外记录）？API 目录和 Mock 规则会保留。',
            { modal: true },
            '清空历史',
          );
          if (answer === '清空历史') {
            await this.historyCall('history.clear', {});
            this.selectedApi = undefined;
            this.selected = undefined;
            await this.reloadHistory();
          }
          break;
        }
        case 'history.toRule': {
          this.requireHistory();
          if (!['mock', 'request', 'response', 'redirect'].includes(String(payload.kind)))
            throw new Error('未知规则模板');
          const record = await this.historyCall<HistoryEntry>('history.get', { id: payload.id });
          const rule = ruleFromHistory(record, payload.kind as 'mock', randomUUID());
          void this.panel?.webview.postMessage({ type: 'editRule', rule });
          break;
        }
        case 'breakpoint.resolve': {
          this.requireEngine();
          if (!this.pending.has(String(payload.id))) throw new Error('断点已结束或客户端已取消。');
          await this.engine.rpc('breakpoint.resolve', {
            id: payload.id,
            action: payload.action,
            patch: payload.patch,
          });
          break;
        }
        case 'setup.inspect':
          this.inspection = await setup.inspectFlutterProject(this.folder.uri.fsPath);
          break;
        case 'setup.preview': {
          this.requireEngine();
          this.inspection = await setup.inspectFlutterProject(this.folder.uri.fsPath);
          const candidate = this.inspection.candidates.find((c) => c.id === payload.id);
          if (!candidate) throw new Error('初始化位置已变化，请重新检测');
          const h = await this.engine.rpc<{ caCertPath: string }>('health', {});
          const pem = await readFile(h.caCertPath, 'utf8');
          this.preview = await setup.prepareSetup(this.folder.uri.fsPath, candidate, pem);
          for (const file of this.preview.files) {
            const before = vscode.Uri.from({
              scheme: 'flutter-pilot-preview',
              path: `/${this.preview.id}/before/${file.path.split('/').at(-1)}`,
            });
            const after = vscode.Uri.from({
              scheme: 'flutter-pilot-preview',
              path: `/${this.preview.id}/after/${file.path.split('/').at(-1)}`,
            });
            previewDocuments.set(before.toString(), file.before ?? '');
            previewDocuments.set(after.toString(), file.after);
            await vscode.commands.executeCommand(
              'vscode.diff',
              before,
              after,
              `Flutter Pilot 接入预览 · ${file.path.split('/').at(-1)}`,
            );
          }
          break;
        }
        case 'setup.apply': {
          if (!this.preview || this.preview.id !== payload.id) throw new Error('预览已过期，请重新生成。');
          const dirty = this.preview.files.find((f) =>
            vscode.workspace.textDocuments.some((d) => d.uri.fsPath === f.path && d.isDirty),
          );
          if (dirty) throw new Error(`请先保存 ${dirty.path}，再重新生成预览。`);
          const result = await setup.applySetup(this.preview);
          this.log(`已应用接入配置：${result.files.join('、')}`);
          this.preview = undefined;
          this.inspection = await setup.inspectFlutterProject(this.folder.uri.fsPath);
          break;
        }
        case 'setup.revert': {
          const result = await setup.revertSetup(this.folder.uri.fsPath);
          this.log(
            `接入撤销：${result.reverted.length} 个文件恢复，${result.preserved.length} 个后续编辑的文件保留。`,
          );
          this.preview = undefined;
          this.inspection = await setup.inspectFlutterProject(this.folder.uri.fsPath);
          break;
        }
        case 'ca.open': {
          this.requireEngine();
          const h = await this.engine.rpc<{ caCertPath: string }>('health', {});
          await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(h.caCertPath));
          break;
        }
        case 'log.clear':
          this.logs = [];
          break;
        case 'error.dismiss':
          this.lastError = undefined;
          break;
        default:
          throw new Error(`未知操作：${action}`);
      }
    });
  }
  private html() {
    const nonce = randomBytes(16).toString('base64');
    const script = this.panel!.webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js'),
    );
    const css = this.panel!.webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.css'),
    );
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src ${this.panel!.webview.cspSource};script-src 'nonce-${nonce}';font-src ${this.panel!.webview.cspSource};img-src ${this.panel!.webview.cspSource} data:;"><link rel="stylesheet" href="${css}"><title>Flutter Pilot</title></head><body><div id="root"></div><script nonce="${nonce}" src="${script}"></script></body></html>`;
  }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    ++this.mcpGeneration;
    this.mcpAppLaunch.dispose();
    await this.localBrowserMock?.stop();
    this.localBrowserMock = undefined;
    await this.projectLaunch.dispose();
    await this.workflows.dispose();
    await this.tests.dispose();
    this.testObserver.close();
    this.ui.invalidate();
    await this.mcpServer?.stop().catch(() => undefined);
    await this.automation.dispose();
    await this.browser.dispose();
    await this.ui.dispose();
    this.vmAuto.dispose();
    for (const scenes of Object.values(this.sceneControllers)) scenes.dispose();
    if (this.sceneTimer) clearTimeout(this.sceneTimer);
    if (this.historyTimer) clearTimeout(this.historyTimer);
    if (this.eventTimer) clearTimeout(this.eventTimer);
    await this.vm.dispose().catch((e) => output.appendLine(messageOf(e)));
    await this.engine.stop().catch((e) => output.appendLine(messageOf(e)));
    await this.cleanupReverses();
    this.panel?.dispose();
    this.panel = undefined;
    this.onChange();
  }
}
