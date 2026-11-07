import { useState } from 'react';
import type { CorreccionManualDto } from '../../services/invoices';
import { obtenerIcono } from '../../theme/iconos';
import type { TemaResuelto } from '../../theme/useTheme';
import { EditorCampo } from './EditorCampo';
import { PuntoConfianza } from './PuntoConfianza';
import type { DefinicionCampo } from './tipos';

/** El CUFE completo (~96 caracteres) no cabe en una línea — se ve truncado (el botón de copiar siempre manda el valor completo, así que no se pierde nada). */
export function truncarCufe(valor: string): string {
  if (valor.length <= 20) return valor;
  return `${valor.slice(0, 8)}...${valor.slice(-6)}`;
}

/** Botón de copiar junto al valor del CUFE — separado del botón "tocar para editar" para no anidar un botón dentro de otro. */
function BotonCopiarCufe({ tema, valor }: { tema: TemaResuelto; valor: string }) {
  const [copiado, setCopiado] = useState(false);
  const Icono = obtenerIcono(copiado ? 'check-simple' : 'copiar', tema);

  async function copiar() {
    await navigator.clipboard.writeText(valor);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  return (
    <button
      type="button"
      onClick={copiar}
      aria-label={copiado ? 'CUFE copiado' : 'Copiar CUFE'}
      title={copiado ? 'CUFE copiado' : 'Copiar CUFE'}
      style={{
        flex: 'none',
        background: 'transparent',
        border: 'none',
        color: copiado ? 'var(--color-estado-extraida-fg)' : 'var(--color-text-muted)',
        cursor: 'pointer',
        padding: 4,
        marginTop: 1,
      }}
    >
      <Icono size={15} strokeWidth={tema === 'nocturne' ? 1.7 : 1.5} />
    </button>
  );
}

/** Celda de la rejilla de campos clave — toda la celda es tocable para editar. */
export function CeldaCampo({
  definicion,
  confianza,
  correccion,
  tema,
  editando,
  onEditar,
  onCancelar,
  onGuardar,
}: {
  definicion: DefinicionCampo;
  confianza: number | undefined;
  correccion: CorreccionManualDto | undefined;
  tema: TemaResuelto;
  editando: boolean;
  onEditar: () => void;
  onCancelar: () => void;
  onGuardar: (campo: string, valor: string) => Promise<void>;
}) {
  const IconoEditar = obtenerIcono('editar', tema);
  // El CUFE ocupa las 2 columnas de la rejilla y va en fuente monoespaciada
  // — es un identificador largo tipo hash, no un dato de lectura normal.
  const esCufe = definicion.campoPublico === 'cufe';

  return (
    <div className="celda-campo" style={esCufe ? { gridColumn: '1 / 3' } : undefined}>
      <div className="etiqueta-campo">
        {definicion.etiqueta}
        {definicion.campoConfianza && <PuntoConfianza valor={confianza} />}
        <IconoEditar size={10} />
      </div>
      {editando ? (
        <EditorCampo definicion={definicion} onGuardar={onGuardar} onCancelar={onCancelar} />
      ) : esCufe && definicion.valorEdicion ? (
        // Fila propia (no anidada en el botón) — un botón dentro de otro
        // botón no es HTML válido, así que "copiar" va como hermano de
        // "tocar para editar", no adentro.
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
          <button type="button" onClick={onEditar} className="valor-campo" title={definicion.valorMostrado} style={{ flex: 1 }}>
            <span style={{ wordBreak: 'break-all', fontFamily: 'ui-monospace, Menlo, monospace' }}>
              {truncarCufe(definicion.valorMostrado)}
              {correccion && <span className="badge-corregido">Corregido</span>}
            </span>
            {correccion && (
              <span
                style={{
                  display: 'block',
                  fontSize: 11,
                  color: 'var(--color-text-faint)',
                  textDecoration: 'line-through',
                }}
              >
                original: {correccion.valorExtraidoOriginal}
              </span>
            )}
          </button>
          <BotonCopiarCufe tema={tema} valor={definicion.valorEdicion} />
        </div>
      ) : (
        <button type="button" onClick={onEditar} className="valor-campo" title="Tocar para corregir">
          <span
            style={{
              wordBreak: esCufe ? 'break-all' : 'break-word',
              fontFamily: esCufe ? 'ui-monospace, Menlo, monospace' : undefined,
            }}
          >
            {definicion.valorMostrado}
            {correccion && <span className="badge-corregido">Corregido</span>}
          </span>
          {correccion && (
            <span
              style={{
                display: 'block',
                fontSize: 11,
                color: 'var(--color-text-faint)',
                textDecoration: 'line-through',
              }}
            >
              original: {correccion.valorExtraidoOriginal}
            </span>
          )}
        </button>
      )}
    </div>
  );
}

export function FilaTotal({
  definicion,
  confianza,
  editando,
  onEditar,
  onCancelar,
  onGuardar,
}: {
  definicion: DefinicionCampo;
  confianza: number | undefined;
  editando: boolean;
  onEditar: () => void;
  onCancelar: () => void;
  onGuardar: (campo: string, valor: string) => Promise<void>;
}) {
  if (editando) {
    return (
      <div style={{ padding: '3px 0' }}>
        <span style={{ color: 'var(--color-fila-etiqueta)', fontSize: 12 }}>{definicion.etiqueta}</span>
        <EditorCampo definicion={definicion} onGuardar={onGuardar} onCancelar={onCancelar} />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onEditar}
      title="Tocar para corregir"
      style={{
        display: 'flex',
        width: '100%',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '3px 0',
        background: 'transparent',
        border: 'none',
        color: 'var(--color-text)',
        fontFamily: 'var(--font-body)',
        fontSize: 13,
        cursor: 'pointer',
      }}
    >
      <span style={{ color: 'var(--color-fila-etiqueta)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        {definicion.etiqueta}
        {definicion.campoConfianza && <PuntoConfianza valor={confianza} />}
      </span>
      <span style={{ fontWeight: 500 }}>{definicion.valorMostrado}</span>
    </button>
  );
}
