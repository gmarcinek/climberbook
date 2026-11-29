--liquibase formatted sql

--changeset climberbook:051-move-expense-events-to-care-expenses
-- Expense calendar events become care_expenses: one per event group, dated on
-- its first day. The group's first photo (usually the receipt) stays linked.
insert into care_expenses (
  id, owner_user_id, group_id, photo_id, spent_date, spent_time, amount,
  currency, name, description, payer, created_at, updated_at
)
select
  gen_random_uuid(),
  ranges.owner_user_id,
  null,
  (
    select photos.id from care_photos photos
    where photos.owner_user_id = ranges.owner_user_id
      and photos.group_id = ranges.group_id
    order by photos.created_at
    limit 1
  ),
  ranges.start_date,
  case
    when jsonb_typeof(ranges.style -> 'startTime') = 'number'
      then (ranges.style ->> 'startTime')::numeric::smallint
  end,
  case
    when jsonb_typeof(ranges.style -> 'amount') = 'number'
      then greatest(round((ranges.style ->> 'amount')::numeric, 2), 0)
    else 0
  end,
  'PLN',
  ranges.name,
  ranges.description,
  null,
  ranges.created_at,
  ranges.updated_at
from (
  select distinct on (owner_user_id, group_id) *
  from care_event_ranges
  where event_type = 'EXPENSE'
  order by owner_user_id, group_id, start_date
) ranges;

update care_photos photos
set group_id = null
where exists (
  select 1 from care_event_ranges ranges
  where ranges.owner_user_id = photos.owner_user_id
    and ranges.group_id = photos.group_id
    and ranges.event_type = 'EXPENSE'
);

delete from care_event_ranges where event_type = 'EXPENSE';

--rollback insert into care_event_ranges (id, owner_user_id, group_id, start_date, end_date, event_type, issuer, name, description, style)
--rollback select gen_random_uuid(), owner_user_id, replace(gen_random_uuid()::text, '-', ''), spent_date, spent_date + 1, 'EXPENSE', 'Admin', name, description,
--rollback   jsonb_build_object('background', '#2E7D32', 'color', '#ffffff', 'amount', amount)
--rollback from care_expenses where spent_date is not null and group_id is null and currency = 'PLN';
--rollback delete from care_expenses where spent_date is not null and group_id is null and currency = 'PLN';
