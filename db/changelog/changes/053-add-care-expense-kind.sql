--liquibase formatted sql

--changeset climberbook:053-add-care-expense-kind
-- Kind of the money entry: a regular expense or an alimony payment. An alimony
-- payment with a photo (payment confirmation or handover) counts as confirmed;
-- without one it is only declared.
alter table care_expenses
  add column kind text not null default 'expense'
  constraint care_expenses_kind_check check (kind in ('expense', 'alimony'));

--rollback alter table care_expenses drop column if exists kind;
