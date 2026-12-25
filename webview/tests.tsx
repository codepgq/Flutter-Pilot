import { BusinessPicker } from './business-picker';
import { formatDuration, modeNames, type QuickMode, type QuickSuite } from '../src/testing/quick-modes';
import React, { useEffect, useRef, useState } from 'react';
import type { ActionSummary } from '../src/scene-storage-model';
import type { WorkbenchState } from '../src/model';

const modeDescriptions: Record<QuickMode, string> = {
  selfCheck: '检查 Dio / Mock 是否生效，以及数据隔离和启动条件。',
  business: '模拟用户操作，验证业务流程和结果。',
  all: '依次运行功能验证和业务测试，汇总全部结果。',
};

const labels: Record<string, string> = {
  running: '运行中',
  passed: '测试通过',
  failed: '断言失败',
  error: '执行错误',
  cancelled: '已取消',
  uncertain: '结果未确认',
  pending: '等待验证',
  sent: '已注入',
  dispatching: '正在注入',
  skipped: '未执行',
  completed: '操作完成',
};

function Elapsed({ timing }: { timing: { startedAt?: number; durationMs?: number } }) {
  const { startedAt, durationMs } = timing;
  const [, tick] = useState(0);
  useEffect(() => {
    if (startedAt === undefined || durationMs !== undefined) return;
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [startedAt, durationMs]);
  return durationMs !== undefined
    ? formatDuration(durationMs)
    : startedAt !== undefined
      ? formatDuration(Date.now() - startedAt)
      : '—';
}

function TestTimeline({ suites }: { suites: QuickSuite[] }) {
  const cases = suites.flatMap((suite) => suite.cases);
  const finished = cases.filter((item) => !['pending', 'running', 'skipped'].includes(item.status)).length;
  const failed = cases.filter((item) => ['failed', 'error'].includes(item.status)).length;
  return (
    <section className="case-timeline" aria-label="测试时间线">
      <div className="timeline-count" aria-live="polite">
        已执行 {finished} / {cases.length} · 通过 {cases.filter((item) => item.status === 'passed').length} ·
        失败 {failed}
      </div>
      <progress aria-label="测试进度" value={finished} max={cases.length} />
      {suites.map((suite) => (
        <div key={suite.suite}>
          <div className="timeline-heading">
            {suite.stage && modeNames[suite.stage]} · {suite.suite}
          </div>
          {suite.reason && <div className="timeline-error">{suite.reason}</div>}
          <ol>
            {suite.cases.map((item, index) => (
              <li
                key={index}
                className={item.status}
                aria-current={item.status === 'running' ? 'step' : undefined}
              >
                <div>
                  {item.name || item.testId}
                  {(item.durationMs !== undefined || item.status === 'running') && (
                    <small>
                      {' '}
                      · <Elapsed timing={item} />
                    </small>
                  )}
                  {item.reason && <div className="timeline-error">{item.reason}</div>}
                </div>
                <strong>{item.status === 'pending' ? '等待中' : labels[item.status]}</strong>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

export function TestPanel({
  state,
  send,
}: {
  state: WorkbenchState;
  send: (action: string, payload?: unknown) => void;
}) {
  const data = state.tests;
  const tests = data?.catalogue?.tests ?? [];
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(100);
  const [selected, setSelected] = useState('');
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const test = tests.find((item) => item.id === selected);
  const actionScene = state.scenes?.scenes.find((scene) => scene.id === test?.action.sceneId);
  const [metadata, setMetadata] = useState<{ action?: ActionSummary; sceneName?: string }>();
  const request = useRef(0);
  const action = state.scenePage
    ? metadata?.action
    : actionScene?.actions?.find((item) => item.id === test?.action.actionId);
  useEffect(() => {
    setMetadata(undefined);
    const requestId = ++request.current;
    if (!state.scenePage || !test) return;
    const listener = (event: MessageEvent) => {
      const m = event.data;
      if (
        m?.type === 'test.action' &&
        m.requestId === request.current &&
        m.sceneId === test.action.sceneId &&
        m.actionId === test.action.actionId
      )
        setMetadata({ action: m.action ?? undefined, sceneName: m.sceneName });
    };
    window.addEventListener('message', listener);
    send('tests.action', { ...test.action, requestId });
    return () => window.removeEventListener('message', listener);
  }, [test?.action.sceneId, test?.action.actionId, state.scenePage?.revision]);
  const actionInputsKey = JSON.stringify([test?.action, action?.inputs]);
  const run = data?.run;
  useEffect(() => {
    send('tests.refresh');
  }, []);
  useEffect(() => {
    if (selected && !tests.some((item) => item.id === selected)) {
      setSelected('');
      setInputs({});
    }
  }, [tests, selected]);
  useEffect(() => {
    setInputs({});
  }, [actionInputsKey]);
  const [picker, setPicker] = useState(false);
  const quick = data?.quick;
  const [choice, setChoice] = useState<QuickMode>('business');
  const mode = quick?.running && quick.mode ? quick.mode : quick?.plans?.[choice] ? choice : 'business';
  useEffect(() => {
    if (quick?.mode) setChoice(quick.mode);
  }, [quick?.mode, quick?.running]);
  const plan = quick?.plans?.[mode] ?? data?.plan;
  const planned = quick?.plans?.[mode]?.timeline;
  const previous = quick?.mode === mode ? quick.timeline : undefined;
  const matchesPlan =
    planned &&
    previous &&
    planned.length === previous.length &&
    planned.every((row, index) => {
      const last = previous[index];
      return (
        row.suite === last.suite &&
        row.cases.length === last.cases.length &&
        row.cases.every((item, i) => item.testId === last.cases[i].testId)
      );
    });
  const timeline = previous?.length && (quick?.running || !planned || matchesPlan) ? previous : planned;
  const functionalCases = new Set(quick?.plans?.selfCheck?.caseIds);
  const businessCases = new Set(quick?.plans?.business?.caseIds);
  const groups = [
    { label: modeNames.selfCheck, cases: tests.filter((item) => functionalCases.has(item.id)) },
    {
      label: modeNames.business,
      cases: tests.filter((item) => businessCases.has(item.id) && !functionalCases.has(item.id)),
    },
    {
      label: '其他用例',
      cases: tests.filter((item) => !functionalCases.has(item.id) && !businessCases.has(item.id)),
    },
  ];
  const connected = state.vm?.status === 'connected';
  const network = quick?.plans?.[mode]?.network;
  const real = network === 'real_api';
  const blockedReason =
    network === 'mixed'
      ? '请分开运行业务套件中的 Mock 和真实请求用例。'
      : real
        ? mode !== 'business'
          ? '请选择业务测试。'
          : !connected
            ? '请连接已启动的 Flutter App。'
            : ''
        : connected
          ? '请先断开当前 VM，再启动独立回归。'
          : '';
  const blocked =
    quick?.running ||
    data?.running ||
    data?.locked ||
    state.busy ||
    !!blockedReason ||
    !!data?.cleanupPending?.length;
  const matches = tests.filter((item) =>
    [item.name, item.id].some((v) => v.toLowerCase().includes(filter.trim().toLowerCase())),
  );
  const visible = new Set(matches.slice(0, shown).map((t) => t.id));
  if (selected) visible.add(selected);
  return (
    <div className="workflows-page business-tests">
      {picker && (
        <BusinessPicker
          blocked={!!blocked}
          send={send}
          close={(saved) => {
            setPicker(false);
            if (saved) setChoice('business');
          }}
        />
      )}
      {quick && (
        <section className="card regression" aria-label="批量测试">
          <div className="test-toolbar">
            <div className="regression-title">
              <svg
                aria-hidden="true"
                width="38"
                height="38"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 11a9 9 0 1 0-3 8M21 4v7h-7M8 12l3 3 5-6" />
              </svg>
              <div>
                <h2>批量测试</h2>
                <span className="muted">
                  {real ? 'Real API · 当前 App · 可能提交真实业务' : 'Flutter Pilot Test · 独立模拟器'}
                </span>
              </div>
            </div>
            <div className="test-tools">
              <button disabled={state.busy || quick.running} onClick={() => setPicker(true)}>
                选择业务套件
              </button>
              {quick.report && <button onClick={() => send('tests.report')}>查看报告</button>}
              <button className="primary" disabled={blocked} onClick={() => send('tests.quick', { mode })}>
                {quick.running ? (
                  <span className="test-spinner" />
                ) : (
                  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
                    <path fill="currentColor" d="M3 1.5 14 8 3 14.5Z" />
                  </svg>
                )}
                {quick.running ? '测试中…' : `运行${modeNames[mode]}`}
              </button>
            </div>
          </div>
          <div className="quick-modes" role="group" aria-label="测试模式">
            {(Object.keys(modeNames) as QuickMode[]).map((key) => {
              const option = quick.plans?.[key];
              return (
                <button
                  key={key}
                  aria-label={modeNames[key]}
                  aria-pressed={mode === key}
                  disabled={quick.running || (key !== 'business' && !option)}
                  onClick={() => setChoice(key)}
                >
                  <strong>{modeNames[key]}</strong>
                  <span>{modeDescriptions[key]}</span>
                  <small>{option ? `${option.unique} 条用例` : '未配置套件'}</small>
                </button>
              );
            })}
          </div>
          {plan && (
            <div className="test-plan">
              <strong>
                {plan.suites.length} 个套件 · {plan.unique} 条用例 · 共执行 {plan.total} 次
              </strong>
              {timeline?.length ? (
                <TestTimeline suites={timeline} />
              ) : (
                <ol>
                  {plan.suites.map((id) => (
                    <li key={id}>{id}</li>
                  ))}
                </ol>
              )}
            </div>
          )}
          <div
            role="status"
            className={'test-feedback ' + (quick.passed === false ? 'failed' : quick.passed ? 'passed' : '')}
          >
            {blockedReason && !quick.running
              ? blockedReason
              : real && !quick.running && !quick.mode
                ? '使用当前 App 的网络和登录状态。'
                : (quick.mode ? modeNames[quick.mode] + ' · ' : '') + quick.message}
            {quick.mode === mode &&
              (quick.durationMs !== undefined || (quick.running && quick.startedAt !== undefined)) && (
                <>
                  {' '}
                  · 总耗时 <Elapsed timing={quick} />
                </>
              )}
          </div>
        </section>
      )}
      <section className="card manual-test" aria-label="单条调试">
        <div className="test-toolbar">
          <div>
            <h2>
              单条调试 <span className="badge">{tests.length} 条用例</span>
            </h2>
            <span className="muted">使用当前 Debug App，结束后恢复临时环境。</span>
          </div>
          <div className="test-tools">
            <button onClick={() => send('tests.refresh')} disabled={state.busy} aria-label="读取测试文件">
              <svg
                aria-hidden="true"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M21 4v7h-7M3 20v-7h7M21 11a9 9 0 0 0-16-5M3 13a9 9 0 0 0 16 5" />
              </svg>
              刷新
            </button>
            <button
              onClick={() => send('tests.monkey')}
              disabled={state.busy}
              title="打开独立测试中心，查看或配置 Monkey 探索；不操作当前 Debug App"
            >
              Monkey 测试
            </button>
            <button onClick={() => send('tests.open')} disabled={state.busy}>
              打开测试配置
            </button>
            <button onClick={() => send('tests.manual')} disabled={state.busy}>
              使用手册
            </button>
          </div>
        </div>
        {data?.error && (
          <div role="alert">
            <p>{data.error}</p>
            {data.error.startsWith('测试用例自动迁移失败') && (
              <button onClick={() => send('tests.refresh')} disabled={state.busy}>
                修复后重试迁移
              </button>
            )}
          </div>
        )}
        {!!data?.cleanupPending?.length && (
          <p role="alert">
            上次测试环境未完整恢复。连接恢复后可重试清理。
            <button onClick={() => send('tests.cleanup')} disabled={data.running || state.busy}>
              恢复测试环境
            </button>
          </p>
        )}
        {!tests.length && !data?.error && <p>暂无测试。打开「使用手册」，按指南创建第一条用例后刷新。</p>}
        {!!tests.length && (
          <>
            {test && (
              <p className="muted">
                {test.mode === 'real_api' ? 'Real API · 真实请求，可能提交业务' : 'Mock Scene'}
                {test.requiresLogin && ' · 需人工登录'} · 操作来源：
                {metadata?.sceneName ?? actionScene?.name ?? test.action.sceneId} /{' '}
                {action?.name ?? test.action.actionId}
              </p>
            )}
            {test && !action && (!state.scenePage || metadata) && (
              <p role="alert">测试引用的场景操作不存在，请检查配置并重新加载场景。</p>
            )}
            <div className="test-form">
              <div className="workflow-fields">
                <label>
                  测试用例
                  {tests.length > 100 && (
                    <input
                      aria-label="筛选调试用例"
                      placeholder="按名称或 ID 搜索"
                      value={filter}
                      onChange={(e) => {
                        setFilter(e.target.value);
                        setShown(100);
                      }}
                    />
                  )}
                  <select
                    aria-label="选择测试"
                    value={selected}
                    disabled={data?.locked}
                    onChange={(event) => {
                      setSelected(event.target.value);
                      setInputs({});
                    }}
                  >
                    <option value="">选择要调试的用例</option>
                    {groups
                      .map((g) => ({ ...g, cases: g.cases.filter((t) => visible.has(t.id)) }))
                      .filter((group) => group.cases.length)
                      .map((group) => (
                        <optgroup key={group.label} label={group.label}>
                          {group.cases.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name} · {item.assertionCount} 项断言
                              {item.mode === 'real_api' ? ' · Real API' : ''}
                              {item.requiresLogin ? ' · 等待登录' : ''}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>
                </label>
                {matches.length > shown && (
                  <button onClick={() => setShown(shown + 100)}>再显示 100 条</button>
                )}
                {action &&
                  Object.entries(action.inputs ?? {}).map(([key, spec]) => (
                    <label key={`${test?.id}:${key}`}>
                      {key}（覆盖参数）
                      <input
                        aria-label={`测试参数 ${key}`}
                        type={spec.secret ? 'password' : 'text'}
                        autoComplete="off"
                        spellCheck={false}
                        disabled={data?.locked}
                        placeholder="留空沿用测试配置"
                        value={inputs[key] ?? ''}
                        onChange={(event) => setInputs((old) => ({ ...old, [key]: event.target.value }))}
                      />
                    </label>
                  ))}
              </div>
              <button
                className="primary"
                disabled={!test || !action || data?.locked || state.busy || quick?.running}
                onClick={() => {
                  send('tests.run', {
                    testId: selected,
                    inputs: Object.fromEntries(
                      Object.entries(inputs).filter(
                        ([key, value]) => Object.hasOwn(action?.inputs ?? {}, key) && value !== '',
                      ),
                    ),
                  });
                  setInputs((old) =>
                    Object.fromEntries(Object.entries(old).filter(([key]) => !action?.inputs?.[key]?.secret)),
                  );
                }}
              >
                运行测试
              </button>
            </div>
          </>
        )}
      </section>
      {run && (
        <section className="card" aria-label="测试运行结果" aria-live="polite">
          <div className="mcp-heading">
            <h2>{run.name}</h2>
            <span className="badge">{run.waitingForLogin ? '等待登录' : labels[run.status]}</span>
          </div>
          <p>
            {run.mode === 'real_api' && 'Real API · '}
            {run.message}
          </p>
          {data?.running && run.waitingForLogin && (
            <button
              className="primary"
              disabled={run.cancelRequested}
              onClick={() => send('tests.resume', { runId: run.runId })}
            >
              已登录，继续测试
            </button>
          )}
          {data?.running && (
            <button disabled={run.cancelRequested} onClick={() => send('tests.cancel', { runId: run.runId })}>
              {run.cancelRequested ? '正在取消…' : '取消测试'}
            </button>
          )}
          <p className="muted">
            运行 {run.runId} · <Elapsed timing={run} /> ·{' '}
            {run.assertions.filter((item) => item.status === 'passed').length}/{run.assertions.length}{' '}
            项断言通过
          </p>
          {run.failure && (
            <p role="alert">
              {run.failure.code} · {run.failure.message}
            </p>
          )}
          {run.status === 'uncertain' && (
            <p className="notice">操作可能已经发生。请检查页面与本轮网络记录后再决定下一步。</p>
          )}
          <ol className="workflow-steps">
            {run.steps.map((step) => (
              <li key={step.path}>
                <div>
                  <strong>{step.path}</strong>
                  <span>
                    {labels[step.status] ?? step.status} · <Elapsed timing={step} />
                  </span>
                </div>
                <small className="muted">
                  {step.tool} · {step.target}
                </small>
                {step.failure && (
                  <p>
                    {step.failure.code} · {step.failure.message}
                  </p>
                )}
              </li>
            ))}
          </ol>
          <h3>测试断言</h3>
          <ul className="workflow-steps">
            {run.assertions.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>
                    {item.kind.toUpperCase()} · {item.id}
                  </strong>
                  <span>{labels[item.status]}</span>
                </div>
                {item.message && <p>{item.message}</p>}
                {item.evidence && (
                  <small className="muted">证据 {Object.values(item.evidence).join(' · ')}</small>
                )}
              </li>
            ))}
          </ul>
          {!!run.events.length && (
            <>
              <h3>关联事件</h3>
              <ul className="workflow-steps">
                {run.events.map((event) => (
                  <li key={event.id}>
                    {event.id} · {labels[event.status]}
                    {event.connectionId && ` · ${event.connectionId}`}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}
