import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.cufeo.app',
  appName: 'Cufeo',
  webDir: 'dist',
  plugins: {
    // specs/009: la cookie de sesión llegaba perfecta (Secure; SameSite=None,
    // confirmado con curl) pero WebKit igual la descartaba — es Intelligent
    // Tracking Prevention bloqueando la cookie "de terceros" del dominio de
    // la API, algo propio de WebKit/Safari, no de SameSite/Secure. Esto hace
    // que fetch()/XHR corran por la red NATIVA de iOS en vez de la del
    // WebView, que no tiene esa restricción (mecanismo oficial de Capacitor
    // para este problema puntual).
    // El diagnóstico temporal (apagarlo para aislar si el TLS error venía de
    // acá) confirmó el efecto colateral esperado: sin esto, signIn.email()
    // no tira ningún error (la request se completa igual), pero ITP
    // descarta la cookie de sesión y la pantalla de login se queda como si
    // nada hubiera pasado. El túnel viejo (tunnelmole) resultó ser el
    // sospechoso real del TLS roto — ver cloudflared como reemplazo.
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
