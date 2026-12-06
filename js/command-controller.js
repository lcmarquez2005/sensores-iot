/**
 * Controlador de seguridad, filtro temporal y arbitraje de comandos (sin dependencias de DOM).
 * Estados: DESARMADO | LOCAL | ARMADO | ENVIANDO | ERROR
 */

import { DEFAULT_COMMAND_CATALOG, DEFAULT_SENSOR_CONFIG } from './config.js';
import { evaluateOrientationGesture } from './orientation-engine.js';
import { createShakeDetector } from './shake-engine.js';

export const CONTROLLER_STATES = Object.freeze({
  DESARMADO: 'DESARMADO',
  LOCAL: 'LOCAL',
  ARMADO: 'ARMADO',
  ENVIANDO: 'ENVIANDO',
  ERROR: 'ERROR',
});

export class CommandController {
  constructor({
    config = DEFAULT_SENSOR_CONFIG,
    catalog = DEFAULT_COMMAND_CATALOG,
    onDispatchCommand = null,
    onStateChange = null,
    onLog = null,
  } = {}) {
    this.config = { ...DEFAULT_SENSOR_CONFIG, ...config };
    this.catalog = Array.isArray(catalog) ? catalog : DEFAULT_COMMAND_CATALOG;
    this.onDispatchCommand = onDispatchCommand;
    this.onStateChange = onStateChange;
    this.onLog = onLog;

    this.shakeDetector = createShakeDetector(this.config);

    this.mode = 'REAL'; // Siempre conectado a la API AWS
    this.state = CONTROLLER_STATES.DESARMADO;
    this.running = false;
    this.holdEnabled = false;
    this.requireNeutralAfterPulse = false;

    this.activeCommand = 'DETENER';
    this.activeCodigo = 9;
    this.lastGesture = 'NEUTRAL';

    // Filtro temporal (dwell) para orientación
    this.pendingCandidate = null;
    this.pendingSinceMs = 0;

    // Pulso de sacudida (500 ms)
    this.activePulseUntilMs = 0;
    this.activePulseCommand = null;

    // Epoch para descartar respuestas HTTP tardías tras DETENER
    this.stopEpoch = 0;
    this.lastValidSampleMs = 0;
    this.lastStatusReason = 'Iniciado en estado DESARMADO';
  }

  start() {
    this.running = true;
    this._syncState();
  }

  stop(reason = 'Controlador detenido') {
    this.running = false;
    this.holdEnabled = false;
    this.disarm(reason, { sendStopIfReal: true });
  }

  setCatalog(catalog) {
    if (Array.isArray(catalog) && catalog.length > 0) {
      this.catalog = catalog;
    }
  }

  updateConfig(nextConfig) {
    this.config = { ...this.config, ...nextConfig };
    this.shakeDetector.updateConfig(this.config);
  }

  setMode(nextMode) {
    const normalized = nextMode === 'REAL' ? 'REAL' : 'LOCAL';
    if (this.mode === normalized) return;
    this.disarm(`Cambio de modo a ${normalized}`, { sendStopIfReal: this.mode === 'REAL' });
    this.mode = normalized;
    this._syncState();
  }

  setHoldEnabled(enabled, { isNeutral = true } = {}) {
    const next = Boolean(enabled);
    if (next === this.holdEnabled) return;

    if (!next) {
      this.holdEnabled = false;
      this.disarm('Habilitación mantenida liberada', { sendStopIfReal: true });
      return;
    }

    if (!isNeutral) {
      this.lastStatusReason = 'Coloque el teléfono en posición neutral antes de habilitar';
      this._emitLog('WARN', this.lastStatusReason);
      this._emitState();
      return;
    }

    this.holdEnabled = true;
    this.requireNeutralAfterPulse = false;
    this._syncState('Habilitación mantenida activa');
  }

  arm({ isNeutral = true } = {}) {
    this.setHoldEnabled(true, { isNeutral });
  }

  disarm(reason = 'Desarmado por seguridad', { sendStopIfReal = false } = {}) {
    this.holdEnabled = false;
    this.pendingCandidate = null;
    this.pendingSinceMs = 0;
    this.activePulseUntilMs = 0;
    this.activePulseCommand = null;
    this.shakeDetector.reset();

    const wasMoving = this.activeCommand !== 'DETENER';
    this.activeCommand = 'DETENER';
    this.activeCodigo = 9;
    this.lastGesture = 'NEUTRAL';
    this.lastStatusReason = reason;

    if (sendStopIfReal && this.mode === 'REAL' && wasMoving) {
      this._dispatch('DETENER', 9, reason, { forceStop: true });
    } else if (sendStopIfReal && this.mode === 'REAL') {
      // Garantizar envío de STOP si estaba armado aunque el último estado local fuera incierto
      this.stopEpoch += 1;
    }

    this._syncState(reason);
  }

  emergencyStop(reason = 'Paro prioritario DETENER', { forceNetwork = true } = {}) {
    this.stopEpoch += 1;
    this.holdEnabled = false;
    this.pendingCandidate = null;
    this.pendingSinceMs = 0;
    this.activePulseUntilMs = 0;
    this.activePulseCommand = null;
    this.shakeDetector.reset();

    this.activeCommand = 'DETENER';
    this.activeCodigo = 9;
    this.lastGesture = 'DETENER_PRIORITARIO';
    this.lastStatusReason = reason;

    if (this.mode === 'REAL' && forceNetwork) {
      this._dispatch('DETENER', 9, reason, { forceStop: true });
    }
    this._syncState(reason);
  }

  markNetworkError(reason = 'Fallo de red o WebSocket') {
    this.stopEpoch += 1;
    this.holdEnabled = false;
    this.activePulseUntilMs = 0;
    this.activePulseCommand = null;
    this.state = CONTROLLER_STATES.ERROR;
    this.lastStatusReason = reason;
    this._emitLog('ERROR', reason);
    this._emitState();
  }

  clearError() {
    if (this.state === CONTROLLER_STATES.ERROR) {
      this._syncState('Error reconocido; requiere rearme manual');
    }
  }

  /**
   * Dispara un comando táctil manual (ej. ENCENDER, TOGGLE_MUSIC, TOGGLE_LIGHT, ABRIR/CERRAR_PALA).
   */
  triggerManualCommand(commandName) {
    const entry = this._resolveCatalogEntry(commandName);
    if (!entry) {
      this._emitLog('WARN', `Comando ${commandName} no existe o está inactivo en el catálogo.`);
      return false;
    }
    if (entry.nombre === 'DETENER') {
      this.emergencyStop('Botón DETENER accionado');
      return true;
    }
    if (this.mode === 'REAL' && !this.holdEnabled && this.state === CONTROLLER_STATES.ERROR) {
      this._emitLog('WARN', 'Despeje el estado de ERROR antes de enviar comandos.');
      return false;
    }
    this.lastGesture = `BOTON_${entry.nombre}`;
    this.activeCommand = entry.nombre;
    this.activeCodigo = entry.codigo;
    this.lastStatusReason = `Control táctil: ${entry.nombre}`;
    this._dispatch(entry.nombre, entry.codigo, this.lastStatusReason);
    this._emitState();
    return true;
  }

  /**
   * Ciclo principal de actualización llamado desde el gestor de sensores o simulador.
   */
  update({
    orientationSample = null,
    motionSample = null,
    calibration = null,
    screenAngle = 0,
    timestampMs = 0,
  } = {}) {
    const now = Number.isFinite(timestampMs) ? timestampMs : 0;

    // Evaluar orientación pura siempre (para UI y detección de neutral)
    const orientationEval = evaluateOrientationGesture(
      orientationSample,
      calibration,
      this.config,
      this.activeCommand,
      screenAngle,
    );

    if (orientationEval.status !== 'INVALID' && orientationEval.status !== 'UNCALIBRATED') {
      this.lastValidSampleMs = now;
    }

    // Verificar obsolescencia si está habilitado
    if (
      this.holdEnabled &&
      this.lastValidSampleMs > 0 &&
      now - this.lastValidSampleMs > (this.config.staleTimeoutMs ?? 600)
    ) {
      this.disarm('Datos de sensores obsoletos', { sendStopIfReal: true });
      return { orientationEval, shakeEval: null, snapshot: this.getSnapshot() };
    }

    // Evaluar sacudida vertical
    const shakeEval = this.shakeDetector.evaluate(motionSample, orientationSample, now);

    if (!this.running || !this.holdEnabled) {
      this.lastGesture = orientationEval.gesture;
      this._emitState();
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    // 1) Si hay un pulso de sacudida activo (500 ms), suspender inclinación/rotación
    if (this.activePulseUntilMs > 0) {
      if (now < this.activePulseUntilMs) {
        return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
      }
      // Fin de pulso: emitir DETENER y exigir neutral antes de rearmar
      this.activePulseUntilMs = 0;
      this.activePulseCommand = null;
      this.requireNeutralAfterPulse = true;
      this._commitTransition('DETENER', 9, 'PULSO_FINALIZADO', 'Fin de pulso de sacudida (500 ms)');
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    // 2) Nueva sacudida detectada (prioridad sobre inclinación/rotación)
    if (shakeEval && shakeEval.triggered) {
      this.pendingCandidate = null;
      this.pendingSinceMs = 0;
      const pulseMs = this.config.shakePulseMs ?? 500;
      this.activePulseUntilMs = now + pulseMs;
      this.activePulseCommand = shakeEval.commandName;
      this._commitTransition(
        shakeEval.commandName,
        shakeEval.codigo,
        shakeEval.gesture,
        `Sacudida vertical detectada (${shakeEval.commandName})`,
      );
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    // 3) Si requiere neutral tras pulso de sacudida
    if (this.requireNeutralAfterPulse) {
      if (orientationEval.isNeutral) {
        this.requireNeutralAfterPulse = false;
        this.lastStatusReason = 'Neutral recuperado tras sacudida';
        this._emitState();
      } else {
        this.lastGesture = 'ESPERANDO_NEUTRAL';
        this._emitState();
        return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
      }
    }

    // 4) Conflicto o datos inválidos -> DETENER inmediato
    if (orientationEval.hasConflict || orientationEval.status === 'INVALID') {
      this.pendingCandidate = null;
      this.pendingSinceMs = 0;
      this._commitTransition('DETENER', 9, orientationEval.gesture, orientationEval.reason);
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    // 5) Neutral -> DETENER inmediato sin esperar dwell
    if (orientationEval.isNeutral) {
      this.pendingCandidate = null;
      this.pendingSinceMs = 0;
      this._commitTransition('DETENER', 9, 'NEUTRAL', 'Posición neutral');
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    // 6) Movimiento direccional con filtro de estabilidad (dwellMs = 250 ms)
    const candidate = orientationEval.commandName;
    if (candidate === this.activeCommand) {
      this.pendingCandidate = null;
      this.pendingSinceMs = 0;
      this.lastGesture = orientationEval.gesture;
      this._emitState();
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    if (this.pendingCandidate !== candidate) {
      this.pendingCandidate = candidate;
      this.pendingSinceMs = now;
      this.lastGesture = `${orientationEval.gesture} (estabilizando)`;
      this._emitState();
      return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
    }

    const dwellMs = this.config.dwellMs ?? 250;
    if (now - this.pendingSinceMs >= dwellMs) {
      this.pendingCandidate = null;
      this.pendingSinceMs = 0;
      this._commitTransition(
        candidate,
        orientationEval.codigo,
        orientationEval.gesture,
        orientationEval.reason,
      );
    }

    return { orientationEval, shakeEval, snapshot: this.getSnapshot() };
  }

  getSnapshot() {
    return {
      mode: this.mode,
      state: this.state,
      holdEnabled: this.holdEnabled,
      activeCommand: this.activeCommand,
      activeCodigo: this.activeCodigo,
      lastGesture: this.lastGesture,
      lastStatusReason: this.lastStatusReason,
      requireNeutralAfterPulse: this.requireNeutralAfterPulse,
      stopEpoch: this.stopEpoch,
    };
  }

  _resolveCatalogEntry(commandName) {
    return this.catalog.find(
      (item) =>
        item &&
        (item.activo === undefined || Boolean(item.activo)) &&
        item.nombre === commandName,
    );
  }

  _commitTransition(commandName, codigo, gesture, reason) {
    this.lastGesture = gesture;
    if (this.activeCommand === commandName && this.activeCodigo === codigo) {
      return;
    }

    const entry = this._resolveCatalogEntry(commandName);
    const resolvedCodigo = entry ? entry.codigo : codigo;

    this.activeCommand = commandName;
    this.activeCodigo = resolvedCodigo;
    this.lastStatusReason = reason;

    this._dispatch(commandName, resolvedCodigo, reason);
    this._emitState();
  }

  _dispatch(commandName, codigo, reason, { forceStop = false } = {}) {
    if (this.mode !== 'REAL') {
      this._emitLog('LOCAL', `[LOCAL] ${commandName} (código ${codigo}) — ${reason}`);
      return;
    }

    if (typeof this.onDispatchCommand !== 'function') return;

    const dispatchEpoch = this.stopEpoch;
    this.state = CONTROLLER_STATES.ENVIANDO;
    this._emitState();

    Promise.resolve(
      this.onDispatchCommand({
        commandName,
        codigo,
        reason,
        forceStop,
        epoch: dispatchEpoch,
      }),
    )
      .then((res) => {
        if (!forceStop && dispatchEpoch !== this.stopEpoch) {
          this._emitLog('INFO', `Respuesta tardía ignorada tras DETENER (${commandName}).`);
          return;
        }
        if (res && res.ok === false) {
          this.markNetworkError(res.error || 'Error HTTP al enviar comando');
          return;
        }
        this._syncState(reason);
      })
      .catch((err) => {
        if (!forceStop && dispatchEpoch !== this.stopEpoch) return;
        this.markNetworkError(err?.message || 'Error inesperado al enviar comando');
      });
  }

  _syncState(reason) {
    if (reason) this.lastStatusReason = reason;
    if (!this.holdEnabled) {
      this.state = CONTROLLER_STATES.DESARMADO;
    } else if (this.mode === 'LOCAL') {
      this.state = CONTROLLER_STATES.LOCAL;
    } else {
      this.state = CONTROLLER_STATES.ARMADO;
    }
    this._emitState();
  }

  _emitState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(this.getSnapshot());
    }
  }

  _emitLog(level, message) {
    if (typeof this.onLog === 'function') {
      this.onLog({ level, message, at: new Date().toISOString() });
    }
  }
}
