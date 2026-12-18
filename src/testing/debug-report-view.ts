// Standalone HTML: no network or filesystem access is needed for navigation.
export const reportControls = `
<form id="filters" hidden role="search">
  <input type="search" aria-label="搜索用例" placeholder="搜索套件、用例、Key、错误码或日志">
  <select aria-label="用例状态" id="status"><option value="">全部状态</option><option value="failed">未通过与运行错误</option><option value="passed">通过</option><option value="uncertain">结果待确认</option><option value="skipped">未执行</option><option value="cancelled">已取消</option><option value="running">运行中</option></select>
  <select aria-label="耗时筛选" id="duration"><option value="0">全部耗时</option><option value="3000">超过 3 秒</option><option value="5000">超过 5 秒</option><option value="10000">超过 10 秒</option></select>
  <select aria-label="排序" id="sort"><option value="index">执行顺序</option><option value="desc">耗时从长到短</option><option value="asc">耗时从短到长</option><option value="failed">失败优先</option></select>
  <button type="reset">清除筛选</button>
  <output aria-live="polite"></output>
</form><p id="empty" hidden>没有匹配的用例，请调整关键词或清除筛选。</p>`;

export const reportScript = `(() => {
  for (const button of document.querySelectorAll('[data-copy]')) {
    button.hidden = false;
    button.onclick = async () => {
      const article = button.closest('article');
      const reason = article.querySelector('.reason');
      const text = [article.querySelector('h2'), reason, article.querySelector('.timeline')]
        .filter(Boolean).map(node => node.innerText).join('\\n');
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = '已复制';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(reason);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        button.textContent = '已选中原因，请手动复制';
      }
    };
  }
  const form = document.querySelector('#filters');
  if (!form) return;
  const nav = document.querySelector('.case-nav');
  const search = form.querySelector('input');
  const state = form.querySelector('#status');
  const duration = form.querySelector('#duration');
  const order = form.querySelector('#sort');
  const rows = Array.from(nav.children, button => {
    const article = document.getElementById(button.getAttribute('aria-controls'));
    const {status,ms,index} = button.dataset;
    const text = [button, ...article.querySelectorAll('.reason,.timeline,.timing,figcaption')]
      .map(node => node.textContent).join(' ').toLowerCase();
    article.hidden = true;
    return {button,article,text,status,index:Number(index),ms:ms === '' ? null : Number(ms),failed:status==='failed'||status==='error'};
  });
  let active, query = '';
  function highlight(node) {
    if (!query) return;
    const walker = document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    const nodes = [];
    while(walker.nextNode()) nodes.push(walker.currentNode);
    for (const text of nodes) {
      const start = text.data.toLowerCase().indexOf(query);
      if (start < 0) continue;
      const mark = document.createElement('mark');
      mark.textContent = text.data.slice(start,start+query.length);
      text.replaceWith(text.data.slice(0,start),mark,text.data.slice(start+query.length));
      const details = mark.closest('.timing');
      if (details) details.open=true;
    }
  }
  function select(row) {
    if (active) {
      active.article.hidden=true;
      active.button.removeAttribute('aria-current');
      for (const mark of active.article.querySelectorAll('mark')) {
        const parent=mark.parentNode;
        mark.replaceWith(mark.textContent);
        parent.normalize();
      }
    }
    active=row;
    if (!row) return;
    row.article.hidden=false;
    row.button.setAttribute('aria-current','true');
    for (const node of row.article.querySelectorAll('h2, .row:first-child small, .reason, .timeline, .timing, figcaption')) highlight(node);
  }
  function filter() {
    query=search.value.trim().toLowerCase();
    const limit=Number(duration.value);
    const matches=rows.filter(row=>{
      const visible=(!state.value || (state.value==='failed'?row.failed:state.value===row.status)) &&
        (!limit || row.ms>limit) && row.text.includes(query);
      row.button.hidden=!visible;
      return visible;
    });
    function compare(a,b){
      if(order.value==='failed') return Number(b.failed)-Number(a.failed);
      if(order.value==='index') return a.index-b.index;
      if(a.ms===null||b.ms===null) return Number(a.ms===null)-Number(b.ms===null);
      return order.value==='desc'?b.ms-a.ms:a.ms-b.ms;
    }
    matches.sort(compare);
    if (nav.dataset.order !== order.value) {
      const sorted = [...rows].sort(compare);
      nav.replaceChildren(...sorted.map(row=>row.button));
      nav.dataset.order=order.value;
    }
    nav.hidden=!matches.length;
    document.querySelector('#empty').hidden=!!matches.length;
    form.querySelector('output').textContent='匹配 '+matches.length+' / '+rows.length;
    select(matches.includes(active)?active:matches[0]);
    if(active) nav.scrollTop=active.button.offsetTop;
  }
  for(const row of rows) row.button.onclick=()=>{
    select(row);
    if(row.article.getBoundingClientRect().top<0) row.article.scrollIntoView({block:'start'});
  };
  form.hidden=false;
  form.onsubmit=e=>e.preventDefault();
  form.oninput=filter;
  form.onreset=event=>{
    event.preventDefault();
    search.value='';
    state.selectedIndex=duration.selectedIndex=order.selectedIndex=0;
    select(undefined);
    filter();
  };
  active=rows.find(row=>row.failed) ?? rows.find(row=>row.status==='uncertain');
  filter();
})();`;

export const reportStyles = `
[hidden]{display:none!important}
body{font-size:14px;font-variant-numeric:tabular-nums}
main{max-width:1230px;padding:clamp(12px,3vw,32px)}
header{padding:20px 24px;border-radius:16px;overflow-wrap:anywhere}
h1{font-size:clamp(22px,3vw,30px)}h2{margin:8px 0}
.stats{margin:14px 0}.stat{padding:12px 16px}.stat strong{font-size:22px}
.metrics{margin-top:12px;color:var(--muted);gap:20px}.metrics b{color:var(--ink)}
.duration b{font-size:22px;margin-left:6px}
#filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:20px}
#filters input,#filters select,#filters button,[data-copy]{min-width:0;max-width:100%;background:white;border:1px solid var(--border);border-radius:9px;padding:9px 10px;color:var(--ink);font:inherit}
#filters input{flex:1 1 250px}#filters output{color:var(--muted);font-size:13px}
#filters button,[data-copy]{color:var(--accent);cursor:pointer}
#empty{text-align:center;padding:32px;color:var(--muted)}
.workspace:has(.case-nav:not([hidden])){display:grid;grid-template-columns:minmax(230px,30%) minmax(0,1fr);gap:16px;align-items:start}
.case-nav{position:sticky;top:12px;max-height:calc(100dvh - 24px);overflow:auto;margin-top:16px;scrollbar-width:thin}
.case-nav button{display:grid;gap:5px;width:100%;border:1px solid var(--border);border-radius:12px;padding:14px;background:white;color:var(--ink);text-align:left;cursor:pointer;font:inherit;overflow-wrap:anywhere;margin-bottom:8px}
.case-nav .row,.diagnosis .row{justify-content:space-between}
.case-nav button:hover{border-color:#9e90df}.case-nav button[aria-current]{background:#f0edff;border-color:#8d7bd5;box-shadow:inset 4px 0 var(--accent)}
.case-nav button:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
.diagnosis{margin:16px 0;background:#f5f5fa;border-radius:10px;padding:14px}
.problem{color:#96293c;background:#fff0f1;padding:14px;border-radius:10px;overflow-wrap:anywhere}
.reason{white-space:pre-wrap;margin-top:6px}[data-copy]{padding:5px 9px;font-size:12px}
.timeline{list-style:none;margin:14px 0 0;padding:0 0 0 6px}
.timeline li{display:grid;grid-template-columns:98px minmax(0,1fr);gap:8px;border-left:1px solid var(--border);padding:0 0 16px 18px;position:relative}
.timeline li:last-child{border-color:transparent;padding-bottom:0}
.timeline li:before{content:'';position:absolute;top:6px;left:-5px;border-radius:50%;width:9px;height:9px;background:#8072b6;box-shadow:0 0 0 3px white}
.timeline :is(.event-completed,.event-passed,.event-sent):before{background:#159769}
.timeline :is(.event-failed,.event-error){color:#a2203a}
.timeline :is(.event-failed,.event-error):before{background:#d4334f}
.timeline .event-uncertain:before{background:#cd7d12}
.timeline time,.timeline span{font-size:12px;color:var(--muted)}.timeline time{padding-top:2px}
.timeline strong{font-weight:550}.timeline li>div>div{margin-top:3px}
.timing{border-top:1px solid var(--border);padding:12px 0 0}.timing summary{color:var(--accent)}
.metric{display:grid;grid-template-columns:minmax(90px,120px) minmax(20px,1fr) auto;gap:12px;align-items:center;margin:10px 0;font-size:13px}
.metric b{min-width:76px;text-align:right;font-weight:550}.track{background:#ebe9f6}.track,.track i{display:block;height:6px;border-radius:6px}.track i{background:#7860d0}
mark{background:#ffe29a;color:#342508;border-radius:2px}
@media(max-width:720px){.workspace:has(.case-nav:not([hidden])){display:block}.case-nav{position:relative;top:0;max-height:220px}.case-nav button{padding:10px 12px;gap:2px}.stat{padding:10px}.stat strong{font-size:18px}#filters input{flex-basis:100%}#filters select{flex:1 1 40%}.timeline li{grid-template-columns:minmax(0,1fr);gap:2px}.metric{gap:6px;grid-template-columns:96px minmax(10px,1fr) auto}.metric b{min-width:56px}header{padding:16px}.stats{gap:6px}}
@media print{#filters,.case-nav,[data-copy]{display:none!important}.workspace:has(.case-nav:not([hidden])){display:block}article[hidden]{display:block!important}}
`;
