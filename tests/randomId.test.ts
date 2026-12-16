import { randomId } from '../src/utils/randomId';

describe('randomId', () => {
  it('encodes the time in 1/1024ths of a second above 22 random bits', () => {
    const now = Date.UTC(2026, 0, 1);
    const id = BigInt(randomId(now));
    const ticks = BigInt(Math.floor((now / 1000) * 1024));

    expect(id >> BigInt(22)).toEqual(ticks);
    expect(id & BigInt((1 << 22) - 1)).toBeLessThan(BigInt(1 << 22));
  });

  it('returns a decimal string', () => {
    expect(randomId()).toMatch(/^\d+$/);
  });

  it('sorts by creation time', () => {
    const earlier = BigInt(randomId(1_000_000_000_000));
    const later = BigInt(randomId(1_000_000_000_001));
    expect(later > earlier).toBe(true);
  });

  it('varies the random bits', () => {
    const now = Date.now();
    const ids = new Set(Array.from({ length: 50 }, () => randomId(now)));
    expect(ids.size).toBeGreaterThan(1);
  });
});
