import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import { crearDocumentoFactura } from './documento-factura';
import { esErrorTransitorio } from './errores-transitorios';
import { DeterministicInvoiceExtractorAdapter } from './motor-determinista.adapter';
import * as cufeDecoder from './cufe-decoder';

const DATOS_VALIDOS = {
  comercioNombre: 'Comercio',
  comercioNIT: null,
  fechaHoraCompra: null,
  moneda: 'COP',
  subtotalCentavos: null,
  ivaPorTarifa: [],
  impuestoConsumoCentavos: null,
  propinaCentavos: null,
  totalCentavos: 1000,
  medioPago: null,
  adquirienteNombre: null,
  adquirienteIdentificacion: null,
  cufeImpreso: null,
  múltiplesDocumentos: false,
  items: [],
  confianzaCampos: {},
};

function configFalso(url = 'http://extractor:8000'): ConfigService<Env, true> {
  return { get: () => url } as unknown as ConfigService<Env, true>;
}

function respuesta(estado: number, cuerpo: unknown = {}): Response {
  return {
    ok: estado >= 200 && estado < 300,
    status: estado,
    json: () => Promise.resolve(cuerpo),
    text: () => Promise.resolve(JSON.stringify(cuerpo)),
  } as unknown as Response;
}

describe('DeterministicInvoiceExtractorAdapter', () => {
  const documento = crearDocumentoFactura(Buffer.from('contenido de prueba'));
  let adaptador: DeterministicInvoiceExtractorAdapter;
  let espiaFetch: jest.SpyInstance;

  beforeEach(() => {
    adaptador = new DeterministicInvoiceExtractorAdapter(configFalso());
    espiaFetch = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(cufeDecoder, 'decodificarQrDeFactura').mockResolvedValue(null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('devuelve el cuerpo del servicio tal cual: el orquestador es quien valida', async () => {
    espiaFetch.mockResolvedValue(respuesta(200, DATOS_VALIDOS));

    await expect(adaptador.extract(documento)).resolves.toEqual(DATOS_VALIDOS);
  });

  it('manda el documento en base64 con su tipo detectado por bytes', async () => {
    espiaFetch.mockResolvedValue(respuesta(200, DATOS_VALIDOS));

    await adaptador.extract(documento);

    const [, opciones] = espiaFetch.mock.calls[0] as [string, RequestInit];
    const enviado = JSON.parse(String(opciones.body)) as {
      document: { contentBase64: string; type: string };
    };
    expect(enviado.document.type).toBe('imagen');
    expect(Buffer.from(enviado.document.contentBase64, 'base64').toString()).toBe(
      'contenido de prueba',
    );
  });

  /**
   * El QR lo lee Node, no el servicio: hay UNA sola implementación de lectura
   * de QR en el proyecto (ver L14 del documento de la feature). El adaptador
   * reenvía el payload ya interpretado, con los nombres en español del
   * dominio, para que el servicio no tenga que remapear nada.
   */
  it('reenvía el payload del QR que leyó Node, sin remapear nombres', async () => {
    espiaFetch.mockResolvedValue(respuesta(200, DATOS_VALIDOS));
    const payload = { campos: { NitFac: '900123456' }, urlConsulta: null, cufe: 'abc' };
    jest
      .spyOn(cufeDecoder, 'decodificarQrDeFactura')
      .mockResolvedValue({ texto: 'crudo', payload });

    await adaptador.extract(documento);

    const [, opciones] = espiaFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(opciones.body))).toMatchObject({ qrPayload: payload });
  });

  it('omite qrPayload cuando el documento no traía un QR legible', async () => {
    espiaFetch.mockResolvedValue(respuesta(200, DATOS_VALIDOS));

    await adaptador.extract(documento);

    const [, opciones] = espiaFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(opciones.body))).not.toHaveProperty('qrPayload');
  });

  /**
   * Lo que de verdad importa de este adaptador: que la cola reintente lo que
   * vale reintentar y no queme una factura por un error permanente. La
   * clasificación no se duplica acá — se delega a `esErrorTransitorio`, que
   * mira el `status` del error. Estos tests verifican que el error lanzado
   * LLEGUE con la forma que ese clasificador entiende.
   */
  describe('clasificación de errores para la cola', () => {
    it.each([
      [422, false, 'el cuerpo no era lo que decía ser: reintentar daría igual'],
      [413, false, 'el archivo es demasiado grande: no cambia con el tiempo'],
      [400, false, 'petición mal formada'],
      [500, true, 'defecto del servicio: puede ser pasajero'],
      [502, true, 'el servicio no respondió'],
      [503, true, 'el servicio está arrancando o saturado'],
      [504, true, 'se agotó el tiempo'],
    ])('un %i se clasifica como transitorio=%s (%s)', async (estado, transitorio) => {
      espiaFetch.mockResolvedValue(respuesta(estado, { detail: 'algo' }));

      const error = await adaptador.extract(documento).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(Error);
      expect(esErrorTransitorio(error)).toBe(transitorio);
    });

    it('un fallo de red es transitorio', async () => {
      const red = new TypeError('fetch failed');
      (red as { cause?: unknown }).cause = Object.assign(new Error('connect'), {
        code: 'ECONNREFUSED',
      });
      espiaFetch.mockRejectedValue(red);

      const error = await adaptador.extract(documento).catch((e: unknown) => e);

      expect(esErrorTransitorio(error)).toBe(true);
    });

    it('un timeout es transitorio', async () => {
      espiaFetch.mockRejectedValue(Object.assign(new Error('abortado'), { name: 'AbortError' }));

      const error = await adaptador.extract(documento).catch((e: unknown) => e);

      expect(esErrorTransitorio(error)).toBe(true);
    });

    it('el mensaje del error nombra el estado y el detalle del servicio', async () => {
      espiaFetch.mockResolvedValue(respuesta(422, { detail: 'no se pudo decodificar' }));

      await expect(adaptador.extract(documento)).rejects.toThrow(/422.*no se pudo decodificar/);
    });
  });
});
