--liquibase formatted sql

--changeset climberbook:care-002-add-users-invitation
-- Accounts created by an invitation: who invited them and when. Sign-in stays open in Entra;
-- only e-mails present in care.users may use the app (CARE_ALLOW_SIGNUP=false).
alter table care.users add column invited_by uuid references care.users (id) on delete set null;
alter table care.users add column invited_at timestamptz;

--rollback alter table care.users drop column if exists invited_at;
--rollback alter table care.users drop column if exists invited_by;
