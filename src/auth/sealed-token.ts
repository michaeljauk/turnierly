/**
 * Helper link tokens at rest. D1 keeps only the SHA-256 hash of a token, for the lookup. The room
 * keeps the token sealed, so an organiser can show a link again after a reload: AES-GCM with a
 * key that HKDF derives from SESSION_SECRET. The link id is the additional data, so a sealed
 * token opens only for its own link. A storage copy without the secret reveals no link.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Separates this key from every other use of SESSION_SECRET. */
const KEY_INFO = encoder.encode("turnierwand helper link token v1");
const IV_BYTES = 12;
/**
 * HKDF without a salt (RFC 5869, 2.2). SESSION_SECRET is a random value of at least 32
 * characters, which is already uniform key material. A salt would add nothing, and the info label
 * keeps this key apart from every other use of the secret.
 */
const NO_SALT = new Uint8Array(0);

/** Derived keys per secret. Deriving on every call costs CPU on the Free plan. */
const keys = new Map<string, Promise<CryptoKey>>();

function sealKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle
      .importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: NO_SALT, info: KEY_INFO },
          base,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
      );
    keys.set(secret, key);
  }
  return key;
}

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export interface SealInput {
  secret: string;
  linkId: string;
  token: string;
}

/** The token sealed for its link: `base64(iv).base64(ciphertext)`. */
export async function sealToken({ secret, linkId, token }: SealInput): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(linkId) },
    await sealKey(secret),
    encoder.encode(token),
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
}

export interface OpenInput {
  secret: string;
  linkId: string;
  sealed: string;
}

/** The token, or null when the value does not open with this secret for this link. */
export async function openToken({ secret, linkId, sealed }: OpenInput): Promise<string | null> {
  const [iv, data] = sealed.split(".");
  if (!iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(iv), additionalData: encoder.encode(linkId) },
      await sealKey(secret),
      fromBase64(data),
    );
    return decoder.decode(plain);
  } catch {
    return null;
  }
}
