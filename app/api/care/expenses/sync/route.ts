import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { publishCareUpdate } from "@/lib/server/care-updates";
import {
  careExpenseErrorResponse,
  syncCareExpenses,
} from "@/lib/server/care-expenses-repository";

export const runtime = "nodejs";

// Body: { groupId | photoId, expenses: [...] } — replaces the expense list of
// one event or one photo (used by the event and photo forms).
export async function PUT(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  try {
    const expenses = await syncCareExpenses(actorId, await request.json());
    publishCareUpdate(actorId, { kind: "expenses" });
    return Response.json({ expenses });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}
