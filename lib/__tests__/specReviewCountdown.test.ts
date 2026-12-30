import { describe, expect, it } from 'vitest';
import { APPROVAL_SECONDS, approvalLeft } from '@/lib/SpecReviewPanel';

describe('Kloud Pilot approval countdown', () => {
  it('counts down two minutes in whole seconds and stops at zero', () => {
    expect(APPROVAL_SECONDS).toBe(120);
    expect(approvalLeft(1000, 1000)).toBe(120);
    expect(approvalLeft(1000, 1999)).toBe(120);
    expect(approvalLeft(1000, 19000)).toBe(102);
    expect(approvalLeft(1000, 1000 + 125000)).toBe(0);
  });
});
