import { createShare } from "../links/share";

const FILE_NAME = "ruma.png";
/** Safari may ask before it downloads, and needs the image until then. */
const RELEASE_MS = 60_000;
const DOUBLE_TAP_MS = 1_000;

const openMenu = createShare<File>(() => (file) => navigator.share({ files: [file] }));
let lastDownload = -Infinity;

const canShareFile = (file: File) => typeof navigator.share === "function" && (navigator.canShare?.({ files: [file] }) ?? false);

function download(file: File): "downloaded" {
  const now = Date.now();
  if (now - lastDownload < DOUBLE_TAP_MS) return "downloaded";
  lastDownload = now;
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = FILE_NAME;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_MS);
  return "downloaded";
}

/** Nothing may be awaited before the menu: iOS only opens it inside the tap. */
export async function shareReceipt(blob: Blob): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], FILE_NAME, { type: "image/png" });
  if (!canShareFile(file)) return download(file);
  const outcome = await openMenu(file);
  if (outcome === "blocked") return download(file);
  return outcome === "shared" ? "shared" : "cancelled";
}
