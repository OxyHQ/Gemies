/** The app shell: Expo's default single-page `index.html`, as far as the Worker reads it. */
export const SHELL =
  '<!doctype html><html lang="en"><head><title>Gemies</title></head><body><div id="root"></div></body></html>';

/**
 * The asset binding with `not_found_handling = "none"`: the shell at `/`, the files given, and a
 * 404 for everything else.
 */
export function assets(files: Record<string, string> = {}) {
  const all: Record<string, string> = { '/': SHELL, ...files };
  return {
    ASSETS: {
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        const body = all[pathname];
        if (body === undefined) return new Response(null, { status: 404 });
        const type = pathname === '/' ? 'text/html; charset=utf-8' : 'application/octet-stream';
        return new Response(body, { headers: { 'content-type': type, etag: '"shell"' } });
      },
    },
  };
}
