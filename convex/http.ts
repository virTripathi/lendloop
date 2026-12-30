import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { verify } from "./signing";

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
    if (op === "overdue")
      return Response.json(await ctx.runQuery(api.overdue, { cursor: message.cursor }));
    if (op === "receipt") {
      const { id, attempt, kind } = message;
      const outcome = await ctx.runMutation(api.receipt, { id, attempt, kind, execution });
      if (outcome === "stale") return Response.json({ ok: true, ignored: "stale" });
    } else if (op === "remind") {
      const { ids, day } = message;
      await ctx.runMutation(api.remind, { ids, day, execution });
    } else return new Response(null, { status: 400 });
    return Response.json({ ok: true, next: message.next ?? null });
  }),
});
export default http;
