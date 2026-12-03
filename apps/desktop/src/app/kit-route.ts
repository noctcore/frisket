import { type AnyRoute, createRoute, lazyRouteComponent } from '@tanstack/react-router';

/**
 * The dev-only component kit at `/kit`. The router adds it only when `import.meta.env.DEV` is
 * true, so a release build folds the call away and the kit never reaches the bundle.
 */
export function kitRoute(parent: AnyRoute) {
  return createRoute({
    getParentRoute: () => parent,
    path: 'kit',
    component: lazyRouteComponent(() => import('../kit/KitScreen.tsx'), 'KitScreen'),
  });
}
