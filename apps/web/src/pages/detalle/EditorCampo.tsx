import { useState, type FormEvent } from 'react';
import { ETIQUETA_MEDIO_PAGO, ETIQUETA_TIPO_DOCUMENTO, OPCIONES_MEDIO_PAGO, OPCIONES_TIPO_DOCUMENTO } from '../../etiquetas';
import type { DefinicionCampo } from './tipos';

export function EditorCampo({
  definicion,
  onGuardar,
  onCancelar,
}: {
  definicion: DefinicionCampo;
  onGuardar: (campo: string, valor: string) => Promise<void>;
  onCancelar: () => void;
}) {
  const [valor, setValor] = useState(definicion.valorEdicion);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function manejarSubmit(event: FormEvent) {
    event.preventDefault();
    setGuardando(true);
    setError(null);
    try {
      await onGuardar(definicion.campoPublico, valor);
      onCancelar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la corrección');
      setGuardando(false);
    }
  }

  const estiloControl = {
    width: '100%',
    boxSizing: 'border-box' as const,
    fontFamily: 'var(--font-body)',
    // 16px, no 14px: por debajo de eso WebKit hace zoom automático al enfocar
    // el input/select en iOS — mismo criterio que .campo-texto en tokens.css.
    fontSize: 16,
    color: 'var(--color-text)',
    background: 'transparent',
    border: '1px solid var(--color-accent)',
    borderRadius: 'var(--radius-button)',
    padding: '4px 6px',
  };

  return (
    <form onSubmit={manejarSubmit} style={{ marginTop: 2 }}>
      {definicion.tipo === 'medioPago' ? (
        <select value={valor} onChange={(e) => setValor(e.target.value)} style={estiloControl}>
          <option value="">—</option>
          {OPCIONES_MEDIO_PAGO.map((opcion) => (
            <option key={opcion} value={opcion}>
              {ETIQUETA_MEDIO_PAGO[opcion]}
            </option>
          ))}
        </select>
      ) : definicion.tipo === 'tipoDocumento' ? (
        <select value={valor} onChange={(e) => setValor(e.target.value)} style={estiloControl}>
          <option value="">—</option>
          {OPCIONES_TIPO_DOCUMENTO.map((opcion) => (
            <option key={opcion} value={opcion}>
              {ETIQUETA_TIPO_DOCUMENTO[opcion]}
            </option>
          ))}
        </select>
      ) : (
        <input
          autoFocus
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          disabled={guardando}
          style={estiloControl}
        />
      )}
      {error && (
        <p role="alert" style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--color-estado-fallida-fg)' }}>
          {error}
        </p>
      )}
      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
        <button
          type="submit"
          className="btn-primary"
          disabled={guardando}
          style={{ fontSize: 11, padding: '3px 8px', fontFamily: 'var(--font-body)', letterSpacing: 'normal' }}
        >
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" onClick={onCancelar} disabled={guardando} className="btn-secondary" style={{ fontSize: 11, padding: '3px 8px' }}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
