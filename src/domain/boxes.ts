/** Quien escribe `box-1` habla de BOX-1. Cada evento conserva el nombre que trajo. */
export function sameBox(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
