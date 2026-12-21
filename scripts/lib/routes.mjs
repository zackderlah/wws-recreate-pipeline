// Route helpers shared by the measure / render / verify scripts.
// A "route" is the source URL path of a page: "/", "/about", "/contact.html", "/news/some-post".
export const urlForRoute = route => (route === '/' || /\.html$/.test(route) ? route : route + '/');
// WWS page slug: the same route without a ".html" extension.
export const canvasSlug = route => (route === '/' ? '/' : route.replace(/\.html$/, ''));
// Stable file-name-safe name used for screenshots.
export const fileSlug = route => (route === '/' ? 'home' : canvasSlug(route).replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/-$/, ''));
