export function loginUrl(returnTo = window.location.pathname + window.location.search) {
  return `/auth/login?${new URLSearchParams({ returnTo })}`;
}

// The session lives in an httpOnly cookie set by the API; logging out also ends the Entra session.
export function signOut(_options?: { callbackUrl?: string }) {
  window.location.href = "/auth/logout";
}
