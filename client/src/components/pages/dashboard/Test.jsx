import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { FaDumpster, FaWeight } from 'react-icons/fa';
import Btn from '../../reuse/Btn';
import { FiPlay, FiStopCircle } from 'react-icons/fi';
import useWebSocket from './ManageWS';
import { BaseUrl, getWsUrl } from '../../reuse/BaseUrl';
import localScaleAgent from './localScaleAgent';

const weightColor = (w, running) => {
  // Stopped means gray, whatever the frozen reading says: green/red are
  // live states only, so Stop must visibly return to not-reading.
  if (!running || !w || w === "--") return "gray";
  if (
    w.includes("Error") ||
    w.includes("not connected") ||
    w.startsWith("Available Ports") ||
    w === "Disconnected" ||
    w === "No serial ports detected"
  ) return "pink";
  if (w === "Overload") return "orange";
  return "lightgreen";
};


const Test = ({ enabledScales: enabledScalesProp }) => {
  const [isRunning, setIsRunning] = useState(false); // stopped on entry; Start begins reading
  const [frozen, setFrozen] = useState({});
  const [scaleConfig, setScaleConfig] = useState(null);
  // Only the licence/user-enabled scales passed from DashBoard (same list as
  // Local Scale and Capture), never every scale configured in the database.
  const enabledScales = enabledScalesProp?.length ? enabledScalesProp : ['GATE_1'];
  const [agent, setAgent] = useState(localScaleAgent.getState());
  useEffect(() => { setAgent(localScaleAgent.getState()); return localScaleAgent.subscribe(setAgent); }, []);
  // Entering Dump Site never starts reading by itself.
  useEffect(() => { localScaleAgent.setReadingPaused(true); }, []);
  // A live Local Scale on this PC owns its gate: Dump shows that gate only,
  // with the agent weight directly, never server-reader errors for other gates.
  const agentGate = (agent.running || agent.connecting) ? agent.settings.gate : null;
  const displayScales = agentGate ? [agentGate] : enabledScales;

  // Fetch the enabled scales, then each one's capacity & resolution ONCE
useEffect(() => {
    const load = async (scaleId) => {
          const res = await axios.get(`${BaseUrl}/print-type`, { params: { scaleId } });
          const d = res.data;
          return { capacity: d.capacity, resolution: d.resolution };
    };
    Promise.all(enabledScales.map(async id => [id, await load(id)]))
      .then(entries => setScaleConfig(Object.fromEntries(entries)))
      .catch(err => console.error(err));
}, [enabledScales.join(',')]);

  // 🔹 Pass DB values into WebSocket hook
  const { weights, stop = () => {} } = useWebSocket({
    url: isRunning ? getWsUrl() : null, // never gate live weight on print-type fetch
    configs: scaleConfig || {}
  });


  const liveValue = (id) => (id === agentGate ? agent.last : weights[id]);
  const displayValue = (id) => (isRunning ? liveValue(id) : frozen[id]);

  const handleStart = () => {
    localScaleAgent.setReadingPaused(false);
    setIsRunning(true);
  };

  const handleStop = () => {
    // Snapshot first, then pause every source: agent feed/heartbeat and
    // this page's WebSocket. The displayed reading stays frozen.
    setFrozen(Object.fromEntries(displayScales.map(id => [id, liveValue(id) || '--'])));
    localScaleAgent.setReadingPaused(true);
    stop();
    setIsRunning(false);
  };


  return (
    <div className='test-wrap'>
      <h2>
        <FaDumpster color='gray' /> Dump Site
      </h2>

      <div className='dump-site' style={{ display: 'flex', gap: '2rem' }}>
        {displayScales.map(id => (
          <div key={id}>
            <h3 style={{color: "white", marginBottom: "1rem"}}>Scale {id.replace('GATE_', '')}</h3>
            <h2 style={{ color: weightColor(String(displayValue(id) || ''), isRunning) }}>
              <FaWeight /> {displayValue(id) || "--"}
            </h2>
          </div>
        ))}
      </div>

      <p style={{ color: '#fff', textAlign: 'center' }}>{isRunning ? 'Reading...' : 'Reading paused. Press Start.'}</p>
      <div className='btn'>
        <Btn
          btnName="Start"
          disabled={isRunning}
          handleClick={handleStart}
          pt="1rem" pb="1rem" pl="1rem" pr="1rem"
          col="#fff" bgc="var(--brand-accent)" gp="0.5rem" wt="10rem"
          bd="none" bdr="5px" fs="1rem"
          icon={<FiPlay />}
        />
        <Btn
          btnName="Stop"
          disabled={!isRunning}
          handleClick={handleStop}
          p="1rem" fs="1rem"
          col="#fff" bgc="var(--brand-accent)" gp="0.5rem" wt="10rem"
          bd="none" bdr="5px"
          icon={<FiStopCircle />}
        />
      </div>
    </div>
  );
};

export default Test;
