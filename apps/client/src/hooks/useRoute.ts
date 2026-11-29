import { useCallback, useEffect, useState } from 'react';

export type AppRoute = 'home' | 'tasks' | 'models' | 'settings';

export function parseRouteFromPath(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase();
  if (normalized === '/tasks') return 'tasks';
  if (normalized === '/models') return 'models';
  if (normalized === '/settings') return 'settings';
  return 'home';
}

export function routeToPath(route: AppRoute): string {
  return route === 'home' ? '/' : `/${route}`;
}

export function useRoute(): { route: AppRoute; navigate: (next: AppRoute) => void } {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseRouteFromPath(window.location.pathname) : 'home'
  );

  useEffect(() => {
    const onPopState = (): void => {
      setRoute(parseRouteFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    const nextPath = routeToPath(next);
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({ route: next }, '', nextPath);
    }
    setRoute(next);
  }, []);

  return { route, navigate };
}
