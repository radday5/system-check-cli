#!/usr/bin/env node

import os from 'os';
import { createRequire } from 'module';
import chalk from 'chalk';
import inquirer from 'inquirer';

import {
    ensureTempDir,
    writeLog,
    checkAdmin,
    isAdmin,
    logFile,
    loadState,
    saveState
} from './src/utils/helpers.js';
import { loadConfig } from './src/utils/config.js';
import {
    TASK_ALIASES,
    parseCliArgs,
    resolveRequestedTasks,
    shouldUseState,
    shouldApplyThrottle,
    isTaskThrottled,
    getShortAliasesList
} from './src/utils/cli.js';
import {
    listSnapshots,
    restoreSnapshot,
    printSnapshotList
} from './src/utils/backup.js';

import { runSlopRemoval } from './src/tasks/slop.js';
import { runHardwareCheck } from './src/tasks/systemInfo.js';
import {
    runWindowsUpdates,
    runWingetUpdates,
    runChocoUpdates
} from './src/tasks/updates.js';
import {
    runDismCheck,
    runSfcScan,
    runDiskOptimization
} from './src/tasks/maintenance.js';
import {
    runTempFileCleanup,
    runDnsFlush,
    runRecycleBinCleanup,
    runDiskCleanup,
    runWindowsUpdateCacheCleanup
} from './src/tasks/cleanup.js';
import { runNetworkRepair } from './src/tasks/network.js';
import { runCuttingEdgeEnhancements } from './src/tasks/cuttingEdge.js';
import { runDoctorAudit } from './src/tasks/doctor.js';

const require = createRequire(import.meta.url);
const pkg = require('./package.json');

const argv = parseCliArgs(undefined, pkg.version);

async function handleRestoreMode() {
    const target = String(argv.restore || '').trim();
    const isListOnly = !target || target.toLowerCase() === 'list';

    if (isListOnly) {
        const snapshots = await listSnapshots();
        printSnapshotList(snapshots);
        return;
    }

    if (!argv.dryRun) {
        await checkAdmin();
    }

    const preview = await restoreSnapshot(target, { dryRun: true });
    if (preview.status === 'empty') {
        console.log(chalk.yellow('No registry backups exist yet. Run `slop` or `cuttingEdge` first to generate automatic snapshots.'));
        return;
    }
    if (preview.status === 'not_found') {
        console.error(chalk.red(`Snapshot "${target}" not found.`));
        printSnapshotList(preview.snapshots);
        process.exit(1);
    }
    if (preview.status === 'no_reg_files') {
        console.log(chalk.yellow(`Snapshot "${preview.snapshot.timestamp}" contains no .reg files to restore.`));
        return;
    }

    if (argv.dryRun) {
        console.log(chalk.cyan(`[DRY-RUN] Would restore snapshot ${preview.snapshot.timestamp} (${preview.regFiles.length} .reg file(s)):`));
        preview.regFiles.forEach((f) => console.log(chalk.gray(`  - reg.exe import "${f}"`)));
        return;
    }

    let confirmed = Boolean(argv.yes || argv.silent);
    if (!confirmed) {
        const answer = await inquirer.prompt([{
            type: 'confirm',
            name: 'confirmRestore',
            message: `Restore ${preview.regFiles.length} registry key backup(s) from snapshot "${preview.snapshot.timestamp}"?`,
            default: true,
        }]);
        confirmed = answer.confirmRestore;
    }

    if (!confirmed) {
        console.log(chalk.yellow('Registry restore cancelled.'));
        return;
    }

    try {
        const result = await restoreSnapshot(target, { dryRun: false });
        if (result.status === 'restored') {
            console.log(chalk.bold.green(`\n✓ Restored ${result.restoredCount} registry backup file(s) from ${result.snapshot.timestamp}.`));
            console.log(chalk.gray('A sign-out or reboot may be required for all Explorer/Policy changes to take effect.'));
        } else {
            console.log(chalk.yellow(`\nRestored ${result.restoredCount} file(s), ${result.failedCount} failed. Check log: ${logFile}`));
        }
    } catch (err) {
        console.error(chalk.red(`\n✗ Registry restore failed: ${err.message}`));
        await writeLog(`Registry restore failed for "${target}": ${err.message}`, 'ERROR');
        process.exit(1);
    }
}

async function main() {
    await ensureTempDir();
    if (os.platform() !== 'win32') {
        console.error(chalk.red('ERROR: This tool is designed for Windows system maintenance only.'));
        process.exit(1);
    }

    const suppressBanner = Boolean(argv.doctor && argv.json);
    if (!suppressBanner) {
        console.log(chalk.bold.cyan(`=== Winslopr v${pkg.version}: Windows Slop Remover & Maintenance Tool ===\n`));
    }
    await writeLog(`Winslopr v${pkg.version} started.`);

    if (argv.doctor) {
        await runDoctorAudit(argv, pkg.version);
        process.exit(0);
    }

    if (argv.restore !== undefined) {
        await handleRestoreMode();
        process.exit(0);
    }

    const config = await loadConfig(argv.config);

    if (argv.info) {
        await runHardwareCheck();
        process.exit(0);
    }

    const tasks = {
        slop: { name: config.slop.name, task: () => runSlopRemoval(argv), checked: config.slop.checked },
        hwInfo: { name: config.hwInfo.name, task: () => runHardwareCheck(), checked: config.hwInfo.checked },
        winUpdate: { name: config.winUpdate.name, task: () => runWindowsUpdates(argv), checked: config.winUpdate.checked },
        winget: { name: config.winget.name, task: () => runWingetUpdates(argv), checked: config.winget.checked },
        choco: { name: config.choco.name, task: () => runChocoUpdates(argv), checked: config.choco.checked },
        dism: { name: config.dism.name, task: () => runDismCheck(argv), checked: config.dism.checked },
        sfc: { name: config.sfc.name, task: () => runSfcScan(argv), checked: config.sfc.checked },
        cleanup: { name: config.cleanup.name, task: () => runTempFileCleanup(argv), checked: config.cleanup.checked },
        recyclebin: { name: config.recyclebin.name, task: () => runRecycleBinCleanup(argv), checked: config.recyclebin.checked },
        cuttingEdge: { name: config.cuttingEdge.name, task: () => runCuttingEdgeEnhancements(argv), checked: config.cuttingEdge.checked },
        diskcleanup: { name: config.diskcleanup.name, task: () => runDiskCleanup(argv), checked: config.diskcleanup.checked },
        wucleanup: { name: config.wucleanup.name, task: () => runWindowsUpdateCacheCleanup(argv), checked: config.wucleanup.checked },
        dns: { name: config.dns.name, task: () => runDnsFlush(argv), checked: config.dns.checked },
        network: { name: config.network.name, task: () => runNetworkRepair(argv), checked: config.network.checked },
        optimize: { name: config.optimize.name, task: () => runDiskOptimization(argv), checked: config.optimize.checked },
    };

    const validTaskKeys = Object.keys(tasks);
    const requestedTasks = [];
    if (argv._ && argv._.length > 0) {
        requestedTasks.push(...argv._.map(String));
    }
    if (argv.tasks && argv.tasks.length > 0) {
        requestedTasks.push(...argv.tasks.map(String));
    }

    let tasksToRun = [];
    if (requestedTasks.length > 0) {
        const resolved = resolveRequestedTasks(requestedTasks, validTaskKeys, TASK_ALIASES);
        tasksToRun = resolved.tasksToRun;

        if (resolved.unknownTasks.length > 0) {
            console.warn(chalk.yellow(`WARNING: Unknown task(s): ${resolved.unknownTasks.join(', ')}`));
            console.log(chalk.cyan(`Valid tasks: ${validTaskKeys.join(', ')}`));
            console.log(chalk.gray(`Aliases: ${getShortAliasesList(TASK_ALIASES, validTaskKeys).join(' | ')}`));
            await writeLog(`Unknown task(s) requested: ${resolved.unknownTasks.join(', ')}`, 'WARN');
            if (tasksToRun.length === 0) {
                process.exit(1);
            }
        }
    } else if (argv.silent) {
        tasksToRun = validTaskKeys.filter((key) => tasks[key].checked);
    } else {
        const response = await inquirer.prompt([
            {
                type: 'checkbox',
                name: 'selectedTasks',
                message: 'Please select the maintenance tasks to run:',
                choices: Object.entries(tasks).map(([key, value]) => ({
                    name: value.name,
                    value: key,
                    checked: value.checked,
                })),
            },
        ]);
        tasksToRun = response.selectedTasks;
    }

    if (tasksToRun.length === 0) {
        console.log(chalk.yellow('No tasks selected. Exiting.'));
        return;
    }

    if (argv.dryRun) {
        const elevated = await isAdmin();
        console.log(chalk.bold.yellow('[DRY-RUN MODE] Previewing actions only — no system files, registry keys, or state will be modified.'));
        if (!elevated) {
            console.log(chalk.gray('Note: Running preview without Administrator privileges. Applying changes will require an elevated terminal.'));
        }
    } else {
        await checkAdmin();
    }

    console.log('');

    const useState = shouldUseState(argv);
    const isThrottledSession = shouldApplyThrottle(argv);
    const state = useState ? await loadState() : {};
    const now = Date.now();

    if (!useState && (argv.noThrottle || argv['no-throttle'])) {
        await writeLog('Smart-Throttling disabled (--no-throttle): skipping reading and writing winslopr-state.json.');
    }

    // Run tasks sequentially to prevent console output overlap
    for (const taskKey of tasksToRun) {
        if (!tasks[taskKey]) continue;

        const throttleCheck = isTaskThrottled(
            taskKey,
            state,
            config[taskKey]?.intervalDays || 0,
            now,
            isThrottledSession
        );

        if (throttleCheck.throttled) {
            console.log(chalk.yellow(`[SKIPPED] ${tasks[taskKey].name} - Recently run on ${throttleCheck.lastRunStr} (Next run in ${throttleCheck.daysLeft} days)`));
            await writeLog(`Task [${taskKey}] skipped due to throttle. Last run: ${throttleCheck.lastRunStr}`);
            continue;
        }

        console.log(chalk.bold.cyan('\n>> Running Task: ' + tasks[taskKey].name));
        const success = await tasks[taskKey].task();

        if (useState && success !== false) {
            state[taskKey] = new Date().toISOString();
            await saveState(state);
        }
    }

    if (argv.dryRun) {
        console.log(chalk.bold.yellow('\n=== DRY-RUN PREVIEW COMPLETE (No Changes Applied) ==='));
    } else {
        console.log(chalk.bold.green('\n=== MAINTENANCE COMPLETE ==='));
    }
    console.log(chalk.gray(`Log file created at: ${logFile}`));
}

main().catch(async (err) => {
    console.error(chalk.red(`\nCRITICAL ERROR: ${err.message}`));
    await writeLog(`Critical script error: ${err.message}`, 'ERROR');
    process.exit(1);
});
