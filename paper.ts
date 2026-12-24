import { RGBA } from "@opentui/core";

export const paperInk = "#211d22";
// Readable on every paper color below.
export const linkInk = "#1d4f9e";

// Indices are the color IDs stored in SQLite.
export const paper = [
  { name: "Butter", color: "#eedb9b" },
  { name: "Mint", color: "#bce4ce" },
  { name: "Pink", color: "#f1becd" },
  { name: "Lilac", color: "#d9c7f2" },
] as const;

export function paperShade(color: string, active = false) {
  const { r, g, b } = RGBA.fromHex(color);
  const factor = active ? 0.74 : 0.87;
  return RGBA.fromValues(r * factor, g * factor, b * factor);
}
