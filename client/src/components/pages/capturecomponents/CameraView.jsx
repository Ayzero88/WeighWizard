import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FaTimes, FaVideo } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

// Pop-out window with the front and back weighbridge camera views.
// IP cameras stream through the backend; USB cameras play in the browser.

const CameraPanel = ({ camera }) => {
    const videoRef = useRef(null);
    const [error, setError] = useState('');
    const [status, setStatus] = useState('');

    const slot = camera.slot;
    const label = slot === 'FRONT' ? 'Front' : 'Back';

    useEffect(() => {
        if (!camera.enabled || camera.type !== 'USB') return undefined;

        let stream = null;
        let cancelled = false;
        let reopenTimer = null;
        let muteTimer = null;
        const gate = camera.gate || 'GATE_1';
        const deviceId = localStorage.getItem(`weighwiz-camera-${gate.toLowerCase()}-${slot.toLowerCase()}-device`) || (gate === 'GATE_1' ? localStorage.getItem(`weighwiz-camera-${slot.toLowerCase()}-device`) : '') || '';

        const stopStream = () => {
            if (stream) stream.getTracks().forEach((track) => track.stop());
            stream = null;
        };

        const start = async () => {
            try {
                setStatus('Opening camera...');
                // Light feed, like the Windows Camera app preview. A plain
                // request lets Chrome pick a heavy mode this camera drops.
                const videoConstraints = {
                    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
                    width: { ideal: 640 },
                    height: { ideal: 480 },
                    frameRate: { ideal: 15, max: 30 }
                };
                stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
                if (cancelled) { stopStream(); return; }
                const track = stream.getVideoTracks()[0];
                const video = videoRef.current;
                if (video) {
                    video.srcObject = stream;
                    try { await video.play(); } catch (playErr) { console.error(playErr); }
                }
                setError('');
                setStatus(`Live: ${track ? track.label : 'camera'}`);
                if (track) {
                    const reopen = (why) => {
                        if (cancelled || reopenTimer) return;
                        setStatus(`${why} Reopening...`);
                        reopenTimer = setTimeout(() => { reopenTimer = null; stopStream(); start(); }, 2000);
                    };
                    track.onmute = () => {
                        if (cancelled) return;
                        setStatus('Camera stopped sending video (muted).');
                    };
                    track.onunmute = () => {
                        if (muteTimer) clearTimeout(muteTimer);
                        if (!cancelled) setStatus(`Live: ${track.label}`);
                    };
                    track.onended = () => reopen('Camera ended.');
                }
            } catch (err) {
                console.error(err);
                if (!cancelled) {
                    setStatus('');
                    setError(`USB camera could not start (${err.name}). Check the camera, browser permission, and that no other app is using it.`);
                }
            }
        };

        start();
        return () => {
            cancelled = true;
            if (reopenTimer) clearTimeout(reopenTimer);
            if (muteTimer) clearTimeout(muteTimer);
            stopStream();
        };
    }, [camera.enabled, camera.type, slot]);

    const token = localStorage.getItem('wt') || '';

    return (
        <div className='camera-panel'>
            <h4><FaVideo /> {label}</h4>
            {!camera.enabled && <p className='camera-empty'>This camera is turned off.</p>}
            {camera.enabled && camera.type === 'IP' && (
                camera.hasStreamUrl
                    ? <img
                        alt={`${label} weighbridge camera`}
                        src={`${BaseUrl}/camera/${camera.gate || 'GATE_1'}/${slot}/stream?token=${encodeURIComponent(token)}`}
                        onError={() => setError('IP camera feed could not load. Check the camera address and ffmpeg on the server PC.')}
                      />
                    : <p className='camera-empty'>No IP camera address saved yet.</p>
            )}
            {camera.enabled && camera.type === 'USB' && (
                <video ref={videoRef} autoPlay muted playsInline />
            )}
            {status && <p className='camera-empty'>{status}</p>}
            {error && <p className='camera-error'>{error}</p>}
        </div>
    );
};

const CameraView = ({ onClose }) => {
    const gate = localStorage.getItem('activeGate') || 'GATE_1';
    const [config, setConfig] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => {
        let cancelled = false;
        axios.get(`${BaseUrl}/camera/config`)
            .then((res) => { if (!cancelled) setConfig(res.data); })
            .catch((err) => {
                console.error(err);
                if (!cancelled) setError('Camera settings could not load.');
            });
        return () => { cancelled = true; };
    }, []);

    return (
        <div className='camera-overlay' role='dialog' aria-label='Weighbridge camera view'>
            <div className='camera-window'>
                <div className='camera-window-head'>
                    <h3><FaVideo /> {gate.replace('_', ' ')} Camera</h3>
                    <button type='button' onClick={onClose} aria-label='Close camera view'><FaTimes /></button>
                </div>

                {!config && !error && <p className='camera-empty'>Loading cameras...</p>}
                {error && <p className='camera-error'>{error}</p>}
                {config && !config.featureEnabled && (
                    <p className='camera-empty'>Camera is a paid feature and is not on this licence.</p>
                )}
                {config && config.featureEnabled && (() => {
                    const gateCameras = (config.cameras || []).filter((camera) => (camera.gate || 'GATE_1') === gate);
                    const enabledCameras = gateCameras.filter((camera) => camera.enabled);
                    if (!enabledCameras.length) {
                        return <p className='camera-empty'>No camera is turned on for {gate.replace('_', ' ')}. In Camera Settings, tick Enabled on the Front or Back camera for this gate and press Save on that card.</p>;
                    }
                    return (
                        <div className='camera-grid'>
                            {enabledCameras.map((camera) => (
                                <CameraPanel key={`${camera.gate}_${camera.slot}`} camera={camera} />
                            ))}
                        </div>
                    );
                })()}
            </div>
        </div>
    );
};

export default CameraView;
