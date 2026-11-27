# KKSakthiFarms Smart Motor Controller — Web Service & PWA

Standalone full-stack **Render Web Service** and **Progressive Web App (PWA)** for managing **ESP32 Master Controllers** and **PIC18F25K22 Motor Starter Slaves** with **MongoDB Atlas persistence** strictly for **Settings** and **Device ON/OFF Time & Reason Logs (`on_off_logs`) alone**.

---

## Key Capabilities

1. **MongoDB Persistence (`settings` & `on_off_logs` Alone)**:
   - `settings` collection (`_id: "app_settings"`): Persists Customer ID, LAN/SoftAP IPs, ESP32 SoftAP parameters, and registered Master/Slave device settings (dry-run/overload cutoffs, trip delay, voltage calibration, and schedules) without storing continuous telemetry spam.
   - `on_off_logs` collection: Stores **only** what time a device turned **ON** or **OFF** (`timestamp`, `event: "ON" | "OFF"`, `previousState`, `runTimeFormatted`) and **why** it turned ON or OFF (`reasonCode`, human-readable `reason`, `faultStatus`, `mode`, `triggerSource`).
   - Automatic migration & cleanup of any legacy `voltage_logs` / `devices` collections on startup.
   - Automatic local JSON fallback (`data/state.json`) if `MONGODB_URI` is not configured.
2. **Automatic ON/OFF Reason Detection**:
   - **Web / App Remote Control**: Logs `REMOTE_WEB_START` / `REMOTE_WEB_STOP` when started or stopped from the dashboard (`C#` command).
   - **Fault Protection Trips (Hardware `$C...` Packet)**:
     - `DRY_RUN_FAULT`: Current dropped below Dry-Run cutoff limit for Trip Delay seconds.
     - `PHASE_FAILURE`: 3-Phase voltage dropped below 180V RMS or phase lost.
     - `OVERLOAD_FAULT`: Current exceeded Overload cutoff limit for Trip Delay seconds.
   - **Timer / Schedule Events**: Logs `TIMER_SCHEDULE_ON` and `TIMER_SCHEDULE_OFF` when running in Timer mode (`C&`).
   - **Manual Panel Buttons & Power Restore**: Logs `MANUAL_ONSW_BUTTON` (Pin 24 RB3), `MANUAL_OFFSW_BUTTON` (Pin 23 RB2), or `HARDWARE_ONSW_OR_AUTORESTART`.
3. **Motor ON/OFF Logs Viewer & CSV Export**:
   - Filter by Slave device, event type (`All`, `ON Only`, `OFF Only`, `Fault Trips Only`), time window (`24h`, `7d`, `30d`, `All`), and row limit.
   - View Total ON count, Total OFF count, Fault Trip count, and export CSV (`GET /api/on-off-logs/export`).

---

## REST API Reference

- `GET /api/health` — Service health, MongoDB storage status (`settings`, `on_off_logs`), ON/OFF logs count, and device counts
- `GET /api/settings` & `POST /api/settings` — Read/update Customer ID and network IPs (persisted in MongoDB `settings`)
- `POST /api/hardware/sync` & `GET /*x<CustomerID>/` — Hardware controller sync
- `GET /api/softap` & `POST /api/softap` — Read/save SoftAP configuration (persisted in MongoDB `settings`)
- `GET /api/devices` — List devices (supports `?customerid=`, `?role=MASTER|SLAVE`, `?masterId=`)
- `POST /api/devices` / `PUT /api/devices/:deviceId` / `DELETE /api/devices/:deviceId` — CRUD for `MASTER` or `SLAVE` device settings (persisted in MongoDB `settings`)
- `POST /api/devices/:deviceId/control` — Send motor/master control action (`ON`, `OFF`, `TOGGLE`, `POLL`, `SYNC`, `mode`, `schedule`) & log ON/OFF transitions
- `POST /api/devices/:deviceId/calibrate` — Queue 3-phase `"M"` voltage calibration frame
- `POST /api/hardware/packet` — Ingest 31-byte `$C...` packet from ESP32 Master & record ON/OFF log if motor state or fault changed
- `POST /api/devices/:deviceId/telemetry` — Push hardware telemetry & record ON/OFF log if motor state or fault changed
- `GET /api/on-off-logs` — Query ON/OFF event history & stats (`?deviceId=`, `?event=ON|OFF|FAULT`, `?customerid=`, `?hours=`, `?limit=`)
- `GET /api/on-off-logs/export` — Export filtered ON/OFF logs as CSV
- `DELETE /api/on-off-logs` — Clear ON/OFF logs (`?deviceId=` optional)
- `GET /api/masters/:masterId/commands` & `POST /api/masters/:masterId/commands/ack` — Poll and acknowledge pending hardware commands

---

## Environment Variables

Copy `.env.example` to `.env` for local runs, or set these in **Render Dashboard -> Environment**:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MONGODB_URI` | Yes (for MongoDB) | _(empty -> JSON fallback)_ | MongoDB Atlas connection string (`mongodb+srv://...`) |
| `MONGODB_DB_NAME` | No | `smart_lorawan_motor` | Target MongoDB database name |
| `ON_OFF_LOG_TTL_DAYS` | No | `0` | Optional auto-expire days for `on_off_logs` (`0` = keep forever) |
| `DEFAULT_CONTROLLER_IP` | No | `192.168.1.120` | Default ESP32 Master LAN IP |
| `DEFAULT_SOFTAP_IP` | No | `192.168.4.1` | Default ESP32 SoftAP IP |

---

## Running Locally

```bash
cp .env.example .env
# Edit .env with your MONGODB_URI
npm install
npm start
```
