-- Automation action 14 (create customer from the WhatsApp message) and condition source 9 (has customer).
-- The sender's WhatsApp profile name is kept on inbound messages, for action 14.
ALTER TABLE crm_message ADD COLUMN contact_name TEXT;
ALTER TABLE crm_automation_action DROP CONSTRAINT crm_automation_action_action_type_check;
ALTER TABLE crm_automation_action ADD CONSTRAINT crm_automation_action_action_type_check CHECK (action_type BETWEEN 1 AND 14);
ALTER TABLE crm_automation_condition DROP CONSTRAINT crm_automation_condition_source_check;
ALTER TABLE crm_automation_condition ADD CONSTRAINT crm_automation_condition_source_check CHECK (source BETWEEN 1 AND 9);
