import chalk from 'chalk';
import inquirer from 'inquirer';
import { runCommand, runPowerShell, runTask, writeLog } from '../utils/helpers.js';

export async function runNetworkRepair(argv = {}) {
    return runTask('Repairing Network Stack & Adapters', async () => {
        if (argv.dryRun) {
            console.log(chalk.cyan('  [DRY-RUN] Would run: netsh winsock reset, netsh int ip reset, netsh int ipv6 reset'));
            console.log(chalk.cyan('  [DRY-RUN] Would run: ipconfig /flushdns, /release, /renew'));
            console.log(chalk.cyan('  [DRY-RUN] Would disable EEE/ULP/GreenEthernet/LSO/FlowControl and optimize Interrupt Moderation on physical NICs'));
            console.log(chalk.cyan('  [DRY-RUN] Would optionally restart physical network adapters'));
            return { message: '[DRY-RUN] Network repair previewed (no network changes made).' };
        }

        console.log(chalk.yellow('  Resetting Winsock and IP stack...'));
        const netshCommands = [
            ['winsock', 'reset'],
            ['int', 'ip', 'reset'],
            ['int', 'ipv6', 'reset']
        ];
        for (const args of netshCommands) {
            try {
                await runCommand('netsh', args);
            } catch (error) {
                const msg = error.message.includes('Access is denied') 
                    ? `netsh ${args.join(' ')} reset partially failed (Access denied). This is common and usually requires a reboot.` 
                    : error.message;
                await writeLog(`Network stack reset issues (netsh ${args.join(' ')}): ${msg}`, 'DEBUG');
                console.log(chalk.gray(`  Note: ${msg}`));
            }
        }

        console.log(chalk.yellow('  Flushing DNS and renewing IP...'));
        const ipconfigCommands = [
            ['/flushdns'],
            ['/release'],
            ['/renew']
        ];
        for (const args of ipconfigCommands) {
            try {
                await runCommand('ipconfig', args);
            } catch (error) {
                await writeLog(`IP command failed (ipconfig ${args.join(' ')}): ${error.message}`, 'DEBUG');
            }
        }

        // Stability fixes for Intel I225-V, Realtek 2.5GbE and other adapters known for link drops
        const stabilityFixScript = `
            $classGuid = "{4d36e972-e325-11ce-bfc1-08002be10318}"
            $regPath = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\$classGuid"
            $appliedCount = 0

            # Properties to disable for stability (EEE, ULP, Power Saving, Offloading issues)
            $propsToDisable = @(
                "*EEE", "AdvancedEEE", "EEEMaxSupportSpeed", "EnableGreenEthernet",
                "ULPMode", "PowerSavingMode", "PowerDownPll",
                "WaitAutoNegComplete", "*LsoV2IPv4", "*LsoV2IPv6", "*FlowControl"
            )

            # Properties to set to specific values (e.g., Flow Control, Interrupt Moderation)
            $propsToSet = @{
                "ITR" = "64"               # Set Interrupt Moderation to 'Low'
                "*InterruptModeration" = "1" # Ensure Interrupt Moderation is Enabled
            }

            $physicalAdapters = Get-NetAdapter -Physical
            foreach ($adapter in $physicalAdapters) {
                Get-ChildItem $regPath -ErrorAction SilentlyContinue | ForEach-Object {
                    $path = $_.Name.Replace("HKEY_LOCAL_MACHINE", "HKLM:")
                    $driverDesc = Get-ItemProperty -Path $path -Name "DriverDesc" -ErrorAction SilentlyContinue
                    $netCfgId = Get-ItemProperty -Path $path -Name "NetCfgInstanceId" -ErrorAction SilentlyContinue
                    if ($driverDesc -and ($driverDesc.DriverDesc -eq $adapter.InterfaceDescription -or $adapter.DeviceID -eq $netCfgId.NetCfgInstanceId)) {
                        Write-Host "  Checking: $($adapter.InterfaceDescription)"
                        $adapterApplied = $false

                        foreach ($prop in $propsToDisable) {
                            if (Get-ItemProperty -Path $path -Name $prop -ErrorAction SilentlyContinue) {
                                Set-ItemProperty -Path $path -Name $prop -Value "0"
                                Write-Host "    - Disabled $prop"
                                $adapterApplied = $true
                            }
                        }

                        foreach ($prop in $propsToSet.Keys) {
                            if (Get-ItemProperty -Path $path -Name $prop -ErrorAction SilentlyContinue) {
                                Set-ItemProperty -Path $path -Name $prop -Value $propsToSet[$prop]
                                Write-Host "    - Configured $prop"
                                $adapterApplied = $true
                            }
                        }
                        
                        if ($adapterApplied) { $appliedCount++ }
                    }
                }
            }
            if ($appliedCount -gt 0) { Write-Host "STABILITY_FIX_APPLIED" }
        `;

        let fixApplied = false;
        try {
            const { stdout } = await runPowerShell(stabilityFixScript);
            if (stdout.includes('STABILITY_FIX_APPLIED')) {
                fixApplied = true;
                console.log(chalk.green('  Applied network adapter stability fixes (EEE/ULP disabled, ITR optimized).'));
                console.log(chalk.gray(stdout.trim()));
                await writeLog('Applied network adapter stability fixes.', 'INFO');
            }
        } catch (error) {
            await writeLog(`Stability fix failed: ${error.message}`, 'DEBUG');
        }

        // Only suggest/perform restart if fixes were applied or if running manually
        let confirmRestart = false;
        if (argv.yes && !argv.silent) {
            confirmRestart = true;
        } else if (!argv.silent) {
            const response = await inquirer.prompt([{
                type: 'confirm',
                name: 'restart',
                message: 'Do you want to restart all physical network adapters to apply changes? (Briefly drops connection)',
                default: fixApplied
            }]);
            confirmRestart = response.restart;
        } else if (argv.yes && argv.silent && fixApplied) {
            confirmRestart = true;
        }

        if (confirmRestart) {
            console.log(chalk.yellow('  Restarting physical adapters...'));
            const restartScript = `
                $adapters = Get-NetAdapter -Physical
                foreach ($adapter in $adapters) {
                    Write-Host "    Restarting $($adapter.Name)..."
                    Restart-NetAdapter -Name $adapter.Name -Confirm:$false
                }
            `;
            try {
                await runPowerShell(restartScript);
                await writeLog('Restarted all physical network adapters.', 'INFO');
            } catch (error) {
                throw new Error(`Failed to restart adapters: ${error.message}`);
            }
            return { message: 'Network stack reset, stability fixes applied, and adapters restarted.' };
        }

        return { message: 'Network stack reset and stability fixes applied (Restart may be required for full effect).' };
    });
}
