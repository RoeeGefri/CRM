// Leads in automations: trigger 7 (lead received). Action 14 (create customer) is in whatsapp/automation.ts.
import { query } from '../db.js';
import { ENABLED_TRIGGERS, TRIGGER, type Automation } from '../automations/definition.js';
import { addHookHandler } from '../automations/engine.js';

let registered = false;
export function registerLeadAutomations() {
  if (registered) return;
  registered = true;
  ENABLED_TRIGGERS.add(TRIGGER.LEAD_RECEIVED);
  addHookHandler(async (e) => {
    if (e.type !== 'lead.received') return null;
    const automations = await query<Automation>(
      `SELECT * FROM crm_automation WHERE is_active AND trigger_type = $1
         AND (lead_form_type IS NULL OR lead_form_type = $2) AND (lead_source IS NULL OR lead_source = $3) ORDER BY id`,
      [TRIGGER.LEAD_RECEIVED, e.formType, e.source],
    );
    return { automations, customerId: e.customerId, eventId: null, extra: { leadId: e.leadId } };
  });
}
