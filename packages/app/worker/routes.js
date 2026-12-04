import APP_ROUTES from './app-routes.generated.js';

const ROUTES = APP_ROUTES.map(({ namedRegex, routeKeys }) => ({
  pattern: new RegExp(namedRegex),
  params: Object.entries(routeKeys),
}));

/**
 * What a dynamic segment's value must look like, where the screen does not take just anything.
 * `app/…/[username]` sits at the root, so the router gives it every one-segment path; its address
 * is an `@handle` (`src/shared/routing/agent-address.ts`), and anything else is not a page.
 */
const PARAM_SHAPES = { username: /^(?:@|%40)./i };

/** Whether a screen in `app/` claims this path. */
export function isAppRoute(pathname) {
  return ROUTES.some(({ pattern, params }) => {
    const match = pattern.exec(pathname);
    return (
      match !== null &&
      params.every(([group, name]) => PARAM_SHAPES[name]?.test(match.groups[group]) ?? true)
    );
  });
}
