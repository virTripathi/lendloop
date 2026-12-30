import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { verify } from "./signing";

const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 128;
const validKinds = new Set(["pending", "approved", "declined", "returned"]);
const validDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

const http = httpRouter();
http.route({
  path: "/automation",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    let message: Awaited<ReturnType<typeof verify>>;
    try {
      const limit = 16384;
      if (Number(request.headers.get("content-length")) > limit)
        return new Response(null, { status: 413 });
      const reader = request.body?.getReader();
      if (!reader) throw Error();
      const bytes = new Uint8Array(limit);
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.length > limit) {
          await reader.cancel();
          return new Response(null, { status: 413 });
        }
        bytes.set(value, size);
        size += value.length;
      }
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
      message = await verify(process.env.N8N_TO_CONVEX_KEY ?? "", JSON.parse(raw));
    } catch {
      return new Response("Unauthorized", { status: 401 });
    }
    const { op, execution } = message;
    if (typeof execution !== "string" || !/^[-\w]{1,80}$/.test(execution))
      return new Response(null, { status: 400 });
    const api = internal.automation;
    if (op === "overdue") {
      const { cursor } = message;
      if (cursor !== null && typeof cursor !== "string") return new Response(null, { status: 400 });
      return Response.json(await ctx.runQuery(api.overdue, { cursor }));
    }
    if (op === "receipt") {
      const { id, attempt, kind } = message;
      if (
        !validId(id) ||
        !Number.isInteger(attempt) ||
        Number(attempt) <= 0 ||
        typeof kind !== "string" ||
        !validKinds.has(kind)
      )
        return new Response(null, { status: 400 });
      const outcome = await ctx.runMutation(api.receipt, {
        id: id as Id<"events">,
        attempt: Number(attempt),
        kind,
        execution,
      });
      if (outcome === "stale") return Response.json({ ok: true, ignored: "stale" });
    } else if (op === "remind") {
      const { ids, day } = message;
      if (!Array.isArray(ids) || ids.length > 25 || !ids.every(validId) || !validDay(day))
        return new Response(null, { status: 400 });
      await ctx.runMutation(api.remind, { ids: ids as Id<"loans">[], day, execution });
    } else return new Response(null, { status: 400 });
    const next = typeof message.next === "string" || message.next === null ? message.next : null;
    return Response.json({ ok: true, next });
  }),
});
export default http;
