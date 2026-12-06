import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { itineraryItems } from "@/db/schema";
import { expiredEventResponse, notFoundEventResponse } from "@/lib/api-helpers";
import { loadEventAccess } from "@/lib/event-access";
import { buildItineraryIcs } from "@/lib/ics";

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
      { error: "Unlock the room with its PIN to export the itinerary." },
      { status: 401 },
    );
  }

  const itemId = new URL(req.url).searchParams.get("itemId")?.trim() || null;

  const db = getDb();
  const items = db
    .select()
    .from(itineraryItems)
    .where(eq(itineraryItems.eventId, access.event.id))
    .orderBy(
      asc(itineraryItems.dayDate),
      asc(itineraryItems.sortOrder),
      asc(itineraryItems.createdAt),
    )
    .all();

  const selectedItems = itemId ? items.filter((item) => item.id === itemId) : items;
  if (itemId && selectedItems.length === 0) {
    return NextResponse.json({ error: "Itinerary item not found" }, { status: 404 });
  }

  const icsContent = buildItineraryIcs(access.event, selectedItems);
  const safeSlug = access.event.slug.replace(/[^a-z0-9_-]/gi, "-") || "event";
  const filename = itemId
    ? `${safeSlug}-${
        selectedItems[0].title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 32) || itemId.replace(/[^a-z0-9_-]/gi, "-")
      }.ics`
    : `${safeSlug}-itinerary.ics`;

  return new Response(icsContent, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
