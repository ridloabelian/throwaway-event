export type RoomUpdateKind =
  | "event_updated"
  | "room_wiped"
  | "attendee_joined"
  | "attendee_removed"
  | "itinerary_updated"
  | "poll_updated"
  | "expense_updated"
  | "photo_updated";

export interface RoomEventMessage {
  slug: string;
  kind: RoomUpdateKind;
  timestamp: number;
}

export type RoomEventListener = (message: RoomEventMessage) => void;

const globalForPubSub = globalThis as typeof globalThis & {
  __throwawayRoomSubscribers?: Map<string, Set<RoomEventListener>>;
};

function getSubscriberMap(): Map<string, Set<RoomEventListener>> {
  if (!globalForPubSub.__throwawayRoomSubscribers) {
    globalForPubSub.__throwawayRoomSubscribers = new Map<string, Set<RoomEventListener>>();
  }
  return globalForPubSub.__throwawayRoomSubscribers;
}

/**
 * Subscribes a listener to live room updates for a specific event slug.
 * Returns an unsubscribe cleanup callback.
 */
export function subscribeRoomUpdates(
  slug: string,
  listener: RoomEventListener,
): () => void {
  const map = getSubscriberMap();
  let listeners = map.get(slug);
  if (!listeners) {
    listeners = new Set<RoomEventListener>();
    map.set(slug, listeners);
  }
  listeners.add(listener);

  return () => {
    const current = map.get(slug);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      map.delete(slug);
    }
  };
}

/**
 * Publishes an event-scoped update notification to all active listeners for `slug`.
 */
export function publishRoomUpdate(slug: string, kind: RoomUpdateKind): void {
  const listeners = getSubscriberMap().get(slug);
  if (!listeners || listeners.size === 0) {
    return;
  }

  const message: RoomEventMessage = {
    slug,
    kind,
    timestamp: Date.now(),
  };

  for (const listener of Array.from(listeners)) {
    try {
      listener(message);
    } catch {
      // Ignore closed or failing listeners so other subscribers still receive updates
    }
  }
}

/**
 * Returns the active subscriber count for a room slug.
 */
export function getRoomSubscriberCount(slug: string): number {
  return getSubscriberMap().get(slug)?.size ?? 0;
}
