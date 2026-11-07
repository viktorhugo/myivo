import { useEffect, useState, type FormEvent } from 'react';
import { actualizarIdentificaciones, obtenerIdentificaciones } from '../../services/cuenta';
import MarcasEsquina from '../../theme/MarcasEsquina';

/** Parseo idéntico al que tenía la variable de entorno MIS_IDENTIFICACIONES que esto reemplaza (FR-007). */
function parsearIdentificaciones(texto: string): string[] {
  return texto
    .split(',')
    .map((identificacion) => identificacion.trim())
    .filter((identificacion) => identificacion.length > 0);
}

export function IdentificacionTributaria() {
  const [texto, setTexto] = useState('');
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardado, setGuardado] = useState(false);

  useEffect(() => {
    obtenerIdentificaciones()
      .then((identificaciones) => setTexto(identificaciones.join(', ')))
      .catch((err) => setError(err instanceof Error ? err.message : 'No se pudieron cargar'))
      .finally(() => setCargando(false));
  }, []);

  async function manejarGuardar(event: FormEvent) {
    event.preventDefault();
    setGuardando(true);
    setError(null);
    setGuardado(false);
    try {
      const guardadas = await actualizarIdentificaciones(parsearIdentificaciones(texto));
      setTexto(guardadas.join(', '));
      setGuardado(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={manejarGuardar} className="card" style={{ padding: '14px 16px', marginTop: 18 }}>
      <MarcasEsquina />
      <p className="kicker" style={{ margin: 0, color: 'var(--color-acento-kicker)' }}>
        Identificación tributaria
      </p>
      <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--color-fila-etiqueta)', textWrap: 'pretty' }}>
        Usamos esto para confirmar que las facturas están emitidas a tu nombre.
      </p>
      <input
        type="text"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        disabled={cargando || guardando}
        placeholder="1121880039, 16469166"
        className="campo-texto"
        style={{ marginTop: 8 }}
      />
      {error && (
        <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
          {error}
        </p>
      )}
      {guardado && (
        <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-extraida-fg)' }}>
          Guardado — aplica desde tu próxima factura capturada.
        </p>
      )}
      <button
        type="submit"
        className="btn-primary"
        disabled={cargando || guardando}
        style={{ display: 'block', marginTop: 10, padding: '9px 18px' }}
      >
        {guardando ? 'Guardando…' : 'Guardar'}
      </button>
    </form>
  );
}
