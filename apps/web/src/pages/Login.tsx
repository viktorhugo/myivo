import { useEffect, useState, type FormEvent } from 'react';
import { authClient } from '../services/auth-client';
import CampoContraseña from '../theme/CampoContraseña';
import MarcasEsquina from '../theme/MarcasEsquina';
import { obtenerIcono } from '../theme/iconos';
import type { TemaResuelto } from '../theme/useTheme';

type Modo = 'iniciar-sesion' | 'crear-cuenta' | 'verifica-tu-correo' | 'verificar-2fa';

/**
 * Better Auth siempre manda `{ message, code }` en el cuerpo del error
 * (confirmado contra la API real: `curl .../auth/sign-in/email` con
 * credenciales inválidas devuelve exactamente
 * `{"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}`)
 * — antes esta pantalla mostraba siempre el mismo texto genérico sin importar
 * la causa real. `code` es más confiable que `message` para distinguir casos
 * (no depende del idioma ni de que el texto en inglés no cambie entre versiones).
 *
 * `status >= 500`: CapacitorHttp puede devolver HTML de un proxy roto (502 de
 * un túnel, por ejemplo) en vez de JSON de Better Auth — mostrar ese `message`
 * tal cual sería mostrarle HTML crudo a alguien.
 */
export function mensajeDeErrorAuth(
  error: { code?: string | undefined; message?: string | undefined; status?: number | undefined } | null | undefined,
  mensajePorDefecto: string,
): string {
  if (!error) {
    return mensajePorDefecto;
  }
  if (error.status === 429) {
    return 'Demasiados intentos — esperá unos minutos antes de volver a intentar.';
  }
  if (error.status !== undefined && error.status >= 500) {
    return 'No se pudo conectar con el servidor — probá de nuevo en un momento.';
  }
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
      // Código que no mapeamos todavía — mostrar el mensaje real (en inglés,
      // tal como lo manda Better Auth) sigue siendo más útil que el genérico.
      return error.message || mensajePorDefecto;
  }
}

const estiloEnlace = {
  background: 'transparent',
  border: 'none',
  color: 'var(--color-accent-fg-tint)',
  fontSize: 13,
  cursor: 'pointer',
  textDecoration: 'underline',
  textUnderlineOffset: 3,
  padding: 2,
} as const;

const estiloBotonProveedor = {
  border: '1px solid var(--color-border)',
  background: 'transparent',
  color: 'var(--color-text)',
  fontFamily: 'var(--font-body)',
  fontSize: 13,
  fontWeight: 500,
  padding: 9,
  borderRadius: 'var(--radius-button)',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 10,
} as const;

/**
 * Registro abierto + verificación de correo (FR-001/FR-002) — quien inicia sesión con éxito lo
 * detecta authClient.useSession() en App.tsx, reactivamente, sin callback.
 *
 * Sin selector de tema acá a propósito: el tema ya se resuelve por prefers-color-scheme en el
 * bootstrap de index.html antes de que React monte, así que forzarlo manualmente antes de
 * loguearse es un caso borde que no justifica una distracción en la pantalla de acceso. Una vez
 * adentro, el selector vive en la barra de chrome de App.tsx.
 */
export default function Login({ tema }: { tema: TemaResuelto }) {
  const [modo, setModo] = useState<Modo>('iniciar-sesion');
  const [correo, setCorreo] = useState('');
  const [contraseña, setContraseña] = useState('');
  const [confirmarContraseña, setConfirmarContraseña] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [codigo2FA, setCodigo2FA] = useState('');
  const [usarCodigoRespaldo, setUsarCodigoRespaldo] = useState(false);

  // Disparado por auth-client.ts (onTwoFactorRedirect) cuando email/contraseña
  // o passkey son válidos pero la cuenta tiene 2FA activa — sin esto, Better
  // Auth deja la sesión a medias sin ninguna forma de completarla desde aquí.
  useEffect(() => {
    function manejarRequiereTotp() {
      setError(null);
      setModo('verificar-2fa');
    }
    window.addEventListener('cufeo:requiere-totp', manejarRequiereTotp);
    return () => window.removeEventListener('cufeo:requiere-totp', manejarRequiereTotp);
  }, []);

  async function manejarSubmit(event: FormEvent) {
    event.preventDefault();
    setEnviando(true);
    setError(null);

    if (modo === 'iniciar-sesion') {
      const { error: errorSesion } = await authClient.signIn.email({ email: correo, password: contraseña });
      if (errorSesion) {
        setError(mensajeDeErrorAuth(errorSesion, 'No se pudo iniciar sesión'));
      }
    } else if (contraseña !== confirmarContraseña) {
      setError('Las contraseñas no coinciden');
      setEnviando(false);
      return;
    } else {
      // name es obligatorio para Better Auth pero esta app no lo muestra en
      // ninguna pantalla — un valor derivado del correo evita pedir un campo
      // que el registro (spec.md US1) nunca pidió.
      const { error: errorRegistro } = await authClient.signUp.email({
        email: correo,
        password: contraseña,
        name: correo.split('@')[0] ?? correo,
      });
      if (errorRegistro) {
        setError(mensajeDeErrorAuth(errorRegistro, 'No se pudo crear la cuenta'));
      } else {
        setModo('verifica-tu-correo');
      }
    }

    setEnviando(false);
  }

  async function manejarPasskey() {
    setError(null);
    const { error: errorPasskey } = await authClient.signIn.passkey();
    if (errorPasskey) {
      setError(errorPasskey.message ?? 'No se pudo iniciar sesión con el passkey');
    }
  }

  async function manejarVerificar2FA(event: FormEvent) {
    event.preventDefault();
    setEnviando(true);
    setError(null);
    const { error: error2FA } = usarCodigoRespaldo
      ? await authClient.twoFactor.verifyBackupCode({ code: codigo2FA })
      : await authClient.twoFactor.verifyTotp({ code: codigo2FA });
    if (error2FA) {
      setError(error2FA.message ?? 'Código inválido');
    }
    setEnviando(false);
  }

  const IconoHuella = obtenerIcono('huella', tema);
  // Tamaños del título — más grandes/versalitas en Industry (Barlow Condensed),
  // más compactos en Nocturne (Inter), y un escalón menos en los pasos
  // "Verifica tu correo"/"Verificación en dos pasos" que en el formulario.
  const tituloFormulario = tema === 'nocturne' ? 22 : 24;
  const tituloSecundario = tema === 'nocturne' ? 20 : 22;
  const letterSpacingTitulo = tema === 'nocturne' ? '-0.015em' : '0.02em';
  // Tarjeta "flotante" en Nocturne (anillo + sombra) — en Industry el borde de
  // `.card` ya es suficiente, coherente con el resto de la app.
  const sombraTarjeta = tema === 'nocturne' ? '0 0 0 1px #3f424d, 0 6px 18px rgba(0, 0, 0, 0.55)' : undefined;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', fontFamily: 'var(--font-body)' }}>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <div className="card" style={{ width: 280, padding: 24, display: 'flex', flexDirection: 'column', gap: 12, boxShadow: sombraTarjeta }}>
          <MarcasEsquina />

          {modo === 'verificar-2fa' ? (
            <form onSubmit={manejarVerificar2FA} style={{ display: 'contents' }}>
              <h1 className="heading" style={{ margin: 0, fontSize: tituloSecundario, letterSpacing: letterSpacingTitulo }}>
                Verificación en dos pasos
              </h1>
              <div>
                <label htmlFor="codigo-2fa" style={{ display: 'block', fontSize: 12, color: 'var(--color-text-label)', marginBottom: 5 }}>
                  {usarCodigoRespaldo ? 'Código de respaldo' : 'Código de tu app autenticadora'}
                </label>
                <input
                  id="codigo-2fa"
                  type="text"
                  inputMode={usarCodigoRespaldo ? 'text' : 'numeric'}
                  autoComplete="one-time-code"
                  value={codigo2FA}
                  onChange={(e) => setCodigo2FA(e.target.value)}
                  autoFocus
                  required
                  className="campo-texto"
                />
              </div>
              {error && <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>{error}</p>}
              <button type="submit" className="btn-primary" disabled={enviando} style={{ padding: 10 }}>
                {enviando ? 'Verificando…' : 'Verificar'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setCodigo2FA('');
                  setUsarCodigoRespaldo((v) => !v);
                }}
                style={estiloEnlace}
              >
                {usarCodigoRespaldo ? 'Usar el código de la app autenticadora' : 'Perdí acceso — usar un código de respaldo'}
              </button>
              <button
                type="button"
                onClick={() => setModo('iniciar-sesion')}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--color-text-muted-2)',
                  fontSize: 10,
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  padding: '6px 0 0',
                  alignSelf: 'flex-start',
                }}
              >
                ← volver al formulario
              </button>
            </form>
          ) : modo === 'verifica-tu-correo' ? (
            <>
              <h1 className="heading" style={{ margin: 0, fontSize: tituloSecundario, letterSpacing: letterSpacingTitulo }}>
                Verifica tu correo
              </h1>
              <p style={{ margin: 0, fontSize: tema === 'nocturne' ? 13.5 : 14, color: 'var(--color-text-label)', textWrap: 'pretty' }}>
                Te enviamos un enlace a <strong>{correo}</strong>. Ábrelo para activar tu cuenta — después podrás
                iniciar sesión desde aquí.
              </p>
              <button type="button" className="btn-primary" style={{ padding: 10 }} onClick={() => setModo('iniciar-sesion')}>
                Ya verifiqué, ingresar
              </button>
            </>
          ) : (
            <form onSubmit={manejarSubmit} style={{ display: 'contents' }}>
              <h1 className="heading" style={{ margin: 0, fontSize: tituloFormulario, letterSpacing: letterSpacingTitulo }}>
                Cufeo
              </h1>
              <div>
                <label htmlFor="correo" style={{ display: 'block', fontSize: 12, color: 'var(--color-text-label)', marginBottom: 5 }}>
                  Correo
                </label>
                <input
                  id="correo"
                  type="email"
                  value={correo}
                  onChange={(e) => setCorreo(e.target.value)}
                  autoComplete="email"
                  // Sin esto, el teclado de iOS mayusculiza la primera letra
                  // del correo — Better Auth compara el email tal cual, así
                  // que eso solo (sin que se note al escribir) ya alcanza
                  // para un "Invalid email or password" con una cuenta real.
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  placeholder="tú@correo.com"
                  className="campo-texto"
                />
              </div>
              <CampoContraseña
                tema={tema}
                etiqueta="Contraseña"
                valor={contraseña}
                onCambiar={setContraseña}
                autoComplete={modo === 'iniciar-sesion' ? 'current-password' : 'new-password'}
                {...(modo === 'crear-cuenta' ? { minLength: 8 } : {})}
              />
              {modo === 'crear-cuenta' && (
                <CampoContraseña
                  tema={tema}
                  etiqueta="Confirmar contraseña"
                  valor={confirmarContraseña}
                  onCambiar={setConfirmarContraseña}
                  autoComplete="new-password"
                  minLength={8}
                />
              )}
              {error && <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>{error}</p>}
              <button type="submit" className="btn-primary" disabled={enviando} style={{ padding: 10 }}>
                {enviando
                  ? modo === 'iniciar-sesion'
                    ? 'Ingresando…'
                    : 'Creando cuenta…'
                  : modo === 'iniciar-sesion'
                    ? 'Ingresar'
                    : 'Crear cuenta'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setCorreo('');
                  setContraseña('');
                  setConfirmarContraseña('');
                  setModo(modo === 'iniciar-sesion' ? 'crear-cuenta' : 'iniciar-sesion');
                }}
                style={estiloEnlace}
              >
                {modo === 'iniciar-sesion' ? '¿No tienes cuenta? Crear una' : '¿Ya tienes cuenta? Ingresar'}
              </button>

              {modo === 'iniciar-sesion' && (
                <button type="button" onClick={manejarPasskey} style={estiloBotonProveedor}>
                  <IconoHuella size={16} strokeWidth={tema === 'nocturne' ? 1.7 : 1.5} />
                  Ingresar con passkey
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
