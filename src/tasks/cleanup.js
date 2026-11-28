import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import chalk from 'chalk';
import { runCommand, runPowerShell, runTask, writeLog } from '../utils/helpers.js';

export const DISK_CLEANUP_SCRIPT = `
    # Purge Windows Crash Dumps & Minidumps
    $crashPaths = @(
        "$env:LocalAppData\\CrashDumps",
        "$env:SystemRoot\\Minidump"
    )
    foreach ($path in $crashPaths) {
        if (Test-Path $path) {
            Remove-Item -Path "$path\\*" -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # Purge Delivery Optimization download cache
    $doPath = "$env:SystemRoot\\SoftwareDistribution\\DeliveryOptimization\\Download"
    if (Test-Path $doPath) {
        Remove-Item -Path "$doPath\\*" -Recurse -Force -ErrorAction SilentlyContinue
    }

    # Purge Windows Error Reporting files
    $werPaths = @(
        "$env:ProgramData\\Microsoft\\Windows\\WER\\ReportQueue",
        "$env:ProgramData\\Microsoft\\Windows\\WER\\ReportArchive",
        "$env:LocalAppData\\Microsoft\\Windows\\WER\\ReportQueue",
        "$env:LocalAppData\\Microsoft\\Windows\\WER\\ReportArchive"
    )
    foreach ($path in $werPaths) {
        if (Test-Path $path) {
            Remove-Item -Path "$path\\*" -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # Purge DirectX Shader Cache
    $shaderPath = "$env:LocalAppData\\D3DSCache"
    if (Test-Path $shaderPath) {
        Remove-Item -Path "$shaderPath\\*" -Recurse -Force -ErrorAction SilentlyContinue
    }

    # Purge Windows Explorer Thumbnail Cache
    $thumbPath = "$env:LocalAppData\\Microsoft\\Windows\\Explorer"
    if (Test-Path $thumbPath) {
        Get-ChildItem -Path $thumbPath -Filter "thumbcache_*.db" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    }

    # Prune archived CBS logs older than 7 days (preserves active CBS.log for SFC / DISM diagnostics)
    $cbsLogs = "$env:SystemRoot\\Logs\\CBS"
    if (Test-Path $cbsLogs) {
        Get-ChildItem -Path $cbsLogs -Include "CbsPersist_*.log","CbsPersist_*.cab" -File -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } |
            Remove-Item -Force -ErrorAction SilentlyContinue
    }

    # Prune old archived logs (>7 days) in non-critical Windows log folders without touching CBS.log or dism.log
    $safeLogFolders = @(
        "$env:SystemRoot\\Logs\\WindowsUpdate",
        "$env:SystemRoot\\Logs\\MoSetup",
        "$env:SystemRoot\\Logs\\MeasuredBoot"
    )
    foreach ($logFolder in $safeLogFolders) {
        if (Test-Path $logFolder) {
            Get-ChildItem -Path $logFolder -File -ErrorAction SilentlyContinue |
                Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } |
                Remove-Item -Force -ErrorAction SilentlyContinue
        }
    }

    # Clear BranchCache if available
    try {
        Clear-BCCache -Force -ErrorAction SilentlyContinue
    } catch {}
`;

export async function runTempFileCleanup(argv = {}) {
    return runTask('Cleaning Temporary Files', async () => {
        const systemRoot = process.env.SystemRoot || 'C:\\Windows';
        const tempPaths = [os.tmpdir(), path.join(systemRoot, 'Temp')];
        const skipFolders = ['SystemMaintenance-Scripts', 'EasyAntiCheat', 'Ubisoft', 'TheDivision2', 'D3DSCache', 'ShaderCache'];

        if (argv.dryRun) {
            for (const tempPath of tempPaths) {
                try {
                    const files = await fs.readdir(tempPath);
                    const candidateCount = files.filter((file) => !skipFolders.some((skip) => file.includes(skip))).length;
                    console.log(chalk.cyan(`  [DRY-RUN] Would clean ${candidateCount} item(s) in ${tempPath} (skipping protected folders).`));
                } catch {
                    console.log(chalk.cyan(`  [DRY-RUN] Would clean ${tempPath} (requires access at runtime).`));
                }
            }
            return { message: '[DRY-RUN] Temporary file cleanup previewed (no files deleted).' };
        }

        let deletedFiles = 0;
        let skippedFiles = 0;

        for (const tempPath of tempPaths) {
            try {
                await writeLog(`Cleaning folder: ${tempPath}`);
                const files = await fs.readdir(tempPath);

                // Delete files in batches to prevent file handle exhaustion and high IO lag
                const chunkSize = 50;
                for (let i = 0; i < files.length; i += chunkSize) {
                    const chunk = files.slice(i, i + chunkSize);
                    await Promise.all(chunk.map(file => {
                        const filePath = path.join(tempPath, file);

                        // Skip sensitive folders
                        if (skipFolders.some(skip => file.includes(skip))) {
                            skippedFiles++;
                            return Promise.resolve();
                        }

                        return fs.rm(filePath, { recursive: true, force: true }).then(() => {
                            deletedFiles++;
                        }).catch(err => {
                            skippedFiles++;
                            const level = err.code === 'EBUSY' ? 'DEBUG' : 'WARN';
                            return writeLog(`Could not delete ${filePath}: ${err.message}`, level);
                        });
                    }));
                }
            } catch (err) {
                await writeLog(`Could not access temp path ${tempPath}: ${err.message}`, 'WARN');
            }
        }
        return { message: `Deleted ${deletedFiles} files, ${skippedFiles} skipped (in use or sensitive).` };
    });
}

export async function runDnsFlush(argv = {}) {
    return runTask('Flushing DNS Cache', async () => {
        if (argv.dryRun) {
            console.log(chalk.cyan('  [DRY-RUN] Would run: ipconfig /flushdns'));
            return { message: '[DRY-RUN] DNS cache flush previewed.' };
        }
        await runCommand('ipconfig', ['/flushdns']);
    });
}

export async function runRecycleBinCleanup(argv = {}) {
    return runTask('Emptying Recycle Bin', async () => {
        if (argv.dryRun) {
            console.log(chalk.cyan('  [DRY-RUN] Would run: Clear-RecycleBin -Confirm:$false'));
            return { message: '[DRY-RUN] Recycle Bin cleanup previewed.' };
        }
        const script = 'Clear-RecycleBin -Confirm:$false -ErrorAction SilentlyContinue';
        await runPowerShell(script);
        return { message: 'Recycle Bin emptied.' };
    });
}

export async function runDiskCleanup(argv = {}) {
    return runTask('Running Windows Disk Cleanup (PowerShell)', async () => {
        if (argv.dryRun) {
            console.log(chalk.cyan('  [DRY-RUN] Would purge CrashDumps, Minidump, Delivery Optimization cache, WER queues/archives, DirectX shader cache, Explorer thumbcache_*.db, BranchCache, and >7-day CbsPersist_*.log/.cab archives (preserving active CBS.log & dism.log).'));
            return { message: '[DRY-RUN] Windows Disk Cleanup previewed (no files deleted).' };
        }
        await runPowerShell(DISK_CLEANUP_SCRIPT);
        return { message: 'System caches, archived logs (>7d, preserving CBS.log), and error reports purged.' };
    });
}

export async function runWindowsUpdateCacheCleanup(argv = {}) {
    return runTask('Cleaning Windows Update Download Cache', async () => {
        if (argv.dryRun) {
            console.log(chalk.cyan('  [DRY-RUN] Would stop wuauserv, purge %SystemRoot%\\SoftwareDistribution\\Download\\*, and restart wuauserv.'));
            return { message: '[DRY-RUN] Windows Update download cache cleanup previewed.' };
        }
        const script = `
            Write-Host "  Stopping Windows Update service..."
            Stop-Service -Name wuauserv -Force -ErrorAction SilentlyContinue
            
            $wuCachePath = "$env:SystemRoot\\SoftwareDistribution\\Download"
            if (Test-Path $wuCachePath) {
                Write-Host "  Purging files in $wuCachePath..."
                Remove-Item -Path "$wuCachePath\\*" -Recurse -Force -ErrorAction SilentlyContinue
                $remainingCount = (Get-ChildItem -Path $wuCachePath).Count
                if ($remainingCount -eq 0) {
                    Write-Host "SUCCESS_CLEANED"
                }
            } else {
                Write-Host "SUCCESS_NOT_FOUND"
            }

            Write-Host "  Restarting Windows Update service..."
            Start-Service -Name wuauserv -ErrorAction SilentlyContinue
        `;
        const { stdout } = await runPowerShell(script);
        if (stdout.includes('SUCCESS_CLEANED') || stdout.includes('SUCCESS_NOT_FOUND')) {
            return { message: 'Windows Update download cache successfully purged.' };
        } else {
            return { message: 'Cache purge attempted. Some files may still be in use by the system.' };
        }
    });
}
