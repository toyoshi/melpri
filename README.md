# Melpri

<img width="1397" height="945" alt="image" src="https://github.com/user-attachments/assets/43f53669-22ca-4eda-a785-7808106d06f9" />

Browser-based 3D product generator. Upload a 3D model, select a face, and generate warp-prevention slits or emboss/deboss logos — all in the browser, no backend required.

**Core tech**: SVG → 3D boolean operations via [manifold-3d](https://github.com/elalish/manifold) (WASM) + [Three.js](https://threejs.org/)

## Features

- **Slit Generator** — Auto-generate grid/directional slit patterns on any flat face for FDM warp prevention
- **Logo Customizer** — Emboss or deboss SVG logos onto 3D models
- **3MF export** — Download results as 3MF (multi-color supported)
- **No backend** — Everything runs client-side (manifold WASM + Three.js)

## Setup

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

## Tech Stack

- Vite + React + TypeScript
- Three.js (3D rendering)
- manifold-3d (WASM, boolean operations)
- JSZip (3MF export)

## License

MIT
