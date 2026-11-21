# Route Planner → Apple Maps

A lightweight, zero-configuration map clicker tool to plot driving routes using coordinates and export them straight to **Apple Maps** (macOS, iOS, CarPlay).

Built with **Leaflet**, **OpenStreetMap**, and **OSRM** (free road-routing API). **No API keys or setup required.**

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

## Linting & Formatting

Uses ESLint and Prettier (configured in `eslint.config.js` and `.prettierrc`).

```bash
npm run lint          # Lint with ESLint
npm run format        # Format with Prettier
npm run format:check  # Check Prettier formatting
```
