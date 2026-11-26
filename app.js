'use strict';

/* ============ Вспомогательное ============ */
const $ = (sel, root = document) => root.querySelector(sel);
const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').trim();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; }
  catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* хранилище недоступно */ }
}

/* ============ Данные ============ */
const BASIC_SET = new Set(BASICS.map(norm));

// Все «настоящие» ингредиенты из базы рецептов (без соли, воды и т.п.)
const ALL_INGREDIENTS = [...new Set(
  RECIPES.flatMap(r => r.ingredients).filter(i => !BASIC_SET.has(norm(i)))
)].sort((a, b) => a.localeCompare(b, 'ru'));

const QUICK = ['картофель', 'лук', 'морковь', 'яйца', 'молоко', 'курица', 'сыр', 'помидоры',
  'макароны', 'рис', 'гречка', 'колбаса', 'огурцы', 'сметана', 'хлеб', 'мука'];

const state = {
  fridge: load('fridge', []),   // ['картофель', ...]
  fav: load('fav', []),         // [id рецепта]
  shop: load('shop', []),       // [{name, done}]
  tab: 'fridge',
  openId: null
};

/* ============ Алгоритм подбора ============ */
// Для рецепта считаем, сколько нужных ингредиентов уже есть.
// score = доля имеющихся (0..1). Базовые продукты (соль, вода…) не учитываются.
function evaluate(recipe) {
  const need = recipe.ingredients.filter(i => !BASIC_SET.has(norm(i)));
  const fridge = new Set(state.fridge.map(norm));
  const have = need.filter(i => fridge.has(norm(i)));
  const missing = need.filter(i => !fridge.has(norm(i)));
  return { need, have, missing, score: need.length ? have.length / need.length : 0 };
}

function compareResults(a, b) {
  return b.e.score - a.e.score            // сначала где больше совпадений
    || a.e.missing.length - b.e.missing.length  // потом где меньше докупать
    || a.r.time - b.r.time;                // потом что быстрее готовится
}

function getMatches() {
  const type = $('#f-type').value;
  const maxTime = Number($('#f-time').value);
  const onlyReady = $('#f-ready').checked;
  return RECIPES
    .filter(r => type === 'все' || r.type === type)
    .filter(r => !maxTime || r.time <= maxTime)
    .map(r => ({ r, e: evaluate(r) }))
    .filter(x => x.e.have.length > 0)
    .filter(x => !onlyReady || x.e.missing.length === 0)
    .sort(compareResults);
}

/* ============ Отрисовка ============ */
function renderCard({ r, e }) {
  const pct = Math.round(e.score * 100);
  const status = e.missing.length === 0
    ? '<b class="ok">Всё есть!</b>'
    : `Есть ${e.have.length} из ${e.need.length}`;
  const miss = e.missing.length && e.have.length
    ? `<div class="miss">Не хватает: ${esc(e.missing.join(', '))}</div>` : '';
  return `<article class="card" data-open="${r.id}" tabindex="0">
    <div class="card-top"><h3>${esc(r.name)}</h3>${state.fav.includes(r.id) ? '<span class="star">★</span>' : ''}</div>
    <div class="meta">${esc(cap(r.type))} · ${r.time} мин</div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="match">${status}</div>${miss}
  </article>`;
}

function renderFridge() {
  const list = $('#fridge-list');
  list.innerHTML = state.fridge.length
    ? state.fridge.map(i => `<button class="chip chip-on" data-remove="${esc(i)}" title="Убрать">${esc(i)} ✕</button>`).join('')
    : '<div class="empty">Пока пусто. Добавь продукты выше или нажми на готовые варианты ниже.</div>';
  $('#fridge-count').textContent = state.fridge.length ? `(${state.fridge.length})` : '';

  const have = new Set(state.fridge.map(norm));
  $('#quick-list').innerHTML = QUICK.filter(i => !have.has(norm(i)))
    .map(i => `<button class="chip" data-add="${esc(i)}">+ ${esc(i)}</button>`).join('')
    || '<div class="empty">Все быстрые продукты уже добавлены.</div>';

  const n = getMatches().length;
  $('#go-recipes').textContent = state.fridge.length ? `Показать рецепты (${n})` : 'Показать рецепты';
}

function renderRecipes() {
  const box = $('#recipe-list');
  const info = $('#recipes-info');
  if (!state.fridge.length) {
    info.textContent = 'Холодильник пуст: добавь продукты на вкладке «Холодильник».';
    box.innerHTML = '';
    return;
  }
  const items = getMatches();
  info.textContent = items.length
    ? `Найдено блюд: ${items.length}. Сверху те, для которых уже есть больше всего ингредиентов.`
    : 'Ничего не нашлось. Попробуй добавить продукты или сменить фильтры.';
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
        <button data-shop-del="${i}" aria-label="Удалить">✕</button>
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
  save('fridge', state.fridge);
  save('fav', state.fav);
  save('shop', state.shop);
}

/* ============ Вкладки ============ */
function showTab(name) {
  state.tab = name;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  renderAll();
  window.scrollTo({ top: 0 });
}

/* ============ Холодильник ============ */
function addToFridge(name) {
  const n = norm(name);
  const known = ALL_INGREDIENTS.find(i => norm(i) === n);
  if (!known) { toast('Такого продукта пока нет в базе'); return false; }
  if (state.fridge.some(i => norm(i) === n)) { toast('Уже в холодильнике'); return false; }
  state.fridge.push(known);
  persist();
  renderAll();
  return true;
}

function removeFromFridge(name) {
  state.fridge = state.fridge.filter(i => norm(i) !== norm(name));
  persist();
  renderAll();
}

// Подсказки при вводе
let suggestIndex = -1;
function updateSuggest() {
  const q = norm($('#add-input').value);
  const box = $('#suggest');
  if (!q) { box.hidden = true; box.innerHTML = ''; return; }
  const have = new Set(state.fridge.map(norm));
  const found = ALL_INGREDIENTS.filter(i => !have.has(norm(i)) && norm(i).includes(q))
    .sort((a, b) => (norm(b).startsWith(q) - norm(a).startsWith(q)) || a.localeCompare(b, 'ru'))
    .slice(0, 6);
  suggestIndex = found.length ? 0 : -1;
  box.innerHTML = found.length
    ? found.map((i, k) => `<li data-add="${esc(i)}" class="${k === 0 ? 'sel' : ''}">${esc(i)}</li>`).join('')
    : '<li class="none">Не нашлось. Попробуй другое слово.</li>';
  box.hidden = false;
}

/* ============ Окно рецепта ============ */
function openRecipe(id) {
  const r = RECIPES.find(x => x.id === Number(id));
  if (!r) return;
  state.openId = r.id;
  const have = new Set(state.fridge.map(norm));
  $('#m-title').textContent = r.name;
  $('#m-meta').textContent = `${cap(r.type)} · ${r.time} мин`;
  $('#m-ingr').innerHTML = r.ingredients.map(i => {
    const cls = BASIC_SET.has(norm(i)) ? 'basic' : have.has(norm(i)) ? 'have' : 'lack';
    return `<li class="${cls}">${esc(i)}</li>`;
  }).join('');
  $('#m-steps').innerHTML = r.steps.map(s => `<li>${esc(s)}</li>`).join('');
  updateModalButtons();
  $('#modal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#m-close').focus();
}

function updateModalButtons() {
  const r = RECIPES.find(x => x.id === state.openId);
  if (!r) return;
  $('#m-fav').textContent = state.fav.includes(r.id) ? '★ В избранном' : '☆ В избранное';
  const missing = evaluate(r).missing;
  $('#m-shop').hidden = missing.length === 0;
}

function closeRecipe() {
  $('#modal').hidden = true;
  document.body.style.overflow = '';
  state.openId = null;
}

function toggleFav() {
  const id = state.openId;
  if (id == null) return;
  state.fav = state.fav.includes(id) ? state.fav.filter(x => x !== id) : [...state.fav, id];
  persist();
  updateModalButtons();
  renderAll();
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
    const known = ALL_INGREDIENTS.find(x => norm(x) === norm(i.name));
    if (known && !state.fridge.some(f => norm(f) === norm(known))) { state.fridge.push(known); moved++; }
  });
  state.shop = state.shop.filter(i => !i.done);
  persist();
  renderAll();
  toast(moved ? `В холодильник добавлено: ${moved}` : 'Купленное убрано из списка');
}

/* ============ Уведомление ============ */
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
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
      $('#suggest').hidden = true;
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

  if (t.id === 'go-recipes') return showTab('recipes');
  if (t.id === 'm-close' || t === $('#modal')) return closeRecipe();
  if (t.id === 'm-fav') return toggleFav();
  if (t.id === 'm-shop') return addMissingToShop();
  if (t.id === 'shop-done') return moveBoughtToFridge();

  if (!t.closest('#add-form')) $('#suggest').hidden = true;
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#modal').hidden) closeRecipe();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.card')) {
    e.preventDefault();
    openRecipe(e.target.dataset.open);
  }
});

$('#add-input').addEventListener('input', updateSuggest);
$('#add-input').addEventListener('keydown', e => {
  const items = [...document.querySelectorAll('#suggest li[data-add]')];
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
  const selected = $('#suggest li.sel[data-add]');
  const name = selected ? selected.dataset.add : input.value;
  if (name && addToFridge(name)) {
    input.value = '';
    $('#suggest').hidden = true;
  }
});

$('#shop-form').addEventListener('submit', e => {
  e.preventDefault();
  addShopItem($('#shop-input').value);
  $('#shop-input').value = '';
});

['#f-type', '#f-time', '#f-ready'].forEach(sel => $(sel).addEventListener('change', renderRecipes));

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
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

/* ============ Старт ============ */
renderAll();
