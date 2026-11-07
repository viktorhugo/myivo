import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import { ENVIADOR_CORREO, crearEnviadorCorreo } from './enviador-correo';
import { NotificacionesService } from './notificaciones.service';

// @Global(): CuentaEliminacionService (auth) y PurgaCuentasService (purga-cuentas)
// la inyectan sin importar este módulo explícitamente — mismo patrón que
// PrismaModule/AuthModule. ENVIADOR_CORREO también lo usa AuthModule para los
// correos de Better Auth: una sola instancia, así los tests ven todos los envíos.
@Global()
@Module({
  providers: [
    {
      provide: ENVIADOR_CORREO,
      useFactory: (configService: ConfigService<Env, true>) =>
        crearEnviadorCorreo({
          EMAIL_TRANSPORTE: configService.get('EMAIL_TRANSPORTE', { infer: true }),
          RESEND_API_KEY: configService.get('RESEND_API_KEY', { infer: true }),
          EMAIL_FROM: configService.get('EMAIL_FROM', { infer: true }),
        }),
      inject: [ConfigService],
    },
    NotificacionesService,
  ],
  exports: [ENVIADOR_CORREO, NotificacionesService],
})
export class NotificacionesModule {}
