import { describe, expect, it } from "vitest";
import { captureTextFromShare, mergeCaptureNotes, splitCaptureText } from "../src/web/capture-text";

describe("capture text", () => {
  it("uses the first nonblank line as title and preserves paragraph breaks", () => {
    expect(
      splitCaptureText("\n  Replace air filter  \n\nBuy the MERV 11 kind.\n\nCheck size first.\n"),
    ).toEqual({
      title: "Replace air filter",
      note: "Buy the MERV 11 kind.\n\nCheck size first.",
    });
  });

  it("keeps title-only input and rejects blank input", () => {
    expect(splitCaptureText("Call the dentist")).toEqual({ title: "Call the dentist", note: "" });
    expect(splitCaptureText(" \n\n ")).toBeNull();
  });

  it("combines distinct share fields without repeating provider duplicates", () => {
    expect(
      captureTextFromShare(
        "?title=Useful%20article&text=Useful%20article%0AA%20short%20summary&url=https%3A%2F%2Fexample.com%2Fread",
      ),
    ).toBe("Useful article\n\nA short summary\n\nhttps://example.com/read");
    expect(captureTextFromShare("?text=Same&title=Same")).toBe("Same");
    expect(
      captureTextFromShare(
        "?text=Read%20https%3A%2F%2Fexample.com%2Finline&url=https%3A%2F%2Fexample.com%2Finline",
      ),
    ).toBe("Read https://example.com/inline");
  });

  it("combines the capture body and optional detail note", () => {
    expect(mergeCaptureNotes("First paragraph", "Extra context")).toBe(
      "First paragraph\n\nExtra context",
    );
    expect(mergeCaptureNotes("", "")).toBeUndefined();
  });
});
