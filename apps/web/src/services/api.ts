import { Capacitor } from '@capacitor/core';
import { authClient, borrarTokenBearer, leerTokenBearer } from './auth-client';
import { API_BASE_URL } from './config';
import { mensajeDeErrorApi, mensajeDeFalloDeRed, type DetalleErrorApi } from './errores';

/** HTTP error from the API, with the user-facing message already mapped. */
export class ErrorApi extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(mensaje: string, status: number, code?: string) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.status = status;
    this.code = code;
  }

  /** 401 — no session or expired; distinct from 403 (account blocked by a scheduled deletion). */
  get esSesionExpirada(): boolean {
    return this.status === 401;
  }
}

async function sesionExpirada(): Promise<void> {
  // A stale native token would keep being sent; clearing it and re-signalling
  // the session makes useSession() resolve to null and App.tsx shows Login.
  if (Capacitor.isNativePlatform()) {
    await borrarTokenBearer();
  }
  authClient.$store.notify('$sessionSignal');
}

/**
 * Single entry point for every REST call. On native, WebKit drops the session
 * cookie (ITP), so the Better Auth bearer token must ride on every request,
 * not only on Better Auth's own client.
 */
export async function apiFetch(ruta: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (Capacitor.isNativePlatform()) {
    const token = await leerTokenBearer();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${ruta}`, { ...init, headers, credentials: 'include' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new ErrorApi(mensajeDeFalloDeRed(), 0);
  }

  if (response.status === 401) {
    await sesionExpirada();
  }
  return response;
}

async function errorDesdeRespuesta(response: Response, mensajePorDefecto: string): Promise<ErrorApi> {
  const esJson = response.headers.get('content-type')?.includes('application/json') ?? false;
  const cuerpo: DetalleErrorApi | null = esJson ? await response.json().catch(() => null) : null;
  const mensaje = mensajeDeErrorApi({ ...cuerpo, status: response.status }, mensajePorDefecto);
  return new ErrorApi(mensaje, response.status, cuerpo?.code);
}

/** Parses a JSON response or throws an `ErrorApi` with a user-facing message. */
export async function parsearRespuesta<T>(response: Response, mensajePorDefecto = `Error ${response.status}`): Promise<T> {
  if (!response.ok) {
    throw await errorDesdeRespuesta(response, mensajePorDefecto);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

export async function apiJson<T>(ruta: string, init: RequestInit = {}): Promise<T> {
  return parsearRespuesta<T>(await apiFetch(ruta, init));
}

export async function apiBlob(ruta: string, init: RequestInit = {}): Promise<Blob> {
  const response = await apiFetch(ruta, init);
  if (!response.ok) {
    throw await errorDesdeRespuesta(response, `Error ${response.status}`);
  }
  return response.blob();
}

export function cuerpoJson(datos: unknown): Pick<RequestInit, 'body' | 'headers'> {
  return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) };
}
