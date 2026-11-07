import { useCallback, useEffect, useState } from 'react';

interface EstadoHistorial<V> {
  vista: V;
  profundidad: number;
}

function leerEstado<V>(): EstadoHistorial<V> | null {
  const estado = window.history.state as Partial<EstadoHistorial<V>> | null;
  return estado && estado.vista !== undefined && typeof estado.profundidad === 'number'
    ? (estado as EstadoHistorial<V>)
    : null;
}

/**
 * Screen state mirrored into `history` so the browser/OS back action (Android
 * back button, browser back, iOS swipe when the WebView allows it) returns to
 * the previous screen instead of leaving the app. No router dependency: the
 * app has a handful of screens and no deep links.
 */
export function useNavegacion<V>(inicial: V) {
  const [estado, setEstado] = useState<EstadoHistorial<V>>(() => leerEstado<V>() ?? { vista: inicial, profundidad: 0 });

  useEffect(() => {
    window.history.replaceState(estado, '');
    function manejarPopState(evento: PopStateEvent) {
      const anterior = (evento.state as EstadoHistorial<V> | null) ?? { vista: inicial, profundidad: 0 };
      setEstado(anterior);
    }
    window.addEventListener('popstate', manejarPopState);
    return () => window.removeEventListener('popstate', manejarPopState);
    // Registered once: `inicial` is a constant screen and `estado` only seeds the first entry.
  }, []);

  const navegar = useCallback((vista: V) => {
    setEstado((actual) => {
      const siguiente = { vista, profundidad: actual.profundidad + 1 };
      window.history.pushState(siguiente, '');
      return siguiente;
    });
  }, []);

  /** Goes back one screen; with nothing to go back to, replaces with `destino`. */
  const volver = useCallback(
    (destino: V) => {
      if (estado.profundidad > 0) {
        window.history.back();
        return;
      }
      const reemplazo = { vista: destino, profundidad: 0 };
      window.history.replaceState(reemplazo, '');
      setEstado(reemplazo);
    },
    [estado.profundidad],
  );

  /** Resets to `vista` as the root entry (e.g. after sign-out). */
  const reiniciar = useCallback((vista: V) => {
    const raiz = { vista, profundidad: 0 };
    window.history.replaceState(raiz, '');
    setEstado(raiz);
  }, []);

  return { vista: estado.vista, navegar, volver, reiniciar };
}
