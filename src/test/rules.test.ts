import { describe, expect, it } from "vitest";
import { cleanCompanyName, cleanPersonName, duplicateIndexes, emailMatchesCompany, isPersonalEmailDrop, isValidEmail } from "@/lib/rules";

describe("email cleaning", () => {
  it("rejects malformed emails", () => {
    expect(isValidEmail("john@acme.com")).toBe(true);
    expect(isValidEmail("john@acme")).toBe(false);
    expect(isValidEmail("john.acme.com")).toBe(false);
    expect(isValidEmail("jo..hn@acme.com")).toBe(false);
  });
  it("finds case-insensitive duplicates", () => {
    expect(duplicateIndexes(["A@x.com", "b@x.com", "a@X.com"])).toEqual([2]);
  });
});

describe("personal email + domain match (brief examples)", () => {
  it("jane@gmail.com + acme.com = drop", () => expect(isPersonalEmailDrop("jane@gmail.com", "acme.com")).toBe(true));
  it("jane@gmail.com + gmail.com = keep", () => {
    expect(isPersonalEmailDrop("jane@gmail.com", "gmail.com")).toBe(false);
    expect(emailMatchesCompany("jane@gmail.com", "gmail.com")).toBe(true);
  });
  it("lee@otherco.com + acme.com = drop", () => expect(emailMatchesCompany("lee@otherco.com", "acme.com")).toBe(false));
  it("pat@acme.io + acme.com = keep", () => expect(emailMatchesCompany("pat@acme.io", "acme.com")).toBe(true));
  it("john@acme.com + acme.com = keep", () => expect(emailMatchesCompany("john@acme.com", "acme.com")).toBe(true));
});

describe("name cleaning", () => {
  it("Dr. Mary Ann -> Mary", () => expect(cleanPersonName("Dr. Mary Ann")).toBe("Mary"));
  it("Prof. John -> John", () => expect(cleanPersonName("Prof. John")).toBe("John"));
  it("Jane Smith stays", () => expect(cleanPersonName("Jane Smith")).toBe("Jane Smith"));
  it("emoji removed keeps first word", () => expect(cleanPersonName("Sara 🚀 Lee")).toBe("Sara"));
});

describe("company cleaning", () => {
  it("headline removed", () => expect(cleanCompanyName("Forceget Supply Chain Logistics - Powered by AI")).toBe("Forceget Supply Chain Logistics"));
  it("TFWW, Inc (TForce Worldwide)", () => expect(cleanCompanyName("TFWW, Inc (TForce Worldwide)")).toBe("TForce Worldwide"));
  it("Acme Inc", () => expect(cleanCompanyName("Acme Inc")).toBe("Acme"));
  it("Northwind LLC", () => expect(cleanCompanyName("Northwind LLC")).toBe("Northwind"));
  it("Example Ltd.", () => expect(cleanCompanyName("Example Ltd.")).toBe("Example"));
  it("Pte Ltd", () => expect(cleanCompanyName("Acme Pte. Ltd.")).toBe("Acme"));
});
