"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  Flame,
  Lock,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { HydratedRoomData, PublicEventMeta } from "@/lib/room-data";

interface HostSettingsModalProps {
  event: PublicEventMeta;
  attendees: HydratedRoomData["attendees"];
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onWiped: () => void;
}

export function HostSettingsModal({
  event,
  attendees,
  onClose,
  onUpdated,
  onWiped,
}: HostSettingsModalProps) {
  const [title, setTitle] = useState(event.title);
  const [tagline, setTagline] = useState(event.tagline);
  const [location, setLocation] = useState(event.location);
  const [startDate, setStartDate] = useState(event.startDate);
  const [endDate, setEndDate] = useState(event.endDate);
  const [expiryWindowDays, setExpiryWindowDays] = useState(event.expiryWindowDays);
  const [offlinePact, setOfflinePact] = useState(event.offlinePact);
  const [newPin, setNewPin] = useState("");
  const [removePin, setRemovePin] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [busyAttendeeId, setBusyAttendeeId] = useState<string | null>(null);
  const [attendeeError, setAttendeeError] = useState<string | null>(null);

  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [wipeError, setWipeError] = useState<string | null>(null);

  useEffect(() => {
    setTitle(event.title);
    setTagline(event.tagline);
    setLocation(event.location);
    setStartDate(event.startDate);
    setEndDate(event.endDate);
    setExpiryWindowDays(event.expiryWindowDays);
    setOfflinePact(event.offlinePact);
  }, [event]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSavedMessage(null);
    setSaving(true);

    try {
      const payload: Record<string, unknown> = {
        title,
        tagline,
        location,
        startDate,
        endDate,
        expiryWindowDays,
        offlinePact,
      };

      if (!event.isDemo) {
        if (removePin) {
          payload.pin = null;
        } else if (newPin.trim()) {
          payload.pin = newPin.trim();
        }
      }

      const res = await fetch(`/api/events/${event.slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setSaveError(data.error ?? "Failed to update room settings.");
        return;
      }

      setNewPin("");
      setRemovePin(false);
      setSavedMessage("Settings saved");
      await onUpdated();
    } catch {
      setSaveError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveAttendee(attendeeId: string) {
    setAttendeeError(null);
    setBusyAttendeeId(attendeeId);

    try {
      const res = await fetch(`/api/events/${event.slug}/attendees/${attendeeId}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setAttendeeError(data.error ?? "Unable to remove attendee.");
        return;
      }
      await onUpdated();
    } catch {
      setAttendeeError("Network error while removing attendee.");
    } finally {
      setBusyAttendeeId(null);
    }
  }

  async function handleWipeRoom() {
    setWipeError(null);
    setWiping(true);
    try {
      const res = await fetch(`/api/events/${event.slug}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string; wiped?: boolean };
      if (!res.ok || !data.wiped) {
        setWipeError(data.error ?? "Unable to wipe room right now.");
        return;
      }
      onWiped();
    } catch {
      setWipeError("Network error while wiping room.");
    } finally {
      setWiping(false);
    }
  }

  const guests = attendees.filter((person) => !person.isHost);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="host-settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-[#E4DACB] bg-[#FAF7F2] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E4DACB] pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF2ED] text-[#1E4635]">
              <Settings className="h-5 w-5" />
            </span>
            <div>
              <h2 id="host-settings-title" className="text-lg font-bold text-[#191715]">
                Host Controls
              </h2>
              <p className="text-xs text-[#645C52]">
                Edit room details, manage guests, or trigger an immediate wipe.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close host settings"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[#645C52] hover:bg-[#E4DACB]/50 hover:text-[#191715]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section 1: Event Details, Expiry & PIN */}
        <form onSubmit={handleSaveSettings} className="mt-5 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#645C52]">
            Event Details, Expiry &amp; PIN
          </h3>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#645C52]">Event Title *</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-[#D9CEBE] bg-white px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-[#645C52]">Location</span>
              <input
                type="text"
                maxLength={120}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full rounded-xl border border-[#D9CEBE] bg-white px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[#645C52]">Short Note / Vibe</span>
            <input
              type="text"
              maxLength={200}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full rounded-xl border border-[#D9CEBE] bg-white px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:outline-none"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-xs font-medium text-[#645C52]">
                <Calendar className="h-3.5 w-3.5" /> Start Date *
              </span>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-xl border border-[#D9CEBE] bg-white px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-xs font-medium text-[#645C52]">
                <Calendar className="h-3.5 w-3.5" /> End Date *
              </span>
              <input
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-xl border border-[#D9CEBE] bg-white px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-xs font-medium text-[#645C52]">
                <Flame className="h-3.5 w-3.5 text-[#C85A32]" /> Auto-Wipe Window
              </span>
              <select
                value={expiryWindowDays}
                onChange={(e) => setExpiryWindowDays(Number(e.target.value))}
                className="w-full rounded-xl border border-[#D9CEBE] bg-white px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:outline-none"
              >
                <option value={1}>1 day after event</option>
                <option value={3}>3 days after event</option>
                <option value={7}>7 days after event</option>
                <option value={14}>14 days after event</option>
                <option value={30}>30 days after event</option>
              </select>
            </label>
          </div>

          <div className="space-y-3 rounded-2xl border border-[#E4DACB] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#191715]">
                <Lock className="h-3.5 w-3.5 text-[#C85A32]" />
                Room PIN ({event.hasPin ? "Active" : "Open link · No PIN"})
              </span>
              {event.isDemo && (
                <span className="text-[11px] text-[#645C52]">
                  Demo room PIN cannot be modified.
                </span>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-[#645C52]">
                  New Room PIN (optional)
                </span>
                <input
                  type="text"
                  minLength={3}
                  maxLength={24}
                  disabled={event.isDemo || removePin}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder={event.hasPin ? "Leave blank to keep current PIN" : "3–24 characters"}
                  className="w-full rounded-xl border border-[#D9CEBE] bg-[#FAF7F2] px-3 py-2 text-sm text-[#191715] focus:border-[#1E4635] focus:bg-white focus:outline-none disabled:opacity-50"
                />
              </label>

              {event.hasPin && (
                <label className="flex items-center gap-2 pt-5 text-xs font-medium text-[#645C52]">
                  <input
                    type="checkbox"
                    disabled={event.isDemo}
                    checked={removePin}
                    onChange={(e) => {
                      setRemovePin(e.target.checked);
                      if (e.target.checked) setNewPin("");
                    }}
                    className="h-4 w-4 accent-[#C85A32]"
                  />
                  Remove room PIN
                </label>
              )}
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#E4DACB] bg-white p-3.5">
            <input
              type="checkbox"
              checked={offlinePact}
              onChange={(e) => setOfflinePact(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#1E4635]"
            />
            <span className="text-xs text-[#645C52]">
              <strong className="flex items-center gap-1 text-sm text-[#191715]">
                <ShieldCheck className="h-4 w-4 text-[#1E4635]" />
                No Social Posting / Offline Pact
              </strong>
              Remind everyone to keep photos inside this private room until the countdown wipes them.
            </span>
          </label>

          {saveError && (
            <p className="rounded-xl border border-[#F2C6B6] bg-[#FBEAE3] px-3 py-2 text-xs font-medium text-[#9B3614]">
              {saveError}
            </p>
          )}
          {savedMessage && (
            <p className="inline-flex items-center gap-1.5 rounded-xl bg-[#EAF2ED] px-3 py-2 text-xs font-semibold text-[#1E4635]">
              <Check className="h-3.5 w-3.5" />
              {savedMessage}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#1E4635] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#153326] disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>

        {/* Section 2: Attendees */}
        <section className="mt-6 space-y-3 border-t border-[#E4DACB] pt-5">
          <div className="flex items-center gap-1.5">
            <Users className="h-4 w-4 text-[#1E4635]" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#645C52]">
              Attendees ({guests.length} {guests.length === 1 ? "guest" : "guests"})
            </h3>
          </div>

          {attendeeError && (
            <p className="rounded-xl border border-[#F2C6B6] bg-[#FBEAE3] px-3 py-2 text-xs font-medium text-[#9B3614]">
              {attendeeError}
            </p>
          )}

          {guests.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#D9CEBE] bg-white px-4 py-3 text-xs text-[#645C52]">
              No guests have joined yet.
            </p>
          ) : (
            <div className="space-y-2">
              {guests.map((person) => (
                <div
                  key={person.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#E4DACB] bg-white px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: person.avatarColor }}
                    />
                    <span className="text-sm font-medium text-[#191715]">{person.name}</span>
                  </div>

                  <button
                    type="button"
                    aria-label={`Remove ${person.name}`}
                    disabled={busyAttendeeId === person.id}
                    onClick={() => void handleRemoveAttendee(person.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#F2C6B6] px-2.5 py-1 text-xs font-semibold text-[#9B3614] hover:bg-[#FBEAE3] disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {busyAttendeeId === person.id ? "Removing…" : "Remove"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 3: Danger Zone */}
        <section className="mt-6 space-y-3 rounded-2xl border border-[#F2C6B6] bg-[#FBEAE3]/70 p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#9B3614]" />
            <div>
              <h3 className="text-sm font-bold text-[#9B3614]">Danger Zone · Wipe Room Now</h3>
              <p className="mt-0.5 text-xs text-[#645C52]">
                Immediately and permanently destroys this room along with every photo, itinerary
                stop, poll, and expense record. This cannot be undone.
              </p>
            </div>
          </div>

          {wipeError && (
            <p className="rounded-xl border border-[#F2C6B6] bg-white px-3 py-2 text-xs font-medium text-[#9B3614]">
              {wipeError}
            </p>
          )}

          {event.isDemo ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#645C52]">
                Demo room cannot be permanently wiped.
              </span>
              <button
                type="button"
                disabled
                className="cursor-not-allowed rounded-xl bg-[#C85A32]/40 px-4 py-2 text-xs font-semibold text-white"
              >
                Wipe Room Now
              </button>
            </div>
          ) : !confirmWipe ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#9B3614] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#7D2B0F]"
              >
                <Flame className="h-3.5 w-3.5" />
                Wipe Room Now
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={wiping}
                onClick={() => setConfirmWipe(false)}
                className="rounded-xl border border-[#D9CEBE] bg-white px-3.5 py-2 text-xs font-semibold text-[#191715] hover:bg-[#FAF7F2]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={wiping}
                onClick={() => void handleWipeRoom()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#9B3614] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#7D2B0F] disabled:opacity-60"
              >
                <Flame className="h-3.5 w-3.5" />
                {wiping ? "Wiping…" : "Confirm Permanent Wipe"}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
