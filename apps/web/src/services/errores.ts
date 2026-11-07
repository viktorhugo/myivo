/** Error-body shape shared by Better Auth (`{ message, code }`) and Nest (`{ message: string | string[] }`). */
export interface DetalleErrorApi {
  code?: string | undefined;
  message?: string | string[] | undefined;
  status?: number | undefined;
}

const MENSAJE_SIN_CONEXION = 'No se pudo conectar con el servidor — probá de nuevo en un momento.';

/**
 * Maps an API error to a user-facing Spanish message. `code` is preferred
 * over `message` because it does not depend on the server's language or
 * wording. `status >= 500` never surfaces `message`: a broken proxy/tunnel
 * answers with an HTML page, not JSON.
 */
export function mensajeDeErrorApi(error: DetalleErrorApi | null | undefined, mensajePorDefecto: string): string {
  if (!error) {
    return mensajePorDefecto;
  }
  if (error.status === 429) {
    return 'Demasiados intentos — esperá unos minutos antes de volver a intentar.';
  }
  if (error.status !== undefined && error.status >= 500) {
    return MENSAJE_SIN_CONEXION;
  }
  // Codes first: a wrong password on sign-in is also a 401 and must not read as "session expired".
  switch (error.code) {
    case 'INVALID_EMAIL_OR_PASSWORD':
      return 'El correo o la contraseña no coinciden.';
    case 'EMAIL_NOT_VERIFIED':
      return 'Todavía no verificaste tu correo — revisá tu bandeja de entrada (y la carpeta de spam).';
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      return 'Ya existe una cuenta con ese correo.';
    case 'INVALID_EMAIL':
      return 'Ese correo no es válido.';
    case 'PASSWORD_TOO_SHORT':
      return 'La contraseña es muy corta.';
    default:
      break;
  }
  if (error.status === 401) {
    return 'Tu sesión expiró — volvé a iniciar sesión.';
  }
  const mensaje = Array.isArray(error.message) ? error.message.join(', ') : error.message;
  return mensaje || mensajePorDefecto;
}

/** Network failure (fetch rejected: offline, DNS, TLS) — distinct from an HTTP error status. */
export function mensajeDeFalloDeRed(): string {
  return MENSAJE_SIN_CONEXION;
}
