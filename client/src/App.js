import './components/reuse/authAxios';
import React, { useCallback, useEffect, useRef, useState } from "react";
import Home from "./components/pages/Home";
import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import axios from "axios";
import { BaseUrl } from "./components/reuse/BaseUrl";
import Spinner from "./components/reuse/Spinner";
import Lsc from "./components/pages/LS/Lsc";
import { BRAND } from "./components/reuse/brand";


const App = () => {
    useEffect(() => { document.title = BRAND; if (BRAND === 'AveryWeigh') document.body.classList.add('brand-avery'); }, []);
// components
    const [homeComponent, setHomeComponent] = useState({
        showDashBoard: false,
    });
    const [licenseValid, setLicenseValid] = useState(false);
    const [licenseState, setLicenseState] = useState("");
    const [graceDays, setGraceDays] = useState(0);
    const [isTrial, setIsTrial] = useState("");
    const [remainingDays, setDaysRemaining] = useState("");
    const [content, setContent] = useState({
          home: true,
          login: false,
          createUser: false,
          createTabs: false,
          linkDB: false,
          linkScale: false,
          updateScaleParams: false,
          printType: false,
          test: false,
          capture: false,
          service: false,
          cameraSettings: false,
      });
    const [loading, setLoading] = useState(true);
    
    const [confirmAlert, setConfirmAlert] = useState({
      message: "",
      type: "",
      visible: false,
      onConfirm: null,
    });

      const [ticketField, setTicketField] = useState({
        tid: "", client: "", address: "", product: "", batchNo: "", remark: "",
        carrier: "", operator: "", dest: "", tel: "", vehicleNo: "", unit: "Kg"
      });

    const lastAlertRef = useRef({ message: "", type: "", at: 0 });
    const showAlert = useCallback((message, type)=>{
                // Never stack the same popup repeatedly (mount/refresh loops
                // used to fire it six or seven times). One showing is enough.
                const now = Date.now();
                const last = lastAlertRef.current;
                if (last.message === message && last.type === type && now - last.at < 8000) return;
                lastAlertRef.current = { message, type, at: now };
                setAlert({
                message,
                type,
                visible: true,
                });

    }, []);

    const [alert, setAlert] = useState({
            message: "",
            type: "",
            visible: false,
    });

    const showConfirmAlert = useCallback((message, type, onConfirm) => {
  setConfirmAlert({
    message,
    type,
    visible: true,
    onConfirm,
  });
}, []);

const closeConfirmAlert = useCallback(() => {
  setConfirmAlert({
    message: "",
    type: "",
    visible: false,
    onConfirm: null,
  });
}, []);



    const checkLicense = useCallback(async () => {
        try {
        const response = await axios.get(`${BaseUrl}/l/status`);
        setLicenseValid(response.data.valid);
        setLicenseState(response.data.state || "");
        setGraceDays(response.data.graceDaysRemaining || 0);
        setIsTrial(response.data.trial);
        setDaysRemaining(response.data.daysRemaining);
        setLoading(false);
        } catch (err) {
            setLicenseValid(false);
             setIsTrial(false);
             setDaysRemaining(0);
              console.error("Unable to fetch lx status", err);
              setLoading(false);
        };
  }, []);
    const closeAlert = ()=>{
            setAlert(prev=>({
            ...prev,
            visible: false,
            }))
    };

    const handleSaveSession = (comp, cont) =>{
                sessionStorage.setItem("homeComponent", JSON.stringify(comp));
                sessionStorage.setItem("content", JSON.stringify(cont));
    };
  
      useEffect(() => {

        // Load from sessionStorage on mount
        const savedComponent = sessionStorage.getItem("homeComponent");
        const savedContent = sessionStorage.getItem("content");

        if (savedComponent) setHomeComponent(JSON.parse(savedComponent));
        if (savedContent) setContent(JSON.parse(savedContent));
        checkLicense();

    }, [checkLicense]);


  return (
  <Router>
    {loading ? (
      <Spinner message="Loading ..." />
    ) : licenseValid ? (
      <>
      {(licenseState === "GRACE" || licenseState === "FINISH_ONLY") && (
        <div className="license-banner">
          {licenseState === "GRACE"
            ? `Licence expired. ${graceDays} day(s) of grace left. Please renew.`
            : "Licence expired. You can finish open tickets but cannot create new ones. Please renew."}
        </div>
      )}
      <Routes>
        <Route
          path="/"
          element={
            <Home
              homeComponent={homeComponent}
              setHomeComponent={setHomeComponent}
              content={content}
              setContent={setContent}
              handleSaveSession={handleSaveSession}
              showAlert={showAlert}
              alert={alert}
              closeAlert={closeAlert}
              showConfirmAlert={showConfirmAlert}
              closeConfirmAlert={closeConfirmAlert}
              confirmAlert={confirmAlert}
              isTrial={isTrial}
              remainingDays={remainingDays}
              ticketField={ticketField}
              setTicketField={setTicketField}
            />
          }
        />
      </Routes>
      </>
    ) : (
      <Lsc
        onActivated={checkLicense}
        showAlert={showAlert}
        alert={alert}
        closeAlert={closeAlert}
        isTrial={isTrial}
        remainingDays={remainingDays}
        showConfirmAlert={showConfirmAlert}
        closeConfirmAlert={closeConfirmAlert}
        confirmAlert={confirmAlert}
      />
    )}
  </Router>
);


};

export default App;



