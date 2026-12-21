const { app, BrowserWindow, ipcMain, screen, session } = require("electron");
const { spawn, exec } = require("child_process");
const path = require("path");
const http = require("http");
const net = require("net");
const fs = require("fs");
const crypto = require("crypto");
const { execFile } = require("child_process");
// TEST ONLY: turns off GPU acceleration. It must run before the app is ready.
// If the first-run crash disappears with this line, the cause is the graphics driver.
// app.disableHardwareAcceleration();

// ---------- Brand ----------
// One codebase, two brands: WeighWiz (own product) and AveryWeigh (Avery
// Nigeria Limited edition). The installer productName decides: the rebuild
// file passes -Brand AveryWeigh, which sets productName/appId for that build.
// Default stays WeighWiz, exactly as before.
// app.getName() returns the package name (weighwiz) in both builds, so
// detect the brand from the installed executable path instead: the
// AveryWeigh installer puts the app in an AveryWeigh folder with an
// AveryWeigh.exe. Verified by user screenshot 2026-12-21.
const BRAND = /avery/i.test([app.getName(), process.execPath, process.argv[0], process.resourcesPath].join(" "))
  ? "AveryWeigh" : "WeighWiz";
if (BRAND === "AveryWeigh") {
  // Own data folder, so both brands can be installed on one PC without
  // sharing database, settings or licence. Must run before any userData read.
  try { app.setPath("userData", path.join(app.getPath("appData"), "AveryWeigh")); } catch {}
}

// ---------- State ----------
let mainWindow = null;
let setupWindow = null;
let splashWindow = null;
const setSplashProgress = (pct, text) => {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashWindow.webContents.executeJavaScript(
    `document.getElementById('bar').style.width='${pct}%';` +
    `document.getElementById('status').textContent=${JSON.stringify(text)};`
  ).catch(() => {});
};

let backendProcess = null;
let logStream = null;
let isBackendStarting = false;
let backendReady = false;
let windowCreationInProgress = false;
let startupRunning = false;
let isRestarting = false;
let config = null;

// ---------- Constants ----------
const BACKEND_PORT = 8080; // port the backend listens on in server mode
const READY_RETRY_MS = 1000;
const READY_TIMEOUT_MS = 180000; // first offline start creates DB + boots backend; give it time // server mode: time allowed for the backend to boot
const CLIENT_TIMEOUT_MS = 15000; // client mode: time allowed to reach the server
const DEFAULT_CONFIG = { mode: "client", serverHost: "", serverPort: 8080 };
const HOST_REGEX = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

let backendUrl = `http://localhost:${BACKEND_PORT}`;
const healthUrl = () => `${backendUrl}/health`;

// Web Serial needs a secure context. Client mode loads http://<server-ip>:8080,
// which Chromium treats as insecure, so navigator.serial disappears. Mark the
// saved server origin secure for this app only, before the app is ready.
try {
  const earlyConfig = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "weighwiz-config.json"), "utf8"));
  if (earlyConfig && earlyConfig.mode === "client" && earlyConfig.serverHost) {
    app.commandLine.appendSwitch("unsafely-treat-insecure-origin-as-secure",
      `http://${earlyConfig.serverHost}:${earlyConfig.serverPort || 8080}`);
  }
} catch {}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

const isPackaged = app.isPackaged;
const isDev = !isPackaged;
const averyIcon = fs.existsSync(path.join(__dirname, "assets", "averyweigh.ico"))
  ? path.join(__dirname, "assets", "averyweigh.ico")
  : path.join(__dirname, "assets", "averyweigh.png");
const iconPath = (BRAND === "AveryWeigh" && fs.existsSync(averyIcon))
  ? averyIcon
  : isPackaged
    ? path.join(process.resourcesPath, "icon.ico")
    : path.join(__dirname, "icon.ico");
const dllPath = isPackaged
  ? path.join(process.resourcesPath, "jsc_dll")
  : path.join(__dirname, "jsc_dll");
const logFilePath = path.join(app.getPath("userData"), "weighwiz.log");
const configPath = path.join(app.getPath("userData"), "weighwiz-config.json");

const javaBinary = process.platform === "win32" ? "java.exe" : "java";
const jarPath = isPackaged
  ? path.join(process.resourcesPath, "backend.jar")
  : path.join(__dirname, "server-java", "weighwiz-backend", "target", "weighwiz-backend-0.0.1-SNAPSHOT.jar");
const javaPath = isPackaged
  ? path.join(process.resourcesPath, "jre", "bin", javaBinary)
  : path.join(__dirname, "jre", "bin", javaBinary);

// ---------- Bundled PostgreSQL (one-package installer) ----------
const PG_PORT = 5433; // own port, never clashes with a Postgres already on the PC
const pgBin = isPackaged
  ? path.join(process.resourcesPath, "pgsql", "bin")
  : path.join(__dirname, "pgsql", "bin");
const pgData = path.join(app.getPath("userData"), "pgdata");
const secretsPath = path.join(app.getPath("userData"), "secrets.json");
const exe = (name) => path.join(pgBin, process.platform === "win32" ? `${name}.exe` : name);

const loadSecrets = () => {
  try {
    const saved = JSON.parse(fs.readFileSync(secretsPath, "utf8"));
    if (saved.dbPassword && saved.jwtSecret) return saved;
  } catch {}
  const fresh = {
    dbPassword: crypto.randomBytes(24).toString("hex"),
    jwtSecret: crypto.randomBytes(48).toString("hex"),
  };
  fs.writeFileSync(secretsPath, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  return fresh;
};

// Resolve on process exit, not pipe close: Postgres children inherit the
// stdout pipe on Windows and can hold it open after initdb/pg_ctl exits.
const runPg = (name, args, env = {}) =>
  new Promise((resolve) => {
    const child = spawn(exe(name), args, { env: { ...process.env, ...env } });
    let out = "";
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 120000);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", (err) => { clearTimeout(timer); resolve({ ok: false, out: err.message }); });
    child.on("exit", (code) => { clearTimeout(timer); resolve({ ok: code === 0, out: out.trim() }); });
  });

const ensurePostgres = async () => {
  if (!fs.existsSync(exe("initdb"))) {
    log("ERROR", "Bundled PostgreSQL missing:", pgBin);
    return false;
  }
  const secrets = loadSecrets();

  if (!fs.existsSync(path.join(pgData, "PG_VERSION"))) {
    log("INFO", `First run: creating the ${BRAND} database cluster`);
    setSplashProgress(20, "First start: creating your database...");
    const pwFile = path.join(app.getPath("userData"), ".pgpw");
    fs.writeFileSync(pwFile, secrets.dbPassword, { mode: 0o600 });
    const init = await runPg("initdb", [
      "-D", pgData, "-U", "weighwiz", "--auth=scram-sha-256",
      `--pwfile=${pwFile}`, "-E", "UTF8",
    ]);
    try { fs.unlinkSync(pwFile); } catch {}
    if (!init.ok) { log("ERROR", "initdb failed:", init.out); return false; }
  }

  setSplashProgress(40, "Starting database...");
  const pgReady = async () =>
    (await runPg("pg_isready", ["-h", "127.0.0.1", "-p", String(PG_PORT)])).ok;
  if (!(await pgReady())) {
    const started = await runPg("pg_ctl", [
      "-D", pgData, "-o", `-p ${PG_PORT} -h 127.0.0.1`,
      "-l", path.join(app.getPath("userData"), "postgres.log"), "-w", "start",
    ]);
    // A server left running from an earlier launch holds postgres.log, so
    // pg_ctl fails with Permission denied. That is fine if it answers.
    if (!started.ok && !(await pgReady())) {
      log("ERROR", "PostgreSQL failed to start:", started.out);
      return false;
    }
  }

  // Create the database if this is the first start; "already exists" is fine.
  await runPg("createdb", ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "weighwiz", "weighwiz"],
    { PGPASSWORD: secrets.dbPassword });
  log("INFO", `Bundled PostgreSQL ready on port ${PG_PORT}`);
  setSplashProgress(55, `Database ready. Starting ${BRAND}...`);
  return true;
};

const stopPostgres = () => {
  if (fs.existsSync(path.join(pgData, "PG_VERSION"))) {
    execFile(exe("pg_ctl"), ["-D", pgData, "-m", "fast", "-w", "stop"], () => {});
  }
};

const backendEnv = () => {
  const secrets = loadSecrets();
  return {
    ...process.env,
    SERVER_PORT: String(BACKEND_PORT),
    SPRING_DATASOURCE_URL: `jdbc:postgresql://127.0.0.1:${PG_PORT}/weighwiz`,
    SPRING_DATASOURCE_USERNAME: "weighwiz",
    SPRING_DATASOURCE_PASSWORD: secrets.dbPassword,
    APP_JWT_SECRET: secrets.jwtSecret,
    WEIGHWIZ_PG_DUMP_PATH: exe("pg_dump"),
    WEIGHWIZ_PG_RESTORE_PATH: exe("pg_restore"),
    BACKUP_FOLDER: path.join(app.getPath("userData"), "backups"),
  };
};

// ---------- Logging ----------
const log = (level, ...messages) => {
  const timestamp = new Date().toISOString();
  const msg = messages
    .map((message) => (typeof message === "object" ? JSON.stringify(message, null, 2) : message))
    .join(" ");
  const line = `[${timestamp}] [${level}] ${msg}\n`;

  if (isDev) {
    if (level === "ERROR" || level === "WARN") console.error(line.trim());
    else console.log(line.trim());
  }

  if (logStream) logStream.write(line);
};

const initializeLogging = () => {
  try {
    logStream = fs.createWriteStream(logFilePath, { flags: "a" });
    log("INFO", `App started - Log file: ${logFilePath}`);
  } catch (err) {
    console.error("Failed to open log file:", err);
  }
};

// ---------- Settings file (server or client mode, server address) ----------
const normalizeConfig = (incoming = {}) => ({
  mode: incoming.mode === "server" ? "server" : "client",
  serverHost: String(incoming.serverHost || "").trim(),
  serverPort: Number(incoming.serverPort) || 8080,
});

const validateConfig = (cfg) => {
  if (cfg.mode === "server") return null;
  if (!HOST_REGEX.test(cfg.serverHost)) {
    return "Enter the server's IP address or computer name, for example 192.168.1.50";
  }
  if (!Number.isInteger(cfg.serverPort) || cfg.serverPort < 1 || cfg.serverPort > 65535) {
    return "The port must be a number from 1 to 65535";
  }
  return null;
};

const loadConfig = () => {
  try {
    const cfg = normalizeConfig(JSON.parse(fs.readFileSync(configPath, "utf8")));
    return validateConfig(cfg) ? null : cfg;
  } catch {
    return null; // no file yet, or unreadable: ask the user
  }
};

const saveConfig = (cfg) => fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));

// ---------- Windows ----------
const closeSplash = () => {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
  splashWindow = null;
};

const createSplash = () => {
  if (splashWindow && !splashWindow.isDestroyed()) return;

  splashWindow = new BrowserWindow({
    width: 600,
    height: 420,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    transparent: false,
    backgroundColor: "#ffffff",
    center: true,
    show: false,
  });

  splashWindow.loadFile(path.join(__dirname, "assets", "splash.html"), { query: { brand: BRAND } });
  splashWindow.once("ready-to-show", () => splashWindow?.show());
};

const showSetup = (message = "") => {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.focus();
    return;
  }

  setupWindow = new BrowserWindow({
    width: 520,
    height: 560,
    resizable: false,
    maximizable: false,
    autoHideMenuBar: true,
    title: `${BRAND} Setup`,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  setupWindow.loadFile(path.join(__dirname, "assets", "setup.html"), { query: { message, brand: BRAND } });
  setupWindow.on("closed", () => {
    setupWindow = null;
  });

  closeSplash(); // the setup window is open first, so the app never has zero windows
};

const showStartupError = (message) => {
  const html = `<body style="font-family:sans-serif;padding:2rem;background:#fff;color:#c00;"><h2>Startup Error</h2><p>${message}</p></body>`;
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

  if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.loadURL(url); }
  else { createSplash(); splashWindow?.show(); splashWindow?.loadURL(url); }
};

const createWindow = () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    return;
  }

  if (windowCreationInProgress) {
    log("INFO", "Main window creation already in progress; skipping duplicate create.");
    return;
  }

  windowCreationInProgress = true;

  const workArea = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.min(1950, workArea.width),
    height: Math.min(1300, workArea.height),
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    resizable: false,
    maximizable: false,
    fullscreen: false,
    show: false,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  // Allow Web Serial (Local Scale); auto-pick the COM port chosen in the
  // Local Scale dropdown (sent via serial:choose before requestPort),
  // falling back to the first port offered.
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === "serial" || permission === "bluetooth");
  session.defaultSession.setDevicePermissionHandler((details) => details.deviceType === "serial" || details.deviceType === "bluetooth");
  mainWindow.webContents.session.on("select-serial-port", (event, portList, _wc, callback) => {
    event.preventDefault();
    const wanted = String(chosenComPort || "").toUpperCase();
    const match = wanted && (portList || []).find((port) =>
      String(port.displayName || "").toUpperCase().includes(wanted) ||
      String(port.portId || "").toUpperCase().includes(wanted) ||
      String(port.portName || "").toUpperCase() === wanted);
    callback(match ? match.portId : (portList && portList.length ? portList[0].portId : ""));
  });

  mainWindow
    .loadURL(`${backendUrl}/`)
    .then(() => log("INFO", "Frontend loaded successfully from", backendUrl))
    .catch((err) => {
      log("ERROR", "Frontend load failed:", err.message);
      closeSplash();
      const html = `<body style="font-family:sans-serif;padding:40px;background:#111;color:#f44;"><h1>Failed to load application</h1><p>The server may not be running or reachable.<br>Error: ${err.message}</p></body>`;
      mainWindow?.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    });

  mainWindow.once("ready-to-show", () => {
    closeSplash();
    mainWindow.show();
  });

  mainWindow.webContents.once("did-finish-load", () => {
    windowCreationInProgress = false;
  });

  mainWindow.webContents.once("did-fail-load", () => {
    windowCreationInProgress = false;
  });

  // Ctrl+Shift+S reopens the setup window (change the server address or mode)
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.control && input.shift && input.key.toLowerCase() === "s") {
      event.preventDefault();
      showSetup();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    windowCreationInProgress = false;
  });

  mainWindow.on("close", () => log("INFO", "Main window is closing"));

mainWindow.webContents.on("render-process-gone", (_event, details) => {
  log("ERROR", "Page process gone:", details.reason, "exit code", details.exitCode);
});

mainWindow.webContents.on("did-fail-load", (_event, code, description, url) => {
  log("ERROR", "Page load failed:", code, description, url);
});
};

// ---------- Talking to the backend ----------
const probeBackend = (timeoutMs = 2000) =>
  new Promise((resolve) => {
    try {
      const req = http.get(healthUrl(), (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 400);
      });

      req.setTimeout(timeoutMs, () => req.destroy(new Error("Health check timeout")));
      req.on("error", () => resolve(false));
    } catch {
      resolve(false);
    }
  });

const waitForServer = async (timeoutMs, shouldAbort = () => false) => {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (shouldAbort()) return false;
    if (await probeBackend()) return true;
    await new Promise((resolve) => setTimeout(resolve, READY_RETRY_MS));
  }

  return false;
};

// ---------- Server mode: this PC runs the backend ----------
// Only a process LISTENING on the port is cleared. Browsers connected to the port are left alone.
const killStalePort = () =>
  new Promise((resolve) => {
    if (process.platform !== "win32") return resolve();

    exec("netstat -ano", (err, stdout) => {
      if (err || !stdout) return resolve();

      const pids = new Set();
      stdout.split(/\r?\n/).forEach((line) => {
        const parts = line.trim().split(/\s+/);
        // Columns: Proto, Local address, Foreign address, State, PID
        if (
          parts.length >= 5 &&
          parts[3] === "LISTENING" &&
          parts[1].endsWith(`:${BACKEND_PORT}`) &&
          parts[4] !== "0"
        ) {
          pids.add(parts[4]);
        }
      });

      if (pids.size === 0) return resolve();

      log("WARN", `Clearing stale process(es) listening on port ${BACKEND_PORT}:`, [...pids].join(", "));
      pids.forEach((pid) => exec(`taskkill /PID ${pid} /F`));
      setTimeout(resolve, 1000);
    });
  });

const startBackend = () => {
  if (backendReady || isBackendStarting) return true;

  log("INFO", "Starting backend with Java:", javaPath);
  log("INFO", "JAR path:", jarPath);

  if (!fs.existsSync(javaPath)) {
    log("ERROR", "Java runtime missing:", javaPath);
    showStartupError("Java runtime missing");
    return false;
  }

  if (!fs.existsSync(jarPath)) {
    log("ERROR", "Backend JAR missing:", jarPath);
    showStartupError("Backend JAR missing");
    return false;
  }

  log("INFO", "Using jSerialComm DLL path:", dllPath);
  isBackendStarting = true;

  const child = spawn(
    javaPath,
    ["--enable-native-access=ALL-UNNAMED", `-DjSerialComm.library.path=${dllPath}`, "-jar", jarPath],
    { env: backendEnv() }
  );
  backendProcess = child;

  child.stdout.on("data", (data) => log("BACKEND", data.toString().trim()));
  child.stderr.on("data", (data) => log("BACKEND-ERROR", data.toString().trim()));

  child.on("error", (err) => {
    if (backendProcess === child) {
      backendProcess = null;
      isBackendStarting = false;
      backendReady = false;
    }
    log("ERROR", "Spawn failed:", err.message || err);
    showStartupError(`Failed to start backend<br>${err.message}`);
  });

  child.on("exit", (code, signal) => {
    if (backendProcess === child) {
      backendProcess = null;
      isBackendStarting = false;
      backendReady = false;
    }
    log("INFO", `Backend exited with code ${code} signal ${signal}`);

    if (!child.stoppedOnPurpose && code !== 0) showStartupError("Backend crashed");
  });

  return true;
};

const stopBackend = () => {
  if (!backendProcess) return;

  log("INFO", "Stopping backend process...");
  backendProcess.stoppedOnPurpose = true;
  const pid = backendProcess.pid;

  if (process.platform === "win32") exec(`taskkill /PID ${pid} /T /F`);
  else backendProcess.kill("SIGKILL");

  backendProcess = null;
  backendReady = false;
  isBackendStarting = false;
};

const startServer = async () => {
  if (await probeBackend()) {
    backendReady = true;
    log("INFO", `Detected running backend on ${healthUrl()}; reusing existing instance.`);
    createWindow();
    return;
  }

  let pgOk = false;
  for (let attempt = 1; attempt <= 3 && !pgOk; attempt++) {
    pgOk = await ensurePostgres();
    if (!pgOk) { log("WARN", `Postgres start attempt ${attempt} failed; retrying`); await new Promise(r => setTimeout(r, 3000)); }
  }
  if (!pgOk) {
    showSetup("Database failed to start after retries. Check weighwiz.log, then press Retry.");
    return;
  }
  await killStalePort();
  if (!startBackend()) return; // startBackend already showed the reason

  log("INFO", `Waiting for backend ${healthUrl()} ...`);
  setSplashProgress(70, "Almost there...");
  const ready = await waitForServer(READY_TIMEOUT_MS, () => backendProcess === null);

  if (ready) {
    backendReady = true;
    isBackendStarting = false;
    log("INFO", "Backend ready");
    setSplashProgress(100, "Ready");
    createWindow();
  } else if (backendProcess) {
    log("ERROR", "Backend readiness timeout");
    showStartupError("Backend failed to start (timeout)");
  }
};

// ---------- Client mode: another PC runs the backend ----------
const startClient = async () => {
  log("INFO", `Client mode: connecting to ${backendUrl}`);
  setSplashProgress(40, "Connecting to the server...");
  const reachable = await waitForServer(CLIENT_TIMEOUT_MS);

  if (!reachable) {
    log("ERROR", `Cannot reach the server at ${backendUrl}`);
    showSetup(
      `Cannot reach the ${BRAND} server at ${backendUrl}. Check that the server is running and on the same network, then retry or correct the address.`
    );
    return;
  }

  createWindow();
};

// ---------- Startup and restart ----------
// Server PC: start WeighWiz automatically when Windows user signs in, so
// clients can connect without anyone opening the app first. This is login
// start, not pre-sign-in service start. Client PCs do not auto-start.
const applyAutoStart = () => {
  if (!isPackaged || process.platform !== "win32") return;
  try {
    const openAtLogin = config?.mode === "server";
    app.setLoginItemSettings({ openAtLogin, path: process.execPath });
    log("INFO", `Windows auto-start on login ${openAtLogin ? "enabled" : "disabled"} for mode=${config?.mode || "unknown"}`);
  } catch (error) {
    log("ERROR", "Could not set Windows auto-start on login:", error.message);
  }
};

const beginStartup = async () => {
  if (startupRunning) return;
  startupRunning = true;

  try {
    config = loadConfig();

    if (!config) {
      showSetup(); // first run: ask which mode and which server
      return;
    }

    applyAutoStart();

    backendUrl =
      config.mode === "server"
        ? `http://localhost:${BACKEND_PORT}`
        : `http://${config.serverHost}:${config.serverPort}`;

    createSplash();

    if (config.mode === "server") await startServer();
    else await startClient();
  } finally {
    startupRunning = false;
  }
};

const restartApp = () => {
  // Restart in-process. app.relaunch()+exit raced the single-instance lock:
  // the new copy saw the old lock, popped a window and quit; second try worked.
  isRestarting = true;
  createSplash(); // open before closing the others, so the app never has zero windows
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.close();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  stopBackend();
  backendReady = false;
  windowCreationInProgress = false;
  setTimeout(() => { isRestarting = false; beginStartup(); }, 800);
};

// ---------- Messages from the setup window ----------
const isFromSetupWindow = (event) =>
  !!setupWindow && !setupWindow.isDestroyed() && event.sender === setupWindow.webContents;

// Save done: do not restart in-process. On a fresh install that showed a
// white window for a second and exited. Save, tell the person, close safely,
// and let them open WeighWiz again from the desktop shortcut.
const exitAfterSetup = () => {
  isRestarting = true; // window-all-closed must not race this planned exit
  stopBackend();
  stopPostgres();
  [setupWindow, splashWindow, mainWindow].forEach((win) => {
    if (win && !win.isDestroyed()) win.close();
  });
  setTimeout(() => app.quit(), 300);
};

const relaunchApp = () => restartApp();


// ---------- Serial COM ports (branch PC Local Scale) ----------
let chosenComPort = "";
ipcMain.handle("serial:choose", (_event, comPort) => {
  const clean = String(comPort || "").trim().toUpperCase();
  chosenComPort = /^COM\d+$/.test(clean) ? clean : "";
  return { ok: true, comPort: chosenComPort };
});
ipcMain.handle("serial:list", () => new Promise((resolve) => {
  if (process.platform !== "win32") { resolve({ ok: true, ports: [] }); return; }
  const script = [
    "$ports = @()",
    "try { Get-CimInstance Win32_SerialPort | ForEach-Object { $ports += ($_.DeviceID + '|' + $_.Name) } } catch {}",
    "if (-not $ports) { try { [System.IO.Ports.SerialPort]::GetPortNames() | ForEach-Object { $ports += ($_ + '|') } } catch {} }",
    "$ports -join \"`n\"",
  ].join("; ");
  execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    { timeout: 15000, windowsHide: true }, (err, stdout) => {
      if (err && !stdout) { resolve({ ok: false, ports: [], error: err.message }); return; }
      const seen = new Set(); const ports = [];
      for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.trim().match(/^(COM\d+)\|(.*)$/i);
        if (!m) continue;
        const com = m[1].toUpperCase();
        if (seen.has(com)) continue;
        seen.add(com);
        ports.push({ comPort: com, name: (m[2] || "").trim() });
      }
      ports.sort((a, b) => Number(a.comPort.slice(3)) - Number(b.comPort.slice(3)));
      resolve({ ok: true, ports });
    });
}));

// ---------- Ethernet scale TCP bridge (branch PC Local Scale) ----------
// The socket lives here in the main process, so a renderer page refresh
// does not drop it. On refresh the renderer reattaches to the SAME socket
// (same host/port = reuse, no disconnect/reconnect, no close event).
let scaleSocket = null;
let scaleSocketHost = "";
let scaleSocketPort = 0;
let scaleSocketReady = false;
let scalePollTimer = null;
const sendScaleEvent = (channel, payload) => {
  const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (wc && !wc.isDestroyed()) wc.send(channel, payload);
};
const closeScaleSocket = () => {
  if (scalePollTimer) { clearInterval(scalePollTimer); scalePollTimer = null; }
  if (scaleSocket) { try { scaleSocket.destroy(); } catch {} scaleSocket = null; }
  scaleSocketHost = ""; scaleSocketPort = 0; scaleSocketReady = false;
};
ipcMain.handle("scale-tcp:connect", (event, { host, port } = {}) => new Promise((resolve) => {
  const cleanHost = String(host || "").trim();
  const cleanPort = Number(port);
  if (!HOST_REGEX.test(cleanHost) || !Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
    resolve({ ok: false, error: "Enter a valid scale IP address and port." }); return;
  }
  if (scaleSocket && scaleSocketReady && !scaleSocket.destroyed
      && scaleSocketHost === cleanHost && scaleSocketPort === cleanPort) {
    resolve({ ok: true, alreadyConnected: true }); return;
  }
  closeScaleSocket();
  const socket = net.createConnection({ host: cleanHost, port: cleanPort });
  scaleSocket = socket;
  scaleSocketHost = cleanHost;
  scaleSocketPort = cleanPort;
  scaleSocketReady = false;
  socket.setEncoding("utf8");
  socket.setTimeout(10000);
  let settled = false;
  socket.once("connect", () => {
    settled = true;
    scaleSocketReady = true;
    socket.setTimeout(0);
    // Ethernet indicators (SMA) only answer when asked; streaming converters ignore this.
    scalePollTimer = setInterval(() => { try { socket.write("\nW\r"); } catch {} }, 1000);
    resolve({ ok: true });
  });
  socket.on("data", (text) => { if (scaleSocket === socket) sendScaleEvent("scale-tcp:data", text); });
  socket.on("timeout", () => { socket.destroy(new Error("Connection timed out")); });
  socket.on("error", (err) => {
    if (!settled) { settled = true; resolve({ ok: false, error: err.message }); }
    else if (scaleSocket === socket) sendScaleEvent("scale-tcp:error", err.message);
  });
  socket.on("close", () => {
    const wasCurrent = scaleSocket === socket;
    if (wasCurrent) closeScaleSocket();
    // Only a real drop of the current socket notifies the renderer; an
    // intentionally replaced socket stays silent.
    if (wasCurrent && settled) sendScaleEvent("scale-tcp:close");
  });
}));
ipcMain.handle("scale-tcp:disconnect", () => { closeScaleSocket(); return { ok: true }; });

ipcMain.handle("config:get", (event) => {
  if (!isFromSetupWindow(event)) return DEFAULT_CONFIG;
  return loadConfig() || DEFAULT_CONFIG;
});

ipcMain.handle("config:save", (event, incoming) => {
  if (!isFromSetupWindow(event)) return { ok: false, error: "Not allowed" };

  const cleaned = normalizeConfig(incoming);
  const error = validateConfig(cleaned);
  if (error) return { ok: false, error };

  saveConfig(cleaned);
  config = cleaned;
  applyAutoStart();
  // Give the setup window time to show the saved message, then close safely.
  // No restart attempt: the person opens WeighWiz from the desktop shortcut.
  setTimeout(exitAfterSetup, 1800);
  return { ok: true };
});

ipcMain.handle("app:retry", (event) => {
  if (!isFromSetupWindow(event)) return { ok: false };
  setImmediate(relaunchApp);
  return { ok: true };
});

// ---------- App events ----------
if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
    initializeLogging();
    beginStartup();
  });
}

app.on("second-instance", () => {
  log("INFO", "Second app instance blocked; focusing existing window.");

  [setupWindow, splashWindow, mainWindow].forEach((win) => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
});

process.on("uncaughtException", (error) => {
  log("ERROR", "Uncaught exception in main process:", error.stack || error.message);
});

app.on("window-all-closed", () => {
  if (isRestarting || startupRunning) return; // mid-restart/startup: never quit
  log("WARN", "All windows closed; quitting the app");
  stopBackend();
  stopPostgres();
  if (process.platform !== "darwin") app.quit();
});

app.on("quit", () => {
  if (logStream) logStream.end();
});
