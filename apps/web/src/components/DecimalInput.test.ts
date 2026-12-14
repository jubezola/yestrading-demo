import { describe, expect, it } from 'vitest';
import { parseDecimal } from './DecimalInput';

describe('parseDecimal', () => {
  it('aceita vírgula e ponto', () => {
    expect(parseDecimal('0,5')).toBe(0.5);
    expect(parseDecimal('0.5')).toBe(0.5);
    expect(parseDecimal('1.234,5')).toBe(1234.5);
    expect(parseDecimal('50,')).toBe(50);
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal(',')).toBeNull();
  });
});
