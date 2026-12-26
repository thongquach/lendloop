// Both directions sign `timestamp.METHOD.path.body` with HMAC-SHA256, each with its own secret.
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const SIGNATURE_HEADER = "x-lendloop-signature";
export const MAX_AGE_SECONDS = 300;

const encoder = new TextEncoder();

function importKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

function message(timestamp: string, method: string, path: string, body: string) {
  return encoder.encode(`${timestamp}.${method}.${path}.${body}`);
}

export async function signedHeaders(
  secret: string,
  method: string,
  path: string,
  body: string,
  nowMs: number,
): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(nowMs / 1000));
  const key = await importKey(secret, "sign");
  const signature = await crypto.subtle.sign("HMAC", key, message(timestamp, method, path, body));
  const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: hex };
}

export async function verifySignature(
  secret: string,
  request: { headers: Headers; method: string; path: string; body: string },
  nowMs: number,
): Promise<boolean> {
  const timestamp = request.headers.get(TIMESTAMP_HEADER) ?? "";
  const signature = request.headers.get(SIGNATURE_HEADER) ?? "";
  if (!/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;

  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
  const key = await importKey(secret, "verify");
  // subtle.verify compares in constant time.
  return await crypto.subtle.verify(
    "HMAC",
    key,
    bytes,
    message(timestamp, request.method, request.path, request.body),
  );
}
