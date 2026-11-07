import { rastreadorPorUsuario } from './throttle-por-usuario';

describe('rastreadorPorUsuario', () => {
  it('keys by account once the session guard set usuarioId', () => {
    expect(rastreadorPorUsuario({ usuarioId: 'u1', ip: '1.2.3.4' })).toBe('usuario:u1');
  });

  it('falls back to the IP without a session', () => {
    expect(rastreadorPorUsuario({ ip: '1.2.3.4' })).toBe('ip:1.2.3.4');
  });
});
