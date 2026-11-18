/** Collaborator colours (12 distinct hues). Order = assignment priority. */
export const PALETTE = [
  "#E5484D", // red
  "#0090FF", // blue
  "#46A758", // green
  "#FFC53D", // amber
  "#8E4EC6", // purple
  "#12A594", // teal
  "#F76B15", // orange
  "#D6409F", // pink
  "#3E63DD", // indigo
  "#AD7F58", // bronze
  "#5EB1EF", // sky
  "#978365", // gold-grey
] as const;

export function pickColor(requested: string | undefined, taken: Set<string>): string {
  const norm = (c: string) => c.toUpperCase();
  const takenN = new Set([...taken].map(norm));
  if (requested && /^#[0-9a-f]{6}$/i.test(requested) && !takenN.has(norm(requested))) return norm(requested);
  for (const c of PALETTE) if (!takenN.has(c)) return c;
  return PALETTE[taken.size % PALETTE.length];
}

/** Black or white text for a given background colour. */
export function textOn(hex: string): "#000" | "#fff" {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? "#000" : "#fff";
}
