# Solaria Bay — Open-World 3D Driving Game

Browser-based open-world coastal driving game featuring a **Ferrari LaFerrari** (CC BY 4.0 model by `deepa.gurnani.ntpc`), dynamic weather & day/night cycle, traffic AI, pedestrians, NPCs, radio music, mobile touch controls, and optional WebSocket multiplayer servers.

## Play Locally (with Multiplayer Server)

```bash
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:4173` (or your Wi-Fi link printed in the terminal for friends on the same network).

## Hosting on GitHub Pages

This repo includes `.github/workflows/deploy.yml` to automatically build and publish the game as a live website on **GitHub Pages** whenever pushed to `main`.

1. In GitHub repo **Settings → Pages → Source**, select **GitHub Actions**.
2. Push to `main` (or trigger the workflow manually under **Actions**).
3. Your playable website goes live at `https://<your-username>.github.io/<repo-name>/`.

## Enabling Internet Multiplayer on GitHub Pages

GitHub Pages only serves static files, so it cannot host the live WebSocket server (`server/index.mjs`) by itself. To let friends anywhere on the internet drive together:

1. Deploy this same repo to a free Node host using the included **`render.yaml`** blueprint (Render, Railway, or Fly.io) — it serves both the website and `/ws` multiplayer together on one `https://` URL.
2. Either share that hosted URL directly, or paste its `wss://...` address into **Online / Servers → Custom Server URL** on your GitHub Pages site.

## Controls

- `W/A/S/D` or Arrow keys: Drive / Walk
- `Shift`: HY-KERS Boost / Run
- `Space`: Handbrake Drift
- `F`: Exit / Enter Car
- `C`: Cycle Camera
- `Ctrl`: Toggle Mouse-Look Lock
- `M`: Full-Screen Island Map
- `T`: Multiplayer Chat
- `Q`: Radio Music ON/OFF
- `L`: Headlights
- `H`: Horn
- `E`: Talk to NPC
- `P`: Photo Mode
- `R`: Reset Car to Road
- `Esc`: Pause & Settings
