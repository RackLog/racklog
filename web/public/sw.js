// Service worker: keeps the app itself available without a connection, so
// RackLog opens in a hall or at the crag. On install it stores every file of
// the build, including pages and the scanner that were never opened.
//
// It does not touch /api. What the app knows about gear without a connection
// lives in IndexedDB, see src/offline.

// Never read: vite.config.ts replaces it with a hash of the build, so a new build
// installs a new worker and stores its files.
const _BUILD = '__BUILD__'
const CACHE = 'racklog-shell-v2'

async function precache() {
  const response = await fetch('/precache.json', { cache: 'no-store' })
  if (!response.ok) return
  const { files } = await response.json()
  const cache = await caches.open(CACHE)

  const stored = new Set((await cache.keys()).map((request) => new URL(request.url).pathname))
  // Files under /assets never change; everything else is fetched again.
  const wanted = files.filter((file) => !file.startsWith('/assets/') || !stored.has(file))
  await Promise.all(
    wanted.map((file) => cache.add(new Request(file, { cache: 'reload' })).catch(() => undefined)),
  )

  // Drop the hashed files of earlier builds.
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/assets/') && !files.includes(path)) await cache.delete(request)
  }
}

self.addEventListener('install', (event) => {
  // A failed download must not block the update; files are also stored as
  // they are requested.
  event.waitUntil(
    precache()
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

async function store(request, response) {
  if (response.ok) (await caches.open(CACHE)).put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/api/')) return

  // Files under /assets have a content hash in their name and never change.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((hit) => hit ?? fetch(request).then((res) => store(request, res))),
    )
    return
  }

  // Everything else, including the page itself: prefer the network so updates
  // arrive at once, and fall back to the last copy when offline.
  event.respondWith(
    fetch(request)
      .then((response) => store(request, response))
      .catch(async () => (await caches.match(request)) ?? (await caches.match('/')) ?? Response.error()),
  )
})
