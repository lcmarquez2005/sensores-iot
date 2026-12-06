/**
 * Gestor de sensores inerciales del navegador (DeviceOrientationEvent & DeviceMotionEvent).
 * Gestiona permisos iOS (requestPermission), contexto HTTPS, listeners y modo simulador local.
 */

import { isValidOrientationSample, smoothRelativeOrientation } from './orientation-engine.js';

export class SensorManager {
  constructor({ onReading = null, onStatus = null, onLog = null } = {}) {
    this.onReading = onReading;
    this.onStatus = onStatus;
    this.onLog = onLog;

    this.active = false;
    this.simulatorActive = false;
    this.permissionState = 'UNKNOWN'; // UNKNOWN | GRANTED | DENIED | UNAVAILABLE | INSECURE_CONTEXT
    this.lastOrientation = null;
    this.lastMotion = null;
    this.smoothedRelative = null;

    this._boundOrientation = (ev) => this._handleOrientation(ev);
    this._boundMotion = (ev) => this._handleMotion(ev);
  }

  static checkCapabilities() {
    const hasWindow = typeof window !== 'undefined';
    return {
      isSecureContext: hasWindow ? Boolean(window.isSecureContext) : false,
      hasOrientationApi: hasWindow && 'DeviceOrientationEvent' in window,
      hasMotionApi: hasWindow && 'DeviceMotionEvent' in window,
      needsOrientationPermission:
        hasWindow &&
        typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function',
      needsMotionPermission:
        hasWindow &&
        typeof DeviceMotionEvent !== 'undefined' &&
        typeof DeviceMotionEvent.requestPermission === 'function',
    };
  }

  getScreenAngle() {
    if (typeof window === 'undefined') return 0;
    if (window.screen?.orientation && Number.isFinite(window.screen.orientation.angle)) {
      return window.screen.orientation.angle;
    }
    if (typeof window.orientation === 'number') {
      return window.orientation;
    }
    return 0;
  }

  async enableSensors() {
    const caps = SensorManager.checkCapabilities();
    if (!caps.isSecureContext) {
      this.permissionState = 'INSECURE_CONTEXT';
      this._emitStatus('Requiere HTTPS para acceder a sensores');
      this._emitLog('ERROR', 'Contexto no seguro: use HTTPS (GitHub Pages) o localhost.');
      return { ok: false, state: this.permissionState };
    }

    if (!caps.hasOrientationApi && !caps.hasMotionApi) {
      this.permissionState = 'UNAVAILABLE';
      this._emitStatus('Sensores no disponibles en este dispositivo');
      this._emitLog('WARN', 'DeviceOrientationEvent / DeviceMotionEvent no soportados.');
      return { ok: false, state: this.permissionState };
    }

    try {
      if (caps.needsOrientationPermission) {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          this.permissionState = 'DENIED';
          this._emitStatus('Permiso de orientación denegado');
          this._emitLog('WARN', 'El usuario denegó DeviceOrientationEvent.requestPermission.');
          return { ok: false, state: this.permissionState };
        }
      }
      if (caps.needsMotionPermission) {
        const res = await DeviceMotionEvent.requestPermission();
        if (res !== 'granted') {
          this.permissionState = 'DENIED';
          this._emitStatus('Permiso de movimiento denegado');
          this._emitLog('WARN', 'El usuario denegó DeviceMotionEvent.requestPermission.');
          return { ok: false, state: this.permissionState };
        }
      }
    } catch (err) {
      this.permissionState = 'DENIED';
      this._emitStatus('Error solicitando permisos de sensores');
      this._emitLog('ERROR', err?.message || 'Error al solicitar permisos de sensores.');
      return { ok: false, state: this.permissionState };
    }

    this.disableSensors();
    this.simulatorActive = false;
    this.permissionState = 'GRANTED';
    this.active = true;

    window.addEventListener('deviceorientation', this._boundOrientation, true);
    window.addEventListener('devicemotion', this._boundMotion, true);

    this._emitStatus('Sensores activos');
    this._emitLog('INFO', 'Listeners deviceorientation y devicemotion registrados.');
    return { ok: true, state: this.permissionState };
  }

  disableSensors() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this._boundOrientation, true);
      window.removeEventListener('devicemotion', this._boundMotion, true);
    }
    this.active = false;
    this.lastOrientation = null;
    this.lastMotion = null;
    this.smoothedRelative = null;
    this._emitStatus('Sensores desactivados');
  }

  /**
   * Inyecta una lectura sintética desde el simulador local de escritorio.
   */
  pushSimulatedReading({ alpha = 0, beta = 0, gamma = 0, accX = 0, accY = 0, accZ = 0 } = {}) {
    this.simulatorActive = true;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastOrientation = { alpha, beta, gamma, absolute: false, timestampMs: now };
    this.lastMotion = {
      acceleration: { x: accX, y: accY, z: accZ },
      accelerationIncludingGravity: { x: accX, y: accY, z: accZ + 9.81 },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 },
      interval: 16,
      timestampMs: now,
    };
    this._emitReading();
  }

  _handleOrientation(ev) {
    if (!this.active) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const sample = {
      alpha: ev.alpha,
      beta: ev.beta,
      gamma: ev.gamma,
      absolute: Boolean(ev.absolute),
      timestampMs: now,
    };
    if (!isValidOrientationSample(sample)) {
      this._emitLog('WARN', 'Lectura deviceorientation con valores null (simulador o sin sensor).');
      return;
    }
    this.lastOrientation = sample;
    this._emitReading();
  }

  _handleMotion(ev) {
    if (!this.active) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastMotion = {
      acceleration: ev.acceleration
        ? { x: ev.acceleration.x, y: ev.acceleration.y, z: ev.acceleration.z }
        : null,
      accelerationIncludingGravity: ev.accelerationIncludingGravity
        ? {
            x: ev.accelerationIncludingGravity.x,
            y: ev.accelerationIncludingGravity.y,
            z: ev.accelerationIncludingGravity.z,
          }
        : null,
      rotationRate: ev.rotationRate
        ? {
            alpha: ev.rotationRate.alpha,
            beta: ev.rotationRate.beta,
            gamma: ev.rotationRate.gamma,
          }
        : null,
      interval: ev.interval ?? 0,
      timestampMs: now,
    };
    this._emitReading();
  }

  _emitReading() {
    if (typeof this.onReading === 'function') {
      this.onReading({
        orientationSample: this.lastOrientation,
        motionSample: this.lastMotion,
        screenAngle: this.getScreenAngle(),
        timestampMs:
          this.lastOrientation?.timestampMs ||
          this.lastMotion?.timestampMs ||
          (typeof performance !== 'undefined' ? performance.now() : Date.now()),
        isSimulated: this.simulatorActive,
      });
    }
  }

  _emitStatus(label) {
    if (typeof this.onStatus === 'function') {
      this.onStatus({
        active: this.active,
        simulatorActive: this.simulatorActive,
        permissionState: this.permissionState,
        label,
      });
    }
  }

  _emitLog(level, message) {
    if (typeof this.onLog === 'function') {
      this.onLog({ level, message, at: new Date().toISOString() });
    }
  }
}

export { smoothRelativeOrientation };
