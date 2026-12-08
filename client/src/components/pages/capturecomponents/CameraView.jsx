import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FaTimes, FaVideo } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

// Pop-out window with the front and back weighbridge camera views.
// IP cameras stream through the backend; USB cameras play in the browser.

// One physical USB camera must only be opened once. If Front and Back point
// at the same camera, both panels share the single stream instead of each
// requesting it, which made the feed cycle black.
const sharedUsbStreams = new Map();

const acquireUsbStream = (deviceId) => {
    const key = deviceId || 'default';
    let entry = sharedUsbStreams.get(key);
    if (!entry) {
        const videoConstraints = {
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30, max: 30 },
        };
        if (deviceId) videoConstraints.deviceId = { exact: deviceId };
        entry = {
            refs: 0,
            promise: navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false })
                .catch((err) => {
                    if (!deviceId || (err.name !== 'OverconstrainedError' && err.name !== 'NotFoundError')) throw err;
                    delete videoConstraints.deviceId;
                    return navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
                }),
        };
        sharedUsbStreams.set(key, entry);
    }
    entry.refs += 1;
    return entry;
};

const releaseUsbStream = (deviceId, entry) => {
    const key = deviceId || 'default';
    entry.refs -= 1;
    if (entry.refs <= 0) {
        sharedUsbStreams.delete(key);
        entry.promise.then((stream) => stream.getTracks().forEach((track) => track.stop())).catch(() => {});
    }
};
const CameraPanel = ({ camera }) => {
    const videoRef = useRef(null);
    const [error, setError] = useState('');

    const slot = camera.slot;
    const label = slot === 'FRONT' ? 'Front' : 'Back';

    useEffect(() => {
        if (!camera.enabled || camera.type !== 'USB') return undefined;

        let stream = null;
        let cancelled = false;
        const deviceId = localStorage.getItem(`weighwiz-camera-${slot.toLowerCase()}-device`) || '';



        let entry = null;
        const start = async () => {
            try {
                entry = acquireUsbStream(deviceId);
                stream = await entry.promise;
                if (cancelled) return;
                const video = videoRef.current;
                if (video) {
                    video.srcObject = stream;
                    await video.play();
                }
                setError('');
            } catch (err) {
                console.error(err);
                if (!cancelled) setError('USB camera could not start. Check the camera, browser permission, and that no other app is using it.');
            }
        };

        start();
        return () => {
            cancelled = true;
            if (entry) releaseUsbStream(deviceId, entry);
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
