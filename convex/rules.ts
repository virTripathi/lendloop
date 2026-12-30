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
