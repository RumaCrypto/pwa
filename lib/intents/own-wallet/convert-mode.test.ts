import { describe, expect, it } from "vitest";
import { convertModeStored } from "./convert-mode";

describe("convertModeStored", () => {
  it("uses the user's choice", () => {
    expect(convertModeStored("auto", "manual")).toBe("auto");
    expect(convertModeStored("manual", "auto")).toBe("manual");
  });

  it("follows the app's default when nothing valid is stored", () => {
    expect(convertModeStored(null, "auto")).toBe("auto");
    expect(convertModeStored("yes", "manual")).toBe("manual");
  });
});
