import { getExperimentalActorId } from "@/lib/server/experimental-actor";
import { subscribeCareUpdates } from "@/lib/server/care-updates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Azure App Service drops idle connections after ~4 minutes.
const PING_INTERVAL_MS = 25_000;

/** SSE stream with calendar change notifications for the signed-in user. */
export async function GET(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== "string") return actorId;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let isClosed = false;
      const write = (chunk: string) => {
        if (isClosed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          isClosed = true;
        }
      };
      const unsubscribe = subscribeCareUpdates(actorId, (update) =>
        write(`data: ${JSON.stringify(update)}\n\n`),
      );
      const ping = setInterval(() => write(": ping\n\n"), PING_INTERVAL_MS);
      const close = () => {
        if (isClosed) return;
        isClosed = true;
        clearInterval(ping);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already torn down by the client.
        }
      };
      request.signal.addEventListener("abort", close);
      write(": connected\n\n");
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
