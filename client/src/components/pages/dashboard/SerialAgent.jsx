import React, { useEffect, useState } from 'react';
import { BRAND } from '../../reuse/brand';
import { FaPlug, FaPlay, FaStop, FaSyncAlt } from 'react-icons/fa';
import localScaleAgent, { normalizeComPort, isValidComPort } from './localScaleAgent';

// UI only: the connection lives in localScaleAgent singleton, so leaving
// this page (Dump Site, Capture) does not disconnect the scale.
const SerialAgent = ({ showAlert, enabledScales }) => {
  const gates = enabledScales?.length ? enabledScales : ['GATE_1'];
  const [agent, setAgent] = useState(localScaleAgent.getState());
  const [comPorts, setComPorts] = useState([]);
  const [comLoading, setComLoading] = useState(false);
  useEffect(() => {
    localScaleAgent.setAlert(showAlert);
    const unsub = localScaleAgent.subscribe(setAgent);
    setAgent(localScaleAgent.getState());
    return unsub; // unsubscribe only; never stop the agent on unmount
  }, [showAlert]);
  const { running, connecting, readingPaused, last, error, settings } = agent;
  const { gate, baud, dataBits, stopBits, parity, connType, btMode, host, tcpPort, comPort } = settings;
  const gateValue = gates.includes(gate) ? gate : gates[0];
  const set = (patch) => localScaleAgent.updateSettings(patch);
  const serialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;
  const bleSupported = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const tcpSupported = typeof window !== 'undefined' && !!window.weighwizTcp;
  const serialBridge = typeof window !== 'undefined' ? window.weighwizSerial : null;
  const refreshComPorts = async () => {
    if (!serialBridge?.listPorts) {
      const manual = Array.from({ length: 16 }, (_, i) => ({ comPort: `COM${i + 1}`, name: '' }));
      setComPorts(manual);
      if (!isValidComPort(normalizeComPort(comPort))) set({ comPort: manual[0].comPort });
      return;
    }
    setComLoading(true);
    try {
      const res = await serialBridge.listPorts();
      const ports = res?.ports || [];
      setComPorts(ports);
      if (!isValidComPort(normalizeComPort(comPort)) && ports[0]) set({ comPort: ports[0].comPort });
    } catch { setComPorts([]); } finally { setComLoading(false); }
  };
  useEffect(() => { refreshComPorts(); }, []);
  const start = () => { set({ gate: gateValue }); localScaleAgent.start(); };
  const stop = () => localScaleAgent.stop();
  const showBaud = connType === 'serial' || (connType === 'bluetooth' && btMode === 'com');
  return (
    <div className='serial-agent'>
      <h3><FaPlug /> Local Scale (this PC)</h3>
      <p>Branch PC setup: connect this gate's scale to <strong>this</strong> computer by serial, Ethernet or Bluetooth, pick its gate, then connect. The weight is sent to the server. The server does not touch this scale.</p>
      {connType !== 'ethernet' && !serialSupported && btMode === 'com' && <p className='camera-locked'>Web Serial is not available here. Open {BRAND} in the desktop app on the branch PC.</p>}
      {connType === 'ethernet' && !tcpSupported && <p className='camera-locked'>Ethernet scale needs the {BRAND} desktop app on this PC.</p>}
      {connType === 'bluetooth' && btMode === 'ble' && !bleSupported && <p className='camera-locked'>Bluetooth LE is not available here. Pair the scale in Windows and use Bluetooth COM port.</p>}
      <div className='serial-agent-fields'>
        <label>Connection
          <select value={connType} disabled={running || connecting} onChange={(e) => set({ connType: e.target.value })}>
            <option value='serial'>Serial (COM)</option>
            <option value='ethernet'>Ethernet (TCP)</option>
            <option value='bluetooth'>Bluetooth</option>
          </select>
        </label>
        <label>Gate
          <select value={gateValue} disabled={running || connecting} onChange={(e) => set({ gate: e.target.value })}>
            {gates.map((g) => <option key={g} value={g}>Scale {g.replace('GATE_', '')}</option>)}
          </select>
        </label>
        {connType === 'bluetooth' && (
          <label>Bluetooth type
            <select value={btMode} disabled={running || connecting} onChange={(e) => set({ btMode: e.target.value })}>
              <option value='com'>Paired COM port</option>
              <option value='ble'>Bluetooth LE (UART)</option>
            </select>
          </label>
        )}
        {showBaud && (
          <>
            <label>COM port
              <span className='serial-agent-comrow'>
                <input value={comPort} list='weighwiz-comports' disabled={running || connecting} placeholder={comLoading ? 'Searching...' : 'COM3'} autoComplete='off'
                  onChange={(e) => set({ comPort: e.target.value.toUpperCase() })}
                  onBlur={(e) => { const v = normalizeComPort(e.target.value); set({ comPort: v }); }} />
                <datalist id='weighwiz-comports'>
                  {comPorts.map((x) => <option key={x.comPort} value={x.comPort} label={x.name && !x.name.toUpperCase().includes(x.comPort) ? x.name : undefined} />)}
                </datalist>
                <button type='button' className='ghost' title='Refresh COM ports' disabled={running || comLoading} onClick={refreshComPorts}><FaSyncAlt /></button>
              </span>
            </label>
            <label>Baud rate
              <select value={baud} disabled={running || connecting} onChange={(e) => set({ baud: Number(e.target.value) })}>
                {[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
            <label>Data bits
              <select value={dataBits} disabled={running || connecting} onChange={(e) => set({ dataBits: Number(e.target.value) })}>
                {[5, 6, 7, 8].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label>Stop bits
              <select value={stopBits} disabled={running || connecting} onChange={(e) => set({ stopBits: Number(e.target.value) })}>
                {[1, 1.5, 2].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label>Parity
              <select value={parity} disabled={running || connecting} onChange={(e) => set({ parity: e.target.value })}>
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
              <input value={host} disabled={running || connecting} placeholder='192.168.1.50' onChange={(e) => set({ host: e.target.value })} />
            </label>
            <label>Port
              <input value={tcpPort} disabled={running || connecting} inputMode='numeric' placeholder='10001' onChange={(e) => set({ tcpPort: e.target.value })} />
            </label>
          </>
        )}
        {!running
          ? <button type='button' disabled={connecting} onClick={start}><FaPlug /> {connecting ? 'Connecting...' : 'Connect'} {connType === 'ethernet' ? 'Ethernet scale' : connType === 'bluetooth' ? 'Bluetooth scale' : 'COM port'}</button>
          : <>
              {readingPaused && <button type='button' onClick={() => localScaleAgent.setReadingPaused(false)}><FaPlay /> Resume reading</button>}
              <button type='button' className='danger' onClick={stop}><FaStop /> Disconnect</button>
            </>}
      </div>
      <p className='serial-agent-status'>{running ? (readingPaused ? `Connected. Reading paused; press Start in Dump Site or Capture Weight, or Resume reading here${last ? ` - last: ${last}` : ''}` : `Connected. Sending ${gateValue.replace('_', ' ')} weight to server${last ? ` - last: ${last}` : ''}`) : connecting ? 'Connecting...' : 'Not connected.'}{error ? ` ${error}` : ''}</p>
    </div>
  );
};
export default SerialAgent;
