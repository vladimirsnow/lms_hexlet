import { describe, expect, it, vi } from "vitest";
import { DraftSaver, type SavedDraft } from "./draft-saver";

describe("draft save ordering", () => {
  it("drains edits made during an outstanding save using the acknowledged version", async () => {
    let finish!: (value: SavedDraft) => void;
    let text = "First edit";
    const persist = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<SavedDraft>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ textContent: "Newest edit", updatedAt: "v3" });
    const saver = new DraftSaver({ textContent: "Initial", updatedAt: "v1" }, persist);
    const first = saver.save(() => text);
    text = "Newest edit";
    const second = saver.save(() => text);
    expect(persist).toHaveBeenCalledTimes(1);
    finish({ textContent: "First edit", updatedAt: "v2" });
    await Promise.all([first, second]);
    expect(persist.mock.calls).toEqual([
      ["First edit", "v1"],
      ["Newest edit", "v2"],
    ]);
    expect(saver.text).toBe("Newest edit");
  });

  it("retains the unsaved answer after a failure and allows a manual retry", async () => {
    const persist = vi
      .fn()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce({ textContent: "  code\n", updatedAt: "v2" });
    const saver = new DraftSaver({ textContent: "", updatedAt: "v1" }, persist);
    await expect(saver.save(() => "  code\n")).rejects.toThrow("Offline");
    expect(saver.text).toBe("");
    expect(saver.version).toBe("v1");
    await saver.save(() => "  code\n");
    expect(saver.text).toBe("  code\n");
  });

  it("never acknowledges a response that did not persist the requested text", async () => {
    const saver = new DraftSaver({ textContent: "old", updatedAt: "v1" }, async () => ({
      textContent: "different",
      updatedAt: "v2",
    }));
    await expect(saver.save(() => "new")).rejects.toThrow("Invalid draft save response");
    expect(saver.text).toBe("old");
  });
});
