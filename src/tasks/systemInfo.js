import chalk from 'chalk';
import ora from 'ora';
import { runPowerShell, writeLog } from '../utils/helpers.js';

// Display Adapters Class GUID (NOT Network Adapters {4d36e972-...})
export const DISPLAY_ADAPTER_CLASS_GUID = '{4d36e968-e325-11ce-bfc1-08002be10318}';

export function buildSystemInfoScript() {
    return `
        # Get OS Information
        $os = Get-CimInstance -ClassName Win32_OperatingSystem
        $osInfo = @{
            Caption = $os.Caption
            Version = $os.Version
            BuildNumber = $os.BuildNumber
        }

        # Get CPU Information
        $cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
        $cpuInfo = @{
            Name = $cpu.Name
            Manufacturer = $cpu.Manufacturer
            MaxClockSpeed = $cpu.MaxClockSpeed
            NumberOfCores = $cpu.NumberOfCores
            NumberOfLogicalProcessors = $cpu.NumberOfLogicalProcessors
        }

        # Pre-query NVIDIA GPUs per-device via nvidia-smi (avoids assigning max VRAM across all GPUs)
        $nvGpuEntries = @()
        $nvsmiPaths = @(
            "nvidia-smi.exe",
            "$env:ProgramFiles\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe",
            "$env:SystemRoot\\System32\\nvidia-smi.exe"
        )
        foreach ($nvPath in $nvsmiPaths) {
            try {
                $nvOutput = & $nvPath --query-gpu=name,memory.total --format=csv,noheader,nounits 2>$null
                if ($LASTEXITCODE -eq 0 -and $nvOutput) {
                    $lines = $nvOutput -split "\\r?\\n" | Where-Object { $_.Trim() -ne "" }
                    foreach ($line in $lines) {
                        $parts = $line -split ","
                        if ($parts.Count -ge 2) {
                            $memDigits = ($parts[1] -replace "[^\\d]", "")
                            if ($memDigits) {
                                $nvGpuEntries += [PSCustomObject]@{
                                    Name = $parts[0].Trim()
                                    MemoryMB = [int64]$memDigits
                                    Used = $false
                                }
                            }
                        }
                    }
                    if ($nvGpuEntries.Count -gt 0) { break }
                }
            } catch {}
        }

        # Pre-load Display Adapter registry keys ({4d36e968-e325-11ce-bfc1-08002be10318}) for >4GB AMD/Intel VRAM
        $displayRegEntries = @()
        try {
            $regClass = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\${DISPLAY_ADAPTER_CLASS_GUID}"
            Get-ChildItem $regClass -ErrorAction SilentlyContinue | ForEach-Object {
                $props = Get-ItemProperty -Path $_.PsPath -ErrorAction SilentlyContinue
                if ($props -and $props.DriverDesc) {
                    $bytes = 0
                    if ($props.'HardwareInformation.qwMemorySize') {
                        $bytes = [int64]$props.'HardwareInformation.qwMemorySize'
                    } elseif ($props.'HardwareInformation.MemorySize') {
                        $rawMem = $props.'HardwareInformation.MemorySize'
                        if ($rawMem -is [byte[]]) {
                            if ($rawMem.Length -ge 8) {
                                $bytes = [BitConverter]::ToInt64($rawMem, 0)
                            } elseif ($rawMem.Length -ge 4) {
                                $bytes = [BitConverter]::ToUInt32($rawMem, 0)
                            }
                        } else {
                            $bytes = [int64]$rawMem
                        }
                    }
                    if ($bytes -gt 0) {
                        $displayRegEntries += [PSCustomObject]@{
                            DriverDesc = $props.DriverDesc
                            MemoryMB = [int64]($bytes / 1MB)
                            Used = $false
                        }
                    }
                }
            }
        } catch {}

        # Get GPU Information
        $gpus = @(Get-CimInstance -ClassName Win32_VideoController)
        $gpuList = @()
        foreach ($gpu in $gpus) {
            $vramMB = if ($gpu.AdapterRAM) { [int64]($gpu.AdapterRAM / 1MB) } else { 0 }

            # Per-GPU NVIDIA lookup (name match first, then next unused NVIDIA entry)
            if ($gpu.Name -like "*NVIDIA*" -and $nvGpuEntries.Count -gt 0) {
                $matchedNv = $nvGpuEntries | Where-Object { -not $_.Used -and ($_.Name -eq $gpu.Name -or $gpu.Name -like "*$($_.Name)*" -or $_.Name -like "*$($gpu.Name)*") } | Select-Object -First 1
                if (-not $matchedNv) {
                    $matchedNv = $nvGpuEntries | Where-Object { -not $_.Used } | Select-Object -First 1
                }
                if ($matchedNv) {
                    $vramMB = $matchedNv.MemoryMB
                    $matchedNv.Used = $true
                }
            }

            # Display Adapter registry fallback for >4GB VRAM (WMI AdapterRAM is 32-bit capped at 4GB)
            if ($vramMB -le 4096 -and $displayRegEntries.Count -gt 0) {
                $matchedReg = $displayRegEntries | Where-Object { -not $_.Used -and $_.DriverDesc -eq $gpu.Name } | Select-Object -First 1
                if ($matchedReg -and $matchedReg.MemoryMB -gt $vramMB) {
                    $vramMB = $matchedReg.MemoryMB
                    $matchedReg.Used = $true
                }
            }

            $driverDate = "Unknown"
            if ($gpu.DriverDate) {
                try {
                    $driverDate = $gpu.DriverDate.ToString("yyyy-MM-dd")
                } catch {
                    $driverDate = $gpu.DriverDate.ToString()
                }
            }

            $gpuList += @{
                Name = $gpu.Name
                AdapterRAM = $vramMB
                DriverVersion = $gpu.DriverVersion
                DriverDate = $driverDate
            }
        }

        # Get RAM Information
        $ram = Get-CimInstance -ClassName Win32_ComputerSystem
        $ramSticks = Get-CimInstance -ClassName Win32_PhysicalMemory -ErrorAction SilentlyContinue
        $ramSpeed = 0
        $ramCount = 0
        if ($ramSticks) {
            $ramCount = @($ramSticks).Count
            $ramSpeed = (@($ramSticks) | Measure-Object -Property ConfiguredClockSpeed -Maximum).Maximum
        }
        $ramInfo = @{
            TotalPhysicalMemory = [math]::Round($ram.TotalPhysicalMemory / 1GB)
            Speed = $ramSpeed
            StickCount = $ramCount
        }

        # Get All Fixed Disk Information
        $disks = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DriveType=3")
        $diskList = @()
        foreach ($disk in $disks) {
            $diskList += @{
                DeviceID = $disk.DeviceID
                Size = if ($disk.Size) { [math]::Round($disk.Size / 1GB) } else { 0 }
                FreeSpace = if ($disk.FreeSpace) { [math]::Round($disk.FreeSpace / 1GB) } else { 0 }
            }
        }

        # Get Motherboard Information
        $mb = Get-CimInstance -ClassName Win32_BaseBoard | Select-Object -First 1
        $mbInfo = @{
            Manufacturer = $mb.Manufacturer
            Product = $mb.Product
        }

        $systemInfo = @{
            OS = $osInfo
            CPU = $cpuInfo
            GPUs = $gpuList
            RAM = $ramInfo
            Disks = $diskList
            Motherboard = $mbInfo
        }

        $systemInfo | ConvertTo-Json -Depth 5 -Compress
    `;
}

export function calculateFreePercent(freeSpace, size) {
    if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) {
        return null;
    }
    const safeFree = typeof freeSpace === 'number' && Number.isFinite(freeSpace) ? Math.max(0, freeSpace) : 0;
    return Number(((safeFree / size) * 100).toFixed(1));
}

export function formatVram(adapterRamMb) {
    const mb = Number(adapterRamMb) || 0;
    if (mb >= 1024) {
        return `${(mb / 1024).toFixed(1)} GB`;
    }
    return `${mb} MB`;
}

export function formatSystemInfo(systemInfo) {
    let output = chalk.bold.cyan('\n--- System Information ---\n');
    output += chalk.bold('OS:') + `\n  - ${systemInfo.OS.Caption} (Version: ${systemInfo.OS.Version}, Build: ${systemInfo.OS.BuildNumber})\n`;
    output += chalk.bold('CPU:') + `\n  - ${systemInfo.CPU.Name}\n    - Cores: ${systemInfo.CPU.NumberOfCores}, Logical Processors: ${systemInfo.CPU.NumberOfLogicalProcessors}\n    - Max Speed: ${systemInfo.CPU.MaxClockSpeed} MHz\n`;

    const gpus = Array.isArray(systemInfo.GPUs)
        ? systemInfo.GPUs
        : (systemInfo.GPUs ? [systemInfo.GPUs] : (systemInfo.GPU ? [systemInfo.GPU] : []));

    if (gpus.length > 0) {
        output += chalk.bold(gpus.length > 1 ? 'GPUs:' : 'GPU:') + '\n';
        gpus.forEach((gpu) => {
            output += `  - ${gpu.Name}\n    - VRAM: ${formatVram(gpu.AdapterRAM)}\n    - Driver: ${gpu.DriverVersion} (${gpu.DriverDate})\n`;
        });
    }

    const ramSpeedStr = systemInfo.RAM.Speed ? ` @ ${systemInfo.RAM.Speed} MHz` : '';
    const ramSticksStr = systemInfo.RAM.StickCount ? ` (${systemInfo.RAM.StickCount} DIMMs)` : '';
    output += chalk.bold('RAM:') + `\n  - Total: ${systemInfo.RAM.TotalPhysicalMemory} GB${ramSpeedStr}${ramSticksStr}\n`;

    const disks = Array.isArray(systemInfo.Disks)
        ? systemInfo.Disks
        : (systemInfo.Disks ? [systemInfo.Disks] : []);

    if (disks.length > 0) {
        output += chalk.bold('Disks:') + '\n';
        disks.forEach((disk) => {
            const pct = calculateFreePercent(disk.FreeSpace, disk.Size);
            let percentText;
            if (pct === null) {
                percentText = chalk.gray('N/A');
            } else {
                let percentColor = chalk.green;
                if (pct < 10) percentColor = chalk.red;
                else if (pct < 20) percentColor = chalk.yellow;
                percentText = percentColor(`${pct.toFixed(1)}%`);
            }
            output += `  - Drive ${disk.DeviceID} Size: ${disk.Size} GB, Free: ${disk.FreeSpace} GB (${percentText})\n`;
        });
    }

    output += chalk.bold('Motherboard:') + `\n  - ${systemInfo.Motherboard.Manufacturer} ${systemInfo.Motherboard.Product}\n`;
    output += chalk.bold.cyan('------------------------');
    return output;
}

export async function runHardwareCheck() {
    const isInteractive = Boolean(process.stdout.isTTY);
    const spinner = ora({ text: 'Gathering Hardware & OS Information', isSilent: !isInteractive }).start();
    try {
        const psScript = buildSystemInfoScript();
        const { stdout } = await runPowerShell(psScript);
        const jsonMatch = stdout.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error('Failed to extract JSON from PowerShell output.');
        }
        const systemInfo = JSON.parse(jsonMatch[0]);
        const output = formatSystemInfo(systemInfo);

        spinner.succeed(chalk.green('Gathered Hardware & OS Information'));
        console.log(output);
        await writeLog('Gathered Hardware & OS Information', 'INFO');
        return true;
    } catch (error) {
        spinner.fail(chalk.red('Gathering Hardware & OS Information'));
        console.error(chalk.red('  ' + error.message.replace(/\n/g, '\n  ')));
        await writeLog(`Hardware & OS Information failed: ${error.message}`, 'ERROR');
        return false;
    }
}
