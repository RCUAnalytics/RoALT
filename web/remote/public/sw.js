const INBOX_DB = "roalt-inbox";
const INBOX_STORE = "kv";
const INBOX_KEY = "items";
const INBOX_MAX = 50;

function inboxDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(INBOX_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(INBOX_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function remember(item) {
  const db = await inboxDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(INBOX_STORE, "readwrite");
    const store = tx.objectStore(INBOX_STORE);
    const req = store.get(INBOX_KEY);
    req.onsuccess = () => store.put([item, ...(Array.isArray(req.result) ? req.result : [])].slice(0, INBOX_MAX), INBOX_KEY);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ type: "inbox" });
}

function readPush(data) {
  try {
    const m = data ? data.json() : {};
    return { pc: String(m.pc ?? ""), title: String(m.title ?? "RoALT"), body: String(m.body ?? ""), at: Number(m.at) || Date.now() };
  } catch {
    return { pc: "", title: "RoALT", body: "", at: Date.now() };
  }
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const item = readPush(event.data);
  event.waitUntil(
    Promise.all([
      remember(item).catch(() => {}),
      self.registration.showNotification(item.title, { body: item.body, tag: item.pc || "roalt", renotify: true, icon: "/icon.svg", data: { pc: item.pc } }),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const pc = (event.notification.data && event.notification.data.pc) || "";
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (open.length > 0) {
        open[0].postMessage({ type: "openPc", pc });
        return open[0].focus();
      }
      return self.clients.openWindow(pc ? `/?pc=${encodeURIComponent(pc)}` : "/");
    })(),
  );
});
