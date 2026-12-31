"use client";

import { useEffect, useMemo, useState } from "react";
import { UserPlus } from "lucide-react";
import type { Address } from "viem";

import { NetworkCostRow } from "@/components/cashflow/network-cost-row";
import { AddContactSheet } from "@/components/contacts/add-contact-sheet";
import { LinkResult } from "@/components/links/link-result";
import { ShareReceipt } from "@/components/links/share-receipt";
import { RumiSticker } from "@/components/onboarding/stickers";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { typography } from "@/constants/typography";
import { findRumaContact } from "@/lib/contacts/contacts";
import { useContacts } from "@/lib/contacts/contacts-context";
import { formatDayAndTime } from "@/lib/datetime";
import { parseNetworkCost } from "@/lib/gas/operating-costs";
import { useI18n } from "@/lib/i18n/i18n-context";
import type { DoneSend } from "@/lib/links/link-session";
import { deviceStorage } from "@/lib/links/pending-send";
import { formatLinkAmount } from "@/lib/links/rules";
import { receiptSender, type ReceiptData } from "@/lib/receipt/receipt";
import { saveReceipt } from "@/lib/receipt/store";
import { useUsername } from "@/lib/settings/use-username";

interface LinkDoneProps {
  /** The link's id. */
  id: string;
  /** The account on screen; without one the receipt isn't kept for later. */
  wallet: Address | null;
  done: DoneSend;
  onDone: () => void;
}

/** The transfer is confirmed on Base. */
export function LinkDone({ id, wallet, done, onDone }: LinkDoneProps) {
  const { t, language } = useI18n();
  const { contacts, loaded } = useContacts();
  const [saving, setSaving] = useState(false);
  const contact = findRumaContact(contacts, done.address);
  const cost = parseNetworkCost(done.networkCost);
  const { username } = useUsername();
  const receipt = useMemo((): ReceiptData => {
    const { txHash, units, name, paidAt, networkCost } = done;
    return { linkId: id, txHash, units: units.toString(), from: receiptSender(username), to: name, paidAt, networkCost };
  }, [id, done, username]);
  useEffect(() => {
    if (wallet) saveReceipt(deviceStorage(), wallet, receipt);
  }, [wallet, receipt]);

  return (
    <LinkResult
      sticker={<RumiSticker className="h-full w-auto" />}
      title={t("links.received", { name: contact?.name ?? done.name })}
      amount={formatLinkAmount(done.units, language)}
      rows={
        <>
          <DetailRow label={t("activity.detail.date")} value={formatDayAndTime(new Date(done.paidAt * 1_000), language)} />
          <DetailRow label={t("home.activity.service.rumaFee.out")} value="$0" />
          {cost.kind === "paid" && <NetworkCostRow cost={cost} inDollars />}
        </>
      }
      footer={
        <div className="flex flex-col gap-3">
          <ShareReceipt data={receipt} />
          <Button variant="secondary" onClick={onDone}>
            {t("receive.done")}
          </Button>
        </div>
      }
    >
      {loaded && !contact && (
        <button
          type="button"
          onClick={() => setSaving(true)}
          style={typography.label2}
          className="mx-auto mt-3 flex min-h-11 items-center gap-2 px-4 text-primary active:opacity-70"
        >
          <UserPlus size={18} aria-hidden />
          {t("contacts.saveScanned")}
        </button>
      )}
      {/* The name stays empty: the one on the link was chosen by whoever made it. */}
      <AddContactSheet open={saving} onClose={() => setSaving(false)} initial={{ kind: "ruma", reference: done.address }} />
    </LinkResult>
  );
}
