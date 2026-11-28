import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

export const TASK_ALIASES = {
    clean: ['cleanup', 'recyclebin', 'diskcleanup'],
    cleanit: ['cleanup', 'recyclebin', 'diskcleanup'],
    'clean-it': ['cleanup', 'recyclebin', 'diskcleanup'],
    cleanup: ['cleanup'],
    temp: ['cleanup'],
    slop: ['slop'],
    debloat: ['slop'],
    hwinfo: ['hwInfo'],
    info: ['hwInfo'],
    sysinfo: ['hwInfo'],
    update: ['winUpdate', 'winget', 'choco'],
    updates: ['winUpdate', 'winget', 'choco'],
    winupdate: ['winUpdate'],
    windowsupdate: ['winUpdate'],
    winget: ['winget'],
    choco: ['choco'],
    chocolatey: ['choco'],
    dism: ['dism'],
    sfc: ['sfc'],
    recyclebin: ['recyclebin'],
    trash: ['recyclebin'],
    cuttingedge: ['cuttingEdge'],
    tweaks: ['cuttingEdge'],
    gaming: ['cuttingEdge'],
    diskcleanup: ['diskcleanup'],
    wucleanup: ['wucleanup'],
    dns: ['dns'],
    net: ['network'],
    network: ['network'],
    optimize: ['optimize'],
    trim: ['optimize'],
    defrag: ['optimize'],
};

export function createCliParser(rawArgs, version = '26.10.0') {
    return yargs(rawArgs)
        .parserConfiguration({ 'boolean-negation': false })
        .scriptName('winslopr')
        .usage('Usage: $0 [tasks...] [options]')
        .version(version)
        .alias('version', 'v')
        .option('silent', {
            alias: 's',
            type: 'boolean',
            description: 'Run in non-interactive mode (uses Smart-Throttling)',
            default: false,
        })
        .option('yes', {
            alias: 'y',
            type: 'boolean',
            description: 'Automatically answer yes to all prompts (Yes to All)',
            default: false,
        })
        .option('tasks', {
            alias: 't',
            type: 'array',
            description: 'Specify which tasks or aliases to run (e.g., -t network dns)',
        })
        .option('info', {
            alias: 'i',
            type: 'boolean',
            description: 'Show system hardware & OS information and exit (read-only)',
            default: false,
        })
        .option('force', {
            alias: 'f',
            type: 'boolean',
            description: 'Force running all selected tasks, bypassing Smart-Throttle intervals in silent mode',
            default: false,
        })
        .option('no-throttle', {
            type: 'boolean',
            description: 'Disable Smart-Throttling entirely (skips both reading and writing state file)',
            default: false,
        })
        .option('config', {
            alias: 'c',
            type: 'string',
            description: 'Path to a custom configuration JSON file',
        })
        .option('dry-run', {
            type: 'boolean',
            description: 'Preview every planned action & registry change without modifying the system',
            default: false,
        })
        .option('doctor', {
            type: 'boolean',
            description: 'Run a fast, read-only system health audit (SMART, GPU/AI/Dev, Security, Network)',
            default: false,
        })
        .option('json', {
            type: 'boolean',
            description: 'Emit structured JSON output (use with --doctor)',
            default: false,
        })
        .option('html', {
            type: 'string',
            description: 'Export --doctor health report to an HTML file (default: winslopr-doctor-report.html)',
        })
        .option('restore', {
            type: 'string',
            description: 'List or restore registry snapshots from %LOCALAPPDATA%\\winslopr-backups\\ (pass timestamp, "latest", or omit to list)',
        })
        .example('$0 --doctor', 'Run a read-only system, NVMe SMART & AI/dev health check')
        .example('$0 --doctor --json', 'Output machine-readable JSON health report')
        .example('$0 --dry-run -t slop cuttingEdge', 'Preview slop & tweak registry changes without applying')
        .example('$0 -s -y', 'Automated silent maintenance with Smart-Throttling')
        .example('$0 clean -s -y', 'Purge temp files, Recycle Bin, shader & crash caches')
        .example('$0 --restore latest', 'Restore the most recent automatic registry backup')
        .help()
        .alias('help', 'h');
}

export function parseCliArgs(rawArgs = hideBin(process.argv), version = '26.10.0') {
    return createCliParser(rawArgs, version).parseSync();
}

export function resolveRequestedTasks(requestedTasks, validTaskKeys, aliases = TASK_ALIASES) {
    const validLookup = new Map(validTaskKeys.map((k) => [k.toLowerCase(), k]));
    const tasksToRun = [];
    const unknownTasks = [];

    for (const rawReq of requestedTasks) {
        const req = String(rawReq).trim();
        if (!req) continue;
        const lower = req.toLowerCase();

        if (aliases[lower]) {
            tasksToRun.push(...aliases[lower].filter((k) => validTaskKeys.includes(k)));
        } else if (validLookup.has(lower)) {
            tasksToRun.push(validLookup.get(lower));
        } else {
            unknownTasks.push(req);
        }
    }

    return {
        tasksToRun: [...new Set(tasksToRun)],
        unknownTasks: [...new Set(unknownTasks)],
    };
}

export function shouldUseState(argv) {
    if (!argv) return true;
    return !Boolean(argv['no-throttle'] || argv.noThrottle || argv['dry-run'] || argv.dryRun);
}

export function shouldApplyThrottle(argv) {
    if (!argv) return false;
    return Boolean(argv.silent && !argv.force && !argv['no-throttle'] && !argv.noThrottle);
}

export function isTaskThrottled(taskKey, state, intervalDays, nowMs, isThrottledSession) {
    if (!isThrottledSession || !intervalDays || intervalDays <= 0) {
        return { throttled: false, lastRunStr: null, daysLeft: '0.0' };
    }
    const msInDay = 24 * 60 * 60 * 1000;
    const intervalMs = intervalDays * msInDay;
    const lastRunMs = state && state[taskKey] ? new Date(state[taskKey]).getTime() : 0;

    if (lastRunMs > 0 && Number.isFinite(lastRunMs) && nowMs - lastRunMs < intervalMs) {
        return {
            throttled: true,
            lastRunStr: new Date(lastRunMs).toLocaleString(),
            daysLeft: ((intervalMs - (nowMs - lastRunMs)) / msInDay).toFixed(1),
        };
    }

    return { throttled: false, lastRunStr: null, daysLeft: '0.0' };
}

export function getShortAliasesList(aliases = TASK_ALIASES, validTaskKeys = []) {
    const validLower = new Set(validTaskKeys.map((k) => k.toLowerCase()));
    return Object.entries(aliases)
        .filter(([alias, targets]) => !validLower.has(alias) || targets.length > 1)
        .map(([alias, targets]) => `${alias} -> [${targets.join(', ')}]`);
}
