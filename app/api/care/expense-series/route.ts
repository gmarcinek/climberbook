import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { publishCareUpdate } from "@/lib/server/care-updates";
import {
  careExpenseErrorResponse,
  createCareExpenseSeries,
  listCareExpenseSeries,
} from "@/lib/server/care-expenses-repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  try {
    return Response.json({ series: await listCareExpenseSeries(actorId) });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;
  try {
    const series = await createCareExpenseSeries(actorId, await request.json());
    publishCareUpdate(actorId, { kind: "expenses" });
    return Response.json({ series }, { status: 201 });
  } catch (error) {
    return careExpenseErrorResponse(error);
  }
}
