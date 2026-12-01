// Passkey pages: first setup, login and invite. The server sends WebAuthn options as JSON
// (base64url fields); the browser answers with the credential as JSON.

import { api, errorText, formText, t, withLang } from "./core.js";
import { safeNextPath } from "./policy.js";

const fromB64 = (value) => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer;
};
const toB64 = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function creationOptions(json) {
  if (PublicKeyCredential.parseCreationOptionsFromJSON) {
    return PublicKeyCredential.parseCreationOptionsFromJSON(json);
  }
  return {
    ...json,
    challenge: fromB64(json.challenge),
    user: { ...json.user, id: fromB64(json.user.id) },
    excludeCredentials: (json.excludeCredentials ?? []).map((c) => ({ ...c, id: fromB64(c.id) })),
  };
}

function requestOptions(json) {
  if (PublicKeyCredential.parseRequestOptionsFromJSON) {
    return PublicKeyCredential.parseRequestOptionsFromJSON(json);
  }
  return {
    ...json,
    challenge: fromB64(json.challenge),
    allowCredentials: (json.allowCredentials ?? []).map((c) => ({ ...c, id: fromB64(c.id) })),
  };
}

function credentialJson(credential) {
  if (typeof credential.toJSON === "function") return credential.toJSON();
  const r = credential.response;
  const response = {
    clientDataJSON: toB64(r.clientDataJSON),
    ...(r.attestationObject
      ? {
          attestationObject: toB64(r.attestationObject),
          transports: r.getTransports ? r.getTransports() : [],
        }
      : {
          authenticatorData: toB64(r.authenticatorData),
          signature: toB64(r.signature),
          userHandle: r.userHandle ? toB64(r.userHandle) : undefined,
        }),
  };
  return {
    id: credential.id,
    rawId: toB64(credential.rawId),
    type: credential.type,
    response,
    clientExtensionResults: credential.getClientExtensionResults(),
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
  };
}

/** Where to go after a login: the `next` path of this site, or the tournament list. */
function nextPath() {
  const next = new URLSearchParams(location.search).get("next");
  return safeNextPath(next, location.origin) ?? withLang("/admin");
}

async function run(form, steps) {
  const status = form.querySelector(".form-status");
  const button = form.querySelector('button[type="submit"]');
  if (!window.PublicKeyCredential || !navigator.credentials) {
    status.textContent = t.auth.noPasskey;
    return;
  }
  button.disabled = true;
  status.textContent = t.auth.working;
  try {
    const error = await steps(new FormData(form));
    if (error) status.textContent = error;
  } catch (err) {
    console.warn(err);
    status.textContent =
      err?.name === "NotAllowedError" ? t.errors.passkeyRejected : t.common.errorGeneric;
  } finally {
    button.disabled = false;
  }
}

const handlers = {
  async setup(data) {
    const token = formText(data, "token");
    const start = await api("/api/v1/setup/options", {
      token,
      displayName: formText(data, "displayName"),
    });
    if (start.status !== 200) return errorText(start.body);
    const credential = await navigator.credentials.create({
      publicKey: creationOptions(start.body.options),
    });
    const finish = await api("/api/v1/setup/verify", {
      token,
      challengeId: start.body.challengeId,
      orgName: formText(data, "orgName"),
      response: credentialJson(credential),
    });
    if (finish.status !== 200) return errorText(finish.body);
    location.href = withLang("/admin");
    return null;
  },
  async login() {
    const start = await api("/api/v1/auth/login/options", {});
    if (start.status !== 200) return errorText(start.body);
    const credential = await navigator.credentials.get({
      publicKey: requestOptions(start.body.options),
    });
    const finish = await api("/api/v1/auth/login/verify", {
      challengeId: start.body.challengeId,
      response: credentialJson(credential),
    });
    if (finish.status !== 200) return errorText(finish.body);
    location.href = nextPath();
    return null;
  },
  async invite(data) {
    const token = location.pathname.split("/")[2] ?? "";
    const start = await api("/api/v1/invites/options", {
      token,
      displayName: formText(data, "displayName"),
    });
    if (start.status !== 200) return errorText(start.body);
    const credential = await navigator.credentials.create({
      publicKey: creationOptions(start.body.options),
    });
    const finish = await api("/api/v1/invites/verify", {
      token,
      challengeId: start.body.challengeId,
      response: credentialJson(credential),
    });
    if (finish.status !== 200) return errorText(finish.body);
    location.href = withLang("/admin");
    return null;
  },
};

for (const form of document.querySelectorAll("form[data-auth]")) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(form, handlers[form.dataset.auth]);
  });
}
