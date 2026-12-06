# Práctica 5.2 — Electrónica Sensorial para IoT

Aplicación web móvil independiente, modular y responsiva que interpreta inclinaciones, rotaciones y sacudidas del teléfono (`DeviceOrientationEvent` y `DeviceMotionEvent`) para controlar virtualmente la excavadora IoT mediante las 21 APIs REST (FastAPI en AWS EC2) y WebSocket seguro (`WSS`), sin modificar `CONTROL (4.1)` ni conectar hardware físico.

**Autor:** Luis Carlos Márquez Strociak · TecNM Campus Pachuca · 2026

---

## Arquitectura y Flujo

```text
Teléfono (DeviceOrientation + DeviceMotion)
  └─▶ sensor-manager.js (permisos iOS, HTTPS, timestamps monotónicos, simulador local)
        ├─▶ orientation-engine.js (puro: compensación pantalla, α circular, zona muerta, histéresis)
        └─▶ shake-engine.js (puro: proyección mundo Z, gravedad estimada, impulso + frenado)
              └─▶ command-controller.js (puro: DESARMADO/LOCAL/ARMADO/ENVIANDO/ERROR, dwell 250ms, pulso 500ms)
                    ├─▶ api-client.js (Fetch + AbortController + POST /vehiculos/{id}/movimiento)
                    └─▶ ws-client.js (WSS /ws/{id} + reconexión exponencial)
                          └─▶ ui.js (DOM seguro con textContent, modelo 3D, brújula, consola)
```

## Árbol de Archivos

```text
practica-5-2-sensores-iot/
├── index.html
├── favicon.svg
├── dev-server.mjs
├── package.json
├── INTEGRATION_CONTROL.md
├── README.md
├── css/
│   └── styles.css
├── js/
│   ├── app.js
│   ├── config.js
│   ├── sensor-manager.js
│   ├── orientation-engine.js
│   ├── shake-engine.js
│   ├── command-controller.js
│   ├── api-client.js
│   ├── ws-client.js
│   └── ui.js
└── tests/
    └── sensors.test.js
```

## Tabla de Gestos, Códigos Reales y Umbrales

| Gesto / Control | Eje / Método | Umbral / Zona muerta | Comando (`vehiculo = 1`) | Código |
| :--- | :--- | :--- | :--- | :---: |
| Inclinación adelante | `β` relativo (`< 0`) | `10°` (histéresis `3°`, `250 ms`) | `AVANZAR` | `1` |
| Inclinación atrás | `β` relativo (`> 0`) | `10°` (histéresis `3°`, `250 ms`) | `RETROCEDER` | `2` |
| Inclinación izquierda | `γ` relativo (`< 0`) | `10°` (histéresis `3°`, `250 ms`) | `GIRAR_IZQUIERDA` | `3` |
| Inclinación derecha | `γ` relativo (`> 0`) | `10°` (histéresis `3°`, `250 ms`) | `GIRAR_DERECHA` | `4` |
| Sacudida vertical arriba | Mundo `Z` (2 fases) | `5.0 m/s²`, `100–300 ms`, pulso `500 ms`, bloqueo `800 ms` | `SUBIR_BRAZO` | `5` |
| Sacudida vertical abajo | Mundo `Z` (2 fases) | `5.0 m/s²`, `100–300 ms`, pulso `500 ms`, bloqueo `800 ms` | `BAJAR_BRAZO` | `6` |
| Rotación cabina derecha | `α` relativo (`< 0`) | `15°` (histéresis `3°`, `250 ms`) | `ABRIR_PALA` | `7` |
| Rotación cabina izquierda | `α` relativo (`> 0`) | `15°` (histéresis `3°`, `250 ms`) | `CERRAR_PALA` | `8` |
| Neutral / Conflicto / Soltar | Botón `DETENER` / `Esc` | Prioritario inmediato | `DETENER` | `9` |
| Mecanismos auxiliares | Botones táctiles | Clic directo | `ENCENDER`, `TOGGLE_MUSIC`, `TOGGLE_LIGHT` | `10, 11, 12` |

## Instalación y Pruebas Locales

```bash
# Servidor local de desarrollo (incluye proxy /api -> https://54.82.137.170)
pnpm dev

# Pruebas unitarias sintéticas (Node test runner)
pnpm test
```

## Compatibilidad Android / iOS y Seguridad

- **HTTPS obligatorio:** `DeviceOrientationEvent` y `DeviceMotionEvent` requieren contexto seguro (`https://` en GitHub Pages o `localhost`).
- **iOS (Safari):** solicita permiso explícito mediante `DeviceOrientationEvent.requestPermission()` y `DeviceMotionEvent.requestPermission()` desde el botón **Activar sensores**.
- **Android (Chrome):** entrega eventos en HTTPS si los sensores están habilitados; si `acceleration` es `null`, se activa la estimación de gravedad con filtro pasa-bajas validado.
- **Sin secretos:** no se almacenan claves AWS, RDS ni tokens privilegiados; todo mensaje remoto se renderiza con `textContent`.
- **RDS:** al no existir endpoint de diagnóstico directo de BD en FastAPI, el indicador **RDS** muestra `Sin verificar`.
