// ============================================================
//  ЧАЙХАНА — Kitchen Display System (KDS)
//  kitchen.js
//  Работает совместно с kitchen.html, НЕ трогает waiter/admin
// ============================================================

// ── DB CLIENT (db.js подключён в kitchen.html) ─────────────────


// ── STATION → CATEGORY MAP ────────────────────────────────────
// Определяет какие категории меню показывает каждый цех
const STATION_CATEGORIES = {
  kitchen_main:                    null,   // null = показывать всё
  mangal:                          ['grill'],
  plov:                            ['main_courses', 'first_courses', 'breakfast'],
  salads_desserts_drinks_lepyoshka:['salads', 'desserts', 'tea', 'coffee', 'lemonades', 'breakfast'],
  shawarma_sauces:                 ['shawarma', 'sauces'],
};

const STATION_LABELS = {
  kitchen_main:                    'Главная кухня',
  mangal:                          'Мангал',
  plov:                            'Плов',
  salads_desserts_drinks_lepyoshka:'Салаты / Десерты / Напитки',
  shawarma_sauces:                 'Шаурма / Соусы',
};

const STATUS_LABELS = {
  new:       'Новый',
  cooking:   'Готовится',
  ready:     'Готово',
  completed: 'Выдано',
};

// ── STATE ─────────────────────────────────────────────────────
let kitchenUser = null;   // { username, station }
let ordersMap   = {};     // id → order object
let menuMap     = {};     // id → menu item (for category lookup)
let filterTab   = 'active'; // 'active' | 'new' | 'cooking' | 'ready' | 'completed'
let timersInterval = null;
let soundEnabled = true;
let audioCtx     = null;

// ── INIT ──────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Try auto-login from main site (guest page staff button)
  const pendingLogin = sessionStorage.getItem('kds_pending_login');
  const pendingPass  = sessionStorage.getItem('kds_pending_pass');
  if (pendingLogin && pendingPass) {
    sessionStorage.removeItem('kds_pending_login');
    sessionStorage.removeItem('kds_pending_pass');
    document.getElementById('kdsUsername').value = pendingLogin;
    document.getElementById('kdsPassword').value = pendingPass;
    kdsLogin();
    return;
  }

  // Try restore session
  const saved = localStorage.getItem('kitchen_session');
  if (saved) {
    try {
      kitchenUser = JSON.parse(saved);
      showDashboard();
      return;
    } catch(e) {
      localStorage.removeItem('kitchen_session');
    }
  }
  showLogin();
});

// ── LOGIN ─────────────────────────────────────────────────────
function showLogin() {
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('dashboard').classList.remove('visible');
}

// Локальные аккаунты кухни — без запроса к Supabase
const KITCHEN_USERS = [
  { username: 'ohunov1', password: 'Sh93a93', station: 'kitchen_main' },
  { username: 'ohunov2', password: 'Sh93a93', station: 'kitchen_main' },
  { username: 'ohunov3', password: 'Sh93a93', station: 'kitchen_main' },
  { username: 'ohunov4', password: 'Sh93a93', station: 'kitchen_main' },
  { username: 'ohunov5', password: 'Sh93a93', station: 'kitchen_main' },
  { username: 'ohunov6', password: 'Sh93a93', station: 'kitchen_main' },
];

function kdsLogin() {
  const username = document.getElementById('kdsUsername').value.trim();
  const password = document.getElementById('kdsPassword').value;
  const btn      = document.getElementById('kdsLoginBtn');
  const errEl    = document.getElementById('kdsErr');

  errEl.classList.remove('show');

  if (!username || !password) {
    showLoginErr('Введите логин и пароль');
    return;
  }

  const user = KITCHEN_USERS.find(u => u.username === username && u.password === password);
  if (!user) {
    showLoginErr('Неверный логин или пароль');
    return;
  }

  // Мгновенный отклик — показываем загрузку на кнопке
  btn.textContent = '⏳ Вход…';
  btn.disabled = true;

  kitchenUser = { username: user.username, station: user.station };
  localStorage.setItem('kitchen_session', JSON.stringify(kitchenUser));
  showDashboard().finally(() => {
    btn.textContent = 'Войти';
    btn.disabled = false;
  });
}

function showLoginErr(msg) {
  const el = document.getElementById('kdsErr');
  el.textContent = msg;
  el.classList.add('show');
}

function kdsLogout() {
  localStorage.removeItem('kitchen_session');
clearInterval(timersInterval);
  ordersMap = {};
  kitchenUser = null;
  document.getElementById('dashboard').classList.remove('visible');
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('kdsUsername').value = '';
  document.getElementById('kdsPassword').value = '';
}

// ── DASHBOARD ─────────────────────────────────────────────────
async function showDashboard() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('dashboard').classList.add('visible');

  // Fill header
  document.getElementById('kdsStationBadge').textContent =
    STATION_LABELS[kitchenUser.station] || kitchenUser.station;
  document.getElementById('kdsUsername2').textContent = kitchenUser.username;

  startClock();

  // Показываем интерфейс сразу с индикатором загрузки
  showLoadingState();

  // Грузим ТОЛЬКО заказы — меню убрано полностью (названия блюд есть в заказе)
  await loadOrders();
  render();
  connectRealtime();
  timersInterval = setInterval(() => updateTimers(), 15000);
}

function showLoadingState() {
  const empty = document.getElementById('kdsEmpty');
  const grid  = document.getElementById('kdsGrid');
  grid.innerHTML = '';
  empty.style.display = 'flex';
  empty.innerHTML = '<div class="kds-empty-icon">⏳</div><div class="kds-empty-text">Загрузка заказов…</div>';
}

function startClock() {
  function tick() {
    const now = new Date();
    const el  = document.getElementById('kdsClock');
    if (el) el.textContent = now.toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
  }
  tick();
  setInterval(tick, 1000);
}

// ── LOAD DATA ─────────────────────────────────────────────────
// Меню не загружаем — названия блюд приходят прямо в заказе (поле name)
async function loadMenuMap() {
  // Отключено: запрос к menu таблице вызывал зависание при входе
  menuMap = {};
}

async function loadOrders() {
  try {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000));
    const data = await Promise.race([ordersAPI.getAll(), timeout]);
    ordersMap = {};
    if (data) data.forEach(o => { ordersMap[o.id] = o; });
  } catch(err) {
    console.error('KDS: loadOrders error', err);
    kdsToast('Ошибка загрузки заказов', 'err');
  }
}

// ── STATION FILTER ────────────────────────────────────────────
// Returns only items from this order that belong to our station
function filterItemsForStation(items) {
  // Всегда показываем все блюда — кухня видит весь заказ
  return items;
}

function orderIsRelevant(order) {
  // completed orders never shown (unless tab filter)
  if (order.kitchen_status === 'completed') return false;
  const items = getOrderItems(order);
  const mine  = filterItemsForStation(items);
  return mine.length > 0;
}

function getOrderItems(order) {
  if (!order.items) return [];
  if (typeof order.items === 'string') {
    try { return JSON.parse(order.items); } catch(e) { return []; }
  }
  return Array.isArray(order.items) ? order.items : [];
}

// ── RENDER ────────────────────────────────────────────────────
function render() {
  const grid    = document.getElementById('kdsGrid');
  const empty   = document.getElementById('kdsEmpty');
  const stats   = document.getElementById('kdsStats');

  // Filter orders for current station & tab
  const all    = Object.values(ordersMap);
  const active = all.filter(o => o.kitchen_status !== 'completed' && orderIsRelevant(o));
  const byStatus = (s) => active.filter(o => o.kitchen_status === s);

  // Update stats
  document.getElementById('statNew').textContent      = byStatus('new').length;
  document.getElementById('statCooking').textContent  = byStatus('cooking').length;
  document.getElementById('statReady').textContent    = byStatus('ready').length;

  // Tab filter
  let toShow;
  if (filterTab === 'active') {
    toShow = active.sort((a,b) => {
      const order = { new:0, cooking:1, ready:2 };
      const sa = order[a.kitchen_status] ?? 3;
      const sb = order[b.kitchen_status] ?? 3;
      if (sa !== sb) return sa - sb;
      return new Date(a.created_at) - new Date(b.created_at);
    });
  } else {
    toShow = all
      .filter(o => o.kitchen_status === filterTab && orderIsRelevant(o))
      .sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
  }

  if (toShow.length === 0) {
    grid.innerHTML  = '';
    empty.innerHTML = '<div class="kds-empty-icon">🍽️</div><div class="kds-empty-text">Нет активных заказов</div>';
    empty.style.display = 'flex';
    return;
  }
  empty.style.display = 'none';

  // Diff render — only update changed cards
  const existingIds = new Set([...grid.querySelectorAll('.kds-card')].map(el => el.dataset.id));
  const newIds      = new Set(toShow.map(o => String(o.id)));

  // Remove cards no longer visible
  existingIds.forEach(id => {
    if (!newIds.has(id)) {
      const el = grid.querySelector(`[data-id="${id}"]`);
      if (el) el.remove();
    }
  });

  // Add/update cards
  toShow.forEach((order, idx) => {
    const existing = grid.querySelector(`[data-id="${order.id}"]`);
    const html     = buildCardHTML(order);
    if (!existing) {
      const div = document.createElement('div');
      div.innerHTML = html;
      const card = div.firstElementChild;
      // Insert at correct position
      const cards = [...grid.querySelectorAll('.kds-card')];
      if (cards[idx]) {
        grid.insertBefore(card, cards[idx]);
      } else {
        grid.appendChild(card);
      }
    } else {
      // Only update status-sensitive parts if status changed
      const newStatus = order.kitchen_status;
      if (existing.dataset.status !== newStatus) {
        const div = document.createElement('div');
        div.innerHTML = html;
        grid.replaceChild(div.firstElementChild, existing);
      }
    }
  });
}

function buildCardHTML(order) {
  const items  = getOrderItems(order);
  const mine   = filterItemsForStation(items);
  const status = order.kitchen_status || 'new';
  const age    = getAge(order.created_at);
  const ageStr = formatAge(age);
  const ageClass = age > 1200 ? 'alert' : age > 600 ? 'warn' : '';

  const itemsHTML = mine.map(item => {
    const name  = item.name || menuMap[item.id]?.name || menuMap[item.menu_id]?.name || '—';
    const qty   = item.qty || item.quantity || 1;
    const cat   = item.category || menuMap[item.id]?.category || menuMap[item.menu_id]?.category || '';
    return `<div class="kds-item">
      <span class="kds-item-name">${escHtml(name)}</span>
      ${cat ? `<span class="kds-item-station">${escHtml(cat)}</span>` : ''}
      <span class="kds-item-qty">×${qty}</span>
    </div>`;
  }).join('');

  // Buttons logic
  let btns = '';
  if (status === 'new') {
    btns = `<button class="kds-btn kds-btn-cooking" onclick="changeStatus(${order.id},'cooking')">🍳 Готовится</button>
            <button class="kds-btn kds-btn-ready"   onclick="changeStatus(${order.id},'ready')">✅ Готово</button>`;
  } else if (status === 'cooking') {
    btns = `<button class="kds-btn kds-btn-ready" onclick="changeStatus(${order.id},'ready')">✅ Готово</button>
            <button class="kds-btn kds-btn-done"  onclick="changeStatus(${order.id},'completed')">✔ Выдано</button>`;
  } else if (status === 'ready') {
    btns = `<button class="kds-btn kds-btn-done" onclick="changeStatus(${order.id},'completed')">✔ Выдано</button>`;
  }

  const waiter = order.waiter_name || order.waiter_login || '—';

  return `<div class="kds-card" data-id="${order.id}" data-status="${status}">
    <div class="kds-card-head">
      <div class="kds-order-meta">
        <div class="kds-order-id">#${order.id}</div>
        <div class="kds-order-table">Стол <span>${order.table_number || '?'}</span></div>
      </div>
      <div class="kds-status-badge">${STATUS_LABELS[status] || status}</div>
    </div>
    <div class="kds-waiter">Официант: <b>${escHtml(waiter)}</b></div>
    <div class="kds-time-row">
      <span>🕐</span>
      <span class="kds-timer ${ageClass}" data-created="${order.created_at}">${ageStr}</span>
    </div>
    <div class="kds-items">${itemsHTML}</div>
    ${btns ? `<div class="kds-actions">${btns}</div>` : ''}
  </div>`;
}

function getAge(createdAt) {
  return Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000);
}

function formatAge(secs) {
  if (secs < 60)   return `${secs}с`;
  if (secs < 3600) return `${Math.floor(secs/60)}м`;
  return `${Math.floor(secs/3600)}ч ${Math.floor((secs%3600)/60)}м`;
}

function updateTimers() {
  document.querySelectorAll('.kds-timer[data-created]').forEach(el => {
    const age = getAge(el.dataset.created);
    el.textContent = formatAge(age);
    el.className = 'kds-timer' + (age > 1200 ? ' alert' : age > 600 ? ' warn' : '');
  });
}

// ── STATUS CHANGE ─────────────────────────────────────────────
async function changeStatus(orderId, newStatus) {
  const allBtns = document.querySelectorAll(`[data-id="${orderId}"] .kds-btn`);

  // Сразу обновляем UI — не ждём Supabase
  if (ordersMap[orderId]) {
    ordersMap[orderId].kitchen_status = newStatus;
  }
  if (newStatus === 'completed') {
    delete ordersMap[orderId];
  }
  render();

  const labels = { cooking:'🍳 Заказ готовится', ready:'✅ Заказ готов!', completed:'✔ Выдано' };
  kdsToast(labels[newStatus] || newStatus, newStatus === 'ready' ? 'ok' : 'info');
  if (newStatus === 'ready')   playKdsSound('ready');
  if (newStatus === 'cooking') playKdsSound('cooking');

  // Отправляем в бэкенд в фоне — с таймаутом 8 сек
  try {
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), 8000)
    );
    await Promise.race([
      ordersAPI.update(orderId, { kitchen_status: newStatus }),
      timeoutPromise,
    ]);
  } catch(err) {
    console.error('KDS changeStatus error:', err);
    kdsToast('Ошибка сохранения — проверьте интернет', 'err');
  }
}

// ── POLLING (замена Realtime) ────────────────────────────────
let _kdsPoller = null;

function connectRealtime() {
  const dot = document.getElementById('kdsLiveDot');
  if (_kdsPoller) { _kdsPoller.stop(); _kdsPoller = null; }

  _kdsPoller = createPoller({
    interval: 3000,
    onUpdate(changedOrders) {
      if (dot) dot.className = 'kds-live-dot on';
      for (const newRow of changedOrders) {
        const prev = ordersMap[newRow.id];
        if (!prev) {
          // Новый заказ
          const items = getOrderItems(newRow);
          const mine  = filterItemsForStation(items);
          if (mine.length === 0) continue;
          ordersMap[newRow.id] = newRow;
          render();
          kdsToast(`🔔 Новый заказ #${newRow.id} · Стол ${newRow.table_number}`, 'info');
          playKdsSound('new');
          setTimeout(() => {
            const card = document.querySelector(`[data-id="${newRow.id}"]`);
            if (card) { card.classList.add('flash'); card.addEventListener('animationend', () => card.classList.remove('flash'), { once: true }); }
          }, 80);
        } else {
          // Обновление
          ordersMap[newRow.id] = newRow;
          if (newRow.kitchen_status === 'completed') delete ordersMap[newRow.id];
          render();
          if (newRow.kitchen_status === 'ready' && prev?.kitchen_status !== 'ready') {
            setTimeout(() => {
              const card = document.querySelector(`[data-id="${newRow.id}"]`);
              if (card) { card.classList.add('pulse'); card.addEventListener('animationend', () => card.classList.remove('pulse'), { once: true }); }
            }, 80);
          }
        }
      }
    },
    onError(err) {
      console.warn('KDS polling error:', err);
      if (dot) { dot.className = 'kds-live-dot err'; setTimeout(() => { dot.className = 'kds-live-dot'; }, 3000); }
    },
  });

  _kdsPoller.start();
  if (dot) dot.className = 'kds-live-dot on';
}

// Polling обновляет заказы каждые 3 сек — отдельный setInterval не нужен

// handleRealtimeEvent — больше не используется, логика перенесена в polling

// ── TABS ──────────────────────────────────────────────────────
function setTab(tab) {
  filterTab = tab;
  document.querySelectorAll('.kds-tab').forEach(el => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  render();
}

// ── SOUND ─────────────────────────────────────────────────────
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

function playKdsSound(type) {
  if (!soundEnabled) return;
  try {
    const ctx  = getAudioCtx();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);

    const patterns = {
      new:     [{ f:880, t:.08 },{ f:1100, t:.08 },{ f:1320, t:.12 }],
      ready:   [{ f:660, t:.1  },{ f:880, t:.1   },{ f:1100, t:.15 },{ f:880, t:.1 }],
      cooking: [{ f:440, t:.06 },{ f:550, t:.06  }],
    };

    let time = ctx.currentTime;
    (patterns[type] || patterns.new).forEach(({ f, t }) => {
      const osc = ctx.createOscillator();
      osc.connect(gain);
      osc.frequency.value = f;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.25, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + t);
      osc.start(time);
      osc.stop(time + t + .01);
      time += t + .02;
    });
  } catch(e) { /* audio blocked, ignore */ }
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  const btn = document.getElementById('kdsSoundBtn');
  if (btn) btn.textContent = soundEnabled ? '🔔 Звук' : '🔕 Звук';
  kdsToast(soundEnabled ? 'Звук включён' : 'Звук выключен', 'info');
}

// ── TOAST ─────────────────────────────────────────────────────
function kdsToast(msg, type = 'info', duration = 4000) {
  const icons = { info:'🔔', ok:'✅', warn:'⚠️', err:'❌' };
  const cont  = document.getElementById('kdsToastContainer');
  const el    = document.createElement('div');
  el.className = `kds-toast ${type}`;
  el.innerHTML = `<span class="kds-toast-icon">${icons[type] || '•'}</span><span>${escHtml(msg)}</span>`;
  cont.appendChild(el);
  setTimeout(() => {
    el.classList.add('fade-out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, duration);
}

// ── REFRESH ───────────────────────────────────────────────────
async function refreshOrders() {
  await loadOrders();
  render();
  kdsToast('Заказы обновлены', 'info', 2000);
}

// ── UTILS ─────────────────────────────────────────────────────
function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── KEYBOARD SHORTCUTS ────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (!kitchenUser) return;
  if (e.key === 'r' || e.key === 'R') refreshOrders();
  if (e.key === 'm' || e.key === 'M') toggleSound();
});
