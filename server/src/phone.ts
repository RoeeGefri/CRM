// Q14: phones are stored as digits in international format and shown in local format.
// 050-1234567 -> 972501234567. +44 20 1234 5678 -> 442012345678.
export function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (!digits) return '';
  if (input.trim().startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0')) return `972${digits.slice(1)}`;
  return digits;
}
