import { useEffect, useState, type FormEvent } from 'react';
import { authClient } from '../services/auth-client';
import { mensajeDeErrorApi } from '../services/errores';
import CampoContraseña from '../theme/CampoContraseña';
import MarcasEsquina from '../theme/MarcasEsquina';
import { obtenerIcono } from '../theme/iconos';
import type { TemaResuelto } from '../theme/useTheme';
import { etiquetaReenvio, segundosRestantes } from './login/cooldownReenvio';

type Modo = 'iniciar-sesion' | 'crear-cuenta' | 'verifica-tu-correo' | 'verificar-2fa';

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

  // Reenvío del correo de verificación: sin esto, un correo que cayó en spam
  // deja al usuario sin ninguna salida en esta pantalla.
  const [ultimoReenvio, setUltimoReenvio] = useState<number | null>(null);
  const [reenviado, setReenviado] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());
  const restantesReenvio = segundosRestantes(ultimoReenvio, ahora);
  const esperandoReenvio = restantesReenvio > 0;

  // El reloj solo corre mientras hay espera: al llegar a cero, `esperandoReenvio`
  // cambia y la limpieza del efecto corta el intervalo.
  // Cada 250 ms y no cada segundo porque con un tick de 1 s la deriva hace que
  // la cuenta regresiva se salte números.
  useEffect(() => {
    if (!esperandoReenvio) return;
    const id = window.setInterval(() => setAhora(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [esperandoReenvio]);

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
        setError(mensajeDeErrorApi(errorSesion, 'No se pudo iniciar sesión'));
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
        setError(mensajeDeErrorApi(errorRegistro, 'No se pudo crear la cuenta'));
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
      setError(mensajeDeErrorApi(errorPasskey, 'No se pudo iniciar sesión con el passkey'));
    }
  }

  async function manejarReenviarVerificacion() {
    setEnviando(true);
    setError(null);
    setReenviado(false);
    // Sin `callbackURL` a propósito: `signUp.email` tampoco lo manda, así que
    // el enlace reenviado lleva exactamente al mismo lugar que el original.
    const { error: errorReenvio } = await authClient.sendVerificationEmail({ email: correo });
    if (errorReenvio) {
      setError(mensajeDeErrorApi(errorReenvio, 'No se pudo reenviar el correo'));
    } else {
      // La espera arranca solo si el servidor aceptó el envío: si falló, no
      // tiene sentido bloquear el único botón que puede destrabar al usuario.
      setUltimoReenvio(Date.now());
      setAhora(Date.now());
      setReenviado(true);
    }
    setEnviando(false);
  }

  async function manejarVerificar2FA(event: FormEvent) {
    event.preventDefault();
    setEnviando(true);
    setError(null);
    const { error: error2FA } = usarCodigoRespaldo
      ? await authClient.twoFactor.verifyBackupCode({ code: codigo2FA })
      : await authClient.twoFactor.verifyTotp({ code: codigo2FA });
    if (error2FA) {
      setError(mensajeDeErrorApi(error2FA, 'Código inválido'));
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
              {error && <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>{error}</p>}
              {reenviado && !error && (
                <p role="status" style={{ margin: 0, fontSize: 12, color: 'var(--color-text-label)', textWrap: 'pretty' }}>
                  Listo, te lo enviamos de nuevo. Revisá también la carpeta de spam.
                </p>
              )}
              <button
                type="button"
                className="btn-primary"
                style={{ padding: 10 }}
                onClick={() => {
                  setError(null);
                  setReenviado(false);
                  setModo('iniciar-sesion');
                }}
              >
                Ya verifiqué, ingresar
              </button>
              <button
                type="button"
                onClick={manejarReenviarVerificacion}
                disabled={enviando || esperandoReenvio}
                // El texto lleva la cuenta regresiva: un botón gris sin
                // explicación se lee como un botón roto, no como una espera.
                style={{
                  ...estiloBotonProveedor,
                  cursor: enviando || esperandoReenvio ? 'default' : 'pointer',
                  // El borde y el texto propios del botón no cambian solos al
                  // deshabilitarse (los estilos son inline, no de `.btn-*`).
                  opacity: enviando || esperandoReenvio ? 0.55 : 1,
                }}
              >
                {enviando ? 'Reenviando…' : etiquetaReenvio(restantesReenvio)}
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
