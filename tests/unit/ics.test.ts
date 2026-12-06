import { describe, expect, it } from "vitest";
import {
  buildItineraryIcs,
  escapeIcsText,
  foldIcsLine,
  parseTimeLabelToHm,
} from "@/lib/ics";

describe("ICS time label parsing", () => {
  it("parses 12-hour and 24-hour clock labels accurately", () => {
    expect(parseTimeLabelToHm("9:00 AM")).toEqual({ hour: 9, minute: 0 });
    expect(parseTimeLabelToHm("5:30 PM")).toEqual({ hour: 17, minute: 30 });
    expect(parseTimeLabelToHm("12:00 AM")).toEqual({ hour: 0, minute: 0 });
    expect(parseTimeLabelToHm("12:00 PM")).toEqual({ hour: 12, minute: 0 });
    expect(parseTimeLabelToHm("17:45")).toEqual({ hour: 17, minute: 45 });
    expect(parseTimeLabelToHm("7pm")).toEqual({ hour: 19, minute: 0 });
  });

  it("returns null for non-clock or invalid time labels", () => {
    expect(parseTimeLabelToHm("Anytime")).toBeNull();
    expect(parseTimeLabelToHm("Sunset")).toBeNull();
    expect(parseTimeLabelToHm("")).toBeNull();
    expect(parseTimeLabelToHm("25:00")).toBeNull();
    expect(parseTimeLabelToHm("13:00 PM")).toBeNull();
    expect(parseTimeLabelToHm("9:65 AM")).toBeNull();
  });
});

describe("ICS escaping and folding", () => {
  it("escapes backslashes, newlines, semicolons, and commas per RFC 5545", () => {
    expect(escapeIcsText("Campsite A, Ridge; Zone\\1\nLine 2")).toBe(
      "Campsite A\\, Ridge\\; Zone\\\\1\\nLine 2",
    );
  });

  it("folds lines exceeding 75 UTF-8 octets without splitting multi-byte characters", () => {
    const longText = `DESCRIPTION:${"🌲".repeat(25)}-${"a".repeat(60)}`;
    const folded = foldIcsLine(longText);
    const lines = folded.split("\r\n");

    expect(lines.length).toBeGreaterThan(1);
    for (let i = 0; i < lines.length; i++) {
      expect(Buffer.byteLength(lines[i], "utf8")).toBeLessThanOrEqual(75);
      if (i > 0) {
        expect(lines[i].startsWith(" ")).toBe(true);
      }
    }

    const unfolded = lines.map((l, idx) => (idx === 0 ? l : l.slice(1))).join("");
    expect(unfolded).toBe(longText);
  });
});

describe("buildItineraryIcs", () => {
  const sampleEvent = {
    id: "evt_123",
    slug: "big-sur-test",
    title: "Big Sur, Weekend",
    location: "Big Sur; CA",
    startDate: "2026-08-14",
    endDate: "2026-08-16",
  };

  it("generates timed VEVENTs including midnight rollover and all-day fallbacks", () => {
    const ics = buildItineraryIcs(
      sampleEvent,
      [
        {
          id: "it_late",
          dayDate: "2026-08-14",
          timeLabel: "11:30 PM",
          title: "Stargazing, Firepit",
          description: "Bring blankets\nHot cocoa",
          locationName: "Upper Deck",
          locationUrl: "https://maps.google.com/?q=Big+Sur",
        },
        {
          id: "it_allday",
          dayDate: "2026-08-15",
          timeLabel: "Anytime",
          title: "Redwood Grove Walk",
          description: "",
          locationName: "",
          locationUrl: "",
        },
      ],
      new Date("2026-08-01T12:00:00Z"),
    );

    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTAMP:20260801T120000Z");
    expect(ics).toContain("DTSTART:20260814T233000\r\n");
    expect(ics).toContain("DTEND:20260815T003000\r\n");
    expect(ics).toContain("SUMMARY:Stargazing\\, Firepit\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260815\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20260816\r\n");
    expect(ics).toContain("LOCATION:Big Sur\\; CA\r\n");
    expect(ics).toContain("URL:https://maps.google.com/?q=Big+Sur\r\n");
  });

  it("emits a single multi-day all-day VEVENT when itinerary has no items", () => {
    const ics = buildItineraryIcs(sampleEvent, [], new Date("2026-08-01T12:00:00Z"));
    expect(ics).toContain("BEGIN:VEVENT\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260814\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20260817\r\n");
    expect(ics).toContain("SUMMARY:Big Sur\\, Weekend\r\n");
  });
});
