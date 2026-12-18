const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const number = n => n.toLocaleString('zh-CN');
const week = ['周一','周二','周三','周四','周五','周六','周日'];
const remote = location.protocol === 'https:';
$('logout').hidden = !remote;
let period = 30;
let metric = 'dau';
let data;

function svg(container, height) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('height', height);
  container.replaceChildren(node);
  return (tag, attrs, text) => {
    const el = document.createElementNS(node.namespaceURI, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    if (text) el.textContent = text;
    node.append(el);
    return el;
  };
}

function inspect(el, id, label) {
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-label', label);
  const show = () => { $(id).textContent = label; };
  el.onpointerenter = el.onfocus = el.onclick = show;
}

function plot(id, values, label, detail, bars = false) {
  const width = $(id).clientWidth;
  const draw = svg($(id), 196);
  const max = Math.ceil(Math.max(1, ...values) / 4) * 4;
  const left = 12 + number(max).length * 7;
  const step = (width - left - 14) / (values.length - (bars ? 0 : 1));
  const x = i => left + step * (i + (bars ? 0.5 : 0));
  const y = value => 164 - 150 * value / max;
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4;
    draw('line', {x1:left, x2:width-6, y1:y(v), y2:y(v), stroke:'#e6ebf4', 'stroke-dasharray':'3 4'});
    draw('text', {x:left-9, y:y(v)+4, 'text-anchor':'end'}, number(v));
  }
  if (!bars) {
    const line = values.map((v, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
    draw('path', {d:line+' V164 H'+left+' Z', fill:'#eaf0ff'});
    draw('path', {d:line, fill:'none', stroke:'#3968eb', 'stroke-width':2.5, 'stroke-linejoin':'round'});
  }
  const every = bars ? 4 : Math.ceil(values.length / (width < 440 ? 4 : 7));
  values.forEach((v, i) => {
    const color = bars ? '#16a590' : '#3968eb';
    if (bars) {
      draw('rect', {x:x(i)-step*.36,y:y(v),width:step*.72,height:164-y(v),rx:3,fill:color});
    } else if (values.length <= 7 || i === values.length-1) {
      draw('circle', {cx:x(i), cy:y(v),r:4,fill:color,stroke:'white','stroke-width':1.5});
    }
    if (i % every === 0) draw('text', {x:x(i),y:185,'text-anchor':'middle'}, label(i));
    const target = draw('rect', {x:x(i)-step/2, y:10, width:step, height:156,fill:'transparent'});
    inspect(target, bars ? 'hourInfo' : 'readout', detail(i));
  });
}

function heatmap(cells) {
  const width = $('heat').clientWidth;
  const step = (width - 35) / 24;
  const draw = svg($('heat'), 167);
  const max = Math.max(...cells.flat());
  const colors = ['#edf1f8','#cddcff','#91b2ff','#5686f5','#2a54cd'];
  cells.forEach((hours, row) => {
    draw('text',{x:0,y:row*20+13}, week[row]);
    hours.forEach((v,h) => {
      const x = 35 + step*h;
      const rect = draw('rect',{x,y:row*20,width:step-2,height:17,rx:3,fill:colors[v ? Math.ceil(v/max*4) : 0]});
      if (row === 0 && h % (width < 600 ? 4 : 2) === 0) draw('text',{x:x+step/2,y:158,'text-anchor':'middle'},pad(h));
      inspect(rect,'cellInfo',week[row]+' '+pad(h)+':00 – '+pad(h)+':59 · '+number(v)+' 次启动');
    });
  });
}

function render() {
  if (!data) return;
  const days = data.days.slice(-period);
  const today = days.at(-1);
  const yesterday = days.at(-2);
  const total = key => days.reduce((sum,d) => sum+d[key],0);
  const hours = Array(24).fill(0);
  const cells = week.map(() => Array(24).fill(0));
  for (const d of days) {
    const row = (new Date(d.day).getUTCDay()+6)%7;
    d.hours.forEach((v,h) => { hours[h]+=v; cells[row][h]+=v; });
  }
  const peak = hours.indexOf(Math.max(...hours));
  const cards = [
    ['今日活跃安装 · DAU',number(today.dau),'昨日 '+number(yesterday.dau)],
    ['今日启动次数',number(today.launches),'昨日 '+number(yesterday.launches)+' 次'],
    ['近 '+period+' 天日均 DAU',number(+(total('dau')/period).toFixed(2)),'累计启动 '+number(total('launches'))+' 次'],
    ['启动高峰',hours[peak] ? pad(peak)+':00' : '—', hours[peak] ? '该时段共启动 '+number(hours[peak])+' 次' : '暂无启动记录'],
  ];
  $('numbers').replaceChildren(...cards.map(values => {
    const article = document.createElement('article');
    ['span','strong','p'].forEach((tag,i) => {
      const el = document.createElement(tag);
      el.textContent = values[i];
      article.append(el);
    });
    return article;
  }));
  const detail = i => days[i].day+' · DAU '+number(days[i].dau)+' · 启动 '+number(days[i].launches)+' 次';
  const hour = h => pad(h)+':00 – '+pad(h)+':59 · '+number(hours[h])+' 次启动';
  $('readout').textContent = detail(days.length-1);
  $('hourInfo').textContent = hours[peak] ? hour(peak) : '等待首次启动上报';
  $('cellInfo').textContent = '每格为所选日期范围内对应星期和时段的启动总次数。';
  plot('trend', days.map(d=>d[metric]), i=>days[i].day.slice(5).replace('-','/'), detail);
  plot('hours', hours, pad, hour, true);
  heatmap(cells);
  const count = total('exits');
  const seconds = Math.round(total('seconds') / count);
  const average = !count ? '—' : seconds < 60 ? seconds+' 秒' : Math.round(seconds/60)+' 分钟';
  const groups = ['不足 5 分钟','5 至 30 分钟','30 分钟至 2 小时','2 小时及以上'];
  const stats = [['平均运行时长',average],['退出上报',number(count)],
    ...groups.map((label,i) => [label,number(days.reduce((sum,d) => sum+d.buckets[i],0))])];
  $('durations').replaceChildren(...stats.map(([label,value]) => {
    const box = document.createElement('div');
    const title = document.createElement('span');
    title.textContent = label;
    const amount = document.createElement('strong');
    amount.textContent = value;
    box.append(title,amount);
    return box;
  }));
}

for (const id of ['metric','period']) {
  $(id).onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (id === 'metric') metric = button.dataset.key;
    else period = Number(button.dataset.days);
    for (const b of $(id).children) b.setAttribute('aria-pressed', b === button);
    render();
  };
}
async function refresh() {
  if ($('refresh').disabled) return;
  $('refresh').disabled = true;
  try {
    const response = await fetch('/api/summary', {signal:AbortSignal.timeout(8000)});
    if (remote && response.status === 401) return location.replace('/');
    if (!response.ok) throw Error();
    data = await response.json();
    render();
    $('status').className = '';
    $('status').textContent = '更新于 '+data.updated+' · 每分钟刷新';
  } catch {
    $('status').className = 'error';
    $('status').textContent = '刷新失败，点击刷新重试'+(data ? ' · 上次更新 '+data.updated : '');
  } finally { $('refresh').disabled = false; }
}
function renderFeedback(items) {
  $('feedbackCount').textContent = items.length ? '共 '+items.length+' 条 · 保留 180 天' : '';
  const list = $('feedbackList');
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.textContent = '还没有收到反馈。';
    return list.append(empty);
  }
  for (const item of items) {
    const entry = document.createElement('div');
    entry.className = 'entry';
    const meta = document.createElement('p');
    meta.textContent = item.received+' · v'+item.version+' · '+item.platform;
    const text = document.createElement('div');
    text.className = 'text';
    text.textContent = item.text || '（仅截图）';
    entry.append(meta, text);
    if (item.images || item.logChars) {
      const files = document.createElement('div');
      files.className = 'files';
      for (let i = 0; i < item.images; i++) {
        const link = Object.assign(document.createElement('a'), {href:'/api/feedbacks/'+item.id+'/images/'+i, target:'_blank', rel:'noopener'});
        link.append(Object.assign(document.createElement('img'), {src:link.href, alt:'截图 '+(i+1), loading:'lazy'}));
        files.append(link);
      }
      if (item.logChars) {
        files.append(Object.assign(document.createElement('a'), {
          href:'/api/feedbacks/'+item.id+'/log', className:'log', textContent:'运行日志（'+Math.ceil(item.logChars/1024)+' KB）',
        }));
      }
      entry.append(files);
    }
    list.append(entry);
  }
}
async function refreshFeedback() {
  try {
    const response = await fetch('/api/feedbacks', {signal:AbortSignal.timeout(8000)});
    if (response.ok) renderFeedback(await response.json());
  } catch {}
}
$('refresh').onclick = () => { refresh(); refreshFeedback(); };
refreshFeedback();
window.addEventListener('resize', render);
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
refresh();
