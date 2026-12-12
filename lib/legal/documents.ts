import type { Language } from "@/lib/i18n/languages";
import { PRIVACY_EN } from "./privacy-en";
import { PRIVACY_ES } from "./privacy-es";
import { PRIVACY_PT } from "./privacy-pt";
import { TERMS_EN } from "./terms-en";
import { TERMS_ES } from "./terms-es";
import { TERMS_PT } from "./terms-pt";

/** Spanish is the original; en and pt are translations of it. */
export const LEGAL_DOCUMENTS: Record<"terms" | "privacy", Record<Language, string>> = {
  terms: { es: TERMS_ES, en: TERMS_EN, pt: TERMS_PT },
  privacy: { es: PRIVACY_ES, en: PRIVACY_EN, pt: PRIVACY_PT },
};
