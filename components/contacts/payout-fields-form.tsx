"use client";

import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import type { PaymentIdFieldConfig } from "@p2pdotme/sdk/country";
import { Check } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Callout } from "@/components/ui/callout";
import { Segmented } from "@/components/ui/segmented";
import { SelectField } from "@/components/ui/select-sheet";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { localPayoutFieldLabel, localPayoutFieldPlaceholder, localPayoutFields } from "@/lib/contacts/contacts";
import { fieldConfig } from "@/lib/contacts/payout-config";
import {
  checkAll,
  checkField,
  fieldInput,
  formatForDisplay,
  groupLabel,
  initialGroup,
  payoutGroups,
  valuesToSend,
} from "@/lib/contacts/payout-form";

export interface PayoutFieldsFormHandle {
  /** What to send, or null after marking the errors and focusing the first. */
  submit(): Record<string, string> | null;
}

interface PayoutFieldsFormProps {
  country: string;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  /** Whose details these are: words the group selector to the user or to a contact. */
  owner?: "self" | "contact";
}

/** The p2p.me payout fields for `country`, each with its own control, keyboard and check. */
export const PayoutFieldsForm = forwardRef<PayoutFieldsFormHandle, PayoutFieldsFormProps>(function PayoutFieldsForm(
  { country, values, onChange, owner = "self" },
  ref,
) {
  const { t, language } = useI18n();
  const fields = localPayoutFields(country);
  const groups = payoutGroups(fields);
  const [groupId, setGroupId] = useState(() => initialGroup(groups, values));
  // Keys, not messages: a language change re-renders them translated.
  const [errors, setErrors] = useState<ReadonlySet<string>>(new Set());
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const focusables = useRef(new Map<string, HTMLElement | null>());

  const groupTitle = t(owner === "contact" ? "payoutForm.group.labelContact" : "payoutForm.group.label");
  const shown = groupId === null ? fields : fields.filter((field) => groupId.split("+").includes(field.key));

  const check = (key: string, value = values[key] ?? "") => {
    const field = fields.find((candidate) => candidate.key === key);
    if (!field) return;
    const failed = checkField(country, field, value, language, t) !== null;
    setChecked((current) => new Set(current).add(key));
    setErrors((current) => {
      const next = new Set(current);
      if (failed) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const set = (key: string, value: string) => {
    onChange({ ...values, [key]: value });
    // Clears a shown error as soon as the value is fixed, not on the next blur.
    if (errors.has(key)) check(key, value);
  };

  useImperativeHandle(ref, () => ({
    submit() {
      const failing = checkAll(country, fields, values, groupId);
      setErrors(new Set(failing));
      setChecked(new Set(shown.map((field) => field.key)));
      if (failing.length > 0) {
        focusables.current.get(failing[0])?.focus();
        return null;
      }
      return valuesToSend(country, fields, values, groupId);
    },
  }));

  const register = (key: string) => (element: HTMLElement | null) => {
    focusables.current.set(key, element);
  };

  return (
    <>
      {groups.length > 0 && groupId !== null && (
        <div className="mb-5">
          <p style={typography.label3} className="mb-2">
            {groupTitle}
          </p>
          <Segmented
            ariaLabel={groupTitle}
            value={groupId}
            onChange={(next) => {
              setGroupId(next);
              setErrors(new Set());
              setChecked(new Set());
            }}
            options={groups.map((group) => ({ value: group.id, label: groupLabel(country, group, fields, language) }))}
          />
        </div>
      )}

      {shown.map((field) => (
        <PayoutField
          key={field.key}
          country={country}
          field={field}
          value={values[field.key] ?? ""}
          error={errors.has(field.key) ? checkField(country, field, values[field.key] ?? "", language, t) : null}
          valid={checked.has(field.key) && !errors.has(field.key)}
          onChange={(value) => set(field.key, value)}
          onBlur={(value) => check(field.key, value)}
          register={register(field.key)}
        />
      ))}

      {groups.length > 0 && <Callout className="mb-5">{t("payoutForm.group.note")}</Callout>}
    </>
  );
});

interface PayoutFieldProps {
  country: string;
  field: PaymentIdFieldConfig;
  value: string;
  error: string | null;
  valid: boolean;
  onChange: (value: string) => void;
  onBlur: (value: string) => void;
  register: (element: HTMLElement | null) => void;
}

function PayoutField({ country, field, value, error, valid, onChange, onBlur, register }: PayoutFieldProps) {
  const { t, language } = useI18n();
  const config = fieldConfig(country, field.key);
  const label = localPayoutFieldLabel(country, field, language);
  const placeholder = localPayoutFieldPlaceholder(country, field, language);
  const options = (config.options ?? []).map((option) => ({ value: option, label: config.optionLabels?.[option]?.[language] ?? option }));
  const allowOther = config.allowOther ?? false;
  const fitsButtons = options.length > 0 && options.length <= 3 && !allowOther && (value === "" || options.some((option) => option.value === value));
  const input = fieldInput(country, field.key);
  // Blocks only while not editing: reformatting under the cursor makes it jump.
  const [editing, setEditing] = useState(false);

  let control: React.ReactNode;
  if (fitsButtons) {
    control = (
      <Segmented
        ref={register}
        ariaLabel={label}
        value={value || null}
        invalid={error !== null}
        onChange={(next) => {
          onChange(next);
          onBlur(next);
        }}
        options={options}
      />
    );
  } else if (options.length > 0) {
    control = (
      <SelectField
        ref={register}
        label={label}
        value={value}
        options={options}
        allowOther={allowOther}
        otherLabel={t("payoutForm.other")}
        otherPlaceholder={t("payoutForm.otherPlaceholder")}
        searchPlaceholder={t("payoutForm.search")}
        placeholder={placeholder}
        onChange={onChange}
        onBlur={onBlur}
        invalid={error !== null}
        valid={valid}
      />
    );
  } else {
    control = (
      <Input
        ref={register}
        value={editing ? value : formatForDisplay(value, config.format)}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={(event) => {
          setEditing(false);
          onBlur(event.target.value);
        }}
        placeholder={placeholder}
        inputMode={input.inputMode}
        type={input.inputMode === "tel" ? "tel" : input.inputMode === "email" ? "email" : "text"}
        autoComplete={input.autoComplete ?? "off"}
        autoCapitalize={input.autoCapitalize}
        autoCorrect={input.autoCorrect}
        spellCheck={false}
        invalid={error !== null}
        aria-invalid={error !== null}
        trailing={valid ? <Check size={18} className="text-success" /> : undefined}
      />
    );
  }

  return (
    <div className="mb-5">
      <p style={typography.label3} className="mb-2">
        {label}
      </p>
      {control}
      {error ? (
        <p style={typography.body5} className="mt-1.5 text-danger" role="alert">
          {error}
        </p>
      ) : (
        config.hint && (
          <p style={typography.body5} className="mt-1.5 text-text-secondary">
            {config.hint[language]}
          </p>
        )
      )}
    </div>
  );
}
