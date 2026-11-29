import {
  CareEventValidationError,
  toggleCareEventDates,
} from "@/lib/server/care-event-range-repository";
import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { dateBounds, publishCareUpdate } from "@/lib/server/care-updates";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  try {
    const payload = (await request.json()) as { dates?: string[] };
    const events = await toggleCareEventDates(actorId, payload);
    publishCareUpdate(actorId, { kind: "events", ...dateBounds(payload?.dates) });
    return Response.json({ events });
  } catch (error) {
    if (error instanceof CareEventValidationError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Care range toggle failed", error);
    return Response.json(
      { error: "Nie udało się zaktualizować zakresu." },
      { status: 500 },
    );
  }
}
