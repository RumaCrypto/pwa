import { useI18n } from "@/lib/i18n/i18n-context";
import { addressLines } from "@/lib/format";
import { typography } from "@/constants/typography";

/** The whole address, never shortened. With `onCopy` it is centred, as on the receive screens, and tapping it copies. */
export function AddressText({ address, onCopy }: { address: string; onCopy?: () => void }) {
  const { t } = useI18n();
  const content = addressLines(address).map((line, i) => (
    <span key={i} className="block">
      {line}
    </span>
  ));
  if (!onCopy) return <div style={typography.body1}>{content}</div>;
  return (
    <button type="button" style={typography.body1} onClick={onCopy} aria-label={`${t("cashflow.receive.copy")}: ${address}`} className="block w-full text-center">
      {content}
    </button>
  );
}
