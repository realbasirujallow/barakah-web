export function verifiedHalalState(holding: {isHalal?: boolean | null; screenedAt?: number | null}, now = Date.now()): boolean | undefined {
  if (typeof holding.isHalal !== 'boolean' || !holding.screenedAt || holding.screenedAt > now
      || now - holding.screenedAt > 90 * 86400000) return undefined;
  return holding.isHalal;
}
