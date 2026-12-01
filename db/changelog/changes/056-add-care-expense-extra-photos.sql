--liquibase formatted sql

--changeset climberbook:056-add-care-expense-extra-photos
-- An expense can have several proofs (receipt pages, transfer screenshots).
-- photo_id stays the main proof that confirms the entry; further proof photo
-- ids are kept here in order and cleaned up when a photo is deleted.
alter table care_expenses
  add column extra_photo_ids jsonb not null default '[]'::jsonb;

--rollback alter table care_expenses drop column if exists extra_photo_ids;
