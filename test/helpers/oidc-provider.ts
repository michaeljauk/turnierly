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

export class FakeProvider {
  readonly kid = `key-${Math.random().toString(36).slice(2, 8)}`;
  private codes = new Map<string, PendingCode>();
  /** Token requests the provider saw, for assertions. */
  readonly tokenRequests: URLSearchParams[] = [];

  private constructor(
    readonly issuer: string,
    readonly clientId: string,
    readonly clientSecret: string,
    readonly alg: FakeAlg,
    private readonly keys: CryptoKeyPair,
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
        issuer: base,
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
      const jwk = await crypto.subtle.exportKey("jwk", this.keys.publicKey);
      const {
        d: _d,
        p: _p,
        q: _q,
        dp: _dp,
        dq: _dq,
        qi: _qi,
        key_ops: _ops,
        ...publicJwk
      } = jwk as JsonWebKey;
      return Response.json({
        keys: [{ ...publicJwk, kid: this.kid, use: "sig", alg: this.alg, x5c: ["ignored"] }],
      });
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
      nonce: pending.nonce,
      name: "Erika Example",
      email: "erika@example.org",
      email_verified: true,
    };
    for (const [key, value] of Object.entries(pending.claims)) {
      if (value === undefined) delete claims[key];
      else claims[key] = value;
    }
    const header = { alg: (pending.claims.__alg as string) ?? this.alg, kid: this.kid, typ: "JWT" };
    delete claims.__alg;
    const signingInput = `${encodeJson(header)}.${encodeJson(claims)}`;
    if (header.alg === "none") return `${signingInput}.`;
    const key = (this.forgeWith ?? this.keys).privateKey;
    const data = new TextEncoder().encode(signingInput);
    const signature =
      this.alg === "ES256"
        ? await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data)
        : await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, data);
    return `${signingInput}.${base64url(new Uint8Array(signature))}`;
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
