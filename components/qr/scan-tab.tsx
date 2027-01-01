"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { QrScanner } from "@/components/ui/qr-scanner";
import { typography } from "@/constants/typography";

import { truncateAddress } from "@/lib/format";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { useContacts } from "@/lib/contacts/contacts-context";
import { findRumaContact, scannedContact } from "@/lib/contacts/contacts";
import { useSend } from "@/lib/send/send-context";
import { toDraft } from "@/lib/withdraw/amount";
import { parseFriendQr, parseLinkQr, type FriendQr } from "@/lib/qr/friend-qr";

type Result = Extract<FriendQr, { ok: true }> | { error: "scan.notUsdcBase" | "scan.ownAddress" };

/** Reads a friend's USDC-on-Base QR and hands it to the send flow. A request link of this app opens here. */
export function ScanTab() {
  const router = useRouter();
  const { t } = useI18n();
  const { format } = useMoney();
  const own = usePrivy().user?.wallet?.address;
  const { contacts } = useContacts();
  const { setContactId, setDraft } = useSend();
  const [result, setResult] = useState<Result | null>(null);
  // A new key remounts the scanner, which restarts the camera.
  const [attempt, setAttempt] = useState(0);

  const handleScan = (raw: string) => {
    const linkId = FLAGS.requestLinks ? parseLinkQr(raw, window.location.origin) : null;
    if (linkId) return router.push(`/p/${linkId}`);
    const parsed = parseFriendQr(raw);
    if (!parsed.ok) return setResult({ error: "scan.notUsdcBase" });
    if (own && parsed.address.toLowerCase() === own.toLowerCase()) return setResult({ error: "scan.ownAddress" });
    setResult(parsed);
  };

  const again = () => {
    setResult(null);
    setAttempt((n) => n + 1);
  };

  if (!result) {
    return (
      <QrScanner
        key={attempt}
        onScanned={handleScan}
        label={t("scan.label")}
        hint={t("scan.hint")}
        permissionDeniedLabel={t("payFlow.track.scanPermissionDenied")}
      />
    );
  }

  if ("error" in result) {
    return (
      <>
        <Card className="px-5 py-5">
          <p style={typography.body2} className="text-danger">
            {t(result.error)}
          </p>
        </Card>
        <Button variant="secondary" className="mt-4" onClick={again}>
          {t("scan.again")}
        </Button>
      </>
    );
  }

  const proceed = () => {
    setContactId((findRumaContact(contacts, result.address) ?? scannedContact(result.address)).id);
    setDraft(result.amount ? toDraft(result.amount) : "");
    router.push("/send/amount");
  };

  const saved = findRumaContact(contacts, result.address);

  return (
    <>
      <Card className="px-5 py-3">
        <p style={typography.label4} className="pt-2 text-primary">
          {t("scan.detected")}
        </p>
        <DetailRow
          label={t("sendFlow.track.recipient")}
          value={saved ? `${saved.name} · ${truncateAddress(result.address)}` : truncateAddress(result.address)}
        />
        {result.amount && <DetailRow label={t("scan.amount")} value={format(result.amount)} />}
      </Card>
      <Button className="mt-5" onClick={proceed}>
        {t("scan.continue")}
      </Button>
      <Button variant="secondary" className="mt-3" onClick={again}>
        {t("scan.again")}
      </Button>
    </>
  );
}
