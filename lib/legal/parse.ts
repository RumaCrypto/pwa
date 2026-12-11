/** Blocks of the small Markdown subset the legal texts use. */
export type LegalBlock =
  | { kind: "h2"; text: string }
  | { kind: "h3"; text: string }
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** `##`, `###`, `- ` items, `| a | b |` tables (first row is the header) and paragraphs. */
export function parseLegal(source: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];

  for (const chunk of source.trim().split(/\n\s*\n/)) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const first = lines[0];

    if (first.startsWith("### ")) blocks.push({ kind: "h3", text: first.slice(4) });
    else if (first.startsWith("## ")) blocks.push({ kind: "h2", text: first.slice(3) });
    else if (first.startsWith("- ")) blocks.push({ kind: "list", items: lines.map((line) => line.slice(2)) });
    else if (first.startsWith("|")) {
      const [head, ...rows] = lines.map(cells);
      blocks.push({ kind: "table", head, rows });
    } else blocks.push({ kind: "p", text: lines.join(" ") });
  }

  return blocks;
}

export type InlinePart = { text: string; href?: string };

/** Splits `[text](href)` links out of a run of text. */
export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const link = /\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;

  for (const match of text.matchAll(link)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ text: match[1], href: match[2] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });

  return parts;
}
