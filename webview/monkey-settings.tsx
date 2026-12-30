import React, { useEffect, useState } from 'react';
import { z } from 'zod';
import type { WorkbenchState } from '../src/model';
import { explorationBudget } from '../src/testing/monkey/budget';
import { defaultPlanning, monkeyRequest, quickMonkeyRequest } from '../src/testing/monkey/model';
import { monkeySettingsSchema, type MonkeySettingsDraft } from '../src/testing/monkey/settings';

type Schema = {
  type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  enum?: string[];
  const?: string | boolean;
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
  additionalProperties?: Schema | boolean;
  items?: Schema;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  maxItems?: number;
  default?: unknown;
};
type Dict = Record<string, unknown>;
type Send = (action: string, payload?: unknown) => void;
const schema = (source: z.ZodType) => z.toJSONSchema(source, { io: 'input' }) as Schema;
const project = schema(monkeySettingsSchema).properties!;
const profileSchema = project.monkeyProfiles.items!;
const requestSchemas = { quick: schema(quickMonkeyRequest), advanced: schema(monkeyRequest) };

const labels: Record<string, string> = {
  id: 'Profile ID',
  name: 'Profile 名称',
  runtime: '运行平台',
  live: '接入已运行的 App',
  mode: '探索模式',
  planning: '规划参数',
  scanPercent: '预探索比例（%）',
  stressPercent: '压力测试比例（%）',
  focus: '重点模块',
  entry: '入口',
  widgetKey: 'Flutter ValueKey',
  testId: 'Web test-id',
  route: '页面路由',
  action: 'Scene 入口动作',
  weight: '模块权重',
  targetSeconds: '目标时长（秒）',
  deferTargets: '最终阶段执行的控件',
  manualLogin: '等待人工登录',
  holdAfterRun: '结束后保留现场',
  mockSceneId: 'Mock Scene ID',
  mockSceneIds: '串行 Mock Scene ID',
  commonScenes: '公共 Scene ID',
  mockDelayMsByScene: '各 Scene 的 Mock 延迟（毫秒）',
  setup: '起始动作',
  verify: '起点验证',
  reset: '恢复动作',
  start: '运行时观察起点',
  actionId: '动作 ID',
  sceneId: 'Scene ID',
  limits: '探索预算',
  durationSeconds: '时长（秒）',
  maxSteps: '步数',
  runnerTimeoutSeconds: '运行器总时限（秒）',
  seed: '随机种子',
  deviceId: '设备 ID',
  profileId: '引用 Profile ID',
  strategy: '策略权重',
  smart: '智能',
  random: '随机',
  stress: '压力',
  evidence: '证据采集',
  screenshots: '截图',
  network: '网络记录',
  trace: '动作轨迹',
  detectors: '异常检测阈值',
  actionMs: '动作超时（毫秒）',
  healthMs: '健康检查超时（毫秒）',
  healthFailures: '连续健康检查失败次数',
  blankMs: '白屏阈值（毫秒）',
  loadingMs: '加载阈值（毫秒）',
  requestWindowMs: '请求统计窗口（毫秒）',
  requestLimit: '窗口内请求次数',
  expectedPolling: '预期轮询',
  syntheticInputs: '合成输入文本',
  maxInputLength: '最大输入长度',
  flutterIsolation: '已验证的 Flutter 隔离宿主',
  flutterChannels: 'Flutter 隔离通道',
  nativeSdk: '原生 SDK',
  backgroundIsolate: '后台 Isolate',
  webView: 'WebView',
  flutterDeviceLifecycle: 'Flutter 模拟器生命周期操作',
  webAssets: 'Web 静态资源路径',
  webLocale: '浏览器语言',
  webRotateViewport: '旋转浏览器视口',
  webCycleVisibility: '切换浏览器可见性',
  headless: '无界面浏览器',
  crashRestarts: '崩溃重启次数',
  ignoreTargets: '额外忽略控件',
  widgetKeys: 'Flutter ValueKey',
  testIds: 'Web test-id',
  denyActions: '按文字或标识排除控件',
  allowedHosts: '允许的准确域名',
  allowedWrites: '允许的写接口',
  method: 'HTTP 方法',
  path: '路径（支持 *）',
  openReport: '结束后打开报告',
  existingOnly: '仅选择已有会话',
};
const options: Record<string, string> = {
  smart: '智能',
  random: '随机',
  stress: '压力',
  scenario: '场景',
  hybrid: '混合',
  planned: '规划式探索',
  flutter: 'Flutter',
  web: 'Web',
  disabled: '禁用',
  loopback_fixture: '回环夹具',
  failure: '仅异常时截图',
  off: '关闭',
};

function initial(node: Schema): unknown {
  if (node.default !== undefined) return node.default;
  if (node.const !== undefined) return node.const;
  if (node.anyOf) return initial(node.anyOf[0]);
  if (node.enum) return node.enum[0];
  switch (node.type) {
    case 'object':
      return {};
    case 'array':
      return [];
    case 'boolean':
      return true;
    case 'number':
    case 'integer':
      return node.minimum ?? 0;
    default:
      return '';
  }
}

function MonkeyDelayFields({ value, onChange }: { value: Dict; onChange: (value: Dict) => void }) {
  const [scene, setScene] = useState('');
  return (
    <>
      <div className="monkey-form-row">
        <label>
          延迟 Scene ID
          <input value={scene} onChange={(event) => setScene(event.target.value)} />
        </label>
        <button
          type="button"
          disabled={!/^[\w.-]{1,128}$/.test(scene) || Object.hasOwn(value, scene)}
          onClick={() => {
            onChange({ ...value, [scene]: 0 });
            setScene('');
          }}
        >
          添加 Scene
        </button>
      </div>
      {Object.entries(value).map(([name, ms]) => (
        <div className="monkey-form-row" key={name}>
          <label>
            {name}（毫秒）
            <input
              type="number"
              min={0}
              max={5000}
              step={1}
              value={String(ms ?? '')}
              onChange={(event) =>
                onChange({
                  ...value,
                  [name]: event.target.value === '' ? undefined : event.target.valueAsNumber,
                })
              }
            />
          </label>
          <button
            type="button"
            onClick={() =>
              onChange(Object.fromEntries(Object.entries(value).filter(([key]) => key !== name)))
            }
          >
            移除
          </button>
        </div>
      ))}
    </>
  );
}

function PlanningPreview({ effective }: { effective: Dict }) {
  const planning = (effective.planning ?? {}) as { scanPercent?: number; stressPercent?: number };
  const scan = planning.scanPercent ?? defaultPlanning.scanPercent;
  const stress = planning.stressPercent ?? defaultPlanning.stressPercent;
  if (scan + stress >= 100) return <p role="alert">预探索与压力比例之和须小于 100%。</p>;
  const configured = (effective.limits ?? {}) as { durationSeconds?: number; maxSteps?: number };
  const explicit = effective.durationSeconds !== undefined || effective.maxSteps !== undefined;
  const limits = {
    durationSeconds: explicit
      ? (effective.durationSeconds as number | undefined)
      : configured.durationSeconds,
    maxSteps: explicit ? (effective.maxSteps as number | undefined) : configured.maxSteps,
  };
  const defer = effective.deferTargets as { widgetKeys?: unknown[]; testIds?: unknown[] } | undefined;
  const deferred =
    (defer?.widgetKeys?.length ?? 0) +
    (defer?.testIds?.length ?? 0) +
    Number(!!effective.flutterDeviceLifecycle || !!effective.webCycleVisibility);
  const budget = explorationBudget({ mode: 'planned', limits, planning }, deferred);
  const phases = { scan: '预探索', explore: '深度探索', stress: '压力', external: '最终外跳' } as const;
  const parts = (Object.keys(phases) as (keyof typeof phases)[]).filter((phase) => budget.percentages[phase]);
  return (
    <p aria-label="预算预览">
      {parts
        .map((phase) => {
          const time = budget.time ? ` ${budget.time[phase] / 1000} 秒` : '';
          const steps = budget.steps ? ` ${budget.steps[phase]} 步` : '';
          return `${phases[phase]} ${budget.percentages[phase]}%${time}${steps}`;
        })
        .join(' · ')}
    </p>
  );
}

function Fields({
  node,
  value,
  effective = value,
  onChange,
}: {
  node: Schema;
  value: Dict;
  effective?: Dict;
  onChange: (value: Dict) => void;
}) {
  const focusModule = !!node.properties?.entry;
  return (
    <div className="monkey-fields">
      {Object.entries(node.properties ?? {})
        .filter(([name]) => name !== 'planning' || !effective.mode || effective.mode === 'planned')
        .map(([name, child]) => (
          <React.Fragment key={name}>
            {name === 'planning' && <PlanningPreview effective={effective} />}
            <Field
              node={child}
              title={focusModule && name === 'name' ? '模块名称' : (labels[name] ?? name)}
              value={value[name]}
              onChange={(next) => {
                if (next === undefined) {
                  const updated = { ...value };
                  delete updated[name];
                  onChange(updated);
                } else {
                  const updated = { ...value, [name]: next };
                  if (focusModule && name === 'weight') delete updated.targetSeconds;
                  if (focusModule && name === 'targetSeconds') delete updated.weight;
                  onChange(updated);
                }
              }}
            />
          </React.Fragment>
        ))}
    </div>
  );
}

const fieldGroups = [
  [
    '运行与预算',
    'id name runtime profileId live mode manualLogin holdAfterRun existingOnly deviceId seed limits durationSeconds maxSteps runnerTimeoutSeconds',
  ],
  ['Mock 与起点', 'mockSceneId mockSceneIds commonScenes mockDelayMsByScene setup verify start reset'],
  [
    '策略与证据',
    'planning deferTargets strategy evidence detectors expectedPolling syntheticInputs maxInputLength ignoreTargets openReport',
  ],
  [
    'Flutter 与 Web',
    'flutterIsolation flutterChannels flutterDeviceLifecycle webAssets webLocale webRotateViewport webCycleVisibility headless crashRestarts',
  ],
] as const;

function RunFields({
  node,
  value,
  inherited,
  onChange,
}: {
  node: Schema;
  value: Dict;
  inherited?: Dict;
  onChange: (next: Dict) => void;
}) {
  const remaining = { ...node.properties };
  const effective = {
    ...inherited,
    ...value,
    planning: { ...(inherited?.planning as Dict), ...(value.planning as Dict) },
  };
  const sections = fieldGroups.map(([name, keys]) => {
    const fields: Record<string, Schema> = {};
    for (const key of keys.split(' ')) {
      if (!remaining[key]) continue;
      fields[key] = remaining[key];
      delete remaining[key];
    }
    return { name, fields };
  });
  return (
    <div className="monkey-field-sections">
      {[...sections, { name: '其他参数', fields: remaining }].map(({ name, fields }, index) =>
        Object.keys(fields).length ? (
          <details className="monkey-field-group" key={name} open={!index}>
            <summary>{name}</summary>
            <Fields node={{ properties: fields }} value={value} effective={effective} onChange={onChange} />
          </details>
        ) : null,
      )}
    </div>
  );
}

const entries = {
  widgetKey: 'Flutter ValueKey',
  testId: 'Web test-id',
  route: '页面路由',
  action: 'Scene 动作',
};

function FocusEntry({
  node,
  value,
  onChange,
}: {
  node: Schema;
  value: Dict;
  onChange: (value: Dict) => void;
}) {
  const selected = Object.keys(entries).find((key) => Object.hasOwn(value, key)) ?? 'widgetKey';
  const schema = node.anyOf?.find((item) => Object.hasOwn(item.properties ?? {}, selected));
  return (
    <fieldset className="monkey-field-group">
      <legend>入口</legend>
      <label>
        入口类型
        <select
          value={selected}
          onChange={(event) => {
            const key = event.target.value;
            onChange(key === 'action' ? { action: {}, verify: {} } : { [key]: '' });
          }}
        >
          {Object.entries(entries).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {schema && <Fields node={schema} value={value} onChange={onChange} />}
    </fieldset>
  );
}

function Field({
  node,
  title,
  value,
  onChange,
}: {
  node: Schema;
  title: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (node.anyOf && title === labels.entry)
    return <FocusEntry node={node} value={(value ?? {}) as Dict} onChange={onChange} />;
  if (node.anyOf) {
    const types = node.anyOf;
    const selected = types.findIndex(
      (type) => type.type === typeof value || (type.type === 'integer' && typeof value === 'number'),
    );
    const index = selected < 0 ? 0 : selected;
    return (
      <div className="monkey-form-row">
        <label>
          {title} 类型
          <select value={index} onChange={(event) => onChange(initial(types[Number(event.target.value)]))}>
            {types.map((type, at) => (
              <option key={type.type} value={at}>
                {type.type === 'string' ? '字符串' : '整数'}
              </option>
            ))}
          </select>
        </label>
        <Field node={types[index]} title={title} value={value} onChange={onChange} />
      </div>
    );
  }
  if (node.type === 'object') {
    const fields = (value ?? {}) as Dict;
    return (
      <fieldset className="monkey-field-group">
        <legend>{title}</legend>
        {node.properties ? (
          <Fields
            node={node}
            value={fields}
            onChange={(next) => onChange(Object.keys(next).length ? next : undefined)}
          />
        ) : (
          <MonkeyDelayFields value={fields} onChange={onChange} />
        )}
      </fieldset>
    );
  }
  if (node.type === 'array') {
    const items: unknown[] = Array.isArray(value) ? value : [];
    const item = node.items!;
    return (
      <fieldset className="monkey-field-group">
        <legend>{title}</legend>
        {items.map((entry, index) => (
          <div className="monkey-form-row" key={index}>
            <Field
              node={item}
              title={title + ' ' + (index + 1)}
              value={entry}
              onChange={(next) =>
                onChange(items.map((previous, at) => (at === index ? (next ?? initial(item)) : previous)))
              }
            />
            <button type="button" onClick={() => onChange(items.filter((_, at) => at !== index))}>
              移除
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={items.length >= (node.maxItems ?? Infinity)}
          onClick={() => onChange([...items, initial(item)])}
        >
          添加 {title}
        </button>
        {value !== undefined && (
          <button type="button" onClick={() => onChange(undefined)}>
            取消设置
          </button>
        )}
      </fieldset>
    );
  }
  if (node.const !== undefined) {
    return (
      <label className="monkey-checkbox">
        <input
          type="checkbox"
          checked={value === node.const}
          onChange={(event) => onChange(event.target.checked ? node.const : undefined)}
        />
        {title}
      </label>
    );
  }
  if (node.enum || node.type === 'boolean') {
    const values = node.enum ?? ['true', 'false'];
    return (
      <label>
        {title}
        <select
          value={value === undefined ? '' : String(value)}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next === '' ? undefined : node.type === 'boolean' ? next === 'true' : next);
          }}
        >
          <option value="">默认</option>
          {values.map((item) => (
            <option key={item} value={item}>
              {node.type === 'boolean' ? (item === 'true' ? '开启' : '关闭') : (options[item] ?? item)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const numeric = node.type === 'number' || node.type === 'integer';
  return (
    <label>
      {title}
      {node.type === 'string' && (node.maxLength ?? 0) >= 16384 ? (
        <textarea
          rows={2}
          value={String(value ?? '')}
          maxLength={node.maxLength}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          type={numeric ? 'number' : 'text'}
          value={String(value ?? '')}
          maxLength={node.maxLength}
          spellCheck={false}
          min={node.minimum}
          max={node.maximum}
          step={node.type === 'integer' ? 1 : undefined}
          placeholder={node.default === undefined ? undefined : String(node.default)}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next === '' ? undefined : numeric ? event.target.valueAsNumber : next);
          }}
        />
      )}
    </label>
  );
}

const sections = [
  ['defaults', '项目默认值'],
  ['profiles', 'Profile'],
  ['live', '接入限制'],
  ['ignore', '忽略控件'],
  ['run', '单次运行'],
] as const;
type Section = (typeof sections)[number][0];

function ProfileEditor({
  profiles,
  defaults,
  onChange,
}: {
  profiles: NonNullable<MonkeySettingsDraft['monkeyProfiles']>;
  defaults?: MonkeySettingsDraft['monkeyDefaults'];
  onChange: (profiles: MonkeySettingsDraft['monkeyProfiles']) => void;
}) {
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, profiles.length - 1);
  const active = profiles[index];
  return (
    <>
      <div className="card-actions monkey-profile-actions">
        {active && (
          <label>
            选择 Profile
            <select value={index} onChange={(e) => setSelected(Number(e.target.value))}>
              {profiles.map(({ id, name }, at) => (
                <option key={at} value={at}>
                  {name || id || '未命名'}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          disabled={profiles.length >= 50}
          onClick={() => {
            let number = profiles.length + 1;
            while (profiles.some(({ id }) => id === `profile-${number}`)) number++;
            onChange([
              ...profiles,
              { id: `profile-${number}`, name: `新 Profile ${number}`, runtime: 'flutter', start: 'observe' },
            ]);
            setSelected(profiles.length);
          }}
        >
          添加 Profile
        </button>
        {active && (
          <button type="button" onClick={() => onChange(profiles.filter((_, at) => at !== index))}>
            移除当前 Profile
          </button>
        )}
      </div>
      {active && (
        <RunFields
          key={index}
          node={profileSchema}
          value={active}
          inherited={defaults}
          onChange={(next) => {
            if (next.verify && !active.verify) delete next.start;
            if (next.start && !active.start) delete next.verify;
            onChange(profiles.map((item, at) => (at === index ? (next as typeof active) : item)));
          }}
        />
      )}
    </>
  );
}

function RunSettings({ state, send }: { state: WorkbenchState; send: Send }) {
  const [kind, setKind] = useState<keyof typeof requestSchemas>('quick');
  const [quick, setQuick] = useState<Dict>({});
  const [advanced, setAdvanced] = useState<Dict>({});
  const [checkedRequest, setCheckedRequest] = useState<string>();
  const request = kind === 'quick' ? quick : advanced;
  const settings = state.monkeySettings?.settings;
  const defaults = settings?.monkeyDefaults;
  const profile = settings?.monkeyProfiles?.find(({ id }) => id === request.profileId);
  const inherited = { ...defaults, ...profile, planning: { ...defaults?.planning, ...profile?.planning } };
  const validation = (kind === 'quick' ? quickMonkeyRequest : monkeyRequest).safeParse(request);
  const requestKey = JSON.stringify([kind, request]);
  const previewIsStale = checkedRequest !== undefined && checkedRequest !== requestKey;
  return (
    <section className="card monkey-settings-card" aria-label="单次运行">
      <p>单次运行读取已保存的项目配置，下面的参数只用于本次检查或运行。</p>
      <label>
        调用方式
        <select value={kind} onChange={(e) => setKind(e.target.value === 'quick' ? 'quick' : 'advanced')}>
          <option value="quick">自动选择入口</option>
          <option value="advanced">高级参数</option>
        </select>
      </label>
      <fieldset className="monkey-form-body" disabled={state.busy}>
        <RunFields
          key={kind}
          node={requestSchemas[kind]}
          value={request}
          inherited={inherited}
          onChange={kind === 'quick' ? setQuick : setAdvanced}
        />
      </fieldset>
      {!validation.success && (
        <p className="notice">
          {validation.error.issues[0].path.join('.')} · {validation.error.issues[0].message}
        </p>
      )}
      <div className="card-actions">
        <button
          type="button"
          disabled={state.busy || !validation.success}
          onClick={() => {
            setCheckedRequest(requestKey);
            send('monkey.plan', { quick: kind === 'quick', request });
          }}
        >
          检查配置
        </button>
        <button
          className="primary"
          type="button"
          disabled={state.busy || !validation.success}
          onClick={() => {
            setCheckedRequest(undefined);
            send('monkey.run', { quick: kind === 'quick', request });
          }}
        >
          {kind === 'quick' && request.existingOnly ? '选择已有会话' : '开始探索'}
        </button>
        <button type="button" onClick={() => send('tests.monkey')}>
          打开 Monkey 测试中心
        </button>
      </div>
      {state.monkeyRunMessage && (
        <p role="status" style={{ whiteSpace: 'pre-line' }}>
          {previewIsStale ? '本次参数已修改，重新检查可查看生效计划。' : state.monkeyRunMessage}
        </p>
      )}
    </section>
  );
}

export function MonkeySettings({
  state,
  send,
  ignores,
}: {
  state: WorkbenchState;
  send: Send;
  ignores: React.ReactNode;
}) {
  const [section, setSection] = useState<Section>('defaults');
  const editor = state.monkeySettings;
  const [changes, setChanges] = useState<MonkeySettingsDraft>();
  const saved = editor?.settings;
  const signature = JSON.stringify(saved);
  useEffect(() => setChanges(undefined), [signature]);
  const draft = changes ?? saved;
  const dirty = JSON.stringify(draft) !== signature;
  const validation = monkeySettingsSchema.safeParse(draft);
  const problem = validation.success ? undefined : validation.error.issues[0];
  return (
    <section className="monkey-ignore-page" aria-label="Monkey 配置">
      <header className="page-title">
        <h2>Monkey 配置</h2>
      </header>
      <nav className="monkey-settings-nav" aria-label="Monkey 配置分类">
        {sections.map(([name, title]) => (
          <button
            key={name}
            type="button"
            aria-current={section === name ? 'page' : undefined}
            className={section === name ? 'primary' : undefined}
            onClick={() => setSection(name)}
          >
            {title}
          </button>
        ))}
      </nav>
      <div hidden={section !== 'ignore'}>{ignores}</div>
      <div hidden={section !== 'run'}>
        <RunSettings state={state} send={send} />
      </div>
      {section !== 'ignore' && section !== 'run' && (
        <>
          <section className="card monkey-ignore-file" aria-label="Monkey 项目配置文件">
            <code>.flutter-pilot/monkey.json</code>
            <div className="card-actions">
              <button
                type="button"
                disabled={state.busy || (!saved && !editor?.hasFile)}
                onClick={() => send('monkey.settings.open')}
              >
                打开配置文件
              </button>
              <button
                type="button"
                disabled={state.busy || !editor}
                onClick={() => {
                  setChanges(undefined);
                  send('monkey.settings.reload');
                }}
              >
                从文件重新读取
              </button>
            </div>
          </section>
          {!editor && <p role="status">正在读取项目 Monkey 配置…</p>}
          {editor?.error && (
            <p className="notice" role="alert">
              {editor.error}
            </p>
          )}
          {draft && (
            <>
              <fieldset className="card monkey-settings-card" disabled={state.busy}>
                <legend>{sections.find(([name]) => name === section)?.[1]}</legend>
                {section === 'defaults' && (
                  <Fields
                    node={project.monkeyDefaults}
                    value={draft.monkeyDefaults ?? {}}
                    onChange={(monkeyDefaults) =>
                      setChanges({
                        ...draft,
                        monkeyDefaults: Object.keys(monkeyDefaults).length ? monkeyDefaults : undefined,
                      })
                    }
                  />
                )}
                {section === 'profiles' && (
                  <ProfileEditor
                    profiles={draft.monkeyProfiles ?? []}
                    defaults={draft.monkeyDefaults}
                    onChange={(monkeyProfiles) => setChanges({ ...draft, monkeyProfiles })}
                  />
                )}
                {section === 'live' && (
                  <Fields
                    node={project.monkeyLive}
                    value={draft.monkeyLive ?? {}}
                    onChange={(monkeyLive) =>
                      setChanges({
                        ...draft,
                        monkeyLive: Object.keys(monkeyLive).length ? monkeyLive : undefined,
                      })
                    }
                  />
                )}
              </fieldset>
              {problem && (
                <p className="notice" role="alert">
                  {problem.path.join('.')} · {problem.message}
                </p>
              )}
              <div className="card-actions monkey-ignore-actions">
                <button
                  className="primary"
                  type="button"
                  disabled={state.busy || !!problem || (!dirty && editor?.hasFile)}
                  onClick={() =>
                    send('monkey.settings.save', { settings: draft, revision: editor?.revision })
                  }
                >
                  保存 Monkey 配置
                </button>
                {dirty && <small role="status">有未保存的更改。</small>}
                {!dirty && editor?.saved && <small role="status">已保存 Monkey 配置。</small>}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
