--liquibase formatted sql

--changeset climberbook:care-001-add-users-entra-oid
-- Immutable Entra External ID object id (oid); care accounts are matched by it, never by e-mail.
alter table care.users add column entra_oid text;
create unique index users_entra_oid_key on care.users (entra_oid) where entra_oid is not null;

--rollback drop index if exists care.users_entra_oid_key;
--rollback alter table care.users drop column if exists entra_oid;
