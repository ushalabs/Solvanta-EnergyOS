/** Data-source text for display, without the engine's upper-case SIMULATED prefix. */
export function sourceLabel(source: string): string {
  const s = source.replace(/^SIMULATED\s*/, '');
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
