# Sketchspace

Sketchspace is a private, offline-first visual workspace built around the open-source Excalidraw editor. It adds projects, unassociated free designs, design browsing, portable files, local-folder syncing, import/export, autosave, search, duplication, and light/dark themes without requiring an account or remote server.

**Live app:** https://mohsinakh.github.io/sketchspace/

Drawings stay in your own browser. The live app has no server and uploads nothing.

## Run locally

```powershell
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Keep Sketchspace running in the background on Windows

From this project folder, run:

    powershell -ExecutionPolicy Bypass -File .\sketchspace.ps1 start

The hidden process keeps running after the terminal is closed and stops when Windows shuts down or restarts. Run the same command again after a restart. Other controls:

    powershell -ExecutionPolicy Bypass -File .\sketchspace.ps1 status
    powershell -ExecutionPolicy Bypass -File .\sketchspace.ps1 restart
    powershell -ExecutionPolicy Bypass -File .\sketchspace.ps1 stop

## Local data

- Workspace data is autosaved in the browser's IndexedDB storage.
- **Connect workspace folder** imports existing project subfolders and keeps the full workspace mirrored locally. The selected root contains `Projects/<project folder>` and `Free Designs`; each drawing is a standard `.excalidraw` file. Folder access works in Chromium-based browsers such as Chrome and Edge.
- **New design** and **Import designs** let you choose a project or save the drawing under **Free designs (unassociated)**.
- **Import project backup** restores a `.sketchspace.json` file as a new sidebar project.
- **Download design** exports a standard Excalidraw file that can be opened in Sketchspace or Excalidraw.
- **Export project** creates a portable `.sketchspace.json` backup containing every design in the project.
- The editor fonts are self-hosted from `public/excalidraw-assets`, so drawing does not require internet access.

## Production build

```powershell
npm run build
npm start
```

## Deployment

Every push to `main` builds a static version and publishes it to GitHub Pages with [GitHub Actions](.github/workflows/deploy.yml). To build and check that version locally:

```powershell
npm run build:pages
npm run preview:pages
```
