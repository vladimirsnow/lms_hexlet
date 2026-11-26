export type SavedDraft = { textContent: string | null; updatedAt: string };

/** Serialize saves and drain edits made while an earlier save is in flight. */
export class DraftSaver {
  private pending: Promise<void> | null = null;
  text: string;
  version: string;

  constructor(
    initial: SavedDraft,
    private readonly persist: (text: string, version: string) => Promise<SavedDraft>,
  ) {
    this.text = initial.textContent ?? "";
    this.version = initial.updatedAt;
  }

  async save(currentText: () => string): Promise<void> {
    while (true) {
      if (this.pending) {
        await this.pending;
        continue;
      }
      const text = currentText();
      if (text === this.text) return;
      const request = this.persist(text, this.version).then((saved) => {
        if (typeof saved.updatedAt !== "string" || (saved.textContent ?? "") !== text)
          throw new Error("Invalid draft save response");
        this.text = saved.textContent ?? "";
        this.version = saved.updatedAt;
      });
      this.pending = request;
      try {
        await request;
      } finally {
        if (this.pending === request) this.pending = null;
      }
    }
  }
}
