import type { CorreccionManualDto, FacturaDetalleDto } from '../../services/invoices';
import { ETIQUETA_MEDIO_PAGO, ETIQUETA_TIPO_DOCUMENTO, OPCIONES_MEDIO_PAGO, OPCIONES_TIPO_DOCUMENTO } from '../../etiquetas';
import { formatearCentavos, formatearFecha } from '../../format';
import type { DefinicionCampo } from './tipos';

export { OPCIONES_MEDIO_PAGO, OPCIONES_TIPO_DOCUMENTO, ETIQUETA_MEDIO_PAGO, ETIQUETA_TIPO_DOCUMENTO };

/** Campos clave del encabezado — se muestran en la rejilla de 2 columnas del diseño. */
export function construirCamposClave(factura: FacturaDetalleDto): DefinicionCampo[] {
  return [
    {
      campoPublico: 'comercioNombre',
      campoConfianza: 'comercioNombre',
      etiqueta: 'Comercio',
      valorMostrado: factura.comercioNombre ?? '—',
      valorEdicion: factura.comercioNombre ?? '',
      tipo: 'texto',
    },
    {
      campoPublico: 'comercioNIT',
      campoConfianza: 'comercioNIT',
      etiqueta: 'NIT',
      valorMostrado: factura.comercioNIT ?? '—',
      valorEdicion: factura.comercioNIT ?? '',
      tipo: 'texto',
    },
    {
      campoPublico: 'fechaHoraCompra',
      campoConfianza: 'fechaHoraCompra',
      etiqueta: 'Fecha y hora',
      valorMostrado: formatearFecha(factura.fechaHoraCompra),
      valorEdicion: factura.fechaHoraCompra ?? '',
      tipo: 'fecha',
    },
    {
      campoPublico: 'medioPago',
      campoConfianza: 'medioPago',
      etiqueta: 'Medio de pago',
      valorMostrado: factura.medioPago ? ETIQUETA_MEDIO_PAGO[factura.medioPago] : '—',
      valorEdicion: factura.medioPago ?? '',
      tipo: 'medioPago',
    },
    {
      campoPublico: 'tipoDocumento',
      etiqueta: 'Tipo de documento',
      valorMostrado: factura.tipoDocumento ? ETIQUETA_TIPO_DOCUMENTO[factura.tipoDocumento] : '—',
      valorEdicion: factura.tipoDocumento ?? '',
      tipo: 'tipoDocumento',
    },
    {
      campoPublico: 'moneda',
      campoConfianza: 'moneda',
      etiqueta: 'Moneda',
      valorMostrado: factura.moneda,
      valorEdicion: factura.moneda,
      tipo: 'texto',
    },
    {
      campoPublico: 'adquirienteNombre',
      campoConfianza: 'adquirienteNombre',
      etiqueta: 'Adquiriente',
      valorMostrado: factura.adquirienteNombre ?? '—',
      valorEdicion: factura.adquirienteNombre ?? '',
      tipo: 'texto',
    },
    {
      campoPublico: 'adquirienteIdentificacion',
      campoConfianza: 'adquirienteIdentificacion',
      etiqueta: 'Identificación',
      valorMostrado: factura.adquirienteIdentificacion ?? '—',
      valorEdicion: factura.adquirienteIdentificacion ?? '',
      tipo: 'texto',
    },
    {
      campoPublico: 'cufe',
      etiqueta: factura.cufeOrigen === 'ocr_respaldo' ? 'CUFE (por OCR)' : 'CUFE',
      valorMostrado: factura.cufe ?? '—',
      valorEdicion: factura.cufe ?? '',
      tipo: 'texto',
    },
  ];
}

/** Montos del resumen de totales — mismo mecanismo de corrección, otra presentación. */
export function construirCamposTotales(factura: FacturaDetalleDto): DefinicionCampo[] {
  return [
    {
      campoPublico: 'subtotal',
      campoConfianza: 'subtotalCentavos',
      etiqueta: 'Subtotal',
      valorMostrado: formatearCentavos(factura.subtotalCentavos, factura.moneda),
      valorEdicion: factura.subtotalCentavos !== null ? String(factura.subtotalCentavos) : '',
      tipo: 'numero',
    },
    {
      campoPublico: 'impuestoConsumo',
      campoConfianza: 'impuestoConsumoCentavos',
      etiqueta: 'Impuesto al consumo',
      valorMostrado: formatearCentavos(factura.impuestoConsumoCentavos, factura.moneda),
      valorEdicion: factura.impuestoConsumoCentavos !== null ? String(factura.impuestoConsumoCentavos) : '',
      tipo: 'numero',
    },
    {
      campoPublico: 'propina',
      campoConfianza: 'propinaCentavos',
      etiqueta: 'Propina',
      valorMostrado: formatearCentavos(factura.propinaCentavos, factura.moneda),
      valorEdicion: factura.propinaCentavos !== null ? String(factura.propinaCentavos) : '',
      tipo: 'numero',
    },
  ];
}

/** Etiqueta amigable para "Correcciones manuales" — mismos nombres que la rejilla de campos clave/totales, no el nombre interno crudo. */
export const ETIQUETA_CAMPO_CORRECCION: Record<string, string> = {
  comercioNombre: 'Comercio',
  comercioNIT: 'NIT',
  fechaHoraCompra: 'Fecha y hora',
  medioPago: 'Medio de pago',
  tipoDocumento: 'Tipo de documento',
  moneda: 'Moneda',
  adquirienteNombre: 'Adquiriente',
  adquirienteIdentificacion: 'Identificación',
  cufe: 'CUFE',
  subtotal: 'Subtotal',
  impuestoConsumo: 'Impuesto al consumo',
  propina: 'Propina',
  total: 'Total',
};

/** Última corrección registrada por campo, para el badge "Corregido" (FR-005). */
export function ultimaCorreccionPorCampo(correcciones: CorreccionManualDto[]): Map<string, CorreccionManualDto> {
  const mapa = new Map<string, CorreccionManualDto>();
  for (const correccion of correcciones) {
    const previa = mapa.get(correccion.campo);
    if (!previa || correccion.corregidoEn > previa.corregidoEn) {
      mapa.set(correccion.campo, correccion);
    }
  }
  return mapa;
}
