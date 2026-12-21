-- Digital Frame installation: the users are the partners of the business system (public.partners,
-- Supabase Auth). crm_user mirrors them so every "changed_by" / owner keeps pointing at crm_user.
-- No foreign key to public.partners: that table belongs to the other system and is only read.
ALTER TABLE crm_user ADD COLUMN partner_id UUID UNIQUE;
