export function fmtDate(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  return d.toLocaleDateString('he-IL');
}

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '';
  return new Date(v).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
}

// Q14: phones are stored international (972501234567) and shown local (050-1234567).
export function fmtPhone(v: string | null | undefined): string {
  if (!v) return '';
  if (v.startsWith('972')) {
    const local = `0${v.slice(3)}`;
    return local.length === 10 ? `${local.slice(0, 3)}-${local.slice(3)}` : local;
  }
  return `+${v}`;
}

export const customerName = (c: { first_name: string; last_name: string }) => `${c.first_name} ${c.last_name}`;
