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
        let reopened = false;
        const deviceId = localStorage.getItem(`weighwiz-camera-${slot.toLowerCase()}-device`) || '';

        const stopStream = () => {
            if (stream) stream.getTracks().forEach((track) => track.stop());
            stream = null;
        };

        const start = async () => {
            try {
                setStatus('Opening camera...');
                const videoConstraints = deviceId ? { deviceId: { exact: deviceId } } : true;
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
                    track.onmute = () => { if (!cancelled) setStatus('Camera stopped sending video (muted).'); };
                    track.onunmute = () => { if (!cancelled) setStatus(`Live: ${track.label}`); };
                    track.onended = () => {
                        if (cancelled) return;
                        setStatus('Camera ended. Reopening once...');
                        if (!reopened) {
                            reopened = true;
                            reopenTimer = setTimeout(() => { stopStream(); start(); }, 1000);
                        }
                    };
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
                        src={`${BaseUrl}/camera/${slot}/stream?token=${encodeURIComponent(token)}`}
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
                    <h3><FaVideo /> Weighbridge Camera</h3>
                    <button type='button' onClick={onClose} aria-label='Close camera view'><FaTimes /></button>
                </div>

                {!config && !error && <p className='camera-empty'>Loading cameras...</p>}
                {error && <p className='camera-error'>{error}</p>}
                {config && !config.featureEnabled && (
                    <p className='camera-empty'>Camera is a paid feature and is not on this licence.</p>
                )}
                {config && config.featureEnabled && (
                    <div className='camera-grid'>
                        {(config.cameras || []).map((camera) => (
                            <CameraPanel key={camera.slot} camera={camera} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default CameraView;
