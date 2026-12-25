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

// For <input type="datetime-local">, in the browser's time zone, without seconds.
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
