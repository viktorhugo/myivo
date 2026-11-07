import {
  ErrorEnvioCorreo,
  MemoriaEnviadorCorreo,
  ResendEnviadorCorreo,
  crearEnviadorCorreo,
  type ClienteResend,
} from './enviador-correo';

const mensaje = { destino: 'a@b.co', asunto: 'Asunto', html: '<p>hola</p>' };

describe('ResendEnviadorCorreo', () => {
  it('throws when Resend returns an error instead of failing silently', async () => {
    const cliente: ClienteResend = {
      emails: { send: () => Promise.resolve({ data: null, error: { message: 'domain not verified', name: 'validation_error' } }) },
    };
    const enviador = new ResendEnviadorCorreo(cliente, 'Cufeo <no-reply@cufeo.test>');
    await expect(enviador.enviar(mensaje)).rejects.toBeInstanceOf(ErrorEnvioCorreo);
  });

  it('sends with the configured sender', async () => {
    const enviados: unknown[] = [];
    const cliente: ClienteResend = {
      emails: {
        send: (payload) => {
          enviados.push(payload);
          return Promise.resolve({ data: { id: '1' }, error: null });
        },
      },
    };
    await new ResendEnviadorCorreo(cliente, 'Cufeo <no-reply@cufeo.test>').enviar(mensaje);
    expect(enviados).toEqual([
      { from: 'Cufeo <no-reply@cufeo.test>', to: 'a@b.co', subject: 'Asunto', html: '<p>hola</p>' },
    ]);
  });
});

describe('MemoriaEnviadorCorreo', () => {
  it('keeps every sent message for assertions', async () => {
    const enviador = new MemoriaEnviadorCorreo();
    await enviador.enviar(mensaje);
    expect(enviador.enviados).toEqual([mensaje]);
  });
});

describe('crearEnviadorCorreo', () => {
  it('selects the in-memory transport for EMAIL_TRANSPORTE=memoria', () => {
    expect(
      crearEnviadorCorreo({ EMAIL_TRANSPORTE: 'memoria', RESEND_API_KEY: 'x', EMAIL_FROM: 'y' }),
    ).toBeInstanceOf(MemoriaEnviadorCorreo);
  });

  it('defaults to Resend', () => {
    expect(
      crearEnviadorCorreo({ EMAIL_TRANSPORTE: 'resend', RESEND_API_KEY: 'x', EMAIL_FROM: 'y' }),
    ).toBeInstanceOf(ResendEnviadorCorreo);
  });
});
