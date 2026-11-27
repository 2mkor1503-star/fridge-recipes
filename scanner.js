'use strict';

/* ==========================================================================
   Добавление продукта в дневник КБЖУ:
   поиск по базе обычных продуктов, сканирование штрихкода / кода «Честный знак»,
   поиск товара в Open Food Facts и ввод веса.
   ========================================================================== */

const OFF_URL = 'https://world.openfoodfacts.org/api/v2/product/';
// Библиотека-заменитель BarcodeDetector для iPhone и ПК (грузится только если браузер не умеет сам)
const BD_POLYFILL = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/dist/es/ponyfill.js/+esm';
const SCAN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'data_matrix', 'qr_code', 'code_128'];

const food = {
  my: load('myFoods', {}),        // запомненные продукты: { ключ: { code, name, per100: {k,p,f,c}, piece } }
  recent: load('recentFoods', []), // ключи последних добавленных
  current: null,                   // выбранный продукт
  stream: null,
  detector: null,
  scanning: false,
  meal: null                       // в какой приём пищи добавляем
};

// База обычных продуктов → единый вид
const BASE_FOODS = (typeof FOODS !== 'undefined' ? FOODS : []).map(([name, k, p, f, c, piece]) => ({
  key: 'b:' + name, name, per100: { k, p, f, c }, piece: piece || null, src: 'base'
}));

const round1 = n => Math.round(n * 10) / 10;
const fmt1 = n => round1(n).toLocaleString('ru-RU');
const num = v => {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function saveFoods() {
  save('myFoods', food.my);
  save('recentFoods', food.recent);
}

/* ---------- Штрихкоды ---------- */

// Проверка контрольной цифры EAN/UPC/GTIN — отсекает ошибочные считывания
function validGtin(code) {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const d = code.split('').map(Number);
  const check = d.pop();
  const sum = d.reverse().reduce((s, x, i) => s + x * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - sum % 10) % 10 === check;
}

// Текст из сканера → варианты GTIN для поиска.
// Код «Честный знак» (DataMatrix) начинается с 01 + 14 цифр GTIN, дальше 21 + серийный номер.
function codesFrom(raw) {
  let s = String(raw || '').trim()
    .replace(/^\](?:d2|C1|Q3|e0)/, '')   // префикс символогии
    .replace(/^[\x1d\x1e\x04]+/, '');     // служебные символы GS в начале
  let gtin = null;
  const gs1 = s.match(/^01(\d{14})/);
  if (gs1) gtin = gs1[1];
  else if (/^\d{8,14}$/.test(s)) gtin = s;
  if (!gtin || !validGtin(gtin)) return [];
  const out = new Set();
  if (gtin.length === 14 && gtin.startsWith('0')) out.add(gtin.slice(1)); // GTIN-14 → EAN-13
  if (gtin.length === 12) out.add('0' + gtin);                            // UPC-A → EAN-13
  out.add(gtin);
  return [...out];
}

async function getDetector() {
  if (food.detector) return food.detector;
  let Ctor = null, formats = SCAN_FORMATS;
  if ('BarcodeDetector' in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      const usable = SCAN_FORMATS.filter(f => supported.includes(f));
      if (usable.includes('ean_13')) { Ctor = window.BarcodeDetector; formats = usable; }
    } catch { /* нет поддержки */ }
  }
  if (!Ctor) {
    setScanHint('Загружаю сканер…');
    const mod = await import(BD_POLYFILL);
    Ctor = mod.BarcodeDetector;
  }
  food.detector = new Ctor({ formats });
  return food.detector;
}

function setScanHint(text) { $('#f-scan-hint').textContent = text; }

async function startScan() {
  showFoodStep('pick');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('Камера недоступна в этом браузере — введи цифры штрихкода');
    $('#f-code').focus();
    return;
  }
  if (!window.isSecureContext) {
    toast('Камера работает только на https-адресе');
    return;
  }
  $('#f-scan').hidden = false;
  $('#f-scan-btn').hidden = true;
  setScanHint('Включаю камеру…');
  try {
    const detectorReady = getDetector();
    food.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    const video = $('#f-video');
    video.srcObject = food.stream;
    await video.play();
    const detector = await detectorReady;
    setScanHint('Наведи камеру на штрихкод или квадратный код «Честный знак»');
    food.scanning = true;
    scanLoop(detector, video);
  } catch (err) {
    stopScan();
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    toast(denied ? 'Нет доступа к камере — разреши его в настройках браузера'
      : err && err.name === 'NotFoundError' ? 'Камера не найдена'
        : 'Не удалось запустить сканер. Можно ввести цифры штрихкода вручную');
  }
}

async function scanLoop(detector, video) {
  while (food.scanning) {
    if (video.readyState >= 2) {
      try {
        const found = await detector.detect(video);
        for (const r of found) {
          const codes = codesFrom(r.rawValue);
          if (codes.length) {
            if (navigator.vibrate) navigator.vibrate(80);
            stopScan();
            lookupCodes(codes);
            return;
          }
        }
      } catch { /* кадр не распознан */ }
    }
    await new Promise(r => setTimeout(r, 200));
  }
}

function stopScan() {
  food.scanning = false;
  if (food.stream) food.stream.getTracks().forEach(t => t.stop());
  food.stream = null;
  const video = $('#f-video');
  if (video) video.srcObject = null;
  $('#f-scan').hidden = true;
  $('#f-scan-btn').hidden = false;
}

/* ---------- Поиск товара по штрихкоду ---------- */

async function fetchOff(code) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const fields = 'product_name,product_name_ru,generic_name_ru,brands,nutriments,serving_quantity,quantity,product_quantity,product_quantity_unit';
    const res = await fetch(`${OFF_URL}${code}.json?fields=${fields}`, { signal: ctrl.signal });
    if (!res.ok) return res.status === 404 ? { notFound: true } : { error: true };
    const data = await res.json();
    if (data.status !== 1 || !data.product) return { notFound: true };
    const p = data.product, n = p.nutriments || {};
    const pr = n.proteins_100g, fa = n.fat_100g, ca = n.carbohydrates_100g;
    const hasMacros = [pr, fa, ca].some(v => v != null && v !== '');
    // Калории: как есть, из килоджоулей или, если указаны только БЖУ, считаем по ним
    let kcal = n['energy-kcal_100g'] ?? (n.energy_100g != null ? n.energy_100g / 4.184 : null);
    if (kcal == null && hasMacros) kcal = (+pr || 0) * 4 + (+fa || 0) * 9 + (+ca || 0) * 4;
    const name = [p.product_name_ru || p.product_name || p.generic_name_ru, p.brands && p.brands.split(',')[0]]
      .filter(Boolean).join(', ');
    const per100 = kcal == null ? null : {
      k: Math.round(kcal), p: round1(+pr || 0), f: round1(+fa || 0), c: round1(+ca || 0)
    };
    // Вес всей упаковки — для кнопки «вся упаковка»
    const unit = String(p.product_quantity_unit || 'g').toLowerCase();
    const pack = num(p.product_quantity);
    const packGrams = pack && ['g', 'ml', 'г', 'мл'].includes(unit) && pack >= 5 && pack <= 3000 ? pack : null;
    return { product: { name, per100, serving: num(p.serving_quantity), pack: packGrams, quantity: p.quantity || '' } };
  } catch {
    return { error: true };
  } finally {
    clearTimeout(timer);
  }
}

async function lookupCodes(codes) {
  // 1) уже запомненный товар
  for (const c of codes) {
    if (food.my['c:' + c]) return selectFood(food.my['c:' + c]);
  }
  showFoodStep('loading');
  $('#f-loading').textContent = `Ищу товар ${codes[0]}…`;
  // 2) Open Food Facts: название и КБЖУ сразу
  let found = null, offline = false;
  for (const c of codes) {
    const r = await fetchOff(c);
    if (r.error) { offline = true; continue; }
    if (r.product && (r.product.per100 || (!found && r.product.name))) found = r.product;
    if (found && found.per100) break;
  }
  const base = { key: 'c:' + codes[0], code: codes[0], piece: null };
  if (found && found.per100) {
    return selectFood({ ...base, name: found.name || `Товар ${codes[0]}`, per100: found.per100,
      serving: found.serving, pack: found.pack, src: 'off' });
  }
  // 3) Есть только название — КБЖУ подставляем примерно, по похожему обычному продукту
  const est = found && found.name ? estimateByName(found.name) : null;
  if (est) {
    selectFood({ ...base, name: found.name, per100: { ...est.per100 }, piece: est.piece, pack: found.pack,
      src: 'estimate', estimateFrom: est.name });
    toast('КБЖУ подставлены примерно — сверь с упаковкой');
    return;
  }
  // 4) Ничего не нашли — просим переписать КБЖУ с упаковки
  selectFood({ ...base, name: found ? found.name : '', per100: null, pack: found && found.pack, src: 'unknown' });
  toast(offline ? 'Нет связи с базой товаров — введи КБЖУ с упаковки'
    : 'Товара нет в базе — перепиши КБЖУ с упаковки, приложение его запомнит');
}

// Подбор похожего продукта из базы по названию товара:
// «Молоко ультрапастеризованное 3,2% Простоквашино» → «Молоко 3,2%»
function estimateByName(name) {
  const text = norm(name).replace(/[«»"'()/]/g, ' ');
  const words = text.split(/[\s,.]+/).filter(w => w.length >= 3);
  const pct = (text.match(/(\d+(?:[.,]\d+)?)\s*%/) || [])[1];
  // Короткие слова — целиком с окончанием до 2 букв («хлеба», но не «батончик» для «батон»),
  // длинные — по первым пяти буквам («молоко» и «молока»)
  const same = (x, w) => w.length <= 5 ? x.startsWith(w) && x.length - w.length <= 2 : x.startsWith(w.slice(0, 5));
  const first = words[0] || ''; // первое слово названия обычно и есть вид продукта
  let best = null, bestScore = 0;
  BASE_FOODS.forEach(f => {
    const fw = norm(f.name).split(' ');
    if (!words.some(w => same(w, fw[0]))) return; // главное слово должно совпасть
    let score = 2 + (same(first, fw[0]) ? 1 : 0), miss = 0;
    fw.slice(1).forEach(w => {
      if (/%$/.test(w)) {
        if (pct && w.replace('%', '').replace('.', ',') === pct.replace('.', ',')) score += 1.5; else miss++;
      } else if (words.some(x => same(x, w))) score += 1;
      else miss++;
    });
    score -= miss * 0.3;
    if (score > bestScore) { bestScore = score; best = f; }
  });
  return best;
}

/* ---------- Поиск по названию ---------- */

function allFoods() {
  return [...Object.values(food.my), ...BASE_FOODS];
}

function renderFoodResults() {
  const q = norm($('#f-q').value);
  const box = $('#f-results');
  const qWords = q ? q.split(' ') : [];
  let list;
  if (!q) {
    list = food.recent.map(k => allFoods().find(x => x.key === k)).filter(Boolean);
    $('#f-results-title').textContent = list.length ? 'Недавние' : '';
  } else {
    const words = q.split(' ');
    list = allFoods()
      .filter(x => words.every(w => norm(x.name).includes(w)))
      .sort((a, b) => (norm(b.name).startsWith(q) - norm(a.name).startsWith(q)) || a.name.localeCompare(b.name, 'ru'))
      .slice(0, 30);
    $('#f-results-title').textContent = '';
  }
  // Готовые блюда из рецептов — добавляются порцией, удобно для меню на неделю
  const dishes = q ? RECIPES.filter(r => r.nutr && qWords.every(w => norm(r.name).includes(w))).slice(0, 6) : [];
  const dishHtml = dishes.map(r => `<li><button type="button" class="f-item" data-food-recipe="${r.id}">
        <span>${esc(r.name)} <small class="f-tag f-tag-dish">блюдо</small></span>
        <small>${r.nutr.k} ккал, порция</small></button></li>`).join('');
  box.innerHTML = list.length || dishes.length
    ? dishHtml + list.map(x => `<li><button type="button" class="f-item" data-food="${esc(x.key)}">
        <span>${esc(x.name)}${x.src !== 'base' ? ' <small class="f-tag">мой</small>' : ''}</span>
        <small>${x.per100 ? `${x.per100.k} ккал` : ''}</small></button></li>`).join('')
    : q ? `<li class="empty">Не нашлось. <button type="button" class="link-btn" id="f-new">Добавить свой продукт «${esc($('#f-q').value.trim())}»</button></li>` : '';
}

// Блюдо из рецептов → порция в выбранный приём пищи
function addDish(id) {
  const r = RECIPES.find(x => x.id === Number(id));
  if (!r || !r.nutr) return;
  const meal = food.meal || mealByTime();
  const key = addToDiary({ name: r.name, recipeId: r.id, ...r.nutr }, { meal });
  const list = state.diary[key];
  const added = list[list.length - 1];
  closeFood();
  toast(`${whereLabel(key, meal)}: ${r.name}`, 'Отменить', () => {
    state.diary[key] = (state.diary[key] || []).filter(x => x.id !== added.id);
    persist();
    renderDiary();
  });
}

/* ---------- Выбор продукта и вес ---------- */

function selectFood(item) {
  stopScan();
  food.current = { ...item };
  const unknown = !item.per100;
  showFoodStep('weigh');
  $('#f-name').textContent = item.name || 'Новый продукт';
  $('#f-src').textContent = item.src === 'off' ? `Open Food Facts, штрихкод ${item.code}`
    : item.src === 'estimate' ? `Название из Open Food Facts. КБЖУ примерно как у «${item.estimateFrom}» — сверь с упаковкой`
      : item.src === 'base' ? 'Обычный продукт, средние значения'
        : item.code ? `Штрихкод ${item.code}` : 'Мой продукт';
  $('#f-pname-wrap').hidden = !unknown && !!item.name;
  $('#f-pname').value = item.name || '';
  const per = item.per100 || {};
  const show = v => v == null ? '' : String(v).replace('.', ',');
  $('#f-k').value = show(per.k); $('#f-p').value = show(per.p); $('#f-f').value = show(per.f); $('#f-c').value = show(per.c);
  $('#f-per100').classList.toggle('need', unknown || item.src === 'estimate');
  $('#f-per100-hint').hidden = item.src === 'base';
  $('#f-remember-wrap').hidden = item.src === 'base';
  $('#f-remember').checked = true;
  // Вес по умолчанию: 1 шт, порция с упаковки, маленькая упаковка или 100 г
  // Маленькую упаковку (йогурт, батончик) обычно съедают целиком — её и подставляем
  const grams = item.lastGrams || item.piece || item.serving || (item.pack && item.pack <= 250 ? item.pack : 100);
  $('#f-grams').value = String(grams).replace('.', ',');
  const presets = [];
  if (item.piece) presets.push([item.piece, '1 шт'], [item.piece * 2, '2 шт']);
  if (item.serving && item.serving !== item.piece) presets.push([item.serving, 'порция']);
  if (item.pack && item.pack !== item.serving) presets.push([item.pack, 'вся упаковка']);
  [50, 100, 150, 200, 250].forEach(g => presets.push([g, `${g} г`]));
  $('#f-presets').innerHTML = presets.map(([g, label]) =>
    `<button type="button" class="chip" data-grams-preset="${g}">${label}${label.endsWith('г') ? '' : ` (${Math.round(g)} г)`}</button>`).join('');
  renderMealPick();
  updateFoodTotal();
  (unknown ? (item.name ? $('#f-k') : $('#f-pname')) : $('#f-grams')).focus();
}

function readPer100() {
  const k = num($('#f-k').value), p = num($('#f-p').value) || 0, f = num($('#f-f').value) || 0, c = num($('#f-c').value) || 0;
  const kcal = k != null ? k : (p || f || c ? Math.round(p * 4 + f * 9 + c * 4) : null);
  return kcal == null ? null : { k: kcal, p, f, c };
}

function updateFoodTotal() {
  const per = readPer100();
  const g = num($('#f-grams').value);
  const box = $('#f-total');
  if (!per || !g) { box.innerHTML = '<div class="nutr-title muted">Укажи КБЖУ на 100 г и вес</div>'; return; }
  const m = g / 100;
  box.innerHTML = `<div class="nutr-title">Пищевая ценность: ${fmtN(g)} г</div>
    <div class="nutr-row">
      <div><b>${Math.round(per.k * m)}</b><span>ккал</span></div>
      <div><b>${fmt1(per.p * m)}</b><span>белки, г</span></div>
      <div><b>${fmt1(per.f * m)}</b><span>жиры, г</span></div>
      <div><b>${fmt1(per.c * m)}</b><span>углев., г</span></div>
    </div>`;
}

function submitFood(e) {
  e.preventDefault();
  const item = food.current;
  if (!item) return;
  const per = readPer100();
  const g = num($('#f-grams').value);
  const name = ($('#f-pname-wrap').hidden ? item.name : $('#f-pname').value.trim()) || item.name;
  if (!name) { toast('Напиши название продукта'); $('#f-pname').focus(); return; }
  if (!per) { toast('Укажи калорийность на 100 г'); $('#f-k').focus(); return; }
  if (!g) { toast('Укажи вес в граммах'); $('#f-grams').focus(); return; }

  // Запоминаем свой / отсканированный продукт (и исправленные значения)
  let key = item.key;
  if (item.src !== 'base' && $('#f-remember').checked) {
    key = item.code ? 'c:' + item.code : (item.key && item.key.startsWith('m:') ? item.key : 'm:' + newId());
    food.my[key] = { key, code: item.code || null, name, per100: per, piece: item.piece || null,
      serving: item.serving || null, pack: item.pack || null, lastGrams: g, src: item.code ? 'barcode' : 'my' };
  }
  if (key) food.recent = [key, ...food.recent.filter(k => k !== key)].slice(0, 12);
  saveFoods();

  const m = g / 100;
  const meal = food.meal || mealByTime();
  const dkey = addToDiary({
    name, recipeId: null, grams: g, per100: per,
    k: Math.round(per.k * m), p: round1(per.p * m), f: round1(per.f * m), c: round1(per.c * m)
  }, { meal });
  const list = state.diary[dkey];
  const added = list[list.length - 1];
  closeFood();
  toast(`${whereLabel(dkey, meal)}: +${added.k} ккал`, 'Отменить', () => {
    state.diary[dkey] = (state.diary[dkey] || []).filter(x => x.id !== added.id);
    persist();
    renderDiary();
  });
}

// Выбор приёма пищи в окне добавления
function renderMealPick() {
  const day = state.diaryDate || todayKey();
  $('#f-meal-day').textContent = dateLabel(day).toLowerCase() + (isFuture(day) ? ' (план)' : '');
  $('#f-meal').innerHTML = MEALS.map(([id, title]) =>
    `<button type="button" class="chip${food.meal === id ? ' chip-on' : ''}" data-food-meal="${id}" aria-pressed="${food.meal === id}">${title}</button>`).join('');
}

/* ---------- Окно ---------- */

function showFoodStep(step) {
  $('#f-pick').hidden = step !== 'pick';
  $('#f-weigh').hidden = step !== 'weigh';
  $('#f-loading').hidden = step !== 'loading';
}

let foodLastFocus = null;
function openFood(scan, meal) {
  foodLastFocus = document.activeElement;
  food.meal = meal || mealByTime();
  $('#food-modal').hidden = false;
  document.body.style.overflow = 'hidden';
  history.pushState({ food: true }, '', location.pathname + location.search);
  $('#f-q').value = '';
  $('#f-code').value = '';
  showFoodStep('pick');
  renderFoodResults();
  if (scan) startScan(); else $('#f-q').focus();
}

function closeFood() {
  if ($('#food-modal').hidden) return;
  if (history.state && history.state.food) history.back();
  else hideFood();
}

function hideFood() {
  stopScan();
  $('#food-modal').hidden = true;
  document.body.style.overflow = '';
  food.current = null;
  if (foodLastFocus && document.contains(foodLastFocus)) foodLastFocus.focus();
}

window.addEventListener('popstate', e => {
  if (!$('#food-modal').hidden && !(e.state && e.state.food)) hideFood();
});

/* ---------- События ---------- */

document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#open-scan')) return openFood(true);
  const mealAdd = t.closest('[data-meal-add]');
  if (mealAdd) return openFood(false, mealAdd.dataset.mealAdd);
  const mealPick = t.closest('[data-food-meal]');
  if (mealPick) { food.meal = mealPick.dataset.foodMeal; return renderMealPick(); }
  if (t.closest('#open-food')) return openFood(false);
  if (t.closest('#f-close') || t === $('#food-modal')) return closeFood();
  if (t.closest('#f-scan-btn')) return startScan();
  if (t.closest('#f-scan-stop')) return stopScan();
  if (t.closest('#f-back')) { showFoodStep('pick'); renderFoodResults(); return $('#f-q').focus(); }
  if (t.closest('#f-new')) {
    return selectFood({ key: null, name: $('#f-q').value.trim(), per100: null, src: 'my' });
  }
  const dish = t.closest('[data-food-recipe]');
  if (dish) return addDish(dish.dataset.foodRecipe);
  const item = t.closest('[data-food]');
  if (item) {
    const x = allFoods().find(f => f.key === item.dataset.food);
    if (x) selectFood(x);
    return;
  }
  const preset = t.closest('[data-grams-preset]');
  if (preset) { $('#f-grams').value = preset.dataset.gramsPreset; updateFoodTotal(); }
});

$('#f-q').addEventListener('input', renderFoodResults);
$('#f-code-form').addEventListener('submit', e => {
  e.preventDefault();
  const raw = $('#f-code').value.replace(/\s+/g, '');
  const codes = codesFrom(raw);
  if (!codes.length) { toast('Это не похоже на штрихкод: проверь цифры'); return; }
  lookupCodes(codes);
});
['#f-k', '#f-p', '#f-f', '#f-c', '#f-grams'].forEach(sel => $(sel).addEventListener('input', updateFoodTotal));
$('#f-weigh').addEventListener('submit', submitFood);

document.addEventListener('keydown', e => {
  if ($('#food-modal').hidden) return;
  if (e.key === 'Escape') { e.stopPropagation(); closeFood(); }
  if (e.key === 'Tab') {
    const items = $$('#food-modal .sheet :is(button, input):not([hidden])').filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!$('#food-modal .sheet').contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
});

// Вкладку закрыли или свернули — камеру выключаем
document.addEventListener('visibilitychange', () => { if (document.hidden && food.scanning) stopScan(); });
