import { createContext, useContext, useEffect, useState } from "react";
import { Outlet } from "react-router";
import { loginUrl } from "@lib/auth";

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  role: "member" | "admin";
  apps: Array<{ id: string; label: string; href: string }>;
};

const CurrentUserContext = createContext<CurrentUser | null>(null);

export function useCurrentUser() {
  const user = useContext(CurrentUserContext);
  if (!user) throw new Error("useCurrentUser must be used inside RequireUser");
  return user;
}

/** Renders the signed-in part of the app; anonymous visitors go to /login. */
export function RequireUser() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/platform/me", { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) {
          window.location.replace(`/login?${new URLSearchParams({ returnTo: currentPath() })}`);
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as { user: CurrentUser };
        if (!cancelled) setUser(payload.user);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) {
    return (
      <main style={{ padding: 32 }}>
        <p>Nie udało się wczytać konta.</p>
        <a href={loginUrl(currentPath())}>Zaloguj się ponownie</a>
      </main>
    );
  }
  if (!user) return null;
  return (
    <CurrentUserContext.Provider value={user}>
      <Outlet />
    </CurrentUserContext.Provider>
  );
}

function currentPath() {
  return window.location.pathname + window.location.search;
}
