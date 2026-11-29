/**
 * In-process broadcast of calendar data changes, pushed to clients over SSE.
 * Channels are keyed per user so shared calendars can fan out to every
 * subscriber later; a multi-instance deployment would swap this for
 * Postgres LISTEN/NOTIFY without changing the clients.
 */
export type CareUpdate = {
  kind: "events" | "expenses";
  /** First and last affected day (YYYY-MM-DD); missing = unknown, refresh all. */
  start?: string;
  end?: string;
};

type Listener = (update: CareUpdate) => void;

// globalThis keeps the channel map alive across dev hot reloads.
const globalStore = globalThis as typeof globalThis & {
  __careUpdateChannels?: Map<string, Set<Listener>>;
};
const channels = (globalStore.__careUpdateChannels ??= new Map());

export function subscribeCareUpdates(userId: string, listener: Listener) {
  const listeners = channels.get(userId) ?? new Set();
  listeners.add(listener);
  channels.set(userId, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) channels.delete(userId);
  };
}

export function publishCareUpdate(userId: string, update: CareUpdate) {
  channels.get(userId)?.forEach((listener: Listener) => {
    try {
      listener(update);
    } catch {
      // A broken stream must not fail the mutation that triggered it.
    }
  });
}

/** Bounds of the affected days taken from a mutation payload. */
export function dateBounds(
  dates: Array<string | undefined | null> | undefined,
): Pick<CareUpdate, "start" | "end"> {
  const valid = (dates ?? []).filter(
    (date): date is string => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date),
  );
  if (!valid.length) return {};
  return {
    start: valid.reduce((a, b) => (a < b ? a : b)),
    end: valid.reduce((a, b) => (a > b ? a : b)),
  };
}

/** Convenience: publish an events change derived from event payloads. */
export function publishCareEventsChanged(
  userId: string,
  events: Array<{ date?: string | null } | undefined> | undefined,
) {
  publishCareUpdate(userId, {
    kind: "events",
    ...dateBounds(events?.map((event) => event?.date)),
  });
}
