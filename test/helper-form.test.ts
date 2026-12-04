import { describe, expect, it } from "vitest";
import { readHelperForm, writeHelperForm } from "../public/js/detail/helper-form.js";
import { FakeNode } from "./helpers/fake-dom";

const KEPT = { label: "", field: "", focus: null, selection: null } as const;

const asForm = (node: FakeNode) => node as never;

/** The create form of the helper links step as the page draws it; `fields` are the choices. */
function formWith(fields: number[]) {
  const form = new FakeNode("form");
  const label = new FakeNode("input");
  label.setAttribute("name", "label");
  form.append(label);
  if (fields.length > 0) {
    const select = new FakeNode("select");
    select.setAttribute("name", "field");
    for (const value of ["", ...fields.map(String)]) {
      const option = new FakeNode("option");
      option.setAttribute("value", value);
      select.append(option);
    }
    form.append(select);
  }
  return form;
}

const control = (form: FakeNode, selector: string) => {
  const found = form.querySelector(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};

describe("the create form of the helper links step across a redraw", () => {
  it("reads the typed label and the chosen field", () => {
    const form = formWith([1, 2]);
    control(form, 'input[name="label"]').value = "Anna";
    control(form, 'select[name="field"]').value = "2";
    expect(readHelperForm(asForm(form), null)).toMatchObject({ label: "Anna", field: "2" });
  });

  it("reads an untouched form as empty", () => {
    expect(readHelperForm(asForm(formWith([1, 2])), null)).toEqual({
      label: "",
      field: "",
      focus: null,
      selection: null,
    });
  });

  it("reads no field when the form offers no field choice", () => {
    const form = formWith([]);
    control(form, 'input[name="label"]').value = "Anna";
    expect(readHelperForm(asForm(form), null)).toMatchObject({ label: "Anna", field: "" });
  });

  it("gives the label and the field back to a fresh form", () => {
    const fresh = formWith([1, 2]);
    writeHelperForm(asForm(fresh), { ...KEPT, label: "Anna", field: "2" });
    expect(control(fresh, 'input[name="label"]').value).toBe("Anna");
    expect(control(fresh, 'select[name="field"]').value).toBe("2");
  });

  it("falls back to all fields when the plan went from three fields to two and field 3 was chosen", () => {
    const before = formWith([1, 2, 3]);
    control(before, 'select[name="field"]').value = "3";
    const kept = readHelperForm(asForm(before), null);
    const fresh = formWith([1, 2]);
    writeHelperForm(asForm(fresh), kept);
    expect(control(fresh, 'select[name="field"]').value).toBe("");
  });

  it("keeps the label when the fresh form has no field choice any more", () => {
    const fresh = formWith([]);
    writeHelperForm(asForm(fresh), { ...KEPT, label: "Anna", field: "2" });
    expect(control(fresh, 'input[name="label"]').value).toBe("Anna");
  });

  it("reads the label as focused with its selection", () => {
    const form = formWith([1, 2]);
    const label = control(form, 'input[name="label"]');
    label.value = "Anna";
    label.setSelectionRange(1, 3);
    expect(readHelperForm(asForm(form), label)).toMatchObject({
      focus: "label",
      selection: { start: 1, end: 3 },
    });
  });

  it("reads the field choice as focused", () => {
    const form = formWith([1, 2]);
    expect(readHelperForm(asForm(form), control(form, 'select[name="field"]'))).toMatchObject({
      focus: "field",
    });
  });

  it("reads no focus when a control outside the form has it", () => {
    expect(readHelperForm(asForm(formWith([1, 2])), new FakeNode("button"))).toMatchObject({
      focus: null,
    });
  });

  it("gives the focus and the selection of the label back to a fresh form", () => {
    const fresh = formWith([1, 2]);
    writeHelperForm(asForm(fresh), {
      label: "Anna",
      field: "",
      focus: "label",
      selection: { start: 1, end: 3 },
    });
    const label = control(fresh, 'input[name="label"]');
    expect(FakeNode.focused).toBe(label);
    expect([label.selectionStart, label.selectionEnd]).toEqual([1, 3]);
  });

  it("gives the focus of the field choice back to a fresh form", () => {
    const fresh = formWith([1, 2]);
    writeHelperForm(asForm(fresh), { ...KEPT, field: "2", focus: "field" });
    expect(FakeNode.focused).toBe(control(fresh, 'select[name="field"]'));
  });

  it("puts the focus on the label when the field choice is gone from the fresh form", () => {
    const fresh = formWith([]);
    writeHelperForm(asForm(fresh), { ...KEPT, focus: "field" });
    expect(FakeNode.focused).toBe(control(fresh, 'input[name="label"]'));
  });

  it("takes no focus when the form had none", () => {
    FakeNode.focused = null;
    writeHelperForm(asForm(formWith([1, 2])), { ...KEPT, label: "Anna" });
    expect(FakeNode.focused).toBeNull();
  });
});
