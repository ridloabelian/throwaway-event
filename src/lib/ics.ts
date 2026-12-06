export interface IcsEventInfo {
  id: string;
  slug: string;
  title: string;
  location: string;
  startDate: string;
  endDate: string;
}

export interface IcsItineraryItem {
  id: string;
  dayDate: string;
  timeLabel: string;
  title: string;
  description: string;
  locationName: string;
  locationUrl: string;
}

/**
 * Escapes text values per RFC 5545 Section 3.3.11 (`\`, newlines, `;`, `,`).
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Folds an iCalendar line to at most 75 UTF-8 octets per RFC 5545 Section 3.1
 * without splitting multi-byte UTF-8 code points.
 */
export function foldIcsLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= 75) {
    return line;
  }

  const segments: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (currentBytes + chBytes > 75 && current.length > 0) {
      segments.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current) {
    segments.push(current);
  }

  return segments.join("\r\n");
}

/**
 * Parses common 12-hour or 24-hour clock labels into 24h `{ hour, minute }`.
 * Returns `null` for descriptive labels such as `"Anytime"` or `"Sunset"`.
 */
export function parseTimeLabelToHm(timeLabel: string): { hour: number; minute: number } | null {
  const trimmed = timeLabel.trim();
  if (!trimmed) {
    return null;
  }

  const twelveHourMatch = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (twelveHourMatch) {
    const rawHour = Number(twelveHourMatch[1]);
    const minute = twelveHourMatch[2] ? Number(twelveHourMatch[2]) : 0;
    const meridiem = twelveHourMatch[3].toLowerCase();

    if (rawHour < 1 || rawHour > 12 || minute < 0 || minute > 59) {
      return null;
    }

    let hour = rawHour % 12;
    if (meridiem === "pm") {
      hour += 12;
    }
    return { hour, minute };
  }

  const twentyFourHourMatch = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (twentyFourHourMatch) {
    const hour = Number(twentyFourHourMatch[1]);
    const minute = Number(twentyFourHourMatch[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return null;
    }
    return { hour, minute };
  }

  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseYmd(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split("-").map(Number);
  return [y, m, d];
}

function formatDateCompact(date: Date): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}`;
}

function formatFloatingDateTime(date: Date): string {
  return `${formatDateCompact(date)}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}00`;
}

function formatUtcStamp(date: Date): string {
  return `${formatDateCompact(date)}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}

function addDaysCompact(ymd: string, days: number): string {
  const [year, month, day] = parseYmd(ymd);
  return formatDateCompact(new Date(Date.UTC(year, month - 1, day + days)));
}

/**
 * Generates an RFC 5545 compliant `.ics` calendar file for a room's itinerary items
 * (or a single all-day event span when no itinerary items exist yet).
 */
export function buildItineraryIcs(
  event: IcsEventInfo,
  items: IcsItineraryItem[],
  now = new Date(),
): string {
  const dtStamp = formatUtcStamp(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//throwaway-event//Itinerary//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(event.title)}`,
  ];

  if (items.length === 0) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${event.id}@${event.slug}.throwaway-event`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${addDaysCompact(event.startDate, 0)}`,
      `DTEND;VALUE=DATE:${addDaysCompact(event.endDate, 1)}`,
      `SUMMARY:${escapeIcsText(event.title)}`,
    );
    if (event.location.trim()) {
      lines.push(`LOCATION:${escapeIcsText(event.location.trim())}`);
    }
    lines.push("END:VEVENT");
  } else {
    for (const item of items) {
      const hm = parseTimeLabelToHm(item.timeLabel);
      const [year, month, day] = parseYmd(item.dayDate);

      lines.push(
        "BEGIN:VEVENT",
        `UID:${item.id}@${event.slug}.throwaway-event`,
        `DTSTAMP:${dtStamp}`,
      );

      if (hm) {
        const start = new Date(Date.UTC(year, month - 1, day, hm.hour, hm.minute, 0));
        const end = new Date(start.getTime() + 3_600_000);
        lines.push(`DTSTART:${formatFloatingDateTime(start)}`);
        lines.push(`DTEND:${formatFloatingDateTime(end)}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${addDaysCompact(item.dayDate, 0)}`);
        lines.push(`DTEND;VALUE=DATE:${addDaysCompact(item.dayDate, 1)}`);
      }

      lines.push(`SUMMARY:${escapeIcsText(item.title)}`);

      const location = item.locationName.trim() || event.location.trim();
      if (location) {
        lines.push(`LOCATION:${escapeIcsText(location)}`);
      }

      const descParts: string[] = [];
      const trimmedTime = item.timeLabel.trim();
      if (!hm && trimmedTime && trimmedTime.toLowerCase() !== "anytime") {
        descParts.push(`Time: ${trimmedTime}`);
      }
      if (item.description.trim()) {
        descParts.push(item.description.trim());
      }
      if (item.locationUrl.trim()) {
        descParts.push(`Map: ${item.locationUrl.trim()}`);
      }
      if (descParts.length > 0) {
        lines.push(`DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`);
      }

      if (item.locationUrl.trim()) {
        lines.push(`URL:${item.locationUrl.trim()}`);
      }

      lines.push("END:VEVENT");
    }
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
