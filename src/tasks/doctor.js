import dns from 'dns/promises';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { performance } from 'perf_hooks';
import { execFile } from 'child_process';
import { promisify } from 'util';
import chalk from 'chalk';
import ora from 'ora';
import { isAdmin, runPowerShell, writeLog } from '../utils/helpers.js';
import { calculateFreePercent } from './systemInfo.js';

const execFileAsync = promisify(execFile);

function toArray(value) {
    if (Array.isArray(value)) return value;
    if (value === null || value === undefined) return [];
    return [value];
}

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function buildDoctorPowerShellScript() {
    return `
        $ErrorActionPreference = "SilentlyContinue"

        # 1. OS, Build, Uptime & Pending Reboot
        $os = Get-CimInstance -ClassName Win32_OperatingSystem
        $cv = Get-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion" -ErrorAction SilentlyContinue
        $ubr = if ($cv -and $null -ne $cv.UBR) { [int]$cv.UBR } else { $null }
        $displayVersion = if ($cv -and $cv.DisplayVersion) { $cv.DisplayVersion } else { "" }
        $uptimeHours = 0
        if ($os -and $os.LastBootUpTime) {
            $uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
        }
        $cbsReboot = Test-Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending"
        $wuReboot = Test-Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired"
        $rebootReasons = @()
        if ($cbsReboot) { $rebootReasons += "CBS RebootPending" }
        if ($wuReboot) { $rebootReasons += "WindowsUpdate RebootRequired" }

        # 2. BSOD Minidumps
        $minidumpDir = Join-Path $env:SystemRoot "Minidump"
        $minidumpCount = 0
        $latestMinidump = $null
        if (Test-Path $minidumpDir) {
            $dmps = @(Get-ChildItem -Path $minidumpDir -Filter "*.dmp" -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
            $minidumpCount = $dmps.Count
            if ($dmps.Count -gt 0) {
                $latestMinidump = $dmps[0].LastWriteTime.ToString("o")
            }
        }

        # 3. Security: Windows Defender & Firewall
        $defender = @{
            Available = $false
            AntivirusEnabled = $null
            RealTimeProtectionEnabled = $null
            SignatureAgeDays = $null
        }
        try {
            $mp = Get-MpComputerStatus -ErrorAction Stop
            if ($mp) {
                $defender.Available = $true
                $defender.AntivirusEnabled = [bool]$mp.AntivirusEnabled
                $defender.RealTimeProtectionEnabled = [bool]$mp.RealTimeProtectionEnabled
                $defender.SignatureAgeDays = if ($null -ne $mp.AntivirusSignatureAge) { [int]$mp.AntivirusSignatureAge } else { $null }
            }
        } catch {}

        $firewallProfiles = @()
        try {
            $fw = @(Get-NetFirewallProfile -ErrorAction Stop)
            foreach ($p in $fw) {
                $firewallProfiles += @{
                    Name = $p.Name
                    Enabled = [bool]$p.Enabled
                }
            }
        } catch {}

        # 4. Storage: Logical Volumes & Physical Disks + NVMe SMART Reliability
        $volumes = @()
        foreach ($d in @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DriveType=3")) {
            $sizeGb = if ($d.Size) { [math]::Round($d.Size / 1GB, 1) } else { 0 }
            $freeGb = if ($d.FreeSpace) { [math]::Round($d.FreeSpace / 1GB, 1) } else { 0 }
            $volumes += @{
                DeviceID = $d.DeviceID
                VolumeName = $d.VolumeName
                SizeGB = $sizeGb
                FreeGB = $freeGb
            }
        }

        $physicalDisks = @()
        $smartCounterAvailable = $false
        try {
            $pDisks = @(Get-PhysicalDisk -ErrorAction Stop)
            foreach ($pd in $pDisks) {
                $wear = $null
                $temp = $null
                $readErr = $null
                $writeErr = $null
                $powerOnHours = $null
                try {
                    $rel = $pd | Get-StorageReliabilityCounter -ErrorAction Stop
                    if ($rel) {
                        if ($null -ne $rel.Wear -or $null -ne $rel.Temperature -or $null -ne $rel.PowerOnHours -or $null -ne $rel.ReadErrorsUncorrected) {
                            $smartCounterAvailable = $true
                        }
                        if ($null -ne $rel.Wear) { $wear = [int]$rel.Wear }
                        if ($null -ne $rel.Temperature) { $temp = [int]$rel.Temperature }
                        if ($null -ne $rel.ReadErrorsUncorrected) { $readErr = [int64]$rel.ReadErrorsUncorrected }
                        if ($null -ne $rel.WriteErrorsUncorrected) { $writeErr = [int64]$rel.WriteErrorsUncorrected }
                        if ($null -ne $rel.PowerOnHours) { $powerOnHours = [int64]$rel.PowerOnHours }
                    }
                } catch {}

                $physicalDisks += @{
                    FriendlyName = $pd.FriendlyName
                    MediaType = "$($pd.MediaType)"
                    BusType = "$($pd.BusType)"
                    HealthStatus = "$($pd.HealthStatus)"
                    OperationalStatus = "$($pd.OperationalStatus)"
                    SizeGB = if ($pd.Size) { [math]::Round($pd.Size / 1GB, 1) } else { 0 }
                    WearPercent = $wear
                    TemperatureC = $temp
                    ReadErrorsUncorrected = $readErr
                    WriteErrorsUncorrected = $writeErr
                    PowerOnHours = $powerOnHours
                }
            }
        } catch {}

        # 5. GPUs (nvidia-smi per-GPU VRAM/temp/CUDA + WMI fallback)
        $nvidiaGpus = @()
        $cudaVersion = $null
        $nvsmiPaths = @(
            "nvidia-smi.exe",
            "$env:ProgramFiles\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe",
            "$env:SystemRoot\\System32\\nvidia-smi.exe"
        )
        foreach ($nvPath in $nvsmiPaths) {
            try {
                $nvCsv = & $nvPath --query-gpu=name,memory.total,memory.used,temperature.gpu,driver_version --format=csv,noheader,nounits 2>$null
                if ($LASTEXITCODE -eq 0 -and $nvCsv) {
                    $nvHeader = (& $nvPath 2>$null) -join "\`n"
                    if ($nvHeader -match "CUDA(?:\\s+UMD)?\\s+Version:\\s*([0-9\\.]+)") {
                        $cudaVersion = $Matches[1]
                    }
                    foreach ($line in ($nvCsv -split "\\r?\\n" | Where-Object { $_.Trim() -ne "" })) {
                        $parts = $line -split ","
                        if ($parts.Count -ge 5) {
                            $tempVal = $null
                            if ($parts[3] -match "([0-9]+(?:\\.[0-9]+)?)") {
                                $tempVal = [math]::Round([double]$Matches[1], 1)
                            }
                            $nvidiaGpus += @{
                                Name = $parts[0].Trim()
                                MemoryTotalMB = [int64]($parts[1] -replace "[^\\d]", "")
                                MemoryUsedMB = [int64]($parts[2] -replace "[^\\d]", "")
                                TemperatureC = $tempVal
                                DriverVersion = $parts[4].Trim()
                                CudaVersion = $cudaVersion
                                Source = "nvidia-smi"
                            }
                        }
                    }
                    if ($nvidiaGpus.Count -gt 0) { break }
                }
            } catch {}
        }

        $wmiGpus = @()
        foreach ($g in @(Get-CimInstance -ClassName Win32_VideoController)) {
            $wmiGpus += @{
                Name = $g.Name
                MemoryTotalMB = if ($g.AdapterRAM) { [int64]($g.AdapterRAM / 1MB) } else { 0 }
                DriverVersion = $g.DriverVersion
                Source = "WMI"
            }
        }

        # 6. Active Network Adapters
        $adapters = @()
        try {
            $upAdapters = @(Get-NetAdapter -ErrorAction Stop | Where-Object { $_.Status -eq 'Up' })
            foreach ($a in $upAdapters) {
                $adapters += @{
                    Name = $a.Name
                    InterfaceDescription = $a.InterfaceDescription
                    LinkSpeed = $a.LinkSpeed
                    Physical = [bool]($a.HardwareInterface)
                }
            }
        } catch {}

        $payload = @{
            OS = @{
                Caption = if ($os) { $os.Caption } else { "Windows" }
                DisplayVersion = $displayVersion
                Version = if ($os) { $os.Version } else { "" }
                BuildNumber = if ($os) { $os.BuildNumber } else { "" }
                FullBuild = if ($os -and $null -ne $ubr) { "$($os.BuildNumber).$ubr" } elseif ($os) { "$($os.BuildNumber)" } else { "" }
                UptimeHours = $uptimeHours
                PendingReboot = ($rebootReasons.Count -gt 0)
                PendingRebootReasons = $rebootReasons
            }
            Minidumps = @{
                Count = $minidumpCount
                Latest = $latestMinidump
            }
            Security = @{
                Defender = $defender
                FirewallProfiles = $firewallProfiles
            }
            Storage = @{
                Volumes = $volumes
                PhysicalDisks = $physicalDisks
                SmartCounterAvailable = $smartCounterAvailable
            }
            GPU = @{
                Nvidia = $nvidiaGpus
                Wmi = $wmiGpus
                CudaVersion = $cudaVersion
            }
            Network = @{
                Adapters = $adapters
            }
        }

        $payload | ConvertTo-Json -Depth 6 -Compress
    `;
}

async function checkOllama(url = 'http://127.0.0.1:11434') {
    const start = performance.now();
    try {
        const versionRes = await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(1200) });
        if (!versionRes.ok) {
            return { reachable: false, endpoint: url, statusCode: versionRes.status, version: null, modelCount: null, latencyMs: Math.round(performance.now() - start) };
        }
        const versionData = await versionRes.json().catch(() => ({}));
        let modelCount = null;
        try {
            const tagsRes = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(1200) });
            if (tagsRes.ok) {
                const tagsData = await tagsRes.json().catch(() => ({}));
                if (Array.isArray(tagsData.models)) {
                    modelCount = tagsData.models.length;
                }
            }
        } catch {
            // Optional tag count
        }
        return {
            reachable: true,
            endpoint: url,
            version: versionData.version || 'unknown',
            modelCount,
            latencyMs: Math.round(performance.now() - start),
        };
    } catch {
        return { reachable: false, endpoint: url, version: null, modelCount: null, latencyMs: null };
    }
}

async function checkDocker() {
    try {
        const { stdout: verOut } = await execFileAsync('docker', ['--version'], { timeout: 2000, windowsHide: true });
        const versionMatch = verOut.match(/Docker version ([^,\s]+)/i);
        const cliVersion = versionMatch ? versionMatch[1] : verOut.trim();

        try {
            const { stdout: infoOut } = await execFileAsync('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 2500, windowsHide: true });
            return { installed: true, daemonRunning: true, version: infoOut.trim() || cliVersion };
        } catch {
            return { installed: true, daemonRunning: false, version: cliVersion };
        }
    } catch {
        return { installed: false, daemonRunning: false, version: null };
    }
}

async function checkWsl() {
    try {
        const { stdout } = await execFileAsync('wsl.exe', ['--list', '--quiet'], { timeout: 2500, windowsHide: true });
        const cleaned = stdout.replace(/\u0000/g, '');
        const distros = cleaned
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
        return { installed: true, distroCount: distros.length, distros };
    } catch {
        return { installed: false, distroCount: 0, distros: [] };
    }
}

async function checkDnsLatency(hosts = ['cloudflare.com', 'github.com']) {
    const results = await Promise.all(hosts.map(async (host) => {
        const start = performance.now();
        try {
            const res = await dns.lookup(host);
            return {
                host,
                ok: true,
                address: res.address,
                latencyMs: Number((performance.now() - start).toFixed(1)),
            };
        } catch (err) {
            return {
                host,
                ok: false,
                error: err.code || err.message,
                latencyMs: null,
            };
        }
    }));
    const okTimes = results.filter((r) => r.ok && r.latencyMs !== null).map((r) => r.latencyMs);
    const avgLatencyMs = okTimes.length > 0
        ? Number((okTimes.reduce((a, b) => a + b, 0) / okTimes.length).toFixed(1))
        : null;
    return { ok: okTimes.length > 0, avgLatencyMs, probes: results };
}

export function calculateHealthScore(report) {
    let score = 100;
    const findings = [];

    // Pending Reboot
    if (report.os?.pendingReboot) {
        score -= 5;
        findings.push({
            severity: 'warn',
            category: 'OS',
            message: `Pending Windows reboot detected (${(report.os.pendingRebootReasons || []).join(', ') || 'system update'}).`,
        });
    }

    // BSOD Minidumps
    const dumpCount = report.minidumps?.count || 0;
    if (dumpCount > 0) {
        score -= dumpCount >= 3 ? 15 : 10;
        findings.push({
            severity: dumpCount >= 3 ? 'critical' : 'warn',
            category: 'Stability',
            message: `${dumpCount} BSOD minidump(s) found in C:\\Windows\\Minidump${report.minidumps?.latest ? ` (latest: ${report.minidumps.latest})` : ''}.`,
        });
    }

    // Security: Defender & Firewall
    const defender = report.security?.defender;
    if (defender?.available) {
        if (defender.realTimeProtectionEnabled === false) {
            score -= 20;
            findings.push({
                severity: 'critical',
                category: 'Security',
                message: 'Windows Defender Real-Time Protection is disabled.',
            });
        }
        if (typeof defender.signatureAgeDays === 'number' && defender.signatureAgeDays > 7) {
            score -= 5;
            findings.push({
                severity: 'warn',
                category: 'Security',
                message: `Windows Defender definitions are ${defender.signatureAgeDays} day(s) old.`,
            });
        }
    }

    const fwProfiles = toArray(report.security?.firewallProfiles);
    const disabledFw = fwProfiles.filter((p) => p.enabled === false).map((p) => p.name);
    if (disabledFw.length > 0) {
        score -= 10;
        findings.push({
            severity: 'warn',
            category: 'Security',
            message: `Windows Firewall disabled for profile(s): ${disabledFw.join(', ')}.`,
        });
    }

    // Storage: Logical Volume Free Space
    for (const vol of toArray(report.storage?.volumes)) {
        const freePct = calculateFreePercent(vol.freeGB, vol.sizeGB);
        if (freePct !== null) {
            if (freePct < 10) {
                score -= 15;
                findings.push({
                    severity: 'critical',
                    category: 'Storage',
                    message: `Drive ${vol.deviceID} is critically low on space (${vol.freeGB} GB free / ${freePct}%).`,
                });
            } else if (freePct < 20) {
                score -= 5;
                findings.push({
                    severity: 'warn',
                    category: 'Storage',
                    message: `Drive ${vol.deviceID} is running low on space (${vol.freeGB} GB free / ${freePct}%).`,
                });
            }
        }
    }

    // Storage: Physical Disk SMART Reliability
    for (const disk of toArray(report.storage?.physicalDisks)) {
        if (disk.healthStatus && disk.healthStatus.toLowerCase() !== 'healthy') {
            score -= 20;
            findings.push({
                severity: 'critical',
                category: 'SMART',
                message: `Disk "${disk.friendlyName}" reports HealthStatus=${disk.healthStatus}.`,
            });
        }
        if (typeof disk.readErrorsUncorrected === 'number' && disk.readErrorsUncorrected > 0) {
            score -= 15;
            findings.push({
                severity: 'warn',
                category: 'SMART',
                message: `Disk "${disk.friendlyName}" has ${disk.readErrorsUncorrected} uncorrected read error(s) — verify backups.`,
            });
        }
        if (typeof disk.writeErrorsUncorrected === 'number' && disk.writeErrorsUncorrected > 0) {
            score -= 15;
            findings.push({
                severity: 'warn',
                category: 'SMART',
                message: `Disk "${disk.friendlyName}" has ${disk.writeErrorsUncorrected} uncorrected write error(s).`,
            });
        }
        if (typeof disk.wearPercent === 'number' && disk.wearPercent >= 80) {
            score -= 10;
            findings.push({
                severity: 'warn',
                category: 'SMART',
                message: `NVMe/SSD "${disk.friendlyName}" wear is at ${disk.wearPercent}%.`,
            });
        }
        if (typeof disk.temperatureC === 'number' && disk.temperatureC >= 65) {
            score -= 5;
            findings.push({
                severity: 'warn',
                category: 'SMART',
                message: `Disk "${disk.friendlyName}" temperature is elevated (${disk.temperatureC}°C).`,
            });
        }
    }

    // Elevated-only informational note
    if (!report.meta?.isAdmin && report.storage?.smartCounterAvailable === false) {
        findings.push({
            severity: 'info',
            category: 'Permissions',
            message: 'Running without Administrator rights — NVMe/disk SMART reliability counters may require an elevated terminal.',
        });
    }

    // Network DNS
    if (report.network?.dns && report.network.dns.ok === false) {
        score -= 15;
        findings.push({
            severity: 'critical',
            category: 'Network',
            message: 'DNS resolution failed for external health check hosts.',
        });
    }

    score = Math.max(0, Math.min(100, score));
    let grade = 'F';
    let status = 'Critical';
    if (score >= 90) {
        grade = 'A';
        status = 'Healthy';
    } else if (score >= 80) {
        grade = 'B';
        status = 'Good';
    } else if (score >= 70) {
        grade = 'C';
        status = 'Fair';
    } else if (score >= 60) {
        grade = 'D';
        status = 'Needs Attention';
    }

    return { score, grade, status, findings };
}

export async function collectDoctorReport(version = '26.10.0') {
    const [elevated, psResult, ollama, docker, wsl, dnsCheck] = await Promise.all([
        isAdmin(),
        runPowerShell(buildDoctorPowerShellScript()),
        checkOllama(),
        checkDocker(),
        checkWsl(),
        checkDnsLatency(),
    ]);

    const jsonMatch = psResult.stdout.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
        throw new Error('Failed to parse diagnostic JSON from PowerShell.');
    }
    let raw;
    try {
        raw = JSON.parse(jsonMatch[0]);
    } catch (err) {
        throw new Error(`Malformed diagnostic JSON from PowerShell: ${err.message}`);
    }

    const volumes = toArray(raw.Storage?.Volumes).map((v) => ({
        deviceID: v.DeviceID,
        volumeName: v.VolumeName || '',
        sizeGB: Number(v.SizeGB) || 0,
        freeGB: Number(v.FreeGB) || 0,
        freePercent: calculateFreePercent(Number(v.FreeGB) || 0, Number(v.SizeGB) || 0),
    }));

    const physicalDisks = toArray(raw.Storage?.PhysicalDisks).map((d) => ({
        friendlyName: d.FriendlyName,
        mediaType: d.MediaType,
        busType: d.BusType,
        healthStatus: d.HealthStatus,
        operationalStatus: d.OperationalStatus,
        sizeGB: Number(d.SizeGB) || 0,
        wearPercent: d.WearPercent ?? null,
        temperatureC: d.TemperatureC ?? null,
        readErrorsUncorrected: d.ReadErrorsUncorrected ?? null,
        writeErrorsUncorrected: d.WriteErrorsUncorrected ?? null,
        powerOnHours: d.PowerOnHours ?? null,
    }));

    const nvidiaGpus = toArray(raw.GPU?.Nvidia).map((g) => ({
        name: g.Name,
        memoryTotalMB: Number(g.MemoryTotalMB) || 0,
        memoryUsedMB: Number(g.MemoryUsedMB) || 0,
        temperatureC: g.TemperatureC ?? null,
        driverVersion: g.DriverVersion || 'Unknown',
        cudaVersion: g.CudaVersion || raw.GPU?.CudaVersion || null,
        source: 'nvidia-smi',
    }));

    const wmiGpus = toArray(raw.GPU?.Wmi).map((g) => ({
        name: g.Name,
        memoryTotalMB: Number(g.MemoryTotalMB) || 0,
        memoryUsedMB: null,
        temperatureC: null,
        driverVersion: g.DriverVersion || 'Unknown',
        cudaVersion: null,
        source: 'WMI',
    }));

    const gpus = nvidiaGpus.length > 0 ? nvidiaGpus : wmiGpus;

    const firewallProfiles = toArray(raw.Security?.FirewallProfiles).map((p) => ({
        name: p.Name,
        enabled: Boolean(p.Enabled),
    }));

    const adapters = toArray(raw.Network?.Adapters).map((a) => ({
        name: a.Name,
        description: a.InterfaceDescription,
        linkSpeed: a.LinkSpeed,
        physical: Boolean(a.Physical),
    }));

    const report = {
        meta: {
            tool: 'winslopr',
            version,
            generatedAt: new Date().toISOString(),
            hostname: os.hostname(),
            isAdmin: elevated,
            readOnly: true,
        },
        os: {
            caption: raw.OS?.Caption || 'Windows',
            displayVersion: raw.OS?.DisplayVersion || '',
            version: raw.OS?.Version || '',
            buildNumber: raw.OS?.BuildNumber || '',
            fullBuild: raw.OS?.FullBuild || raw.OS?.BuildNumber || '',
            uptimeHours: Number(raw.OS?.UptimeHours) || 0,
            pendingReboot: Boolean(raw.OS?.PendingReboot),
            pendingRebootReasons: toArray(raw.OS?.PendingRebootReasons),
        },
        minidumps: {
            count: Number(raw.Minidumps?.Count) || 0,
            latest: raw.Minidumps?.Latest || null,
        },
        security: {
            defender: {
                available: Boolean(raw.Security?.Defender?.Available),
                antivirusEnabled: raw.Security?.Defender?.AntivirusEnabled ?? null,
                realTimeProtectionEnabled: raw.Security?.Defender?.RealTimeProtectionEnabled ?? null,
                signatureAgeDays: raw.Security?.Defender?.SignatureAgeDays ?? null,
            },
            firewallProfiles,
        },
        storage: {
            volumes,
            physicalDisks,
            smartCounterAvailable: Boolean(raw.Storage?.SmartCounterAvailable),
        },
        aiDev: {
            gpus,
            cudaVersion: raw.GPU?.CudaVersion || null,
            ollama,
            docker,
            wsl,
        },
        network: {
            adapters,
            dns: dnsCheck,
        },
    };

    report.health = calculateHealthScore(report);
    return report;
}

export function formatDoctorJson(report) {
    return JSON.stringify(report, null, 2);
}

export function formatDoctorHtml(report) {
    const score = report.health?.score ?? 0;
    const grade = report.health?.grade ?? '?';
    const status = report.health?.status ?? 'Unknown';
    const scoreColor = score >= 90 ? '#22c55e' : score >= 75 ? '#eab308' : '#ef4444';

    const findingsHtml = toArray(report.health?.findings).length > 0
        ? toArray(report.health.findings)
            .map((f) => {
                const badge = f.severity === 'critical' ? '#ef4444' : f.severity === 'warn' ? '#eab308' : '#38bdf8';
                return `<li><span class="badge" style="background:${badge}">${escapeHtml(f.severity.toUpperCase())}</span> <strong>${escapeHtml(f.category)}:</strong> ${escapeHtml(f.message)}</li>`;
            })
            .join('\n')
        : '<li class="ok">All checks passed with zero warnings.</li>';

    const diskRows = toArray(report.storage?.physicalDisks)
        .map((d) => `
            <tr>
                <td>${escapeHtml(d.friendlyName)}</td>
                <td>${escapeHtml(d.mediaType)} / ${escapeHtml(d.busType)}</td>
                <td>${escapeHtml(d.healthStatus)}</td>
                <td>${d.wearPercent !== null ? `${escapeHtml(d.wearPercent)}%` : 'N/A'}</td>
                <td>${d.temperatureC !== null ? `${escapeHtml(d.temperatureC)}&deg;C` : 'N/A'}</td>
                <td>${d.readErrorsUncorrected !== null ? escapeHtml(d.readErrorsUncorrected) : 'N/A'}</td>
                <td>${d.powerOnHours !== null ? `${escapeHtml(d.powerOnHours)}h` : 'N/A'}</td>
            </tr>`)
        .join('');

    const volRows = toArray(report.storage?.volumes)
        .map((v) => `
            <tr>
                <td>${escapeHtml(v.deviceID)} ${escapeHtml(v.volumeName)}</td>
                <td>${escapeHtml(v.sizeGB)} GB</td>
                <td>${escapeHtml(v.freeGB)} GB</td>
                <td>${v.freePercent !== null ? `${escapeHtml(v.freePercent)}%` : 'N/A'}</td>
            </tr>`)
        .join('');

    const gpuRows = toArray(report.aiDev?.gpus)
        .map((g) => `
            <tr>
                <td>${escapeHtml(g.name)}</td>
                <td>${g.memoryTotalMB >= 1024 ? `${(g.memoryTotalMB / 1024).toFixed(1)} GB` : `${escapeHtml(g.memoryTotalMB)} MB`}</td>
                <td>${g.memoryUsedMB !== null ? `${escapeHtml(g.memoryUsedMB)} MB` : 'N/A'}</td>
                <td>${g.temperatureC !== null ? `${escapeHtml(g.temperatureC)}&deg;C` : 'N/A'}</td>
                <td>${escapeHtml(g.driverVersion)}${g.cudaVersion ? ` (CUDA ${escapeHtml(g.cudaVersion)})` : ''}</td>
            </tr>`)
        .join('');

    const adapterRows = toArray(report.network?.adapters)
        .map((a) => `<li><strong>${escapeHtml(a.name)}</strong> — ${escapeHtml(a.description)} (${escapeHtml(a.linkSpeed)})</li>`)
        .join('') || '<li>No active adapters detected</li>';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Winslopr Doctor Report — ${escapeHtml(report.meta?.hostname || 'Windows')}</title>
<style>
  :root { color-scheme: dark; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b1120; color: #e2e8f0; margin: 0; padding: 24px; line-height: 1.5; }
  .wrap { max-width: 1080px; margin: 0 auto; }
  header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; border-bottom: 1px solid #1e293b; padding-bottom: 16px; margin-bottom: 24px; }
  .score-box { display: flex; align-items: center; gap: 14px; background: #111827; border: 1px solid #1e293b; border-radius: 12px; padding: 12px 20px; }
  .score-num { font-size: 2rem; font-weight: 800; color: ${scoreColor}; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 24px; }
  .card { background: #111827; border: 1px solid #1e293b; border-radius: 12px; padding: 18px; }
  h1 { margin: 0; font-size: 1.5rem; color: #38bdf8; }
  h2 { margin: 0 0 12px; font-size: 1.05rem; color: #93c5fd; }
  .meta { color: #94a3b8; font-size: 0.9rem; }
  ul { padding-left: 18px; margin: 0; }
  li { margin-bottom: 6px; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 999px; color: #0b1120; font-weight: 700; font-size: 0.72rem; margin-right: 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #1e293b; }
  th { color: #94a3b8; font-weight: 600; }
  .ok { color: #22c55e; }
  footer { margin-top: 28px; color: #64748b; font-size: 0.85rem; text-align: center; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Winslopr v${escapeHtml(report.meta?.version)} — Doctor Health Audit</h1>
      <div class="meta">Host: ${escapeHtml(report.meta?.hostname)} &bull; Generated: ${escapeHtml(report.meta?.generatedAt)} &bull; Mode: Read-Only (${report.meta?.isAdmin ? 'Elevated' : 'Standard User'})</div>
    </div>
    <div class="score-box">
      <div class="score-num">${escapeHtml(score)}/100</div>
      <div><strong>Grade ${escapeHtml(grade)}</strong><div class="meta">${escapeHtml(status)}</div></div>
    </div>
  </header>

  <section class="card" style="margin-bottom:24px;">
    <h2>Findings &amp; Recommendations</h2>
    <ul>${findingsHtml}</ul>
  </section>

  <div class="grid">
    <section class="card">
      <h2>Operating System</h2>
      <p><strong>${escapeHtml(report.os?.caption)}</strong><br>
      Release: ${escapeHtml(report.os?.displayVersion || 'N/A')} (Build ${escapeHtml(report.os?.fullBuild)})<br>
      Uptime: ${escapeHtml(report.os?.uptimeHours)} hrs<br>
      Pending Reboot: ${report.os?.pendingReboot ? 'Yes' : 'No'}<br>
      BSOD Minidumps: ${escapeHtml(report.minidumps?.count ?? 0)}</p>
    </section>

    <section class="card">
      <h2>Security</h2>
      <p>Defender Real-Time: ${report.security?.defender?.available ? (report.security.defender.realTimeProtectionEnabled ? 'Enabled' : 'Disabled') : 'Unavailable'}<br>
      Signature Age: ${report.security?.defender?.signatureAgeDays !== null && report.security?.defender?.signatureAgeDays !== undefined ? `${escapeHtml(report.security.defender.signatureAgeDays)} day(s)` : 'N/A'}<br>
      Firewall: ${toArray(report.security?.firewallProfiles).map((p) => `${escapeHtml(p.name)}=${p.enabled ? 'ON' : 'OFF'}`).join(', ') || 'Unavailable'}</p>
    </section>

    <section class="card">
      <h2>AI / Dev Stack</h2>
      <p>Ollama (:11434): ${report.aiDev?.ollama?.reachable ? `Online v${escapeHtml(report.aiDev.ollama.version)} (${escapeHtml(report.aiDev.ollama.modelCount ?? '?')} models)` : 'Offline / Not Running'}<br>
      Docker: ${report.aiDev?.docker?.installed ? (report.aiDev.docker.daemonRunning ? `Running v${escapeHtml(report.aiDev.docker.version)}` : `Installed v${escapeHtml(report.aiDev.docker.version)} (daemon stopped)`) : 'Not Installed'}<br>
      WSL2: ${report.aiDev?.wsl?.installed ? `Installed (${escapeHtml(report.aiDev.wsl.distroCount)} distro(s))` : 'Not Installed'}</p>
    </section>

    <section class="card">
      <h2>Network (Read-Only)</h2>
      <p>DNS Latency: ${report.network?.dns?.avgLatencyMs !== null && report.network?.dns?.avgLatencyMs !== undefined ? `${escapeHtml(report.network.dns.avgLatencyMs)} ms` : 'Failed'}</p>
      <ul>${adapterRows}</ul>
    </section>
  </div>

  <section class="card" style="margin-bottom:24px;">
    <h2>NVMe / Physical Disk SMART Reliability</h2>
    <table>
      <thead><tr><th>Drive</th><th>Type / Bus</th><th>Health</th><th>Wear</th><th>Temp</th><th>Uncorr. Reads</th><th>Power-On</th></tr></thead>
      <tbody>${diskRows || '<tr><td colspan="7">No physical disks reported</td></tr>'}</tbody>
    </table>
  </section>

  <section class="card" style="margin-bottom:24px;">
    <h2>Logical Volumes</h2>
    <table>
      <thead><tr><th>Volume</th><th>Size</th><th>Free</th><th>Free %</th></tr></thead>
      <tbody>${volRows || '<tr><td colspan="4">No fixed volumes reported</td></tr>'}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>GPU Inventory</h2>
    <table>
      <thead><tr><th>GPU</th><th>VRAM</th><th>Used</th><th>Temp</th><th>Driver / CUDA</th></tr></thead>
      <tbody>${gpuRows || '<tr><td colspan="5">No GPUs reported</td></tr>'}</tbody>
    </table>
  </section>

  <footer>Generated by Winslopr v${escapeHtml(report.meta?.version)} (Read-Only Health Audit)</footer>
</div>
</body>
</html>`;
}

export function formatDoctorConsole(report) {
    const { score, grade, status, findings } = report.health;
    const scoreColor = score >= 90 ? chalk.bold.green : score >= 75 ? chalk.bold.yellow : chalk.bold.red;

    let out = '\n' + chalk.bold.cyan('=== Winslopr Doctor: Read-Only Health Audit ===') + '\n';
    out += `${chalk.bold('Health Score:')} ${scoreColor(`${score}/100 (Grade ${grade} — ${status})`)}\n`;
    out += `${chalk.gray(`Host: ${report.meta.hostname} | Mode: Read-Only | Privileges: ${report.meta.isAdmin ? 'Administrator' : 'Standard User'}`)}\n\n`;

    // OS & Stability
    out += chalk.bold.cyan('[OS & Stability]') + '\n';
    out += `  OS: ${report.os.caption} ${report.os.displayVersion ? `${report.os.displayVersion} ` : ''}(Build ${report.os.fullBuild})\n`;
    out += `  Uptime: ${report.os.uptimeHours} hrs | Pending Reboot: ${report.os.pendingReboot ? chalk.yellow('Yes') : chalk.green('No')} | BSOD Minidumps: ${report.minidumps.count === 0 ? chalk.green('0') : chalk.red(String(report.minidumps.count))}\n`;

    // Security
    out += '\n' + chalk.bold.cyan('[Security]') + '\n';
    const def = report.security.defender;
    const defStr = def.available
        ? `${def.realTimeProtectionEnabled ? chalk.green('Real-Time ON') : chalk.red('Real-Time OFF')} (sig age: ${def.signatureAgeDays ?? 'N/A'}d)`
        : chalk.gray('Unavailable / 3rd-party AV');
    const fwStr = report.security.firewallProfiles.length > 0
        ? report.security.firewallProfiles.map((p) => `${p.name}:${p.enabled ? chalk.green('ON') : chalk.red('OFF')}`).join(' | ')
        : chalk.gray('Unavailable');
    out += `  Defender: ${defStr}\n`;
    out += `  Firewall: ${fwStr}\n`;

    // Storage & NVMe SMART
    out += '\n' + chalk.bold.cyan('[Storage & NVMe SMART]') + '\n';
    for (const v of report.storage.volumes) {
        const pct = v.freePercent === null ? chalk.gray('N/A') : (v.freePercent < 10 ? chalk.red(`${v.freePercent}%`) : v.freePercent < 20 ? chalk.yellow(`${v.freePercent}%`) : chalk.green(`${v.freePercent}%`));
        out += `  Volume ${v.deviceID} ${v.freeGB}/${v.sizeGB} GB free (${pct})\n`;
    }
    for (const d of report.storage.physicalDisks) {
        const hCol = d.healthStatus.toLowerCase() === 'healthy' ? chalk.green(d.healthStatus) : chalk.red(d.healthStatus);
        const smartBits = [];
        if (d.wearPercent !== null) smartBits.push(`Wear: ${d.wearPercent}%`);
        if (d.temperatureC !== null) smartBits.push(`Temp: ${d.temperatureC}°C`);
        if (d.readErrorsUncorrected !== null) smartBits.push(`UncorrRead: ${d.readErrorsUncorrected}`);
        if (d.powerOnHours !== null) smartBits.push(`PowerOn: ${d.powerOnHours}h`);
        const smartText = smartBits.length > 0 ? smartBits.join(', ') : (report.meta.isAdmin ? 'SMART N/A' : 'SMART requires Admin');
        out += `  Disk: ${d.friendlyName} (${d.mediaType}/${d.busType}) — ${hCol} | ${smartText}\n`;
    }

    // AI / GPU / Dev
    out += '\n' + chalk.bold.cyan('[AI / GPU / Dev Environment]') + '\n';
    for (const g of report.aiDev.gpus) {
        const vram = g.memoryTotalMB >= 1024 ? `${(g.memoryTotalMB / 1024).toFixed(1)} GB` : `${g.memoryTotalMB} MB`;
        const used = g.memoryUsedMB !== null ? ` (${g.memoryUsedMB} MB used)` : '';
        const temp = g.temperatureC !== null ? ` | ${g.temperatureC}°C` : '';
        const cuda = g.cudaVersion ? ` | CUDA ${g.cudaVersion}` : '';
        out += `  GPU: ${g.name} — ${vram}${used}${temp} | Driver ${g.driverVersion}${cuda}\n`;
    }
    const ol = report.aiDev.ollama;
    out += `  Ollama (:11434): ${ol.reachable ? chalk.green(`Online v${ol.version} (${ol.modelCount ?? '?'} models, ${ol.latencyMs}ms)`) : chalk.gray('Offline / Not detected')}\n`;
    const dk = report.aiDev.docker;
    out += `  Docker: ${dk.installed ? (dk.daemonRunning ? chalk.green(`Running v${dk.version}`) : chalk.yellow(`Installed v${dk.version} (daemon stopped)`)) : chalk.gray('Not installed')}\n`;
    const ws = report.aiDev.wsl;
    out += `  WSL2: ${ws.installed ? chalk.green(`Installed (${ws.distroCount} distro(s))`) : chalk.gray('Not installed')}\n`;

    // Network
    out += '\n' + chalk.bold.cyan('[Network (Read-Only)]') + '\n';
    const dnsStr = report.network.dns.ok
        ? chalk.green(`OK (avg ${report.network.dns.avgLatencyMs} ms)`)
        : chalk.red('Failed');
    out += `  DNS Resolution: ${dnsStr}\n`;
    for (const a of report.network.adapters) {
        out += `  Adapter: ${a.name} — ${a.description} (${a.linkSpeed})\n`;
    }

    // Findings
    out += '\n' + chalk.bold.cyan('[Findings]') + '\n';
    if (findings.length === 0) {
        out += chalk.green('  ✓ No issues detected. System looks healthy!\n');
    } else {
        for (const f of findings) {
            const tag = f.severity === 'critical' ? chalk.red('[CRIT]') : f.severity === 'warn' ? chalk.yellow('[WARN]') : chalk.cyan('[INFO]');
            out += `  ${tag} ${chalk.bold(f.category)}: ${f.message}\n`;
        }
    }

    return out;
}

export async function runDoctorAudit(argv = {}, version = '26.10.0') {
    const silentSpinner = Boolean(argv.json || !process.stdout.isTTY);
    const spinner = ora({ text: 'Running Winslopr Doctor read-only health audit', isSilent: silentSpinner }).start();
    try {
        const report = await collectDoctorReport(version);
        spinner.succeed(chalk.green(`Health audit complete (Score: ${report.health.score}/100, Grade ${report.health.grade})`));

        if (argv.html !== undefined) {
            const htmlPath = path.resolve(argv.html && String(argv.html).trim() !== '' ? argv.html : 'winslopr-doctor-report.html');
            const htmlContent = formatDoctorHtml(report);
            await fs.writeFile(htmlPath, htmlContent, 'utf8');
            if (!argv.json) {
                console.log(chalk.green(`HTML report exported to: ${htmlPath}`));
            }
            await writeLog(`Doctor HTML report written to ${htmlPath}`);
        }

        if (argv.json) {
            process.stdout.write(formatDoctorJson(report) + '\n');
        } else {
            console.log(formatDoctorConsole(report));
        }

        await writeLog(`Doctor audit completed: score=${report.health.score} grade=${report.health.grade}`);
        return report;
    } catch (err) {
        spinner.fail(chalk.red('Winslopr Doctor audit failed'));
        throw err;
    }
}
