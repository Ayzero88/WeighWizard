import axios from 'axios';
import { BRAND } from '../../reuse/brand';
import { BaseUrl } from '../../reuse/BaseUrl';

// Module singleton: the Local Scale connection lives here, NOT in the
// SerialAgent page component. Navigating to Dump Site / Capture / anywhere
// in the dashboard must not kill the socket or serial reader. The page only
// subscribes to this state. A fresh connection is only ever started by the
// operator pressing Connect. But once connected, a page refresh must not
// cut it: the session flag below lets the app quietly reattach to the same
// scale after a reload (Ethernet socket lives in Electron main and never
// dropped; serial/BLE reopen the already-granted device, no picker).
// Pressing Disconnect clears the flag, so a disconnected scale stays
// disconnected across refreshes. Connect/disconnect/reconnect never pop
// an alert; the Local Scale status line shows the state.
const isOverrange = (raw) => {
  const u = String(raw || '').trim().toUpperCase();
  return u.includes('^^^') || u.includes('OVER') || u.includes('OVR') || /(^|\b)OL\b/.test(u) || u.startsWith('OL')
    || (u.length >= 3 && (u[0] === 'O' || u[0] === 'U') && /\d/.test(u[1]) && 'GTN'.includes(u[2]));
};
const parseWeight = (raw) => {
  if (isOverrange(raw)) return 'Overload';
  const m = String(raw).match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};
export const normalizeComPort = (raw) => {
  const t = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  const m = t.match(/^(?:COM)?(\d{1,3})$/);
  return m ? `COM${Number(m[1])}` : t;
};
export const isValidComPort = (v) => { const m = String(v || '').match(/^COM(\d{1,3})$/); return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 256; };
const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

const loadSettings = () => ({
  gate: localStorage.getItem('weighwiz-agent-gate') || 'GATE_1',
  baud: Number(localStorage.getItem('weighwiz-agent-baud')) || 9600,
  dataBits: Number(localStorage.getItem('weighwiz-agent-databits')) || 8,
  stopBits: Number(localStorage.getItem('weighwiz-agent-stopbits')) || 1,
  parity: localStorage.getItem('weighwiz-agent-parity') || 'none',
  connType: localStorage.getItem('weighwiz-agent-type') || 'serial',
  btMode: localStorage.getItem('weighwiz-agent-bt') || 'com',
  host: localStorage.getItem('weighwiz-agent-host') || '',
  tcpPort: localStorage.getItem('weighwiz-agent-tcpport') || '10001',
  comPort: localStorage.getItem('weighwiz-agent-comport') || '',
});
const saveSettings = (s) => {
  localStorage.setItem('weighwiz-agent-gate', s.gate);
  localStorage.setItem('weighwiz-agent-baud', String(s.baud));
  localStorage.setItem('weighwiz-agent-databits', String(s.dataBits));
  localStorage.setItem('weighwiz-agent-stopbits', String(s.stopBits));
  localStorage.setItem('weighwiz-agent-parity', s.parity);
  localStorage.setItem('weighwiz-agent-type', s.connType);
  localStorage.setItem('weighwiz-agent-bt', s.btMode);
  localStorage.setItem('weighwiz-agent-host', String(s.host || '').trim());
  localStorage.setItem('weighwiz-agent-tcpport', String(s.tcpPort));
  if (s.comPort) localStorage.setItem('weighwiz-agent-comport', s.comPort);
};

const SESSION_KEY = 'weighwiz-agent-session';
const PAUSED_KEY = 'weighwiz-agent-paused';
const LAST_KEY = 'weighwiz-agent-last';
const LAST_RAW_KEY = 'weighwiz-agent-lastraw';
const PORT_INFO_KEY = 'weighwiz-agent-portinfo';
const sessionActive = () => { try { return localStorage.getItem(SESSION_KEY) === '1'; } catch { return false; } };
const storedPaused = () => { try { return localStorage.getItem(PAUSED_KEY) !== '0'; } catch { return true; } };
const storedLast = () => { try { return sessionActive() ? (localStorage.getItem(LAST_KEY) || '') : ''; } catch { return ''; } };

let state = { running: false, connecting: false, readingPaused: storedPaused(), last: storedLast(), error: '', label: '', settings: loadSettings() };
const listeners = new Set();
const emit = () => listeners.forEach((fn) => { try { fn(state); } catch {} });
const setState = (patch) => { state = { ...state, ...patch }; emit(); };

let port = null;
let reader = null;
let ble = null;
let tcpCleanup = [];
let stopFlag = false;
let buffer = '';
let lastSent = 0;
let alertFn = null;
let pushErrorShown = false;
let heartbeatTimer = null;
let bufferTimer = null;
let reconnectTimer = null;
let reconnectDelay = 3000;
let pushErrorAt = 0;
let lastValue = (() => { const v = storedLast(); if (v === '') return null; return v === 'Overrange' ? 'Overload' : Number(v); })();
let lastRaw = (() => { try { return sessionActive() ? (localStorage.getItem(LAST_RAW_KEY) || '') : ''; } catch { return ''; } })();

const alert = (msg, kind) => { if (alertFn) alertFn(msg, kind); };

const pushPausedHeartbeat = async () => {
  // Stop must not let the server reader retake (and fight) this gate after
  // AgentRegistry's 10s window, but it also must not broadcast a weight.
  // The backend marks the gate agent-owned and returns without broadcasting.
  try { await axios.post(`${BaseUrl}/scale/agent`, { scaleId: state.settings.gate, paused: true }); } catch {}
};
const push = async (value, raw) => {
  if (state.readingPaused) return;
  lastValue = value; lastRaw = raw || String(value);
  try {
    localStorage.setItem(LAST_KEY, value === 'Overload' ? 'Overrange' : String(value));
    localStorage.setItem(LAST_RAW_KEY, lastRaw);
  } catch {}
  try {
    await axios.post(`${BaseUrl}/scale/agent`, { scaleId: state.settings.gate, value, raw });
    pushErrorShown = false;
    setState({ last: value === 'Overload' ? 'Overrange' : String(value), error: '' });
  } catch (e) {
    const msg = e.response?.data?.message || 'Server refused the agent weight. Check licence gate.';
    setState({ error: msg });
    // One popup for a refused weight, never a stack of repeats.
    if (!pushErrorShown || Date.now() - pushErrorAt > 60000) {
      pushErrorShown = true; pushErrorAt = Date.now(); alert(msg, 'error');
    }
  }
};
const feedText = (text) => {
  if (state.readingPaused) {
    buffer = '';
    if (bufferTimer) { clearTimeout(bufferTimer); bufferTimer = null; }
    return;
  }
  buffer += text;
  if (bufferTimer) clearTimeout(bufferTimer);
  bufferTimer = setTimeout(() => {
    const pending = buffer.trim(); buffer = '';
    if (!pending) return;
    const w = parseWeight(pending);
    if (w !== null) { lastSent = Date.now(); push(w, pending); }
  }, 350);
  const lines = buffer.split(/[\r\n]+/);
  buffer = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const w = parseWeight(line);
    if (w === null) continue;
    if (Date.now() - lastSent < 200 && w !== 'Overload') continue;
    lastSent = Date.now();
    push(w, line.trim());
  }
};
const connected = (label) => {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  // Keep the server AgentRegistry + WebSocket weight fresh even when the
  // indicator sends one reading then stays silent at a stable weight.
  heartbeatTimer = setInterval(() => {
    if (stopFlag || !state.running) return;
    if (state.readingPaused) pushPausedHeartbeat();
    else if (lastValue !== null) push(lastValue, lastRaw);
  }, 3000);
  if (state.readingPaused) pushPausedHeartbeat();
  else if (lastValue !== null) push(lastValue, lastRaw);
  saveSettings(state.settings);
  try {
    localStorage.setItem(SESSION_KEY, '1');
    localStorage.setItem(PAUSED_KEY, state.readingPaused ? '1' : '0');
    localStorage.removeItem('weighwiz-agent-autoconnect');
  } catch {}
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  reconnectDelay = 3000;
  stopFlag = false; buffer = '';
  // No success popup: the Local Scale status line confirms the connection.
  setState({ running: true, connecting: false, label, error: '' });
};
const scheduleReconnect = () => {
  if (reconnectTimer || stopFlag || !sessionActive()) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (stopFlag || !sessionActive() || state.running || state.connecting) return;
    reconnectDelay = Math.min(reconnectDelay * 2, 15000);
    startConnection({ silent: true, restore: true });
  }, reconnectDelay);
};
const disconnected = (msg) => {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  tcpCleanup.forEach((fn) => { try { fn(); } catch {} }); tcpCleanup = [];
  const oldPort = port; port = null; reader = null;
  if (oldPort) oldPort.close().catch(() => {});
  ble = null; buffer = '';
  if (stopFlag || !sessionActive()) { setState({ running: false, connecting: false, label: '' }); return; }
  // The operator connected this scale and never pressed Disconnect, so a
  // drop (or a refresh) is recovered quietly in the background. No popup.
  setState({ running: false, connecting: false, label: '', error: msg ? `${msg} Reconnecting quietly...` : 'Reconnecting quietly...' });
  scheduleReconnect();
};

const openSerialPort = async (chosenPort, label) => {
  const s = state.settings;
  await chosenPort.open({ baudRate: Number(s.baud) || 9600, dataBits: Number(s.dataBits) || 8, stopBits: Number(s.stopBits) || 1, parity: s.parity });
  port = chosenPort;
  connected(label);
  const decoder = new TextDecoder();
  try {
    while (!stopFlag && port.readable) {
      reader = port.readable.getReader();
      try {
        while (!stopFlag) {
          const { value, done } = await reader.read();
          if (done) break;
          feedText(decoder.decode(value, { stream: true }));
        }
      } finally { try { reader.releaseLock(); } catch {} reader = null; }
    }
  } catch (e) {
    if (!stopFlag) disconnected(`Local scale disconnected (${e.message}).`);
    return;
  }
  if (!stopFlag) disconnected('Local scale disconnected.');
};

const startSerial = async (label, { silent = false, restore = false } = {}) => {
  const s = state.settings;
  if (!('serial' in navigator)) { if (!silent) alert(`Web Serial is not available here. Open ${BRAND} in the desktop app on the branch PC.`, 'error'); return; }
  if (![7, 8].includes(Number(s.dataBits)) || ![1, 2].includes(Number(s.stopBits)) || !['none', 'even', 'odd'].includes(s.parity)) {
    if (!silent) alert(`This serial setting (${s.dataBits} data bits, ${s.stopBits} stop bits, ${s.parity} parity) cannot open through Local Scale browser serial. Connect that scale on the server serial instead.`, 'error');
    return;
  }
  const chosenCom = normalizeComPort(s.comPort);
  if (!isValidComPort(chosenCom)) { if (!silent) alert('Type a COM port like COM3 (COM1 to COM256), or pick a detected one.', 'error'); return; }
  setState({ settings: { ...s, comPort: chosenCom } });
  localStorage.setItem('weighwiz-agent-comport', chosenCom);
  let chosen = null;
  if (restore) {
    // Reopen the port the operator already granted; never show a picker
    // on refresh. Match the stored USB ids when we have them.
    const granted = await navigator.serial.getPorts().catch(() => []);
    let wanted = null;
    try { wanted = JSON.parse(localStorage.getItem(PORT_INFO_KEY) || 'null'); } catch {}
    if (wanted && (wanted.usbVendorId || wanted.usbProductId)) {
      chosen = granted.find((p) => { const i = p.getInfo ? p.getInfo() : {}; return i.usbVendorId === wanted.usbVendorId && i.usbProductId === wanted.usbProductId; }) || null;
    }
    if (!chosen && granted.length === 1) chosen = granted[0];
    if (!chosen) { disconnected('Local scale port not found.'); return; }
  } else {
    if (window.weighwizSerial?.choose) { try { await window.weighwizSerial.choose(chosenCom); } catch {} }
    chosen = await navigator.serial.requestPort();
    try { localStorage.setItem(PORT_INFO_KEY, JSON.stringify(chosen.getInfo ? chosen.getInfo() : {})); } catch {}
  }
  await openSerialPort(chosen, label);
};

const startEthernet = async ({ silent = false } = {}) => {
  const s = state.settings;
  if (!window.weighwizTcp) { if (!silent) alert(`Ethernet scale needs the ${BRAND} desktop app on this PC. It cannot run in a plain browser.`, 'error'); return; }
  if (!String(s.host).trim()) { if (!silent) alert('Enter the scale or converter IP address.', 'error'); return; }
  tcpCleanup = [
    window.weighwizTcp.onData((text) => feedText(text)),
    window.weighwizTcp.onError((msg) => { if (!stopFlag && state.running) setState({ error: `Ethernet scale error: ${msg}` }); }),
    window.weighwizTcp.onClose(() => { if (!stopFlag) disconnected('Ethernet scale disconnected.'); }),
  ];
  const res = await window.weighwizTcp.connect(String(s.host).trim(), Number(s.tcpPort));
  if (!res?.ok) {
    tcpCleanup.forEach((fn) => { try { fn(); } catch {} }); tcpCleanup = [];
    if (silent) { disconnected('Ethernet scale disconnected.'); return; }
    disconnected('');
    alert(`Could not connect to scale at ${String(s.host).trim()}:${s.tcpPort}. ${res?.error || ''}`, 'error');
    return;
  }
  connected('Ethernet');
};

const startBle = async ({ silent = false, restore = false } = {}) => {
  if (!('bluetooth' in navigator)) { if (!silent) alert('Bluetooth LE is not available here. Pair the scale in Windows and use Bluetooth COM port instead.', 'error'); return; }
  let device = null;
  if (restore && navigator.bluetooth.getDevices) {
    const granted = await navigator.bluetooth.getDevices().catch(() => []);
    device = granted[0] || null;
    if (!device) { disconnected('Bluetooth scale not found.'); return; }
  } else {
    device = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS_SERVICE] }], optionalServices: [NUS_SERVICE] });
  }
  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(NUS_SERVICE);
  const tx = await service.getCharacteristic(NUS_TX);
  ble = { device, tx };
  device.addEventListener('gattserverdisconnected', () => { if (!stopFlag) disconnected('Bluetooth scale disconnected.'); });
  tx.addEventListener('characteristicvaluechanged', (e) => feedText(new TextDecoder().decode(e.target.value)));
  await tx.startNotifications();
  connected('Bluetooth LE');
};

const startConnection = async ({ silent = false, restore = false } = {}) => {
  if (state.running || state.connecting) return;
  stopFlag = false;
  setState({ connecting: true, error: silent ? state.error : '' });
  const s = state.settings;
  try {
    if (s.connType === 'ethernet') await startEthernet({ silent });
    else if (s.connType === 'bluetooth' && s.btMode === 'ble') await startBle({ silent, restore });
    else await startSerial(s.connType === 'bluetooth' ? 'Bluetooth COM' : 'Serial', { silent, restore });
  } catch (e) {
    if (silent) disconnected('Local scale disconnected.');
    else if (e.name !== 'NotFoundError') alert(`Could not connect the local scale (${e.message}).`, 'error');
  } finally {
    if (!state.running) setState({ connecting: false });
  }
};

const localScaleAgent = {
  getState: () => state,
  subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  setAlert: (fn) => { alertFn = fn; },
  setReadingPaused: (paused) => {
    const next = !!paused;
    try { localStorage.setItem(PAUSED_KEY, next ? '1' : '0'); } catch {}
    if (state.readingPaused === next) {
      if (next && state.running) pushPausedHeartbeat();
      return;
    }
    buffer = '';
    if (bufferTimer) { clearTimeout(bufferTimer); bufferTimer = null; }
    setState({ readingPaused: next });
    if (next) {
      if (state.running) pushPausedHeartbeat();
    } else if (state.running && lastValue !== null) {
      // Stable indicators may not send again immediately; republish the
      // last reading, then fresh feedText readings replace it as they arrive.
      push(lastValue, lastRaw);
    }
  },
  updateSettings: (patch) => {
    const settings = { ...state.settings, ...patch };
    saveSettings(settings);
    setState({ settings });
  },
  start: async () => {
    // Only the Connect button calls start(). Manual Connect means read now.
    localScaleAgent.setReadingPaused(false);
    await startConnection();
  },
  restoreSession: () => {
    // After a refresh: reattach quietly ONLY if the operator had connected
    // and never pressed Disconnect. A scale never connected (or explicitly
    // disconnected) is never auto-connected.
    if (!sessionActive() || state.running || state.connecting) return;
    startConnection({ silent: true, restore: true });
  },
  stop: async () => {
    stopFlag = true;
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (bufferTimer) { clearTimeout(bufferTimer); bufferTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    lastValue = null; lastRaw = ''; buffer = '';
    try {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(LAST_KEY);
      localStorage.removeItem(LAST_RAW_KEY);
      localStorage.setItem(PAUSED_KEY, '1');
      localStorage.removeItem('weighwiz-agent-autoconnect');
    } catch {}
    try { await reader?.cancel(); } catch {}
    try { await port?.close(); } catch {}
    port = null; reader = null;
    try { await ble?.tx?.stopNotifications(); } catch {}
    try { ble?.device?.gatt?.disconnect(); } catch {}
    ble = null;
    tcpCleanup.forEach((fn) => { try { fn(); } catch {} });
    tcpCleanup = [];
    try { await window.weighwizTcp?.disconnect(); } catch {}
    setState({ running: false, connecting: false, readingPaused: true, label: '', last: '' });
  },
};
export default localScaleAgent;
