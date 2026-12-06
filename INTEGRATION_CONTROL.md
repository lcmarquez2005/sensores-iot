# Guía de Integración Posterior con CONTROL (Práctica 4.1)

Este documento describe cómo integrar el módulo sensorial (`practica-5-2-sensores-iot`) en `CONTROL` (`frontend/`) en una etapa posterior, **sin duplicar contratos REST/WSS ni modificar `frontend/` durante la Práctica 5.2**.

## 1. Módulos Reutilizables Sin DOM ni Red

1. `js/orientation-engine.js`: `createCalibrationSnapshot`, `evaluateOrientationGesture`, `normalizeCircularAngle`.
2. `js/shake-engine.js`: `createShakeDetector`, `projectLinearAccelerationToWorldZ`.
3. `js/command-controller.js`: `CommandController` (máquina de estados y filtro temporal desacoplada de DOM).
4. `js/api-client.js`: `createControlApiAdapter({ vehicleId, sendCommandFn, fetchCatalogFn })` para reutilizar `enviarMovimiento` y `obtenerComandosVehiculo` de `frontend/src/services/api.ts`.

## 2. Selección Exclusiva de Fuente de Control (`MANUAL` | `CV` | `SENSORES`)

Solo una fuente puede estar activa simultáneamente en `CONTROL`:

- Al cambiar entre `MANUAL`, `CV (5.1)` y `SENSORES (5.2)`:
  1. Enviar inmediatamente `DETENER (código 9)` una sola vez.
  2. Llamar `sensorController.disarm('Cambio de fuente de control')`.
  3. Retirar listeners `deviceorientation` / `devicemotion` si se sale de `SENSORES`.
  4. Mantener siempre habilitado el botón de Paro de Emergencia global.

## 3. Ejemplo de Adaptador en `CONTROL`

```js
import { CommandController } from './sensors/command-controller.js';
import { createControlApiAdapter } from './sensors/api-client.js';
import { enviarMovimiento, obtenerComandosVehiculo } from '../services/api';

const adapter = createControlApiAdapter({
  vehicleId: vehiculoId,
  sendCommandFn: (id, codigo, origin) => enviarMovimiento(id, codigo, origin),
  fetchCatalogFn: (id) => obtenerComandosVehiculo(id),
});

const sensorController = new CommandController({
  catalog: await adapter.fetchCatalog(),
  onDispatchCommand: (cmd) => adapter.dispatchCommand(cmd, { origin: 'CONTROL_SENSORES' }),
});
```
