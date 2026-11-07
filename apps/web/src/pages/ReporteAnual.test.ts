import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesgloseMesDto } from '../services/reportes';
import { construirFilasDesgloseMensual, construirFilasDesgloseTrimestral } from './ReporteAnual';

function mes(mes: number, totalCentavos: number, conteo: number): DesgloseMesDto {
  return { mes, totalCentavos, conteo };
}

const DOCE_MESES: DesgloseMesDto[] = Array.from({ length: 12 }, (_, i) => mes(i + 1, 0, 0));

// `ANIO_ACTUAL` inside ReporteAnual.tsx is `new Date().getFullYear()` evaluated
// once at module load — read the real wall-clock year now, before any test
// fakes the clock, so these tests keep matching it on any day they run.
const ANIO_ACTUAL_REAL = new Date().getFullYear();

describe('construirFilasDesgloseMensual', () => {
  it('lists all 12 months plainly for a past year, nothing dimmed', () => {
    const datos = DOCE_MESES.map((m, i) => (i === 0 ? mes(1, 150_00, 3) : m));
    const filas = construirFilasDesgloseMensual(datos, 2020);
    expect(filas).toHaveLength(12);
    expect(filas.every((f) => !f.atenuada)).toBe(true);
    expect(filas[0]).toMatchObject({ conteo: 3, totalCentavos: 15000, atenuada: false });
  });

  describe('for the current year', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(ANIO_ACTUAL_REAL, 2, 15)); // March 15 (month index 2)
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('groups every month after the current one into a single dimmed row', () => {
      const filas = construirFilasDesgloseMensual(DOCE_MESES, ANIO_ACTUAL_REAL);
      // Jan, Feb, Mar plain + one dimmed row for Apr..Dec.
      expect(filas).toHaveLength(4);
      expect(filas.slice(0, 3).every((f) => !f.atenuada)).toBe(true);
      const futuro = filas[3]!;
      expect(futuro.atenuada).toBe(true);
      expect(futuro.etiqueta).toContain('diciembre');
    });

    it('sums counts and totals of the dimmed future months', () => {
      const datos = DOCE_MESES.map((m) => (m.mes > 3 ? mes(m.mes, 1000, 1) : m));
      const filas = construirFilasDesgloseMensual(datos, ANIO_ACTUAL_REAL);
      const futuro = filas[filas.length - 1]!;
      expect(futuro.conteo).toBe(9); // Apr..Dec
      expect(futuro.totalCentavos).toBe(9000);
    });
  });
});

describe('construirFilasDesgloseTrimestral', () => {
  it('sums each quarter from its three months', () => {
    const datos = [mes(1, 100, 1), mes(2, 200, 2), mes(3, 300, 3), ...DOCE_MESES.slice(3)];
    const filas = construirFilasDesgloseTrimestral(datos, 2020);
    expect(filas).toHaveLength(4);
    expect(filas[0]).toMatchObject({ conteo: 6, totalCentavos: 600 });
  });

  it('dims only a fully-empty quarter entirely in the future', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ANIO_ACTUAL_REAL, 1, 1)); // February: Q1 is current, Q2-Q4 are future
    try {
      const filas = construirFilasDesgloseTrimestral(DOCE_MESES, ANIO_ACTUAL_REAL);
      expect(filas[0]!.atenuada).toBe(false); // Q1 (contains the current month)
      expect(filas[1]!.atenuada).toBe(true); // Q2, fully future and empty
      expect(filas[3]!.atenuada).toBe(true); // Q4, fully future and empty
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not dim a past year — every quarter is already behind', () => {
    const filas = construirFilasDesgloseTrimestral(DOCE_MESES, 2020);
    expect(filas.every((f) => !f.atenuada)).toBe(true);
  });
});
