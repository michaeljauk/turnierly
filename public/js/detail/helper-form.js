// Reads and writes the create form of the helper links step, so that what the organiser typed
// survives a redraw for a change from outside. It takes the form as an argument and touches no
// page state, so a test runs it on a form of its own.

/**
 * @typedef {{ value: string, options?: Iterable<{ value: string }> }} Control An input or a select.
 * @typedef {{ querySelector(selector: string): Control | null }} HelperForm The create form.
 * @typedef {{ label: string, field: string }} HelperFormInput The typed label and the chosen
 *   field ("" for all fields); `field` is "" when the form has no field choice.
 */

const LABEL = 'input[name="label"]';
const FIELD = 'select[name="field"]';

/**
 * What the organiser typed and chose in the form.
 *
 * @param {HelperForm} form
 * @returns {HelperFormInput}
 */
export const readHelperForm = (form) => ({
  label: form.querySelector(LABEL)?.value ?? "",
  field: form.querySelector(FIELD)?.value ?? "",
});

/**
 * Gives a fresh form back what `readHelperForm` read. A field that the fresh form does not offer
 * any more (the plan went back to one field) is not chosen.
 *
 * @param {HelperForm} form
 * @param {HelperFormInput} kept
 */
export function writeHelperForm(form, { label, field }) {
  const labelInput = form.querySelector(LABEL);
  if (labelInput) labelInput.value = label;
  const fieldSelect = form.querySelector(FIELD);
  if (fieldSelect && [...(fieldSelect.options ?? [])].some((option) => option.value === field)) {
    fieldSelect.value = field;
  }
}
