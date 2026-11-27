'use strict';

/* ==========================================================================
   Напоминания о приёмах пищи.
   Сайт может показать уведомление, только пока он открыт или свёрнут, —
   закрытую вкладку браузер не будит. Поэтому есть и второй путь: файл
   календаря (.ics) с ежедневными событиями, их напоминания приходят всегда.
   ========================================================================== */

const REM_DEFAULT = {
  on: false,
  meals: { breakfast: true, lunch: true, snack: false, dinner: true },
  times: { breakfast: '08:00', lunch: '13:00', snack: '16:30', dinner: '19:00' }
};
const remSaved = load('reminders', {});
const rem = {
  on: !!remSaved.on,
  meals: { ...REM_DEFAULT.meals, ...(remSaved.meals || {}) },
  times: { ...REM_DEFAULT.times, ...(remSaved.times || {}) }
};
const remFired = load('remFired', {}); // приём пищи → день, когда уже напомнили
const REM_LATE_MIN = 30;               // если опоздали больше чем на полчаса — уже не напоминаем

const canNotify = () => 'Notification' in window;
const saveRem = () => save('reminders', rem);

function remBody(meal) {
  const list = (state.diary[todayKey()] || []).filter(it => entryMeal(it) === meal);
  return list.length
    ? `В плане: ${list.map(it => it.name).join(', ')}`
    : 'Ничего не запланировано. Открой приложение, чтобы добавить.';
}

async function showReminder(meal, test = false) {
  const title = `${MEAL_NAME[meal]}, ${rem.times[meal]}`;
  const body = test ? 'Так будет выглядеть напоминание. ' + remBody(meal) : remBody(meal);
  // Приложение на экране — хватит сообщения внутри
  if (!document.hidden && !test) {
    toast(`${title}. ${body}`, 'Открыть', () => { state.diaryDate = todayKey(); showTab('kbju'); });
  }
  if (!canNotify() || Notification.permission !== 'granted') return false;
  const opts = { body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'meal-' + meal, data: { tab: 'kbju' }, vibrate: [200, 100, 200] };
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
    return true;
  } catch { return false; }
}

function checkReminders() {
  if (!rem.on) return;
  const now = new Date();
  const today = todayKey();
  MEALS.forEach(([meal]) => {
    if (!rem.meals[meal] || remFired[meal] === today) return;
    const [h, m] = rem.times[meal].split(':').map(Number);
    const due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    const late = (now - due) / 60000;
    if (late < 0) return;
    remFired[meal] = today;
    save('remFired', remFired);
    if (late <= REM_LATE_MIN) showReminder(meal);
  });
}

// Файл календаря: по событию на каждый включённый приём пищи, повтор каждый день
function downloadIcs() {
  const on = MEALS.filter(([m]) => rem.meals[m]);
  if (!on.length) { toast('Включи хотя бы один приём пищи'); return; }
  const d = new Date();
  const ymd = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Iz holodilnika//Meal reminders//RU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  on.forEach(([meal, title]) => {
    const [h, m] = rem.times[meal].split(':');
    lines.push('BEGIN:VEVENT',
      `UID:meal-${meal}-${h}${m}@iz-holodilnika`, // тот же файл ещё раз — то же событие, без дублей
      `DTSTAMP:${stamp}`,
      `DTSTART:${ymd}T${h}${m}00`,
      'DURATION:PT15M',
      'RRULE:FREQ=DAILY',
      `SUMMARY:${title}`,
      'DESCRIPTION:Из холодильника',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:PT0M', 'END:VALARM',
      'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'napominaniya-o-ede.ics';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('Файл скачан — открой его, чтобы добавить напоминания в календарь');
}

function renderReminders() {
  $('#rem-on').checked = rem.on;
  $('#rem-list').innerHTML = MEALS.map(([meal, title]) => `<div class="rem-row${rem.meals[meal] ? '' : ' is-off'}">
      <label class="check"><input type="checkbox" data-rem-meal="${meal}" ${rem.meals[meal] ? 'checked' : ''}> ${title}</label>
      <input type="time" data-rem-time="${meal}" value="${rem.times[meal]}" aria-label="Время: ${title.toLowerCase()}" ${rem.meals[meal] ? '' : 'disabled'}>
    </div>`).join('');
  $('#rem-list').classList.toggle('is-off', !rem.on);
  const st = $('#rem-status');
  if (!canNotify()) st.textContent = 'Этот браузер не умеет показывать уведомления — используй календарь.';
  else if (Notification.permission === 'denied') st.textContent = 'Уведомления запрещены в настройках браузера для этого сайта. Разреши их там или используй календарь.';
  else if (rem.on && Notification.permission !== 'granted') st.textContent = 'Нужно разрешить уведомления: нажми «Проверить».';
  else st.textContent = '';
}

async function askPermission() {
  if (!canNotify()) return false;
  if (Notification.permission !== 'default') return Notification.permission === 'granted';
  try { return (await Notification.requestPermission()) === 'granted'; } catch { return false; }
}

$('#rem-on').addEventListener('change', async () => {
  rem.on = $('#rem-on').checked;
  saveRem();
  if (rem.on) await askPermission();
  renderReminders();
  toast(rem.on ? 'Напоминания включены' : 'Напоминания выключены');
});
$('#rem-list').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.remMeal) rem.meals[t.dataset.remMeal] = t.checked;
  if (t.dataset.remTime && t.value) {
    rem.times[t.dataset.remTime] = t.value;
    // Новое время ещё впереди — сегодня напомним снова
    const [h, m] = t.value.split(':').map(Number);
    const n = new Date();
    if (h * 60 + m > n.getHours() * 60 + n.getMinutes() && remFired[t.dataset.remTime] === todayKey()) {
      delete remFired[t.dataset.remTime];
      save('remFired', remFired);
    }
  }
  saveRem();
  renderReminders();
});
document.addEventListener('click', async e => {
  if (e.target.closest('#rem-test')) {
    const ok = await askPermission();
    renderReminders();
    const meal = mealByTime();
    if (ok && await showReminder(meal, true)) toast('Уведомление отправлено');
    else toast('Уведомление не показано: браузер не дал разрешения');
  }
  if (e.target.closest('#rem-ics')) downloadIcs();
  if (e.target.closest('#open-settings') || e.target.closest('#h-settings')) renderReminders();
});

// Нажали на уведомление — сервис-воркер просит открыть нужную вкладку
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'open-tab' && e.data.tab) {
      if (e.data.tab === 'kbju') state.diaryDate = todayKey();
      showTab(e.data.tab);
    }
  });
}
{
  const tab = new URLSearchParams(location.search).get('tab');
  if (tab && $(`#tab-${CSS.escape(tab)}`)) showTab(tab);
}

renderReminders();
checkReminders();
setInterval(checkReminders, 20000);
document.addEventListener('visibilitychange', checkReminders);
