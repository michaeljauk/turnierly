// The account page: add a passkey, remove a linked organisation account, and confirm a pending
// link. The server keeps the last sign-in method (409) and asks for a recent sign-in (403).

import { api as request, errorText, slot, t, wireLogout, withLang } from "./core.js";
import "./nav.js";
import { pageLife, whileAlive } from "./page.js";
import "./palette.js";
import { creationOptions, credentialJson } from "./webauthn.js";

// An answer that arrives after a page change must not send the next page to this one.
const api = whileAlive(pageLife(), request);

wireLogout();

function showError(body) {
  const notice = slot("notice");
  if (!notice) return;
  notice.textContent = errorText(body);
  notice.hidden = false;
}

for (const button of document.querySelectorAll('[data-action="unlink"]')) {
  button.addEventListener("click", async () => {
    button.disabled = true;
    const res = await api("/api/v1/admin/account/oidc/unlink", { id: button.dataset.id });
    if (res.status === 200) {
      location.href = withLang("/admin/account");
      return;
    }
    showError(res.body);
    button.disabled = false;
  });
}

for (const button of document.querySelectorAll('[data-action="confirm-link"]')) {
  button.addEventListener("click", async () => {
    button.disabled = true;
    const res = await api("/api/v1/admin/account/oidc/confirm", { id: button.dataset.id });
    if (res.status === 200) {
      location.href = withLang("/admin/account?linked=1");
      return;
    }
    showError(res.body);
    button.disabled = false;
  });
}

for (const button of document.querySelectorAll('[data-action="add-passkey"]')) {
  button.addEventListener("click", async () => {
    if (!window.PublicKeyCredential || !navigator.credentials) {
      showError({ message: t.auth.noPasskey });
      return;
    }
    button.disabled = true;
    try {
      const start = await api("/api/v1/admin/account/passkey/options", {});
      if (start.status !== 200) {
        showError(start.body);
        return;
      }
      const credential = await navigator.credentials.create({
        publicKey: creationOptions(start.body.options),
      });
      const finish = await api("/api/v1/admin/account/passkey/verify", {
        challengeId: start.body.challengeId,
        response: credentialJson(credential),
      });
      if (finish.status !== 200) {
        showError(finish.body);
        return;
      }
      location.href = withLang("/admin/account?added=1");
    } catch (err) {
      showError(
        err?.name === "NotAllowedError"
          ? { code: "passkeyRejected" }
          : { message: String(err?.message ?? err) },
      );
    } finally {
      button.disabled = false;
    }
  });
}
