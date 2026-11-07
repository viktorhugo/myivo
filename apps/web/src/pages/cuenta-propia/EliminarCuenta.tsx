import { useState, type FormEvent } from 'react';
import { authClient } from '../../services/auth-client';
import { solicitarEliminacionCuenta } from '../../services/cuenta';
import { obtenerIcono } from '../../theme/iconos';
import MarcasEsquina from '../../theme/MarcasEsquina';
import type { TemaResuelto } from '../../theme/useTheme';

export function EliminarCuenta({ tema, correoCuenta }: { tema: TemaResuelto; correoCuenta: string | undefined }) {
  // specs/008-borrado-cuenta (US1): FR-002 exige confirmación deliberada —
  // repetir el correo de la cuenta, no un solo toque/clic.
  const [confirmando, setConfirmando] = useState(false);
  const [correoConfirmacion, setCorreoConfirmacion] = useState('');
  const [eliminando, setEliminando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const IconoEliminar = obtenerIcono('eliminar', tema);
  const grosorTrazo = tema === 'nocturne' ? 1.7 : 1.5;

  /** Tras confirmar, la sesión ya quedó revocada en el servidor — signOut() converge el estado local y manda a Login. */
  async function manejarEliminar(event: FormEvent) {
    event.preventDefault();
    setEliminando(true);
    setError(null);
    try {
      await solicitarEliminacionCuenta(correoConfirmacion);
      await authClient.signOut();
    } catch (err) {
      // apiJson already maps the server error to a user-facing message (services/api.ts).
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la cuenta');
      setEliminando(false);
    }
  }

  return (
    <section className="card" style={{ padding: '14px 16px', marginTop: 16 }}>
      <MarcasEsquina />
      <p className="kicker" style={{ margin: 0, color: 'var(--color-estado-fallida-fg)' }}>
        Eliminar mi cuenta
      </p>
      {!confirmando ? (
        <>
          <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--color-fila-etiqueta)', textWrap: 'pretty' }}>
            Tenés 30 días para revertirlo volviendo a entrar. Pasado ese plazo, tus facturas y archivos se
            destruyen de forma permanente.
          </p>
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            className="menu-contextual-item peligro"
            style={{ marginTop: 10, padding: '8px 0' }}
          >
            <IconoEliminar size={15} strokeWidth={grosorTrazo} />
            Eliminar mi cuenta
          </button>
        </>
      ) : (
        <form onSubmit={manejarEliminar} style={{ marginTop: 8 }}>
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--color-fila-etiqueta)', textWrap: 'pretty' }}>
            Escribí <strong>{correoCuenta}</strong> para confirmar. Tu cuenta queda inaccesible de inmediato;
            tenés 30 días para revertirlo volviendo a entrar.
          </p>
          <input
            type="email"
            value={correoConfirmacion}
            onChange={(e) => setCorreoConfirmacion(e.target.value)}
            placeholder={correoCuenta ?? ''}
            disabled={eliminando}
            className="campo-texto"
            aria-label="Correo de confirmación"
          />
          {error && (
            <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
              {error}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button
              type="submit"
              disabled={eliminando || correoConfirmacion !== correoCuenta}
              style={{
                flex: 1,
                padding: 8,
                fontSize: 12,
                fontFamily: 'var(--font-body)',
                fontWeight: tema === 'nocturne' ? 500 : 600,
                background: tema === 'nocturne' ? 'transparent' : 'var(--color-estado-fallida)',
                color: tema === 'nocturne' ? 'var(--color-estado-fallida-fg)' : 'var(--color-bg)',
                border: tema === 'nocturne' ? '1px solid var(--color-estado-fallida-fg)' : 'none',
                borderRadius: tema === 'nocturne' ? 6 : 0,
                cursor: 'pointer',
              }}
            >
              {eliminando ? 'Eliminando…' : 'Sí, eliminar mi cuenta'}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmando(false);
                setCorreoConfirmacion('');
                setError(null);
              }}
              disabled={eliminando}
              className="btn-secondary"
              style={{ flex: 1, padding: 8, fontSize: 12, borderRadius: tema === 'nocturne' ? 6 : 0 }}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
