-- Stage 8: Instagram and Facebook messages, in the same inbox as WhatsApp.
-- There the other side has no phone, only an id that Meta gives for the sender.
ALTER TABLE crm_message DROP CONSTRAINT crm_message_channel_check;
ALTER TABLE crm_message ADD CONSTRAINT crm_message_channel_check CHECK (channel IN (1, 2, 3));  -- 1 WhatsApp, 2 Instagram, 3 Facebook
ALTER TABLE crm_message ADD COLUMN sender_id TEXT;                                               -- channels 2, 3 only
ALTER TABLE crm_message ALTER COLUMN phone DROP NOT NULL;                                        -- channel 1 only
ALTER TABLE crm_message ADD CONSTRAINT crm_message_contact_check
  CHECK (CASE WHEN channel = 1 THEN phone IS NOT NULL AND sender_id IS NULL ELSE phone IS NULL AND sender_id IS NOT NULL END);
CREATE INDEX crm_message_sender ON crm_message (channel, sender_id, created_at DESC) WHERE sender_id IS NOT NULL;

-- Saved when a conversation is linked to the customer.
ALTER TABLE crm_customer ADD COLUMN instagram_id TEXT UNIQUE;
ALTER TABLE crm_customer ADD COLUMN facebook_id TEXT UNIQUE;

-- Trigger 6 is now "message received", optionally only from one channel (empty = every channel).
-- Automations that already exist were made for WhatsApp, so they stay on WhatsApp.
ALTER TABLE crm_automation ADD COLUMN channel SMALLINT CHECK (channel IN (1, 2, 3));
UPDATE crm_automation SET channel = 1 WHERE trigger_type = 6;
