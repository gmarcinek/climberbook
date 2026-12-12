--liquibase formatted sql

--changeset climberbook:058-move-care-to-own-schema splitStatements:false rollbackSplitStatements:false
-- Alternating Care (with its platform shell) gets its own schema, user table and role, so it can
-- later move to a separate database. Data is moved in place (alter table ... set schema).
-- care.users keeps the same UUIDs as public.app_users, so no owner ids change.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'care_app') then
    create role care_app nologin;
  end if;
end
$$;

create schema care;

create table care.users (
  id uuid primary key,
  email text not null,
  display_name text not null default '',
  access_role text not null default 'member' check (access_role in ('member', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
declare
  moved_table text;
  fk record;
begin
  foreach moved_table in array array[
    'care_caregivers', 'care_event_ranges', 'care_expense_series', 'care_expenses',
    'care_photo_consents', 'care_photos', 'care_plans', 'care_user_avatars', 'care_wards',
    'platform_friendships', 'platform_friendship_access_grants',
    'platform_friendship_notifications', 'platform_wall_posts', 'platform_wall_comments',
    'platform_wall_post_likes'
  ] loop
    execute format('alter table public.%I set schema care', moved_table);
  end loop;

  -- Copy only the users referenced by care data, then repoint every FK from app_users to care.users.
  for fk in
    select c.conrelid::regclass as tbl, c.conname, a.attname as col, pg_get_constraintdef(c.oid) as def
    from pg_constraint c
    join pg_class r on r.oid = c.conrelid
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid = 'public.app_users'::regclass
      and r.relnamespace = 'care'::regnamespace
  loop
    execute format(
      'insert into care.users (id, email, display_name, access_role, created_at)
       select u.id, u.email, u.display_name, u.access_role, u.created_at
       from public.app_users u
       where u.id in (select %I from %s)
       on conflict (id) do nothing',
      fk.col, fk.tbl
    );
    execute format('alter table %s drop constraint %I', fk.tbl, fk.conname);
    execute format(
      'alter table %s add constraint %I %s',
      fk.tbl, fk.conname, regexp_replace(fk.def, '(public\.)?app_users\(', 'care.users(')
    );
  end loop;
end
$$;

grant usage on schema care to care_app;
grant select, insert, update, delete on all tables in schema care to care_app;
grant usage, select on all sequences in schema care to care_app;
alter default privileges in schema care grant select, insert, update, delete on tables to care_app;
alter default privileges in schema care grant usage, select on sequences to care_app;
revoke all on all tables in schema care from climberbook_app;
-- Bridge while both apps share one Next.js host; revoked when care runs on its own identity.
grant care_app to climberbook_app;

--rollback revoke care_app from climberbook_app;
--rollback do $$ declare fk record; t text; begin for fk in select c.conrelid::regclass as tbl, c.conname, pg_get_constraintdef(c.oid) as def from pg_constraint c where c.contype = 'f' and c.confrelid = 'care.users'::regclass loop execute format('alter table %s drop constraint %I', fk.tbl, fk.conname); execute format('alter table %s add constraint %I %s', fk.tbl, fk.conname, regexp_replace(fk.def, '(care\.)?users\(', 'public.app_users(')); end loop; foreach t in array array['care_caregivers', 'care_event_ranges', 'care_expense_series', 'care_expenses', 'care_photo_consents', 'care_photos', 'care_plans', 'care_user_avatars', 'care_wards', 'platform_friendships', 'platform_friendship_access_grants', 'platform_friendship_notifications', 'platform_wall_posts', 'platform_wall_comments', 'platform_wall_post_likes'] loop execute format('alter table care.%I set schema public', t); execute format('grant select, insert, update, delete on table public.%I to climberbook_app', t); execute format('revoke all on table public.%I from care_app', t); end loop; end $$;
--rollback alter default privileges in schema care revoke all on tables from care_app;
--rollback alter default privileges in schema care revoke all on sequences from care_app;
--rollback drop table care.users;
--rollback drop schema care;
--rollback drop role care_app;
