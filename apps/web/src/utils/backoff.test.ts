import { describe, expect, it } from 'vitest';
import { SONDEO_INTERVALO_INICIAL_MS, SONDEO_INTERVALO_MAXIMO_MS, intervaloDeSondeo } from './backoff';

describe('intervaloDeSondeo', () => {
  it('starts at the initial interval with no missed rounds', () => {
    expect(intervaloDeSondeo(0)).toBe(SONDEO_INTERVALO_INICIAL_MS);
  });

  it('treats a negative round count the same as zero', () => {
    expect(intervaloDeSondeo(-3)).toBe(SONDEO_INTERVALO_INICIAL_MS);
  });

  it('grows by the backoff factor on each consecutive round without change', () => {
    expect(intervaloDeSondeo(1)).toBe(3000);
    expect(intervaloDeSondeo(2)).toBe(4500);
  });

  it('never exceeds the maximum interval, however many rounds pass', () => {
    expect(intervaloDeSondeo(10)).toBe(SONDEO_INTERVALO_MAXIMO_MS);
    expect(intervaloDeSondeo(1000)).toBe(SONDEO_INTERVALO_MAXIMO_MS);
  });
});
