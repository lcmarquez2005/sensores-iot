/**
 * Cliente WebSocket seguro (WSS) con reconexión exponencial, filtrado por vehículo
 * y diferenciación explícita entre difusión del servidor y ejecución física.
 */

import { DEFAULT_NETWORK_CONFIG } from './config.js';

export class WsClient {
  constructor({
    wsBaseUrl,
    vehicleId = DEFAULT_NETWORK_CONFIG.vehicleId,
    jwtToken = '',
    guestToken = '',
    onStatusChange = null,
    onEvent = null,
    onDisconnectError = null,
    onLog = null,
  }) {
    this.wsBaseUrl = String(wsBaseUrl || '').replace(/\/+$/, '');
    this.vehicleId = Number(vehicleId);
    this.jwtToken = jwtToken;
    this.guestToken = guestToken;

    this.onStatusChange = onStatusChange;
    this.onEvent = onEvent;
    this.onDisconnectError = onDisconnectError;
    this.onLog = onLog;

    this.socket = null;
    this.status = 'DISCONNECTED'; // DISCONNECTED | CONNECTING | CONNECTED | RECONNECTING | ERROR
    this.manualClose = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
  }

  updateSettings({ wsBaseUrl, vehicleId, jwtToken, guestToken }) {
    const changed =
      (wsBaseUrl !== undefined && wsBaseUrl !== this.wsBaseUrl) ||
      (vehicleId !== undefined && Number(vehicleId) !== this.vehicleId);
    if (wsBaseUrl !== undefined) this.wsBaseUrl = String(wsBaseUrl).replace(/\/+$/, '');
    if (vehicleId !== undefined) this.vehicleId = Number(vehicleId);
    if (jwtToken !== undefined) this.jwtToken = jwtToken;
    if (guestToken !== undefined) this.guestToken = guestToken;

    if (changed && this.socket) {
      this.disconnect();
      this.connect();
    }
  }

  buildUrl() {
    let url = `${this.wsBaseUrl}/ws/${this.vehicleId}`;
    const params = [];
    if (this.jwtToken) params.push(`token=${encodeURIComponent(this.jwtToken)}`);
    if (this.guestToken) params.push(`guest_token=${encodeURIComponent(this.guestToken)}`);
    if (params.length > 0) url += `?${params.join('&')}`;
    return url;
  }

  connect() {
    this.clearTimers();
    this.manualClose = false;

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const url = this.buildUrl();
    this._setStatus(this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING');
    this._emitLog('INFO', `Conectando WSS a ${this.wsBaseUrl}/ws/${this.vehicleId}`);

    try {
      this.socket = new WebSocket(url);
    } catch (err) {
      this._setStatus('ERROR');
      this._emitLog('ERROR', err?.message || 'No se pudo instanciar WebSocket');
      this._scheduleReconnect();
      return;
    }

    this.socket.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      this._setStatus('CONNECTED');
      this._emitLog('INFO', 'Sesión WSS abierta (navegador ↔ AWS EC2)');
      this._startHeartbeat();
    });

    this.socket.addEventListener('message', (event) => {
      this._handleMessage(event.data);
    });

    this.socket.addEventListener('error', () => {
      this._emitLog('ERROR', 'Error en canal WSS');
    });

    this.socket.addEventListener('close', (event) => {
      this._stopHeartbeat();
      this.socket = null;
      if (this.manualClose) {
        this._setStatus('DISCONNECTED');
        this._emitLog('INFO', 'Sesión WSS cerrada manualmente');
        return;
      }

      this._setStatus('DISCONNECTED');
      this._emitLog('WARN', `WSS cerrado (código ${event.code || 1006})`);
      if (typeof this.onDisconnectError === 'function') {
        this.onDisconnectError(`WSS desconectado (código ${event.code || 1006})`);
      }
      this._scheduleReconnect();
    });
  }

  disconnect() {
    this.manualClose = true;
    this.clearTimers();
    if (this.socket) {
      try {
        this.socket.close(1000, 'Cierre solicitado por cliente');
      } catch {
        // Ignorar
      }
      this.socket = null;
    }
    this._setStatus('DISCONNECTED');
  }

  _handleMessage(raw) {
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      this._emitLog('WARN', 'Mensaje WSS no JSON ignorado');
      return;
    }

    if (!payload || typeof payload !== 'object') return;
    if (payload.id_vehiculo !== undefined && Number(payload.id_vehiculo) !== this.vehicleId) {
      return; // Descartar eventos de otros vehículos
    }

    if (typeof this.onEvent === 'function') {
      this.onEvent(payload);
    }
  }

  _scheduleReconnect() {
    if (this.manualClose) return;
    if (this.reconnectAttempts >= DEFAULT_NETWORK_CONFIG.wsReconnectMaxAttempts) {
      this._setStatus('ERROR');
      this._emitLog('ERROR', 'Límite de reconexión WSS alcanzado');
      return;
    }

    const delay = Math.min(
      DEFAULT_NETWORK_CONFIG.wsReconnectMaxMs,
      DEFAULT_NETWORK_CONFIG.wsReconnectBaseMs * 2 ** this.reconnectAttempts,
    );
    this.reconnectAttempts += 1;
    this._setStatus('RECONNECTING');
    this._emitLog('INFO', `Reintentando WSS en ${delay} ms (intento ${this.reconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        try {
          this.socket.send('ping');
        } catch {
          // Ignorar
        }
      }
    }, DEFAULT_NETWORK_CONFIG.wsHeartbeatMs);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._stopHeartbeat();
  }

  _setStatus(nextStatus) {
    this.status = nextStatus;
    if (typeof this.onStatusChange === 'function') {
      this.onStatusChange(nextStatus);
    }
  }

  _emitLog(level, message) {
    if (typeof this.onLog === 'function') {
      this.onLog({ level, message, at: new Date().toISOString() });
    }
  }
}
