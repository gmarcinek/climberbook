import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { queryPostgres } from "@/lib/server/postgres";

// Bridge while care shares the Next.js login with training: the signed-in app user is mirrored
// into care.users (same id). This is the only place care code reads public.app_users; it goes
// away when care gets its own Entra login.
export async function ensureCareUser(userId: string) {
  await queryPostgres(
    `
      insert into care.users as care_user (id, email, display_name, access_role, created_at)
      select id, email, display_name, access_role, created_at
      from public.app_users
      where id = $1
      on conflict (id) do update set
        email = excluded.email,
        display_name = excluded.display_name,
        access_role = excluded.access_role,
        updated_at = now()
      where (care_user.email, care_user.display_name, care_user.access_role)
        is distinct from (excluded.email, excluded.display_name, excluded.access_role)
    `,
    [userId],
  );
}

export async function getCareActorId(request: Request): Promise<string | Response> {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  await ensureCareUser(actorId);
  return actorId;
}
