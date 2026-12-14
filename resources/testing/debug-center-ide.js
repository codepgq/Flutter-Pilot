(() => {
  const vscode = acquireVsCodeApi();
  globalThis.pilotCenterOpenSource = (sceneId, actionId) =>
    vscode.postMessage({ type: 'pilot.center.source', path: sceneId, actionId });
  const pending = new Map();
  let next = 0;
  window.addEventListener('message', ({ data }) => {
    const request = pending.get(data?.id);
    if (request && data.type === 'pilot.center.response') {
      pending.delete(data.id);
      clearTimeout(request.timer);
      request.resolve(new Response(data.body, { status: data.status }));
    }
  });
  globalThis.pilotCenterFetch = (path, init = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('测试中心未响应。'));
      }, 10000);
      pending.set(id, { timer, resolve });
      vscode.postMessage({
        type: 'pilot.center.request',
        id,
        path,
        method: init.method ?? 'GET',
        body: init.body,
        occurrence: init.headers?.['x-pilot-occurrence'],
        next: init.headers?.['x-pilot-next'] === undefined ? undefined : Number(init.headers['x-pilot-next']),
      });
    });
  globalThis.pilotCenterOpenReport = (path) => vscode.postMessage({ type: 'pilot.center.openReport', path });
})();
