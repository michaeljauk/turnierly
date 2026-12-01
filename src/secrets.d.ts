// Secrets and settings that live in the dashboard or in `.dev.vars`, not in wrangler.jsonc.
// Declared on both Env interfaces that worker-configuration.d.ts generates.
interface TurnierwandSecrets {
  /** HMAC key for the session cookie. At least 32 random characters. */
  SESSION_SECRET?: string;
  /** One-time token for the first admin. Setup is closed when it is unset or used. */
  SETUP_TOKEN?: string;
  /** Public origin, e.g. "https://turniere.example.org". WebAuthn binds passkeys to its host. */
  PUBLIC_URL?: string;
  /** Club colour as hex, e.g. "#4169E1". Unset keeps the brand colour. See src/pages/theme.ts. */
  THEME_PRIMARY?: string;
  /**
   * Optional sign-in through an OpenID Connect provider. The feature is on only when
   * OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET are all set; otherwise passkeys only.
   * Issuer URL without the `/.well-known/openid-configuration` part, https only. For Microsoft
   * Entra ID: `https://login.microsoftonline.com/<tenant id>/v2.0` (a tenant id, not `common`).
   */
  OIDC_ISSUER?: string;
  /** Client id of the app registration at the provider. */
  OIDC_CLIENT_ID?: string;
  /** Client secret of the app registration. Set it as a secret, never as a plain variable. */
  OIDC_CLIENT_SECRET?: string;
  /** Text of the sign-in button. Default: "Mit Organisation anmelden" / "Sign in with organisation". */
  OIDC_LABEL?: string;
  /**
   * Comma-separated email domains, e.g. "example.org,example.com". When set, a sign-in needs a
   * verified `email` claim or (Entra ID) an `upn` claim in one of these domains.
   */
  OIDC_ALLOWED_DOMAINS?: string;
  /**
   * Comma-separated group ids, e.g. the object ids of Entra ID security groups. When set, every
   * sign-in, invite and link needs a `groups` claim in the ID token that names one of them, and
   * organisers with a linked account sign in only through the provider (no passkeys). Unset or
   * exactly "" means no gate; any other value that names no id (e.g. "   " or " , ") refuses
   * every sign-in. Checked at sign-in only: running sessions stay until they end.
   */
  OIDC_ALLOWED_GROUPS?: string;
  /** Scopes in addition to "openid profile email", separated by spaces or commas. */
  OIDC_EXTRA_SCOPES?: string;
  /**
   * `prompt` for fresh sign-ins (invite, link, "sign in again"), which also send max_age=0:
   * "select_account" (default), "login" or "consent", or a space-separated mix. Unknown values
   * fall back to the default. Google does not accept "login". Plain sign-ins send no prompt.
   */
  OIDC_PROMPT?: string;
}

interface Env extends TurnierwandSecrets {}

declare namespace Cloudflare {
  interface Env extends TurnierwandSecrets {}
}
