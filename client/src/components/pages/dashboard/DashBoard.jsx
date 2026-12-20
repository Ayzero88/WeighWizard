import React, { useEffect, useRef, useState } from 'react';
import { FaDatabase, FaWeight, FaDashcube,FaLink, FaCamera, FaTimes, FaArrowUp, FaPrint, FaCog, FaRedo, FaTable, FaVideo, FaPlug } from 'react-icons/fa';
import cableImage from '../../asset/UI/connects.svg';
import { FiArrowLeft, FiArrowRight, FiLogOut} from 'react-icons/fi';
import DataBaseConfig from './DataBaseConfig';
import ScaleConfig from './ScaleConfig';
import Test from './Test';
import Exit from '../../reuse/Exit';
import Logo from '../../reuse/Logo';
import UpdateScaleConfig from './UpdateScaleConfig';
import Capture from './Capture';
import PrintType from './PrintType';
import CameraSettings from './CameraSettings';
import SerialAgent from './SerialAgent';
import localScaleAgent from './localScaleAgent';
import Service from './Service';
import CreateTabs from './CreateTabs';
import Tooltip from '../../reuse/Tooltip';
import RequireRole from '../../auth/RequiredRole';
import { RULES, hasRole } from '../../auth/roles';
import OperatorOnDuty from './OperatorOnDuty';
import { BaseUrl, getWsUrl } from '../../reuse/BaseUrl';
import axios from 'axios';



const DashBoard = ({homeComponent, setHomeComponent, content, setContent,  handleSaveSession, 
                    showAlert,  showConfirmAlert, user, remainingDays,  ticketField, setTicketField}) => {
    const [showDashBoard, setShowDashBoard] = useState(true);
    const [showExp, setShowExp] = useState(true);
    const [isToggle, setIsToggle] = useState({ standard: false, straight: false });
    const [decimalSet, setDecimalSet] = useState(0);
    const [weights, setWeights] = useState({ GATE_1: null });
    const [decimalSets, setDecimalSets] = useState({ GATE_1: 0 });
    const [scaleSettings, setScaleSettings] = useState({ GATE_1: { capacity: '', resolution: '', manualEntry: false } });
    const settingsRef = useRef(scaleSettings);
    settingsRef.current = scaleSettings;
    const [enabledScales, setEnabledScales] = useState(['GATE_1']);
    const [showStop, setShowStop] = useState(false);
    const [showTare, setShowTare] = useState(false);
    const wsRef = useRef(null); // WebSocket instance
    const wsStopRef = useRef(false);
    const tareRef = useRef(null);
    const readingRef = useRef(null);

    const weight = weights.GATE_1;
    const setWeight = (v) => setWeights(prev => ({ ...prev, GATE_1: v }));
    // More than one scale enabled: show the scale selector and the Scales line on tickets
    const multiScale = enabledScales.length > 1;

    // Per-user scale lock: a restricted user only sees the scales on their allowed list.
    // The superadmin, and anyone with no list set, sees every enabled scale.
    const allowedList = (user?.allowedScales ?? '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    const visibleScales = (user?.role === 'superadmin' || allowedList.length === 0)
        ? enabledScales
        : enabledScales.filter(id => allowedList.includes(id));
    const captureMultiScale = visibleScales.length > 1;

    // Set every scale we have seen to the same status value (used on error / disconnect / stop)
    const resetWeights = (value) => setWeights(prev => {
        const next = {};
        Object.keys(prev).forEach(k => { next[k] = value; });
        if (!next.GATE_1) next.GATE_1 = value;
        return next;
    });
    

        // ---------- WebSocket ----------
    const startWebSocket = () => {
            wsStopRef.current = false;
            if (wsRef.current && wsRef.current.readyState <= 1) return; // already running

            const socket = new WebSocket(getWsUrl());
            wsRef.current = socket;

            socket.onopen = () => {
                console.log("WebSocket Connected");
            };

            socket.onmessage = (event) => {
                if (wsRef.current !== socket || wsStopRef.current) return;
                try {
                    const data = JSON.parse(event.data);
                    const scaleId = data.scaleId || "GATE_1";

                    if (data.type !== "weight") return; // status/error must not blank live agent weight
                    let next = "";
                    if (data.value === "Overload") {
                        next = "Overload";
                    } else if (data.type === "weight") {
                        const numericWeight = parseFloat(data.value);
                        if (!isNaN(numericWeight)) {
                            // Weigh Configuration settings for this scale (same rules as the Test page):
                            // round to resolution, show Overload over capacity
                            const gate = settingsRef.current[scaleId] || {};
                            const gateResolution = Number(gate.resolution);
                            const gateCapacity = Number(gate.capacity);
                            let adjusted = numericWeight;
                            if (gateResolution) {
                                adjusted = Math.round(adjusted / gateResolution) * gateResolution;
                            }
                            next = (gateCapacity && adjusted > gateCapacity) ? "Overload" : adjusted;
                        }
                    }

                    // update only the scale that sent this message
                    setWeights(prev => prev[scaleId] === next ? prev : { ...prev, [scaleId]: next });
                } catch (err) {
                    resetWeights("");
                }
            };

            socket.onclose = () => {
                console.log("WebSocket Disconnected");
                if (wsRef.current === socket) wsRef.current = null;
                if (!wsStopRef.current) setTimeout(startWebSocket, 2000);
            };

            socket.onerror = () => {
                if (wsRef.current === socket && !wsStopRef.current) resetWeights("Not connected");
            };
    };

    const stopWebSocket = () => {
        wsStopRef.current = true;
        if (wsRef.current) {
            const socket = wsRef.current;
            wsRef.current = null;
            socket.close();
        }
        // Freeze the last weights on Stop; do not blank the reading.
    };
 
    const handleDashToggle = ()=>{
        setShowDashBoard(prev => !prev);
    };

    const handleContents = (content)=>{
        let cont;
        switch(content) {
            case 1:
                cont = {linkDB: true};
                setContent(cont);
                break;
            case 2:
                cont = {linkScale: true};
                setContent(cont);
                break;
            case 3:
                cont = {updateScaleParams: true};
                setContent(cont);
                break;

            case 4:
                cont = {printType: true};
                setContent(cont);
                break;
            case 5:
                cont = {test: true};
                setContent(cont);
                break;

            case 6:
                handleFetchPrintType();
                cont = {capture: true};
                setContent(cont);
                break;
            case 7:
                cont = {service: true};
                setContent(cont);
                break;
            case 8:
                cont = {createTabs: true};
                setContent(cont);
                break;
            case 9:
                cont = {cameraSettings: true};
                setContent(cont);
                break;
            case 10:
                cont = {serialAgent: true};
                setContent(cont);
                break;
            default:
                cont = {home: true};
                setContent(cont);
                break;
        };
        handleSaveSession(homeComponent, cont);
    };

    const handleExit = ()=>{
        setContent({home: true});
        setShowExp(true);
        handleSaveSession(homeComponent, {home: true});
    };

    const handleReload =()=>{window.location.reload()};

    const handleLogout = () =>{
        localStorage.removeItem("up");
        sessionStorage.removeItem("content");
        sessionStorage.removeItem("handleComponent");
        handleExit();
        setHomeComponent({showDashBoard: false});
        handleSaveSession({showDashBoard: false}, content);
    };

    const handleFetchPrintType = async () => {
        try {
            const printData = await axios.get(`${BaseUrl}/print-type`);
            const { ptype, adjustDecimal, capacity, resolution, manualEntry } = printData.data;
            setDecimalSet(adjustDecimal);
            setIsToggle({ standard: ptype === 'standard', straight: ptype === 'straight' });

            // Which scales are enabled? Load each one's own decimal setting too
            const scales = await axios.get(`${BaseUrl}/scale`);
            const enabled = (scales.data ?? [])
                .filter(c => c.enabled)
                .map(c => c.scaleId)
                .sort();
            setEnabledScales(enabled.length ? enabled : ['GATE_1']);

            const sets = { GATE_1: adjustDecimal };
            const settings = { GATE_1: { capacity, resolution, manualEntry: !!manualEntry } };
            for (const id of enabled) {
                if (id === 'GATE_1') continue;
                try {
                    const p = await axios.get(`${BaseUrl}/print-type`, { params: { scaleId: id } });
                    sets[id] = p.data.adjustDecimal;
                    settings[id] = { capacity: p.data.capacity, resolution: p.data.resolution, manualEntry: !!p.data.manualEntry };
                } catch (err) {
                    console.error(err);
                    sets[id] = 0;
                    settings[id] = { capacity: '', resolution: '', manualEntry: false };
                }
            }
            setDecimalSets(sets);
            setScaleSettings(settings);
        } catch (error) {
            console.error("Error fetching print-type data", error);
        };
    };

    useEffect(() => {

      handleFetchPrintType();
      return () => stopWebSocket();
    }, []);

    // A fresh Local Scale connection still needs the operator to press
    // Connect. But if they already connected and the page refreshes, the
    // session is reattached quietly so refresh never cuts the scale.
    useEffect(() => {
      localScaleAgent.setAlert(showAlert);
      localScaleAgent.restoreSession();
    }, []);

    // Same-PC Local Scale weight fills Capture immediately, without waiting
    // for the server to broadcast it back over the WebSocket.
    useEffect(() => localScaleAgent.subscribe((agent) => {
      if (!agent.readingPaused && (agent.running || agent.connecting) && agent.last !== '') {
        const gate = agent.settings.gate;
        const value = agent.last === 'Overrange' ? 'Overload' : Number(agent.last);
        if (value === 'Overload' || !Number.isNaN(value)) {
          setWeights(prev => prev[gate] === value ? prev : { ...prev, [gate]: value });
        }
      }
    }), []);


  return (
    <div className='dash-wrap'>
       { showDashBoard && 

       <div className='dashboard'>
            <h3><FaDashcube color='#fff'/> Axpanel</h3>
            <hr/>
            <div className='dash-menu'>
                    <ul>
                            {["superadmin"].includes(user?.role) && <li onClick={()=>handleContents(8)}> <FaTable color='#fff'/> Create Database</li>}
                            <li onClick={()=>handleContents(1)}> <FaDatabase color='#fff'/>  Check DB Link</li>
                            {["superadmin", "admin", "operator"].includes(user?.role) && <li onClick={()=>handleContents(2)}> <FaWeight color='#fff'/> Scale Params</li>}
                            {["superadmin", "admin"].includes(user?.role) && <li onClick={()=>handleContents(3)}> <FaArrowUp color='#fff'/> Update Params</li>}
                            {["superadmin", "admin"].includes(user?.role) && <li onClick={()=>handleContents(4)}> <FaPrint color='#fff'/> Weigh Config</li>}
                            {hasRole(user, RULES.testConnection) && <li onClick={()=>handleContents(5)}> <FaLink color='#fff'/> Test Connection </li>}
                            {["superadmin", "admin", "operator"].includes(user?.role) && <li onClick={()=>handleContents(6)}> <FaCamera color='#fff'/> Capture Weight</li>}
                            {["superadmin", "admin", "operator"].includes(user?.role) && <li onClick={()=>handleContents(7)}> <FaCog color='#fff'/> Service Center</li>}
                            {["superadmin", "admin"].includes(user?.role) && <li onClick={()=>handleContents(9)}> <FaVideo color='#fff'/> Camera Settings</li>}
                            {["superadmin", "admin", "operator"].includes(user?.role) && <li onClick={()=>handleContents(10)}> <FaPlug color='#fff'/> Local Scale</li>}
                            {remainingDays > 0 && ["superadmin", "admin", "operator"].includes(user?.role) && <li className='trial-days'>Remaining Days: {remainingDays <= 0 ? "Expired" : remainingDays}</li>}
                    
                    </ul>
                    <Logo fs='1rem' imgWt='30rem' spanCol="#ffff" tcol="#ffff"/>
            </div>
            
        </div>}
        <div className='cd' style={{width: showDashBoard ? '80%' : "100%"}}>
            {content.home && 
            <div className='dash-title'>
                 <img src={cableImage} alt='cable'/>
                 <Logo fs="3rem" imgWt="10rem" spanCol="#ffff"/>
                
            </div>}

            {content.createTabs && 
            <RequireRole allowedRoles={["superadmin"]} showAlert={showAlert} setComp={setContent} comp='home'>
                <CreateTabs/>
            </RequireRole>
            }
            {content.linkDB && 
                <DataBaseConfig/>
            }

            {content.linkScale && 
                <RequireRole allowedRoles={["superadmin", "admin", "operator"]} showAlert={showAlert} setComp={setContent} comp='home'>
                    <ScaleConfig showAlert={showAlert} visibleScales={visibleScales}/>
                </RequireRole>
            }

            {content.updateScaleParams && 
                <RequireRole allowedRoles={["superadmin", "admin"]} showAlert={showAlert} setComp={setContent} comp='home'>
                    <UpdateScaleConfig showAlert={showAlert} showConfirmAlert={showConfirmAlert}/>
                 </RequireRole>
                
            }

             {content.printType && 
               <RequireRole allowedRoles={["superadmin", "admin"]} showAlert={showAlert} setComp={setContent} comp='home'>
                   <PrintType showAlert={showAlert} showConfirmAlert={showConfirmAlert}/>
                </RequireRole>
            }

            {content.test && 
                <RequireRole allowedRoles={RULES.testConnection} showAlert={showAlert} setComp={setContent} comp='home'>
                    <Test enabledScales={visibleScales}/>
                </RequireRole>
            }

             {content.capture && 
              <RequireRole allowedRoles={["superadmin", "admin", "operator"]} showAlert={showAlert} setComp={setContent} comp='home'>
                <Capture 
                    setShowDashBoard={setShowDashBoard} 
                    setShowExp={setShowExp} 
                    showAlert={showAlert} 
                    setDecimalSet={setDecimalSet}
                    decimalSet={decimalSet}
                    setIsToggle={setIsToggle}
                    isToggle={isToggle}    
                    weight={weight}
                    setWeight={setWeight}
                    showStop={showStop}
                    setShowStop={setShowStop}
                    showTare={showTare}
                    setShowTare={setShowTare}
                    wsRef={wsRef}
                    tareRef={tareRef}
                    readingRef={readingRef}
                    stopWebSocket={stopWebSocket}
                    startWebSocket={startWebSocket}
                    weights={weights}
                    decimalSets={decimalSets}
                    scaleSettings={scaleSettings}
                    user={user}
                    enabledScales={visibleScales}
                    multiScale={captureMultiScale}
                    ticketField={ticketField}
                    setTicketField={setTicketField}
                />
              </RequireRole>
            }

            {content.cameraSettings &&
              <RequireRole allowedRoles={["superadmin", "admin"]} showAlert={showAlert} setComp={setContent} comp='home'>
                <CameraSettings showAlert={showAlert}/>
              </RequireRole>
            }

            {content.serialAgent &&
              <RequireRole allowedRoles={["superadmin", "admin", "operator"]} showAlert={showAlert} setComp={setContent} comp='home'>
                <SerialAgent showAlert={showAlert} enabledScales={visibleScales}/>
              </RequireRole>
            }

            {content.service && 
                <RequireRole allowedRoles={["superadmin", "admin", "operator"]} showAlert={showAlert} setComp={setContent} comp='home'>
                    <Service 
                        showAlert={showAlert}
                        showConfirmAlert={showConfirmAlert}
                        user={user}
                        setIsToggle={setIsToggle}
                        isToggle={isToggle}   
                        multiScale={multiScale}

                    />
                </RequireRole>
                } 

            <div className='nav'>
                 <ul>
                    {showExp && <li onClick={handleDashToggle}>{showDashBoard ? <FiArrowLeft size={20} color='var(--brand-accent)'/> : <FiArrowRight size={20} color='var(--brand-accent)'/> }</li>}
                        {(!content.capture && ['superadmin', 'admin', 'operator'].includes(user?.role)) && 
                       
                        <Tooltip position='bottom' text='Capture Weight'>
                            <li onClick={()=>{
                                setContent({capture: true})
                                handleSaveSession(homeComponent, {capture: true})
                                }}><FaCamera size={20} color='gray'/>
                            </li>
                            </Tooltip>
                    }
                         <Tooltip position='bottom' text='Reload'><li onClick={handleReload}> <FaRedo size={20} color='gray' /></li></Tooltip>
                        <Tooltip position='bottom' text='Sign Out'><li onClick={handleLogout}><FiLogOut size={20} color='red'/></li></Tooltip>
                        <OperatorOnDuty user={user.username}/>
                 </ul>
            </div>

           {!content.home &&  <div className="exit-btn">
                <Exit icon={<FaTimes color='var(--brand-accent)'/>} handleClick={handleExit} />
            </div>}

        </div>
        
    </div>
  )
}

export default DashBoard;
