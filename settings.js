'use strict';

/* ==========================================================================
   Настройки: расчёт нормы КБЖУ по параметрам и подсказки рецептов для добора.
   ========================================================================== */

const ACTIVITY = [
  [1.2, 'Минимальная', 'сидячая работа, почти без движения'],
  [1.375, 'Низкая', 'лёгкие тренировки 1–3 раза в неделю'],
  [1.55, 'Средняя', 'тренировки 3–5 раз в неделю'],
  [1.725, 'Высокая', 'интенсивные тренировки 6–7 раз в неделю'],
  [1.9, 'Очень высокая', 'физическая работа и спорт каждый день']
];
const GOALS = {
  lose: { title: 'Похудеть', kcal: 0.85, protein: 1.8 },
  keep: { title: 'Поддерживать вес', kcal: 1, protein: 1.4 },
  gain: { title: 'Набрать массу', kcal: 1.1, protein: 1.7 }
};
const DEFAULT_PROFILE = { sex: 'f', age: 30, height: 165, weight: 65, activity: 1.375, goal: 'keep' };

/* ---------- Расчёт ---------- */

// Формула Миффлина — Сан Жеора: базовый обмен → × активность → поправка на цель.
// Белки — граммы на кг веса, жиры — около 0,9 г/кг (25–35% калорий), остальное — углеводы.
function calcNorm(pr) {
  const bmr = 10 * pr.weight + 6.25 * pr.height - 5 * pr.age + (pr.sex === 'm' ? 5 : -161);
  const tdee = bmr * pr.activity;
  const goal = GOALS[pr.goal] || GOALS.keep;
  const floor = pr.sex === 'm' ? 1500 : 1200; // ниже без врача опускаться не стоит
  const k = Math.round(Math.max(tdee * goal.kcal, Math.min(floor, tdee)) / 10) * 10;
  // Для белка при большом весе берём «рабочий» вес, а не весь
  const bmi = pr.weight / ((pr.height / 100) ** 2);
  const refWeight = bmi > 30 ? 25 * (pr.height / 100) ** 2 : pr.weight;
  const p = Math.round(goal.protein * refWeight);
  const f = Math.round(Math.min(Math.max(0.9 * refWeight, k * 0.25 / 9), k * 0.35 / 9));
  const c = Math.max(50, Math.round((k - p * 4 - f * 9) / 4));
  return { bmr: Math.round(bmr), tdee: Math.round(tdee), bmi, k, p, f, c };
}

function readProfile() {
  const n = sel => parseFloat(String($(sel).value).replace(',', '.'));
  const pr = {
    sex: $('input[name="sex"]:checked') ? $('input[name="sex"]:checked').value : 'f',
    age: n('#pr-age'), height: n('#pr-height'), weight: n('#pr-weight'),
    activity: Number($('#pr-activity').value), goal: $('#pr-goal').value
  };
  const bad = [];
  if (!(pr.age >= 14 && pr.age <= 100)) bad.push('возраст 14–100');
  if (!(pr.height >= 120 && pr.height <= 230)) bad.push('рост 120–230 см');
  if (!(pr.weight >= 35 && pr.weight <= 250)) bad.push('вес 35–250 кг');
  return { pr, bad };
}

function renderCalc() {
  const { pr, bad } = readProfile();
  const box = $('#calc-result');
  if (bad.length) {
    box.innerHTML = `<p class="muted">Проверь: ${bad.join(', ')}.</p>`;
    $('#calc-apply').disabled = true;
    return;
  }
  const r = calcNorm(pr);
  const act = ACTIVITY.find(a => a[0] === pr.activity);
  const same = state.goals.k === r.k && state.goals.p === r.p && state.goals.f === r.f && state.goals.c === r.c;
  box.innerHTML = `<div class="calc-k"><b>${fmtN(r.k)}</b> ккал в день</div>
    <div class="nutr-row calc-macros">
      <div><b>${r.p}</b><span>белки, г</span></div>
      <div><b>${r.f}</b><span>жиры, г</span></div>
      <div><b>${r.c}</b><span>углев., г</span></div>
    </div>
    <p class="calc-how">Базовый обмен ${fmtN(r.bmr)} ккал × активность ${String(pr.activity).replace('.', ',')}
      (${act ? act[1].toLowerCase() : ''}) = ${fmtN(r.tdee)} ккал на поддержание.
      ${pr.goal === 'lose' ? 'Для похудения −15%.' : pr.goal === 'gain' ? 'Для набора массы +10%.' : ''}
      Индекс массы тела ${r.bmi.toFixed(1).replace('.', ',')}.</p>`;
  $('#calc-apply').disabled = same;
  $('#calc-apply').textContent = same ? 'Это твоя текущая цель' : `Сделать целью: ${fmtN(r.k)} ккал`;
}

function applyCalc() {
  const { pr, bad } = readProfile();
  if (bad.length) return;
  const r = calcNorm(pr);
  state.profile = pr;
  state.goals = { k: r.k, p: r.p, f: r.f, c: r.c };
  persist();
  renderDiary();
  renderCalc();
  toast(`Цель на день: ${fmtN(r.k)} ккал, Б ${r.p}, Ж ${r.f}, У ${r.c}`);
}

function fillProfileForm() {
  const pr = { ...DEFAULT_PROFILE, ...(state.profile || {}) };
  $$('input[name="sex"]').forEach(i => { i.checked = i.value === pr.sex; });
  $('#pr-age').value = pr.age;
  $('#pr-height').value = pr.height;
  $('#pr-weight').value = String(pr.weight).replace('.', ',');
  $('#pr-activity').value = String(pr.activity);
  $('#pr-goal').value = pr.goal;
  $('#set-hints').checked = !!state.settings.hints;
  renderCalc();
}

/* ---------- Подсказки рецептов для добора ---------- */

// Сколько осталось добрать: по калориям и по тем БЖУ, для которых задана цель
function remaining(t) {
  const g = state.goals;
  const rem = { k: g.k - t.k };
  ['p', 'f', 'c'].forEach(x => { if (g[x]) rem[x] = g[x] - t[x]; });
  return rem;
}

function hintScore(r, rem) {
  const n = r.nutr;
  if (!n || n.k < 80 || n.k > rem.k * 1.15) return null;
  // Сколько калорий хорошо съесть за раз: остаток, но не больше обычного приёма пищи
  const ideal = Math.min(rem.k, 700);
  let score = Math.max(0, 1 - Math.abs(n.k - ideal) / ideal);
  const reasons = [];
  // Вклад в недостающие БЖУ (вес — насколько сильно не хватает)
  const g = state.goals;
  let macroScore = 0, weights = 0;
  [['p', 'белка'], ['f', 'жиров'], ['c', 'углеводов']].forEach(([x]) => {
    if (rem[x] == null || !g[x]) return;
    const need = Math.max(0, rem[x]);
    // Белок добрать труднее всего — его недостаток весит больше
    const w = need / g[x] * (x === 'p' ? 2 : 1);
    if (need > 0) {
      macroScore += w * Math.min(n[x], need) / need;
      weights += w;
      if (x === 'p' && n.p >= 20 && w > 0.5) reasons.push(`${n.p} г белка`);
    }
    if (n[x] > Math.max(need, 0) * 1.3 + 10) score -= 0.25; // сильный перебор по этому макро
  });
  if (weights) score = score * 0.4 + macroScore / weights * 0.6;
  if (n.k <= rem.k && n.k >= rem.k * 0.6) reasons.push('закроет почти весь остаток');
  // Продукты из холодильника: чем больше уже есть, тем выше
  const e = evaluate(r);
  if (state.fridge.length) score += 0.15 * e.score + (e.missing.length === 0 ? 0.1 : 0);
  return { r, e, score, reasons };
}

const HINTS_STEP = 5;
let hintsShown = 0; // сколько добавлено кнопкой «Показать ещё»

function hintItem({ r, e, reasons }) {
  let home = '';
  if (state.fridge.length) {
    home = e.missing.length === 0
      ? '<span class="hint-home ok">Всё есть дома</span>'
      : `<span class="hint-home">Есть ${e.have.length} из ${e.need.length}, <span class="lack">не хватает: ${esc(e.missing.slice(0, 3).join(', '))}${e.missing.length > 3 ? '…' : ''}</span></span>`;
  }
  return `<li>
    <button type="button" class="hint" data-hint="${r.id}">
      <span class="hint-name">${esc(r.name)}</span>
      <span class="hint-meta">${r.nutr.k} ккал: Б ${r.nutr.p}, Ж ${r.nutr.f}, У ${r.nutr.c}${r.time ? `; ${r.time} мин` : ''}</span>
      ${home}
      ${reasons.length ? `<span class="hint-why">${esc(reasons.join(', '))}</span>` : ''}
    </button></li>`;
}

let hintsKey = null;
function renderHints(key, totals) {
  if (key !== hintsKey) { hintsKey = key; hintsShown = 0; } // другой день — снова коротко
  const box = $('#d-hints');
  const rem = remaining(totals);
  const show = state.settings.hints && key >= todayKey() && rem.k >= 150;
  box.hidden = !show;
  if (!show) return;
  const all = RECIPES.map(r => hintScore(r, rem)).filter(Boolean).sort((a, b) => b.score - a.score);
  const hasFridge = state.fridge.length > 0;
  // «Из того, что есть дома»: всё есть или есть хотя бы половина продуктов
  // Внутри — сначала то, для чего есть всё
  const home = hasFridge ? all.filter(x => x.e.have.length > 0 && x.e.have.length * 2 >= x.e.need.length)
    .sort((a, b) => (b.e.missing.length === 0) - (a.e.missing.length === 0) || b.score - a.score) : [];
  const other = all.filter(x => !home.includes(x));
  const homeN = 4 + hintsShown, otherN = (hasFridge ? 3 : 6) + hintsShown;

  const lack = [];
  if (rem.p > 5) lack.push(`белков ${fmtN(rem.p)} г`);
  if (rem.f > 5) lack.push(`жиров ${fmtN(rem.f)} г`);
  if (rem.c > 5) lack.push(`углеводов ${fmtN(rem.c)} г`);
  $('#h-title').textContent = `Чем добрать ${fmtN(rem.k)} ккал`;
  $('#h-sub').textContent = [
    lack.length ? `Не хватает: ${lack.join(', ')}.` : state.goals.p ? '' : 'Рассчитай норму БЖУ в настройках, и подсказки станут точнее.',
    hasFridge ? '' : 'Добавь продукты в холодильник, и сверху будут блюда из них.'
  ].filter(Boolean).join(' ');

  const group = (title, list, n, emptyText) => `<div class="hint-group">
      ${title ? `<h3>${title}</h3>` : ''}
      ${list.length ? `<ul class="hint-list">${list.slice(0, n).map(hintItem).join('')}</ul>`
        : `<p class="hint small">${emptyText}</p>`}
    </div>`;
  $('#h-groups').innerHTML = !all.length
    ? '<p class="hint small">Подходящих рецептов на такой остаток нет.</p>'
    : hasFridge
      ? group('Из того, что есть дома', home, homeN, 'Из продуктов в холодильнике под этот остаток ничего не подходит.')
        + (other.length ? group('Ещё варианты', other, otherN, '') : '')
      : group('', other, otherN, '');
  $('#h-more').hidden = home.length <= homeN && other.length <= otherN;
}

/* ---------- Окно настроек ---------- */

let setLastFocus = null;
function openSettings() {
  setLastFocus = document.activeElement;
  fillProfileForm();
  $('#settings-modal').hidden = false;
  document.body.style.overflow = 'hidden';
  history.pushState({ settings: true }, '', location.pathname + location.search);
  $('#s-close').focus();
}
function closeSettings() {
  if ($('#settings-modal').hidden) return;
  if (history.state && history.state.settings) history.back();
  else hideSettings();
}
function hideSettings() {
  $('#settings-modal').hidden = true;
  document.body.style.overflow = '';
  if (setLastFocus && document.contains(setLastFocus)) setLastFocus.focus();
}
window.addEventListener('popstate', e => {
  if (!$('#settings-modal').hidden && !(e.state && e.state.settings)) hideSettings();
});

document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#open-settings') || t.closest('#h-settings')) return openSettings();
  if (t.closest('#s-close') || t === $('#settings-modal')) return closeSettings();
  if (t.closest('#calc-apply')) return applyCalc();
  if (t.closest('#h-more')) { hintsShown += HINTS_STEP; return renderDiary(); }
  const h = t.closest('[data-hint]');
  if (h) {
    // Рецепт из подсказки: в окне сразу выбран текущий приём пищи
    state.mealHint = state.diaryDate === todayKey() ? mealByTime() : null;
    openRecipe(h.dataset.hint);
    state.mealHint = null;
  }
});
$('#calc-form').addEventListener('input', renderCalc);
$('#calc-form').addEventListener('change', renderCalc);
$('#calc-form').addEventListener('submit', e => { e.preventDefault(); applyCalc(); });
$('#set-hints').addEventListener('change', () => {
  state.settings.hints = $('#set-hints').checked;
  persist();
  renderDiary();
  toast(state.settings.hints ? 'Подсказки включены' : 'Подсказки выключены');
});
document.addEventListener('keydown', e => {
  if ($('#settings-modal').hidden) return;
  if (e.key === 'Escape') { e.stopPropagation(); closeSettings(); }
  if (e.key === 'Tab') {
    const items = $$('#settings-modal .sheet :is(button, input, select):not([disabled])').filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!$('#settings-modal .sheet').contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
});

// Первая отрисовка с подсказками
renderDiary();
