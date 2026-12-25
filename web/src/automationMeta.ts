// Labels for the automation enums (crm_automation.trigger_type, crm_automation_action.action_type, ...).
import { CUSTOMER_FIELDS } from './types';

export interface Condition {
  source: number;
  field_name: string | null;
  step_seq: number | null;
  operator: number;
  value: string | null;
}
export interface Action {
  id?: number;
  seq: number;
  action_type: number;
  params: Record<string, any> | null;
  next_seq: number | null;
  on_failure: number | null;
  condition_logic: number | null;
  then_seq: number | null;
  else_seq: number | null;
  conditions: Condition[];
}
export interface AutomationDef {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
  trigger_type: number;
  flow_id: number | null;
  state_id: number | null;
  field_name: string | null;
  offset_amount: number | null;
  offset_unit: number | null;
  condition_logic: number;
  max_steps_per_run: number;
  loop_ack_by_user_id: number | null;
  loop_ack_at: string | null;
  new_contacts_only: boolean;
  channel: number | null;
  lead_form_type: number | null;
  lead_source: number | null;
  conditions: Condition[];
  actions: Action[];
}

export const TRIGGERS: Record<number, string> = {
  1: 'אירוע נפתח',
  2: 'אירוע נכנס למצב',
  3: 'לקוח נוצר',
  4: 'שדה בלקוח השתנה',
  5: 'מבוסס זמן',
  6: 'הודעה התקבלה',
  7: 'פנייה התקבלה',
};

export const ACTIONS: Record<number, string> = {
  1: 'עדכון שדה בלקוח',
  2: 'מעבר מצב באירוע',
  3: 'פתיחת אירוע',
  4: 'מייל',
  5: 'וואטסאפ',
  7: 'התראה למשתמש',
  8: 'webhook',
  9: 'המתנה',
  10: 'תנאי (IF)',
  11: 'שיוך אחראי',
  12: 'סיום',
  13: 'המתנה לתשובה',
  14: 'יצירת לקוח',
};
// Types that work only when a message (trigger 6) or a lead (trigger 7) started the run.
export const CONTACT_ONLY_ACTIONS = new Set([14]);
// Types that need an event in the run (triggers 1, 2).
export const EVENT_ONLY_ACTIONS = new Set([2, 11]);

export const SOURCES: Record<number, string> = {
  1: 'שדה בלקוח',
  2: 'שדה באירוע',
  3: 'מצב נוכחי של אירוע',
  4: 'תוצאת צעד',
  5: 'מספר ביצועים של צעד',
  6: 'טקסט התשובה',
  7: 'הכפתור שנלחץ',
  8: 'האם ענה',
  9: 'יש לקוח',
};

export const OPERATORS: Record<number, string> = {
  1: 'שווה',
  2: 'שונה',
  3: 'גדול',
  4: 'קטן',
  8: 'גדול או שווה',
  5: 'ריק',
  6: 'לא ריק',
  7: 'מכיל',
};

export const CUSTOMER_FIELD_OPTIONS = [
  { value: 'id', label: 'מזהה' },
  ...CUSTOMER_FIELDS.map((f) => ({ value: f.key, label: f.label })),
  { value: 'created_at', label: 'תאריך יצירה' },
  { value: 'updated_at', label: 'תאריך עדכון' },
];
export const CUSTOMER_DATE_FIELDS = [
  { value: 'birth_date', label: 'תאריך לידה' },
  { value: 'created_at', label: 'תאריך יצירה' },
  { value: 'updated_at', label: 'תאריך עדכון' },
];
export const EVENT_FIELD_OPTIONS = [
  { value: 'opened_date', label: 'תאריך פתיחה' },
  { value: 'owner_user_id', label: 'אחראי (מזהה משתמש)' },
  { value: 'flow_id', label: 'סדרה (מזהה)' },
];

export const RUN_STATUS: Record<number, { label: string; cls: string }> = {
  1: { label: 'ממתינה', cls: 'orange' },
  2: { label: 'רצה', cls: '' },
  3: { label: 'הצליחה', cls: 'green' },
  4: { label: 'נכשלה', cls: 'red' },
};
export const STEP_STATUS: Record<number, { label: string; cls: string }> = {
  1: { label: 'ממתין', cls: 'orange' },
  2: { label: 'בוצע', cls: 'green' },
  3: { label: 'נכשל', cls: 'red' },
  4: { label: 'דולג', cls: 'gray' },
};

export function defaultParams(type: number, trigger: number): Record<string, any> | null {
  switch (type) {
    case 1:
      return { field: 'notes', value: '' };
    case 2:
      return { to_state: null };
    case 3:
      return { flow: null, start_state: null };
    case 4:
      return { to: '{customer.email}', subject: '', body: '' };
    case 7:
      return { user: 'owner', text: '' };
    case 8:
      return { url: 'https://', method: 'POST', body: null };
    case 9:
      return { amount: 1, unit: 'days' };
    case 11:
      return { mode: 'fixed', user: null };
    case 12:
      return { result: 'success' };
    case 5:
      return { to: '{customer.phone}', kind: 'text', text: '' };
    case 13:
      return { amount: 1, unit: 'days' };
    case 14:
      return { first_name: trigger === 7 ? '{lead.name}' : '{message.name}' };
    default:
      return null;
  }
}

export const VARIABLES_HINT =
  'משתנים: {customer.first_name} {customer.last_name} {customer.phone} {customer.email} ... {event.flow} {event.state} {owner.full_name}. בטריגר הודעה: {message.phone} {message.name} {message.body}. בטריגר פנייה: {lead.name} {lead.phone} {lead.email} {lead.message} {lead.campaign}';
