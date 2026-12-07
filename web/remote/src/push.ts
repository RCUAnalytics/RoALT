import { toB64Url } from "./crypto";
import { kvGet, kvSet } from "./storage";
import { RpcError, type RemoteManager } from "./transport";

const INBOX_DB = "roalt-inbox";
const INBOX_STORE = "kv";
const INBOX_KEY = "items";
const VAPID_KEY = "vapid";
const ALERT_PCS_KEY = "alertPcs";

export type InboxItem = { pc: string; title: string; body: string; at: number };

export function alertsBlocker(ua: string, standalone: boolean, hasApis: boolean): string | null {
  if (/iPhone|iPad/.test(ua) && !standalone) return "On iPhone and iPad, add this dashboard to the Home Screen and open it from there to get alerts.";
  return hasApis ? null : "This browser can't show alerts.";
}

export function alertsBlockerHere(): string | null {
  const hasApis = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return alertsBlocker(navigator.userAgent, matchMedia("(display-mode: standalone)").matches, hasApis);
}

export function withPc(list: string[], pcId: string, on: boolean): string[] {
  const rest = list.filter((p) => p !== pcId);
  return on ? [...rest, pcId] : rest;
}

export async function alertPcs(): Promise<string[]> {
  const list = await kvGet(ALERT_PCS_KEY);
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string") : [];
}

async function vapidKeys(): Promise<CryptoKeyPair> {
  const stored = await kvGet(VAPID_KEY);
  if (stored && (stored as CryptoKeyPair).privateKey instanceof CryptoKey) return stored as CryptoKeyPair;
  const made = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  await kvSet(VAPID_KEY, made);
  return made;
}

function friendly(err: unknown): never {
  if (err instanceof RpcError && err.code === "bad_request") throw new Error("Update RoALT on this PC to get alerts on this device.");
  throw err;
}

async function sendSubscription(manager: RemoteManager, pcId: string): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const vapid = await vapidKeys();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(await crypto.subtle.exportKey("raw", vapid.publicKey)) }));
  const key = (name: PushEncryptionKeyName) => toB64Url(new Uint8Array(sub.getKey(name) ?? new ArrayBuffer(0)));
  const { d } = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  await manager.rpc(pcId, { op: "pushSubscribe", endpoint: sub.endpoint, p256dh: key("p256dh"), auth: key("auth"), vapid: d });
}

export async function enableAlerts(manager: RemoteManager, pcId: string): Promise<string[]> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for this site. Allow them in the browser's site settings.");
  await sendSubscription(manager, pcId).catch(friendly);
  const next = withPc(await alertPcs(), pcId, true);
  await kvSet(ALERT_PCS_KEY, next);
  return next;
}

export async function disableAlerts(manager: RemoteManager | null, pcId: string): Promise<string[]> {
  if (manager) await manager.rpc(pcId, { op: "pushUnsubscribe" }).catch(friendly);
  const next = withPc(await alertPcs(), pcId, false);
  await kvSet(ALERT_PCS_KEY, next);
  if (next.length === 0 && "serviceWorker" in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  }
  return next;
}

export async function resyncAlerts(manager: RemoteManager, pcId: string): Promise<string[]> {
  if (Notification.permission !== "granted") return disableAlerts(manager, pcId).catch(() => disableAlerts(null, pcId));
  try {
    await sendSubscription(manager, pcId);
  } catch (err) {
    if (err instanceof RpcError && (err.code === "alerts_off" || err.code === "bad_request")) return disableAlerts(null, pcId);
  }
  return alertPcs();
}

function inboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(INBOX_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(INBOX_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function readInbox(): Promise<InboxItem[]> {
  const db = await inboxDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(INBOX_STORE, "readonly").objectStore(INBOX_STORE).get(INBOX_KEY);
    req.onsuccess = () => {
      db.close();
      resolve(Array.isArray(req.result) ? req.result : []);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearInbox(): Promise<void> {
  const db = await inboxDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INBOX_STORE, "readwrite");
    tx.objectStore(INBOX_STORE).delete(INBOX_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}
