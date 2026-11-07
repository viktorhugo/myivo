import { describe, expect, it } from 'vitest';
import { mensajeDeErrorApi, mensajeDeFalloDeRed } from './errores';

describe('mensajeDeErrorApi', () => {
  it('returns the default message when there is no error', () => {
    expect(mensajeDeErrorApi(null, 'default')).toBe('default');
    expect(mensajeDeErrorApi(undefined, 'default')).toBe('default');
  });

  it('maps a 429 to a rate-limit message regardless of code', () => {
    expect(mensajeDeErrorApi({ status: 429 }, 'default')).toBe(
      'Demasiados intentos — esperá unos minutos antes de volver a intentar.',
    );
  });

  it('maps any 5xx to the connection-failure message, ignoring the raw body', () => {
    expect(mensajeDeErrorApi({ status: 502, message: '<html>Bad Gateway</html>' }, 'default')).toBe(
      'No se pudo conectar con el servidor — probá de nuevo en un momento.',
    );
  });

  it('maps known Better Auth codes to specific Spanish messages', () => {
    expect(mensajeDeErrorApi({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' }, 'default')).toBe(
      'El correo o la contraseña no coinciden.',
    );
    expect(mensajeDeErrorApi({ status: 401, code: 'INVALID_CODE' }, 'default')).toBe(
      'El código no es correcto — revisalo y probá de nuevo.',
    );
  });

  it('treats a code-less 401 as an expired session (the API guard, not Better Auth)', () => {
    expect(mensajeDeErrorApi({ status: 401 }, 'default')).toBe('Tu sesión expiró — volvé a iniciar sesión.');
  });

  it('does not read a Better Auth 401 with an unmapped code as an expired session', () => {
    expect(mensajeDeErrorApi({ status: 401, code: 'SOME_FUTURE_CODE', message: 'future reason' }, 'default')).toBe(
      'future reason',
    );
  });

  it('falls back to the raw message when the code is unmapped', () => {
    expect(mensajeDeErrorApi({ status: 400, message: 'Validation failed' }, 'default')).toBe('Validation failed');
  });

  it('joins a Nest validation array into one string', () => {
    expect(mensajeDeErrorApi({ status: 400, message: ['campo A', 'campo B'] }, 'default')).toBe('campo A, campo B');
  });

  it('falls back to the default when nothing usable is present', () => {
    expect(mensajeDeErrorApi({ status: 400 }, 'default')).toBe('default');
  });
});

describe('mensajeDeFalloDeRed', () => {
  it('returns the same connection-failure message as a 5xx', () => {
    expect(mensajeDeFalloDeRed()).toBe('No se pudo conectar con el servidor — probá de nuevo en un momento.');
  });
});
