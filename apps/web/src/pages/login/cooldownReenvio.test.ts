import { describe, expect, it } from 'vitest';
import { COOLDOWN_REENVIO_SEGUNDOS, etiquetaReenvio, segundosRestantes } from './cooldownReenvio';

describe('COOLDOWN_REENVIO_SEGUNDOS', () => {
  /**
   * El servidor ya limita `/send-verification-email` a 1 por ventana de 60s
   * (`REGLAS_RATE_LIMIT_AUTH` en apps/api/src/modules/auth/auth.ts). Si el
   * botón dijera otro número, el usuario vería "reenviar" habilitado y
   * recibiría un 429 — peor que el botón deshabilitado, porque parece un
   * fallo del sistema en vez de una espera.
   */
  it('coincide con la ventana del rate limit del servidor', () => {
    expect(COOLDOWN_REENVIO_SEGUNDOS).toBe(60);
  });
});

describe('segundosRestantes', () => {
  it('sin envío previo no hay espera', () => {
    expect(segundosRestantes(null, 1_000)).toBe(0);
  });

  it('justo después de enviar, la espera es la ventana completa', () => {
    expect(segundosRestantes(1_000, 1_000)).toBe(COOLDOWN_REENVIO_SEGUNDOS);
  });

  it('descuenta el tiempo transcurrido', () => {
    expect(segundosRestantes(1_000, 1_000 + 20_000)).toBe(40);
  });

  it('redondea hacia arriba, para no mostrar 0 mientras todavía falta', () => {
    // A 59.5s de haber enviado quedan 0.5s: mostrar "0" con el botón aún
    // deshabilitado se lee como un botón roto.
    expect(segundosRestantes(1_000, 1_000 + 59_500)).toBe(1);
  });

  it('cumplida la ventana, vuelve a cero', () => {
    expect(segundosRestantes(1_000, 1_000 + 60_000)).toBe(0);
    expect(segundosRestantes(1_000, 1_000 + 120_000)).toBe(0);
  });

  it('un reloj que retrocede no deja el botón bloqueado para siempre', () => {
    // El reloj del sistema puede saltar hacia atrás (ajuste de hora, NTP).
    // Sin acotar, la resta daría una espera mayor que la ventana.
    expect(segundosRestantes(10_000, 1_000)).toBe(COOLDOWN_REENVIO_SEGUNDOS);
  });
});

describe('etiquetaReenvio', () => {
  it('sin espera, invita a reenviar', () => {
    expect(etiquetaReenvio(0)).toBe('Reenviar correo');
  });

  it('durante la espera, dice cuánto falta en vez de solo deshabilitarse', () => {
    expect(etiquetaReenvio(42)).toBe('Reenviar correo (42 s)');
    expect(etiquetaReenvio(1)).toBe('Reenviar correo (1 s)');
  });
});
