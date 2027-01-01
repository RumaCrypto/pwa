"use client";

import { useMemo, useState } from "react";

import { Card } from "@/components/ui/card";
import { SwitchRow } from "@/components/ui/switch-row";
import type { Contact } from "@/lib/contacts/contacts";
import { useI18n } from "@/lib/i18n/i18n-context";
import { sendReceipt } from "@/lib/receipt/send-receipt";
import type { Order } from "@/lib/send/orders";
import { useUsername } from "@/lib/settings/use-username";

/** A send's receipt to share, null without an order. The Basescan QR is off each time: it shows the sender's wallet. */
export function useSendReceipt(order: Order | null | undefined, contact: Contact | undefined) {
  const { username } = useUsername();
  const [showTx, setShowTx] = useState(false);
  const name = contact?.name;
  const data = useMemo(() => (order ? { ...sendReceipt(order, name, username), showTx } : null), [order, name, username, showTx]);
  return { data, showTx, setShowTx };
}

export function TxQrOption({ showTx, setShowTx }: Pick<ReturnType<typeof useSendReceipt>, "showTx" | "setShowTx">) {
  const { t } = useI18n();
  return (
    <Card className="mt-4">
      <SwitchRow label={t("receipt.tx.include")} hint={t("receipt.tx.includeHint")} on={showTx} onChange={setShowTx} />
    </Card>
  );
}
