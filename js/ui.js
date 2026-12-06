/**
 * Capa de presentación (DOM) exclusivamente. Usa textContent para todo contenido dinámico/remoto.
 */

export class SensorUI {
  constructor(doc = document) {
    this.doc = doc;
    this.el = {
      // Indicadores independientes
      badgeSensors: doc.getElementById('badgeSensors'),
      badgeWss: doc.getElementById('badgeWss'),
      badgeApi: doc.getElementById('badgeApi'),
      badgeRds: doc.getElementById('badgeRds'),
      badgeState: doc.getElementById('badgeState'),

      // Visualización teléfono y brújula
      phoneModel: doc.getElementById('phoneModel'),
      compassNeedle: doc.getElementById('compassNeedle'),
      tiltDot: doc.getElementById('tiltDot'),
      neutralLabel: doc.getElementById('neutralLabel'),

      // Lecturas numéricas en vivo
      valAlpha: doc.getElementById('valAlpha'),
      valBeta: doc.getElementById('valBeta'),
      valGamma: doc.getElementById('valGamma'),
      valRelAlpha: doc.getElementById('valRelAlpha'),
      valRelBeta: doc.getElementById('valRelBeta'),
      valRelGamma: doc.getElementById('valRelGamma'),
      valAccX: doc.getElementById('valAccX'),
      valAccY: doc.getElementById('valAccY'),
      valAccZ: doc.getElementById('valAccZ'),
      valWorldZ: doc.getElementById('valWorldZ'),
      valAccSource: doc.getElementById('valAccSource'),

      // Telemetría de control
      valGesture: doc.getElementById('valGesture'),
      valCommand: doc.getElementById('valCommand'),
      valHttp: doc.getElementById('valHttp'),
      valWssEvent: doc.getElementById('valWssEvent'),
      valStatusReason: doc.getElementById('valStatusReason'),

      // Botones principales
      btnToggleSensors: doc.getElementById('btnToggleSensors'),
      btnCalibrate: doc.getElementById('btnCalibrate'),
      btnModeToggle: doc.getElementById('btnModeToggle'),
      btnHoldEnable: doc.getElementById('btnHoldEnable'),
      btnStop: doc.getElementById('btnStop'),
      btnConnectWs: doc.getElementById('btnConnectWs'),
      btnTestHealth: doc.getElementById('btnTestHealth'),
      btnSaveConfig: doc.getElementById('btnSaveConfig'),
      btnClearLog: doc.getElementById('btnClearLog'),

      // Simulador escritorio
      simPanel: doc.getElementById('simPanel'),
      simAlpha: doc.getElementById('simAlpha'),
      simBeta: doc.getElementById('simBeta'),
      simGamma: doc.getElementById('simGamma'),
      btnSimNeutral: doc.getElementById('btnSimNeutral'),
      btnSimShakeUp: doc.getElementById('btnSimShakeUp'),
      btnSimShakeDown: doc.getElementById('btnSimShakeDown'),

      // Configuración red/umbrales
      inputApiBase: doc.getElementById('inputApiBase'),
      inputWsBase: doc.getElementById('inputWsBase'),
      inputVehicleId: doc.getElementById('inputVehicleId'),
      inputGuestToken: doc.getElementById('inputGuestToken'),
      inputTrackDeadZone: doc.getElementById('inputTrackDeadZone'),
      inputCabinDeadZone: doc.getElementById('inputCabinDeadZone'),
      inputShakeThreshold: doc.getElementById('inputShakeThreshold'),

      // Consola
      consoleLog: doc.getElementById('consoleLog'),
    };
  }

  setSensorBadge(text, variant = 'secondary') {
    this._setBadge(this.el.badgeSensors, `Sensores: ${text}`, variant);
  }

  setWssBadge(status) {
    const map = {
      CONNECTED: ['WSS: En línea', 'success'],
      CONNECTING: ['WSS: Conectando', 'warning'],
      RECONNECTING: ['WSS: Reconectando', 'warning'],
      DISCONNECTED: ['WSS: Desconectado', 'secondary'],
      ERROR: ['WSS: Error', 'danger'],
    };
    const [label, variant] = map[status] || ['WSS: Desconectado', 'secondary'];
    this._setBadge(this.el.badgeWss, label, variant);
  }

  setApiBadge(status) {
    const map = {
      OK: ['API AWS: Disponible', 'success'],
      CHECKING: ['API AWS: Comprobando', 'warning'],
      ERROR: ['API AWS: No disponible', 'danger'],
    };
    const [label, variant] = map[status] || ['API AWS: Sin comprobar', 'secondary'];
    this._setBadge(this.el.badgeApi, label, variant);
  }

  setRdsBadge() {
    this._setBadge(this.el.badgeRds, 'RDS: Sin verificar', 'secondary');
  }

  setControllerSnapshot(snapshot) {
    const stateColors = {
      DESARMADO: 'secondary',
      LOCAL: 'info',
      ARMADO: 'success',
      ENVIANDO: 'primary',
      ERROR: 'danger',
    };
    this._setBadge(
      this.el.badgeState,
      `Estado: ${snapshot.state}`,
      stateColors[snapshot.state] || 'secondary',
    );
    this.el.valGesture.textContent = snapshot.lastGesture || 'NEUTRAL';
    this.el.valCommand.textContent = `${snapshot.activeCommand} (${snapshot.activeCodigo})`;
    this.el.valStatusReason.textContent = snapshot.lastStatusReason || '—';

    this.el.btnModeToggle.textContent =
      snapshot.mode === 'REAL' ? 'Modo: REAL (AWS)' : 'Modo: LOCAL (Seguro)';
    this.el.btnModeToggle.className =
      snapshot.mode === 'REAL' ? 'btn btn-warning w-100 fw-semibold' : 'btn btn-outline-info w-100';

    if (snapshot.holdEnabled) {
      this.el.btnHoldEnable.classList.add('is-holding');
      this.el.btnHoldEnable.setAttribute('aria-pressed', 'true');
      this.el.btnHoldEnable.textContent = 'HABILITADO (mantener presionado)';
    } else {
      this.el.btnHoldEnable.classList.remove('is-holding');
      this.el.btnHoldEnable.setAttribute('aria-pressed', 'false');
      this.el.btnHoldEnable.textContent = 'Mantener presionado para mover';
    }
  }

  updateSensorReadings({ orientationSample, motionSample, orientationEval, shakeEval, isCalibrated }) {
    const fmt = (n) => (Number.isFinite(n) ? `${n.toFixed(1)}°` : '--');
    const fmtAcc = (n) => (Number.isFinite(n) ? `${n.toFixed(2)} m/s²` : '--');

    this.el.valAlpha.textContent = fmt(orientationSample?.alpha);
    this.el.valBeta.textContent = fmt(orientationSample?.beta);
    this.el.valGamma.textContent = fmt(orientationSample?.gamma);

    const rel = orientationEval?.relative || { dAlpha: 0, dBeta: 0, dGamma: 0 };
    this.el.valRelAlpha.textContent = fmt(rel.dAlpha);
    this.el.valRelBeta.textContent = fmt(rel.dBeta);
    this.el.valRelGamma.textContent = fmt(rel.dGamma);

    const acc = motionSample?.acceleration || motionSample?.accelerationIncludingGravity;
    this.el.valAccX.textContent = fmtAcc(acc?.x);
    this.el.valAccY.textContent = fmtAcc(acc?.y);
    this.el.valAccZ.textContent = fmtAcc(acc?.z);
    this.el.valWorldZ.textContent = fmtAcc(shakeEval?.worldZ);
    this.el.valAccSource.textContent = shakeEval?.source || 'SIN_DATOS';

    // Actualizar gráfico 3D del teléfono, brújula y punto de inclinación
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const rx = clamp(-rel.dBeta, -45, 45);
    const ry = clamp(rel.dGamma, -45, 45);
    this.el.phoneModel.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    this.el.compassNeedle.style.transform = `rotate(${-rel.dAlpha}deg)`;

    const dotX = clamp((rel.dGamma / 45) * 44, -44, 44);
    const dotY = clamp((rel.dBeta / 45) * 44, -44, 44);
    this.el.tiltDot.style.transform = `translate(${dotX}px, ${dotY}px)`;

    this.el.neutralLabel.textContent = isCalibrated
      ? orientationEval?.isNeutral
        ? 'Neutral OK'
        : 'Fuera de neutral'
      : 'Sin calibrar';
  }

  setHttpResult(text) {
    this.el.valHttp.textContent = text;
  }

  setWssEvent(payload) {
    if (!payload) {
      this.el.valWssEvent.textContent = 'Sin eventos';
      return;
    }
    const ev = payload.evento || 'EVENTO';
    const cmd = payload.comando || payload.codigo || '—';
    const ts = payload.timestamp || payload.fecha_actualizacion || '';
    this.el.valWssEvent.textContent = `${ev}: ${cmd} (${ts ? ts.slice(11, 19) : 'ahora'}) — servidor, no motor físico`;
  }

  setSensorsButtonActive(active) {
    this.el.btnToggleSensors.textContent = active ? 'Desactivar sensores' : 'Activar sensores';
    this.el.btnToggleSensors.className = active
      ? 'btn btn-outline-danger w-100'
      : 'btn btn-primary w-100';
  }

  appendLog(level, message) {
    const now = new Date().toLocaleTimeString('es-MX', { hour12: false });
    const row = this.doc.createElement('div');
    row.className = `log-line log-${String(level).toLowerCase()}`;
    row.textContent = `[${now}] [${level}] ${message}`;
    this.el.consoleLog.prepend(row);
    while (this.el.consoleLog.children.length > 80) {
      this.el.consoleLog.removeChild(this.el.consoleLog.lastChild);
    }
  }

  clearLog() {
    this.el.consoleLog.textContent = '';
  }

  _setBadge(el, text, variant) {
    if (!el) return;
    el.textContent = text;
    el.className = `badge text-bg-${variant}`;
  }
}
