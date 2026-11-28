/**
 * Winslopr v26.10.0 Showcase Site JS
 * Interactive Installer Switcher, Terminal Demo, Config Builder,
 * Task Search, Accessible Tabs, Mobile Drawer & Universal Copy
 */

document.addEventListener('DOMContentLoaded', () => {
  initNavbarScroll();
  initMobileNav();
  initInstallSwitcher();
  initUniversalCopy();
  initTableSearch();
  initTabs();
  initPrereqLinks();
  initConfigBuilder();
  initTerminalDemo();
});

const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// --- Clipboard Helper ---
async function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function flashCopiedState(button, labelEl, defaultText) {
  button.classList.add('copied');
  if (labelEl) {
    labelEl.textContent = 'Copied!';
  } else {
    button.textContent = 'Copied!';
  }
  setTimeout(() => {
    button.classList.remove('copied');
    if (labelEl) {
      labelEl.textContent = defaultText;
    } else {
      button.textContent = defaultText;
    }
  }, 1800);
}

// --- Scroll Styling for Navbar ---
function initNavbarScroll() {
  const header = document.getElementById('site-header');
  if (!header) return;
  const onScroll = () => {
    header.classList.toggle('scrolled', window.scrollY > 40);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

// --- Responsive Mobile Hamburger Navigation Drawer ---
function initMobileNav() {
  const toggleBtn = document.getElementById('mobile-menu-toggle');
  const drawer = document.getElementById('mobile-nav-drawer');
  if (!toggleBtn || !drawer) return;

  const setOpen = (isOpen) => {
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
    drawer.classList.toggle('open', isOpen);
  };

  toggleBtn.addEventListener('click', () => {
    const currentlyOpen = toggleBtn.getAttribute('aria-expanded') === 'true';
    setOpen(!currentlyOpen);
  });

  drawer.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => setOpen(false));
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) {
      setOpen(false);
      toggleBtn.focus();
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 768 && drawer.classList.contains('open')) {
      setOpen(false);
    }
  });
}

// --- Keyboard Navigation Helper for Tablists ---
function bindTablistKeyboard(tablist, buttons, activateFn) {
  if (!tablist || buttons.length === 0) return;

  tablist.addEventListener('keydown', (e) => {
    const currentIndex = buttons.indexOf(document.activeElement);
    if (currentIndex === -1) return;

    let nextIndex = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % buttons.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = buttons.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      activateFn(buttons[nextIndex]);
      buttons[nextIndex].focus();
    }
  });
}

// --- Multi-Method Install Switcher ---
function initInstallSwitcher() {
  const tablist = document.querySelector('.installer-tabs');
  const tabButtons = Array.from(document.querySelectorAll('.installer-tab-btn'));
  const cmdEl = document.getElementById('cmd-text');
  const promptEl = document.getElementById('install-shell-prompt');
  const copyBtn = document.getElementById('copy-installer-btn');
  const copyText = document.getElementById('copy-btn-text');

  if (!cmdEl || !copyBtn) return;

  const selectInstallTab = (btn) => {
    tabButtons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    const nextCmd = btn.getAttribute('data-install-cmd');
    const nextPrompt = btn.getAttribute('data-install-prompt') || 'PS>';
    if (nextCmd) cmdEl.textContent = nextCmd;
    if (promptEl) promptEl.textContent = nextPrompt;
  };

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => selectInstallTab(btn));
  });

  bindTablistKeyboard(tablist, tabButtons, selectInstallTab);

  copyBtn.addEventListener('click', async () => {
    try {
      await copyToClipboard(cmdEl.textContent.trim());
      flashCopiedState(copyBtn, copyText, 'Copy');
    } catch (err) {
      console.error('Failed to copy install command:', err);
    }
  });
}

// --- Universal Copy Buttons on Code Blocks ---
function initUniversalCopy() {
  document.querySelectorAll('.code-copy-btn').forEach((btn) => {
    const defaultLabel = btn.textContent.trim() || 'Copy';
    btn.addEventListener('click', async () => {
      try {
        let text = btn.getAttribute('data-copy');
        if (!text && btn.id === 'copy-static-config-btn') {
          const codeEl = document.getElementById('static-config-json');
          text = codeEl ? codeEl.textContent : '';
        }
        if (!text) {
          const box = btn.closest('.code-snippet-box');
          const codeEl = box ? box.querySelector('code') : null;
          text = codeEl ? codeEl.textContent.trim() : '';
        }
        if (!text) return;
        await copyToClipboard(text);
        flashCopiedState(btn, null, defaultLabel);
      } catch (err) {
        console.error('Failed to copy snippet:', err);
      }
    });
  });
}

// --- Smart-Throttle Table Filter/Search with Empty State ---
function initTableSearch() {
  const searchInput = document.getElementById('throttle-search');
  const tableRows = Array.from(document.querySelectorAll('#tasks-table-body tr'));
  const countEl = document.getElementById('throttle-result-count');
  const emptyState = document.getElementById('throttle-empty-state');
  const emptyQuery = document.getElementById('throttle-empty-query');
  const clearBtn = document.getElementById('throttle-clear-btn');

  if (!searchInput || tableRows.length === 0) return;

  const filterRows = () => {
    const rawQuery = searchInput.value.trim();
    const query = rawQuery.toLowerCase();
    let visibleCount = 0;

    tableRows.forEach((row) => {
      const rowText = row.textContent.toLowerCase();
      const rowKeys = (row.getAttribute('data-keys') || '').toLowerCase();
      const match = !query || rowText.includes(query) || rowKeys.includes(query);
      row.classList.toggle('hidden', !match);
      if (match) visibleCount += 1;
    });

    if (countEl) {
      countEl.textContent = `Showing ${visibleCount} of ${tableRows.length} tasks`;
    }

    if (emptyState) {
      const isEmpty = visibleCount === 0;
      emptyState.classList.toggle('visible', isEmpty);
      if (emptyQuery) emptyQuery.textContent = rawQuery;
    }
  };

  searchInput.addEventListener('input', filterRows);

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      filterRows();
      searchInput.focus();
    });
  }
}

// --- Accessible CLI Reference Tabs ---
function initTabs() {
  const tablist = document.querySelector('.usage-tabs-nav');
  const tabButtons = Array.from(document.querySelectorAll('.tab-nav-btn'));
  const tabPanels = Array.from(document.querySelectorAll('.tab-panel'));

  if (tabButtons.length === 0) return;

  const activateTab = (btn) => {
    tabButtons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });

    tabPanels.forEach((p) => p.classList.remove('active'));

    const targetId = btn.getAttribute('aria-controls');
    const targetPanel = targetId ? document.getElementById(targetId) : null;
    if (targetPanel) {
      targetPanel.classList.add('active');
    }
  };

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn));
  });

  bindTablistKeyboard(tablist, tabButtons, activateTab);
}

function initPrereqLinks() {
  document.querySelectorAll('[data-open-tab]').forEach((link) => {
    link.addEventListener('click', () => {
      const tabId = link.getAttribute('data-open-tab');
      const tabBtn = tabId ? document.getElementById(tabId) : null;
      if (tabBtn) tabBtn.click();
    });
  });
}

// --- Interactive Config Builder (winslopr.config.json) ---
function initConfigBuilder() {
  const taskListEl = document.getElementById('builder-task-list');
  const previewEl = document.getElementById('builder-json-preview');
  const countEl = document.getElementById('builder-enabled-count');
  const copyBtn = document.getElementById('builder-copy-btn');
  const downloadBtn = document.getElementById('builder-download-btn');
  const resetBtn = document.getElementById('builder-reset-btn');
  const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));

  if (!taskListEl || !previewEl) return;

  const TASK_DEFINITIONS = [
    { key: 'slop', label: 'Remove Windows Slop', desc: 'Recall, Copilot, Paint/Notepad AI, Telemetry, Edge RAM', defaultChecked: true, defaultDays: 0 },
    { key: 'hwInfo', label: 'Hardware & OS Info', desc: 'CPU, RAM, Multi-GPU VRAM & NVMe SMART summary', defaultChecked: true, defaultDays: 0 },
    { key: 'winUpdate', label: 'Windows Updates', desc: 'Check & install updates with auto EULA acceptance', defaultChecked: true, defaultDays: 7 },
    { key: 'winget', label: 'Winget Upgrades', desc: 'Upgrade all installed Winget packages silently', defaultChecked: true, defaultDays: 3 },
    { key: 'choco', label: 'Chocolatey Upgrades', desc: 'Upgrade Chocolatey packages if installed', defaultChecked: true, defaultDays: 3 },
    { key: 'dism', label: 'DISM Health Check', desc: 'Verify & repair Windows Component Store integrity', defaultChecked: true, defaultDays: 14 },
    { key: 'sfc', label: 'System File Checker', desc: 'Run sfc /scannow protected file verification', defaultChecked: true, defaultDays: 14 },
    { key: 'cleanup', label: 'Temp & Shader Cleanup', desc: 'Clear User/Windows Temp, thumbnails & DirectX cache', defaultChecked: true, defaultDays: 1 },
    { key: 'recyclebin', label: 'Empty Recycle Bin', desc: 'Clear Recycle Bin across fixed drives', defaultChecked: true, defaultDays: 1 },
    { key: 'cuttingEdge', label: 'Cutting-Edge Tweaks', desc: 'Classic Context Menus, HAGS, TCP & gaming tweaks', defaultChecked: true, defaultDays: 3 },
    { key: 'diskcleanup', label: 'Windows Disk Cleanup', desc: 'Silent PowerShell cleanup (preserves CBS/DISM logs)', defaultChecked: false, defaultDays: 14 },
    { key: 'wucleanup', label: 'WU Download Cache', desc: 'Clear Windows Update SoftwareDistribution downloads', defaultChecked: true, defaultDays: 14 },
    { key: 'dns', label: 'Flush DNS Cache', desc: 'Reset local Windows DNS resolver cache', defaultChecked: true, defaultDays: 0 },
    { key: 'network', label: 'Network Stack Repair', desc: 'Reset Winsock & renew network adapter bindings', defaultChecked: true, defaultDays: 7 },
    { key: 'optimize', label: 'Optimize Fixed Drives', desc: 'SSD TRIM & HDD defragmentation (opt-in)', defaultChecked: false, defaultDays: 14 }
  ];

  const PRESETS = {
    default: () => {
      const cfg = { tasks: {}, intervals: {} };
      TASK_DEFINITIONS.forEach((t) => {
        cfg.tasks[t.key] = t.defaultChecked;
        cfg.intervals[t.key] = t.defaultDays;
      });
      return cfg;
    },
    fastboot: () => ({
      tasks: {
        slop: true, hwInfo: false, winUpdate: false, winget: true, choco: false,
        dism: false, sfc: false, cleanup: true, recyclebin: true, cuttingEdge: true,
        diskcleanup: false, wucleanup: false, dns: true, network: false, optimize: false
      },
      intervals: {
        slop: 0, hwInfo: 0, winUpdate: 14, winget: 7, choco: 7,
        dism: 30, sfc: 30, cleanup: 3, recyclebin: 3, cuttingEdge: 7,
        diskcleanup: 30, wucleanup: 30, dns: 0, network: 30, optimize: 30
      }
    }),
    deepclean: () => ({
      tasks: {
        slop: true, hwInfo: true, winUpdate: false, winget: false, choco: false,
        dism: true, sfc: true, cleanup: true, recyclebin: true, cuttingEdge: false,
        diskcleanup: true, wucleanup: true, dns: true, network: false, optimize: true
      },
      intervals: {
        slop: 0, hwInfo: 0, winUpdate: 14, winget: 7, choco: 7,
        dism: 14, sfc: 14, cleanup: 1, recyclebin: 1, cuttingEdge: 7,
        diskcleanup: 7, wucleanup: 7, dns: 0, network: 14, optimize: 14
      }
    }),
    workstation: () => ({
      tasks: {
        slop: true, hwInfo: true, winUpdate: false, winget: true, choco: true,
        dism: true, sfc: true, cleanup: true, recyclebin: true, cuttingEdge: true,
        diskcleanup: true, wucleanup: true, dns: true, network: false, optimize: true
      },
      intervals: {
        slop: 0, hwInfo: 0, winUpdate: 14, winget: 3, choco: 3,
        dism: 14, sfc: 14, cleanup: 1, recyclebin: 2, cuttingEdge: 7,
        diskcleanup: 14, wucleanup: 14, dns: 0, network: 30, optimize: 14
      }
    })
  };

  let state = PRESETS.default();

  function buildJsonString() {
    return JSON.stringify(state, null, 2);
  }

  function highlightJson(jsonStr) {
    const escaped = jsonStr
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return escaped
      .replace(/"([^"]+)"(?=\s*:)/g, '<span class="json-key">"$1"</span>')
      .replace(/:\s*(true)/g, ': <span class="json-bool-true">$1</span>')
      .replace(/:\s*(false)/g, ': <span class="json-bool-false">$1</span>')
      .replace(/:\s*(\d+)/g, ': <span class="json-num">$1</span>');
  }

  function updatePreview() {
    const enabledCount = Object.values(state.tasks).filter(Boolean).length;
    if (countEl) {
      countEl.textContent = `${enabledCount} / ${TASK_DEFINITIONS.length} enabled`;
    }
    previewEl.innerHTML = highlightJson(buildJsonString());
  }

  function renderControls() {
    taskListEl.innerHTML = '';

    TASK_DEFINITIONS.forEach((task) => {
      const isEnabled = Boolean(state.tasks[task.key]);
      const days = Number(state.intervals[task.key] ?? task.defaultDays);

      const row = document.createElement('div');
      row.className = `builder-task-row${isEnabled ? '' : ' disabled-task'}`;

      const switchLabel = document.createElement('label');
      switchLabel.className = 'toggle-switch';
      switchLabel.setAttribute('aria-label', `Toggle ${task.label}`);

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = isEnabled;

      const slider = document.createElement('span');
      slider.className = 'toggle-slider';

      switchLabel.appendChild(checkbox);
      switchLabel.appendChild(slider);

      const meta = document.createElement('div');
      meta.className = 'builder-task-meta';
      meta.innerHTML = `<span class="builder-task-name">${task.label} <span class="builder-task-key">${task.key}</span></span><span class="builder-task-desc">${task.desc}</span>`;

      const intervalWrap = document.createElement('label');
      intervalWrap.className = 'interval-control';

      const intervalInput = document.createElement('input');
      intervalInput.type = 'number';
      intervalInput.className = 'interval-input';
      intervalInput.min = '0';
      intervalInput.max = '90';
      intervalInput.step = '1';
      intervalInput.value = String(days);
      intervalInput.setAttribute('aria-label', `${task.label} throttle interval in days`);

      const unitSpan = document.createElement('span');
      unitSpan.textContent = days === 0 ? 'every run' : days === 1 ? 'day' : 'days';

      intervalWrap.appendChild(intervalInput);
      intervalWrap.appendChild(unitSpan);

      checkbox.addEventListener('change', () => {
        state.tasks[task.key] = checkbox.checked;
        row.classList.toggle('disabled-task', !checkbox.checked);
        clearPresetActive();
        updatePreview();
      });

      intervalInput.addEventListener('input', () => {
        const parsed = parseInt(intervalInput.value, 10);
        const clamped = Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(90, parsed));
        state.intervals[task.key] = clamped;
        unitSpan.textContent = clamped === 0 ? 'every run' : clamped === 1 ? 'day' : 'days';
        clearPresetActive();
        updatePreview();
      });

      row.appendChild(switchLabel);
      row.appendChild(meta);
      row.appendChild(intervalWrap);
      taskListEl.appendChild(row);
    });

    updatePreview();
  }

  function clearPresetActive() {
    presetBtns.forEach((b) => b.classList.remove('active'));
  }

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const presetKey = btn.getAttribute('data-preset');
      if (!PRESETS[presetKey]) return;
      state = PRESETS[presetKey]();
      clearPresetActive();
      btn.classList.add('active');
      renderControls();
    });
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      try {
        await copyToClipboard(buildJsonString());
        flashCopiedState(copyBtn, null, 'Copy JSON');
      } catch (err) {
        console.error('Failed to copy config JSON:', err);
      }
    });
  }

  if (downloadBtn) {
    downloadBtn.addEventListener('click', () => {
      const blob = new Blob([buildJsonString() + '\n'], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'winslopr.config.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state = PRESETS.default();
      clearPresetActive();
      const defaultBtn = presetBtns.find((b) => b.getAttribute('data-preset') === 'default');
      if (defaultBtn) defaultBtn.classList.add('active');
      renderControls();
    });
  }

  renderControls();
}

// --- Interactive Terminal Demo Switcher with Pause / Replay ---
function initTerminalDemo() {
  const playbackContainer = document.getElementById('terminal-playback');
  const typedCmdEl = document.getElementById('term-typed-cmd');
  const bodyEl = document.getElementById('terminal-body-stream');
  const titleEl = document.getElementById('terminal-window-title');
  const pauseBtn = document.getElementById('term-pause-btn');
  const replayBtn = document.getElementById('term-replay-btn');
  const scenarioBar = document.querySelector('.terminal-scenario-bar');
  const scenarioTabs = Array.from(document.querySelectorAll('.scenario-tab'));

  if (!playbackContainer || !typedCmdEl || !bodyEl) return;

  const SCENARIOS = {
    doctor: {
      title: 'PowerShell — Winslopr v26.10.0 (--doctor)',
      command: 'npx github:radday5/system-check-cli --doctor',
      steps: [
        { type: 'log', style: 'log-cyan', content: '=== Winslopr v26.10.0 :: Read-Only System Health Audit ===' },
        { type: 'wait', duration: 280 },
        { type: 'log', style: 'log-info', content: 'OS:       Windows 11 Pro 26H2 (Build 26300) | Uptime: 2d 14h' },
        { type: 'log', style: 'log-success', content: 'Security: Defender Real-Time ON | Firewall OK | Pending Reboot: No' },
        { type: 'log', style: 'log-success', content: 'Stability: 0 BSOD minidumps found in last 30 days' },
        { type: 'wait', duration: 320 },
        { type: 'log', style: 'log-purple', content: '[Storage & NVMe SMART Reliability]' },
        { type: 'log', style: 'log-success', content: '  [OK] NVMe0 Samsung 990 PRO 2TB   Wear: 1% | Temp: 39C | Errors: 0' },
        { type: 'log', style: 'log-success', content: '  [OK] NVMe1 WD_BLACK SN850X 2TB   Wear: 0% | Temp: 36C | Errors: 0' },
        { type: 'log', style: 'log-warning', content: '  [WARN] SATA0 WDC 1TB HDD         Uncorrected Read Errors: 2 (check backup)' },
        { type: 'wait', duration: 340 },
        { type: 'log', style: 'log-purple', content: '[GPU & Local AI Workstation]' },
        { type: 'log', style: 'log-cyan', content: '  [OK] GPU0  NVIDIA RTX 3080 Ti    12GB VRAM (1.4GB used) | CUDA 12.8 | 42C' },
        { type: 'log', style: 'log-success', content: '  [OK] Ollama http://localhost:11434 ONLINE (qwen2.5:32b-apex ready)' },
        { type: 'log', style: 'log-success', content: '  [OK] Docker/WSL2 Engine Healthy  | ext4.vhdx: 12.4 GB' },
        { type: 'wait', duration: 300 },
        { type: 'log', style: 'log-purple', content: '[Network Diagnostics]' },
        { type: 'log', style: 'log-success', content: '  [OK] DNS Lookup: 11ms | Link: 2.5 Gbps Full Duplex' },
        { type: 'wait', duration: 280 },
        { type: 'log', style: 'log-bold', content: 'HEALTH SCORE: 94 / 100 (EXCELLENT)  -- Tip: pass --json or --html to export' }
      ]
    },
    silent: {
      title: 'Administrator: PowerShell — Winslopr v26.10.0 (-s -y)',
      command: 'npx github:radday5/system-check-cli -s -y',
      steps: [
        { type: 'log', style: 'log-cyan', content: '=== Winslopr v26.10.0 :: Windows Slop Remover & Maintenance ===' },
        { type: 'log', style: 'log-success', content: '  [OK] Elevated Administrator shell verified.' },
        { type: 'log', style: 'log-subtle', content: '  State loaded from %LOCALAPPDATA%\\winslopr-state.json' },
        { type: 'wait', duration: 320 },
        { type: 'log', style: 'log-bold', content: 'Smart-Throttling Schedule:' },
        { type: 'log', style: 'log-success', content: '  [RUN]  slop        (Win 11 25H2/26H2 AI & Telemetry) -> Every run' },
        { type: 'log', style: 'log-success', content: '  [RUN]  cleanup     (Temp & DirectX Shaders)          -> 1d elapsed' },
        { type: 'log', style: 'log-success', content: '  [RUN]  dns         (Flush Resolver Cache)            -> Every run' },
        { type: 'log', style: 'log-subtle', content: '  [SKIP] sfc         (System File Checker)             -> Next in 11.2d' },
        { type: 'log', style: 'log-subtle', content: '  [SKIP] dism        (Component Store Health)          -> Next in 11.2d' },
        { type: 'wait', duration: 350 },
        { type: 'spinner', content: 'Snapshotting registry & removing Win 11 25H2/26H2 slop...', duration: 950 },
        { type: 'log', style: 'log-purple', content: '  [BACKUP] Snapshot saved -> %LOCALAPPDATA%\\winslopr-backups\\2026-11-28_14-15-02' },
        { type: 'log', style: 'log-success', content: '  [OK] Disabled Recall, Copilot, Click-to-Do, Notepad AI & Paint Cocreator.' },
        { type: 'log', style: 'log-success', content: '  [OK] Blocked Explorer AI Actions & Edge background RAM (~500MB freed).' },
        { type: 'wait', duration: 300 },
        { type: 'spinner', content: 'Purging Temp caches & flushing DNS...', duration: 750 },
        { type: 'log', style: 'log-success', content: '  [OK] Cleared Temp, shader cache & flushed DNS (CBS/DISM logs preserved).' },
        { type: 'log', style: 'log-bold', content: '=== MAINTENANCE COMPLETE in 3.24s ===' }
      ]
    },
    clean: {
      title: 'Administrator: PowerShell — Winslopr v26.10.0 (clean)',
      command: 'npx github:radday5/system-check-cli clean -s -y',
      steps: [
        { type: 'log', style: 'log-cyan', content: '=== Winslopr v26.10.0 :: Targeted Alias [clean] ===' },
        { type: 'log', style: 'log-info', content: 'Alias "clean" expanded -> cleanup, recyclebin, diskcleanup' },
        { type: 'wait', duration: 320 },
        { type: 'spinner', content: 'Cleaning User Temp, Windows Temp, thumbnails & DirectX shader caches...', duration: 900 },
        { type: 'log', style: 'log-success', content: '  [OK] Temp & DirectX Shader Cache purged (2.84 GB reclaimed).' },
        { type: 'wait', duration: 260 },
        { type: 'spinner', content: 'Emptying Recycle Bin across fixed drives...', duration: 650 },
        { type: 'log', style: 'log-success', content: '  [OK] Recycle Bin emptied (4.92 GB reclaimed).' },
        { type: 'wait', duration: 260 },
        { type: 'spinner', content: 'Running silent PowerShell Disk Cleanup (safe log mode)...', duration: 850 },
        { type: 'log', style: 'log-success', content: '  [OK] Pruned old CbsPersist logs (>7d); preserved active CBS.log & DISM logs.' },
        { type: 'log', style: 'log-success', content: '  [OK] Cleared WER crash reports & Delivery Optimization cache (1.35 GB).' },
        { type: 'log', style: 'log-bold', content: '=== CLEAN COMPLETE :: 9.11 GB Total Reclaimed ===' }
      ]
    },
    dryrun: {
      title: 'PowerShell — Winslopr v26.10.0 (--dry-run)',
      command: 'npx github:radday5/system-check-cli --dry-run -t slop cuttingEdge',
      steps: [
        { type: 'log', style: 'log-warning', content: '=== Winslopr v26.10.0 :: DRY-RUN MODE (Zero Changes Written) ===' },
        { type: 'wait', duration: 300 },
        { type: 'log', style: 'log-purple', content: '[DRY-RUN] Would export registry snapshot:' },
        { type: 'log', style: 'log-subtle', content: '  -> %LOCALAPPDATA%\\winslopr-backups\\<timestamp>\\slop-backup.reg' },
        { type: 'wait', duration: 260 },
        { type: 'log', style: 'log-cyan', content: '[DRY-RUN] Task: slop (Win 11 25H2/26H2 AI & Telemetry)' },
        { type: 'log', style: 'log-info', content: '  WOULD SET HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI DisableAIDataAnalysis=1' },
        { type: 'log', style: 'log-info', content: '  WOULD SET HKLM\\SOFTWARE\\Policies\\WindowsNotepad DisableAIFeatures=1' },
        { type: 'log', style: 'log-info', content: '  WOULD SET HKLM\\SOFTWARE\\Policies\\Microsoft\\Paint DisableCocreator=1' },
        { type: 'log', style: 'log-info', content: '  WOULD SET HKCU\\...\\Explorer\\Advanced ShowCopilotButton=0' },
        { type: 'wait', duration: 320 },
        { type: 'log', style: 'log-cyan', content: '[DRY-RUN] Task: cuttingEdge (Performance Tweaks)' },
        { type: 'log', style: 'log-info', content: '  WOULD SET NetworkThrottlingIndex = 0xFFFFFFFF (bypass media throttling)' },
        { type: 'log', style: 'log-info', content: '  WOULD RUN netsh int tcp set global autotuninglevel=normal ecncapability=enabled' },
        { type: 'wait', duration: 260 },
        { type: 'log', style: 'log-success', content: '  [OK] Dry-run finished: 0 registry keys modified, winslopr-state.json untouched.' },
        { type: 'log', style: 'log-bold', content: 'Remove --dry-run to apply (automatic --restore backup created on write).' }
      ]
    }
  };

  let activeScenarioKey = 'doctor';
  let isPaused = false;
  let runToken = 0;

  const cursor = document.createElement('span');
  cursor.className = 'terminal-cursor';
  cursor.setAttribute('aria-hidden', 'true');

  function updatePauseButton() {
    if (!pauseBtn) return;
    pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    pauseBtn.setAttribute('aria-pressed', String(isPaused));
    pauseBtn.classList.toggle('paused', isPaused);
  }

  async function waitPausable(ms, token) {
    const slice = 50;
    let elapsed = 0;
    while (elapsed < ms) {
      if (token !== runToken) return false;
      if (!isPaused) {
        elapsed += slice;
      }
      await new Promise((r) => setTimeout(r, slice));
    }
    return token === runToken;
  }

  function appendLine(text, styleClass) {
    const line = document.createElement('div');
    line.className = `terminal-line ${styleClass || ''}`;
    line.textContent = text;
    playbackContainer.insertBefore(line, cursor);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    return line;
  }

  function renderInstant(scenario) {
    typedCmdEl.textContent = scenario.command;
    playbackContainer.innerHTML = '';
    playbackContainer.appendChild(cursor);
    scenario.steps.forEach((step) => {
      if (step.type === 'log') {
        appendLine(step.content, step.style);
      }
    });
    bodyEl.scrollTop = 0;
  }

  async function playScenario(key) {
    const scenario = SCENARIOS[key] || SCENARIOS.doctor;
    activeScenarioKey = key;
    runToken += 1;
    const myToken = runToken;

    if (titleEl) titleEl.textContent = scenario.title;

    if (prefersReducedMotion()) {
      renderInstant(scenario);
      return;
    }

    typedCmdEl.textContent = '';
    playbackContainer.innerHTML = '';
    playbackContainer.appendChild(cursor);

    // Type command
    for (let i = 0; i < scenario.command.length; i += 1) {
      if (!(await waitPausable(22, myToken))) return;
      typedCmdEl.textContent += scenario.command[i];
    }

    if (!(await waitPausable(260, myToken))) return;

    const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

    for (const step of scenario.steps) {
      if (myToken !== runToken) return;

      if (step.type === 'log') {
        appendLine(step.content, step.style);
        if (!(await waitPausable(90, myToken))) return;
      } else if (step.type === 'wait') {
        if (!(await waitPausable(step.duration, myToken))) return;
      } else if (step.type === 'spinner') {
        const line = appendLine(`${spinnerFrames[0]} ${step.content}`, 'log-info');
        let frame = 0;
        let elapsed = 0;
        while (elapsed < step.duration) {
          if (myToken !== runToken) return;
          if (!isPaused) {
            frame = (frame + 1) % spinnerFrames.length;
            line.textContent = `${spinnerFrames[frame]} ${step.content}`;
            elapsed += 80;
          }
          await new Promise((r) => setTimeout(r, 80));
        }
        line.remove();
      }
    }
  }

  const selectScenarioTab = (tab) => {
    scenarioTabs.forEach((t) => {
      const active = t === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    isPaused = false;
    updatePauseButton();
    playScenario(tab.getAttribute('data-scenario'));
  };

  scenarioTabs.forEach((tab) => {
    tab.addEventListener('click', () => selectScenarioTab(tab));
  });

  bindTablistKeyboard(scenarioBar, scenarioTabs, selectScenarioTab);

  if (pauseBtn) {
    pauseBtn.addEventListener('click', () => {
      isPaused = !isPaused;
      updatePauseButton();
    });
  }

  if (replayBtn) {
    replayBtn.addEventListener('click', () => {
      isPaused = false;
      updatePauseButton();
      playScenario(activeScenarioKey);
    });
  }

  playScenario(activeScenarioKey);
}
