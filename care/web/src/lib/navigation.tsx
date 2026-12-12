/* Next.js-compatible navigation primitives on top of React Router, so the ported components keep
 * their `href` links and `router.push/replace` calls unchanged. */
import { forwardRef, type AnchorHTMLAttributes, type ReactNode } from "react";
import {
  Link as RouterLink,
  useLocation,
  useNavigate,
  useSearchParams as useRouterSearchParams,
} from "react-router";

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
  children?: ReactNode;
};

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, replace, scroll: _scroll, prefetch: _prefetch, ...props },
  ref,
) {
  // Backend routes (/auth/*) and absolute URLs need a full page load.
  if (/^([a-z]+:)?\/\//i.test(href) || href.startsWith("/auth/")) {
    return <a ref={ref} href={href} {...props} />;
  }
  return <RouterLink ref={ref} to={href} replace={replace} {...props} />;
});

type NavigateOptions = { scroll?: boolean };

export function useRouter() {
  const navigate = useNavigate();
  const location = useLocation();

  const go = (href: string, replace: boolean, options?: NavigateOptions) => {
    const nextPath = new URL(href, window.location.href).pathname;
    navigate(href, { replace });
    // Like Next.js: moving to another page starts at the top unless scroll: false.
    if (options?.scroll !== false && nextPath !== location.pathname) {
      window.scrollTo(0, 0);
    }
  };

  return {
    push: (href: string, options?: NavigateOptions) => go(href, false, options),
    replace: (href: string, options?: NavigateOptions) => go(href, true, options),
    back: () => navigate(-1),
    forward: () => navigate(1),
    // Server components do not exist here; data is refreshed through react-query.
    refresh: () => {},
    prefetch: (_href: string) => {},
  };
}

export function useSearchParams(): URLSearchParams {
  return useRouterSearchParams()[0];
}

export function usePathname(): string {
  return useLocation().pathname;
}
