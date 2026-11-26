"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FileUpload } from "@/components/course-content-manager";
import { apiFetch } from "@/lib/api-fetch";
import { DraftSaver, type SavedDraft } from "@/lib/draft-saver";
import { getMessages, type AppLocale } from "@/lib/i18n";
import { getWorkflowCopy } from "@/lib/workflow-copy";

class DraftConflict extends Error {}

export function DraftSubmissionEditor({
  draft,
  type,
  locale,
}: {
  draft: { id: string; textContent: string | null; updatedAt: string };
  type: "FILE" | "TEXT" | "FILE_OR_TEXT";
  locale: AppLocale;
}) {
  const t = getMessages(locale).submission,
    w = getWorkflowCopy(locale);
  const [text, setText] = useState(draft.textContent ?? "");
  const textRef = useRef(text);
  const [savedText, setSavedText] = useState(text);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<"conflict" | "save" | string>("");
  const [copied, setCopied] = useState("");
  const conflict = error === "conflict";
  const [saver] = useState(
    () =>
      new DraftSaver(draft, async (value, version) => {
        const response = await apiFetch(`/api/v1/submissions/${draft.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ textContent: value || null, expectedUpdatedAt: version }),
        });
        const payload = (await response.json().catch(() => null)) as {
          submission?: SavedDraft;
          error?: { code?: string };
        } | null;
        if (response.status === 409 || response.status === 404) throw new DraftConflict();
        if (!response.ok || !payload?.submission) throw new Error("Save failed");
        return payload.submission;
      }),
  );

  const save = useCallback(async () => {
    setSaving(true);
    try {
      await saver.save(() => textRef.current);
      setSavedText(saver.text);
      setError("");
    } catch (cause) {
      setError(cause instanceof DraftConflict ? "conflict" : "save");
      throw new Error(cause instanceof DraftConflict ? w.conflict : w.saveFailed);
    } finally {
      setSaving(false);
    }
  }, [saver, w]);

  useEffect(() => {
    if (text === savedText || submitting || conflict) return;
    const timer = window.setTimeout(() => {
      void save().catch(() => undefined);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [text, savedText, submitting, conflict, save]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (textRef.current !== saver.text) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const retry = () => {
      if (textRef.current !== saver.text) void save().catch(() => undefined);
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("online", retry);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("online", retry);
    };
  }, [save, saver]);

  async function submit() {
    setSubmitting(true);
    try {
      await save();
      const response = await apiFetch(`/api/v1/submissions/${draft.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: saver.version }),
      });
      const payload = await response.json().catch(() => null);
      if (payload?.error?.code === "DRAFT_CONFLICT") {
        setError("conflict");
        throw new Error(w.conflict);
      }
      if (!response.ok) throw new Error(payload?.error?.message || t.submitError);
      window.location.reload();
    } catch (cause) {
      setError((current) =>
        current === "conflict" || current === "save"
          ? current
          : cause instanceof Error
            ? cause.message
            : t.submitError,
      );
    } finally {
      setSubmitting(false);
    }
  }

  function manualSave(event: FormEvent) {
    event.preventDefault();
    void save().catch(() => undefined);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(textRef.current);
      setCopied(w.answerCopied);
    } catch {
      setCopied(w.copyFailed);
    }
  }
  return (
    <div className="workflow-draft-editor">
      <form className="submission-draft-form" onSubmit={manualSave}>
        {type !== "FILE" ? (
          <label>
            {t.answer}
            <textarea
              name="textContent"
              value={text}
              maxLength={50000}
              placeholder={t.answerPlaceholder}
              disabled={submitting}
              onChange={(event) => {
                textRef.current = event.target.value;
                setText(event.target.value);
              }}
              aria-describedby={`draft-status-${draft.id}`}
            />
          </label>
        ) : null}
        <div className="workflow-draft-toolbar">
          <button
            className="button button-secondary"
            disabled={saving || submitting || conflict}
            type="submit"
          >
            {saving ? t.saving : t.saveDraft}
          </button>
          {type !== "FILE" ? (
            <button className="button button-muted" onClick={() => void copy()} type="button">
              {w.copyAnswer}
            </button>
          ) : null}
          <span id={`draft-status-${draft.id}`} role="status">
            {saving ? w.saving : text === savedText ? w.saved : w.unsaved}
          </span>
        </div>
        {type !== "FILE" ? <small>{w.autoSaveHint}</small> : null}
      </form>
      {type !== "TEXT" ? (
        <FileUpload submissionId={draft.id} locale={locale} beforeReload={save} />
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {conflict ? w.conflict : error === "save" ? w.saveFailed : error}
        </p>
      ) : null}
      {copied ? <p role="status">{copied}</p> : null}
      <div className="submission-draft-actions">
        <button
          className="button button-primary"
          disabled={submitting || conflict}
          type="button"
          onClick={() => void submit()}
        >
          {submitting ? t.sending : t.submit}
        </button>
        <small>{t.lockedAfterSubmit}</small>
      </div>
    </div>
  );
}
