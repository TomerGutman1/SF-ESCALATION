// The public half of the key that signs the events. The private half is only in Salesforce.
export const PUBLIC_KEY =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEe1l5AYeE9UjYzTJVe5IrHoZeaQyRXen6qdxRoR8jGBA95c1eegRZStLva51WUJH0eitSku1cY5uHd+mYmnU5gg==";
const MAX_AGE_MS = 10 * 60 * 1000;
const MAX_EVENTS = 200; // the most cases that Salesforce gives to one trigger call

export type CaseEvent = { id: string; case_number: string };

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Returns the events of a message that Salesforce signed in the last ten minutes, or null for any other message. */
export async function readEvents(
  body: string,
  signature: string | null,
  now = Date.now(),
  publicKey = PUBLIC_KEY,
): Promise<CaseEvent[] | null> {
  if (!signature) return null;
  try {
    const algorithm = { name: "ECDSA", namedCurve: "P-256" };
    const key = await crypto.subtle.importKey("spki", bytes(publicKey), algorithm, false, ["verify"]);
    const genuine = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, key, bytes(signature), new TextEncoder().encode(body),
    );
    if (!genuine) return null;
    const { sent_at, events } = JSON.parse(body);
    if (!(Math.abs(now - Date.parse(sent_at)) <= MAX_AGE_MS)) return null;
    if (!Array.isArray(events) || events.length > MAX_EVENTS) return null;
    const valid = events.every((e) => /^[\w:]{1,64}$/.test(e?.id) && /^\d{8}$/.test(e?.case_number));
    return valid ? events : null;
  } catch {
    return null;
  }
}
