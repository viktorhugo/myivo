import { useState, type FormEvent } from 'react';
import { authClient } from '../../services/auth-client';
import { mensajeDeErrorApi } from '../../services/errores';
import CampoContraseña from '../../theme/CampoContraseña';
import MarcasEsquina from '../../theme/MarcasEsquina';
import type { TemaResuelto } from '../../theme/useTheme';

export function CambiarContrasena({ tema }: { tema: TemaResuelto }) {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [confirmacionTocada, setConfirmacionTocada] = useState(false);
  const [cambiando, setCambiando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cambiada, setCambiada] = useState(false);

  // Solo se avisa el desacuerdo después de que el usuario salió del campo de
  // confirmación (modern-web-guidance § validate-input-after-interaction) —
  // avisar mientras todavía está escribiendo la confirmación es prematuro.
  const noCoinciden = confirmacionTocada && confirmacion.length > 0 && nueva !== confirmacion;

  async function manejarSubmit(event: FormEvent) {
    event.preventDefault();
    if (nueva !== confirmacion) {
      setConfirmacionTocada(true);
      return;
    }
    setCambiando(true);
    setError(null);
    setCambiada(false);
    const { error: errorCambio } = await authClient.changePassword({
      currentPassword: actual,
      newPassword: nueva,
      revokeOtherSessions: true,
    });
    if (errorCambio) {
      setError(mensajeDeErrorApi(errorCambio, 'No se pudo cambiar la contraseña'));
    } else {
      setCambiada(true);
      setActual('');
      setNueva('');
      setConfirmacion('');
      setConfirmacionTocada(false);
    }
    setCambiando(false);
  }

  return (
    <form onSubmit={manejarSubmit} className="card" style={{ padding: '14px 16px', marginTop: 16 }}>
      <MarcasEsquina />
      <p className="kicker" style={{ margin: 0, color: 'var(--color-acento-kicker)' }}>
        Cambiar contraseña
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
        <CampoContraseña
          tema={tema}
          etiqueta="Contraseña actual"
          valor={actual}
          onCambiar={setActual}
          autoComplete="current-password"
        />
        <CampoContraseña
          tema={tema}
          etiqueta="Contraseña nueva"
          valor={nueva}
          onCambiar={setNueva}
          autoComplete="new-password"
          minLength={8}
          descripcion="Ocho caracteres o más."
        />
        <CampoContraseña
          tema={tema}
          etiqueta="Confirmar contraseña nueva"
          valor={confirmacion}
          onCambiar={setConfirmacion}
          autoComplete="new-password"
          minLength={8}
          onBlur={() => setConfirmacionTocada(true)}
        />
      </div>
      {noCoinciden && (
        <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
          Las contraseñas no coinciden.
        </p>
      )}

      {error && (
        <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-fallida-fg)' }}>
          {error}
        </p>
      )}
      {cambiada && (
        <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--color-estado-extraida-fg)' }}>
          Contraseña actualizada.
        </p>
      )}
      <button
        type="submit"
        className="btn-primary"
        disabled={cambiando}
        style={{ display: 'block', marginTop: 10, padding: '9px 18px' }}
      >
        {cambiando ? 'Cambiando…' : 'Cambiar contraseña'}
      </button>
    </form>
  );
}
