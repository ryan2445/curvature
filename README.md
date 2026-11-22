# Route Planner → Apple Maps

---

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
