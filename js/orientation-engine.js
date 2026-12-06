/**
 * Motor puro de interpretación de orientación (giroscopio / DeviceOrientationEvent).
 * Sin dependencias de DOM, window ni red. Listo para reutilizarse en CONTROL (4.1).
 */

import { DEFAULT_SENSOR_CONFIG } from './config.js';

/**
 * Normaliza un ángulo en grados al rango [-180, 180].
 * Maneja correctamente el cruce 359° / 0°.
 */
export function normalizeCircularAngle(deg) {
  if (!Number.isFinite(deg)) return 0;
  let wrapped = ((deg % 360) + 360) % 360;
  if (wrapped > 180) wrapped -= 360;
  return wrapped;
}

/**
 * Compensa la rotación de la pantalla (0, 90, 180, 270) sobre los ejes beta y gamma.
 */
export function compensateScreenOrientation(beta, gamma, screenAngle = 0) {
  const angle = ((Number(screenAngle) % 360) + 360) % 360;
  if (angle === 90) {
    return { beta: -gamma, gamma: beta };
  }
  if (angle === 270) {
    return { beta: gamma, gamma: -beta };
  }
  if (angle === 180) {
    return { beta: -beta, gamma: -gamma };
  }
  return { beta, gamma };
}

/**
 * Valida que una muestra de orientación tenga números finitos.
 */
export function isValidOrientationSample(sample) {
  return Boolean(
    sample &&
      Number.isFinite(sample.beta) &&
      Number.isFinite(sample.gamma),
  );
}

/**
 * Captura la postura neutral de referencia.
 */
export function createCalibrationSnapshot(sample, screenAngle = 0) {
  if (!isValidOrientationSample(sample)) {
    throw new Error('No se puede calibrar sin lecturas válidas de beta y gamma.');
  }
  const hasAlpha = Number.isFinite(sample.alpha);
  const comp = compensateScreenOrientation(sample.beta, sample.gamma, screenAngle);
  return {
    alpha: hasAlpha ? ((sample.alpha % 360) + 360) % 360 : 0,
    hasAlpha,
    beta: comp.beta,
    gamma: comp.gamma,
    screenAngle,
    capturedAtMs: Number.isFinite(sample.timestampMs) ? sample.timestampMs : 0,
  };
}

/**
 * Filtro pasa-bajas exponencial para suavizar ruido en orientación relativa.
 */
export function smoothRelativeOrientation(prev, next, alpha = 0.35) {
  if (!prev) return { ...next };
  const a = Math.min(1, Math.max(0.05, alpha));
  return {
    dAlpha: prev.dAlpha + a * (next.dAlpha - prev.dAlpha),
    dBeta: prev.dBeta + a * (next.dBeta - prev.dBeta),
    dGamma: prev.dGamma + a * (next.dGamma - prev.dGamma),
  };
}

/**
 * Calcula diferencias relativas respecto a la calibración neutral.
 * dAlpha normalizado en [-180, 180] para cruce seguro 359°/0°.
 */
export function computeRelativeOrientation(sample, calibration, screenAngle = 0) {
  const comp = compensateScreenOrientation(sample.beta, sample.gamma, screenAngle);
  if (!calibration) {
    return {
      dAlpha: 0,
      dBeta: comp.beta,
      dGamma: comp.gamma,
    };
  }
  const hasAlpha = calibration?.hasAlpha !== false && Number.isFinite(sample.alpha);
  return {
    dAlpha: hasAlpha ? normalizeCircularAngle(sample.alpha - calibration.alpha) : 0,
    dBeta: comp.beta - calibration.beta,
    dGamma: comp.gamma - calibration.gamma,
  };
}

/**
 * Evalúa la orientación relativa y devuelve un candidato determinista de comando.
 * Reglas:
 * - Solo un movimiento activo a la vez.
 * - Zona muerta (10° orugas, 15° cabina) + histéresis para evitar oscilación.
 * - Inclinación adelante/atrás (beta) -> AVANZAR (1) / RETROCEDER (2).
 * - Inclinación lateral (gamma) -> GIRAR_IZQUIERDA (3) / GIRAR_DERECHA (4).
 * - Rotación horizontal relativa (alpha) -> ABRIR_PALA [rotar derecha] (7) / CERRAR_PALA [rotar izquierda] (8).
 * - Neutral o conflicto/datos inválidos -> DETENER (9).
 */
export function evaluateOrientationGesture(
  sample,
  calibration,
  config = DEFAULT_SENSOR_CONFIG,
  prevActiveCommand = null,
  screenAngle = 0,
) {
  if (!isValidOrientationSample(sample)) {
    return {
      status: 'INVALID',
      gesture: 'DATOS_INVALIDOS',
      commandName: 'DETENER',
      codigo: 9,
      isNeutral: false,
      hasConflict: false,
      relative: { dAlpha: 0, dBeta: 0, dGamma: 0 },
      reason: 'Lectura de orientación nula o inválida',
    };
  }

  if (!calibration) {
    return {
      status: 'UNCALIBRATED',
      gesture: 'SIN_CALIBRAR',
      commandName: 'DETENER',
      codigo: 9,
      isNeutral: false,
      hasConflict: false,
      relative: { dAlpha: 0, dBeta: 0, dGamma: 0 },
      reason: 'Calibre la posición neutral antes de operar',
    };
  }

  const rawRel = computeRelativeOrientation(sample, calibration, screenAngle);
  const dBeta = config.invertForwardSign ? -rawRel.dBeta : rawRel.dBeta;
  const dGamma = config.invertTurnSign ? -rawRel.dGamma : rawRel.dGamma;
  const dAlpha = config.invertCabinSign ? -rawRel.dAlpha : rawRel.dAlpha;

  const trackEnter = config.trackDeadZoneDeg ?? 10;
  const cabinEnter = config.cabinDeadZoneDeg ?? 15;
  const hyst = config.hysteresisDeg ?? 3;

  const trackExit = Math.max(2, trackEnter - hyst);
  const cabinExit = Math.max(3, cabinEnter - hyst);

  const betaThr = prevActiveCommand === 'AVANZAR' || prevActiveCommand === 'RETROCEDER' ? trackExit : trackEnter;
  const gammaThr =
    prevActiveCommand === 'GIRAR_IZQUIERDA' || prevActiveCommand === 'GIRAR_DERECHA' ? trackExit : trackEnter;
  const alphaThr =
    prevActiveCommand === 'ABRIR_PALA' || prevActiveCommand === 'CERRAR_PALA' ? cabinExit : cabinEnter;

  const candidates = [];

  if (Math.abs(dBeta) >= betaThr) {
    // Inclinación hacia delante suele producir beta negativo respecto al reposo horizontal/inclinado
    const isForward = dBeta < 0;
    candidates.push({
      gesture: isForward ? 'INCLINACION_ADELANTE' : 'INCLINACION_ATRAS',
      commandName: isForward ? 'AVANZAR' : 'RETROCEDER',
      codigo: isForward ? 1 : 2,
      magnitude: Math.abs(dBeta) - betaThr,
      axis: 'BETA',
    });
  }

  if (Math.abs(dGamma) >= gammaThr) {
    const isRight = dGamma > 0;
    candidates.push({
      gesture: isRight ? 'INCLINACION_DERECHA' : 'INCLINACION_IZQUIERDA',
      commandName: isRight ? 'GIRAR_DERECHA' : 'GIRAR_IZQUIERDA',
      codigo: isRight ? 4 : 3,
      magnitude: Math.abs(dGamma) - gammaThr,
      axis: 'GAMMA',
    });
  }

  if (Math.abs(dAlpha) >= alphaThr) {
    // Rotación horizontal en sentido horario disminuye alpha en DeviceOrientation estándar -> derecha
    const isClockwiseRight = dAlpha < 0;
    candidates.push({
      gesture: isClockwiseRight ? 'ROTACION_CABINA_DERECHA' : 'ROTACION_CABINA_IZQUIERDA',
      commandName: isClockwiseRight ? 'ABRIR_PALA' : 'CERRAR_PALA',
      codigo: isClockwiseRight ? 7 : 8,
      magnitude: Math.abs(dAlpha) - alphaThr,
      axis: 'ALPHA',
    });
  }

  if (candidates.length === 0) {
    return {
      status: 'NEUTRAL',
      gesture: 'NEUTRAL',
      commandName: 'DETENER',
      codigo: 9,
      isNeutral: true,
      hasConflict: false,
      relative: { dAlpha, dBeta, dGamma },
      reason: 'Dentro de zona muerta neutral',
    };
  }

  // Detectar conflicto si dos ejes superan simultáneamente con fuerza similar
  if (candidates.length >= 2) {
    candidates.sort((a, b) => b.magnitude - a.magnitude);
    if (candidates[0].magnitude - candidates[1].magnitude < 5) {
      return {
        status: 'CONFLICT',
        gesture: 'CONFLICTO_EJES',
        commandName: 'DETENER',
        codigo: 9,
        isNeutral: false,
        hasConflict: true,
        relative: { dAlpha, dBeta, dGamma },
        reason: `Conflicto simultáneo entre ${candidates[0].axis} y ${candidates[1].axis}`,
      };
    }
  } else {
    candidates.sort((a, b) => b.magnitude - a.magnitude);
  }

  const winner = candidates[0];
  return {
    status: 'ACTIVE',
    gesture: winner.gesture,
    commandName: winner.commandName,
    codigo: winner.codigo,
    isNeutral: false,
    hasConflict: false,
    relative: { dAlpha, dBeta, dGamma },
    reason: `Eje ${winner.axis} superó umbral`,
  };
}
