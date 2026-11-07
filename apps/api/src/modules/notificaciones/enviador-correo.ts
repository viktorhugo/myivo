import { Logger } from '@nestjs/common';
import { Resend } from 'resend';

export interface MensajeCorreo {
  destino: string;
  asunto: string;
  html: string;
}

export interface EnviadorCorreo {
  enviar(mensaje: MensajeCorreo): Promise<void>;
}

export const ENVIADOR_CORREO = Symbol('ENVIADOR_CORREO');

export type TransporteCorreo = 'resend' | 'memoria';

export class ErrorEnvioCorreo extends Error {
  constructor(
    readonly destino: string,
    readonly asunto: string,
    readonly causa: string,
  ) {
    super(`No se pudo enviar el correo "${asunto}": ${causa}`);
    this.name = 'ErrorEnvioCorreo';
  }
}

/** Only the slice of the Resend SDK this adapter uses — lets tests fake it without network. */
export interface ClienteResend {
  emails: {
    send(payload: { from: string; to: string; subject: string; html: string }): Promise<{
      data: unknown;
      error: { message: string; name?: string } | null;
    }>;
  };
}

/**
 * The Resend SDK resolves `{ error }` instead of throwing (e.g. an unverified
 * sending domain), so an unchecked `await send()` loses the email silently.
 */
export class ResendEnviadorCorreo implements EnviadorCorreo {
  private readonly logger = new Logger(ResendEnviadorCorreo.name);

  constructor(
    private readonly cliente: ClienteResend,
    private readonly remitente: string,
  ) {}

  async enviar({ destino, asunto, html }: MensajeCorreo): Promise<void> {
    const { error } = await this.cliente.emails.send({ from: this.remitente, to: destino, subject: asunto, html });
    if (error) {
      this.logger.error({ evento: 'envio_correo_fallido', asunto, causa: error.message, tipo: error.name });
      throw new ErrorEnvioCorreo(destino, asunto, error.message);
    }
  }
}

export class MemoriaEnviadorCorreo implements EnviadorCorreo {
  readonly enviados: MensajeCorreo[] = [];

  enviar(mensaje: MensajeCorreo): Promise<void> {
    this.enviados.push(mensaje);
    return Promise.resolve();
  }
}

export function crearEnviadorCorreo(config: {
  EMAIL_TRANSPORTE: TransporteCorreo;
  RESEND_API_KEY: string;
  EMAIL_FROM: string;
}): EnviadorCorreo {
  if (config.EMAIL_TRANSPORTE === 'memoria') {
    return new MemoriaEnviadorCorreo();
  }
  return new ResendEnviadorCorreo(new Resend(config.RESEND_API_KEY) as unknown as ClienteResend, config.EMAIL_FROM);
}
