/**
 * Espera entre reenvíos del correo de verificación.
 *
 * Aparte del componente porque es la única parte con lógica: el resto del
 * botón es markup, y en este workspace Vitest corre en `node` (jsdom@31 está
 * roto acá, ver el comentario en `vite.config.ts`), así que un test de render
 * no es posible todavía. Esto sí se testea.
 */

/**
 * Tiene que ser el MISMO número que la ventana del rate limit del servidor
 * (`'/send-verification-email': { window: 60, max: 1 }` en
 * `apps/api/src/modules/auth/auth.ts`). Si el botón se habilitara antes, el
 * usuario recibiría un 429 — y un error se lee como un sistema roto, mientras
 * que una cuenta regresiva se lee como una espera.
 */
export const COOLDOWN_REENVIO_SEGUNDOS = 60;

/**
 * Segundos que faltan para poder reenviar, dado cuándo se envió por última vez.
 *
 * `null` significa que todavía no se reenvió en esta pantalla: el correo del
 * registro ya salió, pero esa espera la gobierna el servidor y el usuario
 * llega acá sin saber cuánto pasó, así que el botón arranca habilitado.
 */
export function segundosRestantes(ultimoEnvio: number | null, ahora: number): number {
  if (ultimoEnvio === null) {
    return 0;
  }
  const transcurrido = ahora - ultimoEnvio;
  // Acotado contra un reloj que retrocede (ajuste de hora, NTP): sin esto la
  // resta daría una espera mayor que la ventana y el botón quedaría bloqueado
  // más de lo que el servidor exige.
  const restante = COOLDOWN_REENVIO_SEGUNDOS * 1000 - Math.max(transcurrido, 0);
  // Hacia arriba: a medio segundo de terminar todavía falta, y mostrar "0"
  // con el botón deshabilitado se lee como un botón roto.
  return restante <= 0 ? 0 : Math.ceil(restante / 1000);
}

/** La cuenta regresiva va en el texto del botón: un botón gris sin explicación no dice por qué no responde. */
export function etiquetaReenvio(restantes: number): string {
  return restantes === 0 ? 'Reenviar correo' : `Reenviar correo (${restantes} s)`;
}
