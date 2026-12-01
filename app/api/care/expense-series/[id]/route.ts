import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { publishCareUpdate } from "@/lib/server/care-updates";
import {
  careExpenseErrorResponse,
  deleteCareExpenseSeries,
  updateCareExpenseSeries,
} from "@/lib/server/care-expenses-repository";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, context: Context) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  const { id } = await context.params;
  try {
    const series = await updateCareExpenseSeries(actorId, id, await request.json());
    publishCareUpdate(actorId, { kind: "expenses" });
    return Response.json({ series });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  const { id } = await context.params;
  try {
    await deleteCareExpenseSeries(actorId, id);
    publishCareUpdate(actorId, { kind: "expenses" });
    return new Response(null, { status: 204 });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}
