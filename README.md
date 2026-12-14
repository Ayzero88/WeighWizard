# WeighWiz

## Java backend and bundled runtime

The backend is compiled for Java 25. Build it from `server-java/weighwiz-backend`
with the Maven Wrapper:

```powershell
.\mvnw.cmd clean test
```

From the repository root, build the desktop application with:

```powershell
npm run dist
```

The desktop application packages the backend JAR together with the existing
Oracle Java Runtime 25.0.2 from the repository's `jre/` directory. Packaging
copies that runtime tree into the application resources without replacing or
modifying it. In development and in packaged builds, the Electron launcher
starts the backend using that bundled runtime rather than requiring a separately
installed Java runtime.

## One-package installer (customer shipping)

The installer bundles Java, the backend jar, serial DLLs and PostgreSQL.
The customer installs one file. Server mode creates its own database on
first run (port 5433, data in %APPDATA%\weighwiz\pgdata) with a generated
password and JWT secret per PC (secrets.json in the same folder). No
application.yml is packaged into the jar; config passes by environment.

Before building the installer on the packaging PC:
1. Download the PostgreSQL Windows binaries zip (EDB, x86-64) and extract
   it so the WeighWiz root contains pgsql\bin\initdb.exe (pgsql/ is
   gitignored, it is very large).
2. Build the client, copy it into the backend static folder, rebuild
   weighwiz-backend-0.0.1-SNAPSHOT.jar.
3. Make sure the jre folder is in the WeighWiz root.
4. Run npm run dist. Ship only dist\WeighWiz Setup 1.0.0.exe.

## Client serial agent (branch PC scale)
Server PC: install as Server, licence there, fixed IP, firewall port 8080.
Branch/gate PC: install as Client pointing at server IP. Plug that gate's
serial scale into the branch PC, log in, open **Local Scale**, pick the gate
and baud rate, Connect COM port and choose the port. Weight is pushed to the
server per gate (authenticated, licence-gated). While the agent sends, the
server reader for that gate stays silent. Server serial/TCP scales unchanged;
serial-to-Ethernet converters still work as TCP.

## Backup
Automatic backup daily 5:00 PM, 30-day retention. Operators may create a
manual backup only; restore/list remain admin/superadmin.
