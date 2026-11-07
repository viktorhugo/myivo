import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { Auth } from '../auth';
import { SessionUsuarioGuard } from './session-usuario.guard';

function contexto(path: string, request: Record<string, unknown> = {}): ExecutionContext {
  const req = { path, headers: {}, ...request };
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

function authCon(sesion: unknown): Auth {
  return { api: { getSession: () => Promise.resolve(sesion) } } as unknown as Auth;
}

describe('SessionUsuarioGuard', () => {
  it('responds 401 when there is no session', async () => {
    const guard = new SessionUsuarioGuard(authCon(null));
    await expect(guard.canActivate(contexto('/invoices'))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('responds 403 for an account with a scheduled deletion outside the allowed routes', async () => {
    const guard = new SessionUsuarioGuard(
      authCon({ user: { id: 'u1', eliminacionProgramadaPara: new Date() } }),
    );
    await expect(guard.canActivate(contexto('/invoices'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a scheduled-deletion account reach the deletion status route', async () => {
    const req: Record<string, unknown> = {};
    const guard = new SessionUsuarioGuard(
      authCon({ user: { id: 'u1', eliminacionProgramadaPara: new Date() } }),
    );
    await expect(guard.canActivate(contexto('/cuenta/eliminacion', req))).resolves.toBe(true);
  });

  it('exposes usuarioId for an active session', async () => {
    const req: Record<string, unknown> = {};
    const guard = new SessionUsuarioGuard(authCon({ user: { id: 'u1', eliminacionProgramadaPara: null } }));
    const ctx = contexto('/invoices', req);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect((ctx.switchToHttp().getRequest() as { usuarioId?: string }).usuarioId).toBe('u1');
  });
});
