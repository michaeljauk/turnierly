// The account page: remove a linked organisation account. The server keeps the last sign-in
// method and answers 409 for it.

import { api, errorText, slot, wireLogout, withLang } from "./core.js";

wireLogout();

for (const button of document.querySelectorAll('[data-action="unlink"]')) {
  button.addEventListener("click", async () => {
    button.disabled = true;
    const res = await api("/api/v1/admin/account/oidc/unlink", { id: button.dataset.id });
    if (res.status === 200) {
      location.href = withLang("/admin/account");
      return;
    }
    const notice = slot("notice");
    if (notice) {
      notice.textContent = errorText(res.body);
      notice.hidden = false;
    }
    button.disabled = false;
  });
}
