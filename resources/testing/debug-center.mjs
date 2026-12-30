const el = (id) => document.getElementById(id);
const request = globalThis.pilotCenterFetch ?? fetch.bind(globalThis);
const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text ?? '' });
const option = ({ id, name }) => new Option(name ? `${name} · ${id}` : id, id);
const setOptions = (select, items, fallback) => {
  const value = select.value || fallback;
  select.replaceChildren(...items.map(option));
  if (items.some(({ id }) => id === value)) select.value = value;
};
let state,
  draft,
  editing = 0,
  saving = false;
const hdr = { 'x-pilot-center': '1', 'content-type': 'application/json' };
async function post(route, headers = hdr, body) {
  try {
    const res = await request(route, { method: 'POST', headers, body });
    el('error').textContent = res.ok ? '' : (await res.json()).error;
  } catch {
    el('error').textContent = '无法访问测试中心。';
  }
  await refresh();
}
const statuses = {
  stale: '历史版本',
  running: '运行中',
  launching: '启动中',
  passed: '通过',
  failed: '未通过',
  error: '运行错误',
  uncertain: '结果待确认',
  cancelled: '已取消',
  skipped: '未执行',
};
const badge = (status) =>
  Object.assign(make('span', statuses[status] ?? status), { className: `badge ${status}` });
const withClass = (tag, className, text) => Object.assign(make(tag, text), { className });
const empty = (text) => withClass('li', 'empty', text);
let suiteOffset = 0;
let timelineBatch, timelineOffset;
const timelinePageSize = 50;
let caseListKey, historyListKey, queueListKey, suitePickerKey;
const selectedSuites = new Set();
function draw(data) {
  state = data;
  updateFlow(data);
  el('migration').textContent = data.migration ?? '';
  const active = data.active?.status === 'running';
  const busy = active || data.active?.status === 'launching';
  const connection = el('center-status');
  connection.textContent = statuses[data.active?.status] ?? '本机已连接';
  connection.className = `badge ${busy ? data.active.status : 'passed'}`;
  el('suite-count').textContent = data.totalSuites ?? data.suites.length;
  const pages = el('suite-pages');
  pages.replaceChildren();
  function changeSuitePage(offset) {
    suiteOffset = offset;
    void refresh();
  }
  if (suiteOffset) pages.append(button('上一页套件', () => changeSuitePage(suiteOffset - 100)));
  if (data.totalSuites > suiteOffset + 100)
    pages.append(button('下一页套件', () => changeSuitePage(suiteOffset + 100)));
  el('case-count').textContent = data.totalTests ?? data.tests.length;
  el('report-count').textContent = data.history.length;
  setOptions(el('suites'), data.suites);
  const waiting = data.queue ?? [];
  const queueFull = waiting.length >= 20;
  el('suite').disabled = queueFull || !data.suites.length;
  const pickerKey = JSON.stringify(data.suites.map(({ id }) => id));
  if (pickerKey !== suitePickerKey) {
    suitePickerKey = pickerKey;
    el('suite-batch-options').replaceChildren(
      ...data.suites.map(({ id }) => {
        const label = make('label', id);
        const choice = Object.assign(make('input'), { type: 'checkbox', checked: selectedSuites.has(id) });
        choice.onchange = () => {
          if (choice.checked) selectedSuites.add(id);
          else selectedSuites.delete(id);
          el('suite-batch').disabled = queueFull || !selectedSuites.size || selectedSuites.size > 100;
        };
        label.prepend(choice);
        return label;
      }),
    );
  }
  el('suite-batch').disabled = queueFull || !selectedSuites.size || selectedSuites.size > 100;

  el('cancel').disabled = !active;
  const casesKey = JSON.stringify([data.tests, queueFull]);
  if (caseListKey !== casesKey) {
    caseListKey = casesKey;
    const tests = data.tests.map(({ id, name }) => {
      const item = withClass('li', 'item');
      const identity = withClass('div', 'identity');
      identity.append(make('strong', name || id));
      if (name && name !== id) identity.append(withClass('span', 'meta mono', id));
      const run = make('button', '单跑');
      run.disabled = queueFull;
      run.onclick = () => {
        const suite = state.suites.find(
          ({ id: suiteId, cases }) =>
            suiteId === el('suites').value && cases.some((item) => (item.testId ?? item) === id),
        );
        return post(`test/${encodeURIComponent(id)}${suite ? `?suite=${encodeURIComponent(suite.id)}` : ''}`);
      };
      item.append(identity, run);
      return item;
    });
    el('tests').replaceChildren(...(tests.length ? tests : [empty('暂无用例')]));
    if (data.totalTests > data.tests.length)
      el('tests').append(button('搜索全部 ' + data.totalTests + ' 条用例', () => el('flow-search').focus()));
  }
  const queueKey = JSON.stringify(waiting);
  if (queueListKey !== queueKey) {
    queueListKey = queueKey;
    el('batch-queue').replaceChildren(
      ...(waiting.length
        ? waiting.map(({ id, suite, suiteIds, testId }, index) => {
            const item = withClass('li', 'item');
            item.append(
              make('strong', `${index + 1}. ${testId ?? suite ?? suiteIds?.join('、') ?? ''}`),
              button('取消排队', () => post(`cancel/${id}`)),
            );
            return item;
          })
        : [empty('暂无排队批次')]),
    );
  }
  const pending = (data.active?.cases ?? []).flatMap((item, index) =>
    active &&
    Number.isInteger(data.active.activeIndex) &&
    index > data.active.activeIndex &&
    item.status === 'skipped'
      ? [{ id: item.occurrence, name: `#${index + 1} ${item.testId}` }]
      : [],
  );
  setOptions(el('next-case'), pending);
  el('next').disabled = !pending.length;
  const snapshot = data.active ?? data.interrupted?.report;
  const { cases: executionRows = [], ...batchSummary } = snapshot ?? {};
  if (timelineBatch !== snapshot?.id) {
    timelineBatch = snapshot?.id;
    timelineOffset = undefined;
  }
  const offset =
    timelineOffset ?? Math.floor((snapshot?.activeIndex ?? 0) / timelinePageSize) * timelinePageSize;
  const visibleRows =
    executionRows.length <= timelinePageSize
      ? executionRows
      : executionRows.slice(offset, offset + timelinePageSize);
  el('run').textContent = snapshot
    ? JSON.stringify({ ...batchSummary, cases: visibleRows }, null, 2)
    : '暂无运行';
  el('recovery').textContent = data.launchFailure ?? (busy ? '' : (data.interrupted?.note ?? ''));
  const timeline = visibleRows.map((item) => {
    const lines = (item.run?.steps ?? []).map(
      ({ path, status, startedAt, durationMs, failure, wait, timings }) => {
        const time =
          durationMs !== undefined
            ? ` · ${durationMs} ms`
            : status === 'running' && startedAt
              ? ` · 已等待 ${Date.now() - startedAt} ms`
              : '';
        const budget = wait
          ? ` · ${wait.since ?? '观察窗口'} 起算 ${wait.budgetMs} ms（进入时尚余 ${Math.round(wait.remainingAtStartMs)} ms）`
          : '';
        const ready =
          timings?.readyMs === undefined
            ? ''
            : ` · 命令 ${Math.round(timings.commandMs ?? 0)} ms；握手 ${Math.round(timings.readyMs)} ms`;
        return `${path} · ${status}${time}${budget}${ready}${failure?.message ? ` · ${failure.message}` : ''}`;
      },
    );
    const assertions = (item.run?.assertions ?? []).map(
      ({ id, status, message, observation }) =>
        `${id} · ${status}${observation ? ` · ${JSON.stringify(observation)}` : message ? ` · ${message}` : ''}`,
    );
    const row = make('li');
    const heading = withClass('div', 'item');
    heading.append(make('strong', item.run?.name ?? item.testId), badge(item.status));
    row.append(heading);
    if (item.network)
      row.append(
        make('div', `通道：${item.network.channels.map(({ id, status }) => `${id}=${status}`).join('、')}`),
      );
    if (item.systemPermission)
      row.append(
        make('div', `真实权限：${item.systemPermission.permission} · ${item.systemPermission.phase}`),
      );
    if (lines.length || assertions.length) row.append(make('pre', [...lines, ...assertions].join('\n')));
    if (item.run)
      row.append(
        make(
          'div',
          `清理：${item.run.cleanup.status}${item.run.failure ? ` · ${item.run.failure.code} · ${item.run.failure.message}` : ''}`,
        ),
      );
    return row;
  });
  el('timeline').replaceChildren(
    ...(timeline.length ? timeline : [empty(busy ? '等待运行器启动' : '当前没有正在运行的批次')]),
  );
  if (executionRows.length > timelinePageSize) {
    const navigate = (next) => {
      timelineOffset = next;
      draw(data);
    };
    el('timeline').append(
      row(
        make(
          'span',
          `${offset + 1}–${Math.min(offset + timelinePageSize, executionRows.length)} / ${executionRows.length}`,
        ),
        ...(offset ? [button('上一页', () => navigate(offset - timelinePageSize))] : []),
        ...(offset + timelinePageSize < executionRows.length
          ? [button('下一页', () => navigate(offset + timelinePageSize))]
          : []),
        button('跟随当前用例', () => navigate(undefined)),
      ),
    );
  }
  drawHistory(data.history);
}
function drawHistory(history) {
  const query = el('report-query').value.trim().toLowerCase();
  const filter = el('filter').value;
  const filtered = history.filter(
    ({ id, status, suiteId, tests }) =>
      (!filter || status === filter || tests?.some((item) => item.status === filter)) &&
      (!query ||
        [id, suiteId, ...(tests ?? []).map(({ testId }) => testId)].some((value) =>
          value?.toLowerCase().includes(query),
        )),
  );
  const key = JSON.stringify(filtered);
  if (key === historyListKey) return;
  historyListKey = key;
  el('history-result-count').textContent = `${filtered.length} 个批次`;
  const reports = filtered.map(({ id, status, startedAt, suiteId, tests = [], coldStarts, screenshots }) => {
    const row = make('li');
    const a = withClass('a', 'history-link');
    const summary = withClass('span', 'identity');
    const metrics = [
      new Date(startedAt).toLocaleString('zh-CN'),
      tests.length && `${tests.filter(({ status }) => status === 'passed').length}/${tests.length} 通过`,
      Number.isFinite(coldStarts) && `${coldStarts} 次冷启动`,
      screenshots > 0 && `${screenshots} 张截图`,
    ].filter(Boolean);
    summary.append(
      make('strong', suiteId ?? tests[0]?.testId ?? '单例'),
      withClass('span', 'meta', metrics.join(' · ')),
    );
    a.title = id;
    a.append(summary, badge(status));
    const path = `${id}/${status === 'running' ? 'batch.json' : 'report.html'}`;
    a.href = path;
    if (globalThis.pilotCenterOpenReport)
      a.onclick = (event) => {
        event.preventDefault();
        globalThis.pilotCenterOpenReport(path);
      };
    row.append(a);
    return row;
  });
  el('history').replaceChildren(...(reports.length ? reports : [empty('没有匹配的报告')]));
}
let polling = false;
async function refresh() {
  if (polling) return;
  polling = true;
  try {
    const res = await request(suiteOffset ? 'api?suiteOffset=' + suiteOffset : 'api');
    if (!res.ok) throw Error();
    draw(await res.json());
  } catch {
    el('error').textContent = '无法读取测试中心。';
    el('center-status').textContent = '连接中断';
    el('center-status').className = 'badge error';
  } finally {
    polling = false;
  }
}
el('filter').onchange = el('report-query').oninput = () => {
  if (state) drawHistory(state.history);
};
el('suite').onclick = () => post(`suite/${encodeURIComponent(el('suites').value)}`);
el('suite-batch').onclick = () => post('enqueue', hdr, JSON.stringify({ suiteIds: [...selectedSuites] }));
el('cancel').onclick = () => state?.active?.id && post(`cancel/${state.active.id}`);
el('next').onclick = () => {
  const batch = state?.active;
  const occurrence = el('next-case').value;
  const position = batch?.cases?.findIndex((item) => item.occurrence === occurrence) ?? -1;
  if (position > 0)
    void post(`next/${batch.id}`, {
      ...hdr,
      'x-pilot-next': String(position),
      'x-pilot-occurrence': occurrence,
    });
};

const selection = () => (draft.file === 'tests.json' ? draft.value.tests : draft.value);
const json = (value) => JSON.stringify(value, null, 2);
const writeForm = () => {
  el('editor').value = json(draft.value);
};
const fields = el('fields');
const row = (...nodes) => {
  const line = make('div');
  line.className = 'row';
  line.append(...nodes);
  return line;
};
const button = (name, action) => Object.assign(make('button', name), { onclick: action });
const label = (name, input) => {
  const tag = make('label', `${name} `);
  tag.append(input);
  return tag;
};
const field = (name, value, save, choices) => {
  const input = make(choices ? 'select' : 'input');
  if (choices) setOptions(input, choices, value);
  else input.value = value ?? '';
  input.onchange = () => {
    save(input.value);
    writeForm();
  };
  return label(name, input);
};
const move = (list, from, to) => {
  if (to < 0 || to >= list.length) return;
  list.splice(to, 0, list.splice(from, 1)[0]);
  render();
};
const refs = (id) =>
  (draft?.allSuites ?? state.suites).flatMap((suite) =>
    suite.cases.flatMap((item, i) => ((item.testId ?? item) === id ? [`${suite.id} #${i + 1}`] : [])),
  );
function actionEditor(ref, redraw) {
  const catalogue = draft.catalogue.filter(({ actions }) => actions.length);
  return row(
    field(
      '操作 Scene',
      ref.sceneId,
      (value) => {
        ref.sceneId = value;
        ref.actionId = catalogue.find(({ id }) => id === value)?.actions[0]?.id ?? '';
        redraw();
      },
      catalogue,
    ),
    field(
      'Action',
      ref.actionId,
      (value) => {
        ref.actionId = value;
      },
      catalogue.find(({ id }) => id === ref.sceneId)?.actions ?? [],
    ),
  );
}
const firstAction = () => {
  const scene = draft.catalogue.find(({ actions }) => actions.length);
  return { sceneId: scene?.id ?? '', actionId: scene?.actions[0].id ?? '' };
};
const assertionNames = { http: 'HTTP', ws: 'WS', ui: 'UI', uiGroups: '组合 UI' };
const assertionDefaults = {
  http: () => ({ match: { method: 'GET', path: '/replace-with-path' }, status: 200 }),
  ws: () => ({ url: 'wss://replace.example.test/events', direction: 'inbound' }),
  ui: () => ({ selector: { source: 'flutter', key: 'replace-with-key' }, state: 'visible' }),
  uiGroups: () => ({
    ancestor: { source: 'flutter', key: 'order-row' },
    all: [{ key: 'order.status', textEquals: '待成交' }],
  }),
};
const set = (object, key, value) => {
  if (value === undefined) delete object[key];
  else object[key] = value;
};
const choices = (values) => values.map((id) => ({ id }));
const edit = (name, object, key, { number = false, keepEmpty = false, options } = {}) =>
  field(
    name,
    object[key],
    (value) => set(object, key, value === '' && !keepEmpty ? undefined : number ? Number(value) : value),
    options && choices(options),
  );
// JSON is limited to a single typed field where preserving scalar types matters.
// All saved data still goes through the production test compiler.
function jsonField(name, object, key) {
  const input = make('textarea');
  input.rows = 2;
  input.value = object[key] === undefined ? '' : json(object[key]);
  input.oninput = () => input.setCustomValidity('');
  input.onchange = () => {
    try {
      set(object, key, input.value.trim() ? JSON.parse(input.value) : undefined);
      writeForm();
    } catch {
      input.setCustomValidity('该字段不是有效的 JSON');
      input.reportValidity();
    }
  };
  return label(name, input);
}
function keyField(name, object) {
  return field(name, object.key, (value) => {
    object.key = typeof object.key === 'number' ? Number(value) : value;
  });
}
function mapEditor(title, entry, key, valueType = 'json') {
  const box = make('fieldset');
  box.append(make('legend', title));
  for (const [name, value] of Object.entries(entry[key] ?? {})) {
    let current = name;
    const line = row();
    const path = make('input');
    path.value = name;
    const input = make('input');
    input.value = valueType === 'json' ? JSON.stringify(value) : value;
    const update = () => {
      const target = path.value;
      let parsed;
      path.setCustomValidity('');
      input.setCustomValidity('');
      if (target !== current && Object.hasOwn(entry[key], target)) {
        path.setCustomValidity('条件名称重复');
        path.reportValidity();
        return;
      }
      try {
        parsed = valueType === 'json' ? JSON.parse(input.value) : input.value;
      } catch {
        input.setCustomValidity('期望值不是有效的 JSON');
        input.reportValidity();
        return;
      }
      entry[key] = Object.fromEntries(
        Object.entries(entry[key]).map(([k, v]) => (k === current ? [target, parsed] : [k, v])),
      );
      current = target;
      writeForm();
    };
    for (const node of [path, input]) node.onchange = update;
    line.append(
      label(valueType === 'pointer' ? '变量名' : 'JSON Pointer', path),
      label(valueType === 'pointer' ? '响应 JSON Pointer' : '期望值（JSON）', input),
      button('删除条件', () => {
        delete entry[key][current];
        if (!Object.keys(entry[key]).length) delete entry[key];
        render();
      }),
    );
    box.append(line);
  }
  box.append(
    button('添加条件', () => {
      const map = entry[key] ?? {};
      let index = 1;
      const prefix = valueType === 'pointer' ? 'value' : '/field';
      while (Object.hasOwn(map, `${prefix}${index}`)) index++;
      entry[key] = { ...map, [`${prefix}${index}`]: valueType === 'pointer' ? '/response/body' : '' };
      render();
    }),
  );
  return box;
}
function assertionEditor(kind, entry, { outcome = false } = {}) {
  const numeric = { number: true };
  const blocks = [row(edit('断言 ID', entry, 'id'), edit('断言超时 ms', entry, 'timeoutMs', numeric))];
  if (kind === 'http') {
    blocks.push(
      row(
        edit('方法', entry.match, 'method'),
        edit('主机', entry.match, 'host'),
        edit('路径', entry.match, 'path'),
      ),
      row(
        edit('HTTP 状态码', entry, 'status', numeric),
        edit('规则 ID', entry, 'ruleId'),
        field(
          '必须命中 Mock',
          entry.mocked === undefined ? '' : String(entry.mocked),
          (v) => set(entry, 'mocked', v ? v === 'true' : undefined),
          [
            { id: '', name: '不检查' },
            { id: 'true', name: '是' },
            { id: 'false', name: '否' },
          ],
        ),
      ),
      mapEditor('原始请求 JSON Pointer 条件', entry, 'requestJson'),
      mapEditor('响应 JSON Pointer 条件', entry, 'responseJson'),
    );
    if (draft.value.version === 3 && !outcome) {
      blocks.push(mapEditor('提取变量', entry, 'extract', 'pointer'));
      if (entry.count)
        blocks.push(
          row(
            ...[
              ['必须次数', 'exactly'],
              ['最少次数', 'min'],
              ['最多次数', 'max'],
              ['观察时长 ms', 'settleMs'],
            ].map(([name, key]) => edit(name, entry.count, key, numeric)),
            button('移除请求次数', () => {
              delete entry.count;
              render();
            }),
          ),
        );
      else
        blocks.push(
          button('添加请求次数', () => {
            entry.count = { exactly: 1 };
            render();
          }),
        );
    }
  } else if (kind === 'ws') {
    blocks.push(
      row(
        edit('WS URL', entry, 'url'),
        edit('方向', entry, 'direction', { options: ['', 'inbound', 'outbound'] }),
        edit('消息来源', entry, 'outcome', { options: ['', 'original', 'replaced', 'dropped', 'synthetic'] }),
      ),
      edit('包含文字', entry, 'contains'),
      mapEditor('消息 JSON Pointer 条件', entry, 'json'),
    );
  } else if (kind === 'ui') {
    blocks.push(
      row(
        keyField('Flutter Key', entry.selector),
        edit('UI 状态', entry, 'state', {
          options: ['present', 'absent', 'visible', 'enabled', 'actionable', 'text_equals', 'text_contains'],
        }),
        edit('期望文字', entry, 'text', { keepEmpty: true }),
        edit('稳定观察 ms', entry, 'stableForMs', numeric),
      ),
    );
    const ancestor = entry.selector.ancestor;
    blocks.push(
      row(
        ...(ancestor
          ? [
              keyField('祖先 Key', ancestor),
              button('移除祖先', () => {
                delete entry.selector.ancestor;
                render();
              }),
            ]
          : [
              button('添加祖先', () => {
                entry.selector.ancestor = { key: 'ancestor-key' };
                render();
              }),
            ]),
      ),
    );
  } else {
    blocks.push(
      row(keyField('组合断言祖先 Key', entry.ancestor), edit('稳定观察 ms', entry, 'stableForMs', numeric)),
    );
    entry.all.forEach((condition, i) => {
      const key = 'decimalEquals' in condition ? 'decimalEquals' : 'textEquals';
      blocks.push(
        row(
          keyField(`子控件 Key ${i + 1}`, condition),
          field(
            '比较方式',
            key,
            (v) => {
              const value = condition[key];
              delete condition[key];
              condition[v] = value;
              render();
            },
            [
              { id: 'textEquals', name: '文字相等' },
              { id: 'decimalEquals', name: '十进制数值相等' },
            ],
          ),
          edit('期望值', condition, key, { keepEmpty: true }),
          button('移除子条件', () => {
            entry.all.splice(i, 1);
            render();
          }),
        ),
      );
    });
    blocks.push(
      button('添加子条件', () => {
        entry.all.push({ key: 'replace-with-key', textEquals: '' });
        render();
      }),
    );
  }
  return blocks;
}
function outcomeEditor(item) {
  const wrapper = make('section');
  const available = () =>
    new Set(
      [
        ...Object.values(item.expect).flat(),
        ...(item.outcomes ?? []).flatMap((branch) => [
          branch.when,
          ...(branch.ui ?? []),
          ...(branch.uiGroups ?? []),
        ]),
      ].map(({ id }) => id),
    );
  const fresh = (prefix) => {
    const used = available();
    let i = 1;
    while (used.has(`${prefix}${i}`)) i++;
    return `${prefix}${i}`;
  };
  const newAssertion = (kind) => ({ id: fresh(`branch_${kind}`), ...assertionDefaults[kind]() });
  const add = () => {
    const branches = (item.outcomes ??= []);
    let i = 1;
    while (branches.some(({ id }) => id === `outcome${i}`)) i++;
    branches.push({ id: `outcome${i}`, when: newAssertion('http') });
    branches.at(-1).ui = [newAssertion('ui')];
  };
  if (!item.outcomes) {
    wrapper.append(
      button('配置结果分支', () => {
        const earlier = checkpointOptions(item.steps, item.steps.length).filter(Boolean);
        if (!earlier.length) return;
        add();
        add();
        let i = 1;
        while (item.steps.some(({ id }) => id === `result${i}`)) i++;
        item.steps.push({ id: `result${i}`, selectOutcome: true, since: earlier.at(-1), timeoutMs: 10000 });
        render();
      }),
    );
    return wrapper;
  }
  wrapper.append(make('h3', '结果分支'));
  for (const [i, branch] of item.outcomes.entries()) {
    const box = make('fieldset');
    const kind = 'match' in branch.when ? 'http' : 'ws';
    box.append(
      make('legend', `分支 ${i + 1}`),
      row(
        edit('分支 ID', branch, 'id'),
        field(
          '网络证据',
          kind,
          (value) => {
            branch.when = newAssertion(value);
            render();
          },
          choices(['http', 'ws']),
        ),
        button('删除分支', () => {
          if (item.outcomes.length > 2) item.outcomes.splice(i, 1);
          render();
        }),
      ),
      ...assertionEditor(kind, branch.when, { outcome: true }),
    );
    if (branch.action)
      box.append(
        actionEditor(branch.action, render),
        jsonField('分支动作输入', branch, 'inputs'),
        button('移除分支动作', () => {
          delete branch.action;
          delete branch.inputs;
          render();
        }),
      );
    else
      box.append(
        button('添加分支动作', () => {
          branch.action = firstAction();
          render();
        }),
      );
    for (const uiKind of ['ui', 'uiGroups']) {
      for (const [index, entry] of (branch[uiKind] ?? []).entries()) {
        box.append(
          ...assertionEditor(uiKind, entry),
          button('删除分支 UI 断言', () => {
            branch[uiKind].splice(index, 1);
            render();
          }),
        );
      }
      box.append(
        button(`添加分支 ${assertionNames[uiKind]} 断言`, () => {
          (branch[uiKind] ??= []).push(newAssertion(uiKind));
          render();
        }),
      );
    }
    wrapper.append(box);
  }
  wrapper.append(
    row(
      button('添加结果分支', () => {
        if (item.outcomes.length < 10) add();
        render();
      }),
      button('移除结果分支配置', () => {
        delete item.outcomes;
        item.steps = item.steps.filter((step) => !step.selectOutcome);
        render();
      }),
    ),
  );
  return wrapper;
}
function checkpointOptions(steps, index, current) {
  return [
    ...new Set([
      '',
      ...steps
        .slice(0, index)
        .flatMap((step) =>
          'await' in step
            ? [`${step.await}.passed`]
            : step.runtime
              ? [`${step.id}.ready`]
              : step.action
                ? [`${step.id}.dispatch`]
                : [],
        ),
      ...(current ? [current] : []),
    ]),
  ];
}
function render(sync = true) {
  const items = draft ? selection() : [];
  editing = Math.max(0, Math.min(editing, items.length - 1));
  const item = items[editing];
  setOptions(
    el('managed'),
    items.map(({ id, name }, i) => ({ id: String(i), name: name ?? id })),
    String(editing),
  );
  if (item) el('managed').value = String(editing);
  el('save').disabled = !draft || saving;
  el('new').disabled = !draft;
  el('duplicate').disabled = el('remove').disabled = !item;
  fields.replaceChildren();
  el('impact').textContent = '';
  if (!item) {
    if (draft && sync) writeForm();
    return;
  }
  fields.append(
    row(
      field('ID', item.id, (v) => {
        item.id = v;
      }),
    ),
  );
  if (draft.file === 'suites.json') {
    fields.append(
      row(
        field(
          '例间隔离',
          item.betweenCases ?? 'auto',
          (value) => {
            item.betweenCases = value;
            if (value === 'ui_reset' || value === 'reuse')
              item.isolation ??= { resetAction: firstAction(), verifyAction: firstAction() };
            if (value !== 'reuse' && item.isolation) delete item.isolation.entryAction;
            if (value === 'hot_restart' || value === 'host_reset') delete item.isolation;
            render();
          },
          [
            { id: 'auto', name: '自动' },
            { id: 'hot_restart', name: '热重启' },
            { id: 'ui_reset', name: 'UI 恢复' },
            { id: 'host_reset', name: '宿主清理' },
            { id: 'reuse', name: '保留页面和登录态（严格 Mock）' },
          ],
        ),
      ),
    );
    if (item.betweenCases === 'reuse' && item.isolation) {
      fields.append(
        make('p', '首次进入或单例运行时可使用公共登录或导航动作。每例验证账号和页面，刷新放在用例主步骤。'),
      );
      if (item.isolation.entryAction)
        fields.append(
          actionEditor(item.isolation.entryAction, render),
          button('移除首次进入动作', () => {
            delete item.isolation.entryAction;
            render();
          }),
        );
      else
        fields.append(
          button('添加首次进入动作', () => {
            item.isolation.entryAction = firstAction();
            render();
          }),
        );
    }
    if (item.isolation)
      fields.append(
        make('p', '恢复动作'),
        actionEditor(item.isolation.resetAction, render),
        make('p', '只读起点验证动作'),
        actionEditor(item.isolation.verifyAction, render),
      );
    item.cases.forEach((value, i) => {
      const fixture = typeof value === 'string' ? { testId: value } : value;
      const set = (key, val) => {
        fixture[key] = val;
        item.cases[i] = fixture;
      };
      const box = make('fieldset');
      box.append(
        make('legend', `第 ${i + 1} 例`),
        row(
          field('用例', fixture.testId, (v) => set('testId', v), draft.caseOptions ?? state.tests),
          field('Mock 延迟 ms', fixture.delayMs ?? 0, (v) => set('delayMs', Number(v))),
          button('上移', () => move(item.cases, i, i - 1)),
          button('下移', () => move(item.cases, i, i + 1)),
          button('移除', () => {
            item.cases.splice(i, 1);
            render();
          }),
        ),
      );
      for (const [permission, value] of Object.entries(fixture.permissions ?? {}))
        box.append(
          row(
            field(
              `模拟权限 ${permission}`,
              value,
              (v) => {
                fixture.permissions[permission] = v;
              },
              [{ id: 'granted' }, { id: 'denied' }],
            ),
            button('删除权限', () => {
              delete fixture.permissions[permission];
              render();
            }),
          ),
        );
      const permission = make('input');
      permission.placeholder = '权限名称';
      box.append(
        row(
          permission,
          button('新增模拟权限', () => {
            if (permission.value) {
              set('permissions', { ...fixture.permissions, [permission.value]: 'granted' });
              render();
            }
          }),
        ),
      );
      if (fixture.systemPermission) {
        const plan = fixture.systemPermission;
        box.append(
          row(
            field('真实权限 ID', plan.id, (v) => {
              plan.id = v;
            }),
            field(
              '真实权限选择',
              plan.choice,
              (v) => {
                plan.choice = v;
              },
              [{ id: 'allow' }, { id: 'deny' }],
            ),
            field('真实权限触发点', plan.trigger, (v) => {
              plan.trigger = v;
            }),
            field('权限超时 ms', plan.timeoutMs, (v) => {
              plan.timeoutMs = Number(v);
            }),
            button('移除真实权限', () => {
              delete fixture.systemPermission;
              render();
            }),
          ),
        );
        for (const platform of ['ios', 'android']) {
          const settings = plan[platform];
          if (!settings)
            box.append(
              row(
                button(`添加 ${platform} 选择器`, () => {
                  plan[platform] =
                    platform === 'ios'
                      ? { title: '', allow: 'Allow', deny: 'Don’t Allow' }
                      : { title: '', allow: 'permission_allow_button', deny: 'permission_deny_button' };
                  render();
                }),
              ),
            );
          else
            box.append(
              row(
                field(`${platform} 弹窗标题`, settings.title, (v) => {
                  settings.title = v;
                }),
                field(`${platform} 允许`, settings.allow, (v) => {
                  settings.allow = v;
                }),
                field(`${platform} 拒绝`, settings.deny, (v) => {
                  settings.deny = v;
                }),
                button(`移除 ${platform} 选择器`, () => {
                  delete plan[platform];
                  render();
                }),
              ),
            );
        }
      } else
        box.append(
          row(
            button('配置真实首次权限', () => {
              set('systemPermission', {
                id: 'notifications',
                initial: 'not_determined',
                trigger: 'startup',
                choice: 'allow',
                timeoutMs: 15000,
              });
              render();
            }),
          ),
        );
      fields.append(box);
    });
    fields.append(
      button('加入用例', () => {
        if (state.tests[0]) {
          item.cases.push(state.tests[0].id);
          render();
        }
      }),
    );
    el('impact').textContent =
      `隔离 ${item.betweenCases ?? 'auto'} · 公共 Scene：${draft.commonScenes.join('、') || '无'}`;
  } else {
    fields.append(
      row(
        field('标签（逗号分隔）', item.tags?.join(', ') ?? '', (v) => {
          const tags = [
            ...new Set(
              v
                .split(/[,，]/)
                .map((t) => t.trim())
                .filter(Boolean),
            ),
          ];
          if (tags.length) item.tags = tags;
          else delete item.tags;
        }),
        field('业务分组', item.groupId ?? '', (v) => {
          if (v) item.groupId = v;
          else delete item.groupId;
        }),
        field('名称', item.name, (v) => {
          item.name = v;
        }),
        field(
          'Mock Scene',
          item.sceneId ?? '',
          (v) => {
            if (v) item.sceneId = v;
            else delete item.sceneId;
          },
          [{ id: '', name: '无' }, ...draft.catalogue],
        ),
      ),
    );
    const impact = refs(item.id);
    el('impact').textContent =
      `套件引用：${impact.join('、') || '无'} · 公共 Scene：${draft.commonScenes.join('、') || '无'}`;
    fields.append(
      row(
        edit('整例超时 ms', item, 'timeoutMs', { number: true }),
        jsonField('用例输入参数', item, 'inputs'),
      ),
    );
    if (item.action) fields.append(actionEditor(item.action, render));
    for (const [i, step] of (item.steps ?? []).entries()) {
      const box = make('fieldset');
      box.append(make('legend', `步骤 ${i + 1}`));
      if (step.action)
        box.append(
          row(
            field('步骤 ID', step.id, (v) => {
              step.id = v;
            }),
          ),
          actionEditor(step.action, render),
        );
      else if (step.runtime)
        box.append(
          row(
            field('步骤 ID', step.id, (v) => {
              step.id = v;
            }),
            field(
              '热更新',
              step.runtime,
              (v) => {
                step.runtime = v;
              },
              [{ id: 'hot_reload' }, { id: 'hot_restart' }],
            ),
          ),
        );
      else if ('await' in step)
        box.append(
          row(
            field(
              '断言',
              step.await,
              (v) => {
                step.await = v;
              },
              Object.values(item.expect).flat(),
            ),
            edit('等待起点', step, 'since', { options: checkpointOptions(item.steps, i, step.since) }),
          ),
        );
      else
        box.append(
          row(
            edit('结果分支步骤 ID', step, 'id'),
            edit('等待起点', step, 'since', { options: checkpointOptions(item.steps, i, step.since) }),
          ),
        );
      box.append(
        row(
          ...(!step.action ? [edit('超时 ms', step, 'timeoutMs', { number: true })] : []),
          button('上移', () => move(item.steps, i, i - 1)),
          button('下移', () => move(item.steps, i, i + 1)),
          button('移除', () => {
            item.steps.splice(i, 1);
            render();
          }),
        ),
      );
      fields.append(box);
    }
    if (item.steps)
      fields.append(
        row(
          button('添加动作', () => {
            item.steps.push({ id: `step${item.steps.length + 1}`, action: firstAction() });
            render();
          }),
          button('添加等待', () => {
            item.steps.push({ await: Object.values(item.expect).flat()[0]?.id ?? '', timeoutMs: 10000 });
            render();
          }),
          button('添加热更新', () => {
            item.steps.push({ id: `step${item.steps.length + 1}`, runtime: 'hot_restart' });
            render();
          }),
        ),
      );
    const kinds = draft.value.version === 3 ? ['http', 'ws', 'ui', 'uiGroups'] : ['http', 'ws', 'ui'];
    for (const kind of kinds) {
      const entries = item.expect[kind] ?? [];
      for (const [index, entry] of entries.entries()) {
        const box = make('fieldset');
        box.append(
          make('legend', `断言 ${kind} · ${entry.id}`),
          ...assertionEditor(kind, entry),
          button('删除断言', () => {
            entries.splice(index, 1);
            render();
          }),
        );
        fields.append(box);
      }
    }
    fields.append(
      row(
        ...kinds.map((kind) =>
          button(`添加 ${assertionNames[kind]} 断言`, () => {
            const entries = (item.expect[kind] ??= []);
            const taken = new Set(
              Object.values(item.expect)
                .flat()
                .map(({ id }) => id),
            );
            let number = entries.length + 1;
            while (taken.has(`${kind}${number}`)) number++;
            entries.push({ id: `${kind}${number}`, ...assertionDefaults[kind]() });
            render();
          }),
        ),
      ),
    );
    if (draft.value.version === 3 && item.steps) fields.append(outcomeEditor(item));
  }
  if (sync) writeForm();
}
el('managed').onchange = () => {
  editing = Number(el('managed').value);
  render();
};
el('definition').onchange = () => {
  draft = undefined;
  el('editor').value = '';
  render();
};
el('read').onclick = async () => {
  const file = el('definition').value;
  try {
    const res = await request('definitions');
    if (!res.ok) throw Error();
    const data = await res.json();
    if (file !== el('definition').value) return;
    const item = file === 'tests.json' ? data.tests : data.suites;
    draft = {
      file,
      revision: item.revision,
      revisions: item.revisions,
      baseline: item.raw ? JSON.parse(item.raw) : structuredClone(item.value),
      value: item.raw ? JSON.parse(item.raw) : item.value,
      caseOptions:
        file === 'suites.json'
          ? JSON.parse(data.tests.raw).tests.map(({ id, name }) => ({ id, name }))
          : undefined,
      allSuites: data.suites.value,
      catalogue: data.catalogue,
      commonScenes: data.commonScenes,
    };
    editing = 0;
    render();
    el('definition-status').textContent = '已读取磁盘版本。';
  } catch {
    el('definition-status').textContent = '无法读取定义。';
  }
};
el('editor').onchange = () => {
  try {
    const value = JSON.parse(el('editor').value);
    if (!(draft.file === 'tests.json' ? Array.isArray(value.tests) : Array.isArray(value))) return;
    draft.value = value;
    render(false);
  } catch {
    /* Save reports the invalid JSON. */
  }
};
const unique = (base) => {
  let id = base,
    number = 2;
  while (selection().some((entry) => entry.id === id)) id = `${base}${number++}`;
  return id;
};
el('new').onclick = () => {
  const item =
    draft.file === 'tests.json'
      ? {
          id: unique('new_test'),
          name: '新用例',
          ...(draft.value.version === 3
            ? { steps: [{ id: 'main', action: firstAction() }] }
            : { action: firstAction() }),
          expect: {
            ui: [{ id: 'ready', selector: { source: 'flutter', key: 'replace-with-key' }, state: 'visible' }],
          },
        }
      : {
          id: unique('new_suite'),
          betweenCases: 'auto',
          cases: state.tests[0] ? [state.tests[0].id] : [],
        };
  selection().push(item);
  editing = selection().length - 1;
  render();
};
el('duplicate').onclick = () => {
  const item = structuredClone(selection()[editing]);
  item.id = unique(`${item.id}_copy`.slice(0, 100));
  selection().push(item);
  editing = selection().length - 1;
  render();
};
el('remove').onclick = () => {
  const impact = draft.file === 'tests.json' ? refs(selection()[editing].id) : [];
  if (impact.length) {
    el('definition-status').textContent = `先移除套件引用：${impact.join('、')}`;
    return;
  }
  selection().splice(editing, 1);
  render();
};
el('save').onclick = async () => {
  const invalid = fields.querySelector(':invalid');
  if (invalid) return invalid.reportValidity();
  if (!draft || saving) return;
  const current = draft,
    raw = el('editor').value;
  saving = true;
  el('save').disabled = true;
  try {
    const payload = {
      file: current.file,
      revision: current.revision,
      ...(current.file === 'tests.json' ? { raw } : { suites: JSON.parse(raw) }),
    };
    const tests = current.file === 'tests.json';
    const next = JSON.parse(raw);
    const rows = tests ? next.tests : next;
    const base = tests ? current.baseline.tests : current.baseline;
    let changed = -1;
    if (
      current.revisions &&
      Array.isArray(rows) &&
      rows.length === base.length &&
      (!tests || (next.version === current.baseline.version && Object.keys(next).length === 2))
    ) {
      const edits = rows.flatMap((row, i) => (JSON.stringify(row) === JSON.stringify(base[i]) ? [] : [i]));
      if (edits.length === 1 && rows[edits[0]]?.id === base[edits[0]].id) {
        changed = edits[0];
        payload.documentRevision = current.revision;
        payload.resourceId = rows[changed].id;
        payload.revision = current.revisions[changed];
        if (tests) payload.raw = JSON.stringify(rows[changed]);
        else payload.suites = rows[changed];
      }
    }
    if (changed < 0 && tests && current.checkBaseline) {
      const saved = await request('definitions');
      if (!saved.ok) throw Error();
      const latest = (await saved.json()).tests;
      if (JSON.stringify(JSON.parse(latest.raw)) !== JSON.stringify(current.baseline)) {
        el('definition-status').textContent = '定义已被修改，重新读取后再保存。';
        return;
      }
      payload.revision = latest.revision;
    }
    const res = await request('definitions', { method: 'POST', headers: hdr, body: JSON.stringify(payload) });
    const response = await res.json();
    el('definition-status').textContent = response.error ?? '已通过校验并保存。';
    if (res.ok && draft === current) {
      if (changed >= 0) {
        current.revisions[changed] = response.resourceRevision;
        current.baseline = next;
        current.checkBaseline = tests && !response.documentMatches;
        // Structural edits require a fresh snapshot if another resource changed.
        current.revision = response.documentMatches ? response.revision : current.revision;
      } else {
        current.baseline = next;
        current.revision = response.revision;
        current.revisions = undefined;
        current.checkBaseline = false;
      }
    }
    await refresh();
  } catch {
    el('definition-status').textContent = 'JSON 无效或中心不可用。';
  } finally {
    saving = false;
    el('save').disabled = !draft;
  }
};
render();

// Layout only the requested page. Keep coordinates independent of zoom and the DOM.
function layoutFlow({ data: { nodes, version, total } }) {
  if (nodes[0]?.kind === '业务') {
    for (const [i, node] of nodes.entries()) {
      node.x = i % 2 ? 250 : 0;
      node.y = 96 + Math.floor(i / 2) * 84;
    }
    nodes.unshift({ index: -2, x: 125, y: 0, kind: '概览', label: '全部匹配用例', count: total });
    self.postMessage({ nodes, version });
    return;
  }
  const byIndex = new Map(nodes.map((node) => [node.index, node]));
  const roots = [];
  for (const node of nodes) {
    node.children = [];
    const parent = byIndex.get(node.parent);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  let column = 0;
  function position(node, depth) {
    const start = column;
    for (const child of node.children) position(child, depth + 1);
    if (!node.children.length) column++;
    node.x = (start + column - 1) * 113;
    node.y = depth * 100;
    delete node.children;
  }
  for (const node of roots) position(node, 0);
  for (const node of nodes) {
    const parent = byIndex.get(node.parent);
    if (parent) node.y = parent.y + 100;
    if (node.kind === '汇合') {
      const tails = node.dependencies?.map((id) => byIndex.get(id)).filter(Boolean) ?? [];
      node.y = Math.max(node.y, ...tails.map((n) => n.y + 100));
      if (parent) node.x = parent.x;
    }
  }
  self.postMessage({ nodes, version });
}
function flowView() {
  const canvas = el('flow-canvas'),
    context = canvas.getContext('2d');
  const workerUrl = URL.createObjectURL(
    new Blob(['self.onmessage=' + layoutFlow.toString()], { type: 'text/javascript' }),
  );
  const worker = new Worker(workerUrl);
  URL.revokeObjectURL(workerUrl);
  const choices = new Map();
  const collapsed = new Map();
  const branchKey = () => JSON.stringify([query.group, query.test]);
  let query = {},
    version = 0,
    signature,
    graph = [],
    zoom = 1,
    x = 0,
    y = 0,
    drag,
    focus,
    frame,
    timer,
    reset = true;
  const details = el('flow-details'),
    error = el('flow-error');
  const entry = (label, action) => Object.assign(button(label, action), { className: 'entry' });
  const statusName = (value) =>
    ({ completed: '完成', pending: '等待', sent: '已发送', dispatching: '发送中', ...statuses })[value] ??
    value;
  function paint() {
    frame = undefined;
    const width = canvas.clientWidth,
      height = canvas.clientHeight,
      ratio = devicePixelRatio;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.translate(x, y);
    context.scale(zoom, zoom);
    const map = new Map(graph.map((node) => [node.index, node]));
    const highlighted = new Set();
    for (let current = map.get(focus); current; current = map.get(current.parent))
      highlighted.add(current.index);
    if (graph[0]?.kind === '概览') {
      context.strokeStyle = '#afa2d1';
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(227, 64);
      context.lineTo(227, graph.at(-1).y + 32);
      for (const node of graph.slice(1)) {
        context.moveTo(227, node.y + 32);
        context.lineTo(node.x ? 250 : 204, node.y + 32);
      }
      context.stroke();
    }
    for (const node of graph) {
      for (const source of node.dependencies ?? []) {
        const from = map.get(source);
        if (!from || from.index === node.parent) continue;
        context.beginPath();
        context.strokeStyle = from.status === 'passed' ? '#138367' : '#aaa0cb';
        context.setLineDash(node.kind === '汇合' ? [] : [4, 5]);
        context.moveTo(from.x + 102, from.y + 64);
        context.lineTo(node.x + 102, node.y);
        context.stroke();
        context.setLineDash([]);
      }
      if (node.kind === '汇合') continue;
      const parent = map.get(node.parent);
      if (!parent && node.previous) {
        context.fillStyle = '#5439bb';
        context.font = '12px system-ui';
        context.fillText('↥ ' + node.previous.label, node.x + 10, node.y - 6, 180);
      }
      if (!parent) continue;
      if (node.y * zoom + y < 0 || parent.y * zoom + y > height) continue;
      context.strokeStyle = highlighted.has(node.index) ? '#5439bb' : '#aaa0cb';
      context.lineWidth = 1.6;
      context.beginPath();
      context.moveTo(parent.x + 102, parent.y + 64);
      context.bezierCurveTo(parent.x + 102, parent.y + 88, node.x + 102, node.y - 24, node.x + 102, node.y);
      context.stroke();
    }
    for (const node of graph) {
      if (
        (node.x + 204) * zoom + x < 0 ||
        node.x * zoom + x > width ||
        (node.y + 64) * zoom + y < 0 ||
        node.y * zoom + y > height
      )
        continue;
      const color =
        {
          passed: '#138367',
          completed: '#138367',
          failed: '#c4363c',
          error: '#c4363c',
          uncertain: '#985307',
          running: '#1368bc',
          skipped: '#888399',
        }[node.status] ?? '#5439bb';
      context.beginPath();
      context.roundRect(node.x, node.y, 204, 64, 11);
      context.fillStyle = highlighted.has(node.index) ? '#efebfc' : 'white';
      context.fill();
      context.strokeStyle = focus === node.index || node.status ? color : '#d6cfee';
      context.lineWidth = focus === node.index ? 2.5 : 1.25;
      context.stroke();
      context.fillStyle = color;
      context.font = '600 12px system-ui';
      context.fillText(
        [node.kind, node.count && node.count + ' 条', statusName(node.status)].filter(Boolean).join(' · '),
        node.x + 12,
        node.y + 22,
        180,
      );
      context.fillStyle = '#201c30';
      context.font = '600 14px system-ui';
      context.fillText((node.folded ? '＋ ' : '') + node.label, node.x + 12, node.y + 46, 180);
    }
  }
  function schedule() {
    frame ??= requestAnimationFrame(paint);
  }
  function center(node = graph[0]) {
    if (!node) return;
    x = canvas.clientWidth / 2 - (node.x + 102) * zoom;
    y = node.y ? canvas.clientHeight / 2 - (node.y + 32) * zoom : 24;
    schedule();
  }
  function scale(amount, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
    const old = zoom;
    zoom = Math.min(2, Math.max(0.15, zoom * amount));
    x = cx - ((cx - x) * zoom) / old;
    y = cy - ((cy - y) * zoom) / old;
    schedule();
  }
  el('flow-zoom').append(
    button('−', () => scale(0.8)),
    button('＋', () => scale(1.25)),
    button('适应画布', () => {
      zoom = Math.min(
        1,
        (canvas.clientWidth - 36) / Math.max(204, ...graph.map((n) => n.x + 204)),
        (canvas.clientHeight - 72) / Math.max(64, ...graph.map((n) => n.y + 64)),
      );
      x = 18;
      y = 20;
      schedule();
    }),
  );
  worker.onmessage = ({ data }) => {
    if (data.version !== version) return;
    graph = data.nodes;
    if (reset) {
      zoom = graph[0]?.kind === '概览' ? Math.min(1, (canvas.clientWidth - 32) / 454) : 1;
      center(graph.find((n) => n.index === focus) ?? graph.find((n) => n.status === 'failed') ?? graph[0]);
      reset = false;
    }
    schedule();
  };
  new ResizeObserver(schedule).observe(canvas);
  canvas.onwheel = (event) => {
    event.preventDefault();
    scale(Math.exp(-event.deltaY * 0.0015), event.offsetX, event.offsetY);
  };
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    drag = { x, y, startX: event.clientX, startY: event.clientY };
  };
  canvas.onpointermove = (event) => {
    if (!drag) return;
    x = drag.x + event.clientX - drag.startX;
    y = drag.y + event.clientY - drag.startY;
    schedule();
  };
  canvas.onpointercancel = () => {
    drag = undefined;
  };
  canvas.onpointerup = (event) => {
    if (!drag) return;
    const moved = Math.hypot(x - drag.x, y - drag.y);
    drag = undefined;
    if (moved > 4) return;
    const node = graph.find((n) => {
      const a = (event.offsetX - x) / zoom - n.x,
        b = (event.offsetY - y) / zoom - n.y;
      return a >= 0 && a <= 204 && b >= 0 && b <= 64;
    });
    if (node) choose(node);
  };
  function choose(node) {
    if (node.kind === '上游') {
      const page = Math.floor(node.target / 100) * 100;
      return navigate({ ...query, page, node: undefined, expand: undefined, locate: node.target });
    }
    if (node.kind === '概览') return navigate({});
    if (node.kind === '业务') return navigate({ group: node.key });
    focus = node.index;
    const laidOut = graph.find((n) => n.index === node.index);
    if (laidOut) center(laidOut);
    if (query.test) return load({ ...query, expand: node.index });
    return load({ ...query, node: node.index, offset: 0 });
  }
  function navigate(next) {
    clearTimeout(timer);
    reset = true;
    focus = undefined;
    el('flow-search').value = next.search ?? '';
    if (next.locate !== undefined) {
      focus = next.locate;
      delete next.locate;
    }
    return load(next);
  }
  el('flow-search').oninput = (event) => {
    clearTimeout(timer);
    const search = event.target.value.trim();
    timer = setTimeout(() => navigate({ search }), 35);
  };
  function selection() {
    const bar = el('flow-selection');
    bar.replaceChildren();
    if (!choices.size) return;
    const run = button('运行已选 · ' + choices.size, async () => {
      run.disabled = true;
      try {
        const response = await request('flow-run', {
          method: 'POST',
          headers: hdr,
          body: JSON.stringify([...choices.values()]),
        });
        if (!response.ok) throw Error((await response.json()).error);
        choices.clear();
        selection();
        await load(query);
        await refresh();
      } catch (e) {
        error.textContent = e.message;
      } finally {
        run.disabled = false;
      }
    });
    bar.append(
      run,
      button('清空选择', () => {
        choices.clear();
        selection();
        void load(query);
      }),
      make(
        'span',
        [...choices.values()]
          .map(({ testId, suite }) => (suite ? testId + ' (' + suite + ')' : testId))
          .join(' · '),
      ),
    );
  }
  function showCase(item) {
    const suite = make('select');
    suite.setAttribute('aria-label', '运行上下文');
    if (item.suites.length !== 1) suite.add(new Option(item.suites.length ? '选择套件环境' : '默认环境', ''));
    for (const id of item.suites) suite.add(new Option(id, id));
    suite.value =
      query.suite ?? choices.get(item.id)?.suite ?? (item.suites.length === 1 ? item.suites[0] : '');
    suite.onchange = () => {
      if (choices.has(item.id)) {
        if (suite.value) choices.set(item.id, { testId: item.id, suite: suite.value });
        else choices.delete(item.id);
        selection();
      }
      return load({ ...query, suite: suite.value || undefined, occurrence: undefined });
    };
    const context = () => {
      if (!suite.value && item.suites.length) {
        error.textContent = '请选择本次执行使用的套件环境。';
        return;
      }
      error.textContent = '';
      return { testId: item.id, suite: suite.value || undefined };
    };
    const single = button('运行用例', () => {
      const value = context();
      if (value) return post('test/' + item.id + (value.suite ? '?suite=' + value.suite : ''));
    });
    const add = button(choices.has(item.id) ? '取消选择' : '加入选择', () => {
      if (choices.has(item.id)) choices.delete(item.id);
      else {
        const value = context();
        if (!value) return;
        choices.set(item.id, value);
      }
      selection();
      add.textContent = choices.has(item.id) ? '取消选择' : '加入选择';
    });
    details.append(
      make('strong', item.name),
      make('span', item.tags.join(' · ')),
      make('p', item.environment ?? '默认 Mock 环境'),
      suite,
      single,
      add,
    );
    if (item.suites.length)
      details.append(
        button('运行此套件', () => {
          if (context()) return post('suite/' + suite.value);
        }),
      );
    const stats = item.statistics;
    if (stats?.completed)
      details.append(
        make(
          'p',
          '历史通过率 ' +
            ((stats.passed / stats.completed) * 100).toFixed(1) +
            '%（' +
            stats.passed +
            '/' +
            stats.completed +
            '）' +
            (stats.averageMs === undefined ? '' : ' · 平均耗时 ' + stats.averageMs + ' ms'),
        ),
      );
    if (item.history.length) {
      const history = make('select');
      history.setAttribute('aria-label', '历史执行记录');
      history.add(new Option('最近一次', ''));
      for (const h of item.history)
        history.add(
          new Option(
            [h.suite ?? '默认', statusName(h.status), h.batch.slice(0, 8), h.occurrence?.slice(0, 8)].join(
              ' · ',
            ),
            h.occurrence,
          ),
        );
      history.value = query.occurrence ?? '';
      history.onchange = () => load({ ...query, occurrence: history.value || undefined });
      details.append(history);
    }
    if (item.batch) {
      if (item.http)
        details.append(
          make(
            'p',
            'HTTP Mock ' +
              item.http.mocked +
              ' / ' +
              item.http.requests +
              ' · 截图 ' +
              (item.screenshots ?? 0),
          ),
        );
      const link = make('a', '查看原始报告');
      link.href = item.batch + '/' + item.reportFile;
      if (globalThis.pilotCenterOpenReport)
        link.onclick = (e) => {
          e.preventDefault();
          globalThis.pilotCenterOpenReport(link.getAttribute('href'));
        };
      details.append(
        make('p', statusName(item.status) + (item.stale ? ' · 定义版本已变化或未知' : '')),
        link,
      );
    }
    details.append(
      button('编辑用例', async () => {
        el('cases-panel').querySelector('details').open = true;
        el('definition').value = 'tests.json';
        await el('read').onclick();
        if (draft?.file !== 'tests.json') return;
        const i = draft.value.tests.findIndex((t) => t.id === item.id);
        if (i >= 0) {
          editing = i;
          render();
          el('managed').scrollIntoView({ block: 'center' });
        }
      }),
    );
  }
  function renderList(host, items, renderRow) {
    if (items.length <= 20) {
      host.onscroll = null;
      host.classList.remove('windowed');
      host.replaceChildren(...items.map(renderRow));
      return;
    }
    host.classList.add('windowed');
    const height = 40;
    const content = make('div');
    content.style.height = items.length * height + 'px';
    host.replaceChildren(content);
    let previous = -1;
    function drawRows() {
      const start = Math.max(0, Math.floor(host.scrollTop / height) - 3);
      if (previous === start) return;
      previous = start;
      const rows = items.slice(start, start + 20).map((item, i) => {
        const row = renderRow(item);
        row.style.top = (start + i) * height + 'px';
        row.title ||= row.textContent;
        return row;
      });
      content.replaceChildren(...rows);
    }
    host.onscroll = drawRows;
    drawRows();
  }
  async function load(next) {
    query = next;
    const seq = ++version;
    try {
      const response = await request('flow', { method: 'POST', headers: hdr, body: JSON.stringify(query) });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (seq !== version) return;
      error.textContent = '';
      const key = branchKey();
      const folded = collapsed.get(key) ?? new Set();

      const visible = data.nodes.filter((node) => {
        if (node.ancestors.some((id) => folded.has(id))) return false;
        node.folded = folded.has(node.identity);
        return true;
      });
      worker.postMessage({ nodes: visible, version, total: data.total });
      const crumb = el('flow-breadcrumb');
      crumb.replaceChildren(button('全库', () => navigate({})));
      if (query.group) crumb.append(button(query.group, () => navigate({ group: query.group })));
      if (data.selected) crumb.append(make('strong', data.selected.name));
      const page = query.page ?? 0;
      if (page)
        crumb.append(
          button('上段', () =>
            navigate({ ...query, page: Math.max(0, page - data.pageSize), expand: undefined }),
          ),
        );
      if (page + data.pageSize < data.nodeCount)
        crumb.append(
          button('下段', () => navigate({ ...query, page: page + data.pageSize, expand: undefined })),
        );
      const pager = el('flow-pager'),
        offset = query.offset ?? 0;
      pager.replaceChildren(make('strong', data.total + ' 条用例'));
      if (data.variantCount > 1) pager.append(make('span', data.variantCount + ' 种配置'));
      if (offset) pager.append(button('上一页', () => load({ ...query, offset: offset - 50 })));
      if (data.total > offset + 50)
        pager.append(button('下一页', () => load({ ...query, offset: offset + 50 })));
      renderList(el('flow-rows'), data.rows, (row) => {
        const b = entry(
          (row.stale ? '历史版本 · ' : '') + (row.status ? statusName(row.status) + ' · ' : '') + row.name,
          () => navigate({ group: row.group, test: row.id }),
        );
        if (row.variant)
          b.textContent += ' · 配置 ' + row.variant + (row.environment ? ' · ' + row.environment : '');
        b.title = row.id;
        b.setAttribute('aria-current', String(row.id === query.test));
        return b;
      });
      const previous =
        details.dataset.test === data.selected?.id ? details.querySelector('select')?.value : undefined;
      const scroll = details.scrollTop;
      details.replaceChildren();
      details.dataset.test = data.selected?.id ?? '';
      if (data.selected) {
        showCase(data.selected);
        if (previous && data.selected.suites.includes(previous))
          details.querySelector('select').value = previous;
      }
      const selected = data.nodes.find((n) => n.index === focus);
      if (selected?.previous)
        details.append(
          button('上游 · ' + selected.previous.label, () =>
            choose({ kind: '上游', target: selected.previous.index }),
          ),
        );
      if (selected)
        details.append(
          make('h3', selected.label),
          make('p', selected.detail ?? (selected.count ? selected.count + ' 条关联用例' : selected.kind)),
        );
      if (selected) {
        if (selected.hasChildren)
          details.append(
            button(folded.has(selected.identity) ? '展开分支' : '折叠分支', () => {
              if (folded.has(selected.identity)) folded.delete(selected.identity);
              else folded.add(selected.identity);
              collapsed.set(key, folded);
              void load(query);
            }),
          );
        for (const [status, count] of Object.entries(selected.totals))
          details.append(make('p', statusName(status) + ' · ' + count));
      }
      for (const action of data.actions) {
        const source = make('details');
        source.append(make('summary', action.sceneName + ' / ' + action.actionId), make('p', action.source));
        if (globalThis.pilotCenterOpenSource)
          source.append(
            button('打开 Scene', () => globalThis.pilotCenterOpenSource(action.sceneId)),
            button('打开 Action', () => globalThis.pilotCenterOpenSource(action.sceneId, action.actionId)),
          );
        details.append(source);
        details.append(make('strong', action.name));
        for (const step of action.steps)
          details.append(make('p', [step.type, step.target ?? step.id].join(' · ')));
      }
      details.append(make('h3', query.group ? '流程节点' : '业务分组'));
      const list = make('div');
      details.append(list);
      renderList(list, visible, (node) =>
        entry([node.label, statusName(node.status), node.count].filter(Boolean).join(' · '), () =>
          choose(node),
        ),
      );
      if (previous !== undefined) details.scrollTop = scroll;
    } catch {
      if (seq === version) error.textContent = '无法读取流程，请核对用例与 Scene 引用。';
    }
  }
  return (data) => {
    const key = JSON.stringify([
      data.revision,
      data.active?.id,
      data.history[0]?.id,
      data.history[0]?.status,
    ]);
    if (!data.migration && signature !== key) {
      signature = key;
      void load(query);
    }
  };
}
const updateFlow = flowView();
await refresh();
setInterval(refresh, 1500);

const monkeyPanel = el('monkey-panel');
let monkeyProfiles;
let monkeyDefaults;
let monkeyReadProfiles = true;
let monkeyRuntime;
let monkeyId;
let monkeyBusy = false;
let monkeyPreview;
let monkeyRefreshing = false;
let monkeyRefreshPending = false;
let monkeyRevision;
const monkeyUuid = /^[a-f0-9-]{36}$/;
async function monkeyApi(path, body) {
  const response = await request(
    'monkey/' + path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: hdr,
          body: JSON.stringify(body),
        },
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Monkey 请求失败。');
  return result;
}
const monkeyAuto = () => el('monkey-profile').value === '@auto';
const monkeyExisting = () =>
  monkeyAuto() && monkeyRuntime === 'flutter' && el('monkey-existing').value === 'true';
const monkeyLive = () =>
  monkeyAuto() && monkeyRuntime === 'flutter' && el('monkey-existing').value === 'live';
function drawMonkeyProfile() {
  const automatic = monkeyAuto();
  const profile = monkeyProfiles?.find(({ id }) => id === el('monkey-profile').value);
  el('monkey-config').textContent = profile
    ? [
        profile.runtime,
        profile.mode,
        profile.limits?.durationSeconds ? profile.limits.durationSeconds + ' 秒' : '',
        profile.limits?.maxSteps ? profile.limits.maxSteps + ' 步' : '',
        profile.mockSceneId,
        profile.setup?.actionId,
        profile.verify?.actionId,
        profile.reset?.actionId,
      ]
        .filter(Boolean)
        .join(' · ')
    : automatic
      ? monkeyLive()
        ? '接入你已打开的 Debug App，默认等你登录并确认后开始，结束后 App 保持打开。可用 monkeyLive 限定域名和控件，不填则不限制。'
        : '复用本项目的隔离宿主、Mock 和起点。运行结束自动打开报告。'
      : (monkeyRuntime ?? '') + ' · 一次性配置；不写入项目的测试配置。';
  el('monkey-custom').hidden = automatic || !!profile;
  for (const setting of el('monkey-advanced').querySelectorAll('[data-monkey-manual]'))
    setting.hidden = automatic;
  el('monkey-flutter').hidden = monkeyRuntime !== 'flutter';
  el('monkey-launch-choice').hidden = !automatic;
  el('monkey-vm-field').hidden = !monkeyLive();
  // A live session never closes the App and uses whatever Mock state the App already has.
  for (const name of ['hold', 'mocks']) el('monkey-' + name).disabled = monkeyLive();
  el('monkey-web').hidden = monkeyRuntime !== 'web';
  updateMonkeyPlanning();
  el('monkey-ignore-targets-field').hidden = monkeyExisting();
  el('monkey-ignore-integer-field').hidden = monkeyRuntime !== 'flutter' || monkeyExisting();
  el('monkey-ignore-label').textContent =
    monkeyRuntime === 'flutter' ? '忽略字符串 ValueKey（每行一个）' : '忽略 Web test-id（每行一个）';
}
const explorationPhases = { scan: '预探索', explore: '深度探索', stress: '压力与边界', external: '最终外跳' };
const explorationStates = {
  unvisited: '待探索',
  exploring: '探索中',
  partial: '部分覆盖',
  exhausted: '已完成',
  blocked: '受阻',
  deferred: '延后执行',
};
function updateMonkeyPlanning() {
  const profile = monkeyProfiles?.find(({ id }) => id === el('monkey-profile').value);
  const mode = el('monkey-mode').value || profile?.mode || monkeyDefaults?.mode;
  const group = el('monkey-planning');
  group.hidden = monkeyExisting() || (!!mode && mode !== 'planned');
  el('monkey-defer-field').hidden = monkeyExisting();
  const planning = { ...monkeyDefaults?.planning, ...profile?.planning };
  const scan = Number(el('monkey-scan-percent').value || (planning.scanPercent ?? 10));
  const stress = Number(el('monkey-stress-percent').value || (planning.stressPercent ?? 10));
  const duration = el('monkey-duration').valueAsNumber;
  const steps = el('monkey-steps').valueAsNumber;
  const explicit = Number.isFinite(duration) || Number.isFinite(steps);
  const time = explicit
    ? duration
    : (profile?.limits?.durationSeconds ?? (profile?.limits?.maxSteps ? NaN : 1800));
  const count = explicit ? steps : profile?.limits?.maxSteps;
  const split = (percent) => (Number.isFinite(count) ? Math.floor((count * percent) / 100) : undefined);
  const preview = (name, percent, stepBudget) =>
    [
      name,
      percent + '%',
      Number.isFinite(time) ? (time * percent) / 100 + ' 秒' : '',
      stepBudget === undefined ? '' : stepBudget + ' 步',
    ]
      .filter(Boolean)
      .join(' ');
  el('monkey-budget-preview').textContent =
    scan + stress >= 100
      ? '预探索与压力比例之和须小于 100%。'
      : [
          preview('预探索', scan, split(scan)),
          preview(
            '深度探索',
            100 - scan - stress,
            Number.isFinite(count) ? count - split(scan) - split(stress) : undefined,
          ),
          preview('压力', stress, split(stress)),
        ].join(' · ');
}
function renderExploration(plan, steps) {
  el('monkey-exploration').hidden = !plan;
  if (!plan) return;
  const module = plan.modules.find(({ id }) => id === plan.module)?.name;
  el('monkey-exploration-summary').textContent = [
    explorationPhases[plan.phase],
    module,
    plan.target,
    plan.end,
    '页面 ' + plan.pages,
    '状态 ' + plan.states,
    '覆盖动作 ' + plan.covered + '/' + plan.discovered,
    '脱困 ' + plan.escape.attempts,
    '低收益重复 ' + (steps ? ((100 * plan.repetitions.lowYield) / steps).toFixed(1) + '%' : '—'),
  ]
    .filter(Boolean)
    .join(' · ');
  const usage = (item) =>
    item.budgetMs !== undefined
      ? Math.round(item.budgetMs / 1000) + ' / ' + Math.round(item.usedMs / 1000) + ' 秒'
      : (item.budgetSteps ?? '—') + ' / ' + item.usedSteps + ' 步';
  el('monkey-exploration-modules').replaceChildren(
    ...plan.modules.map((item) => {
      const row = document.createElement('tr');
      for (const value of [
        item.name,
        explorationStates[item.state],
        item.covered + '/' + item.discovered,
        usage(item),
      ]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    }),
  );
  const change = plan.events.at(-1);
  el('monkey-exploration-change').textContent = change
    ? '最近调整 · 第 ' + change.step + ' 步 · ' + change.kind
    : '';
}
for (const name of ['mode', 'profile', 'scan-percent', 'stress-percent', 'duration', 'steps'])
  el('monkey-' + name).addEventListener('input', updateMonkeyPlanning);

function monkeyPayload() {
  const value = (name) => el('monkey-' + name).value.trim();
  const list = (name) =>
    value(name)
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean);
  const number = (name) => (value(name) ? Number(value(name)) : undefined);
  const boolean = (name) => (value(name) ? value(name) === 'true' : undefined);
  if (monkeyExisting()) return { existingOnly: true, deviceId: value('device') || undefined };
  const lines = (name) =>
    el('monkey-' + name)
      .value.split(/\r?\n/)
      .filter((line) => line.trim());
  const markers = lines('ignore-targets');
  const intKeys =
    monkeyRuntime === 'flutter'
      ? lines('ignore-integers').map((line) => {
          const key = Number(line.trim());
          if (!/^-?\d+$/.test(line.trim()) || !Number.isSafeInteger(key))
            throw new Error('请输入有效的整数 ValueKey，每行一个。');
          return key;
        })
      : [];
  const ignoreTargets =
    markers.length || intKeys.length
      ? monkeyRuntime === 'flutter'
        ? { widgetKeys: [...markers, ...intKeys] }
        : { testIds: markers }
      : undefined;
  const json = (name) => {
    if (!value(name)) return undefined;
    try {
      return JSON.parse(value(name));
    } catch {
      throw new Error(name === 'focus' ? '重点模块须为有效的 JSON 数组。' : '延后控件须为有效的 JSON 对象。');
    }
  };
  const planning =
    el('monkey-planning').hidden || !['scan-percent', 'stress-percent', 'focus'].some(value)
      ? undefined
      : {
          scanPercent: number('scan-percent'),
          stressPercent: number('stress-percent'),
          focus: json('focus'),
        };
  const deferTargets = json('defer');
  if (monkeyLive())
    return {
      live: true,
      planning,
      deferTargets,
      ignoreTargets,
      deviceId: value('device') || undefined,
      vmUri: value('vm') || undefined,
      manualLogin: boolean('login'),
      mode: value('mode') || undefined,
      durationSeconds: number('duration'),
      maxSteps: number('steps'),
      seed: number('seed'),
      runnerTimeoutSeconds: number('runner-timeout'),
    };
  const scenes = list('mocks');
  const common = {
    planning,
    deferTargets,
    ignoreTargets,
    mockSceneId: scenes.length === 1 ? scenes[0] : undefined,
    mockSceneIds: scenes.length > 1 ? scenes : undefined,
    mode: value('mode') || undefined,
    durationSeconds: number('duration'),
    maxSteps: number('steps'),
    seed: number('seed'),
    ...(monkeyRuntime === 'flutter' ? { manualLogin: boolean('login'), holdAfterRun: boolean('hold') } : {}),
  };
  if (monkeyAuto())
    return {
      ...common,
      runnerTimeoutSeconds: number('runner-timeout'),
      ...(monkeyRuntime === 'web' && value('assets') ? { webAssets: list('assets') } : {}),
      ...(monkeyRuntime === 'flutter' && value('device') ? { deviceId: value('device') } : {}),
    };
  const profile = monkeyProfiles?.find(({ id }) => id === value('profile'));
  const actionRef = (name, required) => {
    const raw = value(name);
    if (!raw && !required) return undefined;
    const match = /^([\w.-]{1,128})\s*\/\s*([\w.-]{1,128})$/.exec(raw);
    if (!match)
      throw new Error(
        '请输入有效的' +
          { setup: '起始操作', verify: '起点验证', reset: '恢复操作' }[name] +
          '引用（Scene ID / Action ID）。',
      );
    return { sceneId: match[1], actionId: match[2] };
  };
  const weights = ['smart', 'random', 'stress'];
  const strategy = weights.some((name) => value(name + '-weight'))
    ? Object.fromEntries(
        weights.map((name, index) => [
          name,
          number(name + '-weight') ?? profile?.strategy?.[name] ?? [60, 25, 15][index],
        ]),
      )
    : undefined;
  return {
    ...common,
    profileId: profile?.id,
    runnerTimeoutSeconds: number('runner-timeout'),
    strategy,
    evidence: { screenshots: value('screenshots') || undefined, network: boolean('network') },
    ...(!profile
      ? {
          runtime: monkeyRuntime,
          setup: actionRef('setup', false),
          verify: actionRef('verify', true),
          reset: actionRef('reset', false),
        }
      : {}),
    ...(monkeyRuntime === 'web'
      ? {
          webAssets: value('assets') ? list('assets') : profile ? undefined : ['/'],
          headless: boolean('headless'),
          webCycleVisibility: boolean('visibility'),
        }
      : {
          deviceId: value('device') || undefined,
          flutterDeviceLifecycle: boolean('lifecycle'),
        }),
  };
}
function selectMonkeyRun(id) {
  if (monkeyId === id) return;
  monkeyId = id;
  monkeyRevision = undefined;
  // Never leave controls bound to a different run while the next read is in flight.
  for (const name of ['controls', 'current', 'trends', 'timeline', 'issues', 'coverage-note'])
    el('monkey-' + name).replaceChildren();
  el('monkey-budget').hidden = el('monkey-graph').hidden = true;
  renderExploration();
  el('monkey-progress').textContent = id ? '正在读取任务…' : '暂无任务';
  el('monkey-runs').value = id ?? '';
}
function submitMonkey(action) {
  if (!monkeyProfiles) return;
  const form = el('monkey-form');
  if (!form.reportValidity()) return;
  try {
    const route = monkeyAuto() ? (action === 'preflight' ? 'quick-plan' : 'quick-run') : action;
    const payload = monkeyPayload();
    const preview =
      route.endsWith('run') && monkeyPreview?.payload === JSON.stringify(payload) ? monkeyPreview : undefined;
    void monkeyAction(route, preview ? { ...payload, confirmedPlanHash: preview.hash } : payload);
  } catch (error) {
    el('monkey-message').textContent = error.message;
  }
}
async function monkeyAction(route, payload) {
  if (monkeyBusy) return;
  monkeyBusy = true;
  el('monkey-check').disabled = el('monkey-start').disabled = true;
  const selection = monkeyId;
  monkeyPreview = undefined;
  el('monkey-message').textContent = '正在处理…';
  try {
    const result = await monkeyApi(route, payload);
    if (result.runId && monkeyId === selection) selectMonkeyRun(result.runId);
    if (result.existingOnly) {
      el('monkey-message').textContent = '已选中原会话，沿用原预算。请登录后在下方确认。';
      await refreshMonkey();
      return;
    }
    const checking = route === 'preflight' || route === 'quick-plan';
    if (checking && JSON.stringify(payload) !== JSON.stringify(monkeyPayload())) {
      el('monkey-message').textContent = '参数已改变，请重新检查环境。';
      return;
    }
    if (checking) monkeyPreview = { payload: JSON.stringify(payload), hash: result.definitionHash };
    const profile = result.profile ?? result;
    el('monkey-message').textContent =
      [result.reason, result.file].filter(Boolean).join(' · ') ||
      (checking
        ? [
            result.device,
            profile.live ? '接入已运行的 App' : '',
            profile.manualLogin ? '等待人工登录' : '',
            profile.holdAfterRun ? '探索后保留现场' : '',
            result.profileId,
            result.mockSceneId,
            result.mockSceneIds?.join('、'),
            profile.verify?.actionId ?? (profile.start ? '运行时观察起点' : ''),
            result.environment?.simulatorNeedsBoot ? '运行时将启动专用模拟器' : '',
            result.environment?.preparationRequired ? '运行时将准备 Chromium' : '',
            '隔离与起点将在启动时验证。',
            ...(result.review ?? []),
          ]
            .filter(Boolean)
            .join('\n')
        : '请求已受理。' + (result.runId ?? ''));
    if (!checking) {
      el('monkey-vm').value = '';
      await refreshMonkey();
    }
  } catch (error) {
    el('monkey-message').textContent = error.message;
  } finally {
    monkeyBusy = false;
    el('monkey-check').disabled = el('monkey-start').disabled = !monkeyProfiles;
  }
}
function drawMonkeyGraph(graph) {
  const canvas = el('monkey-graph');
  const nodes = graph.nodes.slice(0, 20);
  canvas.hidden = !nodes.length;
  if (!nodes.length) return;
  const ctx = canvas.getContext('2d');
  const points = new Map(
    nodes.map((node, index) => [node.id, [25 + (index % 10) * 76, index < 10 ? 49 : 138, node.visits]]),
  );
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#a79bd6';
  for (const edge of graph.edges) {
    const a = points.get(edge.from),
      b = points.get(edge.to);
    if (!a || !b || a === b) continue;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  for (const [id, [x, y, visits]] of points) {
    ctx.fillStyle = '#5439bb';
    ctx.beginPath();
    ctx.arc(x, y, 4 + Math.min(10, Math.log2(visits + 1) * 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#201c30';
    ctx.font = '11px monospace';
    ctx.fillText(id.slice(0, 6), x - 16, y + 24);
  }
}
async function refreshMonkey() {
  if (monkeyRefreshing) {
    monkeyRefreshPending = true;
    return;
  }
  monkeyRefreshing = true;
  try {
    if (monkeyReadProfiles || !monkeyProfiles) {
      monkeyReadProfiles = false;
      const result = await monkeyApi('profiles');
      monkeyRuntime = result.runtime;
      monkeyDefaults = result.defaults;
      monkeyProfiles = result.profiles.filter((profile) => profile.runtime === monkeyRuntime);
      const selector = el('monkey-profile');
      const manual = selector.options.length && selector.value === '';
      setOptions(
        selector,
        [{ id: '@auto', name: '自动选择' }, ...monkeyProfiles, { id: '', name: '一次性配置' }],
        '@auto',
      );
      if (manual) selector.value = '';
      drawMonkeyProfile();
      el('monkey-start').textContent = monkeyExisting() ? '选择已有会话' : '开始探索';
      el('monkey-check').disabled = el('monkey-start').disabled = monkeyBusy;
    }
    const { runs } = await monkeyApi('runs');
    if (!monkeyId) selectMonkeyRun(runs[0]?.runId);
    setOptions(
      el('monkey-runs'),
      runs.map(({ runId, runtime, status, plan }) => ({
        id: runId,
        name: [runtime, plan?.device, status, runId].filter(Boolean).join(' · '),
      })),
      monkeyId,
    );
    if (!monkeyId) return;
    el('monkey-runs').value = monkeyId;
    const id = monkeyId;
    const run = await monkeyApi(id);
    if (monkeyId !== id) return;
    const duration = Math.max(0, Math.floor(((run.finishedAt ?? Date.now()) - run.startedAt) / 1000));
    const seconds = run.elapsedMs === undefined ? duration : Math.round(run.elapsedMs / 1000);
    const active = ['running', 'paused'].includes(run.status);
    el('monkey-progress').textContent = [
      run.status,
      run.plan?.device,
      run.handoff?.phase === 'login' ? '请在此模拟器上手动登录并到达起点，再确认继续' : '',
      run.handoff?.phase === 'release' ? '探索结束，现场保留中，确认后关闭并生成报告' : '',
      run.result,
      run.replay ? '复现 ' + run.replay : '',
      run.shortestVerifiedSteps === undefined ? '' : '已验证路径 ' + run.shortestVerifiedSteps + ' 步',
      run.sourceRunId ? '原任务 ' + run.sourceRunId : '',
      run.issueId ? '原异常 ' + run.issueId : '',
      run.segment
        ? '运行段 ' +
          run.segment +
          '/' +
          run.segments.length +
          ' · ' +
          (run.segments[run.segment - 1].mockSceneId ?? '无 Mock')
        : '',
      seconds + ' 秒',
      run.steps + ' 步',
      run.states + ' 个状态',
      seconds > 0 ? (run.steps / seconds).toFixed(1) + ' 步/秒' : '',
      active && run.remainingSteps !== undefined ? '剩余 ' + run.remainingSteps + ' 步' : '',
      active && run.remainingMs !== undefined ? '剩余 ' + Math.round(run.remainingMs / 1000) + ' 秒' : '',
      run.elements === undefined ? '' : run.elements + ' 个交互元素',
      '覆盖 ' + run.exercised + '/' + run.discovered,
      run.issues + ' 个异常',
      '清理 ' + run.cleanup,
      run.reason,
    ]
      .filter(Boolean)
      .join(' · ');
    renderExploration(run.explorationPlan, run.steps);
    const budget = el('monkey-budget');
    const stepLimit = run.plan?.limits?.maxSteps;
    const elapsed = run.elapsedMs ?? 0;
    const fractions = [
      stepLimit && run.remainingSteps !== undefined ? 1 - run.remainingSteps / stepLimit : 0,
      run.remainingMs !== undefined &&
      elapsed + run.remainingMs > 0 &&
      (!stepLimit || run.plan?.limits?.durationSeconds)
        ? elapsed / (elapsed + run.remainingMs)
        : 0,
    ];
    budget.hidden = !active || (stepLimit === undefined && run.remainingMs === undefined);
    budget.value = Math.max(0, Math.min(1, Math.max(...fractions)));
    const last = run.timeline?.at(-1);
    el('monkey-current').textContent = [
      run.currentState ? '页面状态 ' + run.currentState : '',
      last ? '最后操作 ' + last.action.tool + ' · ' + last.status : '',
    ]
      .filter(Boolean)
      .join(' · ');
    el('monkey-trends').replaceChildren(
      ...(run.trends ?? [])
        .slice(-12)
        .map((sample) =>
          make(
            'li',
            [
              Math.round(sample.elapsedMs / 1000) + ' 秒',
              sample.states + ' 个状态',
              sample.heapBytes === undefined ? '' : (sample.heapBytes / 1048576).toFixed(1) + ' MiB 堆内存',
              sample.requests === undefined ? '' : sample.requests + ' 次已观察请求',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
    );
    el('monkey-timeline').replaceChildren(
      ...(run.timeline ?? []).map(({ step, segment, action, status, durationMs }) =>
        make(
          'li',
          (segment ? '运行段 ' + segment + ' · ' : '') +
            '#' +
            step +
            ' · ' +
            action.tool +
            ' · ' +
            status +
            (durationMs === undefined ? '' : ' · ' + durationMs + ' ms'),
        ),
      ),
    );
    const controls = [];
    el('monkey-start').disabled = monkeyBusy || !!run.handoff;
    if (run.status === 'running') controls.push(button('暂停', () => monkeyAction(id + '/pause', {})));
    if (run.status === 'paused') controls.push(button('继续', () => monkeyAction(id + '/resume', {})));
    if (run.handoff && ['waiting_login', 'waiting_release'].includes(run.status)) {
      const { phase, deviceId } = run.handoff;
      controls.push(
        button(phase === 'login' ? '已登录，验证并探索' : '关闭并生成报告', () =>
          monkeyAction(id + '/resume', { phase, deviceId }),
        ),
      );
    }
    if (['queued', 'preparing', 'running', 'paused', 'waiting_login', 'waiting_release'].includes(run.status))
      controls.push(button('停止', () => monkeyAction(id + '/cancel', {})));
    const confirmed = !!run.finishedAt && run.cleanup === 'confirmed' && run.status !== 'uncertain';
    if (
      confirmed &&
      run.status === 'completed' &&
      run.replay === 'reproduced' &&
      run.sourceRunId &&
      run.issueId
    ) {
      const source = run.sourceRunId,
        issueId = run.issueId;
      controls.push(
        button('缩减', () => monkeyAction(source + '/minimize', { issueId })),
        button('导出草稿', () => monkeyAction(source + '/export', { issueId })),
      );
    }
    if (run.report && monkeyUuid.test(id)) {
      const link = make('a', '打开 HTML 报告');
      const path = 'monkey-report/' + id + '/report.html';
      link.href = path;
      link.target = '_blank';
      if (globalThis.pilotCenterOpenReport)
        link.onclick = (event) => {
          event.preventDefault();
          globalThis.pilotCenterOpenReport(path);
        };
      controls.push(link);
    }
    el('monkey-controls').replaceChildren(...controls);
    const revision = [
      id,
      run.status,
      confirmed,
      run.steps,
      run.states,
      run.issues,
      run.segment,
      run.recoveries,
    ].join(':');
    if (monkeyRevision === revision) return;
    const { issues, total } = await monkeyApi(id + '/issues');
    if (monkeyId !== id) return;
    el('monkey-issues').replaceChildren(
      ...issues.map((issue) => {
        const row = make('li');
        row.append(
          make(
            'span',
            issue.severity +
              ' · ' +
              issue.kind +
              (issue.segment ? ' · 运行段 ' + issue.segment : '') +
              ' · 第 ' +
              issue.firstStep +
              ' 步 · ' +
              issue.count +
              ' 次',
          ),
        );
        if (confirmed && !run.sourceRunId && issue.severity !== 'uncertain') {
          row.append(
            ...[
              ['复现', 'replay'],
              ['缩减', 'minimize'],
              ['导出草稿', 'export'],
            ].map(([label, action]) =>
              button(label, () => monkeyAction(id + '/' + action, { issueId: issue.id })),
            ),
          );
        }
        return row;
      }),
    );
    const notes = ['覆盖仅限已发现的 UI 操作。'];
    if (total > issues.length)
      notes.push(`异常仅展示 ${issues.length}/${total}，可通过 CLI 或 MCP 分页查询。`);
    if (run.omittedIssues) notes.push(`另有 ${run.omittedIssues} 项异常未保留。`);
    if (run.states) {
      const graph = await monkeyApi(id + '/graph');
      if (monkeyId !== id) return;
      drawMonkeyGraph(graph);
      if (
        graph.truncated ||
        graph.totalNodes > Math.min(graph.nodes.length, 20) ||
        graph.totalEdges > graph.edges.length
      )
        notes.push('关系图为部分预览，最多展示 20 个状态。');
    } else el('monkey-graph').hidden = true;
    el('monkey-coverage-note').textContent = notes.join(' ');
    monkeyRevision = revision;
  } catch (error) {
    el('monkey-message').textContent = error.message;
  } finally {
    monkeyRefreshing = false;
    if (monkeyRefreshPending) {
      monkeyRefreshPending = false;
      void refreshMonkey();
    }
  }
}
if (monkeyPanel) {
  el('monkey-form').addEventListener('input', () => {
    monkeyPreview = undefined;
    el('monkey-message').textContent = '';
  });
  const updateStartLabel = () => {
    el('monkey-start').textContent =
      monkeyAuto() && el('monkey-existing').value === 'true' ? '选择已有会话' : '开始探索';
  };
  el('monkey-existing').addEventListener('change', updateStartLabel);
  el('monkey-existing').addEventListener('change', drawMonkeyProfile);
  el('monkey-profile').addEventListener('change', updateStartLabel);
  el('monkey-profile').addEventListener('change', drawMonkeyProfile);
  el('monkey-runs').addEventListener('change', (event) => {
    selectMonkeyRun(event.currentTarget.value);
    void refreshMonkey();
  });
  el('monkey-check').onclick = () => submitMonkey('preflight');
  const reloadProfiles = () => {
    monkeyReadProfiles = true;
    void refreshMonkey();
  };
  el('monkey-reload-profiles').onclick = reloadProfiles;
  el('monkey-form').onsubmit = (event) => {
    event.preventDefault();
    submitMonkey('run');
  };
  const show = () => monkeyPanel.scrollIntoView();
  if (document.body.dataset.startSection === 'monkey') requestAnimationFrame(show);
  window.addEventListener('message', ({ data }) => {
    if (data?.type === 'pilot.center.monkey') {
      show();
      reloadProfiles();
    }
  });
  const visible = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) void refreshMonkey();
  });
  visible.observe(monkeyPanel);
  setInterval(() => {
    const top = monkeyPanel.getBoundingClientRect().top;
    if (monkeyId || (top >= 0 && top < innerHeight)) void refreshMonkey();
  }, 2000);
}
