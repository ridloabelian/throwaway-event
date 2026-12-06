import { NextResponse } from "next/server";
import { expiredEventResponse, notFoundEventResponse } from "@/lib/api-helpers";
import { loadEventAccess } from "@/lib/event-access";
import { isEventExpired } from "@/lib/expiry";
import { subscribeRoomUpdates } from "@/lib/room-events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
        error: "Unlock the room to subscribe to live updates.",
        locked: true,
      },
      { status: 401 },
    );
  }

  const encoder = new TextEncoder();
  let closed = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: (() => void) | null = null;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    req.signal.removeEventListener("abort", cleanup);
    if (streamController) {
      try {
        streamController.close();
      } catch {
        // Stream controller already closed
      }
      streamController = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;

      if (req.signal.aborted) {
        cleanup();
        return;
      }

      const safeEnqueue = (chunk: string) => {
        if (closed || !streamController) return;
        try {
          streamController.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      safeEnqueue(
        `event: connected\ndata: ${JSON.stringify({
          slug: access.event.slug,
          timestamp: Date.now(),
        })}\n\n`,
      );

      unsubscribe = subscribeRoomUpdates(access.event.slug, (msg) => {
        safeEnqueue(`event: update\ndata: ${JSON.stringify(msg)}\n\n`);
        if (msg.kind === "room_wiped") {
          cleanup();
        }
      });

      heartbeatTimer = setInterval(() => {
        if (isEventExpired(access.event)) {
          safeEnqueue(
            `event: update\ndata: ${JSON.stringify({
              slug: access.event.slug,
              kind: "room_wiped",
              timestamp: Date.now(),
            })}\n\n`,
          );
          cleanup();
          return;
        }
        safeEnqueue(": ping\n\n");
      }, 25_000);

      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
