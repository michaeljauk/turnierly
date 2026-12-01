import { base64url, fromBase64url, randomToken } from "./crypto";

/**
 * Organiser sign-in through an OpenID Connect provider: authorization code flow with PKCE (S256),
 * single-use `state` and `nonce` in D1, and ID token checks with WebCrypto against the provider's
 * JWKS. No library: the flow needs three requests and one signature check.
 *
 * The feature is off unless OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET are all set.
 * Nothing here logs a code, a token or a claim value.
 */

/** Ten minutes for the round trip to the provider and back. */
export const STATE_TTL_SECONDS = 10 * 60;
/** An ID token's `auth_time` counts as a fresh authentication for this long. */
export const FRESH_AUTH_SECONDS = 5 * 60;
/** Clock skew allowed for `exp`, `iat`, `nbf` and `auth_time`. */
export const CLOCK_SKEW_SECONDS = 60;
/** How long a discovery document or key set stays cached in an isolate. */
const CACHE_TTL_MS = 60 * 60 * 1000;
/** Signing keys stay cached for a shorter time, so a key the provider withdrew stops working soon. */
const JWKS_TTL_MS = 10 * 60 * 1000;
/** `prompt` values a provider may get for fresh flows: invite, link and reauth (OIDC_PROMPT). */
const PROMPTS = new Set(["login", "consent", "select_account"]);
const DEFAULT_PROMPT = "select_account";
/** A provider that does not answer in this time counts as unavailable. */
const FETCH_TIMEOUT_MS = 5000;
const BASE_SCOPES = ["openid", "profile", "email"];
const ALGORITHMS = ["RS256", "ES256"] as const;
type Algorithm = (typeof ALGORITHMS)[number];

/** Hosts of Microsoft Entra ID. Their tokens carry the tenant in `tid`. */
const ENTRA_HOSTS = [
  /^login\.microsoftonline\.(com|us)$/,
  /^login\.partner\.microsoftonline\.cn$/,
  /^login\.chinacloudapi\.cn$/,
  /\.ciamlogin\.com$/,
];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Why a sign-in failed. The page shows a text per code; the reason is a short technical hint. */
export type OidcErrorCode =
  | "unavailable"
  | "stateInvalid"
  | "providerDenied"
  | "tokenInvalid"
  | "noAccount"
  | "domainNotAllowed"
  | "inviteInvalid"
  | "identityLinked"
  | "linkSignedOut"
  | "crossSite"
  | "failed"
  | "notFresh"
  | "notInGroup"
  | "groupOverage"
  | "groupConfig";

export class OidcError extends Error {
  constructor(
    readonly code: OidcErrorCode,
    /** A short technical reason without token data, e.g. "nonce" or "audience". */
    readonly reason: string,
  ) {
    super(`${code}: ${reason}`);
  }
}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Button text from OIDC_LABEL, or null for the default text of the page language. */
  label: string | null;
  /** Lowercase email domains from OIDC_ALLOWED_DOMAINS. Empty: every account of the issuer. */
  allowedDomains: string[];
  /**
   * Lowercase group ids from OIDC_ALLOWED_GROUPS, or null while the setting is unset or exactly
   * "". An empty list means the setting holds no id (for example "   " or " , "): the gate is on
   * and every sign-in is refused.
   */
  allowedGroups: string[] | null;
  scopes: string[];
  /** Entra ID tenant from the issuer, or null for other providers. */
  tenantId: string | null;
  /** True for Google: with allowed domains, the `hd` claim must name one of them. */
  google: boolean;
  /** `prompt` for invite, link and reauth flows, so the user picks the account on purpose. */
  prompt: string;
}

/**
 * OIDC_PROMPT as a space-separated list of known values, else the default. Sent with invite,
 * link and reauth ("sign in again") flows.
 */
function promptOf(value: string | undefined): string {
  const values = list(value, /[\s,]+/);
  if (values.length === 0 || !values.every((v) => PROMPTS.has(v))) return DEFAULT_PROMPT;
  return [...new Set(values)].join(" ");
}

const stripSlash = (value: string): string => value.replace(/\/+$/, "");

const list = (value: string | undefined, separator: RegExp): string[] =>
  (value ?? "")
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

/**
 * The Entra tenant of an issuer: the first path segment, if the host is an Entra host. An Entra
 * issuer without a tenant id (`common`, `organizations`, `consumers`) admits accounts of any
 * tenant and is refused: the answer is false. Null for a host that is not Entra ID.
 */
export function entraTenant(issuer: URL): string | null | false {
  if (!ENTRA_HOSTS.some((host) => host.test(issuer.hostname))) return null;
  const segment = issuer.pathname.split("/")[1] ?? "";
  return GUID.test(segment) ? segment.toLowerCase() : false;
}

/** The OIDC settings, or null when the feature is off or misconfigured. */
export function oidcConfig(env: Env): OidcConfig | null {
  const issuer = stripSlash(env.OIDC_ISSUER?.trim() ?? "");
  const clientId = env.OIDC_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.OIDC_CLIENT_SECRET ?? "";
  if (!issuer || !clientId || !clientSecret) return null;
  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.search || url.hash) return null;
  const tenant = entraTenant(url);
  if (tenant === false) return null;
  const extra = list(env.OIDC_EXTRA_SCOPES, /[\s,]+/).filter((s) =>
    /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(s),
  );
  return {
    issuer,
    clientId,
    clientSecret,
    label: env.OIDC_LABEL?.trim() || null,
    allowedDomains: list(env.OIDC_ALLOWED_DOMAINS, /,/).map((d) =>
      d.toLowerCase().replace(/^@/, ""),
    ),
    allowedGroups:
      env.OIDC_ALLOWED_GROUPS === undefined || env.OIDC_ALLOWED_GROUPS === ""
        ? null
        : list(env.OIDC_ALLOWED_GROUPS, /,/).map((g) => g.toLowerCase()),
    scopes: [...new Set([...BASE_SCOPES, ...extra])],
    tenantId: tenant,
    google: url.hostname === "accounts.google.com",
    prompt: promptOf(env.OIDC_PROMPT),
  };
}

export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
  code_challenge_methods_supported?: string[];
}

const discoveryCache = new Map<string, { at: number; value: Discovery }>();
const jwksCache = new Map<string, { at: number; keys: JsonWebKey[] }>();
const keyCache = new Map<string, Promise<CryptoKey>>();

/** Empties the caches. Tests use it; a Worker isolate never needs to. */
export function clearOidcCache(): void {
  discoveryCache.clear();
  jwksCache.clear();
  keyCache.clear();
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch {
    throw new OidcError("unavailable", "network");
  }
  if (!res.ok) throw new OidcError("unavailable", `http ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new OidcError("unavailable", "json");
  }
}

const httpsUrl = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

/** The provider's discovery document, cached per isolate. */
export async function discover(config: OidcConfig, now = Date.now()): Promise<Discovery> {
  const cached = discoveryCache.get(config.issuer);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.value;
  const doc = (await fetchJson(`${config.issuer}/.well-known/openid-configuration`)) as Partial<
    Record<keyof Discovery, unknown>
  >;
  if (
    typeof doc.issuer !== "string" ||
    !httpsUrl(doc.authorization_endpoint) ||
    !httpsUrl(doc.token_endpoint) ||
    !httpsUrl(doc.jwks_uri)
  ) {
    throw new OidcError("unavailable", "discovery");
  }
  // OIDC Discovery 4.3: the document must name the issuer it was fetched from. Entra's
  // multi-tenant documents carry a "{tenantid}" placeholder; the configured tenant fills it.
  const issuer = expectedIssuer(doc.issuer, config);
  if (issuer === null || stripSlash(issuer) !== config.issuer) {
    throw new OidcError("unavailable", "issuer mismatch");
  }
  const methods = doc.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes("S256")) {
    throw new OidcError("unavailable", "no S256");
  }
  const value: Discovery = {
    issuer: doc.issuer,
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    jwks_uri: doc.jwks_uri,
    ...(Array.isArray(doc.token_endpoint_auth_methods_supported)
      ? { token_endpoint_auth_methods_supported: doc.token_endpoint_auth_methods_supported }
      : {}),
  };
  discoveryCache.set(config.issuer, { at: now, value });
  return value;
}

/** The issuer a token must name: the document's, with Entra's "{tenantid}" filled in. */
function expectedIssuer(issuer: string, config: OidcConfig): string | null {
  if (!issuer.includes("{tenantid}")) return issuer;
  return config.tenantId ? issuer.replaceAll("{tenantid}", config.tenantId) : null;
}

/** PKCE S256: the challenge of a verifier. */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export interface StartedFlow {
  state: string;
  url: string;
}

export interface FlowInput {
  purpose: "login" | "invite" | "link";
  inviteHash?: string;
  userId?: string;
  sessionId?: string;
  /** The callback must see a fresh authentication: invite, link and the reauth sign-in. */
  fresh: boolean;
  nextPath?: string | null;
  locale: string;
  redirectUri: string;
}

/** Stores a single-use state row and builds the provider's authorization URL. */
export async function startFlow(
  env: Env,
  config: OidcConfig,
  input: FlowInput,
): Promise<StartedFlow> {
  const doc = await discover(config);
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(32);
  const now = Math.floor(Date.now() / 1000);
  // Anyone may start a sign-in, so every insert also removes expired rows (bounded per request).
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM oidc_states WHERE id IN
         (SELECT id FROM oidc_states WHERE expires_at <= ? LIMIT 100)`,
    ).bind(now),
    env.DB.prepare(
      `INSERT INTO oidc_states
         (id, nonce, code_verifier, purpose, invite_hash, user_id, session_id, next_path, fresh,
          locale, started_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      state,
      nonce,
      verifier,
      input.purpose,
      input.inviteHash ?? null,
      input.userId ?? null,
      input.sessionId ?? null,
      input.nextPath ?? null,
      input.fresh ? 1 : 0,
      input.locale,
      now,
      now + STATE_TTL_SECONDS,
    ),
  ]);
  const url = new URL(doc.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", await codeChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  // An invite, a link and a reauth need a real authentication now, not the provider session the
  // browser holds. `max_age=0` asks the provider to authenticate again and makes `auth_time`
  // required (OIDC Core 3.1.2.1); the callback enforces it. `prompt` comes only from OIDC_PROMPT
  // (default select_account): Google refuses `prompt=login`.
  if (input.fresh) {
    url.searchParams.set("prompt", config.prompt);
    url.searchParams.set("max_age", "0");
  }
  return { state, url: url.toString() };
}

export interface StateRow {
  nonce: string;
  code_verifier: string;
  purpose: "login" | "invite" | "link";
  invite_hash: string | null;
  user_id: string | null;
  session_id: string | null;
  fresh: number;
  started_at: number;
  next_path: string | null;
  locale: string;
}

/** Deletes the state row and returns it, if it exists and has not expired. */
export async function consumeState(env: Env, state: string): Promise<StateRow | null> {
  return env.DB.prepare(
    `DELETE FROM oidc_states WHERE id = ? AND expires_at > ?
     RETURNING nonce, code_verifier, purpose, invite_hash, user_id, session_id, next_path, fresh,
       locale, started_at`,
  )
    .bind(state, Math.floor(Date.now() / 1000))
    .first<StateRow>();
}

/** Form encoding for HTTP Basic client credentials (RFC 6749, section 2.3.1). */
const formEncode = (value: string): string => encodeURIComponent(value).replace(/%20/g, "+");

/** Exchanges the code for tokens and returns the ID token. */
export async function exchangeCode(
  config: OidcConfig,
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<string> {
  const doc = await discover(config);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json",
  };
  // client_secret_basic is the default of the spec; a provider that lists only
  // client_secret_post gets the secret in the body.
  const methods = doc.token_endpoint_auth_methods_supported;
  if (
    methods &&
    !methods.includes("client_secret_basic") &&
    methods.includes("client_secret_post")
  ) {
    body.set("client_id", config.clientId);
    body.set("client_secret", config.clientSecret);
  } else {
    headers.authorization = `Basic ${btoa(`${formEncode(config.clientId)}:${formEncode(config.clientSecret)}`)}`;
  }
  let res: Response;
  try {
    res = await fetch(doc.token_endpoint, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new OidcError("unavailable", "network");
  }
  // The body of a refused exchange may echo the code; it is not read.
  if (!res.ok) throw new OidcError("tokenInvalid", `token endpoint ${res.status}`);
  let json: { id_token?: unknown };
  try {
    json = await res.json();
  } catch {
    throw new OidcError("tokenInvalid", "token response");
  }
  if (typeof json.id_token !== "string") throw new OidcError("tokenInvalid", "no id_token");
  return json.id_token;
}

export interface IdTokenClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nbf?: number;
  nonce?: string;
  azp?: string;
  tid?: string;
  email?: string;
  email_verified?: boolean | string;
  upn?: string;
  /** Unix seconds of the user's authentication at the provider. */
  auth_time?: number;
  /** Google Workspace domain of the account. */
  hd?: string;
  /** Group ids of the account (Entra ID: groupMembershipClaims). */
  groups?: unknown;
  /** Entra ID group overage: the groups are not in the token. */
  _claim_names?: unknown;
  hasgroups?: unknown;
  name?: string;
  given_name?: string;
  family_name?: string;
  preferred_username?: string;
}

async function keySet(jwksUri: string, refresh: boolean, now: number): Promise<JsonWebKey[]> {
  const cached = jwksCache.get(jwksUri);
  if (cached && !refresh && now - cached.at < JWKS_TTL_MS) return cached.keys;
  const doc = (await fetchJson(jwksUri)) as { keys?: unknown };
  if (!Array.isArray(doc.keys)) throw new OidcError("unavailable", "jwks");
  const keys = doc.keys.filter((k): k is JsonWebKey => typeof k === "object" && k !== null);
  jwksCache.set(jwksUri, { at: now, keys });
  return keys;
}

type Jwk = JsonWebKey & { kid?: string; use?: string };

function fits(key: Jwk, alg: Algorithm, kid: string | undefined): boolean {
  if (kid !== undefined && key.kid !== kid) return false;
  if (key.use !== undefined && key.use !== "sig") return false;
  if (key.alg !== undefined && key.alg !== alg) return false;
  return alg === "RS256" ? key.kty === "RSA" : key.kty === "EC" && key.crv === "P-256";
}

function importKey(jwksUri: string, key: Jwk, alg: Algorithm): Promise<CryptoKey> {
  const cacheKey = `${jwksUri} ${alg} ${key.kid ?? ""} ${key.n ?? key.x ?? ""}`;
  let imported = keyCache.get(cacheKey);
  if (!imported) {
    // Only the key material: extra members such as `x5c` or `key_ops` do not matter here.
    imported =
      alg === "RS256"
        ? crypto.subtle.importKey(
            "jwk",
            { kty: "RSA", n: key.n, e: key.e, ext: true },
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"],
          )
        : crypto.subtle.importKey(
            "jwk",
            { kty: "EC", crv: "P-256", x: key.x, y: key.y, ext: true },
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["verify"],
          );
    imported.catch(() => keyCache.delete(cacheKey));
    keyCache.set(cacheKey, imported);
  }
  return imported;
}

const decodeJson = (part: string): unknown =>
  JSON.parse(new TextDecoder().decode(fromBase64url(part)));

/**
 * Checks an ID token: signature with a key of the provider's JWKS (RS256 or ES256 only), issuer,
 * audience, expiry, issue time, nonce and, for Entra ID, the tenant. Throws OidcError with code
 * "tokenInvalid" and the failed check as the reason.
 */
export async function verifyIdToken(
  config: OidcConfig,
  idToken: string,
  nonce: string,
  now = Date.now(),
): Promise<IdTokenClaims> {
  const doc = await discover(config, now);
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new OidcError("tokenInvalid", "format");
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  let header: { alg?: unknown; kid?: unknown } | null;
  let claims: IdTokenClaims;
  let signature: Uint8Array<ArrayBuffer>;
  try {
    header = decodeJson(headerPart) as typeof header;
    claims = decodeJson(payloadPart) as IdTokenClaims;
    signature = fromBase64url(signaturePart);
  } catch {
    throw new OidcError("tokenInvalid", "format");
  }
  if (typeof header !== "object" || header === null || Array.isArray(header)) {
    throw new OidcError("tokenInvalid", "format");
  }
  if (typeof claims !== "object" || claims === null || Array.isArray(claims)) {
    throw new OidcError("tokenInvalid", "format");
  }
  const alg = header.alg;
  if (typeof alg !== "string" || !(ALGORITHMS as readonly string[]).includes(alg)) {
    throw new OidcError("tokenInvalid", "algorithm");
  }
  const kid = typeof header.kid === "string" ? header.kid : undefined;
  const pick = (keys: JsonWebKey[]): Jwk[] =>
    (keys as Jwk[]).filter((k) => fits(k, alg as Algorithm, kid));
  let candidates = pick(await keySet(doc.jwks_uri, false, now));
  // A key the cache does not know yet: the provider may have rotated its keys.
  if (candidates.length === 0) candidates = pick(await keySet(doc.jwks_uri, true, now));
  if (candidates.length === 0 || (kid === undefined && candidates.length > 1)) {
    throw new OidcError("tokenInvalid", "unknown key");
  }
  let key: CryptoKey;
  try {
    key = await importKey(doc.jwks_uri, candidates[0] as Jwk, alg as Algorithm);
  } catch {
    // A key the provider published with missing or broken members.
    throw new OidcError("tokenInvalid", "key");
  }
  const data = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const valid =
    alg === "RS256"
      ? await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, data)
      : signature.length === 64 &&
        (await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, data));
  if (!valid) throw new OidcError("tokenInvalid", "signature");

  const seconds = Math.floor(now / 1000);
  const issuer = expectedIssuer(doc.issuer, config);
  if (issuer === null || claims.iss !== issuer) throw new OidcError("tokenInvalid", "issuer");
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audience.includes(config.clientId)) throw new OidcError("tokenInvalid", "audience");
  if (audience.length > 1 && claims.azp !== config.clientId) {
    throw new OidcError("tokenInvalid", "authorized party");
  }
  if (claims.azp !== undefined && claims.azp !== config.clientId) {
    throw new OidcError("tokenInvalid", "authorized party");
  }
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS <= seconds) {
    throw new OidcError("tokenInvalid", "expired");
  }
  if (typeof claims.iat !== "number" || claims.iat - CLOCK_SKEW_SECONDS > seconds) {
    throw new OidcError("tokenInvalid", "issued in the future");
  }
  if (
    claims.nbf !== undefined &&
    (typeof claims.nbf !== "number" || claims.nbf - CLOCK_SKEW_SECONDS > seconds)
  ) {
    throw new OidcError("tokenInvalid", "not yet valid");
  }
  if (typeof claims.nonce !== "string" || claims.nonce !== nonce) {
    throw new OidcError("tokenInvalid", "nonce");
  }
  if (typeof claims.sub !== "string" || claims.sub.length === 0 || claims.sub.length > 255) {
    throw new OidcError("tokenInvalid", "subject");
  }
  if (config.tenantId !== null && (claims.tid ?? "").toLowerCase() !== config.tenantId) {
    throw new OidcError("tokenInvalid", "tenant");
  }
  return claims;
}

/**
 * The email addresses a token proves: `email` when the provider marks it verified, and for Entra
 * ID the `upn` of a tenant account (the tenant check above already passed). `preferred_username`
 * is not proof: users or admins can set it freely.
 */
export function verifiedAddresses(config: OidcConfig, claims: IdTokenClaims): string[] {
  const out: string[] = [];
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (typeof claims.email === "string" && verified) out.push(claims.email);
  if (config.tenantId !== null && typeof claims.upn === "string") out.push(claims.upn);
  return out;
}

/** Refuses a token whose verified addresses are all outside OIDC_ALLOWED_DOMAINS. */
export function checkDomain(config: OidcConfig, claims: IdTokenClaims): void {
  if (config.allowedDomains.length === 0) return;
  const domains = verifiedAddresses(config, claims).map((address) =>
    address.slice(address.lastIndexOf("@") + 1).toLowerCase(),
  );
  if (domains.length === 0) throw new OidcError("domainNotAllowed", "no verified address");
  if (!domains.some((domain) => config.allowedDomains.includes(domain))) {
    throw new OidcError("domainNotAllowed", "domain");
  }
  // Google marks consumer accounts with a work address as verified too. Only `hd` shows that the
  // account belongs to the organisation's Google Workspace.
  if (config.google) {
    const hd = typeof claims.hd === "string" ? claims.hd.toLowerCase() : "";
    if (!config.allowedDomains.includes(hd))
      throw new OidcError("domainNotAllowed", "hosted domain");
  }
}

/**
 * Refuses a token whose `groups` claim names none of OIDC_ALLOWED_GROUPS. With too many groups,
 * Entra ID leaves `groups` out and sends `_claim_names.groups` (or `hasgroups`) instead; that is
 * refused with its own code, because only a smaller group set fixes it.
 */
export function checkGroups(config: OidcConfig, claims: IdTokenClaims): void {
  const allowed = config.allowedGroups;
  if (allowed === null) return;
  // A setting without any id is a mistake, not "no check": the gate stays closed.
  if (allowed.length === 0) {
    console.warn("oidc config: OIDC_ALLOWED_GROUPS is set but names no group id");
    throw new OidcError("groupConfig", "config");
  }
  const names = claims._claim_names;
  const overage =
    claims.hasgroups === true ||
    claims.hasgroups === "true" ||
    (typeof names === "object" && names !== null && "groups" in names);
  if (overage && !Array.isArray(claims.groups)) {
    throw new OidcError("groupOverage", "group overage");
  }
  if (!Array.isArray(claims.groups)) throw new OidcError("notInGroup", "no groups claim");
  const groups = claims.groups
    .filter((g): g is string => typeof g === "string")
    .map((g) => g.toLowerCase());
  if (!allowed.some((g) => groups.includes(g))) {
    throw new OidcError("notInGroup", "group");
  }
}

/**
 * True if the group gate decides this user's access: OIDC_ALLOWED_GROUPS is set, and the user is
 * not an admin and has a linked account of any issuer. Such a user signs in only through the
 * provider, so the group check runs at every sign-in: no passkey sign-in, no new passkey. A link
 * of an issuer that is no longer configured counts too, so an issuer change frees nobody from
 * the gate. Admins keep their passkeys as the way in when the provider fails.
 */
export async function groupGoverned(env: Env, userId: string): Promise<boolean> {
  const config = oidcConfig(env);
  if (!config || config.allowedGroups === null) return false;
  const row = await env.DB.prepare(
    `SELECT 1 AS governed FROM users u
     WHERE u.id = ?1 AND u.role <> 'admin' AND EXISTS (
       SELECT 1 FROM oidc_identities i WHERE i.user_id = ?1)`,
  )
    .bind(userId)
    .first();
  return row !== null;
}

/**
 * True if an invite for this role must be accepted through the provider: OIDC is configured,
 * OIDC_ALLOWED_GROUPS is set, and the role is not admin. A passkey would create an organiser
 * whom the group check never sees. Admin invites keep both ways in.
 */
export function inviteNeedsOidc(env: Env, role: string): boolean {
  const config = oidcConfig(env);
  return config !== null && config.allowedGroups !== null && role !== "admin";
}

/** A display name from the token, at most 80 characters. */
export function displayNameOf(claims: IdTokenClaims): string {
  const joined = [claims.given_name, claims.family_name]
    .filter((p) => typeof p === "string")
    .join(" ");
  const candidates = [claims.name, joined, claims.preferred_username, claims.email];
  const name = candidates.find((c): c is string => typeof c === "string" && c.trim().length > 0);
  return (name ?? "Organiser").trim().slice(0, 80);
}

/** The account label for the pages: the first verified address, or null. */
export function accountLabelOf(config: OidcConfig, claims: IdTokenClaims): string | null {
  // Only a verified address: an unverified `email` or a free `preferred_username` could show the
  // victim's own address on the confirmation page. Without one, the pages show the subject.
  const label = verifiedAddresses(config, claims)[0];
  return label ? label.slice(0, 200) : null;
}

/** Unix seconds at which a flow started, as its state row stored it. */
export const flowStart = (row: Pick<StateRow, "started_at">): number => row.started_at;

/**
 * The token's `auth_time` if it proves an authentication during this flow (not before
 * `startedAt`, with clock skew) and in the last FRESH_AUTH_SECONDS, else null. A provider that
 * omits `auth_time`, or answers silently from an older provider session, proves nothing.
 */
export function freshAuthTime(
  claims: IdTokenClaims,
  startedAt: number,
  now = Date.now(),
): number | null {
  const at = claims.auth_time;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  const seconds = Math.floor(now / 1000);
  if (at > seconds + CLOCK_SKEW_SECONDS) return null;
  if (at < seconds - FRESH_AUTH_SECONDS - CLOCK_SKEW_SECONDS) return null;
  if (at < startedAt - CLOCK_SKEW_SECONDS) return null;
  return Math.floor(at);
}
