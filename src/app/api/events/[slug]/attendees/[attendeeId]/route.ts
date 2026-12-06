import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { attendees, expenseParticipants, expenses } from "@/db/schema";
import { requireHostAccess } from "@/lib/api-helpers";
import { publishRoomUpdate } from "@/lib/room-events";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; attendeeId: string }> },
) {
  const { slug, attendeeId } = await context.params;
  const auth = requireHostAccess(req, slug);
  if (!auth.ok) return auth.response;

  const db = getDb();
  const target = db
    .select()
    .from(attendees)
    .where(and(eq(attendees.id, attendeeId), eq(attendees.eventId, auth.ctx.event.id)))
    .get();

  if (!target) {
    return NextResponse.json({ error: "Attendee not found in this room." }, { status: 404 });
  }

  if (target.isHost || target.id === auth.ctx.attendee.id) {
    return NextResponse.json(
      { error: "The event host cannot be removed from the room." },
      { status: 400 },
    );
  }

  // Prevent cascade deletion of shared expense rows that would unbalance room settlements.
  const paidExpenseRows = db
    .select({ id: expenses.id })
    .from(expenses)
    .where(and(eq(expenses.eventId, auth.ctx.event.id), eq(expenses.paidById, target.id)))
    .all();

  const participantExpenseRows = db
    .select({ expenseId: expenseParticipants.expenseId })
    .from(expenseParticipants)
    .innerJoin(expenses, eq(expenseParticipants.expenseId, expenses.id))
    .where(
      and(
        eq(expenses.eventId, auth.ctx.event.id),
        eq(expenseParticipants.attendeeId, target.id),
      ),
    )
    .all();

  const linkedExpenseIds = new Set<string>([
    ...paidExpenseRows.map((row) => row.id),
    ...participantExpenseRows.map((row) => row.expenseId),
  ]);

  if (linkedExpenseIds.size > 0) {
    return NextResponse.json(
      {
        error: `${target.name} is part of ${linkedExpenseIds.size} shared expense(s). Delete those expenses first so settlements stay balanced.`,
      },
      { status: 409 },
    );
  }

  db.delete(attendees).where(eq(attendees.id, target.id)).run();
  publishRoomUpdate(auth.ctx.event.slug, "attendee_removed");

  return NextResponse.json({
    ok: true,
    removedAttendeeId: target.id,
  });
}
