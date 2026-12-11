"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { MyCodeTab } from "@/components/qr/my-code-tab";
import { ScanTab } from "@/components/qr/scan-tab";
import { useI18n } from "@/lib/i18n/i18n-context";

type Tab = "mine" | "scan";

function QrScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const tab: Tab = useSearchParams().get("tab") === "scan" ? "scan" : "mine";

  return (
    <Screen title={t("qr.title")} backLabel={t("common.back")}>
      <Segmented
        ariaLabel={t("qr.tabs")}
        options={[
          { value: "mine", label: t("qr.tab.mine") },
          { value: "scan", label: t("qr.tab.scan") },
        ]}
        value={tab}
        // Replace, so back leaves the screen instead of flipping tabs.
        onChange={(next) => router.replace(next === "scan" ? "/qr?tab=scan" : "/qr")}
      />
      {/* Only the shown tab is mounted, so the camera stops when leaving Escanear. */}
      <div className="mt-6 flex flex-1 flex-col">{tab === "scan" ? <ScanTab /> : <MyCodeTab />}</div>
    </Screen>
  );
}

export default function QrPage() {
  return (
    <Suspense>
      <QrScreen />
    </Suspense>
  );
}
