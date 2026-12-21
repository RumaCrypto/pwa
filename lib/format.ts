export function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Longest line that fits a card on a 320px screen. */
const LINE_MAX = 22;

/** The whole address in lines of even length: address poisoning copies the ends, so none of it is hidden. */
export function addressLines(address: string): string[] {
  const perLine = Math.ceil(address.length / Math.ceil(address.length / LINE_MAX)) || 1;
  const lines: string[] = [];
  for (let i = 0; i < address.length; i += perLine) lines.push(address.slice(i, i + perLine));
  return lines;
}

/**
 * Derives avatar initials. Feed it the name as displayed, not the full legal
 * name: "Rosa" gives R, matching the designs, while "Rosa Cedeño" would give RC.
 */
export function initialsFrom(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .map((word) => [...word].find((char) => /\p{L}|\p{N}/u.test(char)))
    .filter((char): char is string => Boolean(char));

  if (letters.length === 0) return "?";
  return letters.slice(0, 2).join("").toUpperCase();
}
