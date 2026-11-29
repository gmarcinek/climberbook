--liquibase formatted sql

--changeset climberbook:050-add-care-expenses
-- An expense is dated on its own (spent_date, optionally spent_time in minutes
-- since midnight) and/or loosely linked to an event group; without its own date
-- it takes the date of that event. group_id has no FK because event ranges are
-- rewritten on every edit; expenses are removed when the group's last day goes.
create table care_expenses (
  id uuid primary key,
  owner_user_id uuid not null references app_users(id) on delete cascade,
  group_id text,
  photo_id uuid references care_photos(id) on delete set null,
  spent_date date,
  spent_time smallint check (spent_time between 0 and 1439),
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'PLN' check (currency ~ '^[A-Z]{3}$'),
  name text not null default '',
  description text not null default '',
  -- Caregiver subject id (self:<id>, caregiver:<id>, other:<id>); NULL = not set.
  payer text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (spent_date is not null or group_id is not null),
  check (spent_time is null or spent_date is not null)
);

create index care_expenses_by_owner_date on care_expenses(owner_user_id, spent_date);
create index care_expenses_by_owner_group on care_expenses(owner_user_id, group_id);
create index care_expenses_by_owner_photo on care_expenses(owner_user_id, photo_id);

grant select, insert, update, delete on table care_expenses to climberbook_app;

--rollback revoke select, insert, update, delete on table care_expenses from climberbook_app;
--rollback drop table if exists care_expenses;
