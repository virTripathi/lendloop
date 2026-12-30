const bytes = new TextEncoder();
async function key(secret: string) {
  if (!secret || bytes.encode(secret).length < 32) throw Error("Missing signing key");
  return crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}
export async function sign(secret: string, message: object) {
  const body = JSON.stringify({ at: Date.now(), ...message });
  const digest = await crypto.subtle.sign("HMAC", await key(secret), bytes.encode(body));
  return {
    body,
    mac: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""),
  };
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export async function verify(secret: string, envelope: unknown): Promise<Record<string, unknown>> {
  if (!isRecord(envelope)) throw Error();
  const { body, mac } = envelope;
  if (typeof body !== "string" || typeof mac !== "string" || !/^([a-f0-9]{64})$/.test(mac))
    throw Error();
  const signature = Uint8Array.from(mac.match(/../g) ?? [], (x) => parseInt(x, 16));
  if (!(await crypto.subtle.verify("HMAC", await key(secret), signature, bytes.encode(body))))
    throw Error();
  const message: unknown = JSON.parse(body);
  if (
    !isRecord(message) ||
    !Number.isSafeInteger(message.at) ||
    Math.abs(Date.now() - Number(message.at)) > 300000
  )
    throw Error();
  return message;
}
