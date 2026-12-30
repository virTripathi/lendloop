import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import { api } from "../convex/_generated/api";
import {
  addDays,
  buildRequestRange,
  categories,
  conditions,
  detectTimeZone,
  durationLabel,
  endPoint,
  nowUTC,
  rangeError,
  todayInZone,
  toPoint,
  utcToZonedLabel,
} from "../convex/rules";

const board = api.board;

export type Tool = {
  id: Id<"tools">;
  name: string;
  category: string;
  description: string;
  condition: string;
  mine: boolean;
  taken: boolean;
  reserved: boolean;
  busyStart?: string;
  busyEnd?: string;
  hasApproved: boolean;
  pendingCount: number;
  revision: number;
  trusted: boolean;
  lenderRef?: string;
  lenderListingCount?: number;
};

export type Dialog = "new" | Tool;
export type NoticeKind = "success" | "warning" | "error";

export function noticeKind(message: string): NoticeKind {
  return /unavailable|overlap|overdue|outstanding reservation/i.test(message) ? "warning" : "error";
}

export function problem(e: unknown, fallback = "Couldn’t save. Please try again.") {
  return e instanceof ConvexError ? String(e.data) : fallback;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  workingLabel = "Working…",
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  workingLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={onClose}
      aria-labelledby="confirm-heading"
    >
      <div className="confirm-body">
        <div className="dialog-head">
          <h2 id="confirm-heading">{title}</h2>
          <button
            type="button"
            className="notice-close"
            disabled={busy}
            aria-label="Close dialog"
            onClick={() => ref.current?.close()}
          >
            ×
          </button>
        </div>
        <p>{message}</p>
        {error && (
          <div role="alert" className={`notice notice-${noticeKind(error)}`}>
            <span>{error}</span>
          </div>
        )}
        <div className="actions">
          <button type="button" className="quiet" disabled={busy} onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? "danger" : undefined}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await onConfirm();
                ref.current?.close();
              } catch (e) {
                setError(problem(e, "Couldn’t complete that action. Please try again."));
                setBusy(false);
              }
            }}
          >
            {busy ? workingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="help-heading">
      <div className="confirm-body">
        <div className="dialog-head">
          <h2 id="help-heading">How LendLoop works</h2>
          <button
            type="button"
            className="notice-close"
            aria-label="Close dialog"
            onClick={() => ref.current?.close()}
          >
            ×
          </button>
        </div>
        <p>
          <strong>Requesting:</strong> Pick a single day, a date range, or exact times up to 30 days
          within the next 180 days. Back-to-back bookings ending and starting at the same time are
          allowed.
        </p>
        <p>
          <strong>Approving & returning:</strong> Only the tool’s owner approves or declines requests.
          Once a loan starts, either neighbor can mark it returned. An overdue loan blocks new
          approvals until returned.
        </p>
        <p>
          <strong>Privacy & trust:</strong> Guests see only available tool names and categories.
          Signed-in neighbors see anonymized references instead of emails or IDs. Trusted Lender is an
          admin badge with no extra permissions.
        </p>
        <div className="actions">
          <button type="button" onClick={() => ref.current?.close()}>
            Got it
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function Editor({
  item,
  day,
  close,
  done,
}: {
  item: Dialog;
  day: string;
  close: () => void;
  done: (message: string, kind?: NoticeKind, linkToRequests?: boolean) => void;
}) {
  const tool = item === "new" ? undefined : item;
  const request = !!tool && !tool.mine;
  const ref = useRef<HTMLDialogElement>(null);
  const save = useMutation(board.save);
  const borrow = useMutation(board.borrow);
  const availability = useQuery(board.availability, request ? { tool: tool.id, day } : "skip");

  const [detectedTz, setDetectedTz] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState("UTC");
  const [mode, setMode] = useState<"single" | "range" | "timed">("single");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("17:00");
  const [revision, setRevision] = useState(tool?.revision ?? 0);

  const [name, setName] = useState(tool?.name ?? "");
  const [category, setCategory] = useState(tool?.category ?? "");
  const [condition, setCondition] = useState(tool?.condition ?? "");
  const [description, setDescription] = useState(tool?.description ?? "");

  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
    const local = detectTimeZone();
    if (local) {
      setDetectedTz(local);
      setTimeZone(local);
    }
  }, []);

  const minDay = todayInZone(timeZone);
  const maxDay = addDays(minDay, 180);
  const effectiveEnd = mode === "single" ? startDate : endDate;

  const built = useMemo(() => {
    if (!request) return null;
    if (!startDate || (mode !== "single" && !effectiveEnd)) return null;
    return buildRequestRange(mode, {
      start: startDate,
      end: effectiveEnd,
      startTime,
      endTime,
      timeZone,
    });
  }, [request, mode, startDate, effectiveEnd, startTime, endTime, timeZone]);

  const validationError = useMemo(() => {
    if (!request || !built) return "";
    if (built.error) return built.error;
    return rangeError(built.start, built.end, nowUTC()) ?? "";
  }, [request, built]);

  const overlappingSlot = useMemo(() => {
    if (!request || !built || built.error || validationError || !availability) return null;
    if (availability.hasOverdue) return { overdue: true as const };
    const reqStart = toPoint(built.start);
    const reqEnd = endPoint(built.start, built.end);
    const hit = availability.slots.find((s) => s.start < reqEnd && s.end > reqStart);
    return hit ? { overdue: false as const, ...hit } : null;
  }, [request, built, validationError, availability]);

  const revisionStale = request && availability !== undefined && availability.revision !== revision;
  const lockedForEdit = !!tool && tool.mine && tool.hasApproved;
  const requestInvalid =
    request && (!built || !!built.error || !!validationError || !!overlappingSlot);
  const formInvalid =
    !request &&
    (lockedForEdit || !name.trim() || !category || !condition || !description.trim());

  function requestClose() {
    if (saving) return;
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    ref.current?.close();
  }

  const shortTz = timeZone === "UTC" ? "UTC" : timeZone;
  const errorKind = error ? noticeKind(error) : "error";

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClose={close}
      aria-labelledby="heading"
    >
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          setError("");
          if (request) {
            if (!built || built.error) {
              setError(built?.error || "Choose dates to request.");
              return;
            }
            const err = rangeError(built.start, built.end, nowUTC());
            if (err) {
              setError(err);
              return;
            }
            if (overlappingSlot) {
              setError(
                overlappingSlot.overdue
                  ? "This tool has an overdue loan and can’t be booked until it’s returned."
                  : `Overlaps an existing booking (${utcToZonedLabel(overlappingSlot.start, timeZone)} → ${utcToZonedLabel(overlappingSlot.end, timeZone)}).`,
              );
              return;
            }
            setSaving(true);
            try {
              await borrow({ tool: tool.id, revision, start: built.start, end: built.end });
              done("Request sent.", "success", true);
              ref.current?.close();
            } catch (err) {
              setError(problem(err, "Couldn’t send request. Please try again."));
              setSaving(false);
            }
          } else {
            if (lockedForEdit) return;
            if (!name.trim()) {
              setError("Enter a tool name.");
              return;
            }
            if (!category || !condition) {
              setError("Choose a category and condition.");
              return;
            }
            if (!description.trim()) {
              setError("Enter a short description.");
              return;
            }
            setSaving(true);
            try {
              await save({
                id: tool?.id,
                name,
                category,
                condition,
                description,
              });
              done(tool ? "Listing updated." : "Listing published.", "success");
              ref.current?.close();
            } catch (err) {
              setError(problem(err, "Couldn’t save listing. Please try again."));
              setSaving(false);
            }
          }
        }}
      >
        <div className="dialog-head">
          <h2 id="heading">
            {request ? `Borrow ${tool.name}` : tool ? "Edit listing" : "List a tool"}
          </h2>
          <button
            type="button"
            className="notice-close"
            disabled={saving}
            aria-label="Close dialog"
            onClick={requestClose}
          >
            ×
          </button>
        </div>

        {request ? (
          <>
            {detectedTz ? (
              <label>
                Timezone
                <select
                  id="borrow-timezone"
                  name="timeZone"
                  value={timeZone}
                  onChange={(e) => {
                    setTimeZone(e.target.value);
                    setDirty(true);
                  }}
                >
                  <option value={detectedTz}>Local ({detectedTz})</option>
                  <option value="UTC">UTC</option>
                </select>
              </label>
            ) : (
              <p className="field-hint">Timezone: UTC (browser timezone unavailable).</p>
            )}

            <fieldset className="segmented fieldset-bare" aria-label="Booking type">
              <button
                type="button"
                aria-pressed={mode === "single"}
                onClick={() => {
                  setMode("single");
                  setDirty(true);
                }}
              >
                Single day
              </button>
              <button
                type="button"
                aria-pressed={mode === "range"}
                onClick={() => {
                  setMode("range");
                  if (!endDate && startDate) setEndDate(startDate);
                  setDirty(true);
                }}
              >
                Date range
              </button>
            </fieldset>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={mode === "timed"}
                onChange={(e) => {
                  if (e.target.checked) {
                    setMode("timed");
                    if (!endDate && startDate) setEndDate(startDate);
                  } else {
                    setMode("range");
                  }
                  setDirty(true);
                }}
              />
              Pick specific times ({shortTz})
            </label>

            <fieldset className="slot">
              <legend>
                {mode === "single" ? `Day (${shortTz})` : `From (${shortTz})`}
              </legend>
              <div className={mode === "timed" ? "slot-row" : undefined}>
                <input
                  required
                  name="start"
                  type="date"
                  min={minDay}
                  max={maxDay}
                  value={startDate}
                  aria-label="Start date"
                  aria-invalid={!!validationError || !!overlappingSlot}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (mode !== "single" && (!endDate || endDate < e.target.value))
                      setEndDate(e.target.value);
                    setDirty(true);
                  }}
                />
                {mode === "timed" && (
                  <input
                    name="startTime"
                    type="time"
                    step={60}
                    value={startTime}
                    aria-label={`Start time (${shortTz})`}
                    onChange={(e) => {
                      setStartTime(e.target.value);
                      setDirty(true);
                    }}
                  />
                )}
              </div>
              {mode === "single" && (
                <span className="field-hint">Reserves the full day (00:00 → next 00:00 {shortTz}).</span>
              )}
            </fieldset>

            {mode !== "single" && (
              <fieldset className="slot">
                <legend>
                  {mode === "range" ? `Through (inclusive, ${shortTz})` : `Return by (${shortTz})`}
                </legend>
                <div className={mode === "timed" ? "slot-row" : undefined}>
                  <input
                    required
                    name="end"
                    type="date"
                    min={startDate || minDay}
                    max={maxDay}
                    value={endDate}
                    aria-label="End date"
                    aria-invalid={!!validationError || !!overlappingSlot}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      setDirty(true);
                    }}
                  />
                  {mode === "timed" && (
                    <input
                      name="endTime"
                      type="time"
                      step={60}
                      value={endTime}
                      aria-label={`End time (${shortTz})`}
                      onChange={(e) => {
                        setEndTime(e.target.value);
                        setDirty(true);
                      }}
                    />
                  )}
                </div>
                {mode === "range" && (
                  <span className="field-hint">Includes the entire end day until midnight {shortTz}.</span>
                )}
              </fieldset>
            )}

            {availability && (availability.hasOverdue || availability.slots.length > 0) && (
              <div className="busy-box">
                <strong>Already booked</strong>
                {availability.hasOverdue && (
                  <p className="late">An earlier loan is overdue and must be returned first.</p>
                )}
                {availability.slots.length > 0 && (
                  <ul>
                    {availability.slots.slice(0, 5).map((s) => (
                      <li key={`${s.start}-${s.end}`}>
                        {utcToZonedLabel(s.start, timeZone)} → {utcToZonedLabel(s.end, timeZone)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {built && (
              <output
                className={`preview ${
                  built.error || validationError
                    ? "preview-error"
                    : overlappingSlot
                      ? "preview-warn"
                      : ""
                }`}
              >
                {built.error || validationError
                  ? built.error || validationError
                  : overlappingSlot
                    ? overlappingSlot.overdue
                      ? "Unavailable until the overdue loan is returned."
                      : `Overlaps an existing booking (${utcToZonedLabel(overlappingSlot.start, timeZone)} → ${utcToZonedLabel(overlappingSlot.end, timeZone)}).`
                    : `${utcToZonedLabel(built.start, timeZone)} → ${utcToZonedLabel(endPoint(built.start, built.end), timeZone)} (${durationLabel(built.start, built.end)})${
                        timeZone !== "UTC"
                          ? ` · Stored as ${toPoint(built.start).replace("T", " ")} → ${endPoint(built.start, built.end).replace("T", " ")} UTC`
                          : ""
                      }`}
              </output>
            )}

            {(revisionStale || /Listing changed/i.test(error)) && (
              <div role="alert" className="notice notice-warning">
                <span>This listing was updated while you had it open.</span>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => {
                    if (availability) setRevision(availability.revision);
                    setError("");
                  }}
                >
                  Refresh listing
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            {lockedForEdit && (
              <div role="status" className="notice notice-warning">
                <span>
                  This tool has an active or upcoming reservation, so details can’t be changed until
                  it’s returned.
                </span>
              </div>
            )}
            {tool && !lockedForEdit && tool.pendingCount > 0 && (
              <div role="status" className="notice notice-warning">
                <span>
                  Saving changes will close {tool.pendingCount} pending{" "}
                  {tool.pendingCount === 1 ? "request" : "requests"} and notify{" "}
                  {tool.pendingCount === 1 ? "that borrower" : "those borrowers"}.
                </span>
              </div>
            )}
            <label>
              <span className="field-head">
                Tool name <span className="counter">{name.length}/80</span>
              </span>
              <input
                required
                name="name"
                maxLength={80}
                disabled={lockedForEdit}
                placeholder="e.g., Cordless drill"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <label>
              Category
              <select
                required
                name="category"
                disabled={lockedForEdit}
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setDirty(true);
                }}
              >
                <option value="" disabled>
                  Choose a category
                </option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Condition
              <select
                required
                name="condition"
                disabled={lockedForEdit}
                value={condition}
                onChange={(e) => {
                  setCondition(e.target.value);
                  setDirty(true);
                }}
              >
                <option value="" disabled>
                  Choose condition
                </option>
                {conditions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="field-head">
                Short description <span className="counter">{description.length}/400</span>
              </span>
              <textarea
                required
                name="description"
                rows={3}
                maxLength={400}
                disabled={lockedForEdit}
                placeholder="What’s included and any helpful pickup notes?"
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
          </>
        )}

        {confirmDiscard && (
          <div role="alert" className="notice notice-warning">
            <span>Discard your unsaved changes?</span>
            <div className="actions">
              <button type="button" className="quiet" onClick={() => setConfirmDiscard(false)}>
                Keep editing
              </button>
              <button type="button" className="danger" onClick={() => ref.current?.close()}>
                Discard
              </button>
            </div>
          </div>
        )}

        {error && !/Listing changed/i.test(error) && (
          <div role="alert" className={`notice notice-${errorKind}`}>
            <span>{error}</span>
          </div>
        )}

        <div className="actions">
          <button type="button" disabled={saving} className="quiet" onClick={requestClose}>
            Cancel
          </button>
          <button type="submit" disabled={saving || requestInvalid || formInvalid}>
            {saving ? (request ? "Sending…" : "Saving…") : request ? "Send request" : "Save listing"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
