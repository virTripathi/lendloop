import { useEffect, useState, useRef } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import { api } from "../convex/_generated/api";
import { categories, conditions, intervalLabel, rangeError, nowUTC } from "../convex/rules";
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
  revision: number;
  trusted: boolean;
};
export type Dialog = "new" | Tool;
export type NoticeKind = "success" | "warning" | "error";
export function noticeKind(message: string): NoticeKind {
  return /unavailable|overlap|overdue|outstanding reservation/i.test(message) ? "warning" : "error";
}
export function problem(e: unknown) {
  return e instanceof ConvexError ? String(e.data) : "Couldn’t save. Please try again.";
}
function dates(data: FormData) {
  const slot = (key: string) => {
    const date = data.get(key),
      time = data.get(`${key}Time`);
    return date ? String(date) + (time ? `T${time}` : "") : "";
  };
  return { start: slot("start"), end: slot("end") };
}
function addDays(day: string, offset: number) {
  return new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + offset * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="confirm-heading">
      <div className="confirm-body">
        <h2 id="confirm-heading">{title}</h2>
        <p>{message}</p>
        <div className="actions">
          <button type="button" className="quiet" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              ref.current?.close();
              onConfirm();
            }}
          >
            {confirmLabel}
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
  done: (message: string, kind?: NoticeKind) => void;
}) {
  const tool = item === "new" ? undefined : item;
  const request = tool && !tool.mine;
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const save = useMutation(board.save),
    borrow = useMutation(board.borrow);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [preview, setPreview] = useState("");
  const errorKind = error ? noticeKind(error) : "error";
  const maxDay = addDays(day, 180);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        if (saving) e.preventDefault();
      }}
      onClose={close}
      aria-labelledby="heading"
    >
      <form
        onChange={(e) => {
          if (!request) return;
          const { start, end } = dates(new FormData(e.currentTarget));
          setPreview(
            start && end ? (rangeError(start, end, nowUTC()) ?? intervalLabel(start, end)) : "",
          );
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          setSaving(true);
          setError("");
          const data = new FormData(e.currentTarget);
          const get = (key: string) => String(data.get(key) ?? "");
          try {
            if (request) {
              await borrow({ tool: tool.id, revision: tool.revision, ...dates(data) });
            } else
              await save({
                id: tool?.id,
                name: get("name"),
                category: get("category"),
                condition: get("condition"),
                description: get("description"),
              });
            done(request ? "Request sent. Check My requests for updates." : "Listing saved.", "success");
            ref.current?.close();
          } catch (e) {
            const msg = problem(e);
            setError(msg);

            setSaving(false);
          }
        }}
      >
        <h2 id="heading">{request ? `Borrow ${tool.name}` : tool ? "Edit listing" : "List a tool"}</h2>
        {request ? (
          <>
            <p>
              Up to 30 days in UTC. Times default to midnight. Choose the same date twice without times
              for one full day. The tool is due at the end shown.
            </p>
            <fieldset className="slot">
              <legend>From</legend>
              <div className="slot-row">
                <input required name="start" type="date" min={day} max={maxDay} aria-label="Start date" />
                <input
                  name="startTime"
                  type="time"
                  step={60}
                  aria-label="Start time (optional, hours and minutes, UTC)"
                />
              </div>
            </fieldset>
            <fieldset className="slot">
              <legend>Return by</legend>
              <div className="slot-row">
                <input required name="end" type="date" min={day} max={maxDay} aria-label="End date" />
                <input
                  name="endTime"
                  type="time"
                  step={60}
                  aria-label="End time (optional, hours and minutes, UTC)"
                />
              </div>
            </fieldset>
            <output>{preview}</output>
          </>
        ) : (
          <>
            {tool && <p>Changing this listing closes pending requests and notifies borrowers.</p>}
            <label>
              Tool name
              <input required name="name" maxLength={80} defaultValue={tool?.name} />
            </label>
            <label>
              Category
              <select name="category" defaultValue={tool?.category}>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Condition
              <select name="condition" defaultValue={tool?.condition}>
                {conditions.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Short description
              <textarea required name="description" maxLength={400} defaultValue={tool?.description} />
            </label>
          </>
        )}
        {error && (
          <div role="alert" className={`notice notice-${errorKind}`}>
            {error}
          </div>
        )}
        <div className="actions">
          <button type="button" disabled={saving} className="quiet" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button type="submit" disabled={saving}>
            {saving ? "Saving…" : request ? "Send request" : "Save listing"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
