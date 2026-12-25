/**
 * Shows a notification and says whether it worked. Phones only allow this through the service worker:
 * `new Notification()` throws there.
 */
export async function notify(title: string, body: string, path: string): Promise<boolean> {
  // Without `renotify`, a second alert for a resort replaces the first one silently.
  const options = { body, icon: '/icon.svg', tag: path, renotify: true, data: { path } };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.active) await registration.showNotification(title, options);
    else new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

const ALERT_PAUSE_MS = 6 * 60 * 60 * 1000;

/** The last alert sent for a resort, with every kind of reason since the pause began. */
export interface SentAlert {
  at: number;
  kinds: string[];
}

/** What to remember when an alert is due now, or null during the pause. A new kind of reason ends the pause. */
export function nextAlert(last: SentAlert | number | undefined, kinds: string[], now: number): SentAlert | null {
  // Earlier versions saved only the time.
  const { at, kinds: known } = typeof last === 'object' ? last : { at: last ?? 0, kinds };
  if (now - at >= ALERT_PAUSE_MS) return { at: now, kinds };
  return kinds.some((kind) => !known.includes(kind)) ? { at: now, kinds: [...new Set([...known, ...kinds])] } : null;
}
