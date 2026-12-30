export const categories = ["Power tools", "Garden", "Kitchen", "Camping", "Hand tools", "Other"];
export const conditions = ["Like new", "Good", "Well used"];
export const today = () => new Date().toISOString().slice(0, 10);
export const nowUTC = () => new Date().toISOString().slice(0, 16);
export const hasTime = (value: string) => value.length === 16;
export const toPoint = (value: string) => (value.length === 10 ? `${value}T00:00` : value);
export const formatSlot = (value: string) => value.replace("T", " ");
export function nextDay(day: string) {
  return new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}
export function endPoint(start: string, end: string) {
  if (start.length === 10 && end.length === 10 && start === end) return `${nextDay(end)}T00:00`;
  return toPoint(end);
}
function validDay(day: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().startsWith(day)
  );
}
function valid(value: string) {
  if (validDay(value)) return true;
  if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  return validDay(value.slice(0, 10));
}
const toMs = (value: string) => Date.parse(`${toPoint(value)}:00Z`);
export function rangeError(start: string, end: string, now: string) {
  if (!valid(start) || !valid(end) || isPastStart(start, now))
    return "Choose valid dates starting today or later.";
  if (endPoint(start, end) <= toPoint(now)) return "Choose a return time in the future.";
  if (hasTime(start) || hasTime(end)) {
    if (toMs(end) <= toMs(start)) return "End date and time must be after start date and time.";
  } else if (toMs(end) < toMs(start)) {
    return "Choose valid dates starting today or later.";
  }
  if (
    toMs(endPoint(start, end)) - toMs(start) > 30 * 86400000 ||
    toMs(endPoint(start, end)) - toMs(now.slice(0, 10)) > 180 * 86400000
  )
    return "Choose up to 30 days within the next 180 days.";
}
export function isPastStart(start: string, now: string) {
  return hasTime(start) ? start < toPoint(now) : start < now.slice(0, 10);
}
export function intervalLabel(start: string, end: string) {
  return `${formatSlot(toPoint(start))} → ${formatSlot(endPoint(start, end))} UTC`;
}
export function canReturn(status: string, start: string, now: string, involved: boolean) {
  return involved && status === "approved" && toPoint(start) <= toPoint(now);
}
export function addDays(day: string, offset: number) {
  return new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + offset * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function detectTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || tz === "UTC" || tz === "Etc/UTC" || tz === "Etc/GMT" || tz === "GMT") return null;
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}
function zonedParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}
export function todayInZone(timeZone: string, nowMs = Date.now()) {
  if (timeZone === "UTC") return new Date(nowMs).toISOString().slice(0, 10);
  return zonedParts(nowMs, timeZone).slice(0, 10);
}
export function zonedToUTC(date: string, time: string, timeZone: string): string | null {
  if (!validDay(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  if (timeZone === "UTC") return `${date}T${time}`;
  const target = `${date}T${time}`;
  const targetMs = Date.parse(`${target}:00Z`);
  let guess = targetMs;
  for (let i = 0; i < 3; i++) {
    const seen = zonedParts(guess, timeZone);
    const diff = Date.parse(`${seen}:00Z`) - targetMs;
    if (diff === 0) break;
    guess -= diff;
  }
  if (zonedParts(guess, timeZone) !== target) return null;
  return new Date(guess).toISOString().slice(0, 16);
}
export function utcToZonedLabel(value: string, timeZone: string) {
  const ms = Date.parse(`${toPoint(value)}:00Z`);
  if (!Number.isFinite(ms)) return formatSlot(value);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(new Date(ms));
}
export function durationLabel(start: string, end: string) {
  const mins = Math.round((toMs(endPoint(start, end)) - toMs(start)) / 60000);
  if (!Number.isFinite(mins) || mins <= 0) return "";
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours) parts.push(`${hours}h`);
  if (remMins) parts.push(`${remMins}m`);
  return parts.join(" ");
}
export function buildRequestRange(
  mode: "single" | "range" | "timed",
  input: { start: string; end: string; startTime: string; endTime: string; timeZone: string },
): { start: string; end: string; error?: string } {
  const { start, end, startTime, endTime, timeZone } = input;
  if (mode === "single") {
    if (!validDay(start)) return { start: "", end: "", error: "Choose a valid date." };
    if (timeZone === "UTC") return { start, end: start };
    const s = zonedToUTC(start, "00:00", timeZone);
    const e = zonedToUTC(addDays(start, 1), "00:00", timeZone);
    if (!s || !e)
      return { start: "", end: "", error: "Midnight doesn’t exist on that date in your timezone. Switch to UTC or pick specific times." };
    return { start: s, end: e };
  }
  if (mode === "range") {
    if (!validDay(start) || !validDay(end)) return { start: "", end: "", error: "Choose start and end dates." };
    if (end < start) return { start: "", end: "", error: "Last day must be on or after the start day." };
    if (timeZone === "UTC") return { start, end: end === start ? start : addDays(end, 1) };
    const s = zonedToUTC(start, "00:00", timeZone);
    const e = zonedToUTC(addDays(end, 1), "00:00", timeZone);
    if (!s || !e)
      return { start: "", end: "", error: "Midnight doesn’t exist on one of those dates in your timezone. Switch to UTC or pick specific times." };
    return { start: s, end: e };
  }
  if (!validDay(start) || !validDay(end))
    return { start: "", end: "", error: "Choose start and return dates." };
  const s = zonedToUTC(start, startTime || "00:00", timeZone);
  const e = zonedToUTC(end, endTime || "00:00", timeZone);
  if (!s || !e)
    return {
      start: "",
      end: "",
      error: "One of those times doesn’t exist in your timezone (daylight saving jump). Choose another time or switch to UTC.",
    };
  return { start: s, end: e };
}
