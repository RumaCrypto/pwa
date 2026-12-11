import type { Language } from "@/lib/i18n/languages";
import type { FieldInput } from "./payout-form";

export type Localized = Record<Language, string>;

/** How Ruma shows one p2p.me payout field. Everything is optional: what's left out comes from the SDK or is inferred. */
export interface FieldConfig {
  label?: Localized;
  placeholder?: Localized;
  hint?: Localized;
  error?: Localized;
  input?: Partial<FieldInput>;
  /** Values sent as typed by p2p.me's merchants. */
  options?: readonly string[];
  /** Shown instead of the value; defaults to the value. */
  optionLabels?: Record<string, Localized>;
  /** Adds "Other" with free text, so a stale list never blocks anyone. */
  allowOther?: boolean;
  /** Block sizes shown with spaces between them; only visual. */
  format?: readonly number[];
}

export interface CountryPayoutConfig {
  fields?: Record<string, FieldConfig>;
  /** Selector labels for either-or groups, by group id (field keys joined by "+"). */
  groups?: Record<string, Localized>;
}

const same = (text: string): Localized => ({ en: text, es: text, pt: text });

const VE_BANKS = [
  "Banesco",
  "Banco de Venezuela",
  "Mercantil",
  "BBVA Provincial",
  "BNC",
  "Bicentenario",
  "Bancamiga",
  "Banplus",
  "Banco del Tesoro",
  "BFC",
  "Venezolano de Crédito",
  "Banco Exterior",
  "Bancaribe",
  "Banco Plaza",
  "Banco Activo",
  "Bancrecer",
  "Mi Banco",
  "100% Banco",
  "Sofitasa",
  "R4",
];

const EC_BANKS = [
  "Banco Pichincha",
  "Banco Guayaquil",
  "Produbanco",
  "Banco del Pacífico",
  "Banco Bolivariano",
  "Banco Internacional",
  "Banco del Austro",
  "Banco General Rumiñahui",
  "Banco de Loja",
  "Banco de Machala",
  "Banco Solidario",
  "BanEcuador",
  "Cooperativa JEP",
];

/**
 * Ruma's wording and controls for each country's p2p.me payout fields, keyed by
 * country then `PaymentIdFieldConfig.key`. p2p.me's own labels are English-only
 * and uneven across countries; this is the one place to fix them.
 */
export const PAYOUT_CONFIG: Record<string, CountryPayoutConfig> = {
  BR: {
    fields: {
      pix: {
        label: { en: "Pix key", es: "Clave Pix", pt: "Chave Pix" },
        placeholder: {
          en: "Pix key, email, phone, or code",
          es: "Clave Pix, correo, teléfono o código",
          pt: "Chave Pix, e-mail, telefone ou código",
        },
        error: {
          en: "Check the Pix key: an email, phone, CPF, or random key.",
          es: "Revisa la clave Pix: un correo, teléfono, CPF o clave aleatoria.",
          pt: "Confira a chave Pix: e-mail, telefone, CPF ou chave aleatória.",
        },
      },
    },
  },
  AR: {
    fields: {
      alias: { label: same("Alias / CBU"), placeholder: same("juan.perez") },
    },
  },
  VE: {
    fields: {
      phone: {
        label: { en: "Phone number", es: "Número de teléfono", pt: "Número de telefone" },
        placeholder: same("04121234567"),
      },
      rif: {
        label: same("Cédula / RIF"),
        placeholder: same("V12345678"),
        hint: {
          en: "With its letter: V, E, J, P, or G",
          es: "Con la letra: V, E, J, P o G",
          pt: "Com a letra: V, E, J, P ou G",
        },
      },
      bank: {
        label: { en: "Bank", es: "Banco", pt: "Banco" },
        placeholder: same("Banesco"),
        options: VE_BANKS,
        allowOther: true,
      },
    },
  },
  BO: {
    fields: {
      account: {
        label: { en: "Account number", es: "Número de cuenta", pt: "Número da conta" },
        placeholder: {
          en: "8–20 digit account number",
          es: "Número de cuenta (8 a 20 dígitos)",
          pt: "Número da conta (8 a 20 dígitos)",
        },
        error: {
          en: "The account number has 8 to 20 digits.",
          es: "El número de cuenta tiene de 8 a 20 dígitos.",
          pt: "O número da conta tem de 8 a 20 dígitos.",
        },
      },
    },
  },
  CO: {
    fields: {
      alias: {
        label: { en: "Bre-B key", es: "Llave Bre-B", pt: "Llave Bre-B" },
        placeholder: { en: "@jhon.doe", es: "@juan.perez", pt: "@juan.pereira" },
      },
    },
  },
  EC: {
    fields: {
      "bank-name": {
        label: { en: "Bank", es: "Banco", pt: "Banco" },
        placeholder: same("Banco Pichincha"),
        options: EC_BANKS,
        allowOther: true,
      },
      "account-type": {
        label: { en: "Account type", es: "Tipo de cuenta", pt: "Tipo de conta" },
        placeholder: { en: "Savings or checking", es: "Ahorros o corriente", pt: "Poupança ou corrente" },
        // Sent in Spanish whatever the app's language: an Ecuadorian merchant reads it.
        options: ["Ahorros", "Corriente"],
        optionLabels: {
          Ahorros: { en: "Savings", es: "Ahorros", pt: "Poupança" },
          Corriente: { en: "Checking", es: "Corriente", pt: "Corrente" },
        },
        allowOther: false,
      },
      "account-number": {
        label: { en: "Account number", es: "Número de cuenta", pt: "Número da conta" },
        placeholder: same("2100123456"),
      },
      "account-name": {
        label: { en: "Account holder name", es: "Nombre del titular", pt: "Nome do titular" },
        placeholder: same("Juan Pérez"),
        hint: {
          en: "As it appears at the bank",
          es: "Tal como aparece en el banco",
          pt: "Como aparece no banco",
        },
      },
      cedula: {
        label: same("Cédula / RUC"),
        placeholder: same("1710034065"),
        error: {
          en: "A cédula has 10 digits and a RUC 13.",
          es: "La cédula tiene 10 dígitos y el RUC 13.",
          pt: "A cédula tem 10 dígitos e o RUC 13.",
        },
      },
    },
  },
  PE: {
    fields: {
      phone: {
        label: { en: "Yape / Plin phone", es: "Teléfono Yape / Plin", pt: "Telefone Yape / Plin" },
        placeholder: same("987654321"),
      },
      cci: {
        label: same("CCI"),
        placeholder: { en: "20-digit CCI", es: "CCI de 20 dígitos", pt: "CCI de 20 dígitos" },
        error: { en: "The CCI has 20 digits.", es: "El CCI tiene 20 dígitos.", pt: "O CCI tem 20 dígitos." },
        format: [4, 4, 4, 4, 4],
      },
    },
    groups: { phone: same("Yape / Plin"), cci: same("CCI") },
  },
};

/** The field's config, or {} when Ruma has none for it. */
export function fieldConfig(country: string, key: string): FieldConfig {
  return PAYOUT_CONFIG[country]?.fields?.[key] ?? {};
}
