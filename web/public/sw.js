// Service worker: keeps the app itself available without a connection, so
// RackLog opens in a hall or at the crag. It does not cache any data. Every
// /api request still needs the server.

const CACHE = 'racklog-shell-v1'

self.addEventListener('install', () => self.skipWaiting())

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
