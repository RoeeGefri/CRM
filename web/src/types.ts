export interface User {
  id: number;
  full_name: string;
  email: string;
  role: number; // 1 admin, 2 user
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  partner_id?: string | null; // Digital Frame: the partner in the business system
}

export const ROLE_LABEL: Record<number, string> = { 1: 'מנהל', 2: 'משתמש' };

export interface Customer {
  id: number;
  first_name: string;
  last_name: string;
  birth_date: string | null;
  id_number: string | null;
  phone: string | null;
  email: string | null;
  gender: number | null;
  city: string | null;
  street: string | null;
  zip_code: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export const GENDER_LABEL: Record<number, string> = { 1: 'זכר', 2: 'נקבה' };

export type FieldKind = 'text' | 'date' | 'phone' | 'email' | 'gender' | 'notes';
export const CUSTOMER_FIELDS: { key: keyof Customer; label: string; kind: FieldKind; required?: boolean }[] = [
  { key: 'first_name', label: 'שם', kind: 'text', required: true },
  { key: 'last_name', label: 'שם משפחה', kind: 'text', required: true },
  { key: 'birth_date', label: 'תאריך לידה', kind: 'date' },
  { key: 'id_number', label: 'ת״ז', kind: 'text' },
  { key: 'phone', label: 'טלפון', kind: 'phone' },
  { key: 'email', label: 'מייל', kind: 'email' },
  { key: 'gender', label: 'מגדר', kind: 'gender' },
  { key: 'city', label: 'עיר', kind: 'text' },
  { key: 'street', label: 'רחוב', kind: 'text' },
  { key: 'zip_code', label: 'מיקוד', kind: 'text' },
  { key: 'notes', label: 'הערות', kind: 'notes' },
];

export interface Flow {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
}
export interface FlowState {
  id: number;
  flow_id: number;
  name: string;
  is_start: boolean;
  is_end: boolean;
}
export interface FlowTransition {
  id: number;
  flow_id: number;
  from_state_id: number;
  to_state_id: number;
}
export interface FlowFull extends Flow {
  states: FlowState[];
  transitions: FlowTransition[];
}

export interface EventRow {
  id: number;
  customer_id: number;
  flow_id: number;
  opened_date: string;
  owner_user_id: number | null;
  flow_name: string;
  current_state_id: number;
  current_state_name: string;
  current_state_is_end: boolean;
  customer_name: string;
  owner_name: string | null;
}
export interface HistoryRow {
  id: number;
  seq: number;
  to_state_id: number;
  to_state_name: string;
  from_state_name: string | null;
  changed_at: string;
  changed_by_name: string | null;
  is_canceled: boolean;
  canceled_at: string | null;
  canceled_by_name: string | null;
}
export interface UserOption {
  id: number;
  full_name: string;
}

export interface Reminder {
  id: number;
  customer_id: number | null;
  event_id: number | null;
  notes: string;
  remind_at: string;
  status: number; // 1 waiting, 2 fired, 3 canceled
  customer_name: string | null;
  flow_name: string | null;
}
export const REMINDER_STATUS: Record<number, { label: string; cls: string }> = {
  1: { label: 'ממתינה', cls: 'orange' },
  2: { label: 'קפצה', cls: 'green' },
  3: { label: 'בוטלה', cls: 'gray' },
};

export interface Lead {
  id: number;
  form_type: number;
  source: number;
  campaign: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  message: string | null;
  customer_id: number | null;
  customer_name: string | null;
  created_at: string;
}
export const LEAD_FORM: Record<number, string> = { 1: 'טופס באתר', 2: 'טופס בגוגל', 3: 'טופס במטא' };
export const LEAD_SOURCE: Record<number, string> = { 1: 'ממומן בגוגל', 2: 'ממומן במטא', 3: 'אחר' };

// crm_message.channel
export const CHANNEL: Record<number, string> = { 1: 'וואטסאפ', 2: 'אינסטגרם', 3: 'פייסבוק' };
