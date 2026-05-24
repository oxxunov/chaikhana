// ═══════════════════════════════════════════════════════════════
//  ЧАЙХАНА — DB клиент (замена Supabase)
//  Чистые fetch запросы к своему бэкенду + polling вместо realtime
//
//  Подключи вместо supabase.js:
//  <script src="db.js"></script>
// ═══════════════════════════════════════════════════════════════

// ── НАСТРОЙКА — укажи адрес своего бэкенда ───────────────────
const API_BASE = 'http://158.160.141.52:3000';

// ═══════════════════════════════════════════════════════════════
//  Базовый fetch с обработкой ошибок
// ═══════════════════════════════════════════════════════════════
async function apiFetch(path, options = {}) {
  const url = API_BASE + path;
  const res  = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

// ═══════════════════════════════════════════════════════════════
//  МЕНЮ API
// ═══════════════════════════════════════════════════════════════
const menuAPI = {
  // Получить всё меню (для admin)
  getAll: () => apiFetch('/api/menu'),

  // Получить доступные позиции (для гостей и официантов)
  getAvailable: () => apiFetch('/api/menu/available'),

  // Добавить позицию
  create: (data) => apiFetch('/api/menu', {
    method: 'POST',
    body: JSON.stringify(data),
  }),

  // Обновить позицию
  update: (id, data) => apiFetch(`/api/menu/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),

  // Удалить позицию
  delete: (id) => apiFetch(`/api/menu/${id}`, { method: 'DELETE' }),
};

// ═══════════════════════════════════════════════════════════════
//  ЗАКАЗЫ API
// ═══════════════════════════════════════════════════════════════
const ordersAPI = {
  // Получить все заказы
  getAll: () => apiFetch('/api/orders'),

  // Получить последние 100 (для admin)
  getRecent: () => apiFetch('/api/orders/recent'),

  // Создать заказ
  create: (data) => apiFetch('/api/orders', {
    method: 'POST',
    body: JSON.stringify(data),
  }),

  // Обновить заказ (статус, kitchen_status и т.д.)
  update: (id, data) => apiFetch(`/api/orders/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),

  // Удалить заказ
  delete: (id) => apiFetch(`/api/orders/${id}`, { method: 'DELETE' }),
};

// ═══════════════════════════════════════════════════════════════
//  ПЕРСОНАЛ API
// ═══════════════════════════════════════════════════════════════
const staffAPI = {
  login: (username, password) => apiFetch('/api/staff/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  }),
};

// ═══════════════════════════════════════════════════════════════
//  POLLING — замена Supabase Realtime
//
//  Использование:
//
//    const poller = createPoller({
//      onUpdate: (changedOrders) => { /* обработать изменения */ },
//      onError:  (err) => { console.warn(err); },
//      interval: 3000,   // мс (по умолчанию 3 сек)
//    });
//    poller.start();
//    poller.stop();
// ═══════════════════════════════════════════════════════════════
function createPoller({ onUpdate, onError, interval = 3000 } = {}) {
  let timer       = null;
  let lastSeen    = null;   // ISO timestamp — время последнего опроса
  let running     = false;

  async function tick() {
    if (!running) return;
    try {
      const param = lastSeen ? `?since=${encodeURIComponent(lastSeen)}` : '';
      const data  = await apiFetch(`/api/orders/poll${param}`);

      // Обновляем метку времени сервера (не клиентского — они могут расходиться)
      lastSeen = data.serverTime;

      if (data.orders && data.orders.length > 0 && typeof onUpdate === 'function') {
        onUpdate(data.orders);
      }
    } catch (err) {
      if (typeof onError === 'function') onError(err);
    }
    if (running) timer = setTimeout(tick, interval);
  }

  return {
    start() {
      if (running) return;
      running = true;
      lastSeen = null; // первый запрос — загрузить всё
      tick();
    },
    stop() {
      running = false;
      clearTimeout(timer);
    },
    // Сбросить метку — следующий опрос вернёт все заказы заново
    reset() {
      lastSeen = null;
    },
  };
}
