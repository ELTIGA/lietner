/**
 * Sign-in and sync are optional and switched on by environment variables. Without them
 * (local development, preview deploys) the app is guest-only and never loads the Supabase SDK.
 */
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || undefined;
export const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || undefined;
export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || undefined;
export const GOOGLE_OAUTH = import.meta.env.VITE_GOOGLE_OAUTH === 'true';

export const syncAvailable = !!(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);

/** Fixed so a stored session can be detected before the SDK loads (the default key depends on the URL). */
export const AUTH_STORAGE_KEY = 'lietner-auth';

export function hasStoredSession(): boolean {
  try {
    return localStorage.getItem(AUTH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** The user saved with the stored session, read without the SDK (and without the network). */
export function storedSessionUser(): { id: string; email?: string } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null') as { user?: { id?: unknown; email?: unknown } } | null;
    const id = stored?.user?.id;
    return typeof id === 'string' ? { id, email: typeof stored?.user?.email === 'string' ? stored.user.email : undefined } : null;
  } catch {
    return null;
  }
}

/** The installed iOS home-screen app, where Google's sign-in popup is unreliable. */
export function isIosStandalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

let passkeySupport: Promise<boolean> | undefined;

/** Check only when an account control is opened. An unavailable Auth service never blocks email. */
export function passkeysEnabled(): Promise<boolean> {
  if (!syncAvailable || !window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) return Promise.resolve(false);
  passkeySupport ??= fetch(`${SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY! },
    signal: AbortSignal.timeout?.(6000),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error('Auth settings unavailable');
      return (await response.json()).passkeys_enabled === true;
    })
    .catch(() => {
      passkeySupport = undefined;
      return false;
    });
  return passkeySupport;
}
