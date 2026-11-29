--liquibase formatted sql

--changeset climberbook:052-add-care-expense-wards
-- Wards (podopieczni) the expense was made for. Empty array = the user's own
-- expense. Stored as a jsonb array of ward uuids; no FK because wards live in
-- a jsonb profile document.
alter table care_expenses
  add column ward_ids jsonb not null default '[]'::jsonb;

--rollback alter table care_expenses drop column if exists ward_ids;
