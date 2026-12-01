--liquibase formatted sql

--changeset climberbook:054-add-care-expense-series
-- Recurring money entries (rent, loan, insurance, alimony…): one series
-- generates one care_expenses row per month on its day of the month. Generated
-- rows are ordinary expenses afterwards; editing the series only replaces its
-- future rows that have no confirmation yet. Months whose row was deleted by
-- hand are remembered in skipped_months so they are not generated again.
create table care_expense_series (
  id uuid primary key,
  owner_user_id uuid not null references app_users(id) on delete cascade,
  kind text not null default 'expense' check (kind in ('expense', 'alimony')),
  name text not null default '',
  description text not null default '',
  category text not null default '',
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'PLN' check (currency ~ '^[A-Z]{3}$'),
  payer text,
  recipient text,
  ward_ids jsonb not null default '[]'::jsonb,
  alimony_basis text check (alimony_basis in ('court', 'voluntary')),
  day_of_month smallint not null check (day_of_month between 1 and 31),
  -- First day of the first and of the last month (NULL = open-ended).
  start_month date not null check (extract(day from start_month) = 1),
  end_month date check (end_month is null or extract(day from end_month) = 1),
  skipped_months jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_month is null or end_month >= start_month)
);

create index care_expense_series_by_owner on care_expense_series(owner_user_id);

-- category: flat category key ('' = none). period_month: the month an alimony
-- or recurring payment is for. recipient: who received the money (subject id).
alter table care_expenses
  add column series_id uuid references care_expense_series(id) on delete set null,
  add column period_month date check (period_month is null or extract(day from period_month) = 1),
  add column category text not null default '',
  add column recipient text,
  add column alimony_basis text check (alimony_basis in ('court', 'voluntary'));

create unique index care_expenses_by_series_month
  on care_expenses(series_id, period_month)
  where series_id is not null;

grant select, insert, update, delete on table care_expense_series to climberbook_app;

--rollback revoke select, insert, update, delete on table care_expense_series from climberbook_app;
--rollback drop index if exists care_expenses_by_series_month;
--rollback alter table care_expenses drop column if exists alimony_basis, drop column if exists recipient, drop column if exists category, drop column if exists period_month, drop column if exists series_id;
--rollback drop table if exists care_expense_series;
