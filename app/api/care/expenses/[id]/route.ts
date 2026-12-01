import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { publishCareUpdate } from "@/lib/server/care-updates";
import {
  careExpenseErrorResponse,
  deleteCareExpense,
  updateCareExpense,
} from "@/lib/server/care-expenses-repository";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, context: Context) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  const { id } = await context.params;
  try {
    const expense = await updateCareExpense(actorId, id, await request.json());
    publishCareUpdate(actorId, { kind: "expenses" });
    return Response.json({ expense });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  const { id } = await context.params;
  try {
    await deleteCareExpense(actorId, id, new URL(request.url).searchParams.get("code"));
    publishCareUpdate(actorId, { kind: "expenses" });
    return new Response(null, { status: 204 });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}
