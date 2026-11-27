/** Keep feedback context in a fragment, which does not create another crawlable page. */
export function feedbackTarget(href: string, domain: string) {
  try {
    const url = new URL(href, domain);
    if (url.origin !== new URL(domain).origin || url.pathname !== '/feedback/' || !url.searchParams.has('page')) return null;
    const page = url.searchParams.get('page') ?? '';
    return '/feedback/' + (page ? '#' + new URLSearchParams({ page }).toString() : '');
  } catch { return null; }
}
