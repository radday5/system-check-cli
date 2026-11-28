# Winslopr v26.10.0 (Windows Slop Remover & System Health CLI)

A fast, transparent Node.js CLI for removing "Windows Slop" (AI bloatware, telemetry, ads), running read-only system/NVMe/AI-stack health diagnostics (`--doctor`), and automating safe, reversible Windows 10 & 11 maintenance.

---

## ✨ Features

- **🩺 Read-Only Health Audit (`--doctor`, `--json`, `--html`)**: Non-destructive diagnostics returning a 0–100 health score & grade:
  - Windows release/build/uptime, pending reboot detection, and BSOD minidump count
  - Windows Defender Real-Time Protection, signature age, and Firewall profile status
  - **NVMe / Physical Disk SMART Reliability** (`Get-PhysicalDisk` + `Get-StorageReliabilityCounter`: wear %, temperature, uncorrected read/write errors, power-on hours)
  - **AI / GPU / Dev Environment Checks**: per-GPU `nvidia-smi` VRAM/usage/temp/CUDA version, local **Ollama (`:11434`)** reachability & model count, **Docker** daemon status, and **WSL2** distros
  - Non-destructive network checks: DNS resolution latency and active adapter link speeds
  - Works smoothly even **without Administrator privileges** (gracefully notes elevated-only SMART counters)
- **👀 Safe Preview (`--dry-run`)**: Preview every planned command, cleanup path, and registry policy before touching your system or state file.
- **⏪ Automatic Registry Snapshots & Rollback (`--restore`)**: Before `slop` or `cuttingEdge` modifies the registry, Winslopr automatically exports targeted keys (`reg export`) into `%LOCALAPPDATA%\winslopr-backups\<timestamp>\` with a `manifest.json`. Roll back anytime with `winslopr --restore latest` or `winslopr --restore <timestamp>`.
- **🧹 Slop Removal (Windows 11 24H2 / 25H2 / 26H2 Ready)**:
  - Disables **Copilot**, **Windows Recall & Snapshots** (`AllowRecallEnablement`, `TurnOffSavingSnapshots`, `DisableRecall`), **Click to Do**, and the Copilot Hardware Key
  - Disables **25H2/26H2 Inbox App AI Hooks**: Notepad AI/Cowriter (`DisableAIFeatures`) and Paint AI (`DisableCocreator`, `DisableImageCreator`, `DisableGenerativeFill`)
  - Suppresses Microsoft Edge Copilot sidebar, shopping, background mode, and startup boost
  - Removes Bing web search, Start Menu account/recommendation badges, Desktop Spotlight icon, File Explorer sync ads, GameDVR capture overhead, and disables `DiagTrack` / `dmwappushservice` telemetry services
- **⚡ Smart-Throttling (Startup Optimization)**: Tracks last-run timestamps in `%LOCALAPPDATA%\winslopr-state.json` during silent startup runs so heavy tasks (SFC, DISM, updates, network resets) only run on sensible schedules. Use `--no-throttle` to skip both reading and writing the state file.
- **🖥️ Accurate Multi-GPU Hardware & OS Info (`--info`)**: Per-GPU NVIDIA VRAM mapping via `nvidia-smi`, Display Adapter Class GUID (`{4d36e968-...}`) registry lookup for >4GB AMD/Intel GPUs, RAM speed & DIMM count, motherboard, and color-coded fixed drives.
- **🔄 Windows & Package Updates**: Installs pending Windows Updates (automatically accepting pending EULAs via `AcceptEula()`), plus Winget and Chocolatey upgrades (gracefully skipping whichever manager isn't installed).
- **🛠️ System Health & Safe Cleanup**: DISM `/CheckHealth` + automatic `/RestoreHealth`, `sfc /scannow`, Temp files, Recycle Bin, Windows Update download cache, DNS flush, drive TRIM/Defrag (`defrag /O`), and PowerShell Disk Cleanup (pruning `CbsPersist_*.log/.cab` archives >7 days while preserving active `CBS.log` and `dism.log`).
- **🚀 Cutting-Edge Windows 11 Enhancements**: Inspects & safely enables HAGS, Sudo for Windows, Game Mode, TCP Window Auto-Tuning + ECN, Classic Full Context Menus, and Multimedia Network Throttling bypass (`0xFFFFFFFF`), while displaying read-only status for DirectStorage and VBS.
- **🌐 Network Repair**: Resets Winsock/IPv4/IPv6 stack and applies EEE/ULP/Interrupt Moderation stability fixes for 2.5GbE adapters (Intel/Realtek).

---

## 🚀 How to Run

### ⚡ Quick Start via GitHub (`npx`)
Run directly from GitHub without cloning. **Open PowerShell or Windows Terminal as Administrator** for maintenance tasks (`--doctor`, `--info`, `--dry-run`, and `--restore` listing work without elevation):

```bash
npx github:radday5/system-check-cli --doctor
npx github:radday5/system-check-cli
```

### 🛠️ Local Installation & Global `winslopr` Command
1. **Clone the repository**:
   ```bash
   git clone https://github.com/radday5/system-check-cli.git
   cd system-check-cli
   ```
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Link globally (optional, enables `winslopr` anywhere)**:
   ```bash
   npm link
   ```
4. **Run**:
   ```bash
   winslopr --doctor
   # or directly:
   node index.js
   ```

---

## ⚙️ CLI Options

| Flag | Alias | Description |
| :--- | :--- | :--- |
| `--doctor` | | **Read-only Health Audit.** Scores OS, BSODs, Security, NVMe SMART, GPU/Ollama/Docker/WSL2, and DNS/NICs (no Admin required). |
| `--json` | | **JSON Output.** Emits machine-readable JSON for `--doctor` (clean stdout). |
| `--html [path]` | | **HTML Report.** Exports `--doctor` audit to a standalone HTML report (defaults to `winslopr-doctor-report.html`). |
| `--dry-run` | | **Preview Mode.** Prints all planned commands, cleanup paths, and registry changes without modifying the system or state. |
| `--restore [id]` | | **Registry Rollback.** Lists snapshots (`--restore` / `--restore list`) or restores a snapshot (`--restore latest` or `--restore <timestamp>`). |
| `--silent` | `-s` | **Non-interactive mode.** Runs default checked tasks with Smart-Throttling enabled. |
| `--yes` | `-y` | **"Yes to All" mode.** Automatically confirms prompts. |
| `--force` | `-f` | **Force mode.** Bypasses Smart-Throttle intervals in silent mode. |
| `--no-throttle` | | **Disable throttling.** Skips **both** reading and writing `%LOCALAPPDATA%\winslopr-state.json`. |
| `--info` | `-i` | **System Info mode.** Displays hardware and OS information and exits (read-only). |
| `--tasks` | `-t` | **Specific tasks or aliases.** Run selected tasks (e.g., `-t slop dns` or positional `winslopr clean`). Unknown task names warn and list valid choices. |
| `--config` | `-c` | **Custom Configuration.** Path to a custom `winslopr.config.json` file. |
| `--version` | `-v` | Print CLI version (`26.10.0`). |

### 💡 Examples

**1. Instant Read-Only Health Audit (Console, JSON, or HTML):**
```bash
npx github:radday5/system-check-cli --doctor
npx github:radday5/system-check-cli --doctor --json
npx github:radday5/system-check-cli --doctor --html ./health-report.html
```

**2. Preview Slop & Cutting-Edge Changes Safely (`--dry-run`):**
```bash
npx github:radday5/system-check-cli --dry-run -t slop cuttingEdge
```

**3. Fully Automated Maintenance (Smart-Throttled):**
```bash
npx github:radday5/system-check-cli -s -y
```

**4. Dedicated "Clean-It" (Temp, Recycle Bin & Disk Cleanup):**
```bash
npx github:radday5/system-check-cli clean -s -y
```

**5. List or Restore Automatic Registry Backups:**
```bash
npx github:radday5/system-check-cli --restore
npx github:radday5/system-check-cli --restore latest --dry-run
npx github:radday5/system-check-cli --restore latest
```

---

## ⚙️ Custom Configuration & Task Intervals

Winslopr automatically searches for `winslopr.config.json`, `.winsloprrc.json`, or `.winsloprrc` in the current working directory and `%USERPROFILE%` (or via `-c <path>`):

```json
{
  "tasks": {
    "slop": true,
    "hwInfo": true,
    "winUpdate": false,
    "winget": true,
    "choco": false,
    "dism": false,
    "sfc": false,
    "cleanup": true,
    "recyclebin": true,
    "cuttingEdge": true,
    "diskcleanup": false,
    "wucleanup": true,
    "dns": true,
    "network": false,
    "optimize": false
  },
  "intervals": {
    "cleanup": 1,
    "recyclebin": 1,
    "winget": 3,
    "choco": 3,
    "cuttingEdge": 3,
    "winUpdate": 7,
    "network": 7,
    "dism": 14,
    "sfc": 14,
    "diskcleanup": 14,
    "wucleanup": 14,
    "optimize": 14
  }
}
```

### Task Keys & Shorthand Aliases

| Task Key | Default Checked | Smart-Throttle | Shorthand Aliases |
| :--- | :---: | :---: | :--- |
| `slop` | Yes | Every run | `debloat` |
| `hwInfo` | Yes | Every run | `info`, `sysinfo` |
| `dns` | Yes | Every run | — |
| `cleanup` | Yes | 1 day | `temp`, `clean` / `cleanit` / `clean-it` (bundle) |
| `recyclebin` | Yes | 1 day | `trash`, `clean` (bundle) |
| `winget` | Yes | 3 days | `update` / `updates` (bundle) |
| `choco` | Yes | 3 days | `chocolatey`, `update` (bundle) |
| `cuttingEdge` | Yes | 3 days | `tweaks`, `gaming` |
| `winUpdate` | Yes | 7 days | `windowsupdate`, `update` (bundle) |
| `network` | Yes | 7 days | `net` |
| `dism` | Yes | 14 days | — |
| `sfc` | Yes | 14 days | — |
| `diskcleanup` | No | 14 days | `clean` (bundle) |
| `wucleanup` | Yes | 14 days | — |
| `optimize` | No | 14 days | `trim`, `defrag` |

---

## ⏰ Automated Startup (Task Scheduler)

Install or remove the `WinsloprMaintenance` Windows Scheduled Task (requires Administrator privileges):

```bash
npm run startup:install
npm run startup:uninstall
```

---

## 🧪 Development & Testing

```bash
npm run check   # Node syntax checks across all modules
npm test        # Run Node.js built-in test suite (node --test)
```

---

## 🪙 Bonus Tool: `qflip/` (Quantum Coin Flipper)

This repository also includes [`qflip/`](./qflip/README.md), a standalone Python CLI (`qflip/quantum_flip.py`) that performs single or batch coin flips using a local quantum statevector simulator (zero dependencies) or real IBM Quantum QPU hardware via Qiskit. See [`qflip/README.md`](./qflip/README.md) for usage.

---

## 📋 Requirements

- **OS**: Windows 10 or Windows 11 (24H2 / 25H2 / 26H2 supported)
- **Privileges**: Administrator rights for maintenance/registry writes (not required for `--doctor`, `--info`, `--dry-run`, or listing `--restore` snapshots)
- **Runtime**: Node.js 20.0.0 or higher

## 📄 License

ISC License.
