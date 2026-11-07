import { authClient } from '../services/auth-client';
import { obtenerIcono } from '../theme/iconos';
import type { TemaResuelto } from '../theme/useTheme';
import { CambiarContrasena } from './cuenta-propia/CambiarContrasena';
import { EliminarCuenta } from './cuenta-propia/EliminarCuenta';
import { botonIcono } from './cuenta-propia/estilos';
import { IdentificacionTributaria } from './cuenta-propia/IdentificacionTributaria';
import { Passkeys } from './cuenta-propia/Passkeys';
import { VerificacionDosPasos } from './cuenta-propia/VerificacionDosPasos';

/** US2 (spec.md) — cambiar contraseña propia + configurar la identificación tributaria propia, sin depender de MIS_IDENTIFICACIONES ni de que alguien más edite un archivo. */
export default function CuentaPropia({ tema, onVolver }: { tema: TemaResuelto; onVolver: () => void }) {
  const { data: sesion } = authClient.useSession();
  const dosPasosActivo = sesion?.user.twoFactorEnabled ?? false;

  const IconoVolver = obtenerIcono('volver', tema);
  const grosorTrazo = tema === 'nocturne' ? 1.7 : 1.5;

  return (
    <section style={{ padding: '8px 20px 40px', fontFamily: 'var(--font-body)', maxWidth: 480 }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" onClick={onVolver} aria-label="Volver al listado" style={botonIcono}>
          <IconoVolver size={20} strokeWidth={grosorTrazo} />
        </button>
        <h1 tabIndex={-1} className="heading titulo-pantalla" style={{ margin: 0, fontSize: tema === 'nocturne' ? 21 : 24 }}>
          Mi cuenta
        </h1>
      </header>

      <IdentificacionTributaria />
      <CambiarContrasena tema={tema} />
      <VerificacionDosPasos tema={tema} activa={dosPasosActivo} />
      <Passkeys tema={tema} />
      <EliminarCuenta tema={tema} correoCuenta={sesion?.user.email} />
    </section>
  );
}
