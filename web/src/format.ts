export function fmtDate(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  return d.toLocaleDateString('he-IL');
}

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '';
  return new Date(v).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
}
