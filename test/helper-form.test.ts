import { describe, expect, it } from "vitest";
import { readHelperForm, writeHelperForm } from "../public/js/detail/helper-form.js";
import { FakeNode } from "./helpers/fake-dom";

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
    expect(readHelperForm(asForm(form))).toEqual({ label: "Anna", field: "2" });
  });

  it("reads an untouched form as empty", () => {
    expect(readHelperForm(asForm(formWith([1, 2])))).toEqual({ label: "", field: "" });
  });

  it("reads no field when the form offers no field choice", () => {
    const form = formWith([]);
    control(form, 'input[name="label"]').value = "Anna";
    expect(readHelperForm(asForm(form))).toEqual({ label: "Anna", field: "" });
  });

  it("gives the label and the field back to a fresh form", () => {
    const fresh = formWith([1, 2]);
    writeHelperForm(asForm(fresh), { label: "Anna", field: "2" });
    expect(control(fresh, 'input[name="label"]').value).toBe("Anna");
    expect(control(fresh, 'select[name="field"]').value).toBe("2");
  });

  it("does not choose a field that the fresh form no longer offers", () => {
    const fresh = formWith([1]);
    writeHelperForm(asForm(fresh), { label: "Anna", field: "2" });
    expect(control(fresh, 'select[name="field"]').value).toBe("");
  });

  it("keeps the label when the fresh form has no field choice any more", () => {
    const fresh = formWith([]);
    writeHelperForm(asForm(fresh), { label: "Anna", field: "2" });
    expect(control(fresh, 'input[name="label"]').value).toBe("Anna");
  });
});
