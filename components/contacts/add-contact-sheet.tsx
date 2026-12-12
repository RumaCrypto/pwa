"use client";

import { useRef, useState } from "react";
import clsx from "clsx";

import { Sheet } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PayoutFieldsForm, type PayoutFieldsFormHandle } from "./payout-fields-form";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useContacts } from "@/lib/contacts/contacts-context";
import {
  COUNTRIES,
  countryName,
  isValidRumaAddress,
  localPayoutLabel,
  packLocalPayoutReference,
  payoutKindsFor,
  validateLocalPayoutFields,
  type Contact,
  type PayoutKind,
} from "@/lib/contacts/contacts";

interface AddContactSheetProps {
  open: boolean;
  onClose: () => void;
  onAdded?: (contact: Contact) => void;
  /** Presets a Ruma address, e.g. one read from a friend's QR. */
  initial?: { kind: "ruma"; reference: string };
}

export function AddContactSheet({ open, onClose, onAdded, initial }: AddContactSheetProps) {
  const { t, language } = useI18n();
  const { addContact } = useContacts();

  const [name, setName] = useState("");
  const [country, setCountry] = useState(COUNTRIES[0]);
  const [kind, setKind] = useState<PayoutKind>(initial?.kind ?? payoutKindsFor(COUNTRIES[0])[0]);
  const [reference, setReference] = useState(initial?.reference ?? "");
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const form = useRef<PayoutFieldsFormHandle>(null);

  const kinds = payoutKindsFor(country);

  const reset = () => {
    setName("");
    setCountry(COUNTRIES[0]);
    setKind(initial?.kind ?? payoutKindsFor(COUNTRIES[0])[0]);
    setReference(initial?.reference ?? "");
    setFieldValues({});
    setError(null);
  };

  const handleCountry = (next: string) => {
    setCountry(next);
    // The previous method may not exist in the new country — Pix outside Brazil.
    const available = payoutKindsFor(next);
    if (!available.includes(kind)) setKind(available[0]);
    // A different country means different local-method fields (or none).
    setFieldValues({});
  };

  const handleSave = () => {
    if (!name.trim()) return setError(t("contacts.add.nameRequired"));

    let payoutReference: string;
    if (kind === "local") {
      const sent = form.current?.submit();
      if (!sent) return;
      const validationError = validateLocalPayoutFields(country, sent);
      if (validationError) return setError(validationError);
      payoutReference = packLocalPayoutReference(country, sent);
    } else {
      if (!reference.trim()) return setError(t("contacts.add.referenceRequired"));
      if (kind === "ruma" && !isValidRumaAddress(reference)) return setError(t("contacts.add.invalidAddress"));
      payoutReference = reference.trim();
    }

    const created = addContact({
      name: name.trim(),
      country,
      payout: { kind, reference: payoutReference },
    });

    reset();
    onAdded?.(created);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t("contacts.add.title")}
      closeLabel={t("common.cancel")}
      footer={<Button onClick={handleSave}>{t("contacts.add.save")}</Button>}
    >
      <p style={typography.body3} className="mb-5 text-text-secondary">
        {t("contacts.add.subtitle")}
      </p>

      <Field label={t("contacts.add.name")}>
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t("contacts.add.namePlaceholder")}
          autoFocus
        />
      </Field>

      <Field label={t("contacts.add.country")}>
        <div className="flex flex-wrap gap-2">
          {COUNTRIES.map((code) => (
            <Choice key={code} selected={code === country} onClick={() => handleCountry(code)}>
              {countryName(code, language)}
            </Choice>
          ))}
        </div>
      </Field>

      <Field label={t("contacts.add.method")}>
        <div className="flex flex-wrap gap-2">
          {kinds.map((option) => (
            <Choice key={option} selected={option === kind} onClick={() => setKind(option)}>
              {option === "local"
                ? localPayoutLabel(country)
                : t(`contacts.payout.${option}` as "contacts.payout.ruma" | "contacts.payout.cash")}
            </Choice>
          ))}
        </div>
      </Field>

      {kind === "local" ? (
        <PayoutFieldsForm
          key={country}
          ref={form}
          country={country}
          owner="contact"
          values={fieldValues}
          onChange={(next) => {
            setError(null);
            setFieldValues(next);
          }}
        />
      ) : (
        <Field
          label={kind === "ruma" ? t("contacts.add.address") : t("contacts.add.reference")}
          hint={kind === "ruma" ? t("contacts.add.addressHint") : undefined}
        >
          <Input
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder={t(
              `contacts.payout.${kind}.placeholder` as
                | "contacts.payout.ruma.placeholder"
                | "contacts.payout.cash.placeholder"
            )}
          />
        </Field>
      )}

      {error && (
        <p style={typography.body3} className="text-danger">
          {error}
        </p>
      )}
    </Sheet>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-5">
      <p style={typography.label3} className="mb-2">
        {label}
      </p>
      {children}
      {hint && (
        <p style={typography.body5} className="mt-1.5 text-text-secondary">
          {hint}
        </p>
      )}
    </div>
  );
}

function Choice({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      style={typography.label4}
      className={clsx(
        "rounded-full border px-3.5 py-2 transition-colors",
        selected
          ? "border-primary bg-primary-light text-primary-dark"
          : "border-border-light bg-white text-text-secondary"
      )}
    >
      {children}
    </button>
  );
}
