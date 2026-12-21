import { useEffect, useState } from 'react';
import { FaCamera, FaPlay, FaStop, FaWeight } from 'react-icons/fa'
import localScaleAgent from '../dashboard/localScaleAgent';


const Capturing = ({handleInputChange, showStart, setShowStart, clearCapParams, clearTicketField, weight: weightProp, setWeight, showStop, 
  setShowStop, showTare, setShowTare, decimalSet: decimalSetProp, decimalSets, scaleSettings, user, weights, enabledScales, isToggle, setShowCap, showCap, showAlert, isPending, setIsPending, setTicketField, 
  capturedParams, setCapturedParams, ticketField, wsRef, tareRef, readingRef, startWebSocket, stopWebSocket}) => {

      const [activeGate, setActiveGate] = useState(() => {
    try { return localStorage.getItem('activeGate') || 'GATE_1'; } catch { return 'GATE_1'; }
  });

  const [manualValue, setManualValue] = useState('');
  const [readingActive, setReadingActive] = useState(false);
  const [frozen, setFrozen] = useState(null);

  const selectGate = (g) => {
    setFrozen(null); // a frozen reading belongs to the gate it came from
    setActiveGate(g);
    try { localStorage.setItem('activeGate', g); } catch {}
  };

  // The scale being captured from. Everything below keeps using `weight` and `decimalSet`.
  const [agent, setAgent] = useState(localScaleAgent.getState());
  useEffect(() => { setAgent(localScaleAgent.getState()); return localScaleAgent.subscribe(setAgent); }, []);
  const agentGate = (agent.running || agent.connecting) ? agent.settings.gate : null;
  const baseScales = enabledScales && enabledScales.length ? enabledScales : ['GATE_1'];
  const scales = agentGate && !baseScales.includes(agentGate) ? [...baseScales, agentGate] : baseScales;
  // Local Scale on this PC wins: capture from its gate with its live weight,
  // even if the server WebSocket still shows another gate / 0.0.
  const gate = agentGate || (scales.includes(activeGate) ? activeGate : scales[0]);
  const agentWeight = agentGate && agent.last !== '' ? (agent.last === 'Overrange' ? 'Overload' : Number(agent.last)) : null;
  const liveWeight = agentGate ? agentWeight : (weights ? (weights[gate] ?? null) : weightProp);
  // Stopped on entry: no live reading is shown until Start. Stop freezes
  // the exact reading on screen; Start resumes live updates.
  const weight = readingActive ? liveWeight : frozen;
  const decimalSet = decimalSets?.[gate] ?? decimalSetProp;

  // Camera View reads activeGate; keep it on the gate actually being
  // captured from (a Local Scale agent can force its gate), so enabling
  // Gate 2 cameras does not still show Gate 1 as turned off.
  useEffect(() => { try { localStorage.setItem('activeGate', gate); } catch {} }, [gate]);

  // Manual entry: only when switched on for this scale (Weigh Configuration) and only for superadmin/admin
  // Entering Capture never starts reading by itself: pause the Local Scale
  // agent and close the dashboard WebSocket until the operator presses Start.
  useEffect(() => {
    // Returning from Preview/Edit: if reading was on, keep the connection
    // alive instead of dropping to Not Connected until Play is pressed.
    let resume = false;
    try { resume = sessionStorage.getItem('captureReading') === '1'; } catch {}
    if (resume) {
      localScaleAgent.setReadingPaused(false);
      startWebSocket();
      setReadingActive(true);
      setFrozen(null);
      setShowStart(false);
      setShowStop(true);
      setShowCap(true);
      setShowTare(true);
    } else {
      localScaleAgent.setReadingPaused(true);
      stopWebSocket();
      setReadingActive(false);
      setFrozen(null);
      setShowStart(true);
      setShowStop(false);
      setShowCap(false);
      setShowTare(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const manualAllowed = !!scaleSettings?.[gate]?.manualEntry && ['superadmin', 'admin'].includes(user?.role);

 
      // ---------- Capture Handlers ----------
  const handleStart = () => {
    if (!isToggle.standard && !isToggle.straight) {
      showAlert("Error: No weigh operation type was set.", "error");
      return;
    }

    try { sessionStorage.setItem('captureReading', '1'); } catch {}
    localScaleAgent.setReadingPaused(false);
    startWebSocket();
    setReadingActive(true);
    setFrozen(null);
    // Show the controls straight away; capture handlers still refuse an
    // empty/invalid weight if the first reading has not arrived yet.
    setShowCap(true);
    setShowTare(true);
    setShowStop(true);
    setShowStart(false);
  };


  const handleStop = () => {
    try { sessionStorage.removeItem('captureReading'); } catch {}
    setFrozen(liveWeight);
    setReadingActive(false);
    localScaleAgent.setReadingPaused(true);
    stopWebSocket();
    setShowStop(false);
    setShowStart(true);
    setShowCap(false);
    clearCapParams();

    if (!isPending) {
      setShowTare(true);
      clearCapParams();
      setShowTare(false);
    } else {
      setIsPending(false);
      clearTicketField();
      setTicketField(prev => ({ ...prev, unit: ticketField.unit }));
    }
  };


 const formatWeight = (value, decimals) => {
        if (value === null || isNaN(value)) return "Not Connected";
        const safeDecimals = Math.min(Math.max(decimals, 0), 4);
        return Number(value).toFixed(safeDecimals);
  };


  const refuseOverrange = (value, isManual) => {
    if (!isManual && value === 'Overload') { showAlert('Overrange. Capture refused. Remove the excess load first.', 'error'); return true; }
    return false;
  };
 const doStraightCapture = (value, isManual) => {
  if (refuseOverrange(value, isManual)) return;
  if (!isToggle.straight) {
    showAlert("Weigh Operation was not set.", "error");
    return;
  }
  if (value === null || isNaN(value)) {
    showAlert("No valid weight to capture.", "error");
    return;
  }

  setShowCap(false);
  setShowTare(false);

  setCapturedParams(prevCap => {
    if (!prevCap.istCap && !prevCap.tareCap) {
      return { ...prevCap, grossCap: formatWeight(value, decimalSet), grossManual: isManual, firstManual: isManual, capDate: new Date().toISOString(), gDate: new Date().toISOString(), scale1: gate };
    }

    if (prevCap.tareCap) {
      const firstCap = Number(formatWeight(value, decimalSet) ?? 0);
      const prevTare = Number(prevCap.tareCap ?? 0);
      const netCapture = formatWeight(firstCap - prevTare, decimalSet);
      const grossCapture = formatWeight(Number(netCapture) + prevTare, decimalSet);
      if (netCapture === "0") {
        showAlert("Net Weight can not be zero.", "error");
        return prevCap;
      } else if (grossCapture === 0) {
        showAlert("gross Weight can not be zero.", "error");
        return prevCap;
      } else {
        return { ...prevCap, grossCap: grossCapture, grossManual: isManual, secondManual: isManual, netCap: netCapture, gDate: new Date().toISOString(), nDate: new Date().toISOString(), scale2: gate };
      }
    }

    return prevCap;
  });
  };

  const handleStraightCapture = () => doStraightCapture(weight, false);

  const doStandardCapture = (value, isManual) => {
    if (refuseOverrange(value, isManual)) return;
    if (!isToggle.standard) { showAlert("Weigh Operation was not set.", "error"); return; }
    if (value === null || isNaN(value)) { showAlert("No valid weight to capture.", "error"); return; }

    if (capturedParams.istCap && !capturedParams.secCap) setShowCap(false);

    setCapturedParams(prevCap => {
      if (!prevCap.istCap && !prevCap.secCap) {
        return { ...prevCap, istCap: formatWeight(value, decimalSet), istManual: isManual, firstManual: isManual, capDate: new Date().toISOString(), fDate: new Date().toISOString(), scale1: gate };
      }

      if (prevCap.istCap && !prevCap.secCap) {
        const netCapture = formatWeight(value - prevCap.istCap, decimalSet);
        if (netCapture === "0") {
          showAlert("Net Weight can not be zero.", "error");
          return prevCap;
        } else {
          return { ...prevCap, secCap: formatWeight(value, decimalSet), secManual: isManual, secondManual: isManual, netCap: Math.abs(netCapture), sDate: new Date().toISOString(), nDate: new Date().toISOString(), scale2: gate };
        }
      }

      return prevCap;
    });
  };

  const handleStandardCapture = () => doStandardCapture(weight, false);

 const doTare = (value, isManual) => {
  if (refuseOverrange(value, isManual)) return;
  if (value === null || isNaN(value)) { showAlert("No valid weight to capture.", "error"); return; }
  if (!capturedParams.istCap && !capturedParams.tareCap) setShowTare(false);

  setCapturedParams(prevCap => {
    if (!prevCap.istCap && !prevCap.tareCap) {
      return {
        ...prevCap,
        tareCap: formatWeight(value, decimalSet),
        tareManual: isManual,
        ...(prevCap.grossCap ? { scale2: gate, secondManual: isManual } : { scale1: gate, firstManual: isManual }),
        capDate: new Date().toISOString(),
        tDate: new Date().toISOString()
      };
    }
    return prevCap;
  });
 };

 const handleTare = () => doTare(weight, false);

 // Manual entry: feed the typed value into the same capture handlers
 const handleManualCapture = () => {
  const value = Number(manualValue);
  if (manualValue === '' || isNaN(value)) { showAlert("Enter a valid manual weight.", "error"); return; }
  if (isToggle.straight) doStraightCapture(value, true); else doStandardCapture(value, true);
  setManualValue('');
 };

 const handleManualTare = () => {
  const value = Number(manualValue);
  if (manualValue === '' || isNaN(value)) { showAlert("Enter a valid manual weight.", "error"); return; }
  doTare(value, true);
  setManualValue('');
 };


  return (
    <div className='capturing-wrap'>
                    
                    <div className='capturing'>
                        <div className='sub-header'>
                            <h4> <FaCamera/> Capture </h4>
                            <h4> <FaWeight/> {isToggle.standard ? "Standard" : isToggle.straight ? 'Straight' : null} </h4>
                        </div>
                    {scales.length > 1 && weights && (
                    <div className='gate-select' style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
                      {scales.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => selectGate(g)}
                          className={gate === g ? 'scale-nav-btn active' : 'scale-nav-btn'}
                        >
                          Scale {g.replace('GATE_', '')}
                        </button>
                      ))}
                    </div>
                  )}
                        <div className='reading-box'>
                            <h3 ref={readingRef} style={{color: weight === "Overload" ? "orange" : weight !== null && !isNaN(weight) ? weight < 0 ? "red" : "green" : "gray"}}>
                            {weight === "Overload" ? "Overrange" : weight !== null && !isNaN(weight) ? formatWeight(weight, decimalSet) : "Not Connected"}
                            </h3>

                            {weight !== null && !isNaN(weight) && 
                            <select className='unit' name='unit' value={ticketField.unit || "Kg"} onChange={handleInputChange}>
                                <option value="Kg">Kg</option>
                                <option value="g">g</option>
                                <option value="lb">lb</option>
                                <option value="oz">Oz</option>
                                <option value="T">Ton</option>
                            </select>}
                        </div>
                        <div className='cap-btns'>
                            {showCap && <button onClick={isToggle.straight ? handleStraightCapture : handleStandardCapture}><FaCamera/></button>}
                            {(showTare && isToggle.straight) && <button onClick={handleTare} ref={tareRef}>Tare</button>}
                            {(showStart) && <button type='button' aria-label='Start reading' title='Start reading' onClick={handleStart}><FaPlay/></button>}
                            {showStop && <button type='button' aria-label='Stop reading' title='Stop reading' className='cap-stop' onClick={handleStop} ><FaStop/></button>}
                        </div>
                        {manualAllowed && (
                        <div className='manual-entry'>
                            <input type='number' placeholder="Manual weight" value={manualValue} onChange={(e) => setManualValue(e.target.value)} />
                            <button type="button" onClick={handleManualCapture} aria-label="Manual Capture" title="Manual Capture"><FaCamera /></button>
                            {isToggle.straight && <button type="button" onClick={handleManualTare}>Manual Tare</button>}
                        </div>
                        )}
                        {((capturedParams?.grossCap || capturedParams?.tareCap  || capturedParams?.istCap)) &&
                        <div className='cap-res'>
                            {(!isNaN(capturedParams?.istCap) && capturedParams?.istCap !== "" && capturedParams?.istCap !== null && capturedParams.istCap !== 0)  && <> <p><span>Ist Capture:&nbsp;&nbsp;&nbsp;&nbsp;</span> {capturedParams.istCap}{ticketField.unit}</p>
                            <hr/></>}
                            {(!isNaN(capturedParams?.secCap) && capturedParams?.secCap !== "" && capturedParams?.secCap !== null && capturedParams.secCap !== 0 ) && <> <p><span>2nd Capture:&nbsp;&nbsp;</span> {capturedParams.secCap}{ticketField.unit}</p>
                            <hr/></>}
                            {(!isNaN(capturedParams?.tareCap) && capturedParams?.tareCap !== "" && capturedParams?.tareCap !== null && capturedParams.tareCap !== 0) && <> <p><span>Tare Capture:&nbsp;&nbsp;</span>{capturedParams.tareCap}{ticketField.unit}</p>
                            <hr/></>}
                            {(!isNaN(capturedParams?.netCap) && capturedParams?.netCap !== "" && capturedParams?.netCap !== null && capturedParams.netCap !== 0) && <> <p><span>Net Capture: &nbsp;&nbsp;</span>    {capturedParams.netCap}{ticketField.unit} </p>
                            <hr/></>}
                            {(!isNaN(capturedParams?.grossCap) && capturedParams?.grossCap !== "" && capturedParams?.grossCap !== null && capturedParams.grossCap !== 0) && <p><span>Gross Capture:</span> {capturedParams.grossCap}{ticketField.unit} </p>}
                        </div>}

                    </div>
            </div>
  )
}

export default Capturing
