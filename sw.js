'use strict';

// Сервис-воркер: хранит копию файлов приложения, чтобы оно работало без интернета.
//
// Стратегия «сначала из кэша, потом обновить»: страница открывается мгновенно из копии,
// а в фоне скачиваются свежие файлы. Если что-то изменилось, страница получает сообщение
// и предлагает обновиться. Номер версии вручную менять больше не нужно — только если
// поменялся сам список FILES.
const CACHE = 'iz-holodilnika-v6';
const FONT_CACHE = 'iz-holodilnika-fonts'; // шрифт Golos Text с Google Fonts: качаем один раз и храним
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'recipes.js', 'nutrition.js', 'foods.js', 'scanner.js', 'settings.js', 'week.js', 'reminders.js',
  'manifest.json', 'icon-192.png', 'icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== FONT_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

let notified = false;
async function notifyUpdate() {
  if (notified) return;
  notified = true;
  setTimeout(() => { notified = false; }, 10000); // одно сообщение на одну пачку изменений
  // Ждём, пока страница загрузится и начнёт слушать сообщения
  await new Promise(r => setTimeout(r, 1500));
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  list.forEach(c => c.postMessage('updated'));
}

// Скачать свежую версию, положить в кэш и сообщить, если файл изменился
async function revalidate(request, cached) {
  const fresh = await fetch(request, { cache: 'no-cache' });
  if (!fresh || !fresh.ok || fresh.type === 'opaque') return fresh;
  const cache = await caches.open(CACHE);
  const changed = cached
    ? (await cached.clone().text()) !== (await fresh.clone().text())
    : false;
  await cache.put(request, fresh.clone());
  if (changed) await notifyUpdate();
  return fresh;
}

// Нажали на уведомление (таймер или напоминание о еде) — открываем приложение
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const tab = (e.notification.data && e.notification.data.tab) || '';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if ('focus' in c) {
        if (tab) c.postMessage({ type: 'open-tab', tab });
        return c.focus();
      }
    }
    return self.clients.openWindow('./index.html' + (tab ? '?tab=' + tab : ''));
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Шрифт: файлы не меняются, поэтому сначала из кэша, а в сеть — только в первый раз
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    e.respondWith(caches.open(FONT_CACHE).then(async cache => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return; // остальные чужие сайты не трогаем

  // Открытие страницы (в т.ч. по ссылке с #recipe-12) — всегда из index.html
  const key = req.mode === 'navigate' ? new Request(new URL('index.html', self.registration.scope)) : req;

  e.respondWith((async () => {
    const cached = await caches.match(key, { ignoreSearch: true });
    // Копия нужна для сравнения: сам cached уйдёт странице, и читать его второй раз нельзя
    const update = revalidate(key, cached && cached.clone()).catch(() => null);
    if (cached) {
      e.waitUntil(update);
      return cached;
    }
    const fresh = await update;
    return fresh || (await caches.match('index.html')) || Response.error();
  })());
});
