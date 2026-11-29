import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { publishCareUpdate } from "@/lib/server/care-updates";
import {
  careExpenseErrorResponse,
  createCareExpense,
  listCareExpenses,
} from "@/lib/server/care-expenses-repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  const params = new URL(request.url).searchParams;
  try {
    return Response.json({
      expenses: await listCareExpenses(actorId, {
        groupId: params.get("groupId"),
        photoId: params.get("photoId"),
        start: params.get("start"),
        end: params.get("end"),
      }),
    });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  try {
    const expense = await createCareExpense(actorId, await request.json());
    publishCareUpdate(actorId, { kind: "expenses" });
    return Response.json({ expense }, { status: 201 });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}
