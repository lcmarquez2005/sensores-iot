/**
 * Configuración centralizada de la aplicación Sensorial IoT (Práctica 5.2).
 * No contiene secretos, contraseñas ni tokens privilegiados.
 */

export const STORAGE_KEY = 'SENSORES_IOT_P5_2_SETTINGS_V1';

/**
 * Catálogo real de referencia basado en la tabla `comandos` del vehículo 1 en RDS.
 * En modo REAL conectado, la aplicación consulta GET /vehiculos/{id}/comandos.
 */
export const DEFAULT_COMMAND_CATALOG = Object.freeze([
  { id_comando: 1, nombre: 'AVANZAR', codigo: 1, descripcion: 'Mover el vehículo hacia adelante', activo: true },
  { id_comando: 2, nombre: 'RETROCEDER', codigo: 2, descripcion: 'Mover el vehículo hacia atrás', activo: true },
  { id_comando: 3, nombre: 'GIRAR_IZQUIERDA', codigo: 3, descripcion: 'Giro de orugas hacia la izquierda', activo: true },
  { id_comando: 4, nombre: 'GIRAR_DERECHA', codigo: 4, descripcion: 'Giro de orugas hacia la derecha', activo: true },
  { id_comando: 5, nombre: 'SUBIR_BRAZO', codigo: 5, descripcion: 'Subir pala / brazo', activo: true },
  { id_comando: 6, nombre: 'BAJAR_BRAZO', codigo: 6, descripcion: 'Bajar pala / brazo', activo: true },
  { id_comando: 7, nombre: 'ABRIR_PALA', codigo: 7, descripcion: 'Rotar cabina derecha / abrir pala', activo: true },
  { id_comando: 8, nombre: 'CERRAR_PALA', codigo: 8, descripcion: 'Rotar cabina izquierda / cerrar pala', activo: true },
  { id_comando: 9, nombre: 'DETENER', codigo: 9, descripcion: 'Detener cualquier movimiento', activo: true },
  { id_comando: 11, nombre: 'ENCENDER', codigo: 10, descripcion: 'Encender el vehículo o sistema', activo: true },
  { id_comando: 12, nombre: 'TOGGLE_MUSIC', codigo: 11, descripcion: 'Alternar reproducción de música', activo: true },
  { id_comando: 13, nombre: 'TOGGLE_LIGHT', codigo: 12, descripcion: 'Alternar luces del vehículo', activo: true },
]);

export const DEFAULT_SENSOR_CONFIG = Object.freeze({
  // Orientación (grados)
  trackDeadZoneDeg: 10,
  cabinDeadZoneDeg: 15,
  hysteresisDeg: 3,
  maxValidTiltDeg: 85,
  orientationLowPassAlpha: 0.35,
  invertForwardSign: false,
  invertTurnSign: false,
  invertCabinSign: false,

  // Temporización y arbitraje
  dwellMs: 250,
  staleTimeoutMs: 600,

  // Sacudida vertical (m/s² y ms)
  shakeThresholdMs2: 5.0,
  shakeBrakeRatio: 0.45,
  shakeMinWindowMs: 100,
  shakeMaxWindowMs: 300,
  shakeLockoutMs: 800,
  shakePulseMs: 500,
  gravityLowPassAlpha: 0.8,
  minGravityWarmupSamples: 8,
});

export const DEFAULT_NETWORK_CONFIG = Object.freeze({
  vehicleId: 1,
  originTag: 'SENSORES_MOVIL',
  requestTimeoutMs: 6000,
  healthPollIntervalMs: 12000,
  wsReconnectBaseMs: 2000,
  wsReconnectMaxMs: 30000,
  wsReconnectMaxAttempts: 8,
  wsHeartbeatMs: 15000,
});

/**
 * Detecta la URL base REST segura por defecto según el entorno.
 * En GitHub Pages (HTTPS público) apunta directamente a AWS EC2 HTTPS.
 * En localhost usa /api (proxy de dev-server.mjs).
 */
export function getDefaultApiBaseUrl() {
  if (typeof window === 'undefined') return 'https://54.82.137.170';
  const { hostname, protocol } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return '/api';
  }
  return protocol === 'https:' ? 'https://54.82.137.170' : '/api';
}

export function getDefaultWsBaseUrl() {
  return 'wss://54.82.137.170';
}

/**
 * Valida y normaliza configuración de red evitando mixed content e IDs inválidos.
 */
export function validateNetworkSettings(
  input = {},
  pageProtocol = typeof window !== 'undefined' ? window.location.protocol : 'https:',
) {
  const vehicleId = Number(input.vehicleId ?? DEFAULT_NETWORK_CONFIG.vehicleId);
  if (!Number.isInteger(vehicleId) || vehicleId < 1) {
    throw new Error('El ID de vehículo debe ser un entero positivo (>= 1).');
  }

  const rawApi = String(input.apiBaseUrl ?? getDefaultApiBaseUrl()).trim().replace(/\/+$/, '');
  const rawWs = String(input.wsBaseUrl ?? getDefaultWsBaseUrl()).trim().replace(/\/+$/, '');

  if (!rawApi) {
    throw new Error('La URL base de la API REST no puede estar vacía.');
  }

  if (!rawApi.startsWith('/')) {
    let parsedApi;
    try {
      parsedApi = new URL(rawApi);
    } catch {
      throw new Error('La URL base de la API REST no es válida.');
    }
    if (pageProtocol === 'https:' && parsedApi.protocol !== 'https:') {
      throw new Error('Seguridad (Mixed Content): en páginas HTTPS la API debe usar https://.');
    }
    if (parsedApi.protocol !== 'https:' && parsedApi.protocol !== 'http:') {
      throw new Error('La URL de la API debe iniciar con https://, http:// o /api.');
    }
  }

  let parsedWs;
  try {
    parsedWs = new URL(rawWs);
  } catch {
    throw new Error('La URL de WebSocket no es válida.');
  }
  if (pageProtocol === 'https:' && parsedWs.protocol !== 'wss:') {
    throw new Error('Seguridad (Mixed Content): en páginas HTTPS el WebSocket debe usar wss://.');
  }
  if (parsedWs.protocol !== 'wss:' && parsedWs.protocol !== 'ws:') {
    throw new Error('La URL de WebSocket debe usar wss:// o ws://.');
  }

  return {
    vehicleId,
    apiBaseUrl: rawApi,
    wsBaseUrl: rawWs,
    originTag: String(input.originTag || DEFAULT_NETWORK_CONFIG.originTag).slice(0, 40),
  };
}

export function loadPersistedSettings() {
  const defaults = {
    network: {
      vehicleId: DEFAULT_NETWORK_CONFIG.vehicleId,
      apiBaseUrl: getDefaultApiBaseUrl(),
      wsBaseUrl: getDefaultWsBaseUrl(),
      originTag: DEFAULT_NETWORK_CONFIG.originTag,
    },
    sensor: { ...DEFAULT_SENSOR_CONFIG },
  };

  if (typeof window === 'undefined' || !window.localStorage) return defaults;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const network = validateNetworkSettings({ ...defaults.network, ...(parsed.network || {}) });
    const sensor = { ...defaults.sensor, ...(parsed.sensor || {}) };
    return { network, sensor };
  } catch {
    return defaults;
  }
}

export function savePersistedSettings(settings) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignorar errores de cuota de almacenamiento.
  }
}
