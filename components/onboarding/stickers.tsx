import clsx from "clsx";
import { RumaLogo } from "@/components/ui/ruma-logo";

// Shadow in CSS so the SVG files stay pure vector.
const sticker = "sticker-pop drop-shadow-[0_6px_10px_rgba(10,31,92,0.18)]";

/** Rumi, the mascot, giving a thumbs up. Decorative. */
export function RumiSticker({ className }: { className?: string }) {
  return <img src="/stickers/rumi.svg" alt="" draggable={false} className={clsx(sticker, className)} />;
}

/** Two Rumis high-fiving. Decorative. */
export function RumiDuoSticker({ className }: { className?: string }) {
  return <img src="/stickers/rumi-duo.svg" alt="" draggable={false} className={clsx(sticker, className)} />;
}

/** Rumi in front of a wallet card. The bars stand in for text, so there is nothing to translate. */
export function RumiWalletSticker() {
  return (
    <div aria-hidden className="relative h-full w-full">
      <div className="absolute left-0 top-6 flex h-36 w-56 -rotate-6 flex-col justify-between rounded-2xl bg-primary p-5 shadow-[0_10px_24px_rgba(10,31,92,0.22)]">
        <RumaLogo withWordmark={false} className="h-7! self-start text-white" />
        <div className="space-y-2">
          <div className="h-3 w-24 rounded-full bg-white/90" />
          <div className="h-2 w-14 rounded-full bg-white/50" />
        </div>
      </div>
      <RumiSticker className="absolute bottom-0 right-0 h-40 w-auto" />
    </div>
  );
}
