// Keep replay share links and query parameters out of the settings URL.
const key = 'simeet.companyReturn';

export function companySettingsPath() {
  const { pathname, search, hash } = window.location;
  try {
    const id = Date.now().toString(36);
    sessionStorage.setItem(key, JSON.stringify({ id, path: pathname + search + hash }));
    return `/account/company?entry=${id}`;
  } catch {
    return '/account/company?entry=menu';
  }
}

export function companyReturnPath(entry: string | null): string | null {
  if (!entry) return null;
  try {
    const source = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (source?.id !== entry) return null;
    const url = new URL(source.path, window.location.origin);
    if (url.origin === window.location.origin && !url.pathname.startsWith('//')) {
      return url.pathname + url.search + url.hash;
    }
  } catch {
    // Storage may be disabled.
  }
  return null;
}
