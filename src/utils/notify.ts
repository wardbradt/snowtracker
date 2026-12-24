/**
 * Shows a notification and says whether it worked. Phones only allow this through the service worker:
 * `new Notification()` throws there.
 */
export async function notify(title: string, body: string, path: string): Promise<boolean> {
  const options = { body, icon: '/icon.svg', tag: path, data: { path } };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.active) await registration.showNotification(title, options);
    else new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}
