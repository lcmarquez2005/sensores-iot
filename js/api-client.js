/**
 * Cliente REST modular para las 21 APIs FastAPI en AWS EC2.
 * Centraliza URL base, timeouts con AbortController, validación JSON y adaptador para CONTROL.
 */

import { DEFAULT_NETWORK_CONFIG } from './config.js';

export class ApiClient {
  constructor({
    apiBaseUrl,
    vehicleId = DEFAULT_NETWORK_CONFIG.vehicleId,
    originTag = DEFAULT_NETWORK_CONFIG.originTag,
    timeoutMs = DEFAULT_NETWORK_CONFIG.requestTimeoutMs,
    jwtToken = '',
    guestToken = '',
  }) {
    this.apiBaseUrl = String(apiBaseUrl || '').replace(/\/+$/, '');
    this.vehicleId = Number(vehicleId);
    this.originTag = originTag;
    this.timeoutMs = timeoutMs;
    this.jwtToken = jwtToken;
    this.guestToken = guestToken;
  }

  updateSettings({ apiBaseUrl, vehicleId, originTag, jwtToken, guestToken }) {
    if (apiBaseUrl !== undefined) this.apiBaseUrl = String(apiBaseUrl).replace(/\/+$/, '');
    if (vehicleId !== undefined) this.vehicleId = Number(vehicleId);
    if (originTag !== undefined) this.originTag = originTag;
    if (jwtToken !== undefined) this.jwtToken = jwtToken;
    if (guestToken !== undefined) this.guestToken = guestToken;
  }

  async _request(path, { method = 'GET', body = null, timeoutMs = this.timeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const headers = { Accept: 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (this.jwtToken) headers.Authorization = `Bearer ${this.jwtToken}`;

    let url = `${this.apiBaseUrl}${path}`;
    if (this.guestToken) {
      const sep = url.includes('?') ? '&' : '?';
      url += `${sep}guest_token=${encodeURIComponent(this.guestToken)}`;
    }

    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      let data = null;
      const text = await response.text();
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          return {
            ok: false,
            status: response.status,
            error: 'Respuesta JSON inválida del servidor',
            data: null,
          };
        }
      }

      if (!response.ok) {
        const detail = data?.detail || data?.message || `HTTP ${response.status}`;
        return {
          ok: false,
          status: response.status,
          error: typeof detail === 'string' ? detail : JSON.stringify(detail),
          data,
        };
      }

      return { ok: true, status: response.status, data, error: null };
    } catch (err) {
      const isAbort = err?.name === 'AbortError';
      return {
        ok: false,
        status: 0,
        error: isAbort
          ? `Timeout (${timeoutMs} ms); abortar no garantiza cancelación en servidor`
          : err?.message || 'Error de red',
        data: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async checkHealth() {
    return this._request('/status', { method: 'GET', timeoutMs: 4500 });
  }

  async fetchVehicle(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}`, { method: 'GET' });
  }

  async fetchCatalog(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/comandos`, { method: 'GET' });
  }

  async fetchState(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/estado`, { method: 'GET' });
  }

  /**
   * Envía comando de movimiento exclusivamente por POST según contrato real.
   */
  async sendMovement({ codigo, vehicleId = this.vehicleId, origin = this.originTag }) {
    if (!Number.isInteger(Number(codigo))) {
      return { ok: false, status: 0, error: 'Código de comando inválido', data: null };
    }
    return this._request(`/vehiculos/${vehicleId}/movimiento`, {
      method: 'POST',
      body: {
        codigo: Number(codigo),
        origen: String(origin || this.originTag),
      },
    });
  }
}

/**
 * Adaptador reutilizable para integrar el módulo sensorial dentro de CONTROL (4.1)
 * sin duplicar rutas HTTP ni manejo de autenticación.
 */
export function createControlApiAdapter({ vehicleId, sendCommandFn, fetchCatalogFn }) {
  if (typeof sendCommandFn !== 'function') {
    throw new Error('createControlApiAdapter requiere sendCommandFn.');
  }
  return {
    async fetchCatalog() {
      if (typeof fetchCatalogFn === 'function') {
        return fetchCatalogFn(vehicleId);
      }
      return [];
    },
    async dispatchCommand(cmd, { origin = 'CONTROL_SENSORES' } = {}) {
      return sendCommandFn(vehicleId, cmd.codigo, origin);
    },
  };
}
