export type DesktopNotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

interface BrowserNotificationLike {
  onclick: (() => void) | null;
  close?: () => void;
}

interface BrowserNotificationCtorLike {
  permission: 'granted' | 'denied' | 'default';
  requestPermission: () => Promise<'granted' | 'denied' | 'default'>;
  new (title: string, options?: { body?: string; tag?: string }): BrowserNotificationLike;
}

function getNotificationCtor(
  override?: BrowserNotificationCtorLike | null
): BrowserNotificationCtorLike | null {
  if (override !== undefined) return override;
  if (typeof window === 'undefined' || !('Notification' in window)) return null;
  return (window as unknown as { Notification?: BrowserNotificationCtorLike }).Notification ?? null;
}

export function getDesktopNotificationPermission(
  ctorOverride?: BrowserNotificationCtorLike | null
): DesktopNotificationPermissionState {
  const Ctor = getNotificationCtor(ctorOverride);
  if (!Ctor) return 'unsupported';
  return Ctor.permission ?? 'default';
}

export async function requestDesktopNotificationPermission(
  ctorOverride?: BrowserNotificationCtorLike | null
): Promise<DesktopNotificationPermissionState> {
  const Ctor = getNotificationCtor(ctorOverride);
  if (!Ctor) return 'unsupported';
  if (Ctor.permission === 'granted' || Ctor.permission === 'denied') {
    return Ctor.permission;
  }
  try {
    return await Ctor.requestPermission();
  } catch {
    return Ctor.permission ?? 'denied';
  }
}

export function showDesktopAlertNotification(opts: {
  title: string;
  body: string;
  symbol: string;
  tag?: string;
  onFocusChart?: (symbol: string) => void;
  focusWindow?: () => void;
  ctorOverride?: BrowserNotificationCtorLike | null;
}): BrowserNotificationLike | null {
  const Ctor = getNotificationCtor(opts.ctorOverride);
  if (!Ctor || Ctor.permission !== 'granted') {
    return null;
  }
  try {
    const notif = new Ctor(opts.title, {
      body: opts.body,
      ...(opts.tag ? { tag: opts.tag } : {}),
    });
    notif.onclick = () => {
      try {
        if (opts.focusWindow) {
          opts.focusWindow();
        } else if (typeof window !== 'undefined' && typeof window.focus === 'function') {
          window.focus();
        }
        opts.onFocusChart?.(opts.symbol);
        notif.close?.();
      } catch {
        // never throw on click handler
      }
    };
    return notif;
  } catch {
    return null;
  }
}
