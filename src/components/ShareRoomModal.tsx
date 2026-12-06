"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, Lock, QrCode, Users, X } from "lucide-react";
import QRCode from "qrcode";

interface ShareRoomModalProps {
  slug: string;
  title: string;
  hasPin: boolean;
  onClose: () => void;
}

export function ShareRoomModal({ slug, title, hasPin, onClose }: ShareRoomModalProps) {
  const [inviteUrl, setInviteUrl] = useState(`/e/${slug}`);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const fullUrl =
      typeof window !== "undefined" ? `${window.location.origin}/e/${slug}` : `/e/${slug}`;
    setInviteUrl(fullUrl);

    let cancelled = false;
    QRCode.toDataURL(fullUrl, {
      width: 280,
      margin: 2,
      color: {
        dark: "#191715",
        light: "#FFFFFF",
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrError("Could not generate QR image in this browser.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function copyInviteUrl() {
    if (typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in non-HTTPS contexts
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-room-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl border border-[#E4DACB] bg-[#FAF7F2] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF2ED] text-[#1E4635]">
              <QrCode className="h-5 w-5" />
            </span>
            <div>
              <h2 id="share-room-title" className="text-lg font-bold text-[#191715]">
                Share Secret Room
              </h2>
              <p className="text-xs text-[#645C52]">{title}</p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close share modal"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[#645C52] hover:bg-[#E4DACB]/50 hover:text-[#191715]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center rounded-2xl border border-[#E4DACB] bg-white p-5">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`QR code for ${title}`}
              data-testid="room-qr-image"
              className="h-56 w-56 rounded-xl border border-[#F3EDE2]"
            />
          ) : qrError ? (
            <p className="py-12 text-center text-xs text-[#9B3614]">{qrError}</p>
          ) : (
            <div className="flex h-56 w-56 items-center justify-center rounded-xl bg-[#FAF7F2] text-xs text-[#645C52]">
              Generating QR code…
            </div>
          )}

          <p className="mt-3 text-center text-[11px] font-medium text-[#645C52]">
            Generated 100% locally in your browser — no link is sent to third-party QR services.
          </p>
        </div>

        <div className="mt-4 space-y-3">
          <div className="rounded-xl border border-[#D9CEBE] bg-white px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#645C52]">
              Secret Invite URL
            </span>
            <p className="font-mono-label mt-0.5 break-all text-xs font-medium text-[#191715]">
              {inviteUrl}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copyInviteUrl()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1E4635] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#153326]"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Link Copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Invite Link
                </>
              )}
            </button>

            {qrDataUrl && (
              <a
                href={qrDataUrl}
                download={`${slug}-qr.png`}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D9CEBE] bg-white px-4 py-2.5 text-xs font-semibold text-[#191715] transition hover:bg-[#F3EDE2]"
              >
                <Download className="h-3.5 w-3.5 text-[#C85A32]" />
                Download QR (.png)
              </a>
            )}
          </div>

          {hasPin ? (
            <div className="flex items-start gap-2 rounded-xl border border-[#E4DACB] bg-[#F3EDE2]/70 px-3 py-2.5 text-xs text-[#645C52]">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C85A32]" />
              <span>
                This room is PIN-protected. Guests scanning the QR code will still need to enter
                the shared PIN (never embedded in the QR link for privacy).
              </span>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-xl border border-[#E4DACB] bg-[#EAF2ED]/60 px-3 py-2.5 text-xs text-[#1E4635]">
              <Users className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Anyone with this link or QR code can join immediately by entering just their first
                name.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
