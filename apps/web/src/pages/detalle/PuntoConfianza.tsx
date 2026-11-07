/** Debe coincidir con UMBRAL_CONFIANZA_BAJA en packages/domain/src/tax-rules/cuadre-monetario.ts. */
const UMBRAL_CONFIANZA_BAJA = 0.7;

export function colorConfianza(valor: number | undefined): string {
  if (valor === undefined) {
    return 'var(--color-text-muted)';
  }
  if (valor < UMBRAL_CONFIANZA_BAJA) {
    return 'var(--color-estado-fallida-fg)';
  }
  if (valor < 0.9) {
    return 'var(--color-estado-revision-fg)';
  }
  return 'var(--color-estado-extraida-fg)';
}

/**
 * Shape carries the same tier as the color, so someone who can't tell the
 * colors apart (or a grayscale screenshot) still reads "baja" as a square,
 * not just a duller dot — alta/media only differ in fill vs. outline because
 * a shape change between those two read as a change in meaning, not degree.
 */
function formaConfianza(valor: number | undefined): { radio: string; relleno: boolean } {
  if (valor === undefined) {
    return { radio: '50%', relleno: false };
  }
  if (valor < UMBRAL_CONFIANZA_BAJA) {
    return { radio: '1px', relleno: true };
  }
  if (valor < 0.9) {
    return { radio: '50%', relleno: false };
  }
  return { radio: '50%', relleno: true };
}

export function PuntoConfianza({ valor }: { valor: number | undefined }) {
  const titulo = valor === undefined ? 'Sin dato de confianza' : `Confianza: ${Math.round(valor * 100)}%`;
  const color = colorConfianza(valor);
  const { radio, relleno } = formaConfianza(valor);
  return (
    <span
      title={titulo}
      aria-label={titulo}
      style={{
        display: 'inline-block',
        width: 6,
        height: 6,
        borderRadius: radio,
        flex: 'none',
        boxSizing: 'border-box',
        backgroundColor: relleno ? color : 'transparent',
        border: relleno ? undefined : `1.5px solid ${color}`,
      }}
    />
  );
}

export function LeyendaConfianza() {
  return (
    <div
      style={{
        display: 'flex',
        gap: 12,
        fontSize: 10,
        color: 'var(--color-text-secundario)',
        padding: '10px 2px 0',
      }}
    >
      <span>Confianza:</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <PuntoConfianza valor={0.95} /> alta
      </span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <PuntoConfianza valor={0.8} /> media
      </span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <PuntoConfianza valor={0.5} /> baja
      </span>
    </div>
  );
}
