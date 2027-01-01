"use client";

import { useEffect, useState } from "react";

import { Sheet } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";
import { USERNAME_MAX_LENGTH } from "@/lib/settings/username";

interface NameSheetProps {
  open: boolean;
  onClose: () => void;
  /** The name already set, if any, so editing starts from it. */
  current: string | null;
  placeholder: string;
  onSave: (text: string) => void;
  /** For another short text than the name. */
  title?: string;
  maxLength?: number;
  /** Replaces the home screen's explanation. */
  hint?: string;
  /** Why a name can't be saved, or null when it can. */
  validate?: (text: string) => string | null;
}

/** Sets the header name from the home screen, so it isn't only reachable from Settings. */
export function NameSheet({ open, onClose, current, placeholder, onSave, title, maxLength = USERNAME_MAX_LENGTH, hint, validate }: NameSheetProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [tried, setTried] = useState(false);
  const problem = validate?.(draft) ?? null;
  // An empty field is not an error until they try to save it.
  const shown = draft.trim() || tried ? problem : null;

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect --
       Each opening starts from the saved name, not from a draft left behind. */
    if (!open) return;
    setDraft(current ?? "");
    setTried(false);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, current]);

  const save = () => {
    setTried(true);
    if (problem) return;
    onSave(draft);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title ?? t("settings.username")}
      closeLabel={t("common.back")}
      footer={
        <Button variant="black" onClick={save}>
          {t("settings.usernameSave")}
        </Button>
      }
    >
      <p style={typography.body4} className="mb-3 text-text-secondary">
        {hint ?? t("settings.usernameHint")}
      </p>
      <Input
        autoFocus
        maxLength={maxLength}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save()}
        invalid={Boolean(shown)}
        aria-invalid={Boolean(shown)}
        aria-describedby={shown ? "name-problem" : undefined}
      />
      {shown && (
        <p id="name-problem" role="alert" style={typography.body5} className="mt-1.5 text-danger">
          {shown}
        </p>
      )}
    </Sheet>
  );
}
