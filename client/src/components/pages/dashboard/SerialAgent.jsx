import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FaPlug, FaStop, FaSyncAlt } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

// Local Scale agent: this branch PC reads its OWN scale and pushes weight to
// the server for the chosen gate. Connections: Serial COM (Web Serial),
// Ethernet TCP (Electron main socket via preload bridge), Bluetooth
// (paired COM port through Web Serial, or BLE Nordic UART).
// Server serial/TCP scales are untouched; while this agent is sending, the
// server reader for that gate stays silent so the two never fight.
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
const normalizeComPort = (raw) => {
  const t = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  const m = t.match(/^(?:COM)?(\d{1,3})$/);
  return m ? `COM${Number(m[1])}` : t;
};
const isValidComPort = (v) => { const m = String(v || '').match(/^COM(\d{1,3})$/); return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 256; };
const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

const SerialAgent = ({ showAlert, enabledScales }) => {
  const gates = enabledScales?.length ? enabledScales : ['GATE_1'];
  const [gate, setGate] = useState(() => localStorage.getItem('weighwiz-agent-gate') || gates[0]);
  const [baud, setBaud] = useState(() => Number(localStorage.getItem('weighwiz-agent-baud')) || 9600);
  const [dataBits, setDataBits] = useState(() => Number(localStorage.getItem('weighwiz-agent-databits')) || 8);
  const [stopBits, setStopBits] = useState(() => Number(localStorage.getItem('weighwiz-agent-stopbits')) || 1);
  const [parity, setParity] = useState(() => localStorage.getItem('weighwiz-agent-parity') || 'none');
  const [connType, setConnType] = useState(() => localStorage.getItem('weighwiz-agent-type') || 'serial');
  const [btMode, setBtMode] = useState(() => localStorage.getItem('weighwiz-agent-bt') || 'com');
  const [host, setHost] = useState(() => localStorage.getItem('weighwiz-agent-host') || '');
  const [tcpPort, setTcpPort] = useState(() => localStorage.getItem('weighwiz-agent-tcpport') || '10001');
  const [comPort, setComPort] = useState(() => localStorage.getItem('weighwiz-agent-comport') || '');
  const [comPorts, setComPorts] = useState([]);
  const [comLoading, setComLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [last, setLast] = useState('');
  const portRef = useRef(null);
  const readerRef = useRef(null);
  const bleRef = useRef(null);
  const tcpCleanupRef = useRef([]);
  const stopRef = useRef(false);
  const bufferRef = useRef('');
  const lastSentRef = useRef(0);
  const gateRef = useRef(gate);
  gateRef.current = gates.includes(gate) ? gate : gates[0];
  const serialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;
  const bleSupported = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const tcpSupported = typeof window !== 'undefined' && !!window.weighwizTcp;
  const serialBridge = typeof window !== 'undefined' ? window.weighwizSerial : null;

  const push = async (value, raw) => {
    try {
      await axios.post(`${BaseUrl}/scale/agent`, { scaleId: gateRef.current, value, raw });
      setLast(value === 'Overload' ? 'Overrange' : String(value));
    } catch (e) {
      showAlert(e.response?.data?.message || 'Server refused the agent weight. Check licence gate.', 'error');
    }
  };

  const feedText = (text) => {
    bufferRef.current += text;
    const lines = bufferRef.current.split(/[\r\n]+/);
    bufferRef.current = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const w = parseWeight(line);
      if (w === null) continue;
      if (Date.now() - lastSentRef.current < 200 && w !== 'Overload') continue;
      lastSentRef.current = Date.now();
      push(w, line.trim());
    }
  };

  const savePrefs = () => {
    localStorage.setItem('weighwiz-agent-gate', gateRef.current);
    localStorage.setItem('weighwiz-agent-baud', String(baud));
    localStorage.setItem('weighwiz-agent-databits', String(dataBits));
    localStorage.setItem('weighwiz-agent-stopbits', String(stopBits));
    localStorage.setItem('weighwiz-agent-parity', parity);
    localStorage.setItem('weighwiz-agent-type', connType);
    localStorage.setItem('weighwiz-agent-bt', btMode);
    localStorage.setItem('weighwiz-agent-host', host.trim());
    localStorage.setItem('weighwiz-agent-tcpport', String(tcpPort));
    if (comPort) localStorage.setItem('weighwiz-agent-comport', comPort);
  };
  const connected = (label) => {
    savePrefs(); stopRef.current = false; bufferRef.current = ''; setRunning(true);
    showAlert(`Local scale (${label}) connected for ${gateRef.current.replace('_', ' ')}. Sending weight to server.`, 'success');
  };

  const startSerial = async (label) => {
    if (!serialSupported) { showAlert('Web Serial is not available here. Open WeighWiz in the desktop app on the branch PC.', 'error'); return; }
    // Web Serial only opens dataBits 7/8, stopBits 1/2, parity none/even/odd.
    // All values are offered in the dropdowns, but unsupported combos cannot
    // open here; never silently change them.
    if (![7, 8].includes(Number(dataBits)) || ![1, 2].includes(Number(stopBits)) || !['none', 'even', 'odd'].includes(parity)) {
      showAlert(`This serial setting (${dataBits} data bits, ${stopBits} stop bits, ${parity} parity) cannot open through Local Scale browser serial. Connect that scale on the server serial instead.`, 'error');
      return;
    }
    const chosenCom = normalizeComPort(comPort);
    if (!isValidComPort(chosenCom)) { showAlert('Type a COM port like COM3 (COM1 to COM256), or pick a detected one.', 'error'); return; }
    setComPort(chosenCom); localStorage.setItem('weighwiz-agent-comport', chosenCom);
    if (serialBridge?.choose) { try { await serialBridge.choose(chosenCom); } catch {} }
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: Number(baud) || 9600, dataBits: Number(dataBits) || 8, stopBits: Number(stopBits) || 1, parity });
    portRef.current = port;
    connected(label);
    const decoder = new TextDecoder();
    while (!stopRef.current && port.readable) {
      const reader = port.readable.getReader();
      readerRef.current = reader;
      try {
        while (!stopRef.current) {
          const { value, done } = await reader.read();
          if (done) break;
          feedText(decoder.decode(value, { stream: true }));
        }
      } finally { try { reader.releaseLock(); } catch {} }
    }
  };

  const startEthernet = async () => {
    if (!tcpSupported) { showAlert('Ethernet scale needs the WeighWiz desktop app on this PC. It cannot run in a plain browser.', 'error'); return; }
    if (!host.trim()) { showAlert('Enter the scale or converter IP address.', 'error'); return; }
    tcpCleanupRef.current = [
      window.weighwizTcp.onData((text) => feedText(text)),
      window.weighwizTcp.onError((msg) => showAlert(`Ethernet scale error: ${msg}`, 'error')),
      window.weighwizTcp.onClose(() => { if (!stopRef.current) { setRunning(false); showAlert('Ethernet scale disconnected.', 'error'); } }),
    ];
    const res = await window.weighwizTcp.connect(host.trim(), Number(tcpPort));
    if (!res?.ok) {
      tcpCleanupRef.current.forEach((fn) => fn()); tcpCleanupRef.current = [];
      showAlert(`Could not connect to scale at ${host.trim()}:${tcpPort}. ${res?.error || ''}`, 'error');
      return;
    }
    connected('Ethernet');
  };

  const startBle = async () => {
    if (!bleSupported) { showAlert('Bluetooth LE is not available here. Pair the scale in Windows and use Bluetooth COM port instead.', 'error'); return; }
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS_SERVICE] }], optionalServices: [NUS_SERVICE] });
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(NUS_SERVICE);
    const tx = await service.getCharacteristic(NUS_TX);
    bleRef.current = { device, tx };
    device.addEventListener('gattserverdisconnected', () => { if (!stopRef.current) setRunning(false); });
    tx.addEventListener('characteristicvaluechanged', (e) => feedText(new TextDecoder().decode(e.target.value)));
    await tx.startNotifications();
    connected('Bluetooth LE');
  };

  const start = async () => {
    try {
      if (connType === 'ethernet') await startEthernet();
      else if (connType === 'bluetooth' && btMode === 'ble') await startBle();
      else await startSerial(connType === 'bluetooth' ? 'Bluetooth COM' : 'Serial');
    } catch (e) {
      if (e.name !== 'NotFoundError') showAlert(`Could not connect the local scale (${e.message}).`, 'error');
    } finally {
      if (connType === 'serial' || (connType === 'bluetooth' && btMode === 'com')) setRunning(false);
      else if (stopRef.current) setRunning(false);
    }
  };

  const stop = async () => {
    stopRef.current = true;
    try { await readerRef.current?.cancel(); } catch {}
    try { await portRef.current?.close(); } catch {}
    portRef.current = null;
    try { await bleRef.current?.tx?.stopNotifications(); } catch {}
    try { bleRef.current?.device?.gatt?.disconnect(); } catch {}
    bleRef.current = null;
    tcpCleanupRef.current.forEach((fn) => { try { fn(); } catch {} });
    tcpCleanupRef.current = [];
    try { await window.weighwizTcp?.disconnect(); } catch {}
    setRunning(false);
  };
  const refreshComPorts = async () => {
    if (!serialBridge?.listPorts) {
      // Plain browser cannot list COM ports: offer COM1..COM16 manually,
      // the browser picker still confirms the actual port on Connect.
      const manual = Array.from({ length: 16 }, (_, i) => ({ comPort: `COM${i + 1}`, name: '' }));
      setComPorts(manual);
      setComPort((prev) => (isValidComPort(normalizeComPort(prev)) ? normalizeComPort(prev) : manual[0].comPort));
      return;
    }
    setComLoading(true);
    try {
      const res = await serialBridge.listPorts();
      const ports = res?.ports || [];
      setComPorts(ports);
      setComPort((prev) => (isValidComPort(normalizeComPort(prev)) ? normalizeComPort(prev) : (ports[0]?.comPort || '')));
    } catch { setComPorts([]); } finally { setComLoading(false); }
  };
  useEffect(() => { refreshComPorts(); return () => { stop(); }; }, []);

  const showBaud = connType === 'serial' || (connType === 'bluetooth' && btMode === 'com');
  return (
    <div className='serial-agent'>
      <h3><FaPlug /> Local Scale (this PC)</h3>
      <p>Branch PC setup: connect this gate's scale to <strong>this</strong> computer by serial, Ethernet or Bluetooth, pick its gate, then connect. The weight is sent to the server. The server does not touch this scale.</p>
      {connType !== 'ethernet' && !serialSupported && btMode === 'com' && <p className='camera-locked'>Web Serial is not available here. Open WeighWiz in the desktop app on the branch PC.</p>}
      {connType === 'ethernet' && !tcpSupported && <p className='camera-locked'>Ethernet scale needs the WeighWiz desktop app on this PC.</p>}
      {connType === 'bluetooth' && btMode === 'ble' && !bleSupported && <p className='camera-locked'>Bluetooth LE is not available here. Pair the scale in Windows and use Bluetooth COM port.</p>}
      <div className='serial-agent-fields'>
        <label>Connection
          <select value={connType} disabled={running} onChange={(e) => setConnType(e.target.value)}>
            <option value='serial'>Serial (COM)</option>
            <option value='ethernet'>Ethernet (TCP)</option>
            <option value='bluetooth'>Bluetooth</option>
          </select>
        </label>
        <label>Gate
          <select value={gateRef.current} disabled={running} onChange={(e) => setGate(e.target.value)}>
            {gates.map((g) => <option key={g} value={g}>Scale {g.replace('GATE_', '')}</option>)}
          </select>
        </label>
        {connType === 'bluetooth' && (
          <label>Bluetooth type
            <select value={btMode} disabled={running} onChange={(e) => setBtMode(e.target.value)}>
              <option value='com'>Paired COM port</option>
              <option value='ble'>Bluetooth LE (UART)</option>
            </select>
          </label>
        )}
        {showBaud && (
          <>
            <label>COM port
              <span className='serial-agent-comrow'>
                <input value={comPort} list='weighwiz-comports' disabled={running} placeholder={comLoading ? 'Searching...' : 'COM3'} autoComplete='off'
                  onChange={(e) => setComPort(e.target.value.toUpperCase())}
                  onBlur={(e) => { const v = normalizeComPort(e.target.value); setComPort(v); if (isValidComPort(v)) localStorage.setItem('weighwiz-agent-comport', v); }} />
                <datalist id='weighwiz-comports'>
                  {comPorts.map((x) => <option key={x.comPort} value={x.comPort} label={x.name && !x.name.toUpperCase().includes(x.comPort) ? x.name : undefined} />)}
                </datalist>
                <button type='button' className='ghost' title='Refresh COM ports' disabled={running || comLoading} onClick={refreshComPorts}><FaSyncAlt /></button>
              </span>
            </label>
            <label>Baud rate
              <select value={baud} disabled={running} onChange={(e) => setBaud(Number(e.target.value))}>
                {[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
            <label>Data bits
              <select value={dataBits} disabled={running} onChange={(e) => setDataBits(Number(e.target.value))}>
                {[5, 6, 7, 8].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label>Stop bits
              <select value={stopBits} disabled={running} onChange={(e) => setStopBits(Number(e.target.value))}>
                {[1, 1.5, 2].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label>Parity
              <select value={parity} disabled={running} onChange={(e) => setParity(e.target.value)}>
                <option value='none'>None</option>
                <option value='even'>Even</option>
                <option value='odd'>Odd</option>
                <option value='mark'>Mark</option>
                <option value='space'>Space</option>
              </select>
            </label>
          </>
        )}
        {connType === 'ethernet' && (
          <>
            <label>Scale IP address
              <input value={host} disabled={running} placeholder='192.168.1.50' onChange={(e) => setHost(e.target.value)} />
            </label>
            <label>Port
              <input value={tcpPort} disabled={running} inputMode='numeric' placeholder='10001' onChange={(e) => setTcpPort(e.target.value)} />
            </label>
          </>
        )}
        {!running
          ? <button type='button' onClick={start}><FaPlug /> Connect {connType === 'ethernet' ? 'Ethernet scale' : connType === 'bluetooth' ? 'Bluetooth scale' : 'COM port'}</button>
          : <button type='button' className='danger' onClick={stop}><FaStop /> Disconnect</button>}
      </div>
      <p className='serial-agent-status'>{running ? `Sending ${gateRef.current.replace('_', ' ')} weight to server${last ? ` - last: ${last}` : ''}` : 'Not connected.'}</p>
    </div>
  );
};
export default SerialAgent;
