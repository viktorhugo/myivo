import { describe, expect, it } from 'vitest';
import { truncarCufe } from './CeldaCampo';

describe('truncarCufe', () => {
  it('leaves a short value untouched', () => {
    expect(truncarCufe('abc123')).toBe('abc123');
  });

  it('does not truncate a value exactly at the 20-character boundary', () => {
    const valor = 'a'.repeat(20);
    expect(truncarCufe(valor)).toBe(valor);
  });

  it('truncates a long CUFE to its first 8 and last 6 characters', () => {
    const cufe = 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
    expect(truncarCufe(cufe)).toBe(`${cufe.slice(0, 8)}...${cufe.slice(-6)}`);
    expect(truncarCufe(cufe)).toBe('a1b2c3d4...n4o5p6');
  });
});
