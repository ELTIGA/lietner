/** PKCE binds the code to this browser. Also require that this tab started the redirect. */
const PENDING_GOOGLE = 'lietner-google-start';
const MAX_AGE = 15 * 60_000;

export function rememberGoogleRedirect(): void {
  sessionStorage.setItem(PENDING_GOOGLE, String(Date.now()));
}

/** Consume the result once and remove the code or provider error before telemetry starts. */
export function takeGoogleCallback(): string | null {
  const url = new URL(location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('code');
  const failed = url.searchParams.has('error') || hash.has('error');
  if (!code && !failed) return null;
  for (const key of ['code', 'error', 'error_code', 'error_description', 'error_uri']) url.searchParams.delete(key);
  if (hash.has('error')) url.hash = '';
  history.replaceState(history.state, '', url);
  try {
    const started = Number(sessionStorage.getItem(PENDING_GOOGLE));
    sessionStorage.removeItem(PENDING_GOOGLE);
    const elapsed = Date.now() - started;
    if (!failed && code && started > 0 && elapsed >= 0 && elapsed < MAX_AGE) return code;
  } catch {
    // The browser blocked storage or the redirect came back in a different context.
  }
  return '';
}
