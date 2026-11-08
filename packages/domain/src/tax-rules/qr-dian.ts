/**
 * El QR de una factura electrónica colombiana es la única fuente de datos
 * EXACTOS que trae el documento: no es una lectura, es el dato que el emisor
 * reportó a la DIAN. Según el Anexo Técnico de la Factura Electrónica de Venta
 * v1.9 puede traer `NumFac, FecFac, HorFac, NitFac, DocAdq, ValFac, ValIva,
 * ValOtroIm, ValTolFac` y `CUFE`, más la URL de consulta del catálogo. Hay
 * emisores que imprimen solo la URL, así que los dos formatos valen.
 *
 * Por qué vive en el dominio y no junto al decodificador de imagen: es una
 * regla de formato tributario, no un detalle de cómo se leen los píxeles del
 * QR, y tiene que valer igual para cualquier implementación de extracción.
 */

/** Claves del anexo que identifican el documento ante la DIAN. */
const CLAVES_IDENTIFICADOR = ['CUFE', 'CUDE', 'CUDS'] as const;

/** Query params con los que el catálogo DIAN recibe el identificador. */
const PARAMS_IDENTIFICADOR = ['documentkey', 'cufe', 'cude'] as const;

/**
 * Sirve para decidir si un QR de una sola línea sin formato es el
 * identificador suelto o es cualquier otra cosa. Se aceptan 64 y 96
 * hexadecimales a propósito: el anexo define el CUFE como SHA-384 (96), pero
 * su propio ejemplo publicado trae uno de 64. Reconocer solo una de las dos
 * longitudes descartaría identificadores reales.
 */
const FORMA_IDENTIFICADOR = /^(?:[0-9a-f]{64}|[0-9a-f]{96})$/i;

export interface PayloadQrDian {
  /**
   * Pares clave-valor tal como venían, con el valor sin espacios alrededor y
   * la clave sin normalizar — distintos proveedores tecnológicos varían en
   * mayúsculas, y normalizarlas acá escondería esa variación de quien audite.
   */
  campos: Readonly<Record<string, string>>;
  /** URL de consulta del catálogo DIAN, o `null` si el QR no la trae. */
  urlConsulta: string | null;
  /**
   * CUFE/CUDE/CUDS resuelto, o `null` si el QR no identifica ningún
   * documento. `null` es un resultado legítimo: un tiquete POS no tiene QR
   * DIAN, y un QR de otra cosa tampoco.
   */
  cufe: string | null;
}

/**
 * Resultado de haber buscado un QR y no haber conseguido ningún dato de él
 * (no había QR, o era ilegible, o no era de facturación electrónica).
 *
 * Existe para que el almacenamiento pueda distinguir "se buscó y no había
 * nada" de "nunca se registró": una columna en `NULL` significa lo segundo
 * (filas anteriores a que esto se guardara). Colapsar los dos casos haría
 * inútil medir cuánto de una factura se resuelve sin modelo.
 */
export const PAYLOAD_QR_SIN_DATOS: PayloadQrDian = Object.freeze({
  campos: Object.freeze({}),
  urlConsulta: null,
  cufe: null,
});

/**
 * Parsea el contenido textual de un QR. Nunca lanza: un QR ilegible o ajeno
 * a la facturación electrónica es el caso normal, no un error.
 */
export function parsearPayloadQrDian(texto: string): PayloadQrDian {
  const lineas = texto
    .split(/\r?\n/)
    .map((linea) => linea.trim())
    .filter((linea) => linea.length > 0);

  const campos: Record<string, string> = {};
  let urlConsulta: string | null = null;

  for (const linea of lineas) {
    if (/^https?:\/\//i.test(linea)) {
      urlConsulta ??= linea;
      continue;
    }

    // Solo el PRIMER `:` separa clave de valor — `HorFac:10:53:10-05:00`
    // lleva tres más dentro del valor.
    const corte = linea.indexOf(':');
    if (corte > 0) {
      const clave = linea.slice(0, corte).trim();
      const valor = linea.slice(corte + 1).trim();
      if (clave.length > 0 && valor.length > 0) {
        campos[clave] = valor;
      }
    }
  }

  return {
    campos,
    urlConsulta,
    cufe: resolverIdentificador(campos, urlConsulta, lineas),
  };
}

/**
 * Orden deliberado: el campo explícito del anexo manda sobre el query param
 * de la URL, y la URL manda sobre adivinar desde el texto suelto. Un texto de
 * una sola línea solo se acepta si TIENE la forma de un identificador — antes
 * de este parser se guardaba el payload completo como CUFE, lo que producía un
 * valor de cientos de caracteres que jamás conciliaría contra la DIAN.
 */
function resolverIdentificador(
  campos: Readonly<Record<string, string>>,
  urlConsulta: string | null,
  lineas: readonly string[],
): string | null {
  for (const clave of CLAVES_IDENTIFICADOR) {
    const valor = campos[clave];
    if (valor) {
      return valor;
    }
  }

  if (urlConsulta) {
    const desdeUrl = identificadorDesdeUrl(urlConsulta);
    if (desdeUrl) {
      return desdeUrl;
    }
  }

  const unica = lineas.length === 1 ? lineas[0] : undefined;
  return unica && FORMA_IDENTIFICADOR.test(unica) ? unica : null;
}

function identificadorDesdeUrl(url: string): string | null {
  let parseada: URL;
  try {
    parseada = new URL(url);
  } catch {
    return null;
  }

  for (const param of PARAMS_IDENTIFICADOR) {
    const valor = parseada.searchParams.get(param);
    if (valor) {
      return valor;
    }
  }
  return null;
}
