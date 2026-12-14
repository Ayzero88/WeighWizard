import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FaPlug, FaStop } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

// Client serial agent: this branch PC reads its OWN serial scale (Web Serial,
// built into Chromium/Electron - no extra driver or converter) and pushes the
// weight to the server for the chosen gate. Server serial/TCP scales are
// untouched; while this agent is sending, the server reader for that gate
// stays silent so the two never fight.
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

const SerialAgent = ({ showAlert, enabledScales }) => {
  const gates = enabledScales?.length ? enabledScales : ['GATE_1'];
  const [gate, setGate] = useState(() => localStorage.getItem('weighwiz-agent-gate') || gates[0]);
  const [baud, setBaud] = useState(() => Number(localStorage.getItem('weighwiz-agent-baud')) || 9600);
  const [running, setRunning] = useState(false);
  const [last, setLast] = useState('');
  const portRef = useRef(null);
  const readerRef = useRef(null);
  const stopRef = useRef(false);
  const gateRef = useRef(gate);
  gateRef.current = gates.includes(gate) ? gate : gates[0];
  const supported = typeof navigator !== 'undefined' && 'serial' in navigator;

  const push = async (value, raw) => {
    try {
      await axios.post(`${BaseUrl}/scale/agent`, { scaleId: gateRef.current, value, raw });
      setLast(value === 'Overload' ? 'Overrange' : String(value));
    } catch (e) {
      showAlert(e.response?.data?.message || 'Server refused the agent weight. Check licence gate.', 'error');
    }
  };

  const start = async () => {
    if (!supported) { showAlert('Web Serial is not available in this browser. Use the WeighWiz app on this PC.', 'error'); return; }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: Number(baud) || 9600 });
      portRef.current = port;
      localStorage.setItem('weighwiz-agent-gate', gateRef.current);
      localStorage.setItem('weighwiz-agent-baud', String(baud));
      stopRef.current = false;
      setRunning(true);
      showAlert(`Local scale connected for ${gateRef.current.replace('_', ' ')}. Sending weight to server.`, 'success');
      const decoder = new TextDecoder();
      let buffer = '';
      let lastSent = 0;
      while (!stopRef.current && port.readable) {
        const reader = port.readable.getReader();
        readerRef.current = reader;
        try {
          while (!stopRef.current) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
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
          }
        } finally { try { reader.releaseLock(); } catch {} }
      }
    } catch (e) {
      if (e.name !== 'NotFoundError') showAlert(`Could not open the COM port (${e.message}). Close any other program using it.`, 'error');
    } finally { setRunning(false); }
  };

  const stop = async () => {
    stopRef.current = true;
    try { await readerRef.current?.cancel(); } catch {}
    try { await portRef.current?.close(); } catch {}
    portRef.current = null;
    setRunning(false);
  };
  useEffect(() => () => { stopRef.current = true; readerRef.current?.cancel().catch(() => {}); portRef.current?.close().catch(() => {}); }, []);

  return (
    <div className='serial-agent'>
      <h3><FaPlug /> Local Scale (this PC)</h3>
      <p>Branch PC setup: plug this gate's serial scale into <strong>this</strong> computer, pick its gate, then connect and choose the COM port. The weight is sent to the server. The server does not touch this scale.</p>
      {!supported && <p className='camera-locked'>Web Serial is not available here. Open WeighWiz in the desktop app on the branch PC.</p>}
      <div className='serial-agent-fields'>
        <label>Gate
          <select value={gateRef.current} disabled={running} onChange={(e) => setGate(e.target.value)}>
            {gates.map((g) => <option key={g} value={g}>Scale {g.replace('GATE_', '')}</option>)}
          </select>
        </label>
        <label>Baud rate
          <select value={baud} disabled={running} onChange={(e) => setBaud(Number(e.target.value))}>
            {[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        {!running
          ? <button type='button' onClick={start}><FaPlug /> Connect COM port</button>
          : <button type='button' className='danger' onClick={stop}><FaStop /> Disconnect</button>}
      </div>
      <p className='serial-agent-status'>{running ? `Sending ${gateRef.current.replace('_', ' ')} weight to server${last ? ` - last: ${last}` : ''}` : 'Not connected.'}</p>
    </div>
  );
};
export default SerialAgent;
