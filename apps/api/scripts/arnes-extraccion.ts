// S9 del documento de la feature (odd/tasks/extractor-determinista.md):
// medir antes de afirmar. Hasta que esto corra sobre documentos reales,
// "cuál motor es mejor" es una opinión.
//
// NO es un test: no pasa ni falla, mide. Por eso vive en scripts/ y no en
// test/ — una medición que rompe el build cuando baja un número presiona a
// maquillar el número.
//
// PRIVACIDAD: los documentos son facturas reales del usuario. Este script
// imprime SOLO agregados en la consola. El detalle por documento va a un
// archivo local que nadie sube a ninguna parte, y el modo que llama a un
// proveedor de LLM es opt-in explícito porque manda las imágenes a un tercero
// (constitution Principio VII: telemetría a terceros cero).
//
// CÓMO EJECUTAR:
//   pnpm --filter @cufeo/api arnes:qr                      # censo de QR, gratis y local
//   pnpm --filter @cufeo/api arnes:qr -- --dir <ruta>      # otro corpus

import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DocumentoFactura } from '@cufeo/domain';
import { crearDocumentoFactura } from '../src/modules/extraction/documento-factura';
import { decodificarQrDeFactura } from '../src/modules/extraction/cufe-decoder';
import { decodificarImagen } from '../src/modules/extraction/image-decoder';

/** Claves del Anexo Técnico de la DIAN que interesa saber si el QR trae. */
const CLAVES_DEL_ANEXO = [
  'NumFac',
  'FecFac',
  'HorFac',
  'NitFac',
  'DocAdq',
  'ValFac',
  'ValIva',
  'ValOtroIm',
  'ValTolFac',
  'CUFE',
] as const;

interface ResultadoDocumento {
  archivo: string;
  /**
   * Hash del contenido. El mismo documento aparece varias veces en el
   * almacenamiento: se guarda uno por captura, y probar la detección de
   * duplicados implica capturarlo de nuevo a propósito. Contar archivos en vez
   * de documentos distintos infla la muestra — la primera corrida reportó 33
   * "documentos" que eran ~15 distintos.
   */
  huella: string;
  bytes: number;
  tipo: 'pdf' | 'imagen';
  tieneQr: boolean;
  identificaDocumento: boolean;
  camposDelAnexo: string[];
  clavesInesperadas: string[];
  soloUrl: boolean;
}

/**
 * Si el archivo es un documento de verdad. Se usa el mismo decodificador que
 * usa el pipeline real (`decodificarImagen` para imagen, el rasterizador para
 * PDF), no una heurística de tamaño: lo que importa es si el sistema podría
 * procesarlo, no cuántos bytes pesa.
 */
async function esDecodificable(documento: DocumentoFactura): Promise<boolean> {
  try {
    if (documento.tipo === 'pdf') {
      await documento.imagen();
      return true;
    }
    await (await decodificarImagen(documento.bytes)).metadata();
    return true;
  } catch {
    return false;
  }
}

function argumento(nombre: string, porDefecto: string): string {
  const i = process.argv.indexOf(`--${nombre}`);
  return i >= 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : porDefecto;
}

async function censarQr(directorio: string): Promise<void> {
  const archivos = readdirSync(directorio)
    .filter((nombre) => !nombre.startsWith('.'))
    .sort();

  console.log(`Censo de QR sobre ${archivos.length} documentos en ${directorio}`);
  console.log('(local y gratis: ningún byte sale de esta máquina)\n');

  const resultados: ResultadoDocumento[] = [];
  const noSonDocumentos: string[] = [];
  let procesados = 0;

  for (const archivo of archivos) {
    const ruta = join(directorio, archivo);
    const bytes = statSync(ruta).size;
    const contenido = readFileSync(ruta);
    const documento = crearDocumentoFactura(contenido);

    // Un archivo que no se puede decodificar NO cuenta como "documento sin
    // QR": contaminaría la medición con el peor sesgo posible, el de hacer
    // parecer que las facturas reales no traen QR.
    //
    // Hace falta porque los tests e2e escriben archivos de 19 bytes que dicen
    // "contenido de prueba" en ESTE mismo directorio y nunca los limpian: la
    // primera corrida de este arnés encontró 546 de 579 así, y sin este filtro
    // el censo daba 0.7% de QR sobre pura basura.
    if (!(await esDecodificable(documento))) {
      noSonDocumentos.push(archivo);
      continue;
    }

    const qr = await decodificarQrDeFactura(documento);
    const campos = qr ? Object.keys(qr.payload.campos) : [];

    resultados.push({
      archivo,
      huella: createHash('sha256').update(contenido).digest('hex').slice(0, 16),
      bytes,
      tipo: documento.tipo,
      tieneQr: qr !== null,
      identificaDocumento: qr?.payload.cufe !== null && qr?.payload.cufe !== undefined,
      camposDelAnexo: campos.filter((c) => CLAVES_DEL_ANEXO.includes(c as never)),
      clavesInesperadas: campos.filter((c) => !CLAVES_DEL_ANEXO.includes(c as never)),
      soloUrl: qr !== null && campos.length === 0 && qr.payload.urlConsulta !== null,
    });

    procesados += 1;
    if (procesados % 50 === 0) {
      process.stdout.write(`  ${procesados}/${archivos.length}\r`);
    }
  }

  informar(resultados, noSonDocumentos, directorio);
}

function informar(
  resultados: readonly ResultadoDocumento[],
  noSonDocumentos: readonly string[],
  directorio: string,
): void {
  const sinRepetir = (lista: readonly ResultadoDocumento[]): ResultadoDocumento[] => [
    ...new Map(lista.map((r) => [r.huella, r])).values(),
  ];
  const unicos = sinRepetir(resultados);
  const conQr = unicos.filter((r) => r.tieneQr);
  const identifican = unicos.filter((r) => r.identificaDocumento);
  const soloUrl = unicos.filter((r) => r.soloUrl);
  const pdfs = unicos.filter((r) => r.tipo === 'pdf');
  // Siempre sobre documentos DISTINTOS: un documento capturado tres veces no
  // es tres pruebas de nada.
  const porcentaje = (n: number): string =>
    unicos.length === 0 ? '—' : `${((n / unicos.length) * 100).toFixed(1)}%`;

  console.log(`\nArchivos legibles: ${resultados.length}`);
  console.log(`DOCUMENTOS DISTINTOS: ${unicos.length}  <- la muestra real`);
  if (noSonDocumentos.length > 0) {
    console.log(
      `Archivos que no son documentos, EXCLUIDOS: ${noSonDocumentos.length}` +
        ' (casi todos los escriben los tests e2e en este directorio)',
    );
  }
  console.log(`  PDF: ${pdfs.length}   imagen: ${unicos.length - pdfs.length}`);
  console.log(`\nCon QR legible:            ${conQr.length}  (${porcentaje(conQr.length)})`);
  console.log(`  que identifica documento: ${identifican.length}  (${porcentaje(identifican.length)})`);
  console.log(`  solo URL, sin campos:     ${soloUrl.length}  (${porcentaje(soloUrl.length)})`);

  console.log('\nCampos del Anexo DIAN presentes, sobre el total de documentos:');
  for (const clave of CLAVES_DEL_ANEXO) {
    const n = unicos.filter((r) => r.camposDelAnexo.includes(clave)).length;
    const barra = '#'.repeat(Math.round((n / Math.max(unicos.length, 1)) * 40));
    console.log(`  ${clave.padEnd(10)} ${String(n).padStart(4)}  ${porcentaje(n).padStart(6)}  ${barra}`);
  }

  // Claves que el anexo no define: dicen qué agregan los proveedores
  // tecnológicos de facturación, y son candidatas para S10.
  const inesperadas = new Map<string, number>();
  for (const r of unicos) {
    for (const clave of r.clavesInesperadas) {
      inesperadas.set(clave, (inesperadas.get(clave) ?? 0) + 1);
    }
  }
  if (inesperadas.size > 0) {
    console.log('\nClaves fuera del anexo (candidatas para S10):');
    for (const [clave, n] of [...inesperadas].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
      console.log(`  ${clave.padEnd(24)} ${String(n).padStart(4)}`);
    }
  }

  const destino = resolve(directorio, '..', 'censo-qr.json');
  writeFileSync(destino, `${JSON.stringify(resultados, null, 1)}\n`);
  console.log(`\nDetalle por documento (local, no subir): ${destino}`);
  console.log('\nQué decide este número: con QR y campos, el motor determinista resuelve');
  console.log('la factura exacta y gratis. Sin QR, solo queda OCR, que es donde un');
  console.log('modelo de visión todavía tiene ventaja.');
}

const directorio = resolve(argumento('dir', 'data/invoices'));

censarQr(directorio).catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
});
