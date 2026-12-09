import { QueryClient } from '@tanstack/react-query';
import { createRouter } from '@tanstack/react-router';
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query';
import { ErrorView } from './components/ErrorView';
import { NotFound } from './components/NotFound';
import { routeTree } from './routeTree.gen';

/**
 * TanStack Start calls getRouter() to build the app. The QueryClient is created here
 * and passed to every route as context, so loaders can prefetch into the same cache
 * the components read from.
 */
export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Data younger than this is served from cache without a refetch.
        staleTime: 10_000,
        retry: 1,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    // Start loading a route's data when the user hovers or focuses a link to it.
    defaultPreload: 'intent',
    // Let TanStack Query decide freshness; the router shouldn't cache loader results itself.
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: ErrorView,
    defaultNotFoundComponent: () => <NotFound />,
    scrollRestoration: true,
  });

  // Official Router <-> Query integration: provides the QueryClient to React
  // (QueryClientProvider) and wires it into the router's lifecycle.
  setupRouterSsrQueryIntegration({ router, queryClient });

  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
