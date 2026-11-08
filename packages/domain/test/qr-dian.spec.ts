import { parsearPayloadQrDian } from '../src/tax-rules/qr-dian';

const CUFE_EJEMPLO = 'e5bac48e354bc907bccff0ea7d45fbf784f0a8e7243b58337361e1fbd430489d';

/**
 * Payload de campos clave-valor del Anexo Técnico 1.9 de la DIAN. `ValOtroIm`
 * trae un espacio después de los dos puntos en el ejemplo oficial — es
 * deliberado, no una errata de este test.
 */
const PAYLOAD_CAMPOS = [
  'NumFac:323200000129',
  'FecFac:2019-16-01',
  'HorFac:10:53:10-05:00',
  'NitFac:700085371',
  'DocAdq:800199436',
  'ValFac:1500000.00',
  'ValIva:285000.00',
  'ValOtroIm: 0.00',
  `ValTolFac:1785000.00`,
  `CUFE:${CUFE_EJEMPLO}`,
].join('\n');

const URL_CONSULTA = `https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=${CUFE_EJEMPLO}`;

describe('parsearPayloadQrDian', () => {
  describe('payload de campos clave-valor', () => {
    it('extrae los diez campos del anexo con sus valores', () => {
      const { campos } = parsearPayloadQrDian(PAYLOAD_CAMPOS);

      expect(campos).toEqual({
        NumFac: '323200000129',
        FecFac: '2019-16-01',
        HorFac: '10:53:10-05:00',
        NitFac: '700085371',
        DocAdq: '800199436',
        ValFac: '1500000.00',
        ValIva: '285000.00',
        ValOtroIm: '0.00',
        ValTolFac: '1785000.00',
        CUFE: CUFE_EJEMPLO,
      });
    });

    it('resuelve el CUFE desde el campo CUFE, no desde el texto completo', () => {
      expect(parsearPayloadQrDian(PAYLOAD_CAMPOS).cufe).toBe(CUFE_EJEMPLO);
    });

    it('no parte el valor de HorFac aunque contenga dos puntos', () => {
      expect(parsearPayloadQrDian(PAYLOAD_CAMPOS).campos.HorFac).toBe('10:53:10-05:00');
    });

    it('acepta CUDE en vez de CUFE (nota de ajuste y documento soporte)', () => {
      const { cufe, campos } = parsearPayloadQrDian(`NumFac:NC-1\nCUDE:${CUFE_EJEMPLO}`);
      expect(cufe).toBe(CUFE_EJEMPLO);
      expect(campos.CUDE).toBe(CUFE_EJEMPLO);
    });
  });

  describe('payload mixto: campos más la URL de consulta', () => {
    const mixto = `${PAYLOAD_CAMPOS}\n${URL_CONSULTA}`;

    it('separa la URL de consulta de los campos', () => {
      const resultado = parsearPayloadQrDian(mixto);
      expect(resultado.urlConsulta).toBe(URL_CONSULTA);
      expect(Object.keys(resultado.campos)).toHaveLength(10);
    });

    it('resuelve el mismo CUFE que el payload sin URL', () => {
      expect(parsearPayloadQrDian(mixto).cufe).toBe(CUFE_EJEMPLO);
    });
  });

  describe('payload de solo URL (emisores que no imprimen los campos)', () => {
    it('resuelve el CUFE desde el query param documentkey', () => {
      const resultado = parsearPayloadQrDian(URL_CONSULTA);
      expect(resultado.cufe).toBe(CUFE_EJEMPLO);
      expect(resultado.urlConsulta).toBe(URL_CONSULTA);
      expect(resultado.campos).toEqual({});
    });

    it('resuelve el CUFE desde el query param cufe', () => {
      const url = `https://catalogo-vpfe.dian.gov.co/document/searchqr?cufe=${CUFE_EJEMPLO}`;
      expect(parsearPayloadQrDian(url).cufe).toBe(CUFE_EJEMPLO);
    });
  });

  describe('payload de solo el CUFE suelto', () => {
    it('toma el texto completo como CUFE', () => {
      const resultado = parsearPayloadQrDian(CUFE_EJEMPLO);
      expect(resultado.cufe).toBe(CUFE_EJEMPLO);
      expect(resultado.urlConsulta).toBeNull();
    });

    it('ignora espacios alrededor', () => {
      expect(parsearPayloadQrDian(`  ${CUFE_EJEMPLO}\n`).cufe).toBe(CUFE_EJEMPLO);
    });
  });

  describe('payloads que no identifican ningún documento', () => {
    it('devuelve cufe null para texto vacío', () => {
      expect(parsearPayloadQrDian('')).toEqual({ campos: {}, urlConsulta: null, cufe: null });
    });

    it('devuelve cufe null para un QR de varias líneas sin campo CUFE ni URL', () => {
      // Antes de este parser, `extraerCufeDeTexto` guardaba el blob entero
      // como CUFE: un valor de cientos de caracteres que nunca podría
      // conciliar contra la DIAN. Mejor null explícito que un CUFE falso.
      expect(parsearPayloadQrDian('NumFac:323200000129\nNitFac:700085371').cufe).toBeNull();
    });

    it('no toma como CUFE un texto suelto que no tiene su forma', () => {
      expect(parsearPayloadQrDian('gracias por su compra').cufe).toBeNull();
    });
  });
});
