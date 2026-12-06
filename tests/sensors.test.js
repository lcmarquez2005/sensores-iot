import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compensateScreenOrientation,
  createCalibrationSnapshot,
  evaluateOrientationGesture,
  normalizeCircularAngle,
} from '../js/orientation-engine.js';
import {
  createShakeDetector,
  projectLinearAccelerationToWorldZ,
} from '../js/shake-engine.js';
import { CommandController, CONTROLLER_STATES } from '../js/command-controller.js';
import { DEFAULT_SENSOR_CONFIG, validateNetworkSettings } from '../js/config.js';

test('normalizeCircularAngle maneja cruce 359° / 0° correctamente', () => {
  assert.equal(normalizeCircularAngle(5 - 355), 10);
  assert.equal(normalizeCircularAngle(355 - 5), -10);
  assert.equal(normalizeCircularAngle(180), 180);
  assert.equal(normalizeCircularAngle(181), -179);
});

test('compensateScreenOrientation transforma ejes en 0, 90, 180 y 270 grados', () => {
  assert.deepEqual(compensateScreenOrientation(10, 20, 0), { beta: 10, gamma: 20 });
  assert.deepEqual(compensateScreenOrientation(10, 20, 90), { beta: -20, gamma: 10 });
  assert.deepEqual(compensateScreenOrientation(10, 20, 180), { beta: -10, gamma: -20 });
  assert.deepEqual(compensateScreenOrientation(10, 20, 270), { beta: 20, gamma: -10 });
});

test('evaluateOrientationGesture detecta neutral, inclinaciones, rotaciones, conflicto y null', () => {
  const cal = createCalibrationSnapshot({ alpha: 355, beta: 10, gamma: 0, timestampMs: 100 });

  // Neutral
  const neutral = evaluateOrientationGesture(
    { alpha: 2, beta: 13, gamma: 2 },
    cal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(neutral.isNeutral, true);
  assert.equal(neutral.commandName, 'DETENER');
  assert.equal(neutral.codigo, 9);

  // Adelante (beta negativo relativo)
  const forward = evaluateOrientationGesture(
    { alpha: 356, beta: -12, gamma: 0 },
    cal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(forward.commandName, 'AVANZAR');
  assert.equal(forward.codigo, 1);

  // Giro derecha (gamma positivo relativo)
  const right = evaluateOrientationGesture(
    { alpha: 355, beta: 10, gamma: 25 },
    cal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(right.commandName, 'GIRAR_DERECHA');
  assert.equal(right.codigo, 4);

  // Rotación cabina izquierda cruzando 355 -> 20 (+25°)
  const cabinLeft = evaluateOrientationGesture(
    { alpha: 20, beta: 10, gamma: 0 },
    cal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(cabinLeft.commandName, 'CERRAR_PALA');
  assert.equal(cabinLeft.codigo, 8);

  // Conflicto simultáneo de ejes -> DETENER
  const conflict = evaluateOrientationGesture(
    { alpha: 355, beta: -15, gamma: 25 },
    cal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(conflict.hasConflict, true);
  assert.equal(conflict.commandName, 'DETENER');
  assert.equal(conflict.codigo, 9);

  // Valores null en beta/gamma -> INVALID -> DETENER
  const invalid = evaluateOrientationGesture(
    { alpha: 0, beta: null, gamma: 0 },
    cal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(invalid.status, 'INVALID');
  assert.equal(invalid.commandName, 'DETENER');

  // alpha null (teléfono sin brújula) sigue permitiendo calibrar y mover orugas
  const noCompassCal = createCalibrationSnapshot({ alpha: null, beta: 20, gamma: 0, timestampMs: 100 });
  const noCompassForward = evaluateOrientationGesture(
    { alpha: null, beta: 0, gamma: 0 },
    noCompassCal,
    DEFAULT_SENSOR_CONFIG,
  );
  assert.equal(noCompassForward.commandName, 'AVANZAR');
  assert.equal(noCompassForward.codigo, 1);
});

test('projectLinearAccelerationToWorldZ proyecta correctamente en plano horizontal y vertical', () => {
  const flat = projectLinearAccelerationToWorldZ({ x: 0, y: 0, z: 6 }, { beta: 0, gamma: 0 });
  assert.ok(Math.abs(flat - 6) < 1e-6);

  const upright = projectLinearAccelerationToWorldZ({ x: 0, y: 6, z: 0 }, { beta: 90, gamma: 0 });
  assert.ok(Math.abs(upright - 6) < 1e-6);
});

test('createShakeDetector reconoce impulso + frenado sin doble disparo y soporta estimación de gravedad', () => {
  const detector = createShakeDetector(DEFAULT_SENSOR_CONFIG);
  const flatOrient = { alpha: 0, beta: 0, gamma: 0 };

  // Fase 1: impulso arriba >= 5 m/s² en t=1000
  const r1 = detector.evaluate({ acceleration: { x: 0, y: 0, z: 7.2 } }, flatOrient, 1000);
  assert.equal(r1.triggered, false);
  assert.equal(r1.phase, 'IMPULSE');

  // Fase 2: frenado contrario dentro de 100..300 ms en t=1150 -> dispara SUBIR_BRAZO
  const r2 = detector.evaluate({ acceleration: { x: 0, y: 0, z: -3.5 } }, flatOrient, 1150);
  assert.equal(r2.triggered, true);
  assert.equal(r2.commandName, 'SUBIR_BRAZO');
  assert.equal(r2.codigo, 5);

  // Otro pico inmediato dentro de bloqueo 800 ms NO debe disparar
  const r3 = detector.evaluate({ acceleration: { x: 0, y: 0, z: -8.0 } }, flatOrient, 1300);
  assert.equal(r3.triggered, false);
  assert.equal(r3.phase, 'LOCKOUT');

  // Fallback de gravedad cuando acceleration es null
  const estDetector = createShakeDetector({ ...DEFAULT_SENSOR_CONFIG, minGravityWarmupSamples: 5 });
  for (let i = 0; i < 6; i += 1) {
    estDetector.evaluate(
      { acceleration: null, accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 } },
      flatOrient,
      2000 + i * 20,
    );
  }
  const estOk = estDetector.evaluate(
    { acceleration: null, accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 } },
    flatOrient,
    2200,
  );
  assert.equal(estOk.available, true);
  assert.equal(estOk.source, 'ESTIMATED_GRAVITY');
});

test('CommandController inicia DESARMADO/REAL, aplica dwell 250ms, pulso 500ms y seguridad', async () => {
  const dispatched = [];
  const controller = new CommandController({
    onDispatchCommand: async (cmd) => {
      dispatched.push(cmd);
      return { ok: true };
    },
  });

  controller.start();
  assert.equal(controller.state, CONTROLLER_STATES.DESARMADO);
  assert.equal(controller.mode, 'REAL');

  const cal = createCalibrationSnapshot({ alpha: 180, beta: 0, gamma: 0, timestampMs: 0 });

  // No permite armar fuera de neutral
  controller.setHoldEnabled(true, { isNeutral: false });
  assert.equal(controller.holdEnabled, false);

  // Permite armar en neutral
  controller.setMode('REAL');
  controller.setHoldEnabled(true, { isNeutral: true });
  assert.equal(controller.state, CONTROLLER_STATES.ARMADO);

  // Antes de dwellMs (250 ms) no envía
  controller.update({
    orientationSample: { alpha: 180, beta: -20, gamma: 0, timestampMs: 100 },
    motionSample: { acceleration: { x: 0, y: 0, z: 0 } },
    calibration: cal,
    timestampMs: 100,
  });
  assert.equal(dispatched.length, 0);

  // Después de 250 ms sí envía AVANZAR
  controller.update({
    orientationSample: { alpha: 180, beta: -20, gamma: 0, timestampMs: 360 },
    motionSample: { acceleration: { x: 0, y: 0, z: 0 } },
    calibration: cal,
    timestampMs: 360,
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(dispatched.at(-1).commandName, 'AVANZAR');

  // Datos obsoletos (> 600 ms) desarman y envían DETENER
  controller.update({
    orientationSample: { alpha: null, beta: null, gamma: null },
    motionSample: null,
    calibration: cal,
    timestampMs: 1200,
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(controller.state, CONTROLLER_STATES.DESARMADO);
  assert.equal(dispatched.at(-1).commandName, 'DETENER');
});

test('validateNetworkSettings bloquea mixed content en HTTPS', () => {
  assert.throws(
    () => validateNetworkSettings({ apiBaseUrl: 'http://54.82.137.170', wsBaseUrl: 'wss://54.82.137.170' }, 'https:'),
    /Mixed Content/,
  );
  assert.throws(
    () => validateNetworkSettings({ apiBaseUrl: 'https://54.82.137.170', wsBaseUrl: 'ws://54.82.137.170' }, 'https:'),
    /Mixed Content/,
  );
  const valid = validateNetworkSettings(
    { apiBaseUrl: 'https://54.82.137.170', wsBaseUrl: 'wss://54.82.137.170', vehicleId: 1 },
    'https:',
  );
  assert.equal(valid.vehicleId, 1);
});
