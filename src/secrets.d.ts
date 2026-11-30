// Secrets and settings that live in the dashboard or in `.dev.vars`, not in wrangler.jsonc.
// Declared on both Env interfaces that worker-configuration.d.ts generates.
interface TurnierwandSecrets {
  /** HMAC key for the session cookie. At least 32 random characters. */
  SESSION_SECRET?: string;
  /** One-time token for the first admin. Setup is closed when it is unset or used. */
  SETUP_TOKEN?: string;
  /** Public origin, e.g. "https://turniere.example.org". WebAuthn binds passkeys to its host. */
  PUBLIC_URL?: string;
}

interface Env extends TurnierwandSecrets {}

declare namespace Cloudflare {
  interface Env extends TurnierwandSecrets {}
}
