/**
 * A fake OpenID Connect provider for tests. It answers discovery, JWKS and token requests through
 * a `fetch` mock, signs ID tokens with keys made in the test, and checks PKCE and the client
 * credentials the way a real provider does. No network.
 */
import { base64url } from "../../src/auth/crypto";
import { codeChallenge } from "../../src/auth/oidc";

export type FakeAlg = "RS256" | "ES256";

interface PendingCode {
  challenge: string;
  method: string;
  redirectUri: string;
  clientId: string;
  nonce: string;
  claims: Record<string, unknown>;
}

const encodeJson = (value: unknown): string =>
  base64url(new TextEncoder().encode(JSON.stringify(value)));

const newKid = (): string => `key-${Math.random().toString(36).slice(2, 8)}`;

/** IEEE P1363 r||s to an ASN.1 DER ECDSA signature (what JOSE forbids). */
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

export class FakeProvider {
  kid = newKid();
  private codes = new Map<string, PendingCode>();
  /** Token requests the provider saw, for assertions. */
  readonly tokenRequests: URLSearchParams[] = [];
  /** How often the JWKS was fetched. */
  jwksFetches = 0;
  /** The `issuer` the discovery document names, if not the real one. */
  discoveryIssuer: string | null = null;
  /** Publishes the key without its key material, to fake a broken JWKS. */
  brokenJwk = false;
  /** More published keys of the same type, without a matching private key in use. */
  private extraKeys: { kid: string; keys: CryptoKeyPair }[] = [];

  private constructor(
    readonly issuer: string,
    readonly clientId: string,
    readonly clientSecret: string,
    readonly alg: FakeAlg,
    private keys: CryptoKeyPair,
    /** Signs with these keys instead, to fake a forged token. */
    private forgeWith: CryptoKeyPair | null = null,
  ) {}

  static async create(options: {
    issuer: string;
    clientId?: string;
    clientSecret?: string;
    alg?: FakeAlg;
  }): Promise<FakeProvider> {
    const alg = options.alg ?? "RS256";
    return new FakeProvider(
      options.issuer,
      options.clientId ?? "client-1",
      options.clientSecret ?? "secret-1",
      alg,
      await FakeProvider.keyPair(alg),
    );
  }

  private static async keyPair(alg: FakeAlg): Promise<CryptoKeyPair> {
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
    return keys as CryptoKeyPair;
  }

  /** Signs the next tokens with a key the JWKS does not publish. */
  async forge(): Promise<void> {
    this.forgeWith = await FakeProvider.keyPair(this.alg);
  }

  /** Key rotation: a new key with a new kid replaces the old one in the JWKS. */
  async rotate(): Promise<void> {
    this.keys = await FakeProvider.keyPair(this.alg);
    this.kid = newKid();
  }

  /** Publishes one more key of the same type. */
  async publishExtraKey(): Promise<void> {
    this.extraKeys.push({ kid: newKid(), keys: await FakeProvider.keyPair(this.alg) });
  }

  private async publicJwk(keys: CryptoKeyPair, kid: string): Promise<Record<string, unknown>> {
    const jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
    const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, key_ops: _ops, ...publicJwk } = jwk;
    if (this.brokenJwk) {
      delete publicJwk.n;
      delete publicJwk.x;
    }
    return { ...publicJwk, kid, use: "sig", alg: this.alg, x5c: ["ignored"] };
  }

  get env(): Record<string, string> {
    return {
      OIDC_ISSUER: this.issuer,
      OIDC_CLIENT_ID: this.clientId,
      OIDC_CLIENT_SECRET: this.clientSecret,
    };
  }

  /** The `fetch` mock: discovery, JWKS and token endpoint of this provider. */
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const base = this.issuer;
    if (request.method === "GET" && url.href === `${base}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: this.discoveryIssuer ?? base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        jwks_uri: `${base}/keys`,
        response_types_supported: ["code"],
        id_token_signing_alg_values_supported: [this.alg],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      });
    }
    if (request.method === "GET" && url.href === `${base}/keys`) {
      this.jwksFetches++;
      const keys = [await this.publicJwk(this.keys, this.kid)];
      for (const extra of this.extraKeys) keys.push(await this.publicJwk(extra.keys, extra.kid));
      return Response.json({ keys });
    }
    if (request.method === "POST" && url.href === `${base}/token`) return this.token(request);
    return new Response("unknown fake provider route", { status: 404 });
  };

  private async token(request: Request): Promise<Response> {
    const body = new URLSearchParams(await request.text());
    this.tokenRequests.push(body);
    const expected = `Basic ${btoa(`${this.clientId}:${this.clientSecret}`)}`;
    if (request.headers.get("authorization") !== expected) {
      return Response.json({ error: "invalid_client" }, { status: 401 });
    }
    const code = body.get("code") ?? "";
    const pending = this.codes.get(code);
    // Codes are single use, as at a real provider.
    this.codes.delete(code);
    if (!pending || body.get("grant_type") !== "authorization_code") {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    if (body.get("redirect_uri") !== pending.redirectUri) {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    const verifier = body.get("code_verifier") ?? "";
    if (pending.method !== "S256" || (await codeChallenge(verifier)) !== pending.challenge) {
      return Response.json({ error: "invalid_grant", detail: "pkce" }, { status: 400 });
    }
    return Response.json({
      access_token: "fake-access-token",
      token_type: "Bearer",
      id_token: await this.sign(pending),
    });
  }

  private async sign(pending: PendingCode): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      iss: this.issuer,
      sub: "subject-1",
      aud: pending.clientId,
      exp: now + 300,
      iat: now,
      // The user authenticated just now, as after prompt=login.
      auth_time: now,
      nonce: pending.nonce,
      name: "Erika Example",
      email: "erika@example.org",
      email_verified: true,
    };
    for (const [key, value] of Object.entries(pending.claims)) {
      if (value === undefined) delete claims[key];
      else claims[key] = value;
    }
    // Test knobs: __alg (header alg), __kid (header kid, undefined drops it), __der (DER-encoded
    // ES256 signature), __rawHeader (a raw JSON text as the header).
    const header: Record<string, unknown> = {
      alg: (pending.claims.__alg as string) ?? this.alg,
      kid: "__kid" in pending.claims ? pending.claims.__kid : this.kid,
      typ: "JWT",
    };
    if (header.kid === undefined) delete header.kid;
    for (const knob of ["__alg", "__kid", "__der", "__rawHeader"]) delete claims[knob];
    const headerPart =
      typeof pending.claims.__rawHeader === "string"
        ? base64url(new TextEncoder().encode(pending.claims.__rawHeader))
        : encodeJson(header);
    const signingInput = `${headerPart}.${encodeJson(claims)}`;
    if (header.alg === "none") return `${signingInput}.`;
    const key = (this.forgeWith ?? this.keys).privateKey;
    const data = new TextEncoder().encode(signingInput);
    let signature = new Uint8Array(
      this.alg === "ES256"
        ? await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data)
        : await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, data),
    );
    if (pending.claims.__der === true) signature = new Uint8Array(derSignature(signature));
    return `${signingInput}.${base64url(signature)}`;
  }

  /**
   * Plays the user at the provider: reads the authorization request from the `Location` of the
   * start route and answers with a code. `claims` change the ID token (undefined removes one).
   * Returns the callback path with `code` and `state`.
   */
  authorize(location: string, claims: Record<string, unknown> = {}): string {
    const url = new URL(location);
    if (url.origin + url.pathname !== `${this.issuer}/authorize`) {
      throw new Error(`not this provider's authorize endpoint: ${url.origin}${url.pathname}`);
    }
    const p = url.searchParams;
    const code = `code-${crypto.randomUUID()}`;
    this.codes.set(code, {
      challenge: p.get("code_challenge") ?? "",
      method: p.get("code_challenge_method") ?? "",
      redirectUri: p.get("redirect_uri") ?? "",
      clientId: p.get("client_id") ?? "",
      nonce: p.get("nonce") ?? "",
      claims,
    });
    const callback = new URL(p.get("redirect_uri") ?? "");
    return `${callback.pathname}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(p.get("state") ?? "")}`;
  }
}
