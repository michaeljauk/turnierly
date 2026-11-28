// The tournament list: create a tournament and (admins) create invite links.

import { api, errorText, fill, formText, h, t, wireLogout, withLang } from "./core.js";

/** Defaults of a new tournament. The organiser changes them in the settings step. */
const DEFAULT_TIEBREAK = ["points", "goalDifference", "goalsFor", "headToHead", "lots"];

wireLogout();

const create = document.querySelector('form[data-form="create"]');
create?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(create);
  const status = create.querySelector(".form-status");
  const venue = formText(data, "venue", "").trim();
  const slug = formText(data, "slug", "").trim();
  const date = formText(data, "date", "");
  const res = await api("/api/v1/admin/tournaments", {
    slug,
    name: formText(data, "name", "").trim(),
    date,
    ...(venue ? { venue } : {}),
    settings: {
      points: { win: 3, draw: 1, loss: 0 },
      tiebreakOrder: DEFAULT_TIEBREAK,
      timezone: "Europe/Vienna",
      startAt: `${date}T${formText(data, "time", "09:00")}`,
    },
  });
  if (res.status !== 200) {
    status.textContent = errorText(res.body);
    return;
  }
  location.href = withLang(`/admin/t/${slug}?step=settings`);
});

const invite = document.querySelector('form[data-form="invite"]');
invite?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = invite.querySelector(".form-status");
  const res = await api("/api/v1/admin/invites", {
    role: formText(new FormData(invite), "role", "organiser"),
  });
  if (res.status !== 200) {
    status.textContent = errorText(res.body);
    return;
  }
  const url = `${location.origin}/invite/${res.body.token}`;
  const input = h("input", {
    readonly: true,
    value: url,
    class: "mono",
    "aria-label": t.admin.inviteCreate,
  });
  const copy = h("button", {
    type: "button",
    class: "button ghost",
    text: t.common.copy,
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = t.common.copied;
      } catch {
        input.select();
      }
    },
  });
  fill(status, h("span", { class: "copy-row" }, input, copy));
});
