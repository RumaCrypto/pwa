"use client";

import { useState } from "react";
import { ArrowUpRight, CreditCard, Gauge, Headset, QrCode, Wallet } from "lucide-react";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Callout } from "@/components/ui/callout";
import { Button } from "@/components/ui/button";
import { Timeline } from "@/components/ui/timeline";
import { DetailRow } from "@/components/ui/detail-row";
import { AccordionItem } from "@/components/ui/accordion";
import { typography } from "@/constants/typography";
import { openSupport } from "@/constants/support";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { fromNumber } from "@/lib/money/money";
import { STAGES } from "@/lib/send/orders";
import { useFeeLabels } from "@/lib/fees/use-fee-labels";
import { payQrAvailable } from "@/lib/flags";
import { useResidency } from "@/lib/settings/residency-context";

const TOPICS = [
  { key: "send", Icon: ArrowUpRight },
  { key: "qr", Icon: QrCode },
  { key: "money", Icon: Wallet },
  { key: "card", Icon: CreditCard },
  { key: "limits", Icon: Gauge },
] as const;

const FAQS = [1, 2, 3, 4, 5, 6] as const;

export default function HelpScreen() {
  const { t } = useI18n();
  const { country } = useResidency();
  const topics = TOPICS.filter(({ key }) => key !== "qr" || payQrAvailable(country));

  return (
    <Screen title={t("help.title")} backLabel={t("common.back")}>
      <h2 style={typography.display3}>{t("help.hero.title")}</h2>
      <p style={typography.body1} className="mt-3 text-text-secondary">
        {t("help.hero.body")}
      </p>

      <TransferWalkthrough />

      <Section title={t("help.topics.title")}>
        <Card divided>
          {topics.map(({ key, Icon }) => (
            <AccordionItem
              key={key}
              title={t(`help.topic.${key}` as "help.topic.send")}
              leading={
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-light text-primary-dark">
                  <Icon size={16} />
                </span>
              }
            >
              {t(`help.topic.${key}Body` as "help.topic.sendBody")}
            </AccordionItem>
          ))}
        </Card>
      </Section>

      <Costs />

      <p style={typography.body4} className="mt-6 text-text-tertiary">
        {t("legal.disclaimer")}
      </p>

      <Section title={t("help.faq.title")}>
        <Card divided>
          {FAQS.map((n) => (
            <AccordionItem key={n} title={t(`help.faq.q${n}` as "help.faq.q1")}>
              {t(`help.faq.a${n}` as "help.faq.a1")}
            </AccordionItem>
          ))}
        </Card>
      </Section>

      <Callout className="mt-8" title={t("help.contact.title")}>
        <Button className="mt-4" onClick={openSupport}>
          <Headset size={20} />
          {t("tabs.help.contactSupport.title")}
        </Button>
      </Callout>
    </Screen>
  );
}

/**
 * Walks the same four stages the tracking screen shows, using the same copy, so
 * what the help explains cannot drift from what the product does.
 */
function TransferWalkthrough() {
  const { t } = useI18n();
  const { format } = useMoney();
  const [reached, setReached] = useState(0);
  const name = t("help.how.example");
  const amount = format(fromNumber(EXAMPLE.amount, "USD"));
  const done = reached >= STAGES.length - 1;

  return (
    <Section title={t("help.how.title")}>
      <Card className="px-5 py-5">
        <Timeline
          steps={STAGES.map((stage, index) => ({
            title:
              stage === "paying" || stage === "delivered"
                ? t(`sendFlow.stage.${stage}`, { name })
                : t(`sendFlow.stage.${stage}`),
            subtitle: index <= reached ? stageHint(stage, t, amount) : undefined,
            state: index < reached ? "done" : index === reached ? "current" : "pending",
          }))}
        />

        <Button
          variant="secondary"
          className="mt-5"
          onClick={() => setReached(done ? 0 : reached + 1)}
        >
          {done ? t("help.how.replay") : t("help.how.next")}
        </Button>

        {reached === 0 && (
          <p style={typography.body5} className="mt-3 text-center text-text-secondary">
            {t("help.how.hint")}
          </p>
        )}
      </Card>
    </Section>
  );
}

/** Example figures, so the walkthrough is concrete without inventing new copy. */
const EXAMPLE = { amount: 50.3, rate: "5,12" };

function stageHint(
  stage: (typeof STAGES)[number],
  t: ReturnType<typeof useI18n>["t"],
  amount: string
): string {
  if (stage === "funded") return t("sendFlow.stage.fundedHint", { amount });
  if (stage === "converted") return t("sendFlow.stage.convertedHint", { rate: EXAMPLE.rate });
  if (stage === "paying") return t("sendFlow.stage.payingHint");
  return t("sendFlow.stage.deliveredHint");
}

/** Reads the live fee constants, so the help cannot quote a price that changed. */
function Costs() {
  const { t } = useI18n();
  const fees = useFeeLabels();
  const free = t("help.costs.free");
  const { country } = useResidency();

  // Grouped by price, so each fee is read once.
  return (
    <Section title={t("help.costs.title")}>
      <Card className="px-5 py-3">
        <DetailRow label={t("help.costs.sendRuma")} value={free} />
        <DetailRow label={t("help.costs.receiveCrypto")} value={free} />
        <DetailRow label={t("help.costs.sendBank")} value={fees.ramp} />
        {payQrAvailable(country) && <DetailRow label={t("help.costs.pay")} value={fees.ramp} />}
        <DetailRow label={t("help.costs.addBank")} value={fees.ramp} />
        <DetailRow label={t("help.costs.withdrawBank")} value={fees.ramp} />
        <DetailRow label={t("help.costs.withdrawWallet")} value={fees.wallet} />
      </Card>
      <div style={typography.body5} className="mt-3 space-y-1 px-1 text-text-secondary">
        {fees.rampMin && <p>{t("help.costs.rampNote", { percent: fees.ramp, min: fees.rampMin, cap: fees.rampCap })}</p>}
        <p>{t("help.costs.networkNote")}</p>
      </div>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h3 style={typography.heading3} className="mb-3">
        {title}
      </h3>
      {children}
    </section>
  );
}
