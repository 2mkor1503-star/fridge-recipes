'use strict';

/* ============ Вспомогательное ============ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; }
  catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* хранилище недоступно */ }
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/* ============ Данные ============ */
const BASIC_SET = new Set(BASICS.map(norm));

// Рецепты могут хранить ингредиенты списком ['яйца', ...] или объектом { 'яйца': '3 шт' }.
RECIPES.forEach(r => {
  if (Array.isArray(r.ingredients)) {
    r.items = r.ingredients.slice();
    r.amounts = {};
  } else {
    r.items = Object.keys(r.ingredients);
    r.amounts = r.ingredients;
  }
  r.need = r.items.filter(i => !BASIC_SET.has(norm(i)));
  r.search = norm(r.name + ' ' + r.type + ' ' + r.items.join(' '));
});

// Все «настоящие» ингредиенты из базы рецептов (без соли, воды и т.п.)
const ALL_INGREDIENTS = [...new Set(RECIPES.flatMap(r => r.need))].sort((a, b) => a.localeCompare(b, 'ru'));
const CANON = new Map(ALL_INGREDIENTS.map(i => [norm(i), i]));

// Словарь для поиска: каждое название и синоним → продукт из базы
const ALIASES = []; // [{ key, canon, alias }]
ALL_INGREDIENTS.forEach(i => ALIASES.push({ key: norm(i), canon: i, alias: null }));
Object.entries(typeof SYNONYMS === 'object' ? SYNONYMS : {}).forEach(([canon, list]) => {
  const c = CANON.get(norm(canon)) || (BASIC_SET.has(norm(canon)) ? canon : null);
  if (!c) return;
  list.forEach(a => ALIASES.push({ key: norm(a), canon: c, alias: a }));
});

// Что ввёл человек → продукт(ы) из базы
function resolve(text) {
  const n = norm(text);
  if (!n) return [];
  if (CANON.has(n)) return [CANON.get(n)];
  return [...new Set(ALIASES.filter(a => a.key === n).map(a => a.canon))];
}

const QUICK = ['картофель', 'лук', 'морковь', 'яйца', 'молоко', 'курица', 'сыр', 'помидоры',
  'макароны', 'рис', 'гречка', 'колбаса', 'огурцы', 'сметана', 'хлеб', 'мука', 'фарш', 'капуста'];

const state = {
  fridge: load('fridge', []),   // ['картофель', ...]
  fav: load('fav', []),         // [id рецепта]
  shop: load('shop', []),       // [{name, done}]
  tab: 'fridge',
  openId: null
};

let fridgeSet = new Set();
function syncFridgeSet() { fridgeSet = new Set(state.fridge.map(norm)); }
syncFridgeSet();
const inFridge = name => fridgeSet.has(norm(name));

/* ============ Алгоритм подбора ============ */
// Для рецепта считаем, сколько нужных ингредиентов уже есть.
// score = доля имеющихся (0..1). Базовые продукты (соль, вода…) не учитываются.
function evaluate(recipe) {
  const have = recipe.need.filter(inFridge);
  const missing = recipe.need.filter(i => !inFridge(i));
  return { need: recipe.need, have, missing, score: recipe.need.length ? have.length / recipe.need.length : 0 };
}

function compareResults(a, b) {
  return b.e.score - a.e.score                  // сначала где больше совпадений
    || a.e.missing.length - b.e.missing.length  // потом где меньше докупать
    || a.r.time - b.r.time;                     // потом что быстрее готовится
}

function getFilters() {
  return {
    type: $('#f-type').value,
    maxTime: Number($('#f-time').value),
    onlyReady: $('#f-ready').checked,
    query: norm($('#f-search').value)
  };
}

function getMatches(f = getFilters()) {
  const words = f.query ? f.query.split(' ') : [];
  const hasFridge = state.fridge.length > 0;
  return RECIPES
    .filter(r => f.type === 'все' || r.type === f.type)
    .filter(r => !f.maxTime || r.time <= f.maxTime)
    .filter(r => words.every(w => r.search.includes(w)))
    .map(r => ({ r, e: evaluate(r) }))
    // Без поиска показываем только то, для чего есть хоть что-то; с поиском — всё найденное
    .filter(x => !hasFridge || words.length || x.e.have.length > 0)
    .filter(x => !f.onlyReady || x.e.missing.length === 0)
    .sort(hasFridge ? compareResults : (a, b) => a.r.time - b.r.time);
}

/* ============ Отрисовка ============ */
function renderCard({ r, e }) {
  const pct = Math.round(e.score * 100);
  let status, miss = '';
  if (!state.fridge.length) {
    status = `${e.need.length} ${plural(e.need.length, 'продукт', 'продукта', 'продуктов')}`;
  } else {
    status = e.missing.length === 0 ? '<b class="ok">Всё есть!</b>' : `Есть ${e.have.length} из ${e.need.length}`;
    if (e.missing.length) {
      miss = `<div class="miss">Не хватает: ${esc(e.missing.join(', '))}</div>`;
    }
  }
  return `<article class="card" data-open="${r.id}" tabindex="0" role="button" aria-label="${esc(r.name)}">
    <div class="card-top"><h3>${esc(r.name)}</h3>${state.fav.includes(r.id) ? '<span class="star" aria-label="В избранном">★</span>' : ''}</div>
    <div class="meta">${esc(cap(r.type))} · ${r.time} мин${r.servings ? ` · ${r.servings} порц.` : ''}</div>
    ${state.fridge.length ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
    <div class="match">${status}</div>${miss}
  </article>`;
}

function renderFridge() {
  const list = $('#fridge-list');
  list.innerHTML = state.fridge.length
    ? state.fridge.map(i => {
        const unknown = !CANON.has(norm(i));
        return `<button class="chip chip-on${unknown ? ' chip-unknown' : ''}" data-remove="${esc(i)}" title="${unknown ? 'Рецептов с этим продуктом пока нет. ' : ''}Нажми, чтобы убрать">${esc(i)} ✕</button>`;
      }).join('')
    : '<div class="empty">Пока пусто. Добавь продукты выше или нажми на готовые варианты ниже.</div>';
  $('#fridge-count').textContent = state.fridge.length ? `(${state.fridge.length})` : '';
  $('#fridge-clear').hidden = state.fridge.length === 0;

  $('#quick-list').innerHTML = QUICK.filter(i => !inFridge(i))
    .map(i => `<button class="chip" data-add="${esc(i)}">+ ${esc(i)}</button>`).join('')
    || '<div class="empty">Все быстрые продукты уже добавлены.</div>';

  const n = state.fridge.length ? getMatches({ type: 'все', maxTime: 0, onlyReady: false, query: '' }).length : 0;
  $('#go-recipes').textContent = state.fridge.length ? `Показать рецепты (${n})` : 'Смотреть все рецепты';
}

function renderRecipes() {
  const box = $('#recipe-list');
  const info = $('#recipes-info');
  const f = getFilters();
  const items = getMatches(f);
  const found = `Найдено ${items.length} ${plural(items.length, 'блюдо', 'блюда', 'блюд')}`;
  if (!state.fridge.length) {
    info.textContent = items.length
      ? `Холодильник пуст, поэтому показываю все рецепты (${items.length}). Добавь продукты — и сверху окажется то, что можно приготовить.`
      : 'Ничего не нашлось. Попробуй другое слово или фильтры.';
  } else if (!items.length) {
    info.textContent = f.query
      ? 'По такому запросу ничего нет. Попробуй другое слово.'
      : 'Ничего не нашлось. Попробуй добавить продукты или сменить фильтры.';
  } else {
    info.textContent = f.query
      ? `${found} по запросу «${$('#f-search').value.trim()}».`
      : `${found}. Сверху те, для которых уже есть больше всего ингредиентов.`;
  }
  box.innerHTML = items.map(renderCard).join('');
}

function renderFav() {
  const box = $('#fav-list');
  const items = RECIPES.filter(r => state.fav.includes(r.id)).map(r => ({ r, e: evaluate(r) })).sort(compareResults);
  box.innerHTML = items.length
    ? items.map(renderCard).join('')
    : '<div class="empty">Здесь появятся рецепты, которые ты отметишь звёздочкой.</div>';
}

function renderShop() {
  const box = $('#shop-list');
  box.innerHTML = state.shop.length
    ? state.shop.map((it, i) => `<li class="${it.done ? 'done' : ''}">
        <input type="checkbox" id="sh${i}" data-shop-toggle="${i}" ${it.done ? 'checked' : ''}>
        <label for="sh${i}">${esc(it.name)}</label>
        <button data-shop-del="${i}" aria-label="Удалить ${esc(it.name)}">✕</button>
      </li>`).join('')
    : '<li class="empty" style="background:none;border:0">Список пуст.</li>';
  const left = state.shop.filter(i => !i.done).length;
  const badge = $('#shop-badge');
  badge.hidden = left === 0;
  badge.textContent = left;
  $('#shop-done').hidden = !state.shop.some(i => i.done);
}

function renderAll() {
  renderFridge();
  renderRecipes();
  renderFav();
  renderShop();
}

function persist() {
  syncFridgeSet();
  save('fridge', state.fridge);
  save('fav', state.fav);
  save('shop', state.shop);
}

/* ============ Вкладки ============ */
function showTab(name) {
  state.tab = name;
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  $$('#tabs button').forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  renderAll();
  window.scrollTo({ top: 0 });
}

/* ============ Холодильник ============ */
function addToFridge(text) {
  const raw = String(text).trim();
  if (!raw) return false;
  const found = resolve(raw);
  if (found.length > 1) {
    // «мясо» → говядина или свинина: пусть человек выберет сам
    showSuggest(found.map(canon => ({ canon, alias: raw })));
    toast('Уточни, что именно: выбери из списка');
    return false;
  }
  const name = found[0] || raw.toLowerCase();
  if (inFridge(name)) { toast(`«${name}» уже в холодильнике`); return false; }
  state.fridge.push(name);
  persist();
  renderAll();
  if (!found.length) toast(`Добавлено «${name}», но рецептов с ним пока нет`);
  else if (norm(name) !== norm(raw)) toast(`Добавлено как «${name}»`);
  return true;
}

function removeFromFridge(name) {
  const idx = state.fridge.findIndex(i => norm(i) === norm(name));
  if (idx < 0) return;
  const [removed] = state.fridge.splice(idx, 1);
  persist();
  renderAll();
  toast(`Убрано: ${removed}`, 'Вернуть', () => {
    if (!inFridge(removed)) state.fridge.splice(Math.min(idx, state.fridge.length), 0, removed);
    persist();
    renderAll();
  });
}

function clearFridge() {
  if (!state.fridge.length) return;
  const backup = state.fridge.slice();
  state.fridge = [];
  persist();
  renderAll();
  toast(`Холодильник очищен (${backup.length})`, 'Вернуть', () => {
    state.fridge = backup;
    persist();
    renderAll();
  });
}

// Подсказки при вводе
let suggestIndex = -1;
function showSuggest(entries) {
  const box = $('#suggest');
  suggestIndex = entries.length ? 0 : -1;
  box.innerHTML = entries.length
    ? entries.map((x, k) => `<li role="option" data-add="${esc(x.canon)}" class="${k === 0 ? 'sel' : ''}">${esc(x.canon)}${x.alias ? ` <span class="muted">— ${esc(x.alias)}</span>` : ''}</li>`).join('')
    : '<li class="none">В базе такого нет. Нажми «Добавить», чтобы всё равно положить в холодильник.</li>';
  box.hidden = false;
  $('#add-input').setAttribute('aria-expanded', 'true');
}

function hideSuggest() {
  const box = $('#suggest');
  box.hidden = true;
  box.innerHTML = '';
  suggestIndex = -1;
  $('#add-input').setAttribute('aria-expanded', 'false');
}

function updateSuggest() {
  const q = norm($('#add-input').value);
  if (!q) return hideSuggest();
  const best = new Map(); // canon → { canon, alias, rank }
  ALIASES.forEach(a => {
    if (inFridge(a.canon) || BASIC_SET.has(norm(a.canon))) return;
    const pos = a.key.indexOf(q);
    if (pos < 0) return;
    // Выше: совпадение с начала слова, затем прямое название, а не синоним
    const rank = (pos === 0 ? 0 : a.key[pos - 1] === ' ' ? 1 : 2) * 2 + (a.alias ? 1 : 0);
    const prev = best.get(a.canon);
    if (!prev || rank < prev.rank) best.set(a.canon, { canon: a.canon, alias: a.alias, rank });
  });
  const found = [...best.values()]
    .sort((a, b) => a.rank - b.rank || a.canon.localeCompare(b.canon, 'ru'))
    .slice(0, 7);
  showSuggest(found);
}

/* ============ Окно рецепта ============ */
let lastFocus = null;

function openRecipe(id, fromHistory = false) {
  const r = RECIPES.find(x => x.id === Number(id));
  if (!r) return;
  const wasOpen = state.openId != null;
  if (!wasOpen) lastFocus = document.activeElement;
  state.openId = r.id;
  $('#m-title').textContent = r.name;
  $('#m-meta').textContent = `${cap(r.type)} · ${r.time} мин${r.servings ? ` · на ${r.servings} ${plural(r.servings, 'порцию', 'порции', 'порций')}` : ''}`;
  $('#m-ingr').innerHTML = r.items.map(i => {
    const cls = BASIC_SET.has(norm(i)) ? 'basic' : inFridge(i) ? 'have' : 'lack';
    const amount = r.amounts[i] ? `<span class="amount">${esc(r.amounts[i])}</span>` : '';
    return `<li class="${cls}"><span class="name">${esc(i)}</span>${amount}</li>`;
  }).join('');
  $('#m-steps').innerHTML = r.steps.map(s => `<li>${esc(s)}</li>`).join('');
  updateModalButtons();
  $('#modal').hidden = false;
  $('.sheet').scrollTop = 0;
  document.body.style.overflow = 'hidden';
  // Запись в истории: кнопка «Назад» на телефоне закроет рецепт, а не приложение
  if (!fromHistory) history[wasOpen ? 'replaceState' : 'pushState']({ recipe: r.id }, '', '#recipe-' + r.id);
  $('#m-close').focus();
}

function updateModalButtons() {
  const r = RECIPES.find(x => x.id === state.openId);
  if (!r) return;
  const fav = state.fav.includes(r.id);
  $('#m-fav').textContent = fav ? '★ В избранном' : '☆ В избранное';
  $('#m-fav').setAttribute('aria-pressed', String(fav));
  $('#m-shop').hidden = evaluate(r).missing.length === 0;
}

// Закрыть окно. Если оно открыто через историю — шаг назад, остальное сделает popstate.
function closeRecipe() {
  if (state.openId == null) return;
  if (history.state && history.state.recipe != null) history.back();
  else hideModal();
}

function hideModal() {
  $('#modal').hidden = true;
  document.body.style.overflow = '';
  state.openId = null;
  if (location.hash.startsWith('#recipe-')) history.replaceState(null, '', location.pathname + location.search);
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  else {
    // Карточку могли перерисовать — ищем её заново
    const card = lastFocus && lastFocus.dataset && $(`.tab.active [data-open="${lastFocus.dataset.open}"]`);
    if (card) card.focus();
  }
  lastFocus = null;
}

// Ссылка вида #recipe-12 → номер рецепта
function recipeFromHash() {
  const m = location.hash.match(/^#recipe-(\d+)$/);
  return m && RECIPES.some(r => r.id === Number(m[1])) ? Number(m[1]) : null;
}

window.addEventListener('popstate', e => {
  const id = e.state && e.state.recipe;
  if (id != null) return openRecipe(id, true);
  const fromLink = recipeFromHash();
  if (fromLink != null) {
    // Открыли ссылку на рецепт: запоминаем её в истории, чтобы «Назад» закрывал окно
    history.replaceState(null, '', location.pathname + location.search);
    return openRecipe(fromLink);
  }
  if (state.openId != null) hideModal();
});

function toggleFav() {
  const id = state.openId;
  if (id == null) return;
  const was = state.fav.includes(id);
  state.fav = was ? state.fav.filter(x => x !== id) : [...state.fav, id];
  persist();
  updateModalButtons();
  renderAll();
  toast(was ? 'Убрано из избранного' : 'Добавлено в избранное');
}

function addMissingToShop() {
  const r = RECIPES.find(x => x.id === state.openId);
  if (!r) return;
  const have = new Set(state.shop.map(i => norm(i.name)));
  const added = evaluate(r).missing.filter(i => !have.has(norm(i)));
  added.forEach(name => state.shop.push({ name, done: false }));
  persist();
  renderAll();
  toast(added.length ? `Добавлено в покупки: ${added.length}` : 'Всё уже в списке покупок');
}

/* ============ Покупки ============ */
function addShopItem(name) {
  const n = norm(name);
  if (!n) return;
  if (state.shop.some(i => norm(i.name) === n)) { toast('Уже в списке'); return; }
  state.shop.push({ name: name.trim(), done: false });
  persist();
  renderShop();
}

function moveBoughtToFridge() {
  let moved = 0;
  state.shop.filter(i => i.done).forEach(i => {
    const found = resolve(i.name);
    if (found.length === 1 && !inFridge(found[0])) { state.fridge.push(found[0]); syncFridgeSet(); moved++; }
  });
  state.shop = state.shop.filter(i => !i.done);
  persist();
  renderAll();
  toast(moved ? `В холодильник добавлено: ${moved}` : 'Купленное убрано из списка');
}

/* ============ Уведомление ============ */
let toastTimer;
let toastAction = null;
function toast(text, actionLabel, action) {
  const t = $('#toast');
  $('#toast-text').textContent = text;
  const btn = $('#toast-btn');
  toastAction = action || null;
  btn.hidden = !action;
  if (action) btn.textContent = actionLabel;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; toastAction = null; }, action ? 5000 : 2200);
}

/* ============ События ============ */
document.addEventListener('click', e => {
  const t = e.target;
  const tab = t.closest('[data-tab]');
  if (tab) return showTab(tab.dataset.tab);

  const add = t.closest('[data-add]');
  if (add) {
    if (addToFridge(add.dataset.add)) {
      $('#add-input').value = '';
      hideSuggest();
    }
    return;
  }
  const rem = t.closest('[data-remove]');
  if (rem) return removeFromFridge(rem.dataset.remove);

  const open = t.closest('[data-open]');
  if (open) return openRecipe(open.dataset.open);

  const tog = t.closest('[data-shop-toggle]');
  if (tog) {
    const i = Number(tog.dataset.shopToggle);
    state.shop[i].done = tog.checked;
    persist();
    return renderShop();
  }
  const del = t.closest('[data-shop-del]');
  if (del) {
    state.shop.splice(Number(del.dataset.shopDel), 1);
    persist();
    return renderShop();
  }

  if (t.id === 'toast-btn') {
    const fn = toastAction;
    $('#toast').hidden = true;
    toastAction = null;
    if (fn) fn();
    return;
  }
  if (t.id === 'go-recipes') return showTab('recipes');
  if (t.id === 'fridge-clear') return clearFridge();
  if (t.closest('#m-close') || t === $('#modal')) return closeRecipe();
  if (t.id === 'm-fav') return toggleFav();
  if (t.id === 'm-shop') return addMissingToShop();
  if (t.id === 'shop-done') return moveBoughtToFridge();
  if (t.id === 'f-search-clear') {
    $('#f-search').value = '';
    $('#f-search-clear').hidden = true;
    $('#f-search').focus();
    return renderRecipes();
  }

  if (!t.closest('#add-form')) hideSuggest();
});

document.addEventListener('keydown', e => {
  const modalOpen = !$('#modal').hidden;
  if (e.key === 'Escape') {
    if (modalOpen) return closeRecipe();
    if (!$('#suggest').hidden) return hideSuggest();
  }
  // Фокус не уходит за пределы открытого окна рецепта
  if (e.key === 'Tab' && modalOpen) {
    const items = $$('.sheet button:not([hidden])');
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!$('.sheet').contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.card')) {
    e.preventDefault();
    openRecipe(e.target.dataset.open);
  }
});

$('#add-input').addEventListener('input', updateSuggest);
$('#add-input').addEventListener('keydown', e => {
  const items = $$('#suggest li[data-add]');
  if (!items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    suggestIndex = (suggestIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((li, k) => li.classList.toggle('sel', k === suggestIndex));
  }
});

$('#add-form').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#add-input');
  const selected = $('#suggest:not([hidden]) li.sel[data-add]');
  const name = selected ? selected.dataset.add : input.value;
  if (name && addToFridge(name)) {
    input.value = '';
    hideSuggest();
  }
});

$('#shop-form').addEventListener('submit', e => {
  e.preventDefault();
  addShopItem($('#shop-input').value);
  $('#shop-input').value = '';
});

['#f-type', '#f-time', '#f-ready'].forEach(sel => $(sel).addEventListener('change', renderRecipes));
$('#f-search').addEventListener('input', () => {
  $('#f-search-clear').hidden = !$('#f-search').value;
  renderRecipes();
});

/* ============ Установка как приложения (PWA) ============ */
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installEvent = e;
  $('#install-btn').hidden = false;
});
$('#install-btn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $('#install-btn').hidden = true;
});
window.addEventListener('appinstalled', () => { $('#install-btn').hidden = true; });

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // Сервис-воркер сообщает, что скачал новую версию файлов
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data === 'updated') toast('Доступна новая версия', 'Обновить', () => location.reload());
  });
  navigator.serviceWorker.startMessages();
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

/* ============ Старт ============ */
renderAll();
// Если открыли ссылку вида #recipe-12 — сразу показываем рецепт
{
  const id = recipeFromHash();
  if (id != null) {
    history.replaceState(null, '', location.pathname + location.search);
    openRecipe(id);
  }
}
