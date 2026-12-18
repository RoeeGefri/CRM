import { notFound } from '../errors.js';

export function parseId(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw notFound('הפריט');
  return n;
}
