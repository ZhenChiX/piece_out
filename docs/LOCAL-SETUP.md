# Run PieceOut locally

After installing Git, get the editor milestone on `main`. Switch to `test_branch` for development. The native setup uses the Node version in [`.nvmrc`](../.nvmrc) and npm bundled with Node. The container option supplies both. Use a current Chrome or Edge on the host with WebGL 2 for the viewport.

~~~sh
git clone --branch main https://github.com/ZhenChiX/piece_out.git
cd piece_out
~~~

For an existing clone, stop Vite before updating. Run `git switch main`, `git pull --ff-only`, and `npm ci` from the repository root, then restart Vite. Use `npm.cmd ci` in PowerShell. Reinstall from the lockfile after switching to a revision with dependency changes. A Vite error about resolving `saxes` calls for this reinstall.

## Windows 11 · PowerShell

Install Git for Windows and the Node 24.22.3 MSI for your machine's architecture. Open a fresh PowerShell window after installing. [Git for Windows](https://git-scm.com/install/windows) · [Node 24.22.3 downloads](https://nodejs.org/dist/v24.22.3/)

~~~powershell
node --version
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1
~~~

`npm.cmd` runs under PowerShell's default script policy. `node --version` should match the version in `.nvmrc`.

## macOS · Terminal

Use the Node 24.22.3 macOS installer or install `nvm`. If Git prompts you to install Apple's command-line tools, complete that installation before cloning. With `nvm`, run `nvm install` and `nvm use` from the checkout to select the pinned version. [Node 24.22.3 downloads](https://nodejs.org/dist/v24.22.3/) · [nvm setup](https://github.com/nvm-sh/nvm#installing-and-updating)

~~~sh
node --version
npm ci
npm run dev -- --host 127.0.0.1
~~~

## Linux · Debian, Ubuntu, or Fedora

On Debian or Ubuntu, install Git and the download prerequisites with `sudo apt update` followed by `sudo apt install git curl ca-certificates`. On Fedora, use `sudo dnf install git ca-certificates` and the system-provided `curl`. Install `nvm`, open a new shell, and run these commands from the checkout. [nvm setup](https://github.com/nvm-sh/nvm#installing-and-updating)

~~~sh
nvm install
nvm use
node --version
npm ci
npm run dev -- --host 127.0.0.1
~~~

For any native setup, open the local URL that Vite prints, usually `http://127.0.0.1:5173`. Choose **Open editor** or go directly to `/app/`. Keep the terminal running while you use the app. Press Ctrl+C to stop it.

## Docker · Windows, macOS, or Linux

| Host | Docker prerequisite |
| --- | --- |
| Windows 11 | Start Docker Desktop using its WSL 2 backend and Linux containers. Run the command from PowerShell. [Windows install](https://docs.docker.com/desktop/setup/install/windows-install/) |
| macOS | Start Docker Desktop for Apple silicon or Intel, matching your Mac. [macOS install](https://docs.docker.com/desktop/setup/install/mac-install/) |
| Linux | Start a local Docker Engine and use a terminal that can run `docker version`. [Docker Engine install](https://docs.docker.com/engine/install/) |

The pinned Debian-based Node image provides Linux images for x86-64 and ARM64. Docker selects the image for the engine's architecture. Run the same command from the checkout root in PowerShell or a macOS/Linux shell.

~~~sh
docker run --rm -it --publish 127.0.0.1:5173:5173 --mount "type=bind,source=$PWD,target=/checkout,readonly" --workdir /app node:24.22.3-bookworm-slim sh -c "cp -R /checkout/index.html /checkout/package.json /checkout/package-lock.json /checkout/src /checkout/tsconfig.json /checkout/vite.config.js . && npm ci && npm run dev -- --host 0.0.0.0 --port 5173 --strictPort"
~~~

Open `http://127.0.0.1:5173` in the host browser. The published port is bound to the host's loopback interface. The container installs its own dependencies and uses a copy of the source files from the read-only checkout. Press Ctrl+C and rerun the command to pick up edits. The command needs network access to pull the image on first use and to install npm dependencies. If host port 5173 is taken, change `127.0.0.1:5173:5173` to `127.0.0.1:5174:5173` and open port 5174.

## Verify the setup

Choose **Open editor**, then select **Load sample** and confirm that the viewport shows the model. Choose **Edit cutting plane** or press **C**. Drag the plane or Shift+drag to rotate it. Choose **Split model** and download each result under **Export parts**. For your own STL file, choose **Import units** before opening it. A 3MF file supplies its own scale. Choose **Export format** to download binary STL or 3MF in millimeters. The host browser handles the downloads. [Editor release guide](EDITOR-RELEASE.md)

For the native setup, run `npm test` for geometry checks and `npm run build` for strict type checks and a production build. Run `npm run test:browser` for the production editor smoke test, `npm run test:site` for the homepage and CMS, and `npm run test:browser -- --dev` to check imports on a fresh Vite dev server. On PowerShell, use `npm.cmd` in these commands. The browser checks default to `/usr/bin/chromium` on Linux. Set `CHROMIUM_PATH` if your browser lives elsewhere.

| Shell | Example browser override |
| --- | --- |
| PowerShell | `$env:CHROMIUM_PATH = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"` |
| macOS | `export CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` |
| Linux | `export CHROMIUM_PATH="$(command -v chromium)"` if Chromium is on your PATH |

Adjust the example to match the browser installed on your system. For dense fixtures and benchmark commands, see the [M0 procedure](M0-PROTOTYPE.md#reproduce-the-checks).

After building, run `npm run preview -- --host 127.0.0.1` to check the production build locally. To serve a copy of `dist/` later, use a local HTTP server that serves `.wasm` as `application/wasm`. The browser loads the worker and WASM over HTTP, so use the server address when opening the build.

If the viewport reports that WebGL 2 is unavailable, try an updated browser with graphics acceleration enabled. If npm reports an unwritable cache in Codex Cloud, use `npm ci --cache /tmp/piece-out-npm`.
