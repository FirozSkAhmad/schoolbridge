/** The build this copy of the staff app came from (the hash in its file name), or null in development. */
export const appBuild = new URL(import.meta.url).pathname.match(/\/index-([\w-]+)\.js$/)?.[1] ?? null;

/** Throw away the copy of the app the browser saved for offline use, and load the current one. */
export async function loadLatestApp() {
  try {
    const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(registrations.map((r) => r.unregister()));
    if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
  } finally {
    location.reload();
  }
}

/**
 * The server has a newer app than the one running here (the saved copy was not replaced in time).
 * Reload with the current one, at most once per server build so it can never loop.
 */
export function reloadIfOutdated(serverBuild: string | null | undefined) {
  if (!serverBuild || !appBuild || serverBuild === appBuild) return false;
  try {
    if (sessionStorage.getItem('sb.reloadedFor') === serverBuild) return false;
    sessionStorage.setItem('sb.reloadedFor', serverBuild);
  } catch {
    return false;
  }
  void loadLatestApp();
  return true;
}
