import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { claves } from '../services/claves';
import { useUrlImagenFactura } from '../hooks/useImagenFactura';
import { corregirCampoFactura, eliminarFactura, obtenerFactura, reprocesarFactura } from '../services/invoices';
import { formatearCentavos } from '../format';
import { obtenerIcono } from '../theme/iconos';
import type { TemaResuelto } from '../theme/useTheme';
import { CeldaCampo, FilaTotal } from './detalle/CeldaCampo';
import { construirCamposClave, construirCamposTotales, ETIQUETA_CAMPO_CORRECCION, ultimaCorreccionPorCampo } from './detalle/campos';
import { MenuAcciones } from './detalle/MenuAcciones';
import { LeyendaConfianza, PuntoConfianza } from './detalle/PuntoConfianza';
import { SeccionValidacionDian } from './detalle/SeccionValidacionDian';
import { EditorCampo } from './detalle/EditorCampo';
import { formatearFecha } from '../format';
import type { DefinicionCampo } from './detalle/tipos';

export default function Detalle({
  tema,
  facturaId,
  onVolver,
}: {
  tema: TemaResuelto;
  facturaId: string;
  onVolver: () => void;
}) {
  const queryClient = useQueryClient();
  const consulta = useQuery({
    queryKey: claves.detalle(facturaId),
    queryFn: ({ signal }) => obtenerFactura(facturaId, signal),
  });
  const factura = consulta.data ?? null;
  const cargando = consulta.isPending;
  const urlImagen = useUrlImagenFactura(facturaId);
  const [error, setError] = useState<string | null>(null);
  const [reprocesando, setReprocesando] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [fotoVisible, setFotoVisible] = useState(true);
  const [campoEnEdicion, setCampoEnEdicion] = useState<string | null>(null);

  async function guardarCorreccion(campo: string, valorCorregido: string) {
    const actualizada = await corregirCampoFactura(facturaId, campo, valorCorregido);
    queryClient.setQueryData(claves.detalle(facturaId), actualizada);
    void queryClient.invalidateQueries({ queryKey: claves.facturas, refetchType: 'inactive' });
    void queryClient.invalidateQueries({ queryKey: claves.reportes });
  }

  async function manejarReprocesar() {
    setReprocesando(true);
    setError(null);
    try {
      await reprocesarFactura(facturaId);
      await queryClient.invalidateQueries({ queryKey: claves.facturas });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo reprocesar la factura');
    } finally {
      setReprocesando(false);
    }
  }

  /** Tras eliminar, la factura deja de ser accesible por GET (FR-009) — se vuelve al listado. */
  async function manejarEliminar() {
    setEliminando(true);
    setError(null);
    try {
      await eliminarFactura(facturaId);
      queryClient.removeQueries({ queryKey: claves.detalle(facturaId) });
      void queryClient.invalidateQueries({ queryKey: claves.facturas });
      void queryClient.invalidateQueries({ queryKey: claves.reportes });
      onVolver();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la factura');
      setEliminando(false);
    }
  }

  const IconoVolver = obtenerIcono('volver', tema);
  const IconoCheck = obtenerIcono('check', tema);
  const IconoAlerta = obtenerIcono('alerta', tema);

  if (cargando) {
    return <p style={{ padding: 20, fontFamily: 'var(--font-body)' }}>Cargando…</p>;
  }

  if (!factura) {
    return (
      <section style={{ padding: 20, fontFamily: 'var(--font-body)' }}>
        <button type="button" onClick={onVolver} className="boton-icono" aria-label="Volver">
          <IconoVolver size={17} />
        </button>
        <p role="alert">
          {consulta.error instanceof Error ? consulta.error.message : (error ?? 'Factura no encontrada')}
        </p>
      </section>
    );
  }

  const correcciones = ultimaCorreccionPorCampo(factura.correcciones);
  const esElegible = factura.elegibilidadTributaria === true;

  function renderCampo(definicion: DefinicionCampo) {
    return (
      <CeldaCampo
        key={definicion.campoPublico}
        definicion={definicion}
        confianza={
          definicion.campoConfianza && factura ? factura.confianzaCampos[definicion.campoConfianza] : undefined
        }
        correccion={correcciones.get(definicion.campoPublico)}
        tema={tema}
        editando={campoEnEdicion === definicion.campoPublico}
        onEditar={() => setCampoEnEdicion(definicion.campoPublico)}
        onCancelar={() => setCampoEnEdicion(null)}
        onGuardar={guardarCorreccion}
      />
    );
  }

  const grosorTrazo = tema === 'nocturne' ? 1.7 : 1.5;

  return (
    <section style={{ padding: '8px 20px 30px', fontFamily: 'var(--font-body)' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, position: 'relative' }}>
        <button
          type="button"
          onClick={onVolver}
          aria-label="Volver"
          style={{ background: 'transparent', border: 'none', color: 'var(--color-text)', cursor: 'pointer', padding: 4 }}
        >
          <IconoVolver size={20} strokeWidth={grosorTrazo} />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1
            tabIndex={-1}
            className="heading titulo-pantalla"
            style={{ margin: 0, fontSize: tema === 'nocturne' ? 19 : 24, lineHeight: 1 }}
          >
            {factura.comercioNombre ?? 'Factura sin comercio'}
          </h1>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-muted)' }}>
            {formatearFecha(factura.fechaHoraCompra, { conAnio: true })}
          </p>
        </div>
        <MenuAcciones
          tema={tema}
          onReprocesar={manejarReprocesar}
          reprocesando={reprocesando}
          mostrarReprocesar={
            factura.estado === 'fallida' ||
            factura.estado === 'necesita_revisión' ||
            factura.estado === 'extraída'
          }
          onEliminar={manejarEliminar}
          eliminando={eliminando}
        />
      </header>

      {error && <p role="alert">{error}</p>}

      {fotoVisible && urlImagen && (
        <img
          src={urlImagen}
          alt="Factura original"
          style={{
            width: '100%',
            maxHeight: 220,
            objectFit: 'cover',
            border: 'var(--card-border)',
            borderRadius: 'var(--radius-card)',
          }}
        />
      )}
      <button
        type="button"
        onClick={() => setFotoVisible((actual) => !actual)}
        style={{
          display: 'block',
          width: '100%',
          background: 'transparent',
          border: 'none',
          color: 'var(--color-accent-fg-tint)',
          fontFamily: 'var(--font-body)',
          fontWeight: 600,
          fontSize: tema === 'nocturne' ? 13 : 11,
          letterSpacing: tema === 'nocturne' ? 'normal' : '0.04em',
          textAlign: 'center',
          padding: '10px 0 6px',
          cursor: 'pointer',
        }}
      >
        {fotoVisible ? 'Ocultar foto' : 'Mostrar foto'}
      </button>

      {factura.elegibilidadTributaria !== null && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            border: `1px solid ${
              esElegible
                ? tema === 'nocturne'
                  ? 'rgba(124, 199, 154, 0.45)'
                  : 'var(--color-estado-extraida-fg)'
                : 'var(--color-estado-revision-fg)'
            }`,
            background: esElegible && tema === 'nocturne' ? 'rgba(124, 199, 154, 0.05)' : undefined,
            borderRadius: 'var(--radius-card)',
            padding: '10px 12px',
            marginTop: 10,
          }}
        >
          {esElegible ? (
            <IconoCheck size={20} color="var(--color-estado-extraida)" />
          ) : (
            <IconoAlerta size={20} color="var(--color-estado-revision)" />
          )}
          <div>
            <div
              style={{
                fontSize: tema === 'nocturne' ? 13.5 : 14,
                fontWeight: tema === 'nocturne' ? 500 : 600,
                color: esElegible
                  ? tema === 'nocturne'
                    ? 'var(--color-estado-extraida-fg)'
                    : '#31543f'
                  : 'var(--color-estado-revision)',
              }}
            >
              {esElegible ? 'Elegible para deducción del 1%' : factura.elegibilidadMotivo}
            </div>
            {esElegible && (
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 1 }}>
                Factura electrónica · a tu nombre · pago electrónico
              </div>
            )}
          </div>
        </div>
      )}
      {factura.elegibilidadTributaria !== null && (
        <div
          style={{
            fontSize: 10.5,
            color: 'var(--color-text-faint)',
            padding: '6px 2px 0',
            textWrap: 'pretty',
          }}
        >
          El sistema organiza, no emite concepto tributario — revísalo con tu contador antes de usarlo en
          tu declaración de renta.
        </div>
      )}

      {factura.cufe && <SeccionValidacionDian facturaId={factura.id} cufe={factura.cufe} />}

      <LeyendaConfianza />

      <div className="rejilla-campos">{construirCamposClave(factura).map(renderCampo)}</div>

      <p className="kicker" style={{ color: 'var(--color-text-faint)', padding: '12px 0 2px' }}>
        Ítems · {factura.items.length}
      </p>
      {factura.items.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Sin ítems extraídos.</p>
      ) : (
        <div style={{ fontSize: tema === 'nocturne' ? 12.5 : 13 }}>
          {factura.items.map((item, indice) => {
            const esUltimo = indice === factura.items.length - 1;
            return (
              <div
                key={item.id}
                style={{
                  display: 'flex',
                  gap: 8,
                  padding: '5px 0',
                  borderBottom: !esUltimo && tema === 'industry' ? '1px solid var(--color-border-strong)' : undefined,
                  background:
                    !esUltimo && tema === 'nocturne'
                      ? 'linear-gradient(to right, transparent, rgba(233, 233, 237, 0.07) 24px, rgba(233, 233, 237, 0.07) calc(100% - 24px), transparent) no-repeat bottom / 100% 1px'
                      : undefined,
                }}
              >
                <span style={{ flex: 1, minWidth: 0 }}>{item.descripcion ?? '—'}</span>
                <span style={{ color: tema === 'nocturne' ? 'var(--color-text-muted-2)' : 'rgba(29, 31, 32, 0.5)' }}>
                  {item.cantidad ?? '—'}
                </span>
                <span style={{ flex: 'none', width: 70, textAlign: 'right', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  {formatearCentavos(item.valorTotalCentavos, factura.moneda)}
                </span>
                <PuntoConfianza valor={item.nivelConfianza} />
              </div>
            );
          })}
        </div>
      )}

      <div
        style={{
          borderTop: tema === 'industry' ? '1px solid var(--color-border)' : undefined,
          background:
            tema === 'nocturne'
              ? 'linear-gradient(to right, transparent, rgba(233, 233, 237, 0.16) 24px, rgba(233, 233, 237, 0.16) calc(100% - 24px), transparent) no-repeat top / 100% 1px'
              : undefined,
          marginTop: 6,
          paddingTop: 8,
          fontSize: tema === 'nocturne' ? 12.5 : 13,
        }}
      >
        {construirCamposTotales(factura).map((definicion) => (
          <FilaTotal
            key={definicion.campoPublico}
            definicion={definicion}
            confianza={definicion.campoConfianza ? factura.confianzaCampos[definicion.campoConfianza] : undefined}
            editando={campoEnEdicion === definicion.campoPublico}
            onEditar={() => setCampoEnEdicion(definicion.campoPublico)}
            onCancelar={() => setCampoEnEdicion(null)}
            onGuardar={guardarCorreccion}
          />
        ))}

        {factura.ivaPorTarifa.map((iva) => (
          <div
            key={iva.tarifa}
            style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}
          >
            <span style={{ color: tema === 'nocturne' ? 'rgba(233, 233, 237, 0.6)' : 'rgba(29, 31, 32, 0.65)' }}>
              IVA {iva.tarifa}%
            </span>
            <span style={{ fontWeight: 500 }}>{formatearCentavos(iva.valorCentavos, factura.moneda)}</span>
          </div>
        ))}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            padding: '6px 0 10px',
          }}
        >
          <span
            className="heading"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              // A diferencia del resto de títulos, esta etiqueta va en
              // versalitas en los DOS temas — única excepción confirmada
              // contra el diseño de referencia (Nocturne normalmente nunca
              // usa mayúsculas forzadas).
              textTransform: 'uppercase',
              fontSize: tema === 'nocturne' ? 13 : 15,
              letterSpacing: tema === 'nocturne' ? '0.04em' : '0.06em',
            }}
          >
            Total
            <PuntoConfianza valor={factura.confianzaCampos.totalCentavos} />
          </span>
          <button
            type="button"
            onClick={() => setCampoEnEdicion('total')}
            className="heading"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--color-text)',
              fontSize: tema === 'nocturne' ? 22 : 24,
              letterSpacing: tema === 'nocturne' ? '-0.01em' : undefined,
              cursor: 'pointer',
              padding: 0,
            }}
            title="Tocar para corregir"
          >
            {formatearCentavos(factura.totalCentavos, factura.moneda)}
          </button>
        </div>
        {campoEnEdicion === 'total' && (
          <EditorCampo
            definicion={{
              campoPublico: 'total',
              campoConfianza: 'totalCentavos',
              etiqueta: 'Total',
              valorMostrado: formatearCentavos(factura.totalCentavos, factura.moneda),
              valorEdicion: factura.totalCentavos !== null ? String(factura.totalCentavos) : '',
              tipo: 'numero',
            }}
            onGuardar={guardarCorreccion}
            onCancelar={() => setCampoEnEdicion(null)}
          />
        )}
      </div>

      {factura.correcciones.length > 0 && (
        <>
          <p className="kicker" style={{ color: 'var(--color-text-faint)', padding: '12px 0 4px' }}>
            Correcciones manuales · {factura.correcciones.length}
          </p>
          <div style={{ fontSize: 12, color: tema === 'nocturne' ? 'rgba(233, 233, 237, 0.6)' : 'rgba(29, 31, 32, 0.65)' }}>
            {factura.correcciones.map((correccion) => (
              <div key={correccion.id} style={{ padding: '4px 0' }}>
                {ETIQUETA_CAMPO_CORRECCION[correccion.campo] ?? correccion.campo}:{' '}
                <span style={{ textDecoration: 'line-through', color: 'var(--color-text-faint)' }}>
                  {correccion.valorExtraidoOriginal}
                </span>
                {' → '}
                <strong>{correccion.valorCorregido}</strong>
                {' · '}
                {formatearFecha(correccion.corregidoEn, { conAnio: true })}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
