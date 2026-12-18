import chalk from 'chalk';
import inquirer from 'inquirer';
import { runPowerShell, runTask } from '../utils/helpers.js';
import { createRegistrySnapshot } from '../utils/backup.js';

export function isNetworkThrottlingDisabled(value) {
    if (value === null || value === undefined) return false;
    const num = Number(value);
    return num === -1 || num === 0xFFFFFFFF || num === 4294967295;
}

export function selectActionableFeatures(features = []) {
    return features.filter((f) => Boolean(f.Actionable) && f.Status !== 'Enabled' && (f.Registry || f.Command));
}

export const CUTTING_EDGE_CHECK_SCRIPT = `
    $results = @()

    # 1. Check Hardware-Accelerated GPU Scheduling (HAGS)
    $hags = Get-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -ErrorAction SilentlyContinue
    $hagsStatus = if ($hags -and $hags.HwSchMode -eq 2) { "Enabled" } else { "Disabled" }
    $results += @{
        Name = "Hardware-Accelerated GPU Scheduling (HAGS)"
        Status = $hagsStatus
        Actionable = $true
        Registry = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers"
        ValueName = "HwSchMode"
        TargetValue = 2
        BackupPaths = @("HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers")
    }

    # 2. Check Sudo for Windows
    $sudo = Get-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Sudo" -Name "Enabled" -ErrorAction SilentlyContinue
    $sudoStatus = if ($sudo -and $sudo.Enabled -eq 1) { "Enabled" } else { "Disabled" }
    $results += @{
        Name = "Sudo for Windows"
        Status = $sudoStatus
        Actionable = $true
        Registry = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Sudo"
        ValueName = "Enabled"
        TargetValue = 1
        BackupPaths = @("HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Sudo")
    }

    # 3. Check Game Mode (Xbox Mode)
    $gameMode = Get-ItemProperty -Path "HKCU:\\Software\\Microsoft\\GameBar" -Name "AutoGameModeEnabled" -ErrorAction SilentlyContinue
    $gmStatus = if ($gameMode -and $gameMode.AutoGameModeEnabled -eq 1) { "Enabled" } else { "Disabled" }
    $results += @{
        Name = "Windows Game Mode (Performance Prioritization)"
        Status = $gmStatus
        Actionable = $true
        Registry = "HKCU:\\Software\\Microsoft\\GameBar"
        ValueName = "AutoGameModeEnabled"
        TargetValue = 1
        BackupPaths = @("HKCU:\\Software\\Microsoft\\GameBar")
    }

    # 4. Check DirectStorage Support (BypassIO) - Read-only diagnostic
    $dsStatus = "Not Supported"
    try {
        $sysDrive = $env:SystemDrive
        if (-not $sysDrive) { $sysDrive = "C:" }
        $fsutilOut = fsutil bypassio state $sysDrive 2>$null
        $fsutilString = $fsutilOut -join " "
        if ($fsutilString -match "currently supported" -or $fsutilString -match "is supported" -or $fsutilString -match "BypassIo compatible") {
            $dsStatus = "Supported"
        } elseif ($fsutilString -match "not supported") {
            $dsStatus = "Not Supported"
        } else {
            $dsStatus = "Unknown"
        }
    } catch {
        $dsStatus = "Unknown"
    }
    $results += @{
        Name = "DirectStorage (GPU-Accelerated Loading)"
        Status = $dsStatus
        Actionable = $false
        Note = "Hardware/driver capability (informational)"
    }

    # 5. Check Virtualization-Based Security (VBS) - Informational only (never offered as a performance toggle)
    $vbsStatus = "Disabled"
    try {
        $vbs = Get-CimInstance -Namespace root/Microsoft/Windows/DeviceGuard -ClassName Win32_DeviceGuard -ErrorAction SilentlyContinue
        if ($vbs -and $vbs.VirtualizationBasedSecurityStatus -eq 2) {
            $vbsStatus = "Enabled"
        }
    } catch {}
    $results += @{
        Name = "Virtualization-Based Security (VBS)"
        Status = $vbsStatus
        Actionable = $false
        Note = "Security isolation feature (informational only)"
    }

    # 6. Check TCP Window Auto-Tuning & ECN Capability
    $tcpStatus = "Disabled"
    try {
        $tcpGlobal = (netsh int tcp show global) -join "\`n"
        $autoNormal = $tcpGlobal -match "Receive Window Auto-Tuning Level\\s*:\\s*normal"
        $ecnEnabled = $tcpGlobal -match "ECN Capability\\s*:\\s*enabled"
        if ($autoNormal -and $ecnEnabled) {
            $tcpStatus = "Enabled"
        } elseif ($autoNormal -and -not $ecnEnabled) {
            $tcpStatus = "Partial (ECN Disabled)"
        } elseif (-not $autoNormal -and $ecnEnabled) {
            $tcpStatus = "Partial (Auto-Tuning Disabled)"
        }
    } catch {}
    $results += @{
        Name = "TCP Window Auto-Tuning & ECN (Optimized Network Throughput)"
        Status = $tcpStatus
        Actionable = $true
        Command = "netsh int tcp set global autotuninglevel=normal; netsh int tcp set global ecncapability=enabled"
    }

    # 7. Check Windows 11 Classic Full Context Menus
    $classicMenu = Test-Path "HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32"
    $menuStatus = if ($classicMenu) { "Enabled" } else { "Disabled" }
    $results += @{
        Name = "Windows 11 Classic Full Context Menus (Bypass 'Show More Options')"
        Status = $menuStatus
        Actionable = $true
        Command = 'New-Item -Path "HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32" -Value "" -Force | Out-Null'
        BackupPaths = @("HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}")
    }

    # 8. Check Multimedia Network Throttling (handles both signed -1 and unsigned 0xFFFFFFFF / 4294967295)
    $netThrottle = Get-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "NetworkThrottlingIndex" -ErrorAction SilentlyContinue
    $ntiVal = if ($netThrottle) { $netThrottle.NetworkThrottlingIndex } else { $null }
    $netStatus = if ($null -ne $ntiVal -and ($ntiVal -eq -1 -or $ntiVal -eq 4294967295)) { "Enabled" } else { "Disabled" }
    $results += @{
        Name = "Disable Multimedia Network Throttling (Low-Latency Gaming/P2P)"
        Status = $netStatus
        Actionable = $true
        Command = 'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "NetworkThrottlingIndex" -Value 0xFFFFFFFF -Type DWord -Force; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 0 -Type DWord -Force'
        BackupPaths = @("HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile")
    }

    $results | ConvertTo-Json -Depth 4 -Compress
`;

export async function runCuttingEdgeEnhancements(argv = {}) {
    return runTask('Checking Cutting-Edge Windows Features', async () => {
        const { stdout } = await runPowerShell(CUTTING_EDGE_CHECK_SCRIPT);
        const jsonMatch = stdout.match(/\[[\s\S]*\]/);
        let features;
        try {
            features = JSON.parse(jsonMatch ? jsonMatch[0] : stdout);
        } catch (err) {
            throw new Error(`Failed to parse cutting-edge feature status JSON: ${err.message}`);
        }

        console.log(chalk.bold.cyan('\n--- Cutting Edge Feature Status ---\n'));
        features.forEach((f) => {
            let statusColor = chalk.yellow;
            if (f.Status === 'Enabled' || f.Status === 'Supported') statusColor = chalk.green;
            else if (!f.Actionable) statusColor = chalk.gray;
            const noteStr = f.Note ? chalk.gray(` (${f.Note})`) : '';
            console.log(`${chalk.bold(f.Name)}: ${statusColor(f.Status)}${noteStr}`);
        });

        const toEnable = selectActionableFeatures(features);

        if (toEnable.length > 0) {
            if (argv.dryRun) {
                const backupPaths = toEnable.flatMap((f) => f.BackupPaths || (f.Registry ? [f.Registry] : []));
                const snapPreview = await createRegistrySnapshot(backupPaths, { reason: 'cuttingEdge', dryRun: true });
                console.log(chalk.cyan(`\n  [DRY-RUN] ${toEnable.length} actionable enhancement(s) available to enable:`));
                toEnable.forEach((f) => {
                    const actionDesc = f.Registry
                        ? `Set ${f.Registry}\\${f.ValueName} = ${f.TargetValue} (DWord)`
                        : `Run: ${f.Command}`;
                    console.log(chalk.gray(`    - ${f.Name}: ${actionDesc}`));
                });
                if (snapPreview.keys.length > 0) {
                    console.log(chalk.cyan(`  [DRY-RUN] Would snapshot ${snapPreview.keys.length} registry key(s) into %LOCALAPPDATA%\\winslopr-backups\\ before applying.`));
                }
                return { message: `[DRY-RUN] Previewed ${toEnable.length} cutting-edge enhancement(s) (no changes made).` };
            }

            let confirm = [];
            if (argv.yes) {
                confirm = toEnable;
            } else if (!argv.silent) {
                const response = await inquirer.prompt([{
                    type: 'checkbox',
                    name: 'selected',
                    message: 'Select features you would like to enable for better performance:',
                    choices: toEnable.map((f) => ({ name: f.Name, value: f, checked: true }))
                }]);
                confirm = response.selected;
            }

            if (confirm && confirm.length > 0) {
                const backupPaths = confirm.flatMap((f) => f.BackupPaths || (f.Registry ? [f.Registry] : []));
                if (backupPaths.length > 0) {
                    const snapshot = await createRegistrySnapshot(backupPaths, { reason: 'cuttingEdge' });
                    if (snapshot.timestamp) {
                        console.log(chalk.gray(`  Registry backup saved: ${snapshot.timestamp} (${snapshot.exportedCount} key(s) exported)`));
                    }
                }

                console.log(chalk.yellow('\n  Enabling selected features...'));
                for (const f of confirm) {
                    if (f.Registry) {
                        const regPath = String(f.Registry).replace(/'/g, "''");
                        const valName = String(f.ValueName).replace(/'/g, "''");
                        const targetVal = Number(f.TargetValue);
                        if (!Number.isInteger(targetVal)) {
                            throw new Error(`Invalid TargetValue for ${f.Name}: ${f.TargetValue}`);
                        }
                        const enableScript = `
                            if (-not (Test-Path '${regPath}')) {
                                New-Item -Path '${regPath}' -Force | Out-Null
                            }
                            Set-ItemProperty -Path '${regPath}' -Name '${valName}' -Value ${targetVal} -Type DWord -Force
                        `;
                        await runPowerShell(enableScript);
                        console.log(chalk.green(`    [OK] ${f.Name} enabled.`));
                    } else if (f.Command) {
                        await runPowerShell(f.Command);
                        console.log(chalk.green(`    [OK] ${f.Name} enabled.`));
                    }
                }
                return { message: 'Cutting-edge optimizations applied. A reboot may be required.' };
            }
        }

        return { message: 'All cutting-edge features checked.' };
    });
}
