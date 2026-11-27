'use strict';

/* ==========================================================================
   Меню на неделю: семь дней по приёмам пищи, калории каждого дня,
   добавление в любой день, копирование недели и покупки для меню.
   Использует дневник из app.js (state.diary, addToDiary, renderDiary).
   ========================================================================== */

state.kbjuView = load('kbjuView', 'day') === 'week' ? 'week' : 'day';

// Понедельник недели, в которую входит день
function mondayOf(key) {
  const [y, m, d] = key.split('-').map(Number);
  const wd = (new Date(y, m - 1, d).getDay() + 6) % 7; // пн = 0
  return shiftDate(key, -wd);
}
const keyDate = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const planLimit = () => shiftDate(todayKey(), PLAN_DAYS);
const oldestDay = () => shiftDate(todayKey(), -60);

function weekLabel(start) {
  const a = keyDate(start), b = keyDate(shiftDate(start, 6));
  const month = d => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()}–${month(b)}`
    : `${month(a)} – ${month(b)}`;
}

function setKbjuView(view) {
  state.kbjuView = view;
  save('kbjuView', view);
  $('#view-day').hidden = view !== 'day';
  $('#view-week').hidden = view !== 'week';
  $$('.view-switch [data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  renderDiary();
}

function renderWeek() {
  if (state.kbjuView !== 'week') return;
  const today = todayKey();
  const start = mondayOf(state.diaryDate || today);
  const days = Array.from({ length: 7 }, (_, i) => shiftDate(start, i));
  const g = state.goals;

  $('#w-label').textContent = weekLabel(start);
  $('#w-now').hidden = start === mondayOf(today);
  $('#w-prev').disabled = shiftDate(start, -1) < oldestDay();
  $('#w-next').disabled = shiftDate(start, 7) > planLimit();

  let filled = 0, sum = 0;
  $('#w-days').innerHTML = days.map(key => {
    const items = state.diary[key] || [];
    const t = dayTotals(items);
    if (items.length) { filled++; sum += t.k; }
    const d = keyDate(key);
    const wd = d.toLocaleDateString('ru-RU', { weekday: 'long' });
    const dm = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    const name = key === today ? 'Сегодня' : key === shiftDate(today, 1) ? 'Завтра' : cap(wd);
    const over = t.k > g.k;
    const canAdd = key <= planLimit();
    const cls = [key === today ? 'is-today' : '', key < today ? 'is-past' : ''].filter(Boolean).join(' ');
    const meals = MEALS.map(([meal, title]) => {
      const list = items.filter(it => entryMeal(it) === meal);
      const k = list.reduce((s, it) => s + it.k * it.portions, 0);
      const names = list.map(it => it.name + (it.portions !== 1 && !it.grams ? ` ×${String(it.portions).replace('.', ',')}` : '')).join(', ');
      return `<li class="wmeal${list.length ? '' : ' is-empty'}">
          <span class="wm-title">${title}</span>
          <span class="wm-items">${list.length ? esc(names) : ''}</span>
          <span class="wm-k">${list.length ? fmtN(k) : ''}</span>
          ${canAdd ? `<button class="wm-add" type="button" data-wadd="${key}" data-wmeal="${meal}" aria-label="Добавить: ${title.toLowerCase()}, ${esc(name.toLowerCase())} ${dm}">
            <svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg></button>` : ''}
        </li>`;
    }).join('');
    return `<section class="wday${cls ? ' ' + cls : ''}">
        <div class="wday-head">
          <button class="wday-open" type="button" data-wday="${key}" title="Открыть день">
            <b>${name}</b> <span>${key === today || name === 'Завтра' ? cap(wd) + ', ' : ''}${dm}</span>
          </button>
          <span class="wday-k${over ? ' over' : ''}">${items.length ? `${fmtN(t.k)} <small>из ${fmtN(g.k)}</small>` : ''}</span>
        </div>
        ${items.length ? `<div class="bar"><i class="${over ? 'over' : ''}" style="width:${Math.min(100, t.k / g.k * 100)}%"></i></div>` : ''}
        <ul class="wmeals">${meals}</ul>
      </section>`;
  }).join('');

  $('#w-sum').textContent = filled
    ? `В среднем ${fmtN(sum / filled)} ккал в день при цели ${fmtN(g.k)}. Заполнено дней: ${filled} из 7.`
    : 'На эту неделю пока пусто. Нажми «+» у приёма пищи — можно добавить продукт или готовое блюдо из рецептов.';
  $('#w-copy').hidden = !filled || shiftDate(start, 7) > planLimit();
  $('#w-shop').hidden = !weekMissing(days).length;
}

// Продукты, которых не хватает для блюд из меню (с сегодняшнего дня)
function weekMissing(days) {
  const today = todayKey();
  const ids = new Set();
  days.filter(k => k >= today).forEach(k => (state.diary[k] || []).forEach(it => { if (it.recipeId) ids.add(it.recipeId); }));
  const missing = new Set();
  ids.forEach(id => {
    const r = RECIPES.find(x => x.id === id);
    if (r) evaluate(r).missing.forEach(i => missing.add(i));
  });
  const inShop = new Set(state.shop.map(i => norm(i.name)));
  return [...missing].filter(i => !inShop.has(norm(i)));
}

function weekToShop() {
  const start = mondayOf(state.diaryDate || todayKey());
  const list = weekMissing(Array.from({ length: 7 }, (_, i) => shiftDate(start, i)));
  if (!list.length) { toast('Всё нужное уже есть или в списке покупок'); return; }
  list.forEach(name => state.shop.push({ name, done: false }));
  persist();
  renderAll();
  toast(`Добавлено в покупки: ${list.length}`, 'Открыть', () => showTab('shop'));
}

// Повторить всю неделю на следующую
function copyWeekForward() {
  const start = mondayOf(state.diaryDate || todayKey());
  const added = [];
  for (let i = 0; i < 7; i++) {
    const from = shiftDate(start, i), to = shiftDate(start, i + 7);
    if (to > planLimit()) break;
    const copies = (state.diary[from] || []).map(it => ({ ...it, id: newId(), meal: entryMeal(it) }));
    if (!copies.length) continue;
    state.diary[to] = [...(state.diary[to] || []), ...copies];
    copies.forEach(c => added.push([to, c.id]));
  }
  if (!added.length) return;
  persist();
  state.diaryDate = shiftDate(start, 7);
  renderDiary();
  toast(`Меню скопировано на неделю ${weekLabel(shiftDate(start, 7))}`, 'Отменить', () => {
    added.forEach(([day, id]) => { state.diary[day] = (state.diary[day] || []).filter(x => x.id !== id); });
    pruneDiary();
    persist();
    state.diaryDate = start;
    renderDiary();
  });
}

document.addEventListener('click', e => {
  const t = e.target;
  const v = t.closest('.view-switch [data-view]');
  if (v) return setKbjuView(v.dataset.view);
  if (t.closest('#w-prev') || t.closest('#w-next')) {
    const dir = t.closest('#w-prev') ? -7 : 7;
    const start = shiftDate(mondayOf(state.diaryDate || todayKey()), dir);
    if (start > planLimit() || shiftDate(start, 6) < oldestDay()) return;
    // В выбранной неделе показываем сегодня, если оно там есть, иначе понедельник
    const today = todayKey();
    state.diaryDate = today >= start && today <= shiftDate(start, 6) ? today : start;
    return renderDiary();
  }
  if (t.closest('#w-now')) { state.diaryDate = todayKey(); return renderDiary(); }
  if (t.closest('#w-copy')) return copyWeekForward();
  if (t.closest('#w-shop')) return weekToShop();
  const open = t.closest('[data-wday]');
  if (open) { state.diaryDate = open.dataset.wday; setKbjuView('day'); return window.scrollTo({ top: 0 }); }
  const add = t.closest('[data-wadd]');
  if (add) {
    state.diaryDate = add.dataset.wadd;
    renderDiary();
    return openFood(false, add.dataset.wmeal);
  }
});

setKbjuView(state.kbjuView);
