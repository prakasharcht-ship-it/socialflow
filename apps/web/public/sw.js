// Shows the alerts that Lintel sends to this device. It keeps no pages and no data.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data.json()
  } catch {
    // Browsers want to see a notification for every message, so an unreadable one still shows something.
  }
  const { title = 'Lintel', body = 'Something needs you.', href = '/', tag } = message
  event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', badge: '/badge.png', data: { href }, ...(tag ? { tag, renotify: true } : {}) }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const { href } = event.notification.data ?? {}
  // Only pages of Lintel itself.
  const page = typeof href === 'string' && new URL(href, self.location.origin).origin === self.location.origin ? href : '/'
  event.waitUntil(open(page))
})

async function open(page) {
  const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!open) return self.clients.openWindow(page)
  // The page moves by itself, so changes that are not saved do not get lost.
  open.postMessage({ go: page })
  return open.focus()
}
