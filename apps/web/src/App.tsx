import { lazy, Suspense, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Captura from './pages/Captura';
import Detalle from './pages/Detalle';
import EliminacionProgramada from './pages/EliminacionProgramada';
import Listado, { type FiltrosListadoIniciales } from './pages/Listado';
import Login from './pages/Login';

// Lazy: screens reached only through an explicit tap from Listado, not part
// of the everyday capture→listado→detalle loop — their code ships in a
// separate chunk the first time someone actually opens one.
const ConciliacionDian = lazy(() => import('./pages/ConciliacionDian'));
const CuentaPropia = lazy(() => import('./pages/CuentaPropia'));
const ReporteAnual = lazy(() => import('./pages/ReporteAnual'));
import SelectorTema from './theme/SelectorTema';
import { useTheme } from './theme/useTheme';
import { authClient } from './services/auth-client';
import { mensajeDeErrorApi } from './services/errores';
import { obtenerEstadoEliminacionCuenta } from './services/cuenta';
import { useEnLinea } from './utils/conexion';
import { useNavegacion } from './hooks/useNavegacion';

type Vista =
  | { tipo: 'listado'; filtrosIniciales?: FiltrosListadoIniciales }
  | { tipo: 'captura' }
  | { tipo: 'detalle'; facturaId: string }
  | { tipo: 'conciliacion-dian' }
  | { tipo: 'reporte-anual' }
  | { tipo: 'cuenta-propia' };

const VISTA_INICIAL: Vista = { tipo: 'listado' };

export default function App() {
  const { vista, navegar, volver, reiniciar } = useNavegacion<Vista>(VISTA_INICIAL);
  const volverAtras = () => volver(VISTA_INICIAL);
  const queryClient = useQueryClient();
  const enLinea = useEnLinea();
  const { data: sesion, isPending: sesionPendiente, isRefetching: sesionRefetching } = authClient.useSession();
  const { preferencia, temaResuelto, setPreferencia } = useTheme();

  // specs/008-borrado-cuenta (US2): `undefined` = todavía sin consultar;
  // `null` = cuenta activa; una fecha = eliminación programada en curso.
  // El guard (SessionUsuarioGuard) ya rechaza cualquier otra ruta mientras
  // esto esté fijado, así que la app NUNCA debe mostrar el shell normal sin
  // haber confirmado primero que no hay una eliminación en curso.
  const [eliminacionProgramadaPara, setEliminacionProgramadaPara] = useState<string | null | undefined>(undefined);

  const usuarioId = sesion?.user.id;
  useEffect(() => {
    // Another account (or none) must never see the previous account's cached data or screen.
    queryClient.clear();
    reiniciar(VISTA_INICIAL);
    if (!usuarioId) {
      setEliminacionProgramadaPara(undefined);
      return;
    }
    obtenerEstadoEliminacionCuenta()
      .then(setEliminacionProgramadaPara)
      .catch(() => setEliminacionProgramadaPara(null));
    // Depende del id, no del objeto `sesion` completo — evita refetchear en
    // cada re-render incidental si la referencia que da useSession() cambia
    // sin que la identidad de la cuenta logueada cambie.
  }, [usuarioId, queryClient, reiniciar]);

  // Un lector de pantalla nunca se entera de que "cambió de pantalla" si el
  // foco se queda en el botón que se tocó para navegar — cada `<h1>` de
  // pantalla tiene tabIndex={-1} (foco programático, no por Tab) para esto.
  // Nota: en la primerísima vez que se abre una pantalla con React.lazy
  // (ConciliacionDian/ReporteAnual/CuentaPropia), este efecto corre antes de
  // que el chunk cargue y el <h1> real exista — no mueve el foco esa vez,
  // pero sí en cualquier navegación posterior a la misma pantalla.
  useEffect(() => {
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [vista.tipo]);

  // `isRefetching`, no solo `isPending`: better-auth marca `isPending: true` en
  // CUALQUIER refetch mientras `data` siga en `null` (p. ej. el refetch que se
  // dispara solo tras un signUp/signIn, sin importar que ya haya una sesión
  // real) — sin excluir el refetch acá, cada signUp hacía que esto devolviera
  // `null`, desmontando Login.tsx y perdiendo su estado (el "Verifica tu
  // correo" nunca llegaba a mostrarse). `isPending` sin filtrar solo debe
  // bloquear la primerísima carga, no cada mutación de auth subsiguiente.
  if (sesionPendiente && !sesionRefetching) {
    // FR-007 (specs/009): sin conexión, la sesión queda "pendiente" para siempre —
    // sin esto, la primera apertura offline se queda en una pantalla en blanco.
    if (!enLinea) {
      return (
        <main style={{ maxWidth: 430, margin: '0 auto', padding: '40dvh 20px 0', textAlign: 'center' }}>
          <p style={{ fontFamily: 'var(--font-body)', color: 'var(--color-text)' }}>
            Sin conexión a internet. Cufeo necesita conexión para iniciar — probá de nuevo cuando vuelvas a tener señal.
          </p>
        </main>
      );
    }
    return null;
  }

  if (!sesion) {
    return <Login tema={temaResuelto} />;
  }

  if (eliminacionProgramadaPara === undefined) {
    return null;
  }

  if (eliminacionProgramadaPara !== null) {
    return (
      <EliminacionProgramada
        tema={temaResuelto}
        eliminacionProgramadaPara={eliminacionProgramadaPara}
        onCancelada={() => setEliminacionProgramadaPara(null)}
      />
    );
  }

  return (
    /* La barra de chrome (tema + salir) es `sticky`, no `fixed`: así ocupa su
       propio espacio en el flujo y nunca se encima con el encabezado de cada
       pantalla, sin depender de que el padding del contenedor la compense.
       max-width/margin: la columna de contenido nunca se estira más allá del
       ancho del diseño de referencia, incluso en una ventana de escritorio. */
    <main style={{ maxWidth: 430, margin: '0 auto', position: 'relative' }}>
      <div
        style={{
          position: 'sticky',
          top: 0,
          minHeight: 44,
          zIndex: 10,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          justifyContent: 'flex-end',
          // Sin esto, en un iPhone real (empaquetado con Capacitor, no en el
          // navegador) esta barra queda debajo de la barra de estado del
          // sistema (hora/señal/batería) — el WebView dibuja borde a borde
          // por defecto. `env()` necesita `viewport-fit=cover` en el
          // <meta viewport> de index.html para devolver un valor real en vez
          // de 0 — ya está puesto ahí.
          padding: 'calc(env(safe-area-inset-top) + 8px) 20px 8px',
          background: 'var(--color-bg)',
          boxSizing: 'border-box',
        }}
      >
        <SelectorTema preferencia={preferencia} onCambiar={setPreferencia} />
        {/* Omitido en la propia pantalla "Mi cuenta" — llevaría ahí mismo. */}
        {vista.tipo !== 'cuenta-propia' && (
          <button
            type="button"
            onClick={() => navegar({ tipo: 'cuenta-propia' })}
            style={{
              fontFamily: 'var(--font-body)',
              fontSize: 12,
              background: 'transparent',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-button)',
              padding: '6px 10px',
              cursor: 'pointer',
            }}
          >
            Mi cuenta
          </button>
        )}
        <button
          type="button"
          onClick={async () => {
            // Sin chequear `error`, un fallo (red, origin, lo que sea) no daba
            // ninguna señal — quedaba indistinguible de "no hice nada".
            const { error } = await authClient.signOut();
            if (error) {
              window.alert(mensajeDeErrorApi(error, 'No se pudo cerrar la sesión'));
            }
          }}
          style={{
            fontFamily: 'var(--font-body)',
            fontSize: 12,
            background: 'transparent',
            color: 'var(--color-text)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-button)',
            padding: '6px 10px',
            cursor: 'pointer',
          }}
        >
          Salir
        </button>
      </div>
      {vista.tipo === 'captura' && (
        <Captura
          tema={temaResuelto}
          onSeleccionar={(facturaId) => navegar({ tipo: 'detalle', facturaId })}
          onVolver={() => volverAtras()}
        />
      )}
      {vista.tipo === 'detalle' && (
        <Detalle
          tema={temaResuelto}
          facturaId={vista.facturaId}
          onVolver={() => volverAtras()}
        />
      )}
      {vista.tipo === 'listado' && (
        <Listado
          tema={temaResuelto}
          filtrosIniciales={vista.filtrosIniciales}
          onAbrirFactura={(facturaId) => navegar({ tipo: 'detalle', facturaId })}
          onCapturar={() => navegar({ tipo: 'captura' })}
          onConciliarDian={() => navegar({ tipo: 'conciliacion-dian' })}
          onAbrirReporte={() => navegar({ tipo: 'reporte-anual' })}
        />
      )}
      {vista.tipo === 'conciliacion-dian' && (
        <Suspense fallback={<CargandoPantalla />}>
          <ConciliacionDian tema={temaResuelto} onVolver={() => volverAtras()} />
        </Suspense>
      )}
      {vista.tipo === 'reporte-anual' && (
        <Suspense fallback={<CargandoPantalla />}>
          <ReporteAnual
            tema={temaResuelto}
            onVolver={() => volverAtras()}
            onAbrirListado={(filtrosIniciales) => navegar({ tipo: 'listado', filtrosIniciales })}
          />
        </Suspense>
      )}
      {vista.tipo === 'cuenta-propia' && (
        <Suspense fallback={<CargandoPantalla />}>
          <CuentaPropia tema={temaResuelto} onVolver={() => volverAtras()} />
        </Suspense>
      )}
    </main>
  );
}

function CargandoPantalla() {
  return <p style={{ padding: 20, fontFamily: 'var(--font-body)', color: 'var(--color-text-muted)' }}>Cargando…</p>;
}
