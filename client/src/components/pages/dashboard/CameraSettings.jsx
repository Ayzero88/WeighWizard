import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { FaVideo } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

// Superadmin only. The paid CAMERA feature itself comes from the licence,
// like the extra scales; this page only configures front and back cameras.
const CameraSettings = ({ showAlert }) => {
    const [featureEnabled, setFeatureEnabled] = useState(false);
    const [cameras, setCameras] = useState({
        FRONT: { slot: 'FRONT', type: 'IP', enabled: false, hasStreamUrl: false, streamUrl: '', deviceId: '' },
        BACK: { slot: 'BACK', type: 'IP', enabled: false, hasStreamUrl: false, streamUrl: '', deviceId: '' },
    });
    const [usbDevices, setUsbDevices] = useState({ FRONT: [], BACK: [] });
    const [saving, setSaving] = useState('');

    useEffect(() => {
        axios.get(`${BaseUrl}/camera/config`)
            .then((res) => {
                setFeatureEnabled(!!res.data.featureEnabled);
                setCameras((prev) => {
                    const next = { ...prev };
                    (res.data.cameras || []).forEach((camera) => {
                        next[camera.slot] = {
                            ...next[camera.slot],
                            ...camera,
                            streamUrl: '',
                            deviceId: localStorage.getItem(`weighwiz-camera-${camera.slot.toLowerCase()}-device`) || '',
                        };
                    });
                    return next;
                });
            })
            .catch((err) => {
                console.error(err);
                showAlert('Camera settings could not load.', 'error');
            });
    }, [showAlert]);

    useEffect(() => { loadUsbDevices('FRONT'); loadUsbDevices('BACK'); }, []);

    const update = (slot, field, value) => {
        setCameras((prev) => ({ ...prev, [slot]: { ...prev[slot], [field]: value } }));
    };

    const loadUsbDevices = async (slot) => {
        try {
            // List first. Permission is already granted for this site, so
            // names show without opening the camera. Opening it here first
            // failed when the camera was busy and blocked the whole list.
            let devices = await navigator.mediaDevices.enumerateDevices();
            let videoDevices = devices.filter((device) => device.kind === 'videoinput');
            if (!videoDevices.some((device) => device.label)) {
                const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
                stream.getTracks().forEach((track) => track.stop());
                devices = await navigator.mediaDevices.enumerateDevices();
                videoDevices = devices.filter((device) => device.kind === 'videoinput');
            }
            setUsbDevices((prev) => ({ ...prev, [slot]: videoDevices }));
            if (!videoDevices.length) showAlert('No USB camera found on this PC.', 'error');
        } catch (err) {
            console.error(err);
            showAlert(`USB cameras could not be listed (${err.name}). Check the camera and browser permission.`, 'error');
        }
    };

    const save = async (slot) => {
        const camera = cameras[slot];
        if (!camera.enabled && (camera.deviceId || camera.streamUrl || camera.hasStreamUrl)) {
            showAlert('Tick Enabled first, or this camera will not show on Capture.', 'error');
            return;
        }
        try {
            setSaving(slot);
            const res = await axios.put(`${BaseUrl}/camera/config/${slot}`, {
                type: camera.type,
                enabled: camera.enabled,
                streamUrl: camera.streamUrl,
            });
            if (camera.type === 'USB') {
                localStorage.setItem(`weighwiz-camera-${slot.toLowerCase()}-device`, camera.deviceId || '');
            }
            setCameras((prev) => ({
                ...prev,
                [slot]: { ...prev[slot], ...res.data, streamUrl: '' },
            }));
            showAlert(`${slot === 'FRONT' ? 'Front' : 'Back'} camera saved.`, 'success');
        } catch (err) {
            console.error(err);
            showAlert(err.response?.data?.message || 'Camera could not be saved.', 'error');
        } finally {
            setSaving('');
        }
    };

    return (
        <div className='camera-settings'>
            <h3><FaVideo /> Camera Settings</h3>

            {!featureEnabled && (
                <p className='camera-locked'>
                    Camera is a paid feature and is not on this licence.
                    Activate a licence carrying CAMERA to enable it.
                </p>
            )}

            {['FRONT', 'BACK'].map((slot) => {
                const camera = cameras[slot];
                return (
                    <div className='camera-setting-card' key={slot}>
                        <h4>{slot === 'FRONT' ? 'Front Camera' : 'Back Camera'}</h4>

                        <label>
                            <input
                                type='checkbox'
                                checked={camera.enabled}
                                disabled={!featureEnabled}
                                onChange={(e) => update(slot, 'enabled', e.target.checked)}
                            />
                            Enabled
                        </label>

                        <label>
                            Camera type
                            <select
                                value={camera.type}
                                disabled={!featureEnabled}
                                onChange={(e) => update(slot, 'type', e.target.value)}
                            >
                                <option value='IP'>Outdoor IP camera</option>
                                <option value='USB'>USB camera</option>
                            </select>
                        </label>

                        {camera.type === 'IP' && (
                            <label>
                                Stream address
                                <input
                                    type='password'
                                    value={camera.streamUrl}
                                    disabled={!featureEnabled}
                                    placeholder={camera.hasStreamUrl ? 'Saved. Type a new address to replace it.' : 'rtsp://user:password@192.168.1.50:554/stream'}
                                    onChange={(e) => update(slot, 'streamUrl', e.target.value)}
                                />
                            </label>
                        )}

                        {camera.type === 'USB' && (
                            <>
                                <button type='button' disabled={!featureEnabled} onClick={() => loadUsbDevices(slot)}>
                                    Find USB cameras
                                </button>
                                <label>
                                    USB camera on this PC
                                    <select
                                        value={camera.deviceId}
                                        disabled={!featureEnabled}
                                        onChange={(e) => update(slot, 'deviceId', e.target.value)}
                                    >
                                        <option value=''>Default camera</option>
                                        {usbDevices[slot].map((device, index) => (
                                            <option key={device.deviceId} value={device.deviceId}>
                                                {device.label || `USB camera ${index + 1}`}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            </>
                        )}

                        <button
                            type='button'
                            disabled={!featureEnabled || saving === slot}
                            onClick={() => save(slot)}
                        >
                            {saving === slot ? 'Saving...' : 'Save'}
                        </button>
                    </div>
                );
            })}
        </div>
    );
};

export default CameraSettings;
