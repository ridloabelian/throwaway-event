import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db";
import { events } from "@/db/schema";
import { generateScenePng } from "@/lib/demo-images";
import { purgeExpiredEvents } from "@/lib/expiry";
import { POST as createEvent } from "@/app/api/events/route";
import {
  GET as getRoom,
  PATCH as patchRoom,
  DELETE as deleteRoom,
} from "@/app/api/events/[slug]/route";
import { DELETE as deleteAttendee } from "@/app/api/events/[slug]/attendees/[attendeeId]/route";
import { GET as getRoomStream } from "@/app/api/events/[slug]/stream/route";
import { GET as getItineraryIcs } from "@/app/api/events/[slug]/itinerary/ics/route";
import { POST as joinRoom } from "@/app/api/events/[slug]/join/route";
import { POST as createItinerary } from "@/app/api/events/[slug]/itinerary/route";
import { POST as rsvpItinerary } from "@/app/api/events/[slug]/itinerary/[itemId]/rsvp/route";
import { POST as createPoll } from "@/app/api/events/[slug]/polls/route";
import { POST as votePoll } from "@/app/api/events/[slug]/polls/[pollId]/vote/route";
import { POST as createExpense } from "@/app/api/events/[slug]/expenses/route";
import { POST as uploadPhoto } from "@/app/api/events/[slug]/photos/route";
import { GET as getPhoto } from "@/app/api/events/[slug]/photos/[photoId]/route";
import { GET as downloadArchive } from "@/app/api/events/[slug]/photos/archive/route";
import { getRoomSubscriberCount } from "@/lib/room-events";

function extractCookiePair(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) throw new Error("Expected Set-Cookie header");
  return setCookie.split(";")[0];
}

describe("throwaway-event API integration lifecycle", () => {
  let tempDir: string;
  let origDbPath: string | undefined;
  let origStorageDir: string | undefined;
  let origSecret: string | undefined;

  beforeEach(() => {
    closeDb();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "throwaway-api-int-"));
    origDbPath = process.env.DATABASE_PATH;
    origStorageDir = process.env.STORAGE_DIR;
    origSecret = process.env.SESSION_SECRET;

    process.env.DATABASE_PATH = path.join(tempDir, "int.db");
    process.env.STORAGE_DIR = path.join(tempDir, "uploads");
    process.env.SESSION_SECRET = "integration-test-secret-0123456789abcdef";
  });

  afterEach(() => {
    closeDb();
    if (origDbPath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = origDbPath;

    if (origStorageDir === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = origStorageDir;

    if (origSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = origSecret;

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("enforces PIN gate, runs all 4 modules, exports host-only ZIP, and handles expiration", async () => {
    const startDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const endDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

    // 1. Host creates a PIN-protected event
    const createRes = await createEvent(
      new Request("http://localhost:3000/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Joshua Tree Stargaze",
          hostName: "Maya",
          location: "Joshua Tree, CA",
          startDate,
          endDate,
          pin: "8421",
          expiryWindowDays: 5,
          offlinePact: true,
        }),
      }),
    );

    expect(createRes.status).toBe(201);
    const hostCookie = extractCookiePair(createRes);
    const created = (await createRes.json()) as {
      slug: string;
      hostPasskey: string;
      event: { id: string; hasPin: boolean };
    };
    expect(created.event.hasPin).toBe(true);
    expect(created.hostPasskey).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const slug = created.slug;

    // 2. Unauthenticated GET returns 401 locked without leaking data
    const unauthRoomRes = await getRoom(
      new Request(`http://localhost:3000/api/events/${slug}`),
      { params: Promise.resolve({ slug }) },
    );
    expect(unauthRoomRes.status).toBe(401);
    const unauthData = (await unauthRoomRes.json()) as Record<string, unknown>;
    expect(unauthData.locked).toBe(true);
    expect(unauthData.attendees).toBeUndefined();

    // 3. Wrong PIN rejected (401)
    const wrongPinRes = await joinRoom(
      new Request(`http://localhost:3000/api/events/${slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alex", pin: "0000" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(wrongPinRes.status).toBe(401);

    // 4. Host impersonation without host passkey rejected (409)
    const impersonateRes = await joinRoom(
      new Request(`http://localhost:3000/api/events/${slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "maya", pin: "8421" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(impersonateRes.status).toBe(409);

    // 5. Guest joins with First Name + right PIN
    const guestJoinRes = await joinRoom(
      new Request(`http://localhost:3000/api/events/${slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alex", pin: "8421" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(guestJoinRes.status).toBe(200);
    const guestCookie = extractCookiePair(guestJoinRes);
    const guestInfo = (await guestJoinRes.json()) as {
      attendee: { id: string };
      isHost: boolean;
    };
    expect(guestInfo.isHost).toBe(false);

    // 6. Host creates itinerary item, guest RSVPs
    const addItRes = await createItinerary(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: hostCookie },
        body: JSON.stringify({
          title: "Skull Rock Sunset",
          dayDate: startDate,
          timeLabel: "5:30 PM",
          locationName: "Skull Rock Trailhead",
          locationUrl: "https://maps.google.com/?q=Skull+Rock",
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(addItRes.status).toBe(201);
    const { id: itemId } = (await addItRes.json()) as { id: string };

    const rsvpRes = await rsvpItinerary(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary/${itemId}/rsvp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: guestCookie },
        body: JSON.stringify({ status: "in" }),
      }),
      { params: Promise.resolve({ slug, itemId }) },
    );
    expect(rsvpRes.status).toBe(200);

    // 7. Create poll and vote
    const pollRes = await createPoll(
      new Request(`http://localhost:3000/api/events/${slug}/polls`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: hostCookie },
        body: JSON.stringify({
          question: "Telescope spot?",
          options: ["Hidden Valley", "Keys View"],
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(pollRes.status).toBe(201);
    const { id: pollId } = (await pollRes.json()) as { id: string };

    // Read room as host to get attendee IDs & poll option IDs
    const hostRoomRes = await getRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        headers: { cookie: hostCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(hostRoomRes.status).toBe(200);
    const roomBeforeVote = (await hostRoomRes.json()) as {
      attendees: Array<{ id: string; name: string }>;
      polls: Array<{ id: string; options: Array<{ id: string; label: string }> }>;
    };
    const mayaId = roomBeforeVote.attendees.find((a) => a.name === "Maya")!.id;
    const optionId = roomBeforeVote.polls.find((p) => p.id === pollId)!.options[0].id;

    const voteRes = await votePoll(
      new Request(`http://localhost:3000/api/events/${slug}/polls/${pollId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: guestCookie },
        body: JSON.stringify({ optionId }),
      }),
      { params: Promise.resolve({ slug, pollId }) },
    );
    expect(voteRes.status).toBe(200);

    // 8. Log shared expense ($36 paid by Maya, split evenly with Alex -> Alex pays Maya $18)
    const expRes = await createExpense(
      new Request(`http://localhost:3000/api/events/${slug}/expenses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: hostCookie },
        body: JSON.stringify({
          description: "Firewood & sparkling water",
          amountCents: 3600,
          paidById: mayaId,
          participantIds: [mayaId, guestInfo.attendee.id],
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(expRes.status).toBe(201);

    // 9. Upload photo as guest
    const pngBytes = generateScenePng(64, 64, {
      topRgb: [20, 30, 50],
      bottomRgb: [180, 90, 60],
      accentRgb: [255, 220, 140],
      sunXRatio: 0.5,
      sunYRatio: 0.5,
      horizonRatio: 0.7,
    });
    const formData = new FormData();
    formData.append(
      "file",
      new File([new Uint8Array(pngBytes)], "desert-dusk.png", { type: "image/png" }),
    );
    formData.append("caption", "Milky Way rising");

    const uploadRes = await uploadPhoto(
      new Request(`http://localhost:3000/api/events/${slug}/photos`, {
        method: "POST",
        headers: { cookie: guestCookie },
        body: formData,
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(uploadRes.status).toBe(201);
    const { id: photoId } = (await uploadRes.json()) as { id: string };

    // Photo read requires PIN cookie
    const unauthPhotoRes = await getPhoto(
      new Request(`http://localhost:3000/api/events/${slug}/photos/${photoId}`),
      { params: Promise.resolve({ slug, photoId }) },
    );
    expect(unauthPhotoRes.status).toBe(401);

    const authPhotoRes = await getPhoto(
      new Request(`http://localhost:3000/api/events/${slug}/photos/${photoId}`, {
        headers: { cookie: guestCookie },
      }),
      { params: Promise.resolve({ slug, photoId }) },
    );
    expect(authPhotoRes.status).toBe(200);
    expect(authPhotoRes.headers.get("content-type")).toBe("image/png");

    // 10. Guest blocked from ZIP export (403); Host receives valid ZIP
    const guestZipRes = await downloadArchive(
      new Request(`http://localhost:3000/api/events/${slug}/photos/archive`, {
        headers: { cookie: guestCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(guestZipRes.status).toBe(403);

    const hostZipRes = await downloadArchive(
      new Request(`http://localhost:3000/api/events/${slug}/photos/archive`, {
        headers: { cookie: hostCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(hostZipRes.status).toBe(200);
    expect(hostZipRes.headers.get("content-type")).toBe("application/zip");

    const zipBuf = await hostZipRes.arrayBuffer();
    const loadedZip = await JSZip.loadAsync(zipBuf);
    expect(Object.keys(loadedZip.files)).toContain("manifest.json");
    expect(Object.keys(loadedZip.files)).toContain("README.txt");
    expect(Object.keys(loadedZip.files)).toContain("photos/01-desert-dusk.png");

    // Verify final hydrated room settlement state
    const finalRoomRes = await getRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        headers: { cookie: guestCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    const finalRoom = (await finalRoomRes.json()) as {
      expenses: { settlements: Array<{ summary: string }> };
      itinerary: Array<{ rsvps: Array<{ name: string; status: string }> }>;
      polls: Array<{ totalVotes: number }>;
    };
    expect(finalRoom.itinerary[0].rsvps).toHaveLength(2);
    expect(finalRoom.polls[0].totalVotes).toBe(1);
    expect(finalRoom.expenses.settlements[0].summary).toBe("Alex pays Maya $18");

    // 11. Simulate expiration -> 410 Gone -> purgeExpiredEvents deletes DB & disk
    const db = getDb();
    db.update(events)
      .set({ expiresAt: Date.now() - 5000 })
      .where(eq(events.slug, slug))
      .run();

    const expiredRoomRes = await getRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        headers: { cookie: hostCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(expiredRoomRes.status).toBe(410);

    const purgeRes = purgeExpiredEvents(Date.now());
    expect(purgeRes.purgedSlugs).toContain(slug);
  });

  it("supports host PATCH/PIN edits, attendee removal guard, .ics export, SSE live stream, and instant wipe", async () => {
    const startDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const endDate = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);

    // Create PIN-protected room
    const createRes = await createEvent(
      new Request("http://localhost:3000/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Redwood Retreat",
          hostName: "Maya",
          location: "Big Sur, CA",
          startDate,
          endDate,
          pin: "4321",
          expiryWindowDays: 7,
          offlinePact: true,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const hostCookie = extractCookiePair(createRes);
    const created = (await createRes.json()) as { slug: string; event: { id: string } };
    const slug = created.slug;

    // Join two guests: Alex (involved in expense) and Sam (no expenses)
    const alexJoin = await joinRoom(
      new Request(`http://localhost:3000/api/events/${slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alex", pin: "4321" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(alexJoin.status).toBe(200);
    const alexCookie = extractCookiePair(alexJoin);
    const alexData = (await alexJoin.json()) as { attendee: { id: string } };

    const samJoin = await joinRoom(
      new Request(`http://localhost:3000/api/events/${slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Sam", pin: "4321" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(samJoin.status).toBe(200);
    const samCookie = extractCookiePair(samJoin);
    const samData = (await samJoin.json()) as { attendee: { id: string } };

    // Guest is forbidden from PATCH event, DELETE attendee, and DELETE event
    const guestPatch = await patchRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: alexCookie },
        body: JSON.stringify({ title: "Hijacked" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(guestPatch.status).toBe(403);

    const guestDelAtt = await deleteAttendee(
      new Request(`http://localhost:3000/api/events/${slug}/attendees/${samData.attendee.id}`, {
        method: "DELETE",
        headers: { cookie: alexCookie },
      }),
      { params: Promise.resolve({ slug, attendeeId: samData.attendee.id }) },
    );
    expect(guestDelAtt.status).toBe(403);

    const guestWipe = await deleteRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "DELETE",
        headers: { cookie: alexCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(guestWipe.status).toBe(403);

    // Demo room rejects PIN edit and instant wipe
    const demoHostJoin = await joinRoom(
      new Request("http://localhost:3000/api/events/big-sur-weekend/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demoRole: "host" }),
      }),
      { params: Promise.resolve({ slug: "big-sur-weekend" }) },
    );
    expect(demoHostJoin.status).toBe(200);
    const demoHostCookie = extractCookiePair(demoHostJoin);

    const demoPinEdit = await patchRoom(
      new Request("http://localhost:3000/api/events/big-sur-weekend", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: demoHostCookie },
        body: JSON.stringify({ pin: "9999" }),
      }),
      { params: Promise.resolve({ slug: "big-sur-weekend" }) },
    );
    expect(demoPinEdit.status).toBe(403);

    const demoWipe = await deleteRoom(
      new Request("http://localhost:3000/api/events/big-sur-weekend", {
        method: "DELETE",
        headers: { cookie: demoHostCookie },
      }),
      { params: Promise.resolve({ slug: "big-sur-weekend" }) },
    );
    expect(demoWipe.status).toBe(403);

    // Host PATCH validates invalid dates / past expiry
    const badDatePatch = await patchRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: hostCookie },
        body: JSON.stringify({ startDate: endDate, endDate: startDate }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(badDatePatch.status).toBe(400);

    const pastExpiryPatch = await patchRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: hostCookie },
        body: JSON.stringify({
          startDate: "2020-01-01",
          endDate: "2020-01-02",
          expiryWindowDays: 1,
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(pastExpiryPatch.status).toBe(400);

    // Host PATCH updates metadata, expiry window, and removes PIN -> refreshes host cookie
    const validPatch = await patchRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: hostCookie },
        body: JSON.stringify({
          title: "Redwood Coast Summit",
          location: "Carmel, CA",
          expiryWindowDays: 14,
          offlinePact: false,
          pin: null,
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(validPatch.status).toBe(200);
    const refreshedHostCookie = extractCookiePair(validPatch);
    const patchedJson = (await validPatch.json()) as {
      event: { title: string; hasPin: boolean; offlinePact: boolean; expiryWindowDays: number };
    };
    expect(patchedJson.event.title).toBe("Redwood Coast Summit");
    expect(patchedJson.event.hasPin).toBe(false);
    expect(patchedJson.event.offlinePact).toBe(false);
    expect(patchedJson.event.expiryWindowDays).toBe(14);

    // Open room now allows unauthenticated GET; re-adding PIN locks it again
    const openGet = await getRoom(new Request(`http://localhost:3000/api/events/${slug}`), {
      params: Promise.resolve({ slug }),
    });
    expect(openGet.status).toBe(200);

    const rePinRes = await patchRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: refreshedHostCookie },
        body: JSON.stringify({ pin: "9988" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(rePinRes.status).toBe(200);

    const lockedGet = await getRoom(new Request(`http://localhost:3000/api/events/${slug}`), {
      params: Promise.resolve({ slug }),
    });
    expect(lockedGet.status).toBe(401);

    // Attendee removal guard: Alex has a shared expense -> 409; Sam has none -> 200
    const hostRoomRes = await getRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        headers: { cookie: refreshedHostCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    const hostRoom = (await hostRoomRes.json()) as {
      attendees: Array<{ id: string; isHost: boolean }>;
    };
    const hostId = hostRoom.attendees.find((a) => a.isHost)!.id;

    const expRes = await createExpense(
      new Request(`http://localhost:3000/api/events/${slug}/expenses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: refreshedHostCookie },
        body: JSON.stringify({
          description: "Cabin groceries",
          amountCents: 4000,
          paidById: hostId,
          participantIds: [hostId, alexData.attendee.id],
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(expRes.status).toBe(201);

    const removeHostRes = await deleteAttendee(
      new Request(`http://localhost:3000/api/events/${slug}/attendees/${hostId}`, {
        method: "DELETE",
        headers: { cookie: refreshedHostCookie },
      }),
      { params: Promise.resolve({ slug, attendeeId: hostId }) },
    );
    expect(removeHostRes.status).toBe(400);

    const removeAlexRes = await deleteAttendee(
      new Request(`http://localhost:3000/api/events/${slug}/attendees/${alexData.attendee.id}`, {
        method: "DELETE",
        headers: { cookie: refreshedHostCookie },
      }),
      { params: Promise.resolve({ slug, attendeeId: alexData.attendee.id }) },
    );
    expect(removeAlexRes.status).toBe(409);

    const removeSamRes = await deleteAttendee(
      new Request(`http://localhost:3000/api/events/${slug}/attendees/${samData.attendee.id}`, {
        method: "DELETE",
        headers: { cookie: refreshedHostCookie },
      }),
      { params: Promise.resolve({ slug, attendeeId: samData.attendee.id }) },
    );
    expect(removeSamRes.status).toBe(200);

    // Removed attendee's old session cookie is rejected on writes
    const samWriteAfterRemoval = await createItinerary(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: samCookie },
        body: JSON.stringify({ title: "Sneaky activity", dayDate: startDate }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(samWriteAfterRemoval.status).toBe(401);

    // Add two itinerary items and test .ics export + SSE stream
    const unauthIcs = await getItineraryIcs(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary/ics`),
      { params: Promise.resolve({ slug }) },
    );
    expect(unauthIcs.status).toBe(401);

    const unauthStream = await getRoomStream(
      new Request(`http://localhost:3000/api/events/${slug}/stream`),
      { params: Promise.resolve({ slug }) },
    );
    expect(unauthStream.status).toBe(401);

    const abortController = new AbortController();
    const streamRes = await getRoomStream(
      new Request(`http://localhost:3000/api/events/${slug}/stream`, {
        headers: { cookie: alexCookie },
        signal: abortController.signal,
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toContain("text/event-stream");
    expect(getRoomSubscriberCount(slug)).toBe(1);

    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain("event: connected");

    const addIt1 = await createItinerary(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: refreshedHostCookie },
        body: JSON.stringify({
          title: "Coastal Trail Walk",
          dayDate: startDate,
          timeLabel: "9:30 AM",
          locationName: "Point Lobos",
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(addIt1.status).toBe(201);
    const { id: itemId1 } = (await addIt1.json()) as { id: string };

    const updateChunk = await reader.read();
    const updateText = decoder.decode(updateChunk.value);
    expect(updateText).toContain("event: update");
    expect(updateText).toContain("itinerary_updated");

    abortController.abort();
    await reader.cancel();
    expect(getRoomSubscriberCount(slug)).toBe(0);

    const addIt2 = await createItinerary(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: refreshedHostCookie },
        body: JSON.stringify({
          title: "Sunset Bonfire",
          dayDate: startDate,
          timeLabel: "7:00 PM",
        }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(addIt2.status).toBe(201);

    const fullIcsRes = await getItineraryIcs(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary/ics`, {
        headers: { cookie: alexCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(fullIcsRes.status).toBe(200);
    expect(fullIcsRes.headers.get("content-type")).toContain("text/calendar");
    const fullIcsText = await fullIcsRes.text();
    expect(fullIcsText).toContain("BEGIN:VCALENDAR");
    expect(fullIcsText).toContain("SUMMARY:Coastal Trail Walk");
    expect(fullIcsText).toContain("SUMMARY:Sunset Bonfire");

    const singleIcsRes = await getItineraryIcs(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary/ics?itemId=${itemId1}`, {
        headers: { cookie: alexCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(singleIcsRes.status).toBe(200);
    const singleIcsText = await singleIcsRes.text();
    expect(singleIcsText).toContain("SUMMARY:Coastal Trail Walk");
    expect(singleIcsText).not.toContain("SUMMARY:Sunset Bonfire");

    const missingIcsRes = await getItineraryIcs(
      new Request(`http://localhost:3000/api/events/${slug}/itinerary/ics?itemId=nonexistent`, {
        headers: { cookie: alexCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(missingIcsRes.status).toBe(404);

    // Upload a photo, then trigger instant Wipe Room Now -> disk + DB cleared
    const pngBytes = generateScenePng(32, 32, {
      topRgb: [10, 20, 30],
      bottomRgb: [90, 60, 40],
      accentRgb: [240, 200, 120],
      sunXRatio: 0.5,
      sunYRatio: 0.4,
      horizonRatio: 0.7,
    });
    const photoForm = new FormData();
    photoForm.append(
      "file",
      new File([new Uint8Array(pngBytes)], "wipe-check.png", { type: "image/png" }),
    );
    const upRes = await uploadPhoto(
      new Request(`http://localhost:3000/api/events/${slug}/photos`, {
        method: "POST",
        headers: { cookie: alexCookie },
        body: photoForm,
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(upRes.status).toBe(201);
    const eventUploadDir = path.join(process.env.STORAGE_DIR!, created.event.id);
    expect(fs.existsSync(eventUploadDir)).toBe(true);

    const wipeRes = await deleteRoom(
      new Request(`http://localhost:3000/api/events/${slug}`, {
        method: "DELETE",
        headers: { cookie: refreshedHostCookie },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(wipeRes.status).toBe(200);
    const wipeJson = (await wipeRes.json()) as { wiped: boolean; removedPhotoFiles: number };
    expect(wipeJson.wiped).toBe(true);
    expect(wipeJson.removedPhotoFiles).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(eventUploadDir)).toBe(false);

    const afterWipeGet = await getRoom(new Request(`http://localhost:3000/api/events/${slug}`), {
      params: Promise.resolve({ slug }),
    });
    expect(afterWipeGet.status).toBe(404);
  });
});
