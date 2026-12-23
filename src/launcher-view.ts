import { modeNames, type QuickMode, type QuickPlans, type QuickSuite } from './testing/quick-modes';
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import {
  LaunchPortOccupiedError,
  type ProjectLaunchProfile,
  type ProjectLaunchSnapshot,
} from './project-launch';

export interface LauncherProfile {
  id: string;
  name: string;
  type: 'web' | 'flutter';
  detail: string;
}

export interface QuickState {
  startedAt?: number;
  durationMs?: number;
  mode?: QuickMode;
  plans?: QuickPlans;
  timeline?: QuickSuite[];
  running: boolean;
  message: string;
  report?: boolean;
  passed?: boolean;
}
export interface LauncherSession {
  loginRunId?: string;
  folder: string;
  name: string;
  recording: boolean;
  busy?: boolean;
  mode: 'vm' | 'proxy';
  connection: string;
  quick?: QuickState;
  sceneFailure?: { message: string; migrationRequired: boolean };
  launch: {
    profiles: LauncherProfile[];
    selectedProfileId?: string;
    status: ProjectLaunchSnapshot['status'];
    activeProfileId?: string;
    url?: string;
    mockUrl?: string;
    mockSceneId?: string;
    error?: string;
    portConflict?: ProjectLaunchSnapshot['portConflict'];
  };
}

export function launcherSessionFrom(input: {
  loginRunId?: string;
  folder: string;
  name: string;
  recording: boolean;
  busy?: boolean;
  mode: 'vm' | 'proxy';
  connection: string;
  quick?: QuickState;
  sceneFailure?: { message: string; migrationRequired: boolean };
  launch: ProjectLaunchSnapshot;
}): LauncherSession {
  return {
    folder: input.folder,
    name: input.name,
    recording: input.recording,
    busy: input.busy,
    mode: input.mode,
    connection: input.connection,
    quick: input.quick,
    loginRunId: input.loginRunId,
    sceneFailure: input.sceneFailure,
    launch: {
      profiles: input.launch.profiles.map(profileDetail),
      ...(input.launch.selectedProfileId ? { selectedProfileId: input.launch.selectedProfileId } : {}),
      status: input.launch.status,
      ...(input.launch.activeProfileId ? { activeProfileId: input.launch.activeProfileId } : {}),
      ...(input.launch.url ? { url: input.launch.url } : {}),
      ...(input.launch.mockUrl ? { mockUrl: input.launch.mockUrl } : {}),
      ...(input.launch.mockSceneId ? { mockSceneId: input.launch.mockSceneId } : {}),
      ...(input.launch.error ? { error: input.launch.error } : {}),
      ...(input.launch.portConflict ? { portConflict: input.launch.portConflict } : {}),
    },
  };
}

function profileDetail(profile: ProjectLaunchProfile): LauncherProfile {
  return {
    id: profile.id,
    name: profile.name,
    type: profile.type,
    detail:
      profile.type === 'web'
        ? `${profile.packageManager} run ${profile.script} · ${profile.url}${profile.mockSceneId ? ` · Mock: ${profile.mockSceneId}` : ''}`
        : `Debug 配置：${profile.configuration ?? '自动选择唯一配置'}`,
  };
}

export interface LauncherActions {
  resumeLogin: (folder: string, runId: string) => Promise<unknown>;
  sessions: () => LauncherSession[];
  open: () => Promise<unknown>;
  quick: (folder: string, report: boolean, mode?: unknown) => Promise<void>;
  migrate: (folder: string) => Promise<void>;
  screenshot: () => Promise<unknown>;
  start: (folder: string, profileId: string) => Promise<void>;
  restart: (folder: string, profileId: string, conflictId: string) => Promise<void>;
  stop: (folder: string) => Promise<void>;
  refreshProject: (folder: string) => Promise<void>;
  reload: (folder: string) => Promise<void>;
  edit: (folder: string) => Promise<void>;
  openMock: (folder: string) => Promise<void>;
  copyMock: (folder: string) => Promise<void>;
}

/** Sidebar status and project launch. Opening this view does not open the workbench. */
export class LauncherView implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private actionError?: string;

  constructor(
    private readonly actions: LauncherActions,
    private readonly extensionVersion?: string,
  ) {}

  register(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider('flutterPilot.launcher', this, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
    );
  }

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = launcherHtml(webviewView.webview.cspSource);
    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      void this.onMessage(message);
    });
    webviewView.onDidDispose(() => {
      if (this.view === webviewView) this.view = undefined;
    });
    this.refresh();
  }

  refresh() {
    void this.view?.webview.postMessage({
      type: 'launcher',
      extensionVersion: this.extensionVersion,
      sessions: this.actions.sessions(),
      ...(this.actionError ? { actionError: this.actionError } : {}),
    });
  }

  private async onMessage(message: unknown) {
    const command = readCommand(message);
    if (!command || command.action === 'ready') {
      this.refresh();
      return;
    }
    try {
      this.actionError = undefined;
      if (command.action === 'open') await this.actions.open();
      else if (command.action === 'screenshot') await this.actions.screenshot();
      else if (command.action === 'quick.run' || command.action === 'quick.report')
        await this.actions.quick(requireFolder(command), command.action === 'quick.report', command.mode);
      else if (command.action === 'tests.resume' && command.runId)
        await this.actions.resumeLogin(requireFolder(command), command.runId);
      else if (command.action === 'scene.migrate') await this.actions.migrate(requireFolder(command));
      else if (command.action === 'launch.start')
        await this.actions.start(requireFolder(command), requireProfile(command));
      else if (command.action === 'launch.restart' && command.conflictId)
        await this.actions.restart(requireFolder(command), requireProfile(command), command.conflictId);
      else if (command.action === 'launch.stop') await this.actions.stop(requireFolder(command));
      else if (command.action === 'project.reload') await this.actions.refreshProject(requireFolder(command));
      else if (command.action === 'launch.reload') await this.actions.reload(requireFolder(command));
      else if (command.action === 'launch.edit') await this.actions.edit(requireFolder(command));
      else if (command.action === 'launch.openMock') await this.actions.openMock(requireFolder(command));
      else if (command.action === 'launch.copyMock') await this.actions.copyMock(requireFolder(command));
      else return;
    } catch (error) {
      if (!(error instanceof LaunchPortOccupiedError)) {
        this.actionError = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(this.actionError);
      }
    }
    this.refresh();
  }
}

function requireFolder(command: LauncherCommand) {
  if (!command.folder) throw new Error('缺少项目路径');
  return command.folder;
}

function requireProfile(command: LauncherCommand) {
  if (!command.profileId) throw new Error('请选择启动项');
  return command.profileId;
}

interface LauncherCommand {
  runId?: string;
  mode?: unknown;
  action: string;
  folder?: string;
  profileId?: string;
  conflictId?: string;
}

function readCommand(message: unknown): LauncherCommand | undefined {
  if (!message || typeof message !== 'object') return;
  const value = message as Record<string, unknown>;
  if (typeof value.action !== 'string' || value.action.length > 64) return;
  const folder = typeof value.folder === 'string' && value.folder.length <= 4096 ? value.folder : undefined;
  const profileId =
    typeof value.profileId === 'string' && value.profileId.length <= 64 ? value.profileId : undefined;
  const conflictId =
    typeof value.conflictId === 'string' && value.conflictId.length === 36 ? value.conflictId : undefined;
  const runId = typeof value.runId === 'string' && value.runId.length <= 128 ? value.runId : undefined;
  return { mode: value.mode, action: value.action, folder, profileId, conflictId, runId };
}

function launcherHtml(cspSource: string) {
  const nonce = randomBytes(16).toString('hex');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { margin: 0; padding: 12px 16px 20px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: 13px; line-height: 1.45; }
  p { margin: 0 0 8px; }
  .lead { margin-bottom: 12px; }
  .card { margin: 0 0 12px; }
  h2 { margin: 0 0 6px; font-size: 13px; font-weight: 600; }
  h2 { display: flex; align-items: center; justify-content: space-between; gap: 6px; overflow-wrap: anywhere; }
  button.refresh { display: grid; padding: 4px; color: inherit; background: transparent; }
  button.refresh:hover { background: var(--vscode-toolbar-hoverBackground); }
  .version { font-size: 11px; overflow-wrap: anywhere; }
  .status, .note, .detail, .version { color: var(--vscode-descriptionForeground); }
  .error { color: var(--vscode-errorForeground); }
  label { display: block; margin: 0 0 8px; }
  select, button { box-sizing: border-box; font: inherit; }
  select { width: 100%; margin-top: 4px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 4px 6px; }
  button { border: 0; border-radius: 2px; padding: 6px 10px; cursor: pointer; }
  button:disabled { opacity: 0.55; cursor: default; }
  button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.block { display: block; width: 100%; margin: 0 0 8px; }
  .row { display: flex; gap: 8px; margin: 0 0 8px; }
  .row button { flex: 1; }
  .tag { display: inline-block; margin-right: 4px; padding: 0 4px; border: 1px solid var(--vscode-descriptionForeground); font-size: 11px; }
</style>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const root = document.getElementById('root');
  const chosen = new Map();
  const statusText = { idle: '未启动', starting: '启动中', running: '运行中', stopping: '停止中', failed: '失败' };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, className, disabled, onClick) => {
    const node = el('button', className, label);
    node.type = 'button';
    node.disabled = disabled;
    node.addEventListener('click', onClick);
    return node;
  };
  const choices=new Map(); const names=${JSON.stringify(modeNames)};
  const render = (data) => {
    if (!data || data.type !== 'launcher') return;
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const nodes = [el('p', 'lead', 'Flutter 运行时调试与 Agent 联调工作台。')];
    if (!sessions.length) nodes.push(el('p', 'status', '尚未读取到项目会话。打开受信任的本地 Flutter 或 Web 工作区后，这里会显示连接状态和启动项。'));
    if (data.actionError) nodes.push(el('p', 'error', data.actionError));
    for (const session of sessions) {
      const card = el('section', 'card');
      const heading = el('h2', '', session.name || '项目');
      const refresh = button('', 'refresh', session.busy || !!session.quick?.running, () => {
        refresh.disabled = true;
        vscode.postMessage({ action: 'project.reload', folder: session.folder });
      });
      refresh.title = '刷新全部（项目设置、启动配置、场景、测试用例与套件）';
      refresh.setAttribute('aria-label', '刷新全部 · ' + session.name);
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('width', '16');
      icon.setAttribute('height', '16');
      icon.setAttribute('aria-hidden', 'true');
      const arrow = document.createElementNS(icon.namespaceURI, 'path');
      arrow.setAttribute('d', 'M14 1v5H9 M14 6a6 6 0 1 0 0 4');
      arrow.setAttribute('fill', 'none');
      arrow.setAttribute('stroke', 'currentColor');
      arrow.setAttribute('stroke-width', '1.5');
      icon.append(arrow);
      refresh.append(icon);
      heading.append(refresh);
      card.append(heading);
      const launch = session.launch || { profiles: [], status: 'idle' };
      const status = el('p', 'status', (session.recording ? '记录中' : '未记录') + ' · ' + (session.connection || '未连接') + ' · 启动' + (statusText[launch.status] || '未读取'));
      status.setAttribute('role', 'status');
      card.append(status);
      if(session.loginRunId)card.append(button('已登录，继续测试','primary block',false,()=>vscode.postMessage({action:'tests.resume',folder:session.folder,runId:session.loginRunId})));
      if (session.quick) {
        const quick=session.quick;
        const selector=el('select','block'); selector.setAttribute('aria-label','测试模式');
        for(const key of Object.keys(names)){
          if(key!=='business'&&!quick.plans?.[key])continue;
          const option=el('option','',names[key]+(quick.plans?.[key]?' · '+quick.plans[key].unique+' 条':''));option.value=key;selector.append(option);
        }
        const selected=quick.running?quick.mode:choices.get(session.folder);
        selector.value=quick.plans?.[selected]?selected:'business';selector.disabled=quick.running;
        const start=button('一键测试','primary block',quick.running,()=>vscode.postMessage({action:'quick.run',mode:selector.value,folder:session.folder}));
        const label=()=>{start.textContent=quick.running?'测试进行中…':quick.plans?.[selector.value]?.network==='real_api'?'运行真实 API 测试':'一键测试';};
        selector.onchange=()=>{choices.set(session.folder,selector.value);label();};
        label();
        if(selector.options.length>1)card.append(selector);
        card.append(start);
        const progress=el('p',quick.passed===false?'error':'detail',(quick.mode?names[quick.mode]+' · ':'')+quick.message);
        progress.setAttribute('role','status');
        card.append(progress);
        if(quick.report) card.append(button('查看测试报告','secondary block',false,()=>vscode.postMessage({action:'quick.report',folder:session.folder})));
      }
      const profiles = Array.isArray(launch.profiles) ? launch.profiles : [];
      const running = launch.status === 'starting' || launch.status === 'running' || launch.status === 'stopping';
      let select;
      if (!profiles.length) {
        card.append(el('p', 'detail', '尚未配置启动项。编辑 launch.json，添加 web 或 flutter 类型 profile 后重新读取。'));
      } else {
        const saved = chosen.get(session.folder);
        const current = profiles.some((item) => item.id === saved) ? saved
          : profiles.some((item) => item.id === launch.activeProfileId) ? launch.activeProfileId
          : profiles.some((item) => item.id === launch.selectedProfileId) ? launch.selectedProfileId
          : profiles[0].id;
        chosen.set(session.folder, current);
        const label = el('label', '', '启动项');
        select = document.createElement('select');
        select.setAttribute('aria-label', (session.name || '项目') + ' 启动项');
        for (const profile of profiles) {
          const option = el('option', '', profile.name);
          option.value = profile.id;
          select.append(option);
        }
        select.value = current;
        select.disabled = running;
        select.addEventListener('change', () => {
          chosen.set(session.folder, select.value);
          render(data);
        });
        label.append(select);
        card.append(label);
        const profile = profiles.find((item) => item.id === current);
        if (profile) {
          const detail = el('p', 'detail');
          detail.append(el('span', 'tag', profile.type === 'web' ? 'WEB' : 'FLUTTER'), document.createTextNode(' ' + (profile.detail || '')));
          card.append(detail);
        }
      }
      if (launch.mockUrl && launch.status === 'running') {
        card.append(el('p', 'status', '普通浏览器 HTTP Mock · ' + launch.mockSceneId));
        card.append(el('p', 'detail', launch.mockUrl));
        const mockActions = el('div', 'row');
        mockActions.append(
          button('打开 Mock 地址', 'primary', false, () => vscode.postMessage({ action: 'launch.openMock', folder: session.folder })),
          button('复制 Mock 地址', 'secondary', false, () => vscode.postMessage({ action: 'launch.copyMock', folder: session.folder }))
        );
        card.append(mockActions);
      } else if (launch.url && !launch.mockSceneId && (launch.status === 'running' || launch.status === 'starting')) card.append(el('p', 'detail', launch.url));
      const conflict = launch.portConflict;
      if (!conflict || conflict.profileId === select?.value) {
        if (launch.error) card.append(el('p', 'error', launch.error));
        if (conflict) card.append(button('结束进程并重新启动', 'secondary block', running, () => {
          vscode.postMessage({ action: 'launch.restart', folder: session.folder, profileId: conflict.profileId, conflictId: conflict.id });
        }));
      }
      const actions = el('div', 'row');
      actions.append(
        button('启动项目', 'primary', !select || running, () => { if (select) vscode.postMessage({ action: 'launch.start', folder: session.folder, profileId: select.value }); }),
        button('停止', 'secondary', !running, () => vscode.postMessage({ action: 'launch.stop', folder: session.folder })),
      );
      card.append(actions);
      const files = el('div', 'row');
      files.append(
        button('重新读取', 'secondary', running, () => vscode.postMessage({ action: 'launch.reload', folder: session.folder })),
        button('编辑 launch.json', 'secondary', false, () => vscode.postMessage({ action: 'launch.edit', folder: session.folder })),
      );
      card.append(files);
      if (session.sceneFailure) {
        card.append(el('p', 'error', 'Scene 加载失败：' + session.sceneFailure.message));
        if (session.sceneFailure.migrationRequired) card.append(button('迁移 Scene v1 到 v2', 'secondary block', false, () => vscode.postMessage({ action: 'scene.migrate', folder: session.folder })));
      }
      nodes.push(card);
    }
    nodes.push(button('打开工作台', 'primary block', false, () => vscode.postMessage({ action: 'open' })));
    nodes.push(button('截取 App / 长截图', 'primary block', false, () => vscode.postMessage({ action: 'screenshot' })));
    nodes.push(el('p', 'note', '请在受信任的本地 Flutter 工作区中使用。'));
    if (data.extensionVersion) nodes.push(el('p', 'version', 'Flutter Pilot v' + data.extensionVersion));
    root.replaceChildren(...nodes);
  };
  window.addEventListener('message', (event) => render(event.data));
  vscode.postMessage({ action: 'ready' });
</script>
</body>
</html>`;
}
