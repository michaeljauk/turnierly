// Reads and writes the create form of the helper links step, so that what the organiser typed
// survives a redraw for a change from outside. It takes the form as an argument and touches no
// page state, so a test runs it on a form of its own.

/**
 * @typedef {{
 *   value: string,
 *   options?: Iterable<{ value: string }>,
 *   selectionStart?: number | null,
 *   selectionEnd?: number | null,
 *   focus(): void,
 *   setSelectionRange?(start: number, end: number): void,
 * }} Control An input or a select.
 * @typedef {{ querySelector(selector: string): Control | null }} HelperForm The create form.
 * @typedef {{ start: number, end: number }} Selection The caret or the selected text of the label.
 * @typedef {{
 *   label: string,
 *   field: string,
 *   focus: "label" | "field" | null,
 *   selection: Selection | null,
 * }} HelperFormInput The typed label, the chosen field ("" for all fields, and when the form has
 *   no field choice), the control with the focus and the selection of the label.
 */

const LABEL = 'input[name="label"]';
const FIELD = 'select[name="field"]';

/**
 * What the organiser typed and chose in the form, and which control had the focus.
 *
 * @param {HelperForm} form
 * @param {unknown} active The element that has the focus in the page.
 * @returns {HelperFormInput}
 */
export function readHelperForm(form, active) {
  const labelInput = form.querySelector(LABEL);
  const fieldSelect = form.querySelector(FIELD);
  const selection =
    labelInput?.selectionStart == null || labelInput.selectionEnd == null
      ? null
      : { start: labelInput.selectionStart, end: labelInput.selectionEnd };
  const focus = [
    ["label", labelInput],
    ["field", fieldSelect],
  ].find(([, control]) => control && control === active)?.[0];
  return {
    label: labelInput?.value ?? "",
    field: fieldSelect?.value ?? "",
    focus: /** @type {HelperFormInput["focus"]} */ (focus ?? null),
    selection,
  };
}

/**
 * Gives a fresh form back what `readHelperForm` read: the label, the field, the focus and the
 * selection of the label. A field that the fresh form does not offer any more (a plan with three
 * fields went to two, and field 3 was chosen) is not chosen: the form shows all fields.
 *
 * @param {HelperForm} form
 * @param {HelperFormInput} kept
 */
export function writeHelperForm(form, { label, field, focus, selection }) {
  const labelInput = form.querySelector(LABEL);
  if (labelInput) labelInput.value = label;
  const fieldSelect = form.querySelector(FIELD);
  if (fieldSelect && [...(fieldSelect.options ?? [])].some((option) => option.value === field)) {
    fieldSelect.value = field;
  }
  const focused = focus === "label" ? labelInput : focus === "field" ? fieldSelect : null;
  focused?.focus();
  // https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/setSelectionRange
  if (focused === labelInput && selection)
    labelInput?.setSelectionRange?.(selection.start, selection.end);
}
