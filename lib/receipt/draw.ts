import qrcode from "qrcode-generator";
import { RUMA_LOGO } from "@/constants/ruma-logo";
import type { Translate } from "../i18n/i18n-context";
import type { Language } from "../i18n/languages";
import { within } from "../links/deadline";
import { QR_SIZE, fitText, receiptLayout, receiptQrUrl, receiptText, wrapText, type AnyReceipt } from "./receipt";

const WIDTH = 1080;
const NAVY = "#0a1f5c";
const TEXT = "#001610";
const GRAY = "#666666";

/** The white ticket, and the column its text uses. */
const CARD = { left: 64, right: 1016, top: 240, radius: 56, notch: 28 };
const LEFT = 128;
const RIGHT = 952;
const SCAN_LEFT = 399;

/** A PNG, because Safari draws an SVG without a size wrong or not at all. */
const RUMI = { src: "/stickers/rumi.png", x: 739, y: 36, width: 257, height: 320 };

interface DrawDeps {
  t: Translate;
  language: Language;
  origin: string;
}

/** Past this the image goes without them. */
const FONT_MS = 4_000;
const RUMI_MS = 6_000;

/** The receipt as a PNG, made on the phone. A font or a mascot that doesn't load never stops it. */
export async function drawReceipt(data: AnyReceipt, { t, language, origin }: DrawDeps): Promise<Blob> {
  const text = receiptText(data, t, language);
  const [family, rumi] = await Promise.all([loadFont(JSON.stringify(text)), loadRumi()]);

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  // The real height waits for the text to be measured.
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  const pen = createPen(ctx, family);

  const fitsOneLine = pen.width(text.people.map(({ lead, name }) => `${lead} ${name}`).join(" "), 46, 700) <= RIGHT - LEFT;
  const lines = fitsOneLine ? [text.people] : text.people.map((person) => [person]);
  const qrUrl = receiptQrUrl(data, origin);
  const layout = receiptLayout(lines.length, text.rows.length, qrUrl !== null);
  canvas.height = layout.height;

  drawBackground(ctx, layout.height);
  drawLogo(ctx);
  drawCard(ctx, layout.cardBottom, qrUrl ? layout.divider : null);
  if (rumi) drawRumi(ctx, rumi);
  drawBadge(ctx, pen, text.badge);
  // "US$499,99" is wider than the card at the designed size.
  const { baseline, size } = layout.amount;
  const fit = Math.min(1, (RIGHT - LEFT) / (pen.width(text.amount, size, 700) * 0.95));
  pen.write(text.amount, LEFT, baseline, { size: Math.floor(size * fit), weight: 700, color: NAVY, spacing: -0.045 });

  lines.forEach((people, i) => {
    let x = LEFT;
    for (const { lead, name } of people) {
      x = pen.write(`${lead} `, x, layout.people[i], { size: 46, color: GRAY });
      const shown = fitText(name, RIGHT - x, (s) => pen.width(s, 46, 700));
      x = pen.write(shown, x, layout.people[i], { size: 46, weight: 700, color: TEXT });
      x += pen.width(" ", 46);
    }
  });

  text.rows.forEach(({ label, value }, i) => {
    pen.write(label, LEFT, layout.rows[i], { size: 36, color: GRAY });
    pen.write(value, RIGHT - pen.width(value, 36, 600), layout.rows[i], { size: 36, weight: 600, color: TEXT });
  });

  if (qrUrl) drawQr(ctx, qrUrl, LEFT, layout.qr);
  if (text.scan !== null) drawScanText(pen, text.scan, text.scanHint, layout.qr);
  pen.write(text.note, (WIDTH - pen.width(text.note, 28)) / 2, layout.note, { size: 28, color: "#dbe6ff" });

  try {
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No image"))), "image/png"),
    );
  } finally {
    // Safari keeps the memory of a canvas until its size is zero.
    canvas.width = canvas.height = 0;
  }
}

/** Next renames Geist, so its family comes from the page. The body's font covers what it lacks. */
async function loadFont(text: string): Promise<string> {
  // Without its fallback, the phone's Arial: it has no real bold, and loading it fails where there is none.
  const geist = getComputedStyle(document.documentElement).getPropertyValue("--font-geist-sans").split(",")[0].trim();
  // The page may not use it, and a canvas doesn't wait for it.
  const load = async (weight: number) => document.fonts.load(`${weight} 40px ${geist}`, text);
  if (geist) await within(FONT_MS, Promise.allSettled([400, 600, 700].map(load))).catch(() => {});
  return [geist, getComputedStyle(document.body).fontFamily].filter(Boolean).join(", ");
}

async function loadRumi(): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = RUMI.src;
  return within(RUMI_MS, image.decode()).then(() => image, () => null);
}

interface Style {
  size: number;
  weight?: number;
  color: string;
  /** Between letters, in em. */
  spacing?: number;
}

type Pen = ReturnType<typeof createPen>;

function createPen(ctx: CanvasRenderingContext2D, family: string) {
  const width = (text: string, size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px ${family}`;
    return ctx.measureText(text).width;
  };
  /** Returns where the text ends. */
  const write = (text: string, x: number, baseline: number, { size, weight = 400, color, spacing }: Style): number => {
    const end = x + width(text, size, weight);
    ctx.fillStyle = color;
    if (spacing === undefined) {
      ctx.fillText(text, x, baseline);
      return end;
    }
    // Letter by letter: Safari's canvas has no letterSpacing.
    for (const letter of text) {
      ctx.fillText(letter, x, baseline);
      x += ctx.measureText(letter).width + spacing * size;
    }
    return x;
  };
  return { width, write };
}

function drawBackground(ctx: CanvasRenderingContext2D, height: number) {
  ctx.save();
  // An ellipse from the top right corner.
  ctx.translate(WIDTH, 0);
  ctx.scale(WIDTH * 1.2, height * 0.9);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow.addColorStop(0, "#3d7bff");
  glow.addColorStop(0.4, "#0057ff");
  glow.addColorStop(1, NAVY);
  ctx.fillStyle = glow;
  ctx.fillRect(-1, 0, 1, 2);
  ctx.restore();
}

function drawLogo(ctx: CanvasRenderingContext2D) {
  const scale = 76 / RUMA_LOGO.height;
  ctx.save();
  ctx.translate(64, 64);
  ctx.scale(scale, scale);
  ctx.translate(-RUMA_LOGO.origin.x, -RUMA_LOGO.origin.y);
  ctx.fillStyle = "#ffffff";
  for (const path of [RUMA_LOGO.wordmark, ...RUMA_LOGO.mark]) ctx.fill(new Path2D(path));
  ctx.restore();
}

/** A ticket: round corners, and a bite on each side where the dashed line is, if it has one. */
function drawCard(ctx: CanvasRenderingContext2D, bottom: number, divider: number | null) {
  const { left, right, top, radius, notch } = CARD;
  ctx.beginPath();
  ctx.moveTo(left + radius, top);
  ctx.arcTo(right, top, right, bottom, radius);
  if (divider !== null) ctx.arc(right, divider, notch, -Math.PI / 2, Math.PI / 2, true);
  ctx.arcTo(right, bottom, left, bottom, radius);
  ctx.arcTo(left, bottom, left, top, radius);
  if (divider !== null) ctx.arc(left, divider, notch, Math.PI / 2, -Math.PI / 2, true);
  ctx.arcTo(left, top, right, top, radius);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  if (divider === null) return;
  ctx.fillStyle = "#d5deee";
  for (let x = left + notch + 24; x < right - notch - 24; x += 12) ctx.fillRect(x, divider - 1, 8, 4);
}

function drawRumi(ctx: CanvasRenderingContext2D, rumi: HTMLImageElement) {
  ctx.save();
  ctx.shadowColor = "rgba(10, 31, 92, 0.25)";
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 20;
  ctx.drawImage(rumi, RUMI.x, RUMI.y, RUMI.width, RUMI.height);
  ctx.restore();
}

/** Drawn, because the "✓" of each phone looks different. */
const CHECK = "M0 12.5 C1.5 11 3.2 10.2 4.6 10.2 C5.4 12 6.4 14 7.4 16.2 C10.6 9.6 13.6 4.2 16.2 1.2 C17.6 0 21 -.4 25 .6 C19.4 5.4 12.6 14 7.2 23.6 C5.4 19.6 2.6 15 0 12.5 Z";

function drawBadge(ctx: CanvasRenderingContext2D, pen: Pen, text: string) {
  ctx.fillStyle = "#e6eeff";
  ctx.beginPath();
  const width = 58 + pen.width(text, 32, 600) + 26;
  ctx.arc(LEFT + 34.5, 324.5, 34.5, Math.PI / 2, -Math.PI / 2);
  ctx.arc(LEFT + width - 34.5, 324.5, 34.5, -Math.PI / 2, Math.PI / 2);
  ctx.fill();
  ctx.save();
  ctx.translate(156, 313);
  ctx.fillStyle = NAVY;
  ctx.fill(new Path2D(CHECK));
  ctx.restore();
  pen.write(text, LEFT + 58, 336, { size: 32, weight: 600, color: NAVY });
}

/** Whole pixels per module, so its edges stay sharp when a chat compresses the image. */
function drawQr(ctx: CanvasRenderingContext2D, url: string, left: number, top: number) {
  // A transaction's URL is long: less correction keeps its modules big enough to scan.
  const qr = qrcode(0, url.length > 60 ? "L" : "M");
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const cell = Math.floor(QR_SIZE / count);
  ctx.fillStyle = NAVY;
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) ctx.fillRect(left + col * cell, top + row * cell, cell, cell);
    }
  }
}

function drawScanText(pen: Pen, scan: string, scanHint: string, qrTop: number) {
  const width = RIGHT - SCAN_LEFT;
  let baseline = qrTop + 56;
  for (const line of wrapText(scan, width, (s) => pen.width(s, 38, 600))) {
    pen.write(line, SCAN_LEFT, baseline, { size: 38, weight: 600, color: TEXT });
    baseline += 48;
  }
  baseline += 4;
  for (const line of wrapText(scanHint, width, (s) => pen.width(s, 30))) {
    pen.write(line, SCAN_LEFT, baseline, { size: 30, color: GRAY });
    baseline += 41;
  }
}
