const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const RAW_DB_NAME = (process.env.MONGODB_DB_NAME || 'smart_lorawan_motor').trim();
const DEFAULT_DB_NAME = RAW_DB_NAME.replace(/[\s/\\. "$*<>:|?]+/g, '_') || 'smart_lorawan_motor';
const MAX_FALLBACK_ON_OFF_LOGS = 1000;

let client = null;
let db = null;
let mongoConnected = false;
let lastMongoError = null;
let stateFilePath = null;

function isMongoConfigured() {
  return Boolean((process.env.MONGODB_URI || '').trim());
}

function getStorageStatus() {
  return {
    mode: mongoConnected ? 'mongodb' : 'file-fallback',
    configured: isMongoConfigured(),
    connected: mongoConnected,
    database: mongoConnected ? (db?.databaseName || DEFAULT_DB_NAME) : null,
    collections: mongoConnected ? ['settings', 'on_off_logs'] : [],
    lastError: lastMongoError
  };
}

function sanitizeDeviceForStorage(device) {
  if (!device || typeof device !== 'object') return device;
  if (device.role === 'MASTER') {
    return {
      deviceId: device.deviceId,
      name: device.name,
      role: 'MASTER',
      hardwareType: device.hardwareType,
      customerId: device.customerId || '',
      controllerIp: device.controllerIp || '',
      loraFrequency: device.loraFrequency || '',
      devEui: device.devEui || '',
      uartConfig: device.uartConfig || '9600 Baud 8N1 (E32-433T20D 433 MHz)',
      status: device.status || 'OFFLINE',
      hardwareOnline: Boolean(device.hardwareOnline),
      loraRssi: Number.isFinite(+device.loraRssi) ? +device.loraRssi : 0,
      loraSnr: Number.isFinite(+device.loraSnr) ? +device.loraSnr : 0,
      lastMasterPollAt: device.lastMasterPollAt || null,
      createdAt: device.createdAt || null,
      lastUpdated: device.lastUpdated || null
    };
  }

  return {
    deviceId: device.deviceId,
    name: device.name,
    role: 'SLAVE',
    hardwareType: device.hardwareType,
    masterId: device.masterId || '',
    slaveAddress: device.slaveAddress || '1',
    deviceIdChar: device.deviceIdChar || 'C',
    tokenId: device.tokenId || '',
    customerId: device.customerId || '',
    hp: device.hp || '5.0 HP 3-Phase',
    motorState: device.motorState === 'ON' ? 'ON' : 'OFF',
    hardwareOnline: Boolean(device.hardwareOnline),
    mode: device.mode || 'AUTO',
    phaseVoltage: device.phaseVoltage || { r: 0, y: 0, b: 0 },
    calibrationVoltage: device.calibrationVoltage || { r: 415, y: 415, b: 415 },
    phaseCurrent: device.phaseCurrent || { r: 0.0, y: 0.0, b: 0.0 },
    powerFactor: Number.isFinite(+device.powerFactor) ? +device.powerFactor : 0.0,
    loraRssi: Number.isFinite(+device.loraRssi) ? +device.loraRssi : 0,
    loraSnr: Number.isFinite(+device.loraSnr) ? +device.loraSnr : 0,
    waterFlowLpm: Number.isFinite(+device.waterFlowLpm) ? +device.waterFlowLpm : 0,
    runTimeFormatted: device.runTimeFormatted || '00:00',
    runTimeDisplay: device.runTimeDisplay || device.runTimeFormatted || '00:00',
    runTimeMinutes: Number.isFinite(+device.runTimeMinutes) ? +device.runTimeMinutes : 0,
    runTimeSeconds: Number.isFinite(+device.runTimeSeconds) ? +device.runTimeSeconds : 0,
    lastOnStartedAt: device.lastOnStartedAt || null,
    dryRunCutoffAmps: Number.isFinite(+device.dryRunCutoffAmps) ? +device.dryRunCutoffAmps : 3.5,
    overloadCutoffAmps: Number.isFinite(+device.overloadCutoffAmps) ? +device.overloadCutoffAmps : 18.0,
    tripDelaySec: Number.isFinite(+device.tripDelaySec) ? +device.tripDelaySec : 10,
    faultCode: Number.isFinite(+device.faultCode) ? +device.faultCode : 0,
    faultStatus: device.faultStatus || 'NORMAL',
    schedule: device.schedule || {
      enabled: false,
      timerType: 'ON_TIMER',
      startTime: '06:00',
      stopTime: '09:00'
    },
    lastCommandFrame: device.lastCommandFrame || null,
    lastTelemetryPacket: device.lastTelemetryPacket || null,
    lastHardwarePacketAt: device.lastHardwarePacketAt || null,
    lastStateChangeAt: device.lastStateChangeAt || null,
    lastStateReason: device.lastStateReason || null,
    lastStateReasonCode: device.lastStateReasonCode || null,
    createdAt: device.createdAt || null,
    lastUpdated: device.lastUpdated || null
  };
}

function hydrateDeviceFromSettings(saved) {
  if (!saved || typeof saved !== 'object') return saved;
  if (saved.role === 'MASTER') {
    const lastPollMs = saved.lastMasterPollAt ? new Date(saved.lastMasterPollAt).getTime() : 0;
    const isMasterOnline = lastPollMs > 0 && (Date.now() - lastPollMs) <= 15000;
    return {
      ...saved,
      status: isMasterOnline ? 'ONLINE' : 'OFFLINE',
      hardwareOnline: isMasterOnline,
      loraRssi: isMasterOnline && Number.isFinite(+saved.loraRssi) ? +saved.loraRssi : 0,
      loraSnr: isMasterOnline && Number.isFinite(+saved.loraSnr) ? +saved.loraSnr : 0,
      lastMasterPollAt: saved.lastMasterPollAt || null
    };
  }

  const cal = saved.calibrationVoltage || { r: 415, y: 415, b: 415 };
  const lastHwMs = saved.lastHardwarePacketAt ? new Date(saved.lastHardwarePacketAt).getTime() : 0;
  const hasRecentHw = lastHwMs > 0 && (Date.now() - lastHwMs) <= 30000;

  return {
    ...saved,
    hardwareOnline: hasRecentHw,
    motorState: hasRecentHw && saved.motorState === 'ON' ? 'ON' : 'OFF',
    phaseVoltage: hasRecentHw && saved.phaseVoltage
      ? {
          r: Number(saved.phaseVoltage.r) || 0,
          y: Number(saved.phaseVoltage.y) || 0,
          b: Number(saved.phaseVoltage.b) || 0
        }
      : { r: 0, y: 0, b: 0 },
    calibrationVoltage: cal,
    phaseCurrent: hasRecentHw && saved.phaseCurrent
      ? {
          r: Number(saved.phaseCurrent.r) || 0.0,
          y: Number(saved.phaseCurrent.y) || 0.0,
          b: Number(saved.phaseCurrent.b) || 0.0
        }
      : { r: 0.0, y: 0.0, b: 0.0 },
    powerFactor: hasRecentHw && Number.isFinite(+saved.powerFactor) ? +saved.powerFactor : 0.0,
    loraRssi: hasRecentHw && Number.isFinite(+saved.loraRssi) ? +saved.loraRssi : 0,
    loraSnr: hasRecentHw && Number.isFinite(+saved.loraSnr) ? +saved.loraSnr : 0,
    waterFlowLpm: hasRecentHw && Number.isFinite(+saved.waterFlowLpm) ? +saved.waterFlowLpm : 0,
    runTimeFormatted: hasRecentHw ? (saved.runTimeFormatted || '00:00') : '00:00',
    runTimeDisplay: hasRecentHw ? (saved.runTimeDisplay || saved.runTimeFormatted || '00:00') : '00:00:00',
    runTimeMinutes: hasRecentHw && Number.isFinite(+saved.runTimeMinutes) ? +saved.runTimeMinutes : 0,
    runTimeSeconds: hasRecentHw && Number.isFinite(+saved.runTimeSeconds) ? +saved.runTimeSeconds : 0,
    lastOnStartedAt: saved.lastOnStartedAt || null,
    lastHardwarePacketAt: saved.lastHardwarePacketAt || null
  };
}

function saveFallbackFile(appState) {
  if (!stateFilePath) return;
  try {
    const dir = path.dirname(stateFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload = {
      preferences: appState.preferences,
      softApConfig: appState.softApConfig,
      syncHistory: appState.syncHistory,
      devices: Array.isArray(appState.devices)
        ? appState.devices.map(sanitizeDeviceForStorage)
        : [],
      commandQueue: appState.commandQueue,
      onOffLogs: Array.isArray(appState.onOffLogs)
        ? appState.onOffLogs.slice(0, MAX_FALLBACK_ON_OFF_LOGS)
        : []
    };
    fs.writeFileSync(stateFilePath, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist fallback state file:', err.message);
  }
}

async function ensureIndexes() {
  if (!db) return;
  const onOffLogsCol = db.collection('on_off_logs');

  await onOffLogsCol.createIndex({ deviceId: 1, timestamp: -1 });
  await onOffLogsCol.createIndex({ customerId: 1, timestamp: -1 });
  await onOffLogsCol.createIndex({ event: 1, timestamp: -1 });

  const ttlDays = Number(process.env.ON_OFF_LOG_TTL_DAYS || 0);
  if (Number.isFinite(ttlDays) && ttlDays > 0) {
    try {
      await onOffLogsCol.createIndex(
        { timestamp: 1 },
        { expireAfterSeconds: Math.round(ttlDays * 86400), name: 'on_off_logs_ttl' }
      );
    } catch (err) {
      console.warn('Could not apply TTL index on on_off_logs:', err.message);
    }
  } else {
    await onOffLogsCol.createIndex({ timestamp: -1 });
  }
}

async function initDb(appState, fallbackFile) {
  stateFilePath = fallbackFile;
  const uri = (process.env.MONGODB_URI || '').trim();

  if (!uri) {
    mongoConnected = false;
    lastMongoError = null;
    console.log('[Storage] MONGODB_URI not set. Using local JSON fallback:', stateFilePath);
    return getStorageStatus();
  }

  try {
    client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 6000,
      connectTimeoutMS: 6000
    });
    await client.connect();
    db = client.db(DEFAULT_DB_NAME);
    await db.command({ ping: 1 });
    await ensureIndexes();

    mongoConnected = true;
    lastMongoError = null;
    console.log(`[Storage] Connected to MongoDB database "${db.databaseName}" (collections: settings, on_off_logs)`);

    const settingsCol = db.collection('settings');
    const savedSettings = await settingsCol.findOne({ _id: 'app_settings' });

    // Check if legacy 'devices' collection has device configs to migrate into 'settings'
    let legacyDevices = [];
    const existingCols = await db.listCollections().toArray();
    const colNames = new Set(existingCols.map((c) => c.name));

    if (colNames.has('devices')) {
      try {
        legacyDevices = await db.collection('devices').find({}, { projection: { _id: 0 } }).toArray();
      } catch (_) {}
    }

    if (savedSettings) {
      if (savedSettings.preferences) {
        appState.preferences = { ...appState.preferences, ...savedSettings.preferences };
      }
      if (savedSettings.softApConfig) {
        appState.softApConfig = { ...appState.softApConfig, ...savedSettings.softApConfig };
      }
      if (Array.isArray(savedSettings.devices) && savedSettings.devices.length > 0) {
        appState.devices = savedSettings.devices.map(hydrateDeviceFromSettings);
      } else if (legacyDevices.length > 0) {
        appState.devices = legacyDevices.map(hydrateDeviceFromSettings);
      }
    } else if (legacyDevices.length > 0) {
      appState.devices = legacyDevices.map(hydrateDeviceFromSettings);
    }

    // Persist unified settings document (preferences + softApConfig + device settings)
    await settingsCol.updateOne(
      { _id: 'app_settings' },
      {
        $set: {
          preferences: appState.preferences,
          softApConfig: appState.softApConfig,
          devices: (appState.devices || []).map(sanitizeDeviceForStorage),
          updatedAt: new Date()
        }
      },
      { upsert: true }
    );

    // Drop deprecated collections so MongoDB strictly stores only 'settings' and 'on_off_logs'
    for (const deprecatedCol of ['voltage_logs', 'devices']) {
      if (colNames.has(deprecatedCol)) {
        try {
          await db.collection(deprecatedCol).drop();
          console.log(`[Storage] Dropped deprecated MongoDB collection "${deprecatedCol}"`);
        } catch (_) {}
      }
    }
  } catch (err) {
    mongoConnected = false;
    lastMongoError = err.message;
    console.error('[Storage] MongoDB connection failed, falling back to local file:', err.message);
  }

  return getStorageStatus();
}

async function saveSettings(preferences, softApConfig, appState) {
  const sanitizedDevices = Array.isArray(appState?.devices)
    ? appState.devices.map(sanitizeDeviceForStorage)
    : [];

  if (mongoConnected && db) {
    try {
      await db.collection('settings').updateOne(
        { _id: 'app_settings' },
        {
          $set: {
            preferences: { ...preferences },
            softApConfig: { ...softApConfig },
            devices: sanitizedDevices,
            updatedAt: new Date()
          }
        },
        { upsert: true }
      );
      return true;
    } catch (err) {
      lastMongoError = err.message;
      console.error('[Storage] Failed to save settings to MongoDB:', err.message);
    }
  }
  saveFallbackFile(appState);
  return false;
}

async function upsertDevice(_device, appState) {
  return saveSettings(appState.preferences, appState.softApConfig, appState);
}

async function deleteDeviceById(_deviceId, appState) {
  return saveSettings(appState.preferences, appState.softApConfig, appState);
}

async function insertOnOffLog(entry, appState) {
  const eventState = (entry?.event === 'ON' || entry?.motorState === 'ON') ? 'ON' : 'OFF';
  const prevState = entry?.previousState === 'ON' ? 'ON' : (eventState === 'ON' ? 'OFF' : 'ON');
  const ts = entry?.timestamp ? new Date(entry.timestamp) : new Date();

  const doc = {
    deviceId: String(entry?.deviceId || '').trim().toUpperCase(),
    deviceName: String(entry?.deviceName || entry?.deviceId || '').trim(),
    masterId: entry?.masterId ? String(entry.masterId).trim().toUpperCase() : null,
    customerId: String(entry?.customerId || '').trim().toUpperCase(),
    event: eventState,
    previousState: prevState,
    reasonCode: String(entry?.reasonCode || (eventState === 'ON' ? 'MOTOR_ON' : 'MOTOR_OFF')).trim().toUpperCase(),
    reason: String(entry?.reason || (eventState === 'ON' ? 'Device turned ON' : 'Device turned OFF')).trim(),
    triggerSource: String(entry?.triggerSource || entry?.source || 'SYSTEM').trim().toUpperCase(),
    mode: String(entry?.mode || 'AUTO').trim().toUpperCase(),
    faultStatus: String(entry?.faultStatus || 'NORMAL').trim().toUpperCase(),
    runTimeFormatted: String(entry?.runTimeFormatted || '00:00').trim(),
    timestamp: ts
  };

  if (mongoConnected && db) {
    try {
      await db.collection('on_off_logs').insertOne(doc);
      return doc;
    } catch (err) {
      lastMongoError = err.message;
      console.error('[Storage] Failed to insert ON/OFF log in MongoDB:', err.message);
    }
  }

  if (!Array.isArray(appState.onOffLogs)) {
    appState.onOffLogs = [];
  }
  const fallbackEntry = { ...doc, timestamp: doc.timestamp.toISOString() };
  appState.onOffLogs.unshift(fallbackEntry);
  if (appState.onOffLogs.length > MAX_FALLBACK_ON_OFF_LOGS) {
    appState.onOffLogs = appState.onOffLogs.slice(0, MAX_FALLBACK_ON_OFF_LOGS);
  }
  saveFallbackFile(appState);
  return fallbackEntry;
}

function computeOnOffStats(logs) {
  if (!logs || logs.length === 0) {
    return {
      totalLogs: 0,
      onCount: 0,
      offCount: 0,
      faultTripCount: 0,
      latest: null,
      latestOn: null,
      latestOff: null
    };
  }

  let onCount = 0;
  let offCount = 0;
  let faultTripCount = 0;
  let latestOn = null;
  let latestOff = null;

  for (const item of logs) {
    const isOn = item.event === 'ON';
    if (isOn) {
      onCount++;
      if (!latestOn) latestOn = item;
    } else {
      offCount++;
      if (!latestOff) latestOff = item;
      const isFault = (item.faultStatus && item.faultStatus !== 'NORMAL') ||
        (item.reasonCode && item.reasonCode.includes('FAULT')) ||
        (item.reasonCode && item.reasonCode.includes('FAILURE'));
      if (isFault) {
        faultTripCount++;
      }
    }
  }

  return {
    totalLogs: logs.length,
    onCount,
    offCount,
    faultTripCount,
    latest: logs[0] || null,
    latestOn,
    latestOff
  };
}

async function queryOnOffLogs(filters = {}, appState) {
  const deviceId = String(filters.deviceId || '').trim().toUpperCase();
  const customerId = String(filters.customerId || '').trim().toUpperCase();
  const eventFilter = String(filters.event || '').trim().toUpperCase();
  const hours = Number(filters.hours || 0);
  const limit = Math.max(1, Math.min(1000, parseInt(filters.limit, 10) || 100));
  const cutoff = Number.isFinite(hours) && hours > 0
    ? new Date(Date.now() - hours * 3600 * 1000)
    : null;

  if (mongoConnected && db) {
    const baseQuery = {};
    if (deviceId) baseQuery.deviceId = deviceId;
    if (customerId) baseQuery.customerId = customerId;
    if (cutoff) baseQuery.timestamp = { $gte: cutoff };

    const query = { ...baseQuery };
    if (eventFilter === 'ON' || eventFilter === 'OFF') {
      query.event = eventFilter;
    } else if (eventFilter === 'FAULT') {
      query.event = 'OFF';
      query.faultStatus = { $ne: 'NORMAL' };
    }

    const col = db.collection('on_off_logs');
    const [logs, allMatchingForStats] = await Promise.all([
      col.find(query, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(limit).toArray(),
      col.find(baseQuery, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(1000).toArray()
    ]);

    const stats = computeOnOffStats(allMatchingForStats);
    return { logs, stats };
  }

  let list = Array.isArray(appState.onOffLogs) ? appState.onOffLogs : [];
  if (deviceId) {
    list = list.filter((l) => (l.deviceId || '').toUpperCase() === deviceId);
  }
  if (customerId) {
    list = list.filter((l) => !l.customerId || l.customerId.toUpperCase() === customerId);
  }
  if (cutoff) {
    const cutoffMs = cutoff.getTime();
    list = list.filter((l) => new Date(l.timestamp).getTime() >= cutoffMs);
  }

  const stats = computeOnOffStats(list);

  if (eventFilter === 'ON' || eventFilter === 'OFF') {
    list = list.filter((l) => l.event === eventFilter);
  } else if (eventFilter === 'FAULT') {
    list = list.filter((l) => l.event === 'OFF' && l.faultStatus && l.faultStatus !== 'NORMAL');
  }

  return { logs: list.slice(0, limit), stats };
}

async function clearOnOffLogs(filters = {}, appState) {
  const deviceId = String(filters.deviceId || '').trim().toUpperCase();

  if (mongoConnected && db) {
    const query = deviceId ? { deviceId } : {};
    const result = await db.collection('on_off_logs').deleteMany(query);
    return result.deletedCount || 0;
  }

  const current = Array.isArray(appState.onOffLogs) ? appState.onOffLogs : [];
  if (!deviceId) {
    const count = current.length;
    appState.onOffLogs = [];
    saveFallbackFile(appState);
    return count;
  }

  const remaining = current.filter((l) => (l.deviceId || '').toUpperCase() !== deviceId);
  const deleted = current.length - remaining.length;
  appState.onOffLogs = remaining;
  saveFallbackFile(appState);
  return deleted;
}

async function getOnOffLogsCount(appState) {
  if (mongoConnected && db) {
    try {
      return await db.collection('on_off_logs').countDocuments();
    } catch (_) {
      return 0;
    }
  }
  return Array.isArray(appState.onOffLogs) ? appState.onOffLogs.length : 0;
}

async function closeDb() {
  if (client) {
    await client.close();
    client = null;
    db = null;
    mongoConnected = false;
  }
}

module.exports = {
  initDb,
  saveSettings,
  upsertDevice,
  deleteDeviceById,
  insertOnOffLog,
  queryOnOffLogs,
  clearOnOffLogs,
  getOnOffLogsCount,
  // Backward-compatible aliases
  insertVoltageLog: insertOnOffLog,
  queryVoltageLogs: queryOnOffLogs,
  clearVoltageLogs: clearOnOffLogs,
  getVoltageLogsCount: getOnOffLogsCount,
  getStorageStatus,
  saveFallbackFile,
  closeDb
};
