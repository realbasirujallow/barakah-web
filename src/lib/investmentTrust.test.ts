import {describe, it, expect} from 'vitest';
import {verifiedHalalState} from './investmentTrust';
describe('investment screening evidence', () => {
  it('does not promote legacy default-true holdings to verified halal', () => {
    expect(verifiedHalalState({isHalal: true})).toBeUndefined();
  });
  it('requires recent, non-future screening evidence for either verdict', () => {
    const now = Date.now();
    expect(verifiedHalalState({isHalal: true, screenedAt: now - 1000}, now)).toBe(true);
    expect(verifiedHalalState({isHalal: false, screenedAt: now - 1000}, now)).toBe(false);
    expect(verifiedHalalState({isHalal: true, screenedAt: now - 91 * 86400000}, now)).toBeUndefined();
    expect(verifiedHalalState({isHalal: true, screenedAt: now + 1000}, now)).toBeUndefined();
  });
});
