// Things that happen in the system and that automations can react to (their triggers).
// Services call emit() after the change is saved; the automation engine subscribes at startup.
// Keeping this separate avoids an import cycle between the services and the engine.

export type HookEvent =
  | { type: 'customer.created'; customerId: number }
  | { type: 'customer.changed'; customerId: number; fields: string[] }
  | { type: 'event.opened'; eventId: number; flowId: number; customerId: number }
  | { type: 'event.entered_state'; eventId: number; flowId: number; customerId: number; stateId: number }
  | { type: 'message.received'; messageId: number; customerId: number | null; channel: number; isNewContact: boolean }
  | { type: 'lead.received'; leadId: number; customerId: number | null; formType: number; source: number };

type Handler = (e: HookEvent) => Promise<void>;
const handlers: Handler[] = [];

export function onHook(h: Handler): void {
  if (!handlers.includes(h)) handlers.push(h);
}

export async function emit(e: HookEvent): Promise<void> {
  for (const h of handlers) {
    try {
      await h(e);
    } catch (err) {
      console.error('automation hook failed', e.type, err);
    }
  }
}
