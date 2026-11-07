import { useState, type FormEvent } from 'react';
import { authClient } from '../../services/auth-client';
import { mensajeDeErrorApi } from '../../services/errores';
import { obtenerIcono } from '../../theme/iconos';
import MarcasEsquina from '../../theme/MarcasEsquina';
import type { TemaResuelto } from '../../theme/useTheme';
import { botonIcono } from './estilos';

export function Passkeys({ tema }: { tema: TemaResuelto }) {
  const { data: passkeys, isPending: cargando } = authClient.useListPasskeys();
  const [nombreNueva, setNombreNueva] = useState('');
  const [agregando, setAgregando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [eliminandoId, setEliminandoId] = useState<string | null>(null);

  const IconoEliminar = obtenerIcono('eliminar', tema);
  const grosorTrazo = tema === 'nocturne' ? 1.7 : 1.5;

  async function manejarAgregar(event: FormEvent) {
    event.preventDefault();
    setAgregando(true);
    setError(null);
    const { error: errorAgregar } = await authClient.passkey.addPasskey(nombreNueva ? { name: nombreNueva } : {});
    if (errorAgregar) {
      setError(mensajeDeErrorApi(errorAgregar, 'No se pudo agregar el passkey'));
    } else {
      setNombreNueva('');
    }
    setAgregando(false);
  }

  async function manejarEliminar(id: string) {
    setEliminandoId(id);
    setError(null);
    const { error: errorEliminar } = await authClient.passkey.deletePasskey({ id });
    if (errorEliminar) {
      setError(mensajeDeErrorApi(errorEliminar, 'No se pudo eliminar el passkey'));
    }
    setEliminandoId(null);
  }

  return (
    <section className="card" style={{ padding: '14px 16px', marginTop: 16 }}>
      <MarcasEsquina />
      <p className="kicker" style={{ margin: 0, color: 'var(--color-acento-kicker)' }}>
        Passkeys
      </p>
      <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--color-fila-etiqueta)', textWrap: 'pretty' }}>
        Ingresa sin contraseña usando tu huella, rostro o llave de seguridad.
      </p>

      {cargando ? (
        <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>Cargando…</p>
      ) : passkeys && passkeys.length > 0 ? (
        <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
          {passkeys.map((passkey) => (
            <li
              key={passkey.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 0',
                borderTop: tema === 'industry' ? '1px solid rgba(29, 31, 32, 0.1)' : undefined,
                background:
                  tema === 'nocturne'
                    ? 'linear-gradient(to right, transparent, rgba(233, 233, 237, 0.09) 12px, rgba(233, 233, 237, 0.09) calc(100% - 12px), transparent) no-repeat top / 100% 1px'
                    : undefined,
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 500 }}>{passkey.name || 'Passkey sin nombre'}</span>
              <button
                type="button"
                onClick={() => manejarEliminar(passkey.id)}
                disabled={eliminandoId === passkey.id}
                aria-label={`Eliminar ${passkey.name || 'passkey sin nombre'}`}
                style={{ ...botonIcono, color: 'var(--color-estado-fallida-fg)' }}
              >
                <IconoEliminar size={15} strokeWidth={grosorTrazo} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>
          Todavía no tienes passkeys registrados.
        </p>
      )}

      <form onSubmit={manejarAgregar} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input
          aria-label="Nombre del passkey (opcional)"
          type="text"
          value={nombreNueva}
          onChange={(e) => setNombreNueva(e.target.value)}
          placeholder="Nombre (opcional)"
          className="campo-texto"
          style={{ flex: 1 }}
        />
        <button
          type="submit"
          className="btn-primary"
          disabled={agregando}
          style={{ padding: '0 14px', fontFamily: 'var(--font-body)', fontSize: 12, letterSpacing: 'normal' }}
        >
          {agregando ? 'Agregando…' : 'Agregar'}
        </button>
      </form>
      {error && (
        <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
          {error}
        </p>
      )}
    </section>
  );
}
