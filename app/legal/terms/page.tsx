"use client";

import { LegalDocument } from "@/components/legal/legal-document";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";

export default function TermsPage() {
  const { t, language } = useI18n();
  return <LegalDocument title={t("legal.terms.title")} source={LEGAL_DOCUMENTS.terms[language]} />;
}
