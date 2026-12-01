--liquibase formatted sql

--changeset climberbook:055-add-care-expense-confirmed-at
-- Confirmation without a document: the recipient declares that the money
-- arrived (e.g. incoming alimony). Stores when it was confirmed; an entry
-- counts as confirmed with a proof photo or with this timestamp.
alter table care_expenses add column confirmed_at timestamptz;

--rollback alter table care_expenses drop column if exists confirmed_at;
