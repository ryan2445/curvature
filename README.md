# Route Planner → Apple Maps

A lightweight, zero-configuration map clicker tool to plot driving routes using coordinates and export them straight to **Apple Maps** (macOS, iOS, CarPlay).

Built with **Leaflet**, **OpenStreetMap**, and **OSRM** (free road-routing API). **No API keys or setup required.**

---

## Features

- **Click to Place Stops:** Click anywhere on the map to set your Start point (green), intermediate stops (blue), and destination (red).
- **Draggable Pins:** Drag any marker to adjust its exact location; the route automatically recalculates and snaps to roads.
- **Search Bar:** Quickly jump to any city, address, or landmark using OpenStreetMap Nominatim.
- **Stop Management:** Reorder stops up/down, delete individual stops, or undo.
- **Driving Metrics:** Real-time distance in miles and estimated drive time.
- **Apple Maps Universal Link Export:**
  - **Open in Apple Maps:** One-click launch in Apple Maps on macOS.
  - **QR Code:** Instant QR code popup to scan with your iPhone camera to immediately start driving directions on iOS or CarPlay.
  - **Copy Link:** Copy the multi-stop Apple Maps URL (`https://maps.apple.com/?saddr=...&daddr=...+to:...&dirflg=d`).
  - **Save GPX:** Download a standard `.gpx` file for GPS devices, Garmin, or Apple Shortcuts.

---

## Getting Started

### 1. Install Dependencies
```bash
cd route-to-apple-maps
npm install
```

### 2. Run the Development Server
```bash
npm run dev
```
Open the printed local URL (e.g. `http://localhost:5173`) in your browser with hot module reloading.

### 3. Build for Production
```bash
npm run build
```
This runs the TypeScript compiler (`tsc`) and builds the optimized static bundle into the `dist/` directory.

### 4. Type Check
```bash
npm run typecheck
```
