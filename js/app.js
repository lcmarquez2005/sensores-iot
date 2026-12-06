/**
 * Punto de entrada de la aplicación independiente Práctica 5.2 (Electrónica sensorial IoT).
 */

import {
  DEFAULT_COMMAND_CATALOG,
  DEFAULT_NETWORK_CONFIG,
  loadPersistedSettings,
  savePersistedSettings,
  validateNetworkSettings,
} from './config.js';
import { createCalibrationSnapshot, isValidOrientationSample } from './orientation-engine.js';
import { CommandController } from './command-controller.js';
import { SensorManager } from './sensor-manager.js';
import { ApiClient } from './api-client.js';
import { WsClient } from './ws-client.js';
import { SensorUI } from './ui.js';

const ui = new SensorUI(document);
let settings = loadPersistedSettings();
let calibration = null;
let lastOrientationSample = null;
let lastIsNeutral = false;

const apiClient = new ApiClient({
  apiBaseUrl: settings.network.apiBaseUrl,
  vehicleId: settings.network.vehicleId,
  originTag: settings.network.originTag,
});

const controller = new CommandController({
  config: settings.sensor,
  catalog: DEFAULT_COMMAND_CATALOG,
  onStateChange: (snapshot) => ui.setControllerSnapshot(snapshot),
  onLog: ({ level, message }) => ui.appendLog(level, message),
  onDispatchCommand: async ({ commandName, codigo, forceStop }) => {
    const res = await apiClient.sendMovement({ codigo });
    if (res.ok) {
      ui.setHttpResult(`HTTP ${res.status} OK — ${commandName} (${codigo})`);
      ui.appendLog('HTTP', `POST /movimiento -> ${res.status} ${commandName}`);
      return { ok: true };
    }
    const errText = `HTTP ${res.status || 'ERR'} — ${res.error}`;
    ui.setHttpResult(errText);
    ui.appendLog('ERROR', `${errText}${forceStop ? ' (en STOP)' : ''}`);
    return { ok: false, error: errText };
  },
});

const wsClient = new WsClient({
  wsBaseUrl: settings.network.wsBaseUrl,
  vehicleId: settings.network.vehicleId,
  onStatusChange: (status) => ui.setWssBadge(status),
  onEvent: (payload) => {
    ui.setWssEvent(payload);
    ui.appendLog('WSS', `${payload.evento || 'EVENTO'} -> ${payload.comando || payload.codigo || ''}`);
  },
  onDisconnectError: (reason) => {
    if (controller.mode === 'REAL') {
      controller.disarm(`${reason}; requiere rearme manual`, { sendStopIfReal: true });
      controller.markNetworkError(reason);
    }
  },
  onLog: ({ level, message }) => ui.appendLog(level, message),
});

const sensorManager = new SensorManager({
  onStatus: ({ active, label }) => {
    ui.setSensorsButtonActive(active);
    ui.setSensorBadge(label, active ? 'success' : 'secondary');
  },
  onLog: ({ level, message }) => ui.appendLog(level, message),
  onReading: ({ orientationSample, motionSample, screenAngle, timestampMs }) => {
    lastOrientationSample = orientationSample;
    const { orientationEval, shakeEval } = controller.update({
      orientationSample,
      motionSample,
      calibration,
      screenAngle,
      timestampMs,
    });
    lastIsNeutral = Boolean(orientationEval?.isNeutral);
    ui.updateSensorReadings({
      orientationSample,
      motionSample,
      orientationEval,
      shakeEval,
      isCalibrated: Boolean(calibration),
    });
  },
});

// Inicializar formulario con configuración guardada
function syncInputsFromSettings() {
  ui.el.inputApiBase.value = settings.network.apiBaseUrl;
  ui.el.inputWsBase.value = settings.network.wsBaseUrl;
  ui.el.inputVehicleId.value = String(settings.network.vehicleId);
  ui.el.inputTrackDeadZone.value = String(settings.sensor.trackDeadZoneDeg);
  ui.el.inputCabinDeadZone.value = String(settings.sensor.cabinDeadZoneDeg);
  ui.el.inputShakeThreshold.value = String(settings.sensor.shakeThresholdMs2);
}

async function checkApiAndLoadCatalog() {
  ui.setApiBadge('CHECKING');
  const health = await apiClient.checkHealth();
  if (!health.ok) {
    ui.setApiBadge('ERROR');
    ui.appendLog('WARN', `Salud API fallida: ${health.error}`);
    return false;
  }
  ui.setApiBadge('OK');
  ui.appendLog('INFO', `API AWS disponible (ESTADO=${health.data?.ESTADO ?? 'OK'})`);

  const catRes = await apiClient.fetchCatalog();
  if (catRes.ok && Array.isArray(catRes.data) && catRes.data.length > 0) {
    controller.setCatalog(catRes.data);
    ui.appendLog('INFO', `Catálogo real cargado (${catRes.data.length} comandos).`);
  }
  return true;
}

// Eventos de UI
ui.el.btnToggleSensors.addEventListener('click', async () => {
  if (sensorManager.active) {
    controller.disarm('Sensores desactivados por el usuario', { sendStopIfReal: true });
    sensorManager.disableSensors();
    return;
  }
  const res = await sensorManager.enableSensors();
  if (!res.ok) {
    ui.setSensorBadge(res.state, 'danger');
  }
});

ui.el.btnCalibrate.addEventListener('click', () => {
  if (!isValidOrientationSample(lastOrientationSample)) {
    ui.appendLog('WARN', 'Active sensores o mueva el simulador antes de calibrar.');
    return;
  }
  calibration = createCalibrationSnapshot(lastOrientationSample, sensorManager.getScreenAngle());
  lastIsNeutral = true;
  ui.appendLog(
    'INFO',
    `Neutral calibrado (α=${calibration.alpha.toFixed(1)}°, β=${calibration.beta.toFixed(1)}°, γ=${calibration.gamma.toFixed(1)}°).`,
  );
  controller.update({
    orientationSample: lastOrientationSample,
    motionSample: sensorManager.lastMotion,
    calibration,
    screenAngle: sensorManager.getScreenAngle(),
    timestampMs: performance.now(),
  });
});

ui.el.btnModeToggle.addEventListener('click', async () => {
  const nextMode = controller.mode === 'LOCAL' ? 'REAL' : 'LOCAL';
  if (nextMode === 'REAL') {
    const apiOk = await checkApiAndLoadCatalog();
    if (!apiOk) {
      ui.appendLog('ERROR', 'No se pudo verificar API AWS; permanece en modo LOCAL.');
      return;
    }
    if (wsClient.status !== 'CONNECTED') {
      wsClient.connect();
    }
  }
  controller.setMode(nextMode);
});

// Habilitación mantenida (pointer + teclado accesible)
function startHold(e) {
  if (e.cancelable) e.preventDefault();
  if (!calibration) {
    ui.appendLog('WARN', 'Calibre la posición neutral antes de habilitar movimiento.');
    return;
  }
  controller.setHoldEnabled(true, { isNeutral: lastIsNeutral });
}

function endHold() {
  controller.setHoldEnabled(false);
}

ui.el.btnHoldEnable.addEventListener('pointerdown', startHold);
window.addEventListener('pointerup', endHold);
window.addEventListener('pointercancel', endHold);
ui.el.btnHoldEnable.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') startHold(e);
});
ui.el.btnHoldEnable.addEventListener('keyup', (e) => {
  if (e.key === ' ' || e.key === 'Enter') endHold();
});

// Botón prioritario DETENER y atajo Escape
ui.el.btnStop.addEventListener('click', () => {
  controller.emergencyStop('Botón DETENER presionado');
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    controller.emergencyStop('Tecla Escape (DETENER)');
  }
});

// Botones táctiles para mecanismos restantes del catálogo
document.querySelectorAll('[data-cmd]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const cmd = btn.getAttribute('data-cmd');
    controller.triggerManualCommand(cmd);
  });
});

ui.el.btnConnectWs.addEventListener('click', () => {
  if (wsClient.status === 'CONNECTED' || wsClient.status === 'CONNECTING') {
    wsClient.disconnect();
  } else {
    wsClient.connect();
  }
});

ui.el.btnTestHealth.addEventListener('click', () => {
  checkApiAndLoadCatalog();
});

ui.el.btnSaveConfig.addEventListener('click', () => {
  try {
    const network = validateNetworkSettings({
      apiBaseUrl: ui.el.inputApiBase.value,
      wsBaseUrl: ui.el.inputWsBase.value,
      vehicleId: ui.el.inputVehicleId.value,
      originTag: DEFAULT_NETWORK_CONFIG.originTag,
    });
    const guestToken = ui.el.inputGuestToken.value.trim();
    const sensor = {
      ...settings.sensor,
      trackDeadZoneDeg: Number(ui.el.inputTrackDeadZone.value) || 10,
      cabinDeadZoneDeg: Number(ui.el.inputCabinDeadZone.value) || 15,
      shakeThresholdMs2: Number(ui.el.inputShakeThreshold.value) || 5.0,
    };

    settings = { network, sensor };
    savePersistedSettings(settings);
    apiClient.updateSettings({ ...network, guestToken });
    wsClient.updateSettings({ ...network, guestToken });
    controller.updateConfig(sensor);
    ui.appendLog('INFO', 'Configuración guardada localmente (sin credenciales persistidas).');
  } catch (err) {
    ui.appendLog('ERROR', err.message);
  }
});

ui.el.btnClearLog.addEventListener('click', () => ui.clearLog());

// Simulador local de escritorio (solo modo LOCAL)
function pushSimFromSliders(accZ = 0) {
  if (sensorManager.active) return;
  if (controller.mode !== 'LOCAL') {
    ui.appendLog('WARN', 'El simulador de escritorio solo opera en modo LOCAL.');
    return;
  }
  sensorManager.pushSimulatedReading({
    alpha: Number(ui.el.simAlpha.value),
    beta: Number(ui.el.simBeta.value),
    gamma: Number(ui.el.simGamma.value),
    accZ,
  });
}

[ui.el.simAlpha, ui.el.simBeta, ui.el.simGamma].forEach((input) => {
  input.addEventListener('input', () => pushSimFromSliders(0));
});

ui.el.btnSimNeutral.addEventListener('click', () => {
  ui.el.simAlpha.value = '180';
  ui.el.simBeta.value = '0';
  ui.el.simGamma.value = '0';
  pushSimFromSliders(0);
});

function simulateTwoPhaseShake(direction) {
  if (controller.mode !== 'LOCAL') {
    ui.appendLog('WARN', 'El simulador de sacudidas solo opera en modo LOCAL.');
    return;
  }
  const peak = direction > 0 ? 7.5 : -7.5;
  const brake = direction > 0 ? -4.2 : 4.2;
  pushSimFromSliders(peak);
  setTimeout(() => pushSimFromSliders(brake), 150);
  setTimeout(() => pushSimFromSliders(0), 260);
}

ui.el.btnSimShakeUp.addEventListener('click', () => simulateTwoPhaseShake(1));
ui.el.btnSimShakeDown.addEventListener('click', () => simulateTwoPhaseShake(-1));

// Seguridad al ocultar pantalla o cerrar pestaña
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    controller.disarm('Pantalla oculta (visibilitychange)', { sendStopIfReal: true });
  }
});

window.addEventListener('pagehide', () => {
  controller.disarm('Cierre de página', { sendStopIfReal: true });
  sensorManager.disableSensors();
  wsClient.disconnect();
});

// Arranque inicial
syncInputsFromSettings();
ui.setRdsBadge();
ui.setWssBadge('DISCONNECTED');
ui.setApiBadge('IDLE');
ui.setSensorBadge('Inactivos', 'secondary');
controller.start();
ui.appendLog('INFO', 'Aplicación 5.2 iniciada en estado DESARMADO y modo LOCAL.');
