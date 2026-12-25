// The app's routes start with /api/. Vercel may hand over the original path (/admin/crm/api/...)
// or the rewritten one (/api/crm?p=...); both become /api/<path>?<rest of the query>.
export function toAppUrl(raw: string): string {
  const u = new URL(raw, 'http://x');
  const site = u.pathname.match(/^\/admin\/crm(\/api\/.*)$/);
  if (site) return site[1] + u.search;
  if (u.pathname === '/api/crm' || u.pathname === '/api/crm/') {
    const p = u.searchParams.get('p') ?? '';
    u.searchParams.delete('p');
    const q = u.searchParams.toString();
    return `/api/${p.replace(/^\/+/, '')}${q ? `?${q}` : ''}`;
  }
  return u.pathname + u.search;
}
