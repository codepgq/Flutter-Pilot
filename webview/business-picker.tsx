import React, { useEffect, useRef, useState } from 'react';
import type { BusinessPickerData } from '../src/testing/quick-modes';
import './business-picker.css';

type Entry = BusinessPickerData['batches'][number]['cases'][number];
type Props = {
  send: (action: string, payload?: unknown) => void;
  close: (saved: boolean) => void;
  blocked: boolean;
};
export function BusinessPicker({ send, close, blocked }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef('');
  const [error, setError] = useState('');
  const [data, setData] = useState<BusinessPickerData>();
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState(false);
  const [active, setActive] = useState('');
  const [selected, setSelected] = useState(new Set<Entry>());
  const reload = () => {
    request.current = crypto.randomUUID();
    setData(undefined);
    setError('');
    setQuery('');
    setOnly(false);
    send('tests.chooseBusiness', { requestId: request.current });
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const listener = ({ data: m }: MessageEvent) => {
      if (m?.type !== 'tests.business' || m.requestId !== request.current) return;
      setSaving(false);
      if (m.error) {
        setError(m.error);
        return;
      }
      if (m.saved) {
        close(true);
        return;
      }
      const result: BusinessPickerData = m.data;
      setData(result);
      setActive(result.batches[0]?.id ?? '');
      setSelected(new Set(result.batches.flatMap((b) => b.cases.filter((c) => c.selected))));
    };
    window.addEventListener('message', listener);
    reload();
    return () => {
      window.removeEventListener('message', listener);
      el.close();
    };
  }, []);
  const batches = data?.batches ?? [];
  const term = query.trim().toLowerCase();
  const matches = (c: { name: string; testId: string }) =>
    [c.name, c.testId].some((v) => v.toLowerCase().includes(term));
  const visible = batches
    .map((b) => ({
      ...b,
      rows: b.cases.filter(
        (c) => (!only || selected.has(c)) && (b.id.toLowerCase().includes(term) || matches(c)),
      ),
    }))
    .filter((b) => b.rows.length);
  const loose = only ? [] : (data?.ungrouped.filter(matches) ?? []);
  const current =
    active === '' && loose.length ? undefined : (visible.find((b) => b.id === active) ?? visible[0]);
  const count = (items: Entry[]) => items.filter((c) => selected.has(c)).length;
  const selection = batches
    .map((b) => ({ suite: b.id, keys: b.cases.filter((c) => selected.has(c)).map((c) => c.key) }))
    .filter((b) => b.keys.length);
  const save = (run: boolean) => {
    setSaving(true);
    setError('');
    request.current = crypto.randomUUID();
    send('tests.chooseBusiness', { requestId: request.current, revision: data?.revision, selection, run });
  };
  function check(items: Entry[], label: string) {
    const n = count(items);
    return (
      <input
        type="checkbox"
        aria-label={label}
        disabled={!items.length || saving}
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && n < items.length;
        }}
        checked={n > 0 && n === items.length}
        onChange={(e) => {
          const next = new Set(selected);
          for (const item of items)
            if (e.target.checked) next.add(item);
            else next.delete(item);
          setSelected(next);
        }}
      />
    );
  }
  return (
    <dialog
      className="business-picker"
      ref={dialog}
      aria-label="选择业务测试"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close(false);
      }}
    >
      <div className="bp-wrap">
        <div className="bp-bar">
          <svg
            className="bp-logo"
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M21 12a9 9 0 1 1-3-6M8 12l3 3 10-11" />
          </svg>
          <div>
            <h2>选择业务测试</h2>
            {data && (
              <span>
                {batches.length} 个业务批次 · {batches.reduce((n, b) => n + b.cases.length, 0)} 个执行项 ·{' '}
                {data.ungrouped.length} 条未分组
              </span>
            )}
          </div>
          <button
            className="bp-link bp-end"
            disabled={saving}
            aria-label="关闭选择"
            onClick={() => close(false)}
          >
            ✕
          </button>
        </div>
        {error && (
          <div className="bp-notice" role="alert">
            {error} <button onClick={reload}>重新加载</button>
          </div>
        )}
        {!data && !error && <p className="bp-notice">正在读取测试目录…</p>}
        {data && (
          <>
            {data.warning && <div className="bp-notice">{data.warning}</div>}
            <div className="bp-bar bp-search">
              <input
                autoComplete="off"
                type="search"
                placeholder="搜索批次、用例名称或编号"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <label>
                <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
                只看已选
              </label>
            </div>
            <div className="bp-grid">
              <div className="bp-pane">
                <div className="bp-head">
                  {check(
                    visible.flatMap((b) => b.rows),
                    '全选当前结果',
                  )}
                  {term || only ? '全选结果' : '全部批次'}
                  <span className="bp-end">已选 / 总数</span>
                </div>
                <div className="bp-list">
                  {visible.map((b) => (
                    <div key={b.id} className={'bp-row' + (current?.id === b.id ? ' bp-active' : '')}>
                      {check(b.rows, '选择批次 ' + b.id)}
                      <button className="bp-link" title={b.id} onClick={() => setActive(b.id)}>
                        {b.id}
                        <span className="bp-end">
                          {count(b.cases)} / {b.cases.length}
                        </span>
                      </button>
                    </div>
                  ))}
                  {!!loose.length && (
                    <div className={'bp-row' + (!current ? ' bp-active' : '')}>
                      <button className="bp-link" onClick={() => setActive('')}>
                        未分组<span className="bp-end">{loose.length} 条</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="bp-pane">
                <div className="bp-head">
                  {current ? (
                    <>
                      {check(current.rows, '全选右侧用例')}
                      {current.id} · {current.rows.length} 条用例
                    </>
                  ) : loose.length ? (
                    '未分组 · 请先归入批次，或使用单条调试'
                  ) : (
                    '测试用例'
                  )}
                  <span className="bp-end">用例编号</span>
                </div>
                <div className="bp-list" key={current?.id ?? 'loose'}>
                  {current ? (
                    current.rows.map((c) => (
                      <label key={c.key} className={'bp-row' + (selected.has(c) ? ' bp-checked' : '')}>
                        {check([c], c.name + ' ' + c.key)}
                        {c.name}
                        <code className="bp-end">{c.key}</code>
                      </label>
                    ))
                  ) : loose.length ? (
                    loose.map((c) => (
                      <div className="bp-row" key={c.testId}>
                        {c.name}
                        <code className="bp-end">{c.testId}</code>
                      </div>
                    ))
                  ) : (
                    <p className="bp-notice">
                      {only && !selected.size ? '还没有选择用例，请取消「只看已选」。' : '没有匹配的用例'}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="bp-bar bp-footer">
              <div aria-live="polite">
                已选 <b>{selection.length}</b> 个批次 · <b>{selected.size}</b> 条用例
              </div>
              <button
                className="bp-link"
                disabled={!selected.size || saving}
                onClick={() => {
                  setSelected(new Set());
                  setOnly(false);
                }}
              >
                清空选择
              </button>
              <button className="bp-end" disabled={!selected.size || saving} onClick={() => save(false)}>
                保存选择
              </button>
              <button
                className="primary"
                title="保存选择并运行业务测试"
                disabled={blocked || !selected.size || saving}
                onClick={() => save(true)}
              >
                ▶ 运行已选用例 ({selected.size})
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
