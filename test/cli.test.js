import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { DEFAULT_TASKS_CONFIG } from '../src/utils/config.js';
import {
    TASK_ALIASES,
    createCliParser,
    resolveRequestedTasks,
    shouldUseState,
    shouldApplyThrottle,
    isTaskThrottled,
} from '../src/utils/cli.js';
import {
    psPathToRegPath,
    sanitizeKeyFilename,
    createRegistrySnapshot,
    listSnapshots,
    restoreSnapshot,
} from '../src/utils/backup.js';
import {
    DISPLAY_ADAPTER_CLASS_GUID,
    buildSystemInfoScript,
    calculateFreePercent,
    formatSystemInfo,
} from '../src/tasks/systemInfo.js';
import { DISK_CLEANUP_SCRIPT } from '../src/tasks/cleanup.js';
import { WINDOWS_UPDATE_INSTALL_SCRIPT } from '../src/tasks/updates.js';
import {
    CUTTING_EDGE_CHECK_SCRIPT,
    isNetworkThrottlingDisabled,
    selectActionableFeatures,
} from '../src/tasks/cuttingEdge.js';
import { SLOP_REGISTRY_ENTRIES, buildSlopRemovalScript } from '../src/tasks/slop.js';
import {
    calculateHealthScore,
    formatDoctorJson,
    formatDoctorHtml,
    escapeHtml,
} from '../src/tasks/doctor.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const indexPath = path.join(repoRoot, 'index.js');

describe('CLI flag parsing & task resolution', () => {
    it('parses late-2026 CLI flags cleanly', () => {
        const parsed = createCliParser([
            '--dry-run',
            '--doctor',
            '--json',
            '--html', 'report.html',
            '--no-throttle',
            '--restore', 'latest',
            '-s', '-y', '-f',
            '-t', 'slop', 'dns',
        ], '26.10.0').exitProcess(false).parseSync();

        assert.equal(parsed.dryRun, true);
        assert.equal(parsed.doctor, true);
        assert.equal(parsed.json, true);
        assert.equal(parsed.html, 'report.html');
        assert.equal(parsed.noThrottle, true);
        assert.equal(parsed.restore, 'latest');
        assert.equal(parsed.silent, true);
        assert.equal(parsed.yes, true);
        assert.equal(parsed.force, true);
        assert.deepEqual(parsed.tasks, ['slop', 'dns']);
    });

    it('enforces --no-throttle skipping BOTH state reads/writes and throttling', () => {
        assert.equal(shouldUseState({ noThrottle: true }), false);
        assert.equal(shouldUseState({ 'no-throttle': true }), false);
        assert.equal(shouldUseState({ dryRun: true }), false);
        assert.equal(shouldUseState({ silent: true, force: false }), true);
        assert.equal(shouldUseState({ silent: true, force: true }), true);

        assert.equal(shouldApplyThrottle({ silent: true, force: false, noThrottle: false }), true);
        assert.equal(shouldApplyThrottle({ silent: true, force: true, noThrottle: false }), false);
        assert.equal(shouldApplyThrottle({ silent: true, force: false, noThrottle: true }), false);
    });

    it('evaluates task throttle intervals accurately', () => {
        const now = Date.parse('2026-11-28T12:00:00Z');
        const state = {
            sfc: '2026-11-25T12:00:00Z', // 3 days ago
            cleanup: '2026-11-20T12:00:00Z', // 8 days ago
        };
        const sfcCheck = isTaskThrottled('sfc', state, 14, now, true);
        assert.equal(sfcCheck.throttled, true);
        assert.equal(sfcCheck.daysLeft, '11.0');

        const cleanupCheck = isTaskThrottled('cleanup', state, 1, now, true);
        assert.equal(cleanupCheck.throttled, false);

        const bypassed = isTaskThrottled('sfc', state, 14, now, false);
        assert.equal(bypassed.throttled, false);
    });

    it('expands aliases and surfaces invalid tasks without silently succeeding', () => {
        const validKeys = Object.keys(DEFAULT_TASKS_CONFIG);
        const res = resolveRequestedTasks(['clean', 'slop', 'notARealTask', 'bad2'], validKeys, TASK_ALIASES);

        assert.deepEqual(res.tasksToRun, ['cleanup', 'recyclebin', 'diskcleanup', 'slop']);
        assert.deepEqual(res.unknownTasks, ['notARealTask', 'bad2']);

        const onlyInvalid = resolveRequestedTasks(['bogus'], validKeys, TASK_ALIASES);
        assert.deepEqual(onlyInvalid.tasksToRun, []);
        assert.deepEqual(onlyInvalid.unknownTasks, ['bogus']);
    });
});

describe('Confirmed CLI bug regression checks', () => {
    it('systemInfo uses Display Adapter GUID ({4d36e968-...}), per-GPU NVIDIA mapping, and guards disk.Size === 0', () => {
        assert.equal(DISPLAY_ADAPTER_CLASS_GUID, '{4d36e968-e325-11ce-bfc1-08002be10318}');
        const ps = buildSystemInfoScript();
        assert.ok(ps.includes('{4d36e968-e325-11ce-bfc1-08002be10318}'), 'Must query Display Adapters class GUID');
        assert.ok(!ps.includes('{4d36e972-e325-11ce-bfc1-08002be10318}'), 'Must NOT query Network Adapters class GUID');
        assert.ok(ps.includes('--query-gpu=name,memory.total'), 'Must map NVIDIA VRAM per-GPU by name');
        assert.ok(!ps.includes('Measure-Object -Maximum).Maximum\n'), 'Must not assign max VRAM across all NVIDIA GPUs');

        assert.equal(calculateFreePercent(0, 0), null);
        assert.equal(calculateFreePercent(50, 0), null);
        assert.equal(calculateFreePercent(100, -10), null);
        assert.equal(calculateFreePercent(250, 1000), 25.0);

        const formatted = formatSystemInfo({
            OS: { Caption: 'Windows 11 Pro', Version: '10.0.26300', BuildNumber: '26300' },
            CPU: { Name: 'Test CPU', NumberOfCores: 8, NumberOfLogicalProcessors: 16, MaxClockSpeed: 4200 },
            GPUs: [
                { Name: 'NVIDIA GeForce RTX 3080 Ti', AdapterRAM: 12288, DriverVersion: '566.14', DriverDate: '2026-10-01' },
                { Name: 'NVIDIA GeForce RTX 3060', AdapterRAM: 12288, DriverVersion: '566.14', DriverDate: '2026-10-01' },
            ],
            RAM: { TotalPhysicalMemory: 32, Speed: 3200, StickCount: 2 },
            Disks: [
                { DeviceID: 'C:', Size: 1000, FreeSpace: 500 },
                { DeviceID: 'Z:', Size: 0, FreeSpace: 0 },
            ],
            Motherboard: { Manufacturer: 'ASRock', Product: 'X99X Killer' },
        });
        assert.ok(!formatted.includes('NaN'), 'Formatted output must never contain NaN%');
        assert.ok(formatted.includes('Drive Z: Size: 0 GB, Free: 0 GB ('), 'Zero-size disk should render cleanly');
        assert.ok(formatted.includes('N/A'), 'Zero-size disk should show N/A');
        assert.ok(formatted.includes('12.0 GB'), 'VRAM should format cleanly in GB');
    });

    it('cleanup preserves active CBS.log and prunes 7-day CbsPersist archives', () => {
        assert.ok(!DISK_CLEANUP_SCRIPT.includes('Remove-Item -Path "$logsPath\\*"'), 'Must not wipe all of Windows\\Logs\\*');
        assert.ok(!DISK_CLEANUP_SCRIPT.includes('Remove-Item -Path "$env:SystemRoot\\Logs\\*"'), 'Must not wipe all of Windows\\Logs\\*');
        assert.ok(DISK_CLEANUP_SCRIPT.includes('CbsPersist_*.log'), 'Must still prune old CbsPersist_*.log archives');
        assert.ok(DISK_CLEANUP_SCRIPT.includes('AddDays(-7)'), 'Must preserve CBS archives newer than 7 days');
    });

    it('updates imports writeLog cleanly and accepts EULAs before installing Windows Updates', async () => {
        const updatesSource = await fs.readFile(path.join(repoRoot, 'src', 'tasks', 'updates.js'), 'utf8');
        assert.match(updatesSource, /import\s+\{[^}]*\bwriteLog\b[^}]*\}\s+from\s+'\.\.\/utils\/helpers\.js'/);
        assert.ok(WINDOWS_UPDATE_INSTALL_SCRIPT.includes('AcceptEula()'), 'Windows Update installer must accept pending EULAs');
        const eulaIdx = WINDOWS_UPDATE_INSTALL_SCRIPT.indexOf('AcceptEula()');
        const installIdx = WINDOWS_UPDATE_INSTALL_SCRIPT.indexOf('$installer.Install()');
        assert.ok(eulaIdx > -1 && installIdx > eulaIdx, 'AcceptEula() must run before $installer.Install()');
    });

    it('cuttingEdge never offers VBS as a toggle, checks -1 & 4294967295 for NetworkThrottlingIndex, and checks ECN', () => {
        assert.equal(isNetworkThrottlingDisabled(-1), true);
        assert.equal(isNetworkThrottlingDisabled(0xFFFFFFFF), true);
        assert.equal(isNetworkThrottlingDisabled(4294967295), true);
        assert.equal(isNetworkThrottlingDisabled(10), false);
        assert.equal(isNetworkThrottlingDisabled(null), false);

        const actionable = selectActionableFeatures([
            { Name: 'Virtualization-Based Security (VBS)', Status: 'Disabled', Actionable: false },
            { Name: 'DirectStorage (GPU-Accelerated Loading)', Status: 'Not Supported', Actionable: false },
            { Name: 'Hardware-Accelerated GPU Scheduling (HAGS)', Status: 'Disabled', Actionable: true, Registry: 'HKLM:\\...' },
            { Name: 'TCP Window Auto-Tuning & ECN', Status: 'Partial (ECN Disabled)', Actionable: true, Command: 'netsh ...' },
            { Name: 'Sudo for Windows', Status: 'Enabled', Actionable: true, Registry: 'HKLM:\\...' },
        ]);

        assert.equal(actionable.length, 2);
        assert.ok(actionable.every((f) => !f.Name.includes('VBS')), 'VBS must never be selected as actionable');
        assert.ok(actionable.some((f) => f.Name.includes('ECN')), 'Partial ECN status must be actionable');
        assert.ok(CUTTING_EDGE_CHECK_SCRIPT.includes('4294967295'), 'PowerShell check must match unsigned 4294967295');
        assert.ok(CUTTING_EDGE_CHECK_SCRIPT.includes('ECN Capability'), 'PowerShell check must inspect ECN Capability');
    });

    it('slop includes Win 11 25H2/26H2 AI policies (Notepad, Paint, Recall) and generates clean PS script', () => {
        const names = SLOP_REGISTRY_ENTRIES.map((e) => `${e.path}\\${e.name}`);
        assert.ok(names.some((n) => n.includes('WindowsNotepad\\DisableAIFeatures')));
        assert.ok(names.some((n) => n.includes('Policies\\Paint\\DisableCocreator')));
        assert.ok(names.some((n) => n.includes('Policies\\Paint\\DisableGenerativeFill')));
        assert.ok(names.some((n) => n.includes('Windows AI\\AllowRecallEnablement')));
        assert.ok(names.some((n) => n.includes('Windows AI\\TurnOffSavingSnapshots')));

        const ps = buildSlopRemovalScript();
        assert.ok(ps.includes('DisableAIFeatures'));
        assert.ok(ps.includes('DiagTrack'));
    });
});

describe('Registry snapshot & rollback (--restore)', () => {
    it('converts PowerShell registry paths and sanitizes filenames safely', () => {
        assert.equal(psPathToRegPath('HKCU:\\Software\\Policies\\Microsoft\\Windows'), 'HKCU\\Software\\Policies\\Microsoft\\Windows');
        assert.equal(psPathToRegPath('HKLM:\\SOFTWARE\\Microsoft\\Edge\\'), 'HKLM\\SOFTWARE\\Microsoft\\Edge');
        const fname = sanitizeKeyFilename('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows AI');
        assert.ok(fname.endsWith('.reg'));
        assert.ok(!fname.includes('\\') && !fname.includes(':'));
    });

    it('supports dry-run snapshots without writing to disk, plus create/list/restore with mocked execCommand', async () => {
        const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'winslopr-backup-test-'));
        try {
            // Dry-run must not create directories or call execCommand
            let called = false;
            const drySnap = await createRegistrySnapshot(
                ['HKCU:\\Software\\TestKey', 'HKCU:\\Software\\TestKey'],
                {
                    reason: 'slop',
                    dryRun: true,
                    baseDir: tmpBase,
                    execCommand: async () => { called = true; },
                }
            );
            assert.equal(drySnap.dryRun, true);
            assert.equal(drySnap.keys.length, 1);
            assert.equal(called, false);
            assert.deepEqual(await listSnapshots(tmpBase), []);

            // Real snapshot with mocked reg export writing dummy .reg file
            const exportedCalls = [];
            const realSnap = await createRegistrySnapshot(
                ['HKCU:\\Software\\TestKey1', 'HKLM:\\SOFTWARE\\MissingKey'],
                {
                    reason: 'slop',
                    dryRun: false,
                    baseDir: tmpBase,
                    execCommand: async (cmd, args) => {
                        exportedCalls.push([cmd, ...args]);
                        const key = args[1].replace(/^"|"$/g, '');
                        const outFile = args[2].replace(/^"|"$/g, '');
                        if (key.includes('MissingKey')) {
                            throw new Error('ERROR: The system was unable to find the specified registry key');
                        }
                        await fs.writeFile(outFile, 'Windows Registry Editor Version 5.00\r\n', 'utf8');
                        return { stdout: '', stderr: '' };
                    },
                }
            );
            assert.equal(realSnap.exportedCount, 1);
            assert.equal(realSnap.skippedCount, 1);
            assert.equal(exportedCalls.length, 2);

            const listed = await listSnapshots(tmpBase);
            assert.equal(listed.length, 1);
            assert.equal(listed[0].timestamp, realSnap.timestamp);
            assert.equal(listed[0].regFiles.length, 1);

            // Reject path traversal
            const traversal = await restoreSnapshot('..\\..\\Windows', { baseDir: tmpBase, dryRun: true });
            assert.equal(traversal.status, 'not_found');

            // Dry-run restore of 'latest'
            const restorePreview = await restoreSnapshot('latest', { baseDir: tmpBase, dryRun: true });
            assert.equal(restorePreview.status, 'dry_run');
            assert.equal(restorePreview.regFiles.length, 1);

            // Mocked real restore of 'latest'
            const importedFiles = [];
            const restored = await restoreSnapshot('latest', {
                baseDir: tmpBase,
                dryRun: false,
                execCommand: async (_cmd, args) => {
                    importedFiles.push(args[1].replace(/^"|"$/g, ''));
                    return { stdout: '', stderr: '' };
                },
            });
            assert.equal(restored.status, 'restored');
            assert.equal(restored.restoredCount, 1);
            assert.equal(importedFiles.length, 1);
        } finally {
            await fs.rm(tmpBase, { recursive: true, force: true });
        }
    });
});

describe('Doctor health scoring, JSON & HTML formatting', () => {
    const sampleReport = {
        meta: {
            tool: 'winslopr',
            version: '26.10.0',
            generatedAt: '2026-11-28T20:00:00.000Z',
            hostname: 'WORKSTATION-<01>',
            isAdmin: false,
            readOnly: true,
        },
        os: {
            caption: 'Microsoft Windows 11 Pro',
            displayVersion: '26H2',
            version: '10.0.26300',
            buildNumber: '26300',
            fullBuild: '26300.10075',
            uptimeHours: 24.5,
            pendingReboot: true,
            pendingRebootReasons: ['WindowsUpdate RebootRequired'],
        },
        minidumps: { count: 1, latest: '2026-11-20T01:00:00.000Z' },
        security: {
            defender: { available: true, antivirusEnabled: true, realTimeProtectionEnabled: true, signatureAgeDays: 1 },
            firewallProfiles: [
                { name: 'Domain', enabled: true },
                { name: 'Private', enabled: true },
                { name: 'Public', enabled: true },
            ],
        },
        storage: {
            volumes: [
                { deviceID: 'C:', volumeName: 'OS', sizeGB: 1000, freeGB: 450, freePercent: 45.0 },
                { deviceID: 'D:', volumeName: 'Scratch', sizeGB: 500, freeGB: 40, freePercent: 8.0 },
            ],
            physicalDisks: [
                {
                    friendlyName: 'Samsung 990 PRO 2TB',
                    mediaType: 'SSD',
                    busType: 'NVMe',
                    healthStatus: 'Healthy',
                    operationalStatus: 'OK',
                    sizeGB: 1863,
                    wearPercent: 2,
                    temperatureC: 38,
                    readErrorsUncorrected: 0,
                    writeErrorsUncorrected: 0,
                    powerOnHours: 1200,
                },
                {
                    friendlyName: 'WDC WD10EZEX',
                    mediaType: 'HDD',
                    busType: 'SATA',
                    healthStatus: 'Healthy',
                    operationalStatus: 'OK',
                    sizeGB: 931.5,
                    wearPercent: null,
                    temperatureC: 34,
                    readErrorsUncorrected: 2,
                    writeErrorsUncorrected: 0,
                    powerOnHours: 50406,
                },
            ],
            smartCounterAvailable: true,
        },
        aiDev: {
            gpus: [
                { name: 'NVIDIA GeForce RTX 4090', memoryTotalMB: 24576, memoryUsedMB: 1024, temperatureC: 42, driverVersion: '566.14', cudaVersion: '12.7', source: 'nvidia-smi' },
            ],
            cudaVersion: '12.7',
            ollama: { reachable: true, endpoint: 'http://127.0.0.1:11434', version: '0.6.2', modelCount: 3, latencyMs: 12 },
            docker: { installed: true, daemonRunning: true, version: '27.3.1' },
            wsl: { installed: true, distroCount: 1, distros: ['Ubuntu'] },
        },
        network: {
            adapters: [{ name: 'Ethernet', description: 'Intel I225-V', linkSpeed: '2.5 Gbps', physical: true }],
            dns: { ok: true, avgLatencyMs: 11.4, probes: [{ host: 'cloudflare.com', ok: true, latencyMs: 11.4 }] },
        },
    };

    it('computes health score, grade, and actionable findings', () => {
        const health = calculateHealthScore(sampleReport);
        // 100 - 5 (pending reboot) - 10 (1 minidump) - 15 (D: <10% free) - 15 (WDC 2 uncorrected read errors) = 55
        assert.equal(health.score, 55);
        assert.equal(health.grade, 'F');
        assert.equal(health.status, 'Critical');
        assert.ok(health.findings.some((f) => f.category === 'SMART' && f.message.includes('WDC WD10EZEX')));
        assert.ok(health.findings.some((f) => f.category === 'Storage' && f.message.includes('Drive D:')));
    });

    it('formats valid JSON and XSS-escaped standalone HTML', () => {
        const report = { ...sampleReport, health: calculateHealthScore(sampleReport) };
        const jsonStr = formatDoctorJson(report);
        const parsed = JSON.parse(jsonStr);
        assert.equal(parsed.meta.version, '26.10.0');
        assert.equal(parsed.health.score, 55);

        const html = formatDoctorHtml(report);
        assert.ok(html.startsWith('<!DOCTYPE html>'));
        assert.ok(html.includes('WORKSTATION-&lt;01&gt;'), 'HTML output must escape special characters');
        assert.ok(html.includes('Samsung 990 PRO 2TB'));
        assert.ok(html.includes('RTX 4090'));
        assert.equal(escapeHtml('<script>"test"</script>'), '&lt;script&gt;&quot;test&quot;&lt;/script&gt;');
    });
});

describe('End-to-end CLI smoke checks', () => {
    it('prints help with new v26.10.0 flags and --version returns 26.10.0', async () => {
        const { stdout: helpOut } = await execFileAsync(process.execPath, [indexPath, '--help']);
        assert.ok(helpOut.includes('--doctor'));
        assert.ok(helpOut.includes('--dry-run'));
        assert.ok(helpOut.includes('--restore'));
        assert.ok(helpOut.includes('--no-throttle'));
        assert.ok(helpOut.includes('--json'));
        assert.ok(helpOut.includes('--html'));

        const { stdout: verOut } = await execFileAsync(process.execPath, [indexPath, '--version']);
        assert.equal(verOut.trim(), '26.10.0');
    });

    if (process.platform === 'win32') {
        it('warns and exits non-zero on invalid task names', async () => {
            await assert.rejects(
                execFileAsync(process.execPath, [indexPath, '-t', 'definitely_invalid_task']),
                (err) => {
                    assert.equal(err.code, 1);
                    const combined = `${err.stdout}\n${err.stderr}`;
                    assert.ok(combined.includes('Unknown task(s): definitely_invalid_task'));
                    assert.ok(combined.includes('Valid tasks:'));
                    return true;
                }
            );
        });

        it('runs --dry-run preview cleanly without requiring Admin or mutating state', async () => {
            const { stdout } = await execFileAsync(process.execPath, [indexPath, '--dry-run', '-t', 'slop', 'dns']);
            assert.ok(stdout.includes('Winslopr v26.10.0'));
            assert.ok(stdout.includes('[DRY-RUN'));
            assert.ok(stdout.includes('DRY-RUN PREVIEW COMPLETE'));
        });
    }
});
