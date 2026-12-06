import { describe, expect, it } from "vitest";
import {
  getRoomSubscriberCount,
  publishRoomUpdate,
  subscribeRoomUpdates,
  type RoomEventMessage,
} from "@/lib/room-events";

describe("room live update pub/sub", () => {
  it("delivers updates only to matching slug subscribers and cleans up on unsubscribe", () => {
    const slugA = `test-room-a-${Date.now()}`;
    const slugB = `test-room-b-${Date.now()}`;
    const receivedA: RoomEventMessage[] = [];
    const receivedB: RoomEventMessage[] = [];

    const unsubA = subscribeRoomUpdates(slugA, (msg) => receivedA.push(msg));
    const unsubB = subscribeRoomUpdates(slugB, (msg) => receivedB.push(msg));

    expect(getRoomSubscriberCount(slugA)).toBe(1);
    expect(getRoomSubscriberCount(slugB)).toBe(1);

    publishRoomUpdate(slugA, "itinerary_updated");

    expect(receivedA).toHaveLength(1);
    expect(receivedA[0].slug).toBe(slugA);
    expect(receivedA[0].kind).toBe("itinerary_updated");
    expect(receivedB).toHaveLength(0);

    unsubA();
    unsubB();

    expect(getRoomSubscriberCount(slugA)).toBe(0);
    expect(getRoomSubscriberCount(slugB)).toBe(0);
  });

  it("isolates errors so a throwing subscriber does not block other subscribers", () => {
    const slug = `test-room-err-${Date.now()}`;
    const received: string[] = [];

    const unsubBad = subscribeRoomUpdates(slug, () => {
      throw new Error("simulated dead stream");
    });
    const unsubGood = subscribeRoomUpdates(slug, (msg) => {
      received.push(msg.kind);
    });

    expect(() => publishRoomUpdate(slug, "poll_updated")).not.toThrow();
    expect(received).toEqual(["poll_updated"]);

    unsubBad();
    unsubGood();
    expect(getRoomSubscriberCount(slug)).toBe(0);
  });
});
