'use strict';
const el = selector => document.querySelector(selector);
const stage = el('#stage');
const canvas = el('canvas');
const context = canvas.getContext('2d');
const slider = el('#slice');
const series = el('select');
let key, groups, pixels, timer, request;
let frames = [], index = 0;
let scale = 1, x = 0, y = 0;
let windowing = false, delta = 0, contrast = 1;

async function openData(name, signal) {
  const response = await fetch('data/' + name, {signal, cache:'no-store', credentials:'omit'});
  if (!response.ok) throw Error('network');
  const bytes = new Uint8Array(await response.arrayBuffer());
  return crypto.subtle.decrypt({
    name:'AES-GCM', iv:bytes.slice(0,12), additionalData:new TextEncoder().encode(name)
  }, key, bytes.subarray(12));
}

async function unlock(code) {
  if (el('#enter').disabled) return;
  const field = el('#secret');
  const message = el('#message');
  if (!window.DecompressionStream || !window.crypto?.subtle || !window.PointerEvent) {
    message.textContent = '请用新版 Safari、Chrome 或 Edge 打开链接';
    return;
  }
  if (!/^[A-Za-z0-9_-]{32}$/.test(code)) {
    message.textContent = '请粘贴完整的 32 位口令';
    return;
  }
  el('#enter').disabled = true;
  message.textContent = '正在验证…';
  try {
    const raw = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));
    key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
    groups = JSON.parse(new TextDecoder().decode(await openData('menu.bin')));
    groups.forEach((g,i) => series.add(new Option(g.name+' · '+g.frames.length+' 张', i)));
    series.selectedIndex = 0;
    field.value = '';
    el('#gate').hidden = true;
    el('main').hidden = false;
    loadSeries();
  } catch (error) {
    key = null;
    message.textContent = error.name === 'OperationError' ? '口令不匹配，请重新粘贴' : '连接失败，请检查网络后重试';
  } finally {
    el('#enter').disabled = false;
  }
}

el('#gate').onsubmit = event => {
  event.preventDefault();
  unlock(el('#secret').value.replace(/\s/g,''));
};

function stop() {
  clearInterval(timer);
  timer = null;
  el('#play').textContent = '播放';
}

async function loadPart(file, signal) {
  const compressed = await openData(file,signal);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).arrayBuffer();
}

async function loadSeries() {
  stop();
  request?.abort();
  request = new AbortController();
  const {signal} = request;
  const group = groups[series.selectedIndex];
  frames = [];
  pixels = null;
  canvas.hidden = true;
  el('#notice').textContent = '正在加载序列…';
  el('#count').textContent = '';
  el('#part').textContent = '';
  el('#zoom').textContent = '';
  document.querySelectorAll('footer button, #slice').forEach(control=>control.disabled=true);
  try {
    const data = await Promise.all(group.files.map(file=>loadPart(file,signal)));
    if (signal.aborted) return;
    pixels = data;
    frames = group.frames;
    slider.max = frames.length;
    index = group.files.length > 1 ? 0 : Math.floor(frames.length/2);
    el('#notice').textContent = '';
    canvas.hidden = false;
    el('#reset').disabled = el('#window').disabled = false;
    slider.disabled = el('#play').disabled = frames.length === 1;
    reset();
  } catch (error) {
    if (!signal.aborted) el('#notice').textContent = '加载失败，点这里重试';
  }
}
series.onchange = loadSeries;
el('#notice').onclick = () => { if (el('#notice').textContent.includes('失败')) loadSeries(); };

function fit() {
  if (!pixels) return;
  const ratio = frames[index].ratio;
  const w = Math.min(stage.clientWidth,stage.clientHeight*ratio)*scale;
  const h = w/ratio;
  const bound = (v,limit) => Math.sign(v)*Math.min(Math.abs(v),Math.max(0,limit));
  x = bound(x,(w-stage.clientWidth)/2);
  y = bound(y,(h-stage.clientHeight)/2);
  canvas.style.width = w+'px';
  canvas.style.height = h+'px';
  canvas.style.transform = 'translate(-50%,-50%) translate('+x+'px,'+y+'px)';
  el('#zoom').textContent = scale>1 ? scale.toFixed(1)+'×' : '';
}
new ResizeObserver(fit).observe(stage);

function render(target) {
  if (!pixels) return;
  index = Math.max(0,Math.min(frames.length-1,target));
  const {w,h,center,width,offset,part,label} = frames[index];
  el('#part').textContent = label;
  const source = new Uint16Array(pixels[part],offset,w*h);
  if (canvas.width!==w || canvas.height!==h) {
    canvas.width=w;
    canvas.height=h;
  }
  const image = context.createImageData(w,h);
  const level = center+delta*width;
  const span = Math.max(2,width*contrast);
  for (let i=0;i<source.length;i++) {
    const shade = ((source[i]-level+.5)/(span-1)+.5)*255;
    const j = i*4;
    image.data[j]=image.data[j+1]=image.data[j+2]=shade;
    image.data[j+3]=255;
  }
  context.putImageData(image,0,0);
  slider.value = index+1;
  el('#count').textContent = (index+1)+' / '+frames.length;
  el('#prev').disabled = index===0;
  el('#next').disabled = index===frames.length-1;
  el('#hint').textContent = windowing ? '窗宽 '+Math.round(span)+' · 窗位 '+Math.round(level) : '单指上下滑动翻片 · 双指缩放';
  fit();
}
function reset() {
  stop();
  x=y=delta=0;
  scale=contrast=1;
  windowing=false;
  el('#window').setAttribute('aria-pressed','false');
  render(index);
}
function jump(to) {
  stop();
  render(to);
}
el('#reset').onclick = reset;
el('#prev').onclick = () => jump(index-1);
el('#next').onclick = () => jump(index+1);
slider.oninput = () => jump(Number(slider.value)-1);
el('#window').onclick = () => {
  windowing=!windowing;
  el('#window').setAttribute('aria-pressed',windowing);
  jump(index);
};
el('#play').onclick = () => {
  if (timer) return stop();
  el('#play').textContent='暂停';
  timer=setInterval(()=>render((index+1)%frames.length),140);
};
stage.onwheel = event => {
  event.preventDefault();
  jump(index+Math.sign(event.deltaY));
};
const fingers = new Map();
let origin;
function position() {
  const [a,b=a] = fingers.values();
  return {mx:(a.clientX+b.clientX)/2,my:(a.clientY+b.clientY)/2,
    distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
}
stage.onpointerdown = event => {
  if (!pixels || fingers.size>=2) return;
  stop();
  stage.setPointerCapture(event.pointerId);
  fingers.set(event.pointerId,event);
  origin = {...position(),index,x,y,scale,delta,contrast};
};
stage.onpointermove = event => {
  if (!origin || !pixels || !fingers.has(event.pointerId)) return;
  fingers.set(event.pointerId,event);
  const point = position();
  const dx = point.mx-origin.mx, dy = point.my-origin.my;
  if (fingers.size===2) {
    scale = Math.max(1,Math.min(6,origin.scale*point.distance/Math.max(1,origin.distance)));
    x = origin.x+dx;
    y = origin.y+dy;
    fit();
  } else if (windowing) {
    contrast=Math.max(.04,Math.min(10,origin.contrast*Math.exp(dx/150)));
    delta=origin.delta+dy/300;
    render(index);
  } else {
    const next=origin.index-Math.trunc(dy/9);
    if (next!==index) render(next);
  }
};
stage.onlostpointercapture = event => {
  fingers.delete(event.pointerId);
  origin=null;
};
el('#lock').onclick = () => location.reload();
document.addEventListener('visibilitychange',stop);
window.addEventListener('pageshow',event=>{ if(event.persisted) location.reload(); });

function openInvitation() {
  if (!location.hash) return;
  const code = location.hash.slice(1);
  history.replaceState(null, '', location.pathname + location.search);
  if (!key) unlock(code);
}
window.addEventListener('hashchange', openInvitation);
openInvitation();
