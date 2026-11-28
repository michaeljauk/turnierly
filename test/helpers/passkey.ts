/**
 * A software passkey authenticator for tests. It builds the same bytes a browser and a platform
 * authenticator send: CBOR attestation object ("none"), authenticator data with the flags
 * UP, UV (and AT at registration), COSE public keys, and signatures over
 * authenticatorData || SHA-256(clientDataJSON). ES256 signatures are DER encoded as WebAuthn
 * requires; RS256 signatures are raw PKCS#1 v1.5.
 */
import { base64url } from "../../src/auth/crypto";

type CborValue = number | string | Uint8Array | Map<CborValue, CborValue> | CborValue[];

function head(major: number, length: number): number[] {
  if (length < 24) return [(major << 5) | length];
  if (length < 0x100) return [(major << 5) | 24, length];
  if (length < 0x10000) return [(major << 5) | 25, length >> 8, length & 0xff];
  return [
    (major << 5) | 26,
    (length >>> 24) & 0xff,
    (length >> 16) & 0xff,
    (length >> 8) & 0xff,
    length & 0xff,
  ];
}

/** Minimal CBOR encoder: integers, text, bytes, arrays, maps. Enough for WebAuthn. */
export function cbor(value: CborValue): Uint8Array {
  const out: number[] = [];
  const write = (v: CborValue): void => {
    if (typeof v === "number") {
      out.push(...(v >= 0 ? head(0, v) : head(1, -1 - v)));
    } else if (typeof v === "string") {
      const bytes = new TextEncoder().encode(v);
      out.push(...head(3, bytes.length), ...bytes);
    } else if (v instanceof Uint8Array) {
      out.push(...head(2, v.length), ...v);
    } else if (Array.isArray(v)) {
      out.push(...head(4, v.length));
      for (const item of v) write(item);
    } else {
      out.push(...head(5, v.size));
      for (const [k, item] of v) {
        write(k);
        write(item);
      }
    }
  };
  write(value);
  return new Uint8Array(out);
}

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
};

const b64 = (s: string): Uint8Array => {
  const base64 = s.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

const sha256 = async (data: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data)));

/** IEEE P1363 r||s to an ASN.1 DER ECDSA signature. */
function derSignature(raw: Uint8Array): Uint8Array {
  const int = (bytes: Uint8Array): number[] => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    const trimmed = Array.from(bytes.slice(i));
    if ((trimmed[0] ?? 0) & 0x80) trimmed.unshift(0);
    return [0x02, trimmed.length, ...trimmed];
  };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

export type Algorithm = "ES256" | "RS256";

interface CreationOptions {
  challenge: string;
  rp: { id?: string };
  user: { id: string };
}

interface RequestOptions {
  challenge: string;
  rpId?: string;
}

export class SoftAuthenticator {
  private counter = 0;
  readonly credentialId = crypto.getRandomValues(new Uint8Array(16));
  private userHandle = "";

  private constructor(
    readonly alg: Algorithm,
    private readonly keys: CryptoKeyPair,
  ) {}

  static async create(alg: Algorithm = "ES256"): Promise<SoftAuthenticator> {
    const keys =
      alg === "ES256"
        ? await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
            "sign",
            "verify",
          ])
        : await crypto.subtle.generateKey(
            {
              name: "RSASSA-PKCS1-v1_5",
              modulusLength: 2048,
              publicExponent: new Uint8Array([1, 0, 1]),
              hash: "SHA-256",
            },
            true,
            ["sign", "verify"],
          );
    return new SoftAuthenticator(alg, keys as CryptoKeyPair);
  }

  get id(): string {
    return base64url(this.credentialId);
  }

  private async coseKey(): Promise<Uint8Array> {
    const jwk = (await crypto.subtle.exportKey("jwk", this.keys.publicKey)) as JsonWebKey;
    if (this.alg === "ES256") {
      return cbor(
        new Map<CborValue, CborValue>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, b64(jwk.x as string)],
          [-3, b64(jwk.y as string)],
        ]),
      );
    }
    return cbor(
      new Map<CborValue, CborValue>([
        [1, 3],
        [3, -257],
        [-1, b64(jwk.n as string)],
        [-2, b64(jwk.e as string)],
      ]),
    );
  }

  private async sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
    if (this.alg === "ES256") {
      const raw = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        this.keys.privateKey,
        data,
      );
      return derSignature(new Uint8Array(raw));
    }
    return new Uint8Array(
      await crypto.subtle.sign("RSASSA-PKCS1-v1_5", this.keys.privateKey, data),
    );
  }

  private counterBytes(): Uint8Array {
    const c = this.counter;
    return new Uint8Array([(c >>> 24) & 0xff, (c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]);
  }

  /** Answers `navigator.credentials.create()` for the given options. */
  async register(options: CreationOptions, origin: string) {
    this.userHandle = options.user.id;
    const rpId = options.rp.id ?? new URL(origin).hostname;
    const clientData = new TextEncoder().encode(
      JSON.stringify({
        type: "webauthn.create",
        challenge: options.challenge,
        origin,
        crossOrigin: false,
      }),
    );
    const idLength = new Uint8Array([0, this.credentialId.length]);
    const authData = concat(
      await sha256(new TextEncoder().encode(rpId)),
      new Uint8Array([FLAG_UP | FLAG_UV | FLAG_AT]),
      this.counterBytes(),
      new Uint8Array(16),
      idLength,
      this.credentialId,
      await this.coseKey(),
    );
    const attestationObject = cbor(
      new Map<CborValue, CborValue>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: base64url(clientData),
        attestationObject: base64url(attestationObject),
        transports: ["internal"],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  /** Answers `navigator.credentials.get()` for the given options. */
  async login(options: RequestOptions, origin: string, overrides: { flags?: number } = {}) {
    this.counter++;
    const rpId = options.rpId ?? new URL(origin).hostname;
    const clientData = new TextEncoder().encode(
      JSON.stringify({
        type: "webauthn.get",
        challenge: options.challenge,
        origin,
        crossOrigin: false,
      }),
    );
    const authData = concat(
      await sha256(new TextEncoder().encode(rpId)),
      new Uint8Array([overrides.flags ?? FLAG_UP | FLAG_UV]),
      this.counterBytes(),
    );
    const signature = await this.sign(concat(authData, await sha256(clientData)));
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: base64url(clientData),
        authenticatorData: base64url(authData),
        signature: base64url(signature),
        userHandle: this.userHandle,
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }
}
