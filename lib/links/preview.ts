import { interpolate } from "../i18n/interpolate";
import type { Language } from "../i18n/languages";
import { translations } from "../i18n/translations";
import { formatLinkAmount, type PublicLink } from "./rules";

/** The same in every language and state, so it tells nothing about the link. */
const GENERIC = "Enlace de Ruma";

/** What a chat shows for a link. Only an open one says who asks and how much. */
export function linkPreview(link: PublicLink | null, language: Language): { title: string; description?: string } {
  if (link?.status !== "open") return { title: GENERIC };
  const texts = translations[language];
  return {
    title: `${interpolate(texts["links.asks"], { name: link.name })} ${formatLinkAmount(BigInt(link.units), language)}`,
    description: texts["links.previewHint"],
  };
}
