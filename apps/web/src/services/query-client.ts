import { QueryClient } from '@tanstack/react-query';
import { ErrorApi } from './api';

function debeReintentar(intentos: number, error: unknown): boolean {
  // Client errors (bad request, auth, not found) will not fix themselves on retry.
  if (error instanceof ErrorApi && error.status >= 400 && error.status < 500) {
    return false;
  }
  return intentos < 3;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: debeReintentar,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
    mutations: {
      retry: false,
    },
  },
});
