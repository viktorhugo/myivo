import { REGLAS_RATE_LIMIT_AUTH, asuntoCorreoEventoSeguridad } from './auth';

describe('asuntoCorreoEventoSeguridad (política de notificaciones, Fase 0 ítem 4)', () => {
  it.each([
    ['/two-factor/enable', 'Verificación en dos pasos activada — Cufeo'],
    ['/two-factor/disable', 'Verificación en dos pasos desactivada — Cufeo'],
    ['/change-password', 'Tu contraseña fue cambiada — Cufeo'],
    ['/passkey/verify-registration', 'Se agregó un passkey a tu cuenta — Cufeo'],
    ['/passkey/delete-passkey', 'Se eliminó un passkey de tu cuenta — Cufeo'],
  ])('mapea %s a su asunto de correo', (ruta, asuntoEsperado) => {
    expect(asuntoCorreoEventoSeguridad(ruta)).toBe(asuntoEsperado);
  });

  it.each([
    '/passkey/generate-register-options',
    '/passkey/list-user-passkeys',
    '/sign-in/email',
    '/two-factor/verify-totp',
    '/cuenta/eliminacion',
  ])('no manda correo para %s (no es un evento de la política)', (ruta) => {
    expect(asuntoCorreoEventoSeguridad(ruta)).toBeNull();
  });
});

describe('REGLAS_RATE_LIMIT_AUTH', () => {
  it.each(['/sign-in/email', '/sign-up/email', '/send-verification-email', '/two-factor/verify-*', '/change-password'])(
    'limits %s',
    (ruta) => {
      expect(REGLAS_RATE_LIMIT_AUTH).toHaveProperty([ruta]);
    },
  );

  it('allows one verification email per minute', () => {
    expect(REGLAS_RATE_LIMIT_AUTH['/send-verification-email']).toEqual({ window: 60, max: 1 });
  });
});
