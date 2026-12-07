import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FaTimes, FaVideo } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

// Pop-out window with the front and back weighbridge camera views.
// IP cameras stream through the backend; USB cameras play in the browser.
const CameraPanel = ({ camera }) => {
    const videoRef = useRef(null);
    const [error, setError] = useState('');

    const slot = camera.slot;
    const label = slot === 'FRONT' ? 'Front' : 'Back';

    useEffect(() => {
        if (!camera.enabled || camera.type !== 'USB') return undefined;

        let stream = null;
        let cancelled = false;
        let retries = 0;
        let restartTimer = null;
        let watchdog = null;
        let lastTime = -1;
        let stalledChecks = 0;
        const deviceId = localStorage.getItem(`weighwiz-camera-${slot.toLowerCase()}-device`) || '';

        const stopStream = () => {
            if (stream) stream.getTracks().forEach((track) => track.stop());
            stream = null;
        };

        const scheduleRestart = (reason) => {
            if (cancelled || restartTimer) return;
            if (retries >= 3) {
                setError('USB camera stopped. Close this window, check the camera is not in use by another app, then open Camera View again.');
                return;
            }
            retries += 1;
            console.warn(`USB camera ${slot} restarting (${reason}), attempt ${retries}`);
            restartTimer = setTimeout(() => {
                restartTimer = null;
                stopStream();
                start();
            }, 600);
        };

        const start = async () => {
            try {
                const videoConstraints = {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30, max: 30 },
                };
                if (deviceId) videoConstraints.deviceId = { exact: deviceId };

                try {
                    stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
                } catch (err) {
                    // Saved camera may have been unplugged or changed; fall back to default.
                    if (!deviceId || (err.name !== 'OverconstrainedError' && err.name !== 'NotFoundError')) throw err;
                    delete videoConstraints.deviceId;
                    stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
                }

                if (cancelled) {
                    stopStream();
                    return;
                }

                stream.getVideoTracks().forEach((track) => {
                    track.onended = () => scheduleRestart('track ended');
                    track.onmute = () => scheduleRestart('track muted');
                });

                const video = videoRef.current;
                if (video) {
                    video.srcObject = stream;
                    video.onstalled = () => scheduleRestart('video stalled');
                    video.onended = () => scheduleRestart('video ended');
                    await video.play();
                }
                setError('');
            } catch (err) {
                console.error(err);
                if (!cancelled) {
                    if (retries < 3) scheduleRestart('start failed');
                    else setError('USB camera could not start. Check the camera, browser permission, and that no other app is using it.');
                }
            }
        };

        // Watchdog: if playback time stops advancing, the feed has gone black.
        watchdog = setInterval(() => {
            const video = videoRef.current;
            if (cancelled || !video || !stream) return;
            if (video.readyState >= 2 && !video.paused) {
                if (video.currentTime === lastTime) {
                    stalledChecks += 1;
                    if (stalledChecks >= 3) {
                        stalledChecks = 0;
                        scheduleRestart('feed frozen');
                    }
                } else {
                    stalledChecks = 0;
                    lastTime = video.currentTime;
                    retries = 0;
                }
            }
        }, 1000);

        start();
        return () => {
            cancelled = true;
            if (restartTimer) clearTimeout(restartTimer);
            if (watchdog) clearInterval(watchdog);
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
