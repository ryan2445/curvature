# Route Planner → Apple Maps

Web app for plotting driving routes on an interactive map, inspecting road curvature, and exporting routes to Apple Maps or GPX.

![Route Planner with Road Curvature overlay](docs/curvature-overlay.png)

## Summary

- **Map & Routing**: Built with Svelte 5, TypeScript, Tailwind CSS, and Leaflet over CARTO dark basemap tiles. Click the map to add draggable waypoints, reorder or remove stops, search locations via Nominatim, and calculate road-snapped routes, distance, and duration via OSRM.
- **Road Curvature Overlay**: Toggles precomputed 1°×1° curvature tiles (`public/data/curvature/`) scored using Menger radius of curvature into four tiers (`Sweeping`, `Moderate`, `Twisty`, `Hairpin`).
- **Export**: Generates an Apple Maps driving directions link (`maps.apple.com`), displays a scannable QR code for iPhone handoff, copies the link, or downloads a GPX 1.1 route file.

## Development

### 1. Install Dependencies

```bash
cd curvature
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

This runs `svelte-check`, the TypeScript compiler (`tsc`), and builds the static bundle into `dist/`.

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

## Curvature Tile Generation

Generate 1°×1° curvature tiles from Geofabrik `.osm.pbf` extracts (`osmium-tool` required) or Overpass API datasets:

```bash
npm run generate:curvature:tiles -- --state nevada
npm run generate:curvature:tiles -- --all-us
```
