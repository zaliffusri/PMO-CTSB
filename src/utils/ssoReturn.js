const KEY = 'c360_sso_return';

export function rememberSsoReturn() {
  const path = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  try {
    if (path && path !== '/') sessionStorage.setItem(KEY, path);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Reopen the page that was requested before a Microsoft sign-in. */
export function restoreSsoReturn() {
  const token = new URLSearchParams(window.location.search).get('sso_token');
  if (!token) return;
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!path || !path.startsWith('/') || path.startsWith('//')) return;
    const url = new URL(path, window.location.origin);
    if (url.origin !== window.location.origin) return;
    url.searchParams.set('sso_token', token);
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* storage unavailable */
  }
}
