import { Inject, Injectable } from '@nestjs/common';
import { ENVIADOR_CORREO, type EnviadorCorreo } from './enviador-correo';

/**
 * Único punto de envío de correo fuera de Better Auth (que gestiona el suyo
 * propio para verificación — auth.ts). Útil para los flujos de borrado de
 * cuenta (cuenta-eliminacion.service.ts, purga-cuentas.service.ts), que no
 * pasan por un endpoint de Better Auth y por eso no pueden usar su hook
 * global `hooks.after`. Lanza `ErrorEnvioCorreo` si el envío falla: cada
 * llamador decide si eso debe abortar su operación.
 */
@Injectable()
export class NotificacionesService {
  constructor(@Inject(ENVIADOR_CORREO) private readonly enviador: EnviadorCorreo) {}

  async enviarCorreo(destino: string, asunto: string, html: string): Promise<void> {
    await this.enviador.enviar({ destino, asunto, html });
  }
}
