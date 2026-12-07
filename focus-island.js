const decorations = [
  ['高松', '🌲', 60, 'focus-tall-pine.png'],
  ['矮云杉', '🌲', 45, 'focus-dwarf-spruce.png'],
  ['野花', '🌷', 25, 'focus-wildflowers.png'],
  ['分叉阔叶树', '🌳', 15, 'focus-forked-tree.png'],
  ['果树', '🍊', 40, 'focus-fruit-tree.png'],
  ['圆冠树', '🌳', 35, 'focus-round-tree.png'],
  ['蕨类', '🌿', 30, 'focus-fern.png'],
  ['草丛', '🌱', 20, 'focus-grass.png'],
  ['灌木', '🪴', 50, 'focus-shrub.png'],
  ['岩石', '🪨', 20, 'focus-rock.png'],
  ['邮箱', '📬', 30, 'focus-mailbox.png'],
  ['长椅', '🪑', 35, 'focus-bench.png'],
  ['路灯', '🏮', 40, 'focus-lamp.png'],
  ['木栅栏', '🚧', 15, 'focus-fence.png'],
  ['灯笼串', '🏵️', 50, 'focus-lanterns.png'],
];
const buildings = [
  ['我的小屋', 'focus-house.png', ['小木屋', '红瓦小屋'], 280, 1, 'focus-house-lv1.png'],
  ['知识图书馆', 'focus-library.png', ['读书角', '小书屋'], 180, 1, 'focus-library-lv1.png'],
  ['小商店', 'focus-shop.png', ['小摊', '固定商铺'], 200, 1, 'focus-shop-lv1.png'],
  ['户外运动角', 'focus-swing.png', ['秋千', '运动乐园'], 220, 1, 'focus-swing-lv1.png'],
  ['露营地', 'focus-tent.png', ['帐篷', '营地'], 240, 1, 'focus-tent-lv1.png'],
  ['灯塔', 'focus-lighthouse.png', ['瞭望台', '指引灯塔'], 260, 1, 'focus-lighthouse-lv1.png'],
];
const buildingModelLevel = 2;
const firstBuildingIndex = decorations.length;
decorations.push(...buildings.map(([, , stages,price,level,levelOneImage]) => [stages[0],'',price,levelOneImage,level]));
const byId = (id) => document.getElementById(id);
const initialLevels = () => buildings.map((building) => building[4]);
const buildingUpgradeRefund = (levels,houseCredit = 0) => buildings.reduce((sum,building,index) => {
  const credit = index === 0 ? houseCredit : 0;
  return sum + Math.max(0,(levels[index] ?? building[4])-building[4]-credit)*building[3];
},0);
const freshState = () => ({
  shells: 0, total: 0, sessions: 0, days: {}, levels: initialLevels(), placed: [], journal: [],
  starterBuildingLevelsApplied: true,
  zeroStartingBalanceApplied: true,
});

let state = freshState();
const cloudStatus = byId('cloud-status');
const cloudRetry = byId('cloud-retry');
const dashboard = document.querySelector('.dashboard');
let cloud;
let owner;
let revision = 0;
let pendingSave;
let saving = false;

function showCloudStatus(message, retry = false) {
  cloudStatus.textContent = message;
  cloudRetry.hidden = !retry;
}

function save() {
  if (!owner) return;
  pendingSave = JSON.parse(JSON.stringify(state));
  void flushSave();
}

async function flushSave() {
  if (saving || !pendingSave) return;
  saving = true;
  showCloudStatus('正在保存进度…');
  try {
    while (pendingSave) {
      const snapshot = pendingSave;
      const {data,error} = await cloud.from('island_saves')
        .update({progress:snapshot, revision:revision + 1})
        .eq('user_id',owner).eq('revision',revision)
        .select('revision').maybeSingle();
      if (error) throw error;
      if (!data) {
        showCloudStatus('存档已在另一个标签页更新。刷新页面后可读取最新进度。');
        return;
      }
      revision = data.revision;
      if (pendingSave === snapshot) pendingSave = undefined;
    }
    showCloudStatus('进度已保存');
  } catch {
    showCloudStatus('进度暂未保存，请重试。',true);
  } finally {
    saving = false;
  }
}

async function openCloudSave() {
  showCloudStatus('正在读取岛屿存档…');
  try {
    if (!cloud) {
      const {createClient} = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm');
      cloud = createClient('https://jqhikeifrqhbwqiezpmi.supabase.co',
        'sb_publishable_IpBgRFhn9puDCXK4psDxeQ_gE6Ad4Al');
    }
    const session = await cloud.auth.getSession();
    if (session.error) throw session.error;
    let user = session.data.session?.user;
    if (!user) {
      const {data,error} = await cloud.auth.signInAnonymously();
      if (error) throw error;
      user = data.user;
    }
    const saves = cloud.from('island_saves');
    const {error:seedError} = await saves.upsert({user_id:user.id,progress:freshState()},
      {onConflict:'user_id',ignoreDuplicates:true});
    if (seedError) throw seedError;
    const {data,error} = await cloud.from('island_saves').select('progress,revision')
      .eq('user_id',user.id).single();
    if (error) throw error;
    state = {...freshState(),...data.progress};
    revision = data.revision;
    owner = user.id;
    state.placed.forEach(renderDecoration);
    refreshStats();
    refreshShop();
    dashboard.inert = false;
    showCloudStatus('云端存档已就绪');
  } catch {
    showCloudStatus('暂时无法读取岛屿存档，请重试。',true);
  }
}

cloudRetry.addEventListener('click', () => {
  if (owner) void flushSave();
  else void openCloudSave();
});
const scene = byId('scene');
const map = byId('island-map');
const islandView = new IslandView(map, byId('island-models'));
const placedControls = byId('placed-controls');
const modelActions = byId('model-actions');
const removeDecoration = byId('remove-decoration');
const rotateDecoration = byId('rotate-decoration');
const resizeRock = byId('resize-rock');
const rockSizes = [.6,.45,.3];
const rockSizeNames = ['大','中','小'];
const mode = byId('mode');
const tip = byId('tip-text');
const defaultTip = tip.textContent;
let selected = null;
let selectedDecoration = null;
let buildMode = true;
let minutes = Number(document.querySelector('.presets [aria-pressed="true"]').dataset.minutes);
let sessionDuration = minutes * 60_000;
let remaining = sessionDuration;
let deadline = null;
let timer = null;
let sessionStarted = false;
let activeTask = '';
const taskInput = byId('focus-task');

function lockTask() {
  activeTask = taskInput.value.trim();
  taskInput.value = activeTask;
  taskInput.readOnly = true;
  taskInput.disabled = true;
}

taskInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing && taskInput.value.trim()) {
    lockTask();
  }
});
const focusCompleteDialog = byId('focus-complete-dialog');

const presets = [...document.querySelectorAll('[data-minutes]')];
function decorationDetails(index) {
  const buildingIndex = index - firstBuildingIndex;
  if (buildingIndex < 0) return decorations[index];
  const [,image,stages,price,initialLevel,levelOneImage] = buildings[buildingIndex];
  const level = state.levels[buildingIndex] ?? initialLevel;
  return [stages[level - 1], '', price, level === 1 ? levelOneImage : image, level];
}

function renderCatalogCard(button, index) {
  const [name,icon,price,image,level] = decorationDetails(index);
  const levelKey = String(level ?? '');
  if (button.dataset.level === levelKey) return;
  button.dataset.level = levelKey;
  const preview = image ? `<img src="assets/${image}" alt="">` : icon;
  const badge = level ? `<span class="item-level">Lv.${level}</span>` : '';
  button.innerHTML = `${badge}<span class="icon" aria-hidden="true">${preview}</span><span>${name}</span><span class="price">${price} 贝壳</span>`;
}

const catalogButtons = decorations.map((_, index) => {
  const button = document.createElement('button');
  button.className = 'item';
  button.addEventListener('click', () => {
    selected = selected === index ? null : index;
    selectDecoration(null);
    refreshShop();
  });
  byId('catalog').append(button);
  return button;
});

function dayKey() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
}

function refreshStats() {
  byId('shells').textContent = state.shells;
  byId('upgrade-balance').textContent = state.shells;
  const showHours = state.total >= 60;
  byId('total').textContent = showHours
    ? (state.total/60).toLocaleString('zh-CN',{maximumFractionDigits:2,useGrouping:false})
    : state.total;
  byId('total-unit').textContent = showHours ? '小时' : '分钟';
  byId('sessions').textContent = state.sessions;
  refreshProgress();
}

function refreshProgress() {
  const today = state.days[dayKey()] || 0;
  const inProgress = remaining > 0 ? minutes * (1 - remaining / sessionDuration) : 0;
  const progress = byId('progress');
  progress.value = Math.min(progress.max, today + inProgress);
}

function renderJournal() {
  const journalList = byId('journal-list');
  const previousDays = { ...state.days };
  for (const entry of state.journal) {
    if (entry.minutes) previousDays[entry.day] -= entry.minutes;
  }
  const dateOrder = (day) => Number(day.split('-').map((part) => part.padStart(2, '0')).join(''));
  const entries = [
    ...state.journal,
    ...Object.entries(previousDays).filter(([, minutes]) => minutes > 0).map(([day, minutes]) => ({
      day, text: `累计专注 ${minutes} 分钟`,
    })),
  ].sort((a, b) => dateOrder(b.day) - dateOrder(a.day));
  journalList.replaceChildren(...entries.map(({ day, text }) => {
    const item = document.createElement('li');
    item.className = 'light';
    item.textContent = text;
    const date = document.createElement('p');
    date.textContent = day.replaceAll('-', '/');
    item.append(date);
    return item;
  }));
  journalList.hidden = entries.length === 0;
  byId('journal-empty').hidden = entries.length > 0;
}

function refreshShop() {
  islandView.items = state.placed;
  islandView.houseLevel = state.levels[0];
  islandView.readingCornerLevel = state.levels[1];
  islandView.marketStallLevel = state.levels[2];
  islandView.swingLevel = state.levels[3];
  islandView.tentLevel = state.levels[4];
  islandView.lookoutLevel = state.levels[5];
  islandView.invalidate();
  for (const control of placedControls.children) control.tabIndex = buildMode ? 0 : -1;
  catalogButtons.forEach((button, index) => {
    renderCatalogCard(button,index);
    button.disabled = !buildMode || state.shells < decorations[index][2];
    button.setAttribute('aria-pressed', String(selected === index));
  });
  scene.classList.toggle('placing', selected !== null);
  tip.textContent = !buildMode ? '拖动旋转地图，滚轮缩放。切换到建造模式即可布置装饰。'
    : selected === null ? defaultTip : `点击草地放置${decorationDetails(selected)[0]}，也可按回车放在地图中央。`;
  const list = byId('upgrades');
  list.replaceChildren(...buildings.map(([name, image, stages, price, , levelOneImage], index) => {
    const level = state.levels[index];
    const next = stages[level];
    const stageImages = {1:levelOneImage,[buildingModelLevel]:image};
    const preview = (stage) => `<figure>${stageImages[stage]
      ? `<img class="upgrade-preview" src="assets/${stageImages[stage]}" alt="">`
      : `<span class="upgrade-preview upgrade-missing">${index === 0 ? '暂无该等级模型' : '暂无预览'}</span>`}
      <figcaption>Lv.${stage}</figcaption></figure>`;
    const card = document.createElement('article');
    card.className = 'upgrade light';
    card.innerHTML = `<div class="upgrade-comparison">
      ${preview(level)}
      ${next ? `<span aria-hidden="true">→</span>${preview(level+1)}` : ''}
      </div><div class="upgrade-info"><h3>${name}</h3>
      <p>Lv.${level} ${stages[level - 1]}${next ? ` → Lv.${level + 1} ${next}` : ' · 已达到最高等级'}</p></div>
      <strong class="upgrade-price">${next ? `${price} 贝壳` : ''}</strong><button type="button"></button>`;
    const button = card.querySelector('button');
    button.disabled = !next || state.shells < price;
    button.textContent = !next ? '满级' : state.shells < price ? '贝壳不足' : '升级';
    button.setAttribute('aria-label', `${name}，${button.textContent}`);
    button.addEventListener('click', () => {
      state.shells -= price;
      state.levels[index]++;
      state.journal.unshift({ day: dayKey(), text: `${name}升到 Lv.${state.levels[index]}` });
      if (selected !== null && state.shells < decorations[selected][2]) selected = null;
      update();
      const updatedButton = list.children[index].querySelector('button');
      if (updatedButton.disabled) byId('upgrade-dialog').querySelector('header button').focus();
      else updatedButton.focus();
    });
    return card;
  }));
}

function update() {
  save();
  refreshStats();
  refreshShop();
  if (journalDialog.open) renderJournal();
}

function renderTime(status) {
  const remainingSeconds = Math.ceil(remaining / 1000);
  const seconds = String(remainingSeconds % 60).padStart(2, '0');
  byId('time').textContent = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${seconds}`;
  if (status) {
    byId('timer-status').textContent = status;
    syncAmbient();
  }
  const start = byId('start');
  start.textContent = deadline ? '暂停' : sessionStarted ? '继续专注' : '开始专注';
  start.parentElement.classList.toggle('is-active',sessionStarted);
  byId('reset-timer').hidden = !sessionStarted;
  refreshProgress();
}

function stopTimer() {
  clearInterval(timer);
  timer = null;
  deadline = null;
}

let completionAudio;

function prepareCompletionSound() {
  try {
    completionAudio ??= new AudioContext();
    if (completionAudio.state === 'suspended') completionAudio.resume().catch(() => {});
  } catch {
    // The timer remains usable without audio.
  }
}

function playCompletionSound() {
  if (completionAudio?.state !== 'running') return;
  const start = completionAudio.currentTime;
  for (const [frequency,delay,volume] of [[523.25,0,.045],[659.25,.17,.037],[783.99,.36,.031]]) {
    const tone = completionAudio.createOscillator();
    const envelope = completionAudio.createGain();
    const time = start+delay;
    tone.type = 'sine';
    tone.frequency.value = frequency;
    envelope.gain.setValueAtTime(0,time);
    envelope.gain.linearRampToValueAtTime(volume,time+.035);
    envelope.gain.exponentialRampToValueAtTime(.0001,time+.61);
    tone.connect(envelope).connect(completionAudio.destination);
    tone.start(time);
    tone.stop(time+.62);
  }
}

function tick() {
  remaining = Math.max(0, deadline - Date.now());
  if (remaining) {
    renderTime();
    return;
  }
  stopTimer();
  sessionStarted = false;
  const today = dayKey();
  state.days[today] = (state.days[today] || 0) + minutes;
  state.total += minutes;
  state.sessions++;
  const reward = minutes * 2 + (minutes >= 50 ? 20 : 0);
  state.shells += reward;
  state.journal.unshift({ day: today, minutes, text: `专注 ${minutes} 分钟，获得 ${reward} 贝壳` });
  update();
  renderTime('专注完成');
  byId('completed-task').textContent = activeTask ? '已完成「' + activeTask + '」' : '';
  byId('completed-task').hidden = !activeTask;
  byId('completed-reward').textContent = '+' + reward + ' 贝壳';
  byId('completed-duration').textContent = '本轮专注 ' + minutes + ' 分钟';
  taskInput.readOnly = false;
  taskInput.disabled = false;
  focusCompleteDialog.showModal();
  playCompletionSound();
}

function toggleTimer() {
  if (deadline) {
    tick();
    if (!deadline) return;
    stopTimer();
    renderTime('已暂停');
    return;
  }
  prepareCompletionSound();
  if (!remaining) {
    sessionDuration = minutes * 60_000;
    remaining = sessionDuration;
  }
  if (!sessionStarted) lockTask();
  deadline = Date.now() + remaining;
  sessionStarted = true;
  timer = setInterval(tick, 250);
  renderTime('专注中');
}

function resetTimer() {
  stopTimer();
  sessionStarted = false;
  sessionDuration = minutes * 60_000;
  remaining = sessionDuration;
  renderTime('准备专注');
}

for (const preset of presets) {
  preset.addEventListener('click', () => {
    minutes = Number(preset.dataset.minutes);
    for (const button of presets) button.setAttribute('aria-pressed', String(button === preset));
    resetTimer();
  });
}
byId('start').addEventListener('click', toggleTimer);
byId('build-after-focus').addEventListener('click', () => {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  if (!buildMode) mode.click();
  map.focus();
});
byId('reset-timer').addEventListener('click', () => {
  resetTimer();
  taskInput.readOnly = false;
  taskInput.disabled = false;
  byId('start').focus();
});

const audioDialog = byId('audio-dialog');
const settingsDialog = byId('settings-dialog');
const resetDialog = byId('reset-dialog');
byId('open-upgrades').addEventListener('click', () => byId('upgrade-dialog').showModal());
const journalDialog = byId('journal-dialog');
byId('open-journal').addEventListener('click', () => {
  renderJournal();
  journalDialog.showModal();
});
byId('open-audio').addEventListener('click', () => {
  audioDialog.showModal();
  syncAmbient();
});
audioDialog.addEventListener('close', syncAmbient);
byId('open-settings').addEventListener('click', () => settingsDialog.showModal());
for (const id of ['reset-island','settings-reset']) {
  byId(id).addEventListener('click', () => resetDialog.showModal());
}

let ambientMode = 'off';
const ambientPlayer = new Audio();
ambientPlayer.loop = true;
let loadedAmbientMode;
let ambientRequest = 0;
const ambientVolume = byId('ambient-volume');
const ambientStatus = byId('ambient-status');
const ambientOptions = [...audioDialog.querySelectorAll('[data-ambient]')];
const ambientNames = { waves:'海浪', rain:'细雨' };

async function syncAmbient() {
  const request = ++ambientRequest;
  const level = Number(ambientVolume.value)/100;
  ambientVolume.style.setProperty('--volume-fill', ambientVolume.value + '%');
  ambientStatus.hidden = true;
  const name = ambientNames[ambientMode];
  const active = name && level > 0;
  if (!active) {
    ambientPlayer.pause();
    return;
  }
  if (loadedAmbientMode !== ambientMode || ambientPlayer.error) {
    loadedAmbientMode = ambientMode;
    ambientPlayer.src = 'assets/focus-ambient-' + ambientMode + '.ogg';
  }
  ambientPlayer.volume = level * .75;
  try {
    await ambientPlayer.play();
  } catch {
    if (request === ambientRequest) {
      ambientStatus.textContent = name + '暂时无法播放';
      ambientStatus.hidden = false;
    }
  }
}

for (const option of ambientOptions) {
  option.addEventListener('click', () => {
    ambientMode = option.dataset.ambient;
    for (const button of ambientOptions) button.setAttribute('aria-pressed',String(button === option));
    syncAmbient();
  });
}
ambientVolume.addEventListener('input',syncAmbient);

function mapCoordinates(event) {
  const bounds = map.getBoundingClientRect();
  return [event.clientX - bounds.left, event.clientY - bounds.top];
}

function mapPoint(event) {
  return islandView.groundAt(...mapCoordinates(event));
}

function renderDecoration(item) {
  const element = document.createElement('button');
  const [name,,,,modelLevel] = decorationDetails(item.index);
  element.className = 'decoration';
  element.setAttribute('aria-label', item.initialRock
    ? '初始岩石，使用方向键移动，按 Delete 移除'
    : name + (modelLevel ? ' Lv.' + modelLevel : '') + '，使用方向键移动，按 Delete 移除');
  element.addEventListener('click', () => selectDecoration(item));
  element.addEventListener('focus', () => {
    if (element.matches(':focus-visible')) selectDecoration(item);
  });
  element.addEventListener('keydown', (event) => {
    if (buildMode && event.key === 'Delete') {
      event.preventDefault();
      discardDecoration(item);
      return;
    }
    const moves = { ArrowLeft: [-2,0], ArrowRight: [2,0], ArrowUp: [0,-2], ArrowDown: [0,2] };
    const move = moves[event.key];
    if (!buildMode || !move) return;
    event.preventDefault();
    const next = { x: item.x + move[0], y: item.y + move[1] };
    if (!islandView.onLand(...islandView.itemWorld(next))) return;
    Object.assign(item,next);
    islandView.invalidate();
    save();
  });
  placedControls.append(element);
}

function selectDecoration(item) {
  selectedDecoration = buildMode ? item : null;
  if (selectedDecoration && selected !== null) {
    selected = null;
    refreshShop();
  }
  modelActions.hidden = !selectedDecoration;
  refreshRockSizeButton();
  islandView.selectedItem = selectedDecoration;
  islandView.invalidate();
}

function refreshRockSizeButton() {
  resizeRock.hidden = selectedDecoration?.index !== 9;
  if (resizeRock.hidden) return;
  const sizeIndex = rockSizes.indexOf(selectedDecoration.rockSize ?? rockSizes[0]);
  resizeRock.textContent = '调整大小 · ' + rockSizeNames[Math.max(0,sizeIndex)];
}

resizeRock.addEventListener('click', () => {
  if (!buildMode || selectedDecoration?.index !== 9) return;
  const current = rockSizes.indexOf(selectedDecoration.rockSize ?? rockSizes[0]);
  selectedDecoration.rockSize = rockSizes[(Math.max(0,current)+1)%rockSizes.length];
  refreshRockSizeButton();
  islandView.invalidate();
  save();
});

function discardDecoration(item) {
  const index = state.placed.indexOf(item);
  if (!buildMode || index < 0) return;
  if (!item.initialRock) state.shells += decorations[item.index][2];
  state.placed.splice(index,1);
  placedControls.children[index].remove();
  selectDecoration(null);
  map.focus();
  update();
}

removeDecoration.addEventListener('click', () => discardDecoration(selectedDecoration));
let rotationDrag = null;
function setDecorationRotation(item, rotation) {
  item.rotation = ((rotation % 4)+4)%4;
  islandView.invalidate();
}

rotateDecoration.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || rotationDrag || !buildMode || !selectedDecoration) return;
  event.preventDefault();
  rotateDecoration.setPointerCapture(event.pointerId);
  rotationDrag = {
    pointerId: event.pointerId, item: selectedDecoration,
    startX: event.clientX, startRotation: selectedDecoration.rotation ?? 0,
  };
});
rotateDecoration.addEventListener('pointermove', (event) => {
  if (rotationDrag?.pointerId !== event.pointerId) return;
  const {item,startX,startRotation} = rotationDrag;
  setDecorationRotation(item,startRotation+(event.clientX-startX)/90);
});
rotateDecoration.addEventListener('pointerup', (event) => {
  if (rotationDrag?.pointerId !== event.pointerId) return;
  const {item,startX,startRotation} = rotationDrag;
  rotationDrag = null;
  setDecorationRotation(item,startRotation+(event.clientX-startX)/90);
  save();
});
rotateDecoration.addEventListener('lostpointercapture', (event) => {
  if (rotationDrag?.pointerId !== event.pointerId) return;
  const {item,startRotation} = rotationDrag;
  rotationDrag = null;
  setDecorationRotation(item,startRotation);
});
rotateDecoration.addEventListener('keydown', (event) => {
  if (!buildMode || !selectedDecoration || rotationDrag) return;
  const direction = {ArrowLeft:-1,ArrowRight:1}[event.key];
  if (!direction) return;
  event.preventDefault();
  setDecorationRotation(selectedDecoration,(selectedDecoration.rotation ?? 0)+direction/18);
  save();
});

islandView.onDraw = (selectionFaces) => {
  if (selectionFaces?.length) {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    for (const {points} of selectionFaces) for (const [x,y] of points) {
      left = Math.min(left,x);
      right = Math.max(right,x);
      top = Math.min(top,y);
    }
    const width = modelActions.offsetWidth;
    const height = modelActions.offsetHeight;
    const margin = 8;
    modelActions.style.left = Math.max(margin,Math.min(scene.clientWidth-width-margin,(left+right-width)/2))+'px';
    modelActions.style.top = Math.max(margin,Math.min(scene.clientHeight-height-margin,top-height-margin))+'px';
  }
  state.placed.forEach((item,index) => {
    const [x,z] = islandView.itemWorld(item);
    const [left,top] = islandView.project([x,.32,z]);
    const control = placedControls.children[index];
    if (control) {
      control.style.left = left + 'px';
      control.style.top = top + 'px';
    }
  });
};

function placeDecoration(x,z) {
  if (selected === null || !islandView.onLand(x,z)) return;
  const item = { index: selected, ...islandView.itemAt(x,z) };
  state.shells -= decorations[selected][2];
  state.placed.push(item);
  state.journal.unshift({ day: dayKey(), text: '放置了' + decorationDetails(item.index)[0] });
  renderDecoration(item);
  selected = null;
  update();
}

let gesture = null;
map.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || gesture) return;
  const point = mapCoordinates(event);
  const item = buildMode && selected === null ? islandView.hitDecoration(...point) : null;
  gesture = { id:event.pointerId, x:event.clientX, y:event.clientY, moved:false, item };
  if (item) {
    const [x,z] = islandView.groundAt(...point);
    const [itemX,itemZ] = islandView.itemWorld(item);
    gesture.offsetX = itemX - x;
    gesture.offsetZ = itemZ - z;
  }
  map.setPointerCapture(event.pointerId);
});

map.addEventListener('pointermove', (event) => {
  if (!gesture || event.pointerId !== gesture.id) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.moved && Math.hypot(dx,dy) < 4) return;
  gesture.moved = true;
  gesture.x = event.clientX;
  gesture.y = event.clientY;
  scene.classList.add('rotating');
  if (gesture.item) {
    const [pointerX,pointerZ] = mapPoint(event);
    const x = pointerX + gesture.offsetX;
    const z = pointerZ + gesture.offsetZ;
    if (islandView.onLand(x,z)) {
      Object.assign(gesture.item,islandView.itemAt(x,z));
      islandView.invalidate();
    }
  } else {
    islandView.rotate(dx,dy);
  }
});

function endGesture(event) {
  if (!gesture || event.pointerId !== gesture.id) return;
  const { moved, item } = gesture;
  gesture = null;
  scene.classList.remove('rotating');
  if (moved && item) save();
  if (event.type !== 'pointerup') return;
  if (item) selectDecoration(item);
  else if (!moved) {
    selectDecoration(null);
    placeDecoration(...mapPoint(event));
  }
}

map.addEventListener('pointerup',endGesture);
map.addEventListener('pointercancel',endGesture);
map.addEventListener('lostpointercapture',endGesture);
map.addEventListener('wheel', (event) => {
  if (event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? map.clientHeight : 1);
  const bounds = map.getBoundingClientRect();
  islandView.zoomBy(delta, event.clientX - bounds.left, event.clientY - bounds.top);
}, { passive: false });
map.addEventListener('keydown',(event) => {
  const directions = { ArrowLeft:[-16,0], ArrowRight:[16,0], ArrowUp:[0,-12], ArrowDown:[0,12] };
  if (event.key === 'Delete' && selectedDecoration) {
    event.preventDefault();
    discardDecoration(selectedDecoration);
  } else if (directions[event.key]) {
    event.preventDefault();
    islandView.rotate(...directions[event.key]);
  } else if (event.key === 'Enter' && selected !== null) {
    event.preventDefault();
    placeDecoration(0,0);
  } else if (event.key === '+' || event.key === '-' || event.key === '0') {
    event.preventDefault();
    if (event.key === '0') {
      islandView.resetZoom();
    } else {
      islandView.zoomBy(event.key === '+' ? -100 : 100);
    }
  }
});

mode.addEventListener('click', () => {
  buildMode = !buildMode;
  selected = null;
  selectDecoration(null);
  mode.setAttribute('aria-pressed', String(buildMode));
  mode.textContent = buildMode ? '建造模式' : '浏览模式';
  refreshShop();
});

byId('confirm-island-reset').addEventListener('click', () => {
  const decorationsCost = state.placed.reduce((sum, item) => sum + (item.initialRock ? 0 : decorations[item.index][2]), 0);
  const upgradesCost = buildingUpgradeRefund(state.levels);
  state.shells += decorationsCost + upgradesCost;
  state.placed = [];
  state.levels = initialLevels();
  selected = null;
  selectDecoration(null);
  placedControls.replaceChildren();
  state.placed.forEach(renderDecoration);
  update();
  resetDialog.close();
});

document.addEventListener('keydown', (event) => {
  if (!owner) return;
  if (event.code === 'Space' && !event.repeat && !event.target.closest('button, input, textarea, select, summary, [contenteditable], .catalog-scroll, dialog')) {
    event.preventDefault();
    toggleTimer();
  }
});

void openCloudSave();
