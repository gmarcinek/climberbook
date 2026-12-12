import { getCareActorId } from "@/lib/server/care-actor";
import { getPlatformUserById } from "@/lib/server/platform-user";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const actorId = await getCareActorId(request);
  if (typeof actorId !== "string") return actorId;

  const user = await getPlatformUserById(actorId);
  if (!user) {
    return Response.json(
      { error: "Nie znaleziono profilu użytkownika." },
      { status: 404 },
    );
  }

  return Response.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      apps: [
        {
          id: "alternating-care",
          label: "Alternating Care",
          href: "/alternating-care",
        },
      ],
    },
  });
}
