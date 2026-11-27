require('dotenv').config();
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const http = require('http');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

const DEFAULT_CONTROLLER_IP = process.env.DEFAULT_CONTROLLER_IP || '192.168.1.120';
const DEFAULT_SOFTAP_IP = process.env.DEFAULT_SOFTAP_IP || '192.168.4.1';

const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

app.use(cors());
app.use(compression());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ============================================================================
// PIC18F25K22 28-Pin PCB Pinout & Protocol Specification (Matches REF Folder)
// ============================================================================
const PIC18F25K22_HARDWARE_SPEC = {
  mcu: 'PIC18F25K22 (28-Pin SPDIP, Notch Facing DOWN)',
  clock: '20 MHz External Crystal (Y1 on Pins 9 & 10, FOSC = HSMP, PLLCFG = OFF)',
  loraModule: 'Ebyte E32-433T20D (433 MHz, 20 dBm, M0=GND, M1=GND Transparent UART Mode)',
  uart: 'Hardware UART1 @ 9600 Baud (Pin 17 RC6/TX1 -> E32 RXD, Pin 18 RC7/RX1 <- E32 TXD, Pin 21 RB0 = LoRa Enable Active LOW)',
  pins: [
    { pin: 1, name: 'RE3 / MCLR', dir: 'Input', function: 'Reset Pull-Up (10kΩ to +5V) / ICSP VPP' },
    { pin: 2, name: 'RA0 / AN0', dir: 'Analog In', function: 'Phase 1 (R) Voltage Sensor (Screw Terminal Pad 1)' },
    { pin: 3, name: 'RA1 / AN1', dir: 'Analog In', function: 'Phase 2 (Y) Voltage Sensor (Screw Terminal Pad 2)' },
    { pin: 4, name: 'RA2 / AN2', dir: 'Analog In', function: 'Phase 3 (B) Voltage Sensor (Screw Terminal Pad 3)' },
    { pin: 5, name: 'RA3 / AN3', dir: 'Analog In', function: 'CT3 Auxiliary Current Sense (AN3)' },
    { pin: 6, name: 'RA4', dir: 'Digital In', function: 'Input / Board Jumper Pad' },
    { pin: 7, name: 'RA5 / AN4', dir: 'Analog In', function: 'CT2 / Starter Contactor Feedback (Terminals 6 & 7 STR)' },
    { pin: 8, name: 'VSS', dir: 'Power', function: 'Ground (0V)' },
    { pin: 9, name: 'RA7 / OSC1', dir: 'Clock', function: '20 MHz Crystal Y1' },
    { pin: 10, name: 'RA6 / OSC2', dir: 'Clock', function: '20 MHz Crystal Y1' },
    { pin: 11, name: 'RC0', dir: 'Output', function: 'Spare Digital Output' },
    { pin: 12, name: 'RC1', dir: 'Output', function: 'Spare Digital Output' },
    { pin: 13, name: 'RC2 / AN14', dir: 'Analog In', function: 'Main CT1 Coil Motor Current (Terminals 4 & 5 CT)' },
    { pin: 14, name: 'RC3', dir: 'Output', function: 'Spare / Config Network' },
    { pin: 15, name: 'RC4', dir: 'Output', function: 'Spare Digital Output' },
    { pin: 16, name: 'RC5', dir: 'Output', function: 'Spare Digital Output' },
    { pin: 17, name: 'RC6 / TX1', dir: 'UART1 TX', function: 'Hardware UART1 TX (9600 Baud) -> LoRa RX' },
    { pin: 18, name: 'RC7 / RX1', dir: 'UART1 RX', function: 'Hardware UART1 RX (9600 Baud) <- LoRa TX' },
    { pin: 19, name: 'VSS', dir: 'Power', function: 'Ground (0V)' },
    { pin: 20, name: 'VDD', dir: 'Power', function: '+5V DC Regulated Supply (LM7805)' },
    { pin: 21, name: 'RB0', dir: 'Output', function: 'LoRa TX Enable / Control (Active LOW: 0 = TX, 1 = Idle)' },
    { pin: 22, name: 'RB1', dir: 'Output', function: 'Motor ON Status LED (Active LOW: 0 = LED ON, 1 = OFF)' },
    { pin: 23, name: 'RB2', dir: 'Input', function: 'OFFSW Manual Stop Button (Active LOW: 0 = Pressed)' },
    { pin: 24, name: 'RB3', dir: 'Input', function: 'ONSW Manual Start Button (Active LOW: 0 = Pressed)' },
    { pin: 25, name: 'RB4', dir: 'Output', function: 'Top NICE Relay — START / ON (Active LOW: 0 = Energized, Pads 8 & 9)' },
    { pin: 26, name: 'RB5', dir: 'Output', function: 'Bottom NICE Relay — STOP / OFF (Active LOW: 0 = Energized, Pads 10..12)' },
    { pin: 27, name: 'RB6 / PGC', dir: 'ICSP', function: 'ICSP Programming Clock (PGC)' },
    { pin: 28, name: 'RB7 / PGD', dir: 'ICSP', function: 'ICSP Programming Data (PGD)' }
  ],
  terminals: [
    { pads: '1', label: 'R', function: 'R-Phase 415V AC Input -> Pin 2 (RA0/AN0)' },
    { pads: '2', label: 'Y', function: 'Y-Phase 415V AC Input -> Pin 3 (RA1/AN1)' },
    { pads: '3', label: 'B', function: 'B-Phase 415V AC Input -> Pin 4 (RA2/AN2)' },
    { pads: '4, 5', label: 'CT', function: 'Main External CT Coil -> Pin 13 (RC2/AN14)' },
    { pads: '6, 7', label: 'STR', function: 'Starter Auxiliary Feedback / CT2 -> Pin 7 (RA5/AN4)' },
    { pads: '8, 9', label: 'ON', function: 'Top START Relay (NO + COM) -> Pin 25 (RB4 Active LOW)' },
    { pads: '10, 11, 12', label: 'OFF', function: 'Bottom STOP Relay (NO + COM + NC) -> Pin 26 (RB5 Active LOW)' },
    { pads: '13-18', label: 'UPS / DNS / TR', function: 'Tank / Sump Water-Level Sensor Pads' }
  ]
};

// ============================================================================
// PIC18F25K22 Factory LoRa Protocol Helpers (9600 Baud UART1)
// ============================================================================
function formatAmps4(amps) {
  const clamped = Math.max(0, Math.min(99.9, Number(amps) || 0));
  const whole = Math.floor(clamped);
  const tenths = Math.round((clamped - whole) * 10) % 10;
  return `${String(whole).padStart(2, '0')}.${tenths}`;
}

function formatHHMM(timeStr, fallback = '0600') {
  const cleaned = String(timeStr || '').replace(/[^0-9]/g, '');
  if (cleaned.length === 4) return cleaned;
  return fallback;
}

function modeToDigit(mode) {
  const m = String(mode || 'AUTO').toUpperCase();
  if (m === 'MANUAL' || m === '0') return '0';
  if (m === 'TIMER' || m === '2') return '2';
  return '1';
}

function digitToMode(digit) {
  if (String(digit) === '0') return 'MANUAL';
  if (String(digit) === '2') return 'TIMER';
  return 'AUTO';
}

function faultCodeToStatus(code) {
  const c = Number(code);
  if (c === 1) return 'DRY_RUN_FAULT';
  if (c === 2) return 'PHASE_FAILURE';
  if (c === 3) return 'OVERLOAD_FAULT';
  return 'NORMAL';
}

function statusToFaultCode(status) {
  const s = String(status || 'NORMAL').toUpperCase();
  if (s.includes('DRY')) return 1;
  if (s.includes('PHASE') || s.includes('VOLT')) return 2;
  if (s.includes('OVERLOAD')) return 3;
  return 0;
}

// 1. "C#" + 8 bytes: Remote Motor ON/OFF + Dry-Run Amps + Trip Delay + Mode
function buildCHashFrame(device, targetStateOverride = null) {
  const isOn = (targetStateOverride || device.motorState) === 'ON';
  const stateChar = isOn ? '1' : '0';
  const dryRunStr = formatAmps4(device.dryRunCutoffAmps ?? 3.5);
  const delaySec = Math.max(2, Math.min(99, Math.round(Number(device.tripDelaySec) || 10)));
  const delayStr = String(delaySec).padStart(2, '0');
  const modeChar = modeToDigit(device.mode);
  return `C#${stateChar}${dryRunStr}${delayStr}${modeChar}`;
}

// 2. "C&" + 11 bytes: Timer / Cyclic Schedule Config
function buildCAmpFrame(device) {
  const sched = device.schedule || {};
  const timerModeChar = sched.enabled ? (sched.timerType === 'CYCLIC' ? '2' : '1') : '0';
  const onHHMM = formatHHMM(sched.startTime, '0600');
  const offHHMM = formatHHMM(sched.stopTime, '0900');
  return `C&${timerModeChar}${onHHMM}${offHHMM}00`;
}

// 3. "M" + 9 bytes: 3-Phase Voltage Calibration ("RRRYYYBBB")
function buildVoltageCalFrame(vr, vy, vb) {
  const r = String(Math.max(100, Math.min(999, Math.round(Number(vr) || 415)))).padStart(3, '0');
  const y = String(Math.max(100, Math.min(999, Math.round(Number(vy) || 415)))).padStart(3, '0');
  const b = String(Math.max(100, Math.min(999, Math.round(Number(vb) || 415)))).padStart(3, '0');
  return `M${r}${y}${b}`;
}

// Format a device's current telemetry into the 31-byte "$C..." PIC18F25K22 packet
function formatPicTelemetryPacket(device) {
  const idChar = String(device.deviceIdChar || 'C').charAt(0) || 'C';
  const stateChar = device.motorState === 'ON' ? '1' : '0';
  const faultDigit = statusToFaultCode(device.faultStatus);
  const a1 = formatAmps4(device.phaseCurrent?.r ?? device.ampsCt1 ?? 0);
  const a2 = formatAmps4(device.phaseCurrent?.y ?? device.ampsCt2 ?? 0);
  const a3 = formatAmps4(device.phaseCurrent?.b ?? device.ampsCt3 ?? 0);
  const vr = String(Math.max(0, Math.min(999, Math.round(Number(device.phaseVoltage?.r) || 0)))).padStart(3, '0');
  const vy = String(Math.max(0, Math.min(999, Math.round(Number(device.phaseVoltage?.y) || 0)))).padStart(3, '0');
  const vb = String(Math.max(0, Math.min(999, Math.round(Number(device.phaseVoltage?.b) || 0)))).padStart(3, '0');
  const runTime = /^\d{2}:\d{2}$/.test(device.runTimeFormatted || '') ? device.runTimeFormatted : '00:00';
  const modeChar = modeToDigit(device.mode);
  return `$${idChar}${stateChar}${faultDigit}${a1}${vr}${vy}${vb}${a2}${a3}${runTime}${modeChar}`;
}

// Parse an incoming 31-byte "$C..." packet from PIC18F25K22 UART1 TX (Pin 17 RC6)
function parsePicTelemetryPacket(rawPacket) {
  const cleaned = String(rawPacket || '').trim();
  const dollarIdx = cleaned.indexOf('$');
  if (dollarIdx === -1 || cleaned.length - dollarIdx < 31) {
    return null;
  }
  const pkt = cleaned.slice(dollarIdx, dollarIdx + 31);
  const deviceIdChar = pkt.charAt(1);
  const stateChar = pkt.charAt(2);
  const faultDigit = parseInt(pkt.charAt(3), 10) || 0;
  const ampsCt1 = parseFloat(pkt.slice(4, 8)) || 0.0;
  const vr = parseInt(pkt.slice(8, 11), 10) || 0;
  const vy = parseInt(pkt.slice(11, 14), 10) || 0;
  const vb = parseInt(pkt.slice(14, 17), 10) || 0;
  const ampsCt2 = parseFloat(pkt.slice(17, 21)) || 0.0;
  const ampsCt3 = parseFloat(pkt.slice(21, 25)) || 0.0;
  const runTimeFormatted = pkt.slice(25, 30);
  const modeChar = pkt.charAt(30);

  const [hh, mm] = runTimeFormatted.split(':').map((n) => parseInt(n, 10) || 0);
  const motorState = stateChar === '1' ? 'ON' : 'OFF';

  return {
    rawPacket: pkt,
    deviceIdChar,
    motorState,
    faultCode: faultDigit,
    faultStatus: faultCodeToStatus(faultDigit),
    ampsCt1,
    ampsCt2,
    ampsCt3,
    phaseCurrent: { r: ampsCt1, y: ampsCt2, b: ampsCt3 },
    phaseVoltage: { r: vr, y: vy, b: vb },
    runTimeFormatted,
    runTimeMinutes: hh * 60 + mm,
    mode: digitToMode(modeChar)
  };
}

// Compute PIC18F25K22 physical pin logic states (Active LOW on PORTB)
function getPicPinStates(device) {
  const isOn = device.motorState === 'ON';
  return {
    pin2_RA0_AN0_VR: `${device.phaseVoltage?.r ?? 0} V`,
    pin3_RA1_AN1_VY: `${device.phaseVoltage?.y ?? 0} V`,
    pin4_RA2_AN2_VB: `${device.phaseVoltage?.b ?? 0} V`,
    pin13_RC2_AN14_CT1: `${device.phaseCurrent?.r ?? 0} A`,
    pin7_RA5_AN4_CT2_STR: `${device.phaseCurrent?.y ?? 0} A`,
    pin5_RA3_AN3_CT3: `${device.phaseCurrent?.b ?? 0} A`,
    pin17_RC6_TX1: 'UART1 TX (9600 Bd)',
    pin18_RC7_RX1: 'UART1 RX (9600 Bd)',
    pin21_RB0_LORA_EN: 'HIGH (1 = Idle / Ready)',
    pin22_RB1_MOTOR_LED: isOn ? 'LOW (0 = LED ON)' : 'HIGH (1 = LED OFF)',
    pin23_RB2_OFFSW: 'HIGH (1 = Released)',
    pin24_RB3_ONSW: 'HIGH (1 = Released)',
    pin25_RB4_START_RELAY: isOn ? 'PULSED LOW (0 -> Contactor Latched)' : 'HIGH (1 = Relay OFF)',
    pin26_RB5_STOP_RELAY: isOn ? 'HIGH (1 = Relay OFF)' : 'PULSED LOW (0 -> Contactor Released)'
  };
}

// ============================================================================
// Persistent State Management (File-Backed Disk Storage)
// ============================================================================
function createInitialState() {
  return {
    preferences: {
      customerId: '',
      controllerIp: DEFAULT_CONTROLLER_IP,
      softApIp: DEFAULT_SOFTAP_IP,
      portalMode: 'builtin'
    },
    softApConfig: {
      apSsid: 'KKSAKTHI_LORA_AP',
      stationSsid: '',
      stationPassword: '',
      customerId: '',
      controllerIp: DEFAULT_CONTROLLER_IP,
      gatewayIp: '192.168.1.1',
      subnetMask: '255.255.255.0',
      loraFrequency: '433 MHz (Ebyte E32-433T20D)',
      devEui: '',
      appKey: '',
      autoRestartOnPower: true,
      dryRunCutoffAmps: 3.5,
      overloadCutoffAmps: 18.0,
      tripDelaySec: 10,
      lastSyncedAt: null
    },
    syncHistory: [],
    devices: [],
    commandQueue: [],
    onOffLogs: []
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const initial = createInitialState();
      return {
        preferences: { ...initial.preferences, ...(parsed.preferences || {}) },
        softApConfig: { ...initial.softApConfig, ...(parsed.softApConfig || {}) },
        syncHistory: Array.isArray(parsed.syncHistory) ? parsed.syncHistory : [],
        devices: Array.isArray(parsed.devices) ? parsed.devices : [],
        commandQueue: Array.isArray(parsed.commandQueue) ? parsed.commandQueue : [],
        onOffLogs: Array.isArray(parsed.onOffLogs) ? parsed.onOffLogs : []
      };
    }
  } catch (err) {
    console.error('Failed to load state file, initializing clean state:', err.message);
  }
  return createInitialState();
}

const appState = loadState();

function saveState() {
  db.saveFallbackFile(appState);
}

async function persistSettings() {
  await db.saveSettings(appState.preferences, appState.softApConfig, appState);
}

async function persistDevice(device) {
  await db.upsertDevice(device, appState);
}

function deriveHardwareOnOffReason(device, prevState, newState, faultStatus, mode, extra = {}) {
  const cleanFault = String(faultStatus || device?.faultStatus || 'NORMAL').trim().toUpperCase();
  const cleanMode = String(mode || device?.mode || 'AUTO').trim().toUpperCase();
  const dryLimit = device?.dryRunCutoffAmps ?? 3.5;
  const ovlLimit = device?.overloadCutoffAmps ?? 18.0;
  const delaySec = device?.tripDelaySec ?? 10;
  const vr = extra.phaseVoltage?.r ?? device?.phaseVoltage?.r ?? 0;
  const vy = extra.phaseVoltage?.y ?? device?.phaseVoltage?.y ?? 0;
  const vb = extra.phaseVoltage?.b ?? device?.phaseVoltage?.b ?? 0;
  const runTime = device?.runTimeFormatted || '00:00';
  const schedStart = device?.schedule?.startTime || '06:00';
  const schedStop = device?.schedule?.stopTime || '09:00';

  if (extra.customReason && String(extra.customReason).trim()) {
    return {
      reasonCode: String(extra.customReasonCode || (newState === 'ON' ? 'CUSTOM_ON' : 'CUSTOM_OFF')).trim().toUpperCase(),
      reason: String(extra.customReason).trim()
    };
  }

  if (extra.isInitialSync) {
    return {
      reasonCode: 'INITIAL_HARDWARE_SYNC',
      reason: newState === 'ON'
        ? `Motor detected ON during initial hardware link (${cleanMode} mode)`
        : `Motor detected OFF during initial hardware link (${cleanFault})`
    };
  }

  if (newState === 'OFF') {
    if (cleanFault === 'DRY_RUN_FAULT') {
      return {
        reasonCode: 'DRY_RUN_FAULT',
        reason: `Tripped OFF due to Dry-Run Fault (Current < ${dryLimit}A for ${delaySec}s)`
      };
    }
    if (cleanFault === 'PHASE_FAILURE') {
      return {
        reasonCode: 'PHASE_FAILURE',
        reason: prevState === 'OFF'
          ? `Motor Start Blocked due to 3-Phase Voltage Failure (R:${vr}V Y:${vy}V B:${vb}V < 180V)`
          : `Tripped OFF due to 3-Phase Under-Voltage / Phase Failure (R:${vr}V Y:${vy}V B:${vb}V < 180V)`
      };
    }
    if (cleanFault === 'OVERLOAD_FAULT') {
      return {
        reasonCode: 'OVERLOAD_FAULT',
        reason: `Tripped OFF due to Overload Current Fault (Current > ${ovlLimit}A for ${delaySec}s)`
      };
    }
    if (cleanMode === 'TIMER') {
      return {
        reasonCode: 'TIMER_SCHEDULE_OFF',
        reason: `Turned OFF automatically by Timer Schedule (${schedStart}-${schedStop}, Run time: ${runTime})`
      };
    }
    return {
      reasonCode: 'MANUAL_OFFSW_BUTTON',
      reason: 'Turned OFF manually via Starter Panel OFFSW Pushbutton (Pin 23 RB2)'
    };
  }

  // newState === 'ON'
  if (cleanMode === 'TIMER') {
    return {
      reasonCode: 'TIMER_SCHEDULE_ON',
      reason: `Turned ON automatically by Timer Schedule (${schedStart}-${schedStop})`
    };
  }
  if (cleanMode === 'MANUAL') {
    return {
      reasonCode: 'MANUAL_ONSW_BUTTON',
      reason: 'Turned ON manually via Starter Panel ONSW Pushbutton (Pin 24 RB3)'
    };
  }
  return {
    reasonCode: 'HARDWARE_ONSW_OR_AUTORESTART',
    reason: 'Turned ON at Starter Panel (Manual ONSW Pin 24 RB3 or Auto-Restart on 3-Phase Power Restore)'
  };
}

async function recordOnOffLog(device, details = {}) {
  if (!device || device.role === 'MASTER') return null;
  const eventState = (details.event || device.motorState) === 'ON' ? 'ON' : 'OFF';
  const prevState = details.previousState || (eventState === 'ON' ? 'OFF' : 'ON');
  const nowIso = details.timestamp || new Date().toISOString();

  device.lastStateChangeAt = nowIso;
  device.lastStateReason = details.reason || (eventState === 'ON' ? 'Device turned ON' : 'Device turned OFF');
  device.lastStateReasonCode = details.reasonCode || (eventState === 'ON' ? 'MOTOR_ON' : 'MOTOR_OFF');

  return db.insertOnOffLog(
    {
      deviceId: device.deviceId,
      deviceName: device.name || device.deviceId,
      masterId: device.masterId || null,
      customerId: device.customerId || appState.preferences.customerId || '',
      event: eventState,
      previousState: prevState,
      reasonCode: device.lastStateReasonCode,
      reason: device.lastStateReason,
      triggerSource: details.triggerSource || 'HARDWARE_PACKET',
      mode: device.mode || 'AUTO',
      faultStatus: device.faultStatus || 'NORMAL',
      runTimeFormatted: device.runTimeFormatted || '00:00',
      timestamp: nowIso
    },
    appState
  );
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildUrls(prefs) {
  const cid = (prefs.customerId || '').trim();
  const ip = (prefs.controllerIp || '').trim() || DEFAULT_CONTROLLER_IP;
  const softApIp = (prefs.softApIp || '').trim() || DEFAULT_SOFTAP_IP;
  return {
    cloudLoginUrl: `/cloud-portal/newcustomerlogin.php`,
    smartLoginUrl: `/cloud-portal/cdevicelist.php?customerid=${encodeURIComponent(cid)}`,
    syncHardwareUrl: cid.length > 0 ? `/*x${cid}/` : `/*x/`,
    controllerIp: ip,
    softApIp: softApIp
  };
}

function attemptHardwareGet(ip, pathStr, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: ip,
        port: 80,
        path: pathStr,
        timeout: timeoutMs
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({
            reachable: true,
            statusCode: res.statusCode,
            response: body.trim() || `HTTP ${res.statusCode} OK`
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, response: null });
    });
    req.on('error', () => {
      resolve({ reachable: false, response: null });
    });
  });
}

// ============================================================================
// 1. Health, Pinout Spec & App Configuration Endpoints
// ============================================================================
app.get('/api/health', async (req, res) => {
  const apkPath = path.join(__dirname, 'public', 'download', 'SmartLoraMotor.apk');
  const apkExists = fs.existsSync(apkPath);
  const apkSize = apkExists ? fs.statSync(apkPath).size : 0;

  const mastersCount = appState.devices.filter((d) => d.role === 'MASTER').length;
  const slavesCount = appState.devices.filter((d) => d.role !== 'MASTER').length;
  const storage = db.getStorageStatus();
  const onOffLogsCount = await db.getOnOffLogsCount(appState);

  res.json({
    status: 'ok',
    standalone: true,
    appName: 'KKSakthiFarms Smart Motor Controller',
    companyName: 'KKSakthiFarms',
    tagline: 'Agricultural & Industrial Wireless Automation',
    version: '1.0.0',
    uptimeSeconds: Math.round(process.uptime()),
    storage,
    onOffLogsCount,
    voltageLogsCount: onOffLogsCount,
    devicesSummary: {
      total: appState.devices.length,
      masters: mastersCount,
      slaves: slavesCount
    },
    apkAvailable: apkExists,
    apkDownloadUrl: apkExists ? '/download/SmartLoraMotor.apk' : null,
    apkSizeBytes: apkSize,
    defaults: {
      controllerIp: DEFAULT_CONTROLLER_IP,
      softApIp: DEFAULT_SOFTAP_IP
    }
  });
});

app.get('/api/hardware/pinout', (req, res) => {
  res.json(PIC18F25K22_HARDWARE_SPEC);
});

// ============================================================================
// 2. AppPreferences API
// ============================================================================
app.get('/api/settings', (req, res) => {
  res.json({
    preferences: appState.preferences,
    urls: buildUrls(appState.preferences),
    syncHistory: appState.syncHistory.slice(0, 10)
  });
});

app.post('/api/settings', async (req, res) => {
  const { customerId, controllerIp, softApIp, portalMode } = req.body || {};

  if (typeof customerId === 'string') {
    appState.preferences.customerId = customerId.trim().toUpperCase();
  }
  if (typeof controllerIp === 'string') {
    appState.preferences.controllerIp = controllerIp.trim() || DEFAULT_CONTROLLER_IP;
  }
  if (typeof softApIp === 'string') {
    appState.preferences.softApIp = softApIp.trim() || DEFAULT_SOFTAP_IP;
  }
  if (typeof portalMode === 'string') {
    appState.preferences.portalMode = portalMode;
  }

  await persistSettings();

  res.json({
    message: 'SAVED',
    preferences: appState.preferences,
    urls: buildUrls(appState.preferences),
    storage: db.getStorageStatus()
  });
});

// ============================================================================
// 3. Hardware Controller Sync API
// ============================================================================
app.get(/^\/\*x([^/]*)\/?$/, async (req, res) => {
  const syncedCid = (req.params[0] || '').trim().toUpperCase();
  if (syncedCid) {
    appState.preferences.customerId = syncedCid;
    appState.softApConfig.customerId = syncedCid;
  }
  appState.softApConfig.lastSyncedAt = new Date().toISOString();
  await persistSettings();

  res.type('text/plain').send(
    `OK: KKSAKTHI_LORA_CONTROLLER SYNCED | CUSTOMER_ID=${syncedCid || 'UNSET'} | IP=${appState.preferences.controllerIp}`
  );
});

app.post('/api/hardware/sync', async (req, res) => {
  const cid = typeof req.body?.customerId === 'string'
    ? req.body.customerId.trim().toUpperCase()
    : appState.preferences.customerId;
  const ip = (typeof req.body?.controllerIp === 'string' && req.body.controllerIp.trim())
    ? req.body.controllerIp.trim()
    : appState.preferences.controllerIp || DEFAULT_CONTROLLER_IP;

  appState.preferences.customerId = cid;
  appState.preferences.controllerIp = ip;
  appState.softApConfig.customerId = cid;
  appState.softApConfig.controllerIp = ip;
  appState.softApConfig.lastSyncedAt = new Date().toISOString();

  const targetCommand = cid.length > 0 ? `/*x${cid}/` : `/*x/`;
  const hwProbe = await attemptHardwareGet(ip, targetCommand, 2000);

  const statusLabel = hwProbe.reachable ? 'HARDWARE_SYNCED' : 'SAVED_TO_SERVER';
  const responseMsg = hwProbe.reachable
    ? `Controller at ${ip} responded: ${hwProbe.response}`
    : `Settings saved on server [CID=${cid || 'UNSET'} | IP=${ip}]. Ready for ESP32 Master sync.`;

  appState.syncHistory.unshift({
    id: Date.now(),
    timestamp: new Date().toISOString(),
    targetUrl: targetCommand,
    customerId: cid,
    controllerIp: ip,
    status: statusLabel,
    response: responseMsg
  });

  if (appState.syncHistory.length > 50) {
    appState.syncHistory = appState.syncHistory.slice(0, 50);
  }

  await persistSettings();

  return res.json({
    success: true,
    hardwareReachable: hwProbe.reachable,
    targetUrl: targetCommand,
    title: hwProbe.reachable ? 'Hardware Controller Synced' : 'Controller Settings Saved',
    message: responseMsg,
    rawResponse: responseMsg
  });
});

// ============================================================================
// 4. SoftAP Direct Setup API
// ============================================================================
app.get('/api/softap', (req, res) => {
  res.json({
    softApIp: appState.preferences.softApIp || DEFAULT_SOFTAP_IP,
    config: appState.softApConfig
  });
});

app.post('/api/softap', async (req, res) => {
  const updates = req.body || {};
  appState.softApConfig = {
    ...appState.softApConfig,
    ...updates,
    lastSyncedAt: new Date().toISOString()
  };
  if (typeof updates.customerId === 'string') {
    appState.preferences.customerId = updates.customerId.trim().toUpperCase();
    appState.softApConfig.customerId = appState.preferences.customerId;
  }
  if (typeof updates.controllerIp === 'string' && updates.controllerIp.trim()) {
    appState.preferences.controllerIp = updates.controllerIp.trim();
    appState.softApConfig.controllerIp = appState.preferences.controllerIp;
  }

  await persistSettings();

  res.json({
    success: true,
    message: 'SoftAP Hardware Parameters Saved',
    config: appState.softApConfig,
    storage: db.getStorageStatus()
  });
});

// ============================================================================
// 5. Master (ESP32) & Slave (PIC18F25K22) Devices CRUD & Control API
// ============================================================================
app.get('/api/devices', (req, res) => {
  const cidFilter = (req.query.customerid || '').trim().toUpperCase();
  const roleFilter = (req.query.role || '').trim().toUpperCase();
  const masterIdFilter = (req.query.masterId || '').trim().toUpperCase();

  let list = appState.devices.map((d) => {
    if (d.role === 'MASTER') return d;
    return {
      ...d,
      lastTelemetryPacket: d.lastTelemetryPacket || formatPicTelemetryPacket(d),
      pinStates: getPicPinStates(d)
    };
  });

  if (cidFilter) {
    list = list.filter((d) => !d.customerId || d.customerId.toUpperCase() === cidFilter);
  }
  if (roleFilter === 'MASTER' || roleFilter === 'SLAVE') {
    list = list.filter((d) => (d.role || 'SLAVE') === roleFilter);
  }
  if (masterIdFilter) {
    list = list.filter((d) => (d.masterId || '').toUpperCase() === masterIdFilter);
  }

  const masters = appState.devices.filter((d) => d.role === 'MASTER');
  const slaves = appState.devices.filter((d) => d.role !== 'MASTER');

  res.json({
    customerId: cidFilter || appState.preferences.customerId,
    summary: {
      total: appState.devices.length,
      mastersCount: masters.length,
      slavesCount: slaves.length
    },
    devices: list
  });
});

app.post('/api/devices', async (req, res) => {
  const body = req.body || {};
  const role = String(body.role || 'SLAVE').trim().toUpperCase() === 'MASTER' ? 'MASTER' : 'SLAVE';

  const existingRoleCount = appState.devices.filter((d) => d.role === role).length;
  const defaultPrefix = role === 'MASTER' ? 'ESP32-MST' : 'PIC18-SLV';
  const rawDeviceId = String(body.deviceId || `${defaultPrefix}-${String(existingRoleCount + 1).padStart(2, '0')}`)
    .trim()
    .toUpperCase();

  if (!rawDeviceId) {
    return res.status(400).json({ error: 'Device ID is required' });
  }

  if (appState.devices.some((d) => d.deviceId.toUpperCase() === rawDeviceId)) {
    return res.status(409).json({ error: `Device with ID "${rawDeviceId}" already exists` });
  }

  const rawName = String(body.name || '').trim();
  if (!rawName) {
    return res.status(400).json({ error: 'Device name is required' });
  }

  const customerId = String(body.customerId ?? appState.preferences.customerId ?? '')
    .trim()
    .toUpperCase();
  const now = new Date().toISOString();

  let newDevice;

  if (role === 'MASTER') {
    newDevice = {
      deviceId: rawDeviceId,
      name: rawName,
      role: 'MASTER',
      hardwareType: String(body.hardwareType || 'ESP32 Master').trim(),
      customerId,
      controllerIp: String(body.controllerIp || appState.preferences.controllerIp || DEFAULT_CONTROLLER_IP).trim(),
      loraFrequency: String(body.loraFrequency || appState.softApConfig.loraFrequency || '433 MHz (Ebyte E32-433T20D)').trim(),
      devEui: String(body.devEui || '').trim().toUpperCase(),
      uartConfig: '9600 Baud 8N1 (E32-433T20D 433 MHz)',
      status: 'READY',
      loraRssi: Number.isFinite(+body.loraRssi) ? +body.loraRssi : 0,
      loraSnr: Number.isFinite(+body.loraSnr) ? +body.loraSnr : 0,
      createdAt: now,
      lastUpdated: now
    };
  } else {
    const masterId = String(body.masterId || '').trim().toUpperCase();
    if (masterId && !appState.devices.some((d) => d.role === 'MASTER' && d.deviceId === masterId)) {
      return res.status(400).json({ error: `Linked Master Device "${masterId}" does not exist` });
    }

    const slaveAddress = String(body.slaveAddress ?? (existingRoleCount + 1)).trim();
    const deviceIdChar = String(body.deviceIdChar || 'C').trim().toUpperCase().charAt(0) || 'C';
    const tokenId = String(body.tokenId || `PIC18-${slaveAddress.padStart(2, '0')}`).trim().toUpperCase();
    const reqMode = String(body.mode || 'AUTO').toUpperCase();

    newDevice = {
      deviceId: rawDeviceId,
      name: rawName,
      role: 'SLAVE',
      hardwareType: String(body.hardwareType || 'PIC18F25K22 (28-Pin SPDIP @ 20MHz)').trim(),
      masterId,
      slaveAddress,
      deviceIdChar,
      tokenId,
      customerId,
      hp: String(body.hp || '5.0 HP 3-Phase').trim(),
      motorState: 'OFF',
      mode: ['MANUAL', 'AUTO', 'TIMER'].includes(reqMode) ? reqMode : 'AUTO',
      phaseVoltage: {
        r: Number.isFinite(+body.phaseVoltage?.r) ? +body.phaseVoltage.r : 0,
        y: Number.isFinite(+body.phaseVoltage?.y) ? +body.phaseVoltage.y : 0,
        b: Number.isFinite(+body.phaseVoltage?.b) ? +body.phaseVoltage.b : 0
      },
      calibrationVoltage: {
        r: Number.isFinite(+body.calibrationVoltage?.r) ? +body.calibrationVoltage.r : 415,
        y: Number.isFinite(+body.calibrationVoltage?.y) ? +body.calibrationVoltage.y : 415,
        b: Number.isFinite(+body.calibrationVoltage?.b) ? +body.calibrationVoltage.b : 415
      },
      phaseCurrent: {
        r: Number.isFinite(+body.phaseCurrent?.r) ? +body.phaseCurrent.r : 0.0,
        y: Number.isFinite(+body.phaseCurrent?.y) ? +body.phaseCurrent.y : 0.0,
        b: Number.isFinite(+body.phaseCurrent?.b) ? +body.phaseCurrent.b : 0.0
      },
      powerFactor: Number.isFinite(+body.powerFactor) ? +body.powerFactor : 0.0,
      loraRssi: Number.isFinite(+body.loraRssi) ? +body.loraRssi : 0,
      loraSnr: Number.isFinite(+body.loraSnr) ? +body.loraSnr : 0,
      waterFlowLpm: Number.isFinite(+body.waterFlowLpm) ? +body.waterFlowLpm : 0,
      runTimeFormatted: '00:00',
      runTimeMinutes: Number.isFinite(+body.runTimeMinutes) ? +body.runTimeMinutes : 0,
      dryRunCutoffAmps: Number.isFinite(+body.dryRunCutoffAmps) ? +body.dryRunCutoffAmps : 3.5,
      overloadCutoffAmps: Number.isFinite(+body.overloadCutoffAmps) ? +body.overloadCutoffAmps : 18.0,
      tripDelaySec: Number.isFinite(+body.tripDelaySec) ? +body.tripDelaySec : 10,
      faultCode: 0,
      faultStatus: 'NORMAL',
      schedule: {
        enabled: Boolean(body.schedule?.enabled),
        timerType: String(body.schedule?.timerType || 'ON_TIMER').toUpperCase() === 'CYCLIC' ? 'CYCLIC' : 'ON_TIMER',
        startTime: String(body.schedule?.startTime || '06:00').trim(),
        stopTime: String(body.schedule?.stopTime || '09:00').trim()
      },
      lastCommandFrame: null,
      lastTelemetryPacket: null,
      createdAt: now,
      lastUpdated: now
    };

    newDevice.lastCommandFrame = buildCHashFrame(newDevice);
    newDevice.lastTelemetryPacket = formatPicTelemetryPacket(newDevice);
    newDevice.pinStates = getPicPinStates(newDevice);
  }

  appState.devices.push(newDevice);
  await persistDevice(newDevice);

  res.status(201).json({ success: true, device: newDevice });
});

app.put('/api/devices/:deviceId', async (req, res) => {
  const targetId = (req.params.deviceId || '').trim().toUpperCase();
  const device = appState.devices.find((d) => d.deviceId.toUpperCase() === targetId);

  if (!device) {
    return res.status(404).json({ error: 'Device not found' });
  }

  const body = req.body || {};
  const now = new Date().toISOString();

  if (typeof body.name === 'string' && body.name.trim()) {
    device.name = body.name.trim();
  }
  if (typeof body.customerId === 'string') {
    device.customerId = body.customerId.trim().toUpperCase();
  }
  if (typeof body.hardwareType === 'string' && body.hardwareType.trim()) {
    device.hardwareType = body.hardwareType.trim();
  }

  if (device.role === 'MASTER') {
    if (typeof body.controllerIp === 'string' && body.controllerIp.trim()) {
      device.controllerIp = body.controllerIp.trim();
    }
    if (typeof body.loraFrequency === 'string' && body.loraFrequency.trim()) {
      device.loraFrequency = body.loraFrequency.trim();
    }
    if (typeof body.devEui === 'string') {
      device.devEui = body.devEui.trim().toUpperCase();
    }
    if (typeof body.status === 'string' && body.status.trim()) {
      device.status = body.status.trim().toUpperCase();
    }
  } else {
    if (typeof body.masterId === 'string') {
      const newMasterId = body.masterId.trim().toUpperCase();
      if (newMasterId && !appState.devices.some((d) => d.role === 'MASTER' && d.deviceId === newMasterId)) {
        return res.status(400).json({ error: `Linked Master Device "${newMasterId}" does not exist` });
      }
      device.masterId = newMasterId;
    }
    if (body.slaveAddress !== undefined) {
      device.slaveAddress = String(body.slaveAddress).trim();
    }
    if (typeof body.deviceIdChar === 'string' && body.deviceIdChar.trim()) {
      device.deviceIdChar = body.deviceIdChar.trim().toUpperCase().charAt(0);
    }
    if (typeof body.tokenId === 'string' && body.tokenId.trim()) {
      device.tokenId = body.tokenId.trim().toUpperCase();
    }
    if (typeof body.hp === 'string' && body.hp.trim()) {
      device.hp = body.hp.trim();
    }
    if (typeof body.mode === 'string') {
      const m = body.mode.trim().toUpperCase();
      if (['MANUAL', 'AUTO', 'TIMER'].includes(m)) device.mode = m;
    }
    if (Number.isFinite(+body.dryRunCutoffAmps)) {
      device.dryRunCutoffAmps = +body.dryRunCutoffAmps;
    }
    if (Number.isFinite(+body.overloadCutoffAmps)) {
      device.overloadCutoffAmps = +body.overloadCutoffAmps;
    }
    if (Number.isFinite(+body.tripDelaySec)) {
      device.tripDelaySec = Math.max(2, Math.min(99, Math.round(+body.tripDelaySec)));
    }
    if (body.schedule && typeof body.schedule === 'object') {
      device.schedule = {
        enabled: body.schedule.enabled !== undefined ? Boolean(body.schedule.enabled) : device.schedule.enabled,
        timerType: String(body.schedule.timerType || device.schedule?.timerType || 'ON_TIMER').toUpperCase() === 'CYCLIC'
          ? 'CYCLIC'
          : 'ON_TIMER',
        startTime: String(body.schedule.startTime || device.schedule?.startTime || '06:00').trim(),
        stopTime: String(body.schedule.stopTime || device.schedule?.stopTime || '09:00').trim()
      };
      // Queue "C&" schedule configuration frame for the PIC18F25K22 Slave
      const schedFrame = buildCAmpFrame(device);
      device.lastCommandFrame = schedFrame;
      appState.commandQueue.push({
        commandId: `CMD-${Date.now()}-SCHED`,
        timestamp: now,
        masterId: device.masterId || null,
        deviceId: device.deviceId,
        slaveAddress: device.slaveAddress || null,
        commandType: 'C&',
        loraFrame: schedFrame,
        status: 'PENDING'
      });
    }

    // Queue updated "C#" configuration frame for the PIC18F25K22 Slave
    const cHashFrame = buildCHashFrame(device);
    device.lastCommandFrame = cHashFrame;
    device.pinStates = getPicPinStates(device);
    appState.commandQueue.push({
      commandId: `CMD-${Date.now()}-CFG`,
      timestamp: now,
      masterId: device.masterId || null,
      deviceId: device.deviceId,
      slaveAddress: device.slaveAddress || null,
      commandType: 'C#',
      loraFrame: cHashFrame,
      status: 'PENDING'
    });
  }

  device.lastUpdated = now;
  await persistDevice(device);

  res.json({ success: true, device });
});

app.delete('/api/devices/:deviceId', async (req, res) => {
  const targetId = (req.params.deviceId || '').trim().toUpperCase();
  const idx = appState.devices.findIndex((d) => d.deviceId.toUpperCase() === targetId);

  if (idx === -1) {
    return res.status(404).json({ error: 'Device not found' });
  }

  const [removed] = appState.devices.splice(idx, 1);

  if (removed.role === 'MASTER') {
    for (const d of appState.devices) {
      if (d.role === 'SLAVE' && (d.masterId || '').toUpperCase() === targetId) {
        d.masterId = '';
        await persistDevice(d);
      }
    }
  }

  appState.commandQueue = appState.commandQueue.filter(
    (cmd) => cmd.deviceId !== targetId && cmd.masterId !== targetId
  );

  await db.deleteDeviceById(targetId, appState);
  res.json({ success: true, removed });
});

// Control a Master or PIC18F25K22 Slave (Generates exact "C#", "C&", "M", or "c" LoRa UART frames)
app.post('/api/devices/:deviceId/control', async (req, res) => {
  const targetId = (req.params.deviceId || '').trim().toUpperCase();
  const { action, mode, schedule, clearFault, dryRunCutoffAmps, tripDelaySec, reason } = req.body || {};
  const device = appState.devices.find((d) => d.deviceId.toUpperCase() === targetId);

  if (!device) {
    return res.status(404).json({ error: 'Device not found' });
  }

  const now = new Date().toISOString();

  if (device.role === 'MASTER') {
    if (action === 'SYNC' || action === 'PING') {
      device.status = 'ONLINE';
    } else if (action === 'RESTART') {
      device.status = 'RESTARTING';
    }
    device.lastUpdated = now;
    await persistDevice(device);
    return res.json({ success: true, device });
  }

  const prevState = device.motorState === 'ON' ? 'ON' : 'OFF';

  if (clearFault) {
    device.faultCode = 0;
    device.faultStatus = 'NORMAL';
  }
  if (Number.isFinite(+dryRunCutoffAmps)) {
    device.dryRunCutoffAmps = +dryRunCutoffAmps;
  }
  if (Number.isFinite(+tripDelaySec)) {
    device.tripDelaySec = Math.max(2, Math.min(99, Math.round(+tripDelaySec)));
  }

  if (mode && ['MANUAL', 'AUTO', 'TIMER'].includes(String(mode).toUpperCase())) {
    device.mode = String(mode).toUpperCase();
  }

  let commandType = 'C#';
  let loraFrame = '';

  if (action === 'POLL' || action === 'STATUS') {
    commandType = 'c';
    loraFrame = 'c';
  } else if (action === 'SCHEDULE' && schedule && typeof schedule === 'object') {
    device.schedule = { ...device.schedule, ...schedule };
    if (device.schedule.enabled) device.mode = 'TIMER';
    commandType = 'C&';
    loraFrame = buildCAmpFrame(device);
  } else {
    if (action === 'ON' || action === 'START') {
      device.motorState = 'ON';
      device.faultCode = 0;
      device.faultStatus = 'NORMAL';
    } else if (action === 'OFF' || action === 'STOP') {
      device.motorState = 'OFF';
      device.phaseCurrent = { r: 0.0, y: 0.0, b: 0.0 };
      device.powerFactor = 0.0;
      device.waterFlowLpm = 0;
    } else if (action === 'TOGGLE') {
      const turningOn = device.motorState !== 'ON';
      device.motorState = turningOn ? 'ON' : 'OFF';
      if (turningOn) {
        device.faultCode = 0;
        device.faultStatus = 'NORMAL';
      } else {
        device.phaseCurrent = { r: 0.0, y: 0.0, b: 0.0 };
        device.powerFactor = 0.0;
        device.waterFlowLpm = 0;
      }
    }

    if (schedule && typeof schedule === 'object') {
      device.schedule = { ...device.schedule, ...schedule };
    }

    commandType = 'C#';
    loraFrame = buildCHashFrame(device);
  }

  device.lastCommandFrame = loraFrame;
  device.lastTelemetryPacket = formatPicTelemetryPacket(device);
  device.pinStates = getPicPinStates(device);
  device.lastUpdated = now;

  const commandEntry = {
    commandId: `CMD-${Date.now()}`,
    timestamp: now,
    masterId: device.masterId || null,
    deviceId: device.deviceId,
    slaveAddress: device.slaveAddress || null,
    commandType,
    loraFrame,
    motorState: device.motorState,
    mode: device.mode,
    schedule: device.schedule,
    status: 'PENDING'
  };
  appState.commandQueue.push(commandEntry);
  if (appState.commandQueue.length > 200) {
    appState.commandQueue = appState.commandQueue.slice(-200);
  }

  // Record ON/OFF log in MongoDB ONLY when motor ON/OFF state changes
  let onOffLog = null;
  if (device.motorState !== prevState) {
    const isTurningOn = device.motorState === 'ON';
    const customReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    const reasonCode = isTurningOn ? 'REMOTE_WEB_START' : 'REMOTE_WEB_STOP';
    const reasonText = customReason || (isTurningOn
      ? `Turned ON remotely via Web/App Control Center (Command ${loraFrame})`
      : `Turned OFF remotely via Web/App Control Center (Command ${loraFrame})`);

    onOffLog = await recordOnOffLog(device, {
      event: device.motorState,
      previousState: prevState,
      reasonCode,
      reason: reasonText,
      triggerSource: 'WEB_APP',
      timestamp: now
    });
  }

  await persistDevice(device);
  res.json({ success: true, device, command: commandEntry, onOffLog });
});

// 3-Phase Voltage Calibration ("M" + RRRYYYBBB -> PIC18F25K22 EEPROM)
app.post('/api/devices/:deviceId/calibrate', async (req, res) => {
  const targetId = (req.params.deviceId || '').trim().toUpperCase();
  const device = appState.devices.find((d) => d.deviceId.toUpperCase() === targetId);

  if (!device || device.role === 'MASTER') {
    return res.status(404).json({ error: 'PIC18F25K22 Slave device not found' });
  }

  const { r, y, b } = req.body || {};
  const vr = Math.max(100, Math.min(600, Math.round(Number(r) || 415)));
  const vy = Math.max(100, Math.min(600, Math.round(Number(y) || 415)));
  const vb = Math.max(100, Math.min(600, Math.round(Number(b) || 415)));

  device.calibrationVoltage = { r: vr, y: vy, b: vb };
  const loraFrame = buildVoltageCalFrame(vr, vy, vb);
  device.lastCommandFrame = loraFrame;
  device.lastUpdated = new Date().toISOString();

  const commandEntry = {
    commandId: `CMD-${Date.now()}-CAL`,
    timestamp: device.lastUpdated,
    masterId: device.masterId || null,
    deviceId: device.deviceId,
    slaveAddress: device.slaveAddress || null,
    commandType: 'M',
    loraFrame,
    status: 'PENDING'
  };
  appState.commandQueue.push(commandEntry);
  await persistDevice(device);

  res.json({
    success: true,
    loraFrame,
    message: `Queued PIC18F25K22 3-Phase Calibration Frame "${loraFrame}" (Expects "****" ACK on UART1)`,
    device,
    command: commandEntry
  });
});

// ============================================================================
// 6. Real Hardware Telemetry & Raw "$C..." Packet Ingestion API
// ============================================================================
app.post('/api/hardware/packet', async (req, res) => {
  const { masterId, deviceId, rawPacket, loraRssi, loraSnr, controllerIp } = req.body || {};
  const parsed = parsePicTelemetryPacket(rawPacket);

  if (!parsed) {
    return res.status(400).json({
      error: 'Invalid PIC18F25K22 telemetry packet. Expected 31-byte frame starting with "$C..."'
    });
  }

  const now = new Date().toISOString();
  let settingsNeedPersist = false;

  // Update or Auto-Register Master if masterId provided
  const cleanMasterId = masterId ? String(masterId).trim().toUpperCase() : '';
  if (cleanMasterId) {
    let master = appState.devices.find(
      (d) => d.role === 'MASTER' && d.deviceId.toUpperCase() === cleanMasterId
    );
    if (!master) {
      master = {
        deviceId: cleanMasterId,
        name: `ESP32 Master (${cleanMasterId})`,
        role: 'MASTER',
        hardwareType: 'ESP32 Master (E32-433T20D Bridge)',
        customerId: String(req.body?.customerId || appState.preferences.customerId || '').trim().toUpperCase(),
        controllerIp: String(controllerIp || appState.preferences.controllerIp || DEFAULT_CONTROLLER_IP).trim(),
        loraFrequency: '433 MHz (E32-433T20D Mode 0)',
        devEui: '',
        uartConfig: '9600 Baud 8N1 (LoRa Bridge)',
        status: 'ONLINE',
        loraRssi: Number.isFinite(+loraRssi) ? +loraRssi : 0,
        loraSnr: Number.isFinite(+loraSnr) ? +loraSnr : 0,
        createdAt: now,
        lastUpdated: now
      };
      appState.devices.push(master);
      settingsNeedPersist = true;
    } else {
      master.status = 'ONLINE';
      if (controllerIp && String(controllerIp).trim() !== master.controllerIp) {
        master.controllerIp = String(controllerIp).trim();
        settingsNeedPersist = true;
      }
      if (Number.isFinite(+loraRssi)) master.loraRssi = +loraRssi;
      if (Number.isFinite(+loraSnr)) master.loraSnr = +loraSnr;
      master.lastUpdated = now;
    }
  }

  // Locate target PIC18F25K22 Slave by deviceId, masterId, or deviceIdChar
  let slave = null;
  if (deviceId) {
    slave = appState.devices.find(
      (d) => d.role !== 'MASTER' && d.deviceId.toUpperCase() === String(deviceId).trim().toUpperCase()
    );
  }
  if (!slave && cleanMasterId) {
    slave = appState.devices.find(
      (d) => d.role !== 'MASTER' && (d.masterId || '').toUpperCase() === cleanMasterId
    );
  }
  if (!slave) {
    slave = appState.devices.find(
      (d) => d.role !== 'MASTER' && (d.deviceIdChar || 'C') === parsed.deviceIdChar
    );
  }

  let onOffLog = null;

  // Auto-register Slave if a real hardware packet arrives and no Slave exists yet
  if (!slave) {
    const newSlaveId = deviceId
      ? String(deviceId).trim().toUpperCase()
      : `PIC18-SLV-${parsed.deviceIdChar || '01'}`;
    slave = {
      deviceId: newSlaveId,
      name: `PIC18F25K22 Starter (${newSlaveId})`,
      role: 'SLAVE',
      hardwareType: 'PIC18F25K22 (28-Pin SPDIP @ 20MHz)',
      masterId: cleanMasterId,
      slaveAddress: '1',
      deviceIdChar: parsed.deviceIdChar || 'C',
      tokenId: `PIC18-01`,
      customerId: String(req.body?.customerId || appState.preferences.customerId || '').trim().toUpperCase(),
      hp: '5.0 HP 3-Phase',
      motorState: parsed.motorState,
      mode: parsed.mode,
      phaseVoltage: parsed.phaseVoltage,
      calibrationVoltage: { r: 415, y: 415, b: 415 },
      phaseCurrent: parsed.phaseCurrent,
      powerFactor: 0.0,
      loraRssi: Number.isFinite(+loraRssi) ? +loraRssi : 0,
      loraSnr: Number.isFinite(+loraSnr) ? +loraSnr : 0,
      waterFlowLpm: 0,
      runTimeFormatted: parsed.runTimeFormatted,
      runTimeMinutes: parsed.runTimeMinutes,
      dryRunCutoffAmps: 3.5,
      overloadCutoffAmps: 18.0,
      tripDelaySec: 10,
      faultCode: parsed.faultCode,
      faultStatus: parsed.faultStatus,
      schedule: {
        enabled: false,
        timerType: 'ON_TIMER',
        startTime: '06:00',
        stopTime: '09:00'
      },
      lastCommandFrame: null,
      lastTelemetryPacket: parsed.rawPacket,
      createdAt: now,
      lastUpdated: now
    };
    slave.lastCommandFrame = buildCHashFrame(slave);
    slave.pinStates = getPicPinStates(slave);
    appState.devices.push(slave);
    settingsNeedPersist = true;

    const { reasonCode, reason } = deriveHardwareOnOffReason(
      slave,
      parsed.motorState,
      parsed.motorState,
      parsed.faultStatus,
      parsed.mode,
      { isInitialSync: true, phaseVoltage: parsed.phaseVoltage }
    );
    onOffLog = await recordOnOffLog(slave, {
      event: parsed.motorState,
      previousState: parsed.motorState,
      reasonCode,
      reason,
      triggerSource: 'HARDWARE_PACKET',
      timestamp: now
    });
  } else {
    const prevState = slave.motorState === 'ON' ? 'ON' : 'OFF';
    const prevFaultCode = Number(slave.faultCode) || 0;
    const prevMode = slave.mode;

    slave.motorState = parsed.motorState;
    slave.faultCode = parsed.faultCode;
    slave.faultStatus = parsed.faultStatus;
    slave.phaseVoltage = parsed.phaseVoltage;
    slave.phaseCurrent = parsed.phaseCurrent;
    slave.runTimeFormatted = parsed.runTimeFormatted;
    slave.runTimeMinutes = parsed.runTimeMinutes;
    slave.mode = parsed.mode;
    slave.lastTelemetryPacket = parsed.rawPacket;
    if (cleanMasterId && !slave.masterId) {
      slave.masterId = cleanMasterId;
      settingsNeedPersist = true;
    }
    if (Number.isFinite(+loraRssi)) slave.loraRssi = +loraRssi;
    if (Number.isFinite(+loraSnr)) slave.loraSnr = +loraSnr;
    slave.pinStates = getPicPinStates(slave);
    slave.lastUpdated = now;

    const stateChanged = prevState !== parsed.motorState;
    const newFaultWhileOff = prevState === 'OFF' && parsed.motorState === 'OFF' && prevFaultCode === 0 && parsed.faultCode > 0;

    if (stateChanged || newFaultWhileOff) {
      const { reasonCode, reason } = deriveHardwareOnOffReason(
        slave,
        prevState,
        parsed.motorState,
        parsed.faultStatus,
        parsed.mode,
        { phaseVoltage: parsed.phaseVoltage, ampsCt1: parsed.ampsCt1 }
      );
      onOffLog = await recordOnOffLog(slave, {
        event: parsed.motorState,
        previousState: prevState,
        reasonCode,
        reason,
        triggerSource: 'HARDWARE_PACKET',
        timestamp: now
      });
      settingsNeedPersist = true;
    } else if (prevMode !== parsed.mode || prevFaultCode !== parsed.faultCode) {
      settingsNeedPersist = true;
    }
  }

  const pendingCommands = appState.commandQueue.filter((cmd) =>
    cmd.status === 'PENDING' &&
    ((slave && cmd.deviceId === slave.deviceId) ||
      (masterId && cmd.masterId === String(masterId).trim().toUpperCase()))
  );

  if (settingsNeedPersist) {
    await persistDevice(slave);
  }

  res.json({
    success: true,
    parsed,
    device: slave,
    onOffLog,
    pendingCommands
  });
});

app.post('/api/devices/:deviceId/telemetry', async (req, res) => {
  const targetId = (req.params.deviceId || '').trim().toUpperCase();
  const device = appState.devices.find((d) => d.deviceId.toUpperCase() === targetId);

  if (!device) {
    return res.status(404).json({ error: 'Device not found' });
  }

  const body = req.body || {};
  const now = new Date().toISOString();
  let settingsNeedPersist = false;
  let onOffLog = null;

  if (Number.isFinite(+body.loraRssi)) device.loraRssi = +body.loraRssi;
  if (Number.isFinite(+body.loraSnr)) device.loraSnr = +body.loraSnr;

  if (device.role === 'MASTER') {
    const newStatus = String(body.status || 'ONLINE').toUpperCase();
    if (newStatus !== device.status) {
      device.status = newStatus;
      settingsNeedPersist = true;
    }
    if (typeof body.controllerIp === 'string' && body.controllerIp.trim() && body.controllerIp.trim() !== device.controllerIp) {
      device.controllerIp = body.controllerIp.trim();
      settingsNeedPersist = true;
    }
  } else {
    const prevState = device.motorState === 'ON' ? 'ON' : 'OFF';
    const prevFaultStatus = device.faultStatus || 'NORMAL';
    const prevMode = device.mode;

    // Support rawPacket "$C..." directly inside /telemetry as well
    if (typeof body.rawPacket === 'string' && body.rawPacket.includes('$')) {
      const parsed = parsePicTelemetryPacket(body.rawPacket);
      if (parsed) {
        device.motorState = parsed.motorState;
        device.faultCode = parsed.faultCode;
        device.faultStatus = parsed.faultStatus;
        device.phaseVoltage = parsed.phaseVoltage;
        device.phaseCurrent = parsed.phaseCurrent;
        device.runTimeFormatted = parsed.runTimeFormatted;
        device.runTimeMinutes = parsed.runTimeMinutes;
        device.mode = parsed.mode;
        device.lastTelemetryPacket = parsed.rawPacket;
      }
    } else {
      if (body.motorState === 'ON' || body.motorState === 'OFF') {
        device.motorState = body.motorState;
      }
      if (['MANUAL', 'AUTO', 'TIMER'].includes(String(body.mode || '').toUpperCase())) {
        device.mode = String(body.mode).toUpperCase();
      }
      if (body.phaseVoltage && typeof body.phaseVoltage === 'object') {
        device.phaseVoltage = {
          r: Number.isFinite(+body.phaseVoltage.r) ? +body.phaseVoltage.r : device.phaseVoltage.r,
          y: Number.isFinite(+body.phaseVoltage.y) ? +body.phaseVoltage.y : device.phaseVoltage.y,
          b: Number.isFinite(+body.phaseVoltage.b) ? +body.phaseVoltage.b : device.phaseVoltage.b
        };
      }
      if (body.phaseCurrent && typeof body.phaseCurrent === 'object') {
        device.phaseCurrent = {
          r: Number.isFinite(+body.phaseCurrent.r) ? +body.phaseCurrent.r : device.phaseCurrent.r,
          y: Number.isFinite(+body.phaseCurrent.y) ? +body.phaseCurrent.y : device.phaseCurrent.y,
          b: Number.isFinite(+body.phaseCurrent.b) ? +body.phaseCurrent.b : device.phaseCurrent.b
        };
      }
      if (Number.isFinite(+body.powerFactor)) device.powerFactor = +body.powerFactor;
      if (Number.isFinite(+body.waterFlowLpm)) device.waterFlowLpm = +body.waterFlowLpm;
      if (Number.isFinite(+body.runTimeMinutes)) {
        device.runTimeMinutes = +body.runTimeMinutes;
        const hh = String(Math.floor(device.runTimeMinutes / 60) % 100).padStart(2, '0');
        const mm = String(device.runTimeMinutes % 60).padStart(2, '0');
        device.runTimeFormatted = `${hh}:${mm}`;
      }
      if (typeof body.faultStatus === 'string' && body.faultStatus.trim()) {
        device.faultStatus = body.faultStatus.trim().toUpperCase();
        device.faultCode = statusToFaultCode(device.faultStatus);
      }
      device.lastTelemetryPacket = formatPicTelemetryPacket(device);
    }
    device.pinStates = getPicPinStates(device);

    const stateChanged = prevState !== device.motorState;
    const newFaultWhileOff = prevState === 'OFF' && device.motorState === 'OFF' &&
      prevFaultStatus === 'NORMAL' && device.faultStatus !== 'NORMAL';

    if (stateChanged || newFaultWhileOff) {
      const { reasonCode, reason } = deriveHardwareOnOffReason(
        device,
        prevState,
        device.motorState,
        device.faultStatus,
        device.mode,
        {
          phaseVoltage: device.phaseVoltage,
          customReason: body.reason,
          customReasonCode: body.reasonCode
        }
      );
      onOffLog = await recordOnOffLog(device, {
        event: device.motorState,
        previousState: prevState,
        reasonCode,
        reason,
        triggerSource: typeof body.rawPacket === 'string' && body.rawPacket.includes('$') ? 'HARDWARE_PACKET' : 'TELEMETRY',
        timestamp: now
      });
      settingsNeedPersist = true;
    } else if (prevMode !== device.mode || prevFaultStatus !== device.faultStatus) {
      settingsNeedPersist = true;
    }
  }

  device.lastUpdated = now;

  const pendingCommands = appState.commandQueue.filter((cmd) =>
    cmd.status === 'PENDING' &&
    (cmd.deviceId === targetId || (device.role === 'MASTER' && cmd.masterId === targetId))
  );

  if (settingsNeedPersist) {
    await persistDevice(device);
  }

  res.json({ success: true, device, onOffLog, pendingCommands });
});

// ============================================================================
// 6B. Device ON/OFF Event Logs API (Time & Reason History in MongoDB)
// ============================================================================
async function handleGetOnOffLogs(req, res) {
  try {
    const { logs, stats } = await db.queryOnOffLogs(
      {
        deviceId: req.query.deviceId,
        customerId: req.query.customerid || req.query.customerId,
        event: req.query.event,
        hours: req.query.hours,
        limit: req.query.limit
      },
      appState
    );

    res.json({
      success: true,
      storage: db.getStorageStatus(),
      count: logs.length,
      stats,
      logs
    });
  } catch (err) {
    res.status(500).json({ error: `Failed to fetch ON/OFF logs: ${err.message}` });
  }
}

async function handleExportOnOffLogs(req, res) {
  try {
    const { logs } = await db.queryOnOffLogs(
      {
        deviceId: req.query.deviceId,
        customerId: req.query.customerid || req.query.customerId,
        event: req.query.event,
        hours: req.query.hours,
        limit: req.query.limit || 1000
      },
      appState
    );

    const csvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Timestamp',
      'Device ID',
      'Device Name',
      'Master ID',
      'Customer ID',
      'State (ON/OFF)',
      'Previous State',
      'Reason Code',
      'Why ON/OFF (Reason)',
      'Operating Mode',
      'Fault Status',
      'Run Time (HH:MM)',
      'Trigger Source'
    ].join(',');

    const rows = logs.map((l) => [
      csvCell(l.timestamp ? new Date(l.timestamp).toISOString() : ''),
      csvCell(l.deviceId),
      csvCell(l.deviceName),
      csvCell(l.masterId || ''),
      csvCell(l.customerId || ''),
      csvCell(l.event || 'OFF'),
      csvCell(l.previousState || 'OFF'),
      csvCell(l.reasonCode || ''),
      csvCell(l.reason || ''),
      csvCell(l.mode || 'AUTO'),
      csvCell(l.faultStatus || 'NORMAL'),
      csvCell(l.runTimeFormatted || '00:00'),
      csvCell(l.triggerSource || 'SYSTEM')
    ].join(','));

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="motor-on-off-logs.csv"');
    res.send([header, ...rows].join('\n'));
  } catch (err) {
    res.status(500).json({ error: `Failed to export ON/OFF logs: ${err.message}` });
  }
}

async function handleClearOnOffLogs(req, res) {
  try {
    const deleted = await db.clearOnOffLogs({ deviceId: req.query.deviceId }, appState);
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ error: `Failed to clear ON/OFF logs: ${err.message}` });
  }
}

app.get(['/api/on-off-logs', '/api/voltage-logs'], handleGetOnOffLogs);
app.get(['/api/on-off-logs/export', '/api/voltage-logs/export'], handleExportOnOffLogs);
app.delete(['/api/on-off-logs', '/api/voltage-logs'], handleClearOnOffLogs);

app.get('/api/masters/:masterId/commands', (req, res) => {
  const masterId = (req.params.masterId || '').trim().toUpperCase();
  const pending = appState.commandQueue.filter(
    (cmd) => cmd.status === 'PENDING' && (cmd.masterId === masterId || cmd.deviceId === masterId)
  );
  res.json({ masterId, commands: pending });
});

app.post('/api/masters/:masterId/commands/ack', (req, res) => {
  const masterId = (req.params.masterId || '').trim().toUpperCase();
  const { commandIds } = req.body || {};
  const idSet = new Set(Array.isArray(commandIds) ? commandIds : []);

  let ackCount = 0;
  appState.commandQueue.forEach((cmd) => {
    if (
      cmd.status === 'PENDING' &&
      (cmd.masterId === masterId || cmd.deviceId === masterId) &&
      (idSet.size === 0 || idSet.has(cmd.commandId))
    ) {
      cmd.status = 'ACKNOWLEDGED';
      cmd.acknowledgedAt = new Date().toISOString();
      ackCount++;
    }
  });

  saveState();
  res.json({ success: true, acknowledged: ackCount });
});

// ============================================================================
// 7. Self-Hosted Portal Endpoints (/cloud-portal/*)
// ============================================================================
app.all('/cloud-portal/newcustomerlogin.php', async (req, res) => {
  const submittedCid = (req.body?.customerid || req.query?.customerid || '').trim();
  if (req.method === 'POST' && submittedCid) {
    appState.preferences.customerId = submittedCid.toUpperCase();
    await persistSettings();
    return res.redirect(`/cloud-portal/cdevicelist.php?customerid=${encodeURIComponent(appState.preferences.customerId)}`);
  }

  const currentCid = escapeHtml(appState.preferences.customerId || '');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>KKSakthiFarms - Portal Login</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #F8FAF8; color: #1A1C19; margin: 0; padding: 24px; display: flex; justify-content: center; align-items: center; min-height: 85vh; }
    .login-card { background: #fff; border: 1px solid #E0E4DE; border-radius: 16px; padding: 24px; width: 100%; max-width: 380px; box-shadow: 0 4px 16px rgba(0,33,5,0.08); }
    h2 { color: #1B5E20; margin: 0 0 6px 0; font-size: 20px; }
    p { color: #555D53; font-size: 13px; margin: 0 0 20px 0; }
    label { display: block; font-size: 12px; font-weight: 700; color: #1B5E20; margin-bottom: 6px; }
    input { width: 100%; box-sizing: border-box; padding: 12px; border: 2px solid #E0E4DE; border-radius: 10px; font-size: 15px; margin-bottom: 16px; }
    input:focus { border-color: #1B5E20; outline: none; }
    button { width: 100%; background: #1B5E20; color: #fff; border: none; padding: 13px; border-radius: 10px; font-size: 15px; font-weight: 700; cursor: pointer; }
    button:hover { background: #144A18; }
    .badge { display: inline-block; background: #E8F5E9; color: #1B5E20; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; margin-bottom: 12px; }
  </style>
</head>
<body>
  <div class="login-card">
    <span class="badge">● KKSakthiFarms Portal</span>
    <h2>Customer Portal Login</h2>
    <p>Sign in with your Customer ID to manage your ESP32 Master &amp; PIC18F25K22 Slave devices.</p>
    <form method="POST" action="/cloud-portal/newcustomerlogin.php">
      <label for="cid">Customer ID</label>
      <input type="text" id="cid" name="customerid" value="${currentCid}" required placeholder="Enter Customer ID" style="text-transform:uppercase;" />
      <label for="pass">Passcode / PIN</label>
      <input type="password" id="pass" name="password" required placeholder="Enter PIN" />
      <button type="submit">Open Motor Dashboard →</button>
    </form>
  </div>
</body>
</html>`);
});

app.get('/cloud-portal/cdevicelist.php', (req, res) => {
  const cid = (req.query.customerid || appState.preferences.customerId || '').trim().toUpperCase();
  const visibleDevices = cid
    ? appState.devices.filter((d) => !d.customerId || d.customerId.toUpperCase() === cid)
    : appState.devices;

  const rowsHtml = visibleDevices.length > 0
    ? visibleDevices.map((d) => {
        const isMaster = d.role === 'MASTER';
        const statusText = isMaster
          ? `Master (${escapeHtml(d.status || 'READY')}) • IP: ${escapeHtml(d.controllerIp || '-')}`
          : `Motor: ${escapeHtml(d.motorState)} • R/Y/B: ${escapeHtml(d.phaseVoltage?.r ?? 0)}/${escapeHtml(d.phaseVoltage?.y ?? 0)}/${escapeHtml(d.phaseVoltage?.b ?? 0)}V • CT1: ${escapeHtml(d.phaseCurrent?.r ?? 0)}A`;
        const statusColor = isMaster
          ? '#00695C'
          : (d.motorState === 'ON' ? '#1B5E20' : '#C62828');

        return `
    <tr>
      <td>
        <span style="display:inline-block;padding:2px 7px;border-radius:4px;font-size:10px;font-weight:700;background:${isMaster ? '#E0F2F1' : '#E8F5E9'};color:${isMaster ? '#00695C' : '#1B5E20'};margin-bottom:3px;">
          ${escapeHtml(isMaster ? 'ESP32 MASTER' : 'PIC18F25K22 SLAVE')}
        </span><br>
        <strong>${escapeHtml(d.deviceId)}</strong><br>
        <small style="color:#555">${escapeHtml(d.name)}${isMaster ? ` (${escapeHtml(d.loraFrequency)})` : ` (${escapeHtml(d.hp)})`}</small>
      </td>
      <td>
        <code>${escapeHtml(isMaster ? (d.devEui || d.hardwareType) : (d.lastCommandFrame || formatPicTelemetryPacket(d)))}</code><br>
        <small style="color:${statusColor};font-weight:bold;">
          ${statusText}
        </small>
      </td>
      <td>
        <button onclick="window.parent.postMessage({type:'OPEN_DEVICE_CONTROL', deviceId:'${escapeHtml(d.deviceId)}'}, '*')"
          style="background:#1B5E20;color:#fff;border:none;padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:bold;font-size:12px;">
          MANAGE
        </button>
      </td>
    </tr>
  `;
      }).join('')
    : `
    <tr>
      <td colspan="3" style="text-align:center;padding:28px;color:#555D53;">
        <strong>No Master or Slave devices registered yet.</strong><br>
        <span style="font-size:12px;">Click "+ Add Device" below to register an ESP32 Master or PIC18F25K22 Slave.</span><br><br>
        <button onclick="window.parent.postMessage({type:'OPEN_ADD_DEVICE_MODAL'}, '*')"
          style="background:#1B5E20;color:#fff;border:none;padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:bold;font-size:12px;">
          + Add Master / Slave Device
        </button>
      </td>
    </tr>
  `;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Device List${cid ? ` - Customer ${escapeHtml(cid)}` : ''}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 14px; background: #F8FAF8; color: #1A1C19; }
    .top-bar { background: #1B5E20; color: #fff; padding: 12px 16px; border-radius: 10px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center; font-size: 13px; gap: 8px; flex-wrap: wrap; }
    .top-btn { background: #A5D6A7; color: #002105; border: none; padding: 7px 12px; border-radius: 6px; font-weight: 700; cursor: pointer; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 6px rgba(0,0,0,0.06); }
    th, td { padding: 12px; text-align: left; border-bottom: 1px solid #E0E4DE; font-size: 13px; }
    th { background: #ECEEEB; color: #1B5E20; font-weight: 700; }
  </style>
</head>
<body>
  <div class="top-bar">
    <span><strong>Customer ID: ${escapeHtml(cid || 'ALL')}</strong> • Master &amp; Slave Registry</span>
    <div style="display:flex;gap:6px;">
      <button class="top-btn" onclick="window.parent.postMessage({type:'OPEN_ADD_DEVICE_MODAL'}, '*')">
        + Add Device
      </button>
      <button class="top-btn" onclick="window.parent.postMessage({type:'OPEN_BUILTIN_CONTROLS'}, '*')">
        Control Center
      </button>
    </div>
  </div>
  <table id="myTable">
    <thead>
      <tr>
        <th>Device (Master / Slave)</th>
        <th>PIC18 Frame / Telemetry</th>
        <th>Action</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`);
});

// ============================================================================
// 8. Static Assets & Single-Page App Entrypoint
// ============================================================================
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.apk')) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="KKSakthiFarms_SmartLoraMotor.apk"');
    }
  }
}));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function startServer(portOverride = PORT) {
  const storage = await db.initDb(appState, STATE_FILE);
  return new Promise((resolve, reject) => {
    const server = app.listen(portOverride, '0.0.0.0', () => {
      const actualPort = server.address()?.port || portOverride;
      console.log(`================================================================`);
      console.log(` KKSakthiFarms Smart Motor Controller - Web Service`);
      console.log(` Listening on http://0.0.0.0:${actualPort}`);
      console.log(` Storage Mode: ${storage.mode}${storage.database ? ` (${storage.database})` : ''}`);
      console.log(`================================================================`);
      resolve(server);
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer, appState };
