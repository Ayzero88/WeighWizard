import axios from 'axios';
import { BaseUrl } from '../../reuse/BaseUrl';

// Module singleton: the Local Scale connection lives here, NOT in the
// SerialAgent page component. Navigating to Dump Site / Capture / anywhere
// in the dashboard must not kill the socket or serial reader. The page only
// subscribes to this state. On full app reload, autoReconnect() restores
// Ethernet (saved IP/port) and serial/Bluetooth COM (previously granted
// port via navigator.serial.getPorts) when the operator left it connected.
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

let state = { running: false, connecting: false, readingPaused: true, last: '', error: '', label: '', settings: loadSettings() };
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
let autoTried = false;
let heartbeatTimer = null;
let reconnectTimer = null;
let bufferTimer = null;
let lastValue = null;
let lastRaw = '';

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
    await axios.post(`${BaseUrl}/scale/agent`, { scaleId: state.settings.gate, value, raw });
    pushErrorShown = false;
    setState({ last: value === 'Overload' ? 'Overrange' : String(value), error: '' });
  } catch (e) {
    const msg = e.response?.data?.message || 'Server refused the agent weight. Check licence gate.';
    setState({ error: msg });
    if (!pushErrorShown) { pushErrorShown = true; alert(msg, 'error'); }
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
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  // Keep the server AgentRegistry + WebSocket weight fresh even when the
  // indicator sends one reading then stays silent at a stable weight.
  heartbeatTimer = setInterval(() => {
    if (stopFlag || !state.running) return;
    if (state.readingPaused) pushPausedHeartbeat();
    else if (lastValue !== null) push(lastValue, lastRaw);
  }, 3000);
  if (state.readingPaused) pushPausedHeartbeat();
  saveSettings(state.settings);
  localStorage.setItem('weighwiz-agent-autoconnect', '1');
  stopFlag = false; buffer = '';
  setState({ running: true, connecting: false, label, error: '' });
  alert(state.readingPaused ? `Local scale (${label}) connected for ${state.settings.gate.replace('_', ' ')}. Reading is paused; press Start to read.` : `Local scale (${label}) connected for ${state.settings.gate.replace('_', ' ')}. Sending weight to server.`, 'success');
};
const disconnected = (msg, retry = true) => {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  tcpCleanup.forEach((fn) => { try { fn(); } catch {} }); tcpCleanup = [];
  const oldPort = port; port = null; reader = null;
  if (oldPort) oldPort.close().catch(() => {});
  ble = null; buffer = '';
  if (stopFlag) { setState({ running: false, connecting: false, label: '' }); return; }
  // Unexpected drop (navigation must never look like Disconnect): keep the
  // last weight, show reconnecting, and reopen automatically. Only the
  // Disconnect button (stop) ends the agent.
  if (!retry) { setState({ running: false, connecting: false, label: '', error: msg || '' }); return; }
  setState({ running: false, connecting: true, label: '', error: msg ? `${msg} Reconnecting...` : 'Reconnecting...' });
  if (!reconnectTimer) {
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopFlag) { setState({ connecting: false }); localScaleAgent.start(true); }
    }, 3000);
  }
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

const startSerial = async (label, auto = false) => {
  const s = state.settings;
  if (!('serial' in navigator)) { alert('Web Serial is not available here. Open WeighWiz in the desktop app on the branch PC.', 'error'); return; }
  if (![7, 8].includes(Number(s.dataBits)) || ![1, 2].includes(Number(s.stopBits)) || !['none', 'even', 'odd'].includes(s.parity)) {
    alert(`This serial setting (${s.dataBits} data bits, ${s.stopBits} stop bits, ${s.parity} parity) cannot open through Local Scale browser serial. Connect that scale on the server serial instead.`, 'error');
    return;
  }
  if (auto) {
    const granted = await navigator.serial.getPorts().catch(() => []);
    if (!granted.length) { setState({ error: 'Local scale was connected before reload. Click Connect to reopen the COM port.' }); return; }
    await openSerialPort(granted[0], label);
    return;
  }
  const chosenCom = normalizeComPort(s.comPort);
  if (!isValidComPort(chosenCom)) { alert('Type a COM port like COM3 (COM1 to COM256), or pick a detected one.', 'error'); return; }
  setState({ settings: { ...s, comPort: chosenCom } });
  localStorage.setItem('weighwiz-agent-comport', chosenCom);
  if (window.weighwizSerial?.choose) { try { await window.weighwizSerial.choose(chosenCom); } catch {} }
  const chosen = await navigator.serial.requestPort();
  await openSerialPort(chosen, label);
};

const startEthernet = async () => {
  const s = state.settings;
  if (!window.weighwizTcp) { alert('Ethernet scale needs the WeighWiz desktop app on this PC. It cannot run in a plain browser.', 'error'); return; }
  if (!String(s.host).trim()) { alert('Enter the scale or converter IP address.', 'error'); return; }
  tcpCleanup = [
    window.weighwizTcp.onData((text) => feedText(text)),
    window.weighwizTcp.onError((msg) => { if (!stopFlag && state.running) setState({ error: `Ethernet scale error: ${msg}` }); }),
    window.weighwizTcp.onClose(() => { if (!stopFlag) disconnected('Ethernet scale disconnected.'); }),
  ];
  const res = await window.weighwizTcp.connect(String(s.host).trim(), Number(s.tcpPort));
  if (!res?.ok) {
    tcpCleanup.forEach((fn) => fn()); tcpCleanup = [];
    disconnected('', false);
    alert(`Could not connect to scale at ${String(s.host).trim()}:${s.tcpPort}. ${res?.error || ''}`, 'error');
    return;
  }
  connected('Ethernet');
};

const startBle = async (auto = false) => {
  if (!('bluetooth' in navigator)) { alert('Bluetooth LE is not available here. Pair the scale in Windows and use Bluetooth COM port instead.', 'error'); return; }
  let device = null;
  if (auto && navigator.bluetooth.getDevices) {
    const known = await navigator.bluetooth.getDevices().catch(() => []);
    device = known[0] || null;
    if (!device) { setState({ error: 'Local scale was connected before reload. Click Connect to reopen Bluetooth.' }); return; }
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

const localScaleAgent = {
  getState: () => state,
  subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  setAlert: (fn) => { alertFn = fn; },
  setReadingPaused: (paused) => {
    const next = !!paused;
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
  start: async (auto = false) => {
    // Manual Connect means read now. Auto-reconnect preserves a Stop pressed
    // in Dump Site / Capture (and the paused default after app reload).
    if (!auto) localScaleAgent.setReadingPaused(false);
    if (state.running || state.connecting) return;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    stopFlag = false;
    setState({ connecting: true, error: '' });
    const s = state.settings;
    try {
      if (s.connType === 'ethernet') await startEthernet();
      else if (s.connType === 'bluetooth' && s.btMode === 'ble') await startBle(auto);
      else await startSerial(s.connType === 'bluetooth' ? 'Bluetooth COM' : 'Serial', auto);
    } catch (e) {
      if (e.name !== 'NotFoundError') alert(`Could not connect the local scale (${e.message}).`, 'error');
    } finally {
      if (!state.running) setState({ connecting: false });
    }
  },
  stop: async () => {
    stopFlag = true;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (bufferTimer) { clearTimeout(bufferTimer); bufferTimer = null; }
    lastValue = null; lastRaw = ''; buffer = '';
    localStorage.setItem('weighwiz-agent-autoconnect', '0');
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
  // Called from DashBoard (always mounted) once enabled scales are known.
  autoReconnect: (enabledScales) => {
    if (autoTried || state.running || state.connecting) return;
    if (localStorage.getItem('weighwiz-agent-autoconnect') !== '1') return;
    // Saved gate was already licence-checked when first connected; do not
    // strand it because the enabled list has not loaded / differs on reload.
    autoTried = true;
    localScaleAgent.start(true);
  },
};
export default localScaleAgent;
