import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { events } from "@/db/schema";
import {
  expiredEventResponse,
  notFoundEventResponse,
  requireHostAccess,
} from "@/lib/api-helpers";
import {
  buildSessionCookieOptions,
  getCookieName,
  hashSecret,
  isRequestSecure,
  signEventSession,
} from "@/lib/auth";
import { loadEventAccess } from "@/lib/event-access";
import { computeExpiresAt, wipeEventImmediately } from "@/lib/expiry";
import { getHydratedRoomData, toPublicEventMeta } from "@/lib/room-data";
import { publishRoomUpdate } from "@/lib/room-events";

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const access = loadEventAccess(req, slug);

  if (access.status === "not_found") {
    return notFoundEventResponse();
  }
  if (access.status === "expired") {
    return expiredEventResponse();
  }

  if (!access.canReadRoom) {
    return NextResponse.json(
      {
        locked: true,
        event: toPublicEventMeta(access.event),
      },
      { status: 401 },
    );
  }

  const room = getHydratedRoomData(access.event, access.attendee);
  return NextResponse.json(room);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const auth = requireHostAccess(req, slug);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    const parsed = (await req.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const current = auth.ctx.event;

  let nextTitle = current.title;
  if ("title" in body && body.title !== undefined) {
    if (typeof body.title !== "string") {
      return NextResponse.json(
        { error: "Event title must be between 2 and 100 characters." },
        { status: 400 },
      );
    }
    nextTitle = body.title.trim();
    if (nextTitle.length < 2 || nextTitle.length > 100) {
      return NextResponse.json(
        { error: "Event title must be between 2 and 100 characters." },
        { status: 400 },
      );
    }
  }

  let nextTagline = current.tagline;
  if ("tagline" in body && body.tagline !== undefined) {
    if (typeof body.tagline !== "string") {
      return NextResponse.json({ error: "Tagline must be text." }, { status: 400 });
    }
    nextTagline = body.tagline.trim().slice(0, 200);
  }

  let nextLocation = current.location;
  if ("location" in body && body.location !== undefined) {
    if (typeof body.location !== "string") {
      return NextResponse.json({ error: "Location must be text." }, { status: 400 });
    }
    nextLocation = body.location.trim().slice(0, 120);
  }

  let nextStartDate = current.startDate;
  if ("startDate" in body && body.startDate !== undefined) {
    if (typeof body.startDate !== "string") {
      return NextResponse.json(
        { error: "Please provide valid YYYY-MM-DD start and end dates." },
        { status: 400 },
      );
    }
    nextStartDate = body.startDate.trim();
    try {
      computeExpiresAt(nextStartDate, 0);
    } catch {
      return NextResponse.json(
        { error: "Please provide valid YYYY-MM-DD start and end dates." },
        { status: 400 },
      );
    }
  }

  let nextEndDate = current.endDate;
  const endDateChanged = "endDate" in body && body.endDate !== undefined;
  if (endDateChanged) {
    if (typeof body.endDate !== "string") {
      return NextResponse.json(
        { error: "Please provide valid YYYY-MM-DD start and end dates." },
        { status: 400 },
      );
    }
    nextEndDate = body.endDate.trim();
    try {
      computeExpiresAt(nextEndDate, 0);
    } catch {
      return NextResponse.json(
        { error: "Please provide valid YYYY-MM-DD start and end dates." },
        { status: 400 },
      );
    }
  }

  let nextExpiryWindowDays = current.expiryWindowDays;
  const expiryWindowChanged =
    "expiryWindowDays" in body && body.expiryWindowDays !== undefined;
  if (expiryWindowChanged) {
    const parsedWindow =
      typeof body.expiryWindowDays === "number"
        ? body.expiryWindowDays
        : typeof body.expiryWindowDays === "string" && body.expiryWindowDays.trim() !== ""
          ? Number(body.expiryWindowDays)
          : Number.NaN;
    if (!Number.isInteger(parsedWindow) || parsedWindow < 1 || parsedWindow > 30) {
      return NextResponse.json(
        { error: "Expiry window must be between 1 and 30 days after the event." },
        { status: 400 },
      );
    }
    nextExpiryWindowDays = parsedWindow;
  }

  let nextOfflinePact = current.offlinePact;
  if ("offlinePact" in body && body.offlinePact !== undefined) {
    if (typeof body.offlinePact !== "boolean") {
      return NextResponse.json(
        { error: "Offline Pact setting must be true or false." },
        { status: 400 },
      );
    }
    nextOfflinePact = body.offlinePact;
  }

  let nextPinHash = current.pinHash;
  if ("pin" in body && body.pin !== undefined) {
    if (current.isDemo) {
      return NextResponse.json(
        { error: "Room PIN cannot be changed on the public demo room." },
        { status: 403 },
      );
    }
    if (body.pin === null || (typeof body.pin === "string" && body.pin.trim() === "")) {
      nextPinHash = null;
    } else if (typeof body.pin === "string") {
      const trimmedPin = body.pin.trim();
      if (trimmedPin.length < 3 || trimmedPin.length > 24) {
        return NextResponse.json(
          { error: "Optional room PIN must be between 3 and 24 characters." },
          { status: 400 },
        );
      }
      nextPinHash = hashSecret(trimmedPin);
    } else {
      return NextResponse.json(
        { error: "Optional room PIN must be between 3 and 24 characters." },
        { status: 400 },
      );
    }
  }

  if (nextEndDate < nextStartDate) {
    return NextResponse.json(
      { error: "End date must be on or after the start date." },
      { status: 400 },
    );
  }

  const now = Date.now();
  const nextExpiresAt =
    endDateChanged || expiryWindowChanged
      ? computeExpiresAt(nextEndDate, nextExpiryWindowDays)
      : current.expiresAt;

  if (nextExpiresAt <= now) {
    return NextResponse.json(
      { error: "Updated end date and expiry window must be in the future." },
      { status: 400 },
    );
  }

  const db = getDb();
  db.update(events)
    .set({
      title: nextTitle,
      tagline: nextTagline,
      location: nextLocation,
      startDate: nextStartDate,
      endDate: nextEndDate,
      pinHash: nextPinHash,
      offlinePact: nextOfflinePact,
      expiryWindowDays: nextExpiryWindowDays,
      expiresAt: nextExpiresAt,
    })
    .where(eq(events.id, current.id))
    .run();

  const updatedEvent = db.select().from(events).where(eq(events.id, current.id)).get()!;
  publishRoomUpdate(updatedEvent.slug, "event_updated");

  const token = signEventSession({
    eventId: updatedEvent.id,
    slug: updatedEvent.slug,
    attendeeId: auth.ctx.attendee.id,
    name: auth.ctx.attendee.name,
    isHost: true,
    exp: nextExpiresAt,
  });

  const res = NextResponse.json({ event: toPublicEventMeta(updatedEvent) });
  res.cookies.set(
    getCookieName(updatedEvent.slug),
    token,
    buildSessionCookieOptions(nextExpiresAt, req, now),
  );
  return res;
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const auth = requireHostAccess(req, slug);
  if (!auth.ok) return auth.response;

  if (auth.ctx.event.isDemo) {
    return NextResponse.json(
      {
        error:
          "The pre-seeded demo room cannot be wiped. Create your own room to test instant self-destruction.",
      },
      { status: 403 },
    );
  }

  const wipe = wipeEventImmediately(auth.ctx.event.id);
  publishRoomUpdate(auth.ctx.event.slug, "room_wiped");

  const res = NextResponse.json({
    wiped: true,
    slug: auth.ctx.event.slug,
    removedPhotoFiles: wipe.removedPhotoFiles,
    freedBytes: wipe.freedBytes,
  });

  res.cookies.set(getCookieName(auth.ctx.event.slug), "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isRequestSecure(req),
    maxAge: 0,
  });
  return res;
}
