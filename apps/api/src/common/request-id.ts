import { randomUUID } from 'node:crypto';

/** Restricted charset so a client-supplied id can never inject content into a JSON log line. */
const PATRON_ID_VALIDO = /^[A-Za-z0-9._-]{1,128}$/;

export const CABECERA_ID_SOLICITUD = 'x-request-id';

export function idDeSolicitud(cabecera: unknown): string {
  return typeof cabecera === 'string' && PATRON_ID_VALIDO.test(cabecera) ? cabecera : randomUUID();
}
