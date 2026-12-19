const prefix = 'paper-replay-' + self.registration.scope + '-';
const cacheName = prefix + 'v12-research';
const assets = ['index.html', 'paper.css', 'app.mjs', 'reflection.mjs', 'account.mjs', 'daily.mjs','cloud.mjs','warrants.mjs','history.json', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', ...['engine', 'rules', 'money', 'combinations', 'positions', 'accounting','ticket'].map(name => 'engine/' + name + '.js')];
if (new URL(self.location.href).searchParams.get('account') !== 'standalone')
  assets.push(...['language.css','i18n.mjs','en-copy.mjs','en-catalog.mjs','en-text.mjs'].map(file=>'../assets/'+file));
const urls = new Set(assets.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets.map(path => new Request(path, {cache: 'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const shell = request.mode === 'navigate' && (url.pathname === new URL(self.registration.scope).pathname || url.pathname === new URL('index.html', self.registration.scope).pathname);
  if (shell && new URL(self.location.href).searchParams.get('account') === 'standalone') return;
  if (!shell && !urls.has(url.href)) return;
  const key = shell ? new URL('index.html', self.registration.scope).href : url.href;
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(key)) || fetch(request)));
});
