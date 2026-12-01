// The tournament list: create a tournament and (admins) create invite links.

import { api, errorText, fill, fmt, formText, h, slot, t, wireLogout, withLang } from "./core.js";
import { EMPTY_SLUG_STATE, slugProblem, typeName, typeSlug } from "./slug.js";

/** Defaults of a new tournament. The organiser changes them in the settings step. */
const DEFAULT_TIEBREAK = ["points", "goalDifference", "goalsFor", "headToHead", "lots"];

wireLogout();

const create = document.querySelector('form[data-form="create"]');

/** Codes of a refused create that the address name caused. */
const SLUG_REFUSALS = ["slugTaken", "exists"];

/**
 * The address name follows the tournament name while the organiser types. It shows as a preview
 * with "ändern"; the field appears when the organiser wants to change it by hand.
 */
function wireSlug(form) {
  const nameInput = form.querySelector('input[name="name"]');
  const slugInput = form.querySelector('input[name="slug"]');
  const slugField = form.querySelector(".slug-input");
  const change = form.querySelector('[data-action="slug-change"]');
  let state = EMPTY_SLUG_STATE;
  const showPreview = () =>
    fill(slot("slug-preview", form), fmt(t.admin.slugPreview, { path: `/t/${state.slug || "…"}` }));
  const showProblem = (problem) =>
    fill(slot("slug-problem", form), problem ? t.admin.slugProblems[problem] : "");
  const reveal = () => {
    slugField.hidden = false;
    change.hidden = true;
  };
  nameInput.addEventListener("input", () => {
    state = typeName(state, nameInput.value);
    slugInput.value = state.slug;
    showPreview();
    showProblem(null);
  });
  slugInput.addEventListener("input", () => {
    state = typeSlug(state, slugInput.value);
    showPreview();
    showProblem(state.slug ? slugProblem(state.slug) : null);
  });
  change.addEventListener("click", () => {
    reveal();
    slugInput.focus();
  });
  showPreview();
  return {
    /** The address name to create with, or null after the problem was shown. */
    checked() {
      const problem = slugProblem(state.slug);
      showProblem(problem);
      if (problem === "empty") nameInput.focus();
      else if (problem) reveal();
      return problem ? null : state.slug;
    },
    reveal,
  };
}

const address = create ? wireSlug(create) : null;
create?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const slug = address?.checked();
  if (!slug) return;
  const data = new FormData(create);
  const status = create.querySelector(".form-status");
  const venue = formText(data, "venue", "").trim();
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
    if (SLUG_REFUSALS.includes(res.body?.code)) address.reveal();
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
