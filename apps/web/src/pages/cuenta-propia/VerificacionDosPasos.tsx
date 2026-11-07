import { useState, type FormEvent } from 'react';
import QRCode from 'react-qr-code';
import { authClient } from '../../services/auth-client';
import { mensajeDeErrorApi } from '../../services/errores';
import CampoContraseña from '../../theme/CampoContraseña';
import MarcasEsquina from '../../theme/MarcasEsquina';
import type { TemaResuelto } from '../../theme/useTheme';

export function VerificacionDosPasos({ tema, activa }: { tema: TemaResuelto; activa: boolean }) {
  // Flujo de activación: contraseña → QR + códigos de respaldo → código de verificación.
  // Mientras no se confirme el código, el servidor NO marca twoFactorEnabled (better-auth, two-factor/index.mjs).
  const [contraseñaActivar, setContraseñaActivar] = useState('');
  const [confirmandoActivacion, setConfirmandoActivacion] = useState(false);
  const [totpURI, setTotpURI] = useState<string | null>(null);
  const [codigosRespaldo, setCodigosRespaldo] = useState<string[] | null>(null);
  const [codigoVerificacion, setCodigoVerificacion] = useState('');
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [mostrandoDesactivar, setMostrandoDesactivar] = useState(false);
  const [contraseñaDesactivar, setContraseñaDesactivar] = useState('');

  async function manejarActivar(event: FormEvent) {
    event.preventDefault();
    setProcesando(true);
    setError(null);
    const { data, error: errorActivar } = await authClient.twoFactor.enable({ password: contraseñaActivar });
    if (errorActivar) {
      setError(mensajeDeErrorApi(errorActivar, 'No se pudo activar la verificación en dos pasos'));
    } else {
      setTotpURI(data.totpURI);
      setCodigosRespaldo(data.backupCodes);
      setConfirmandoActivacion(true);
      setContraseñaActivar('');
    }
    setProcesando(false);
  }

  async function manejarConfirmarCodigo(event: FormEvent) {
    event.preventDefault();
    setProcesando(true);
    setError(null);
    const { error: errorCodigo } = await authClient.twoFactor.verifyTotp({ code: codigoVerificacion });
    if (errorCodigo) {
      setError(mensajeDeErrorApi(errorCodigo, 'Código inválido'));
    } else {
      setConfirmandoActivacion(false);
      setTotpURI(null);
      setCodigosRespaldo(null);
      setCodigoVerificacion('');
    }
    setProcesando(false);
  }

  async function manejarDesactivar(event: FormEvent) {
    event.preventDefault();
    setProcesando(true);
    setError(null);
    const { error: errorDesactivar } = await authClient.twoFactor.disable({ password: contraseñaDesactivar });
    if (errorDesactivar) {
      setError(mensajeDeErrorApi(errorDesactivar, 'No se pudo desactivar la verificación en dos pasos'));
    } else {
      setMostrandoDesactivar(false);
      setContraseñaDesactivar('');
    }
    setProcesando(false);
  }

  return (
    <section className="card" style={{ padding: '14px 16px', marginTop: 16 }}>
      <MarcasEsquina />
      <p className="kicker" style={{ margin: 0, color: 'var(--color-acento-kicker)' }}>
        Verificación en dos pasos
      </p>

      {confirmandoActivacion && totpURI && codigosRespaldo ? (
        <>
          <p style={{ margin: '0 0 8px', fontSize: 12 }}>Escanea este código con tu app autenticadora:</p>
          <div style={{ background: '#fff', padding: 12, display: 'inline-block', borderRadius: 4 }}>
            <QRCode value={totpURI} size={160} />
          </div>
          <p style={{ margin: '12px 0 4px', fontSize: 12 }}>
            Guarda estos códigos de respaldo en un lugar seguro — cada uno sirve una sola vez si pierdes
            acceso a tu app autenticadora, y no se vuelven a mostrar:
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 4,
              fontFamily: 'monospace',
              fontSize: 13,
              border: '1px solid var(--color-border)',
              padding: 10,
              borderRadius: 4,
            }}
          >
            {codigosRespaldo.map((codigo) => (
              <span key={codigo}>{codigo}</span>
            ))}
          </div>

          <form onSubmit={manejarConfirmarCodigo} style={{ marginTop: 12 }}>
            <label htmlFor="codigo-verificacion-2fa" style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)' }}>
              Código de 6 dígitos de tu app autenticadora
            </label>
            <input
              id="codigo-verificacion-2fa"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={codigoVerificacion}
              onChange={(e) => setCodigoVerificacion(e.target.value)}
              required
              // fontSize 16 explícito: sin esto hereda el tamaño ambiente,
              // que puede quedar por debajo de 16px y disparar el zoom
              // automático de WebKit al enfocar — mismo criterio que
              // .campo-texto en tokens.css.
              style={{
                display: 'block',
                width: '100%',
                boxSizing: 'border-box',
                marginTop: 4,
                fontFamily: 'var(--font-body)',
                fontSize: 16,
              }}
            />
            {error && (
              <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
                {error}
              </p>
            )}
            <button
              type="submit"
              className="btn-primary"
              disabled={procesando}
              style={{ display: 'block', marginTop: 12, padding: '8px 14px' }}
            >
              {procesando ? 'Confirmando…' : 'Confirmar y activar'}
            </button>
          </form>
        </>
      ) : activa ? (
        <>
          <p style={{ margin: '6px 0 0', fontSize: 13 }}>Activa.</p>
          {mostrandoDesactivar ? (
            <form onSubmit={manejarDesactivar} style={{ marginTop: 10 }}>
              <CampoContraseña
                tema={tema}
                etiqueta="Confirma tu contraseña para desactivarla"
                valor={contraseñaDesactivar}
                onCambiar={setContraseñaDesactivar}
                autoComplete="current-password"
              />
              {error && (
                <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={procesando}
                className="btn-secondary"
                style={{ display: 'block', marginTop: 10, padding: '9px 18px' }}
              >
                {procesando ? 'Desactivando…' : 'Desactivar'}
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMostrandoDesactivar(true);
                setError(null);
              }}
              className="btn-secondary"
              style={{ display: 'block', marginTop: 10, padding: '9px 18px' }}
            >
              Desactivar
            </button>
          )}
        </>
      ) : (
        <>
          <p style={{ margin: '6px 0 0', fontSize: 13 }}>Desactivada.</p>
          <form onSubmit={manejarActivar} style={{ marginTop: 10 }}>
            <CampoContraseña
              tema={tema}
              etiqueta="Tu contraseña"
              valor={contraseñaActivar}
              onCambiar={setContraseñaActivar}
              autoComplete="current-password"
            />
            {error && (
              <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={procesando}
              className="btn-secondary"
              style={{ display: 'block', marginTop: 10, padding: '9px 18px' }}
            >
              {procesando ? 'Activando…' : 'Activar'}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
