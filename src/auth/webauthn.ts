import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { base64url, fromBase64url, randomId } from "./crypto";

/**
 * Passkey ceremonies with SimpleWebAuthn. Challenges are single use: they live in D1 and a
 * ceremony deletes its row before it verifies. Only ES256 and RS256 keys are accepted, without
 * attestation (a club needs no device vendor proof).
 */
const CHALLENGE_TTL_SECONDS = 5 * 60;
const ALGORITHMS = [-7, -257];
const RP_NAME = "turnierwand";

export type Purpose = "setup" | "invite" | "login";

export interface RelyingParty {
  id: string;
  origin: string;
}

/** The relying party: PUBLIC_URL if set, else the origin of the request. */
export function relyingParty(env: Env, request: Request): RelyingParty {
  let origin = new URL(request.url).origin;
  const configured = env.PUBLIC_URL?.trim();
  if (configured) {
    try {
      origin = new URL(configured).origin;
    } catch {
      // A malformed PUBLIC_URL falls back to the request origin.
    }
  }
  return { id: new URL(origin).hostname, origin };
}

async function storeChallenge(
  env: Env,
  challenge: string,
  purpose: Purpose,
  user?: { id: string; displayName: string },
): Promise<string> {
  const id = randomId();
  const now = Math.floor(Date.now() / 1000);
  // Anyone may start a login, so every insert also removes expired rows (bounded per request).
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM auth_challenges WHERE id IN
         (SELECT id FROM auth_challenges WHERE expires_at <= ? LIMIT 100)`,
    ).bind(now),
    env.DB.prepare(
      `INSERT INTO auth_challenges (id, challenge, purpose, user_id, display_name, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      challenge,
      purpose,
      user?.id ?? null,
      user?.displayName ?? null,
      now + CHALLENGE_TTL_SECONDS,
    ),
  ]);
  return id;
}

interface ChallengeRow {
  challenge: string;
  user_id: string | null;
  display_name: string | null;
}

/** Deletes the challenge and returns it, if it exists, has the purpose and has not expired. */
async function consumeChallenge(
  env: Env,
  id: string,
  purpose: Purpose,
): Promise<ChallengeRow | null> {
  return env.DB.prepare(
    `DELETE FROM auth_challenges WHERE id = ? AND purpose = ? AND expires_at > ?
     RETURNING challenge, user_id, display_name`,
  )
    .bind(id, purpose, Math.floor(Date.now() / 1000))
    .first<ChallengeRow>();
}

export async function startRegistration(
  env: Env,
  rp: RelyingParty,
  purpose: "setup" | "invite",
  user: { id: string; displayName: string },
): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.id,
    userName: user.displayName,
    userDisplayName: user.displayName,
    userID: new Uint8Array(new TextEncoder().encode(user.id)),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITHMS,
  });
  const challengeId = await storeChallenge(env, options.challenge, purpose, user);
  return { challengeId, options };
}

export interface NewCredential {
  userId: string;
  displayName: string;
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string | null;
}

/** Verifies a registration. Null when the challenge or the response does not check out. */
export async function finishRegistration(
  env: Env,
  rp: RelyingParty,
  purpose: "setup" | "invite",
  challengeId: string,
  response: RegistrationResponseJSON,
): Promise<NewCredential | null> {
  const row = await consumeChallenge(env, challengeId, purpose);
  if (!row?.user_id || !row.display_name) return null;
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: row.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
  } catch {
    return null;
  }
  if (!verification.verified) return null;
  const { credential } = verification.registrationInfo;
  return {
    userId: row.user_id,
    displayName: row.display_name,
    credentialId: credential.id,
    publicKey: base64url(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ? JSON.stringify(credential.transports) : null,
  };
}

export async function startLogin(
  env: Env,
  rp: RelyingParty,
): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
  const options = await generateAuthenticationOptions({
    rpID: rp.id,
    userVerification: "required",
  });
  const challengeId = await storeChallenge(env, options.challenge, "login");
  return { challengeId, options };
}

/** Verifies a login and returns the user id. Null when anything does not check out. */
export async function finishLogin(
  env: Env,
  rp: RelyingParty,
  challengeId: string,
  response: AuthenticationResponseJSON,
): Promise<string | null> {
  const row = await consumeChallenge(env, challengeId, "login");
  if (!row) return null;
  const credential = await env.DB.prepare(
    "SELECT id, user_id, public_key, counter, transports FROM passkey_credentials WHERE id = ?",
  )
    .bind(response.id)
    .first<{
      id: string;
      user_id: string;
      public_key: string;
      counter: number;
      transports: string | null;
    }>();
  if (!credential) return null;
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: row.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
      credential: {
        id: credential.id,
        publicKey: fromBase64url(credential.public_key),
        counter: credential.counter,
        ...(credential.transports
          ? { transports: JSON.parse(credential.transports) as never }
          : {}),
      },
    });
  } catch {
    return null;
  }
  if (!verification.verified) return null;
  await env.DB.prepare(
    `UPDATE passkey_credentials
     SET counter = ?, last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  )
    .bind(verification.authenticationInfo.newCounter, credential.id)
    .run();
  return credential.user_id;
}

/**
 * A passkey that a signed-in user adds on the account page. The challenge lives in
 * `account_challenges`, bound to the session: only the same session can finish it.
 */
export async function startAddPasskey(
  env: Env,
  rp: RelyingParty,
  user: { userId: string; sessionId: string; displayName: string },
): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
  const existing = await env.DB.prepare(
    "SELECT id, transports FROM passkey_credentials WHERE user_id = ?",
  )
    .bind(user.userId)
    .all<{ id: string; transports: string | null }>();
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.id,
    userName: user.displayName,
    userDisplayName: user.displayName,
    userID: new Uint8Array(new TextEncoder().encode(user.userId)),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITHMS,
    // The authenticator refuses to make a second passkey for this user.
    excludeCredentials: existing.results.map((c) => ({
      id: c.id,
      ...(c.transports ? { transports: JSON.parse(c.transports) as never } : {}),
    })),
  });
  const id = randomId();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM account_challenges WHERE id IN
         (SELECT id FROM account_challenges WHERE expires_at <= ? LIMIT 100)`,
    ).bind(now),
    // One open challenge per session: a new request replaces the previous one, so a signed-in
    // user cannot fill the table.
    env.DB.prepare("DELETE FROM account_challenges WHERE session_id = ?").bind(user.sessionId),
    env.DB.prepare(
      `INSERT INTO account_challenges (id, challenge, user_id, session_id, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(id, options.challenge, user.userId, user.sessionId, now + CHALLENGE_TTL_SECONDS),
  ]);
  return { challengeId: id, options };
}

/** Verifies an added passkey. Null when the challenge or the response does not check out. */
export async function finishAddPasskey(
  env: Env,
  rp: RelyingParty,
  user: { userId: string; sessionId: string },
  challengeId: string,
  response: RegistrationResponseJSON,
): Promise<Omit<NewCredential, "displayName"> | null> {
  const row = await env.DB.prepare(
    `DELETE FROM account_challenges
     WHERE id = ? AND user_id = ? AND session_id = ? AND expires_at > ?
     RETURNING challenge`,
  )
    .bind(challengeId, user.userId, user.sessionId, Math.floor(Date.now() / 1000))
    .first<{ challenge: string }>();
  if (!row) return null;
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: row.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
  } catch {
    return null;
  }
  if (!verification.verified) return null;
  const { credential } = verification.registrationInfo;
  return {
    userId: user.userId,
    credentialId: credential.id,
    publicKey: base64url(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ? JSON.stringify(credential.transports) : null,
  };
}
