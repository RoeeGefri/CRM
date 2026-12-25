// Work that runs after the response was sent (automation steps, WhatsApp webhook processing).
// On a long-running server it simply runs on the next tick. On Vercel the function would freeze
// once it answered, so the Vercel entry (vercel.ts) swaps in a runner that keeps it alive (waitUntil).
type Runner = (work: () => Promise<unknown>) => void;

let runner: Runner = (work) => {
  setImmediate(() => void work());
};

export function setBackgroundRunner(r: Runner): void {
  runner = r;
}

export function background(label: string, fn: () => Promise<unknown>): void {
  runner(() => fn().catch((e) => console.error(label, e)));
}
