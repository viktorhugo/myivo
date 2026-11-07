import { idDeSolicitud } from './request-id';

describe('idDeSolicitud', () => {
  it('reuses a well-formed incoming x-request-id', () => {
    expect(idDeSolicitud('abc-123_X.y')).toBe('abc-123_X.y');
  });

  it.each([undefined, '', 'con espacios', 'a\nb', 'x'.repeat(200), ['a', 'b']])(
    'generates a fresh id for an unusable header (%p)',
    (cabecera) => {
      const id = idDeSolicitud(cabecera);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    },
  );
});
