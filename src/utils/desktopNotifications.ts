// Native Windows / Browser Desktop & Service Worker Notification Utility

const PREF_STORAGE_KEY = 'smart_hosto_desktop_notif_enabled';
const PREF_EVENT = 'smart-hosto-notif-pref-changed';

export type DesktopNotifPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function isDesktopNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getDesktopNotificationPermission(): DesktopNotifPermission {
  if (!isDesktopNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function isDesktopNotificationsEnabled(): boolean {
  if (getDesktopNotificationPermission() !== 'granted') return false;
  try {
    const saved = localStorage.getItem(PREF_STORAGE_KEY);
    return saved !== 'false';
  } catch {
    return true;
  }
}

export function setDesktopNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(PREF_STORAGE_KEY, String(enabled));
  } catch {}
  window.dispatchEvent(new CustomEvent(PREF_EVENT, { detail: { enabled } }));
}

export function subscribeDesktopNotificationPref(callback: () => void): () => void {
  window.addEventListener(PREF_EVENT, callback);
  return () => window.removeEventListener(PREF_EVENT, callback);
}

export async function toggleDesktopNotifications(): Promise<{
  enabled: boolean;
  permission: DesktopNotifPermission;
}> {
  if (!isDesktopNotificationSupported()) {
    return { enabled: false, permission: 'unsupported' };
  }

  const currentPerm = Notification.permission;
  if (currentPerm === 'denied') {
    return { enabled: false, permission: 'denied' };
  }

  if (currentPerm === 'granted') {
    const next = !isDesktopNotificationsEnabled();
    setDesktopNotificationsEnabled(next);
    return { enabled: next, permission: 'granted' };
  }

  // Request permission on explicit user click
  const result = await Notification.requestPermission();
  if (result === 'granted') {
    setDesktopNotificationsEnabled(true);
    await sendDesktopNotification({
      title: 'SmartHosto SIH — Alertes activées',
      body: 'Vous recevrez désormais les alertes cliniques urgentes sur ce poste.',
      tag: 'smarthosto-notif-activated',
      severity: 'info',
    });
    return { enabled: true, permission: 'granted' };
  }

  return { enabled: false, permission: result };
}

export interface DesktopNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  severity?: 'critical' | 'warning' | 'info';
  data?: {
    targetModule?: string;
    targetTab?: string;
    targetId?: string;
    alertId?: string;
  };
}

export async function sendDesktopNotification(payload: DesktopNotificationPayload): Promise<boolean> {
  if (!isDesktopNotificationsEnabled()) return false;

  const options: NotificationOptions = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag || `smarthosto-${Date.now()}`,
    requireInteraction: payload.severity === 'critical',
    data: {
      ...(payload.data || {}),
      severity: payload.severity || 'info',
    },
  };

  try {
    // Prefer ServiceWorkerRegistration.showNotification (works natively in Windows PWA / MS Store)
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(payload.title, options);
        return true;
      }
    }
  } catch {
    // Fallback to window.Notification below
  }

  try {
    const notif = new Notification(payload.title, options);
    notif.onclick = () => {
      window.focus();
      if (payload.data?.targetModule) {
        window.dispatchEvent(
          new CustomEvent('change-module', {
            detail: {
              module: payload.data.targetModule,
              tab: payload.data.targetTab,
              itemId: payload.data.targetId,
              alertId: payload.data.alertId,
            },
          })
        );
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}
