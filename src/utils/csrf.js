export function readCsrfCookie() {
  if (typeof document === 'undefined') return '';
  const match = document.cookie
    .split(';')
    .map(s => s.trim())
    .find(s => s.startsWith('cbit_csrf='));
  return match ? decodeURIComponent(match.slice('cbit_csrf='.length)) : '';
}

export async function getCsrfToken() {
  let token = readCsrfCookie();
  if (token) return token;
  try {
    const res = await fetch('/api/realtime/csrf-token', { credentials: 'include' });
    const data = await res.json();
    token = data?.csrfToken || readCsrfCookie() || '';
  } catch {
    token = '';
  }
  return token;
}

export async function getCsrfHeaders(extra = {}) {
  const token = await getCsrfToken();
  return token ? { ...extra, 'x-csrf-token': token } : { ...extra };
}
