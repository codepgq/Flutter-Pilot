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
async function post(route, headers = hdr) {
  try {
    const res = await request(route, { method: 'POST', headers });
    el('error').textContent = res.ok ? '' : (await res.json()).error;
  } catch {
    el('error').textContent = '无法访问测试中心。';
  }
  await refresh();
}
const statuses = {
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
let caseListKey, historyListKey, queueListKey;
function draw(data) {
  state = data;
  const active = data.active?.status === 'running';
  const busy = active || data.active?.status === 'launching';
  const connection = el('center-status');
  connection.textContent = statuses[data.active?.status] ?? '本机已连接';
  connection.className = `badge ${busy ? data.active.status : 'passed'}`;
  el('suite-count').textContent = data.suites.length;
  el('case-count').textContent = data.tests.length;
  el('report-count').textContent = data.history.length;
  setOptions(el('suites'), data.suites);
  const waiting = data.queue ?? [];
  const queueFull = waiting.length >= 20;
  el('suite').disabled = queueFull || !data.suites.length;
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
  }
  const queueKey = JSON.stringify(waiting);
  if (queueListKey !== queueKey) {
    queueListKey = queueKey;
    el('batch-queue').replaceChildren(
      ...(waiting.length
        ? waiting.map(({ id, suite, testId }, index) => {
            const item = withClass('li', 'item');
            item.append(
              make('strong', `${index + 1}. ${testId ?? suite}`),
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
  el('run').textContent = snapshot ? JSON.stringify(snapshot, null, 2) : '暂无运行';
  el('recovery').textContent = data.launchFailure ?? (busy ? '' : (data.interrupted?.note ?? ''));
  const timeline = (snapshot?.cases ?? []).map((item) => {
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
    const res = await request('api');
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
  state.suites.flatMap((suite) =>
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
          field('用例', fixture.testId, (v) => set('testId', v), state.tests),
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
    el('impact').textContent = `逐例 hot restart · 公共 Scene：${draft.commonScenes.join('、') || '无'}`;
  } else {
    fields.append(
      row(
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
      value: item.raw ? JSON.parse(item.raw) : item.value,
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
          betweenCases: 'hot_restart',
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
    const res = await request('definitions', { method: 'POST', headers: hdr, body: JSON.stringify(payload) });
    const response = await res.json();
    el('definition-status').textContent = response.error ?? '已通过校验并保存。';
    if (res.ok && draft === current) current.revision = response.revision;
    await refresh();
  } catch {
    el('definition-status').textContent = 'JSON 无效或中心不可用。';
  } finally {
    saving = false;
    el('save').disabled = !draft;
  }
};
render();
await refresh();
setInterval(refresh, 1500);
