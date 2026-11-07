import { useState } from 'react';
import { obtenerIcono } from '../../theme/iconos';
import MarcasEsquina from '../../theme/MarcasEsquina';
import type { TemaResuelto } from '../../theme/useTheme';

/**
 * Menú "···" con las acciones disponibles — reprocesar (solo si el estado lo
 * permite) y eliminar, con confirmación explícita antes de esta última
 * (spec.md US2, Acceptance Scenario 3) — sin esto sería demasiado fácil
 * perder de vista una factura por error. Reprocesar no necesita esa misma
 * confirmación: es una acción reversible, no destructiva.
 */
export function MenuAcciones({
  tema,
  onReprocesar,
  reprocesando,
  mostrarReprocesar,
  onEliminar,
  eliminando,
}: {
  tema: TemaResuelto;
  onReprocesar: () => void;
  reprocesando: boolean;
  mostrarReprocesar: boolean;
  onEliminar: () => void;
  eliminando: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const IconoMenu = obtenerIcono('menu', tema);
  const IconoReprocesar = obtenerIcono('reprocesar', tema);
  const IconoEliminar = obtenerIcono('eliminar', tema);

  function cerrar() {
    setAbierto(false);
    setConfirmando(false);
  }

  return (
    <>
      <button
        type="button"
        className="boton-icono"
        aria-label="Más acciones"
        aria-expanded={abierto}
        onClick={() => (abierto ? cerrar() : setAbierto(true))}
        style={{ flex: 'none' }}
      >
        <IconoMenu size={18} />
      </button>
      {abierto && (
        <>
          {/* Cierra al tocar fuera — el menú se ancla al <header> (position:relative), no a este botón. */}
          <div className="menu-contextual-backdrop" onClick={cerrar} />
          <div className="card menu-contextual">
            <MarcasEsquina />
            {!confirmando ? (
              <>
                {mostrarReprocesar && (
                  <button
                    type="button"
                    onClick={() => {
                      cerrar();
                      onReprocesar();
                    }}
                    disabled={reprocesando}
                    className="menu-contextual-item"
                  >
                    <IconoReprocesar size={15} />
                    {reprocesando ? 'Reprocesando…' : 'Reprocesar'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmando(true)}
                  className="menu-contextual-item peligro"
                >
                  <IconoEliminar size={15} />
                  Eliminar factura
                </button>
              </>
            ) : (
              <div style={{ padding: '12px 14px', fontFamily: 'var(--font-body)' }}>
                <p
                  style={{
                    margin: '0 0 8px',
                    fontSize: 11.5,
                    color: tema === 'nocturne' ? 'rgba(233, 233, 237, 0.65)' : 'var(--color-text-label)',
                    textWrap: 'pretty',
                  }}
                >
                  El registro y la foto original quedan recuperables — solo deja de aparecer en tu listado.
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={onEliminar}
                    disabled={eliminando}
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
                    {eliminando ? 'Eliminando…' : 'Sí, eliminar'}
                  </button>
                  <button
                    type="button"
                    onClick={cerrar}
                    disabled={eliminando}
                    className="btn-secondary"
                    style={{ flex: 1, padding: 8, fontSize: 12, borderRadius: tema === 'nocturne' ? 6 : 0 }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
