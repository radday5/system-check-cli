import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import chalk from 'chalk';
import { runCommand, writeLog } from './helpers.js';

export function getBackupBaseDir(overrideDir) {
    if (overrideDir) return overrideDir;
    return path.join(process.env.LOCALAPPDATA || os.homedir(), 'winslopr-backups');
}

export function psPathToRegPath(psPath) {
    if (!psPath) return '';
    return String(psPath)
        .trim()
        .replace(/^HKLM:\\/i, 'HKLM\\')
        .replace(/^HKCU:\\/i, 'HKCU\\')
        .replace(/^HKCR:\\/i, 'HKCR\\')
        .replace(/^HKU:\\/i, 'HKU\\')
        .replace(/^HKCC:\\/i, 'HKCC\\')
        .replace(/^HKEY_LOCAL_MACHINE\\/i, 'HKLM\\')
        .replace(/^HKEY_CURRENT_USER\\/i, 'HKCU\\')
        .replace(/\\+$/, '');
}

export function sanitizeKeyFilename(regPath) {
    const clean = regPath.replace(/[^a-zA-Z0-9._-]+/g, '__').replace(/^_+|_+$/g, '');
    if (clean.length <= 100) {
        return `${clean}.reg`;
    }
    const hash = crypto.createHash('sha1').update(regPath).digest('hex').slice(0, 10);
    return `${clean.slice(0, 88)}_${hash}.reg`;
}

export function formatSnapshotTimestamp(date = new Date()) {
    const pad = (n, width = 2) => String(n).padStart(width, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`;
}

export async function createRegistrySnapshot(registryPaths = [], options = {}) {
    const {
        reason = 'manual',
        dryRun = false,
        baseDir,
        execCommand = runCommand,
    } = options;

    const uniqueKeys = [...new Set(registryPaths.map(psPathToRegPath).filter(Boolean))];
    if (uniqueKeys.length === 0) {
        return { dryRun, timestamp: null, snapshotDir: null, keys: [], exportedCount: 0, skippedCount: 0 };
    }

    const timestamp = formatSnapshotTimestamp();
    const rootDir = getBackupBaseDir(baseDir);
    const snapshotDir = path.join(rootDir, timestamp);

    if (dryRun) {
        return {
            dryRun: true,
            timestamp,
            snapshotDir,
            keys: uniqueKeys,
            exportedCount: 0,
            skippedCount: 0,
        };
    }

    await fs.mkdir(snapshotDir, { recursive: true });

    const manifestKeys = [];
    let exportedCount = 0;
    let skippedCount = 0;

    for (const regKey of uniqueKeys) {
        const filename = sanitizeKeyFilename(regKey);
        const outPath = path.join(snapshotDir, filename);
        try {
            await execCommand('reg.exe', ['export', `"${regKey}"`, `"${outPath}"`, '/y']);
            exportedCount++;
            manifestKeys.push({ key: regKey, file: filename, existed: true });
        } catch (err) {
            // Key does not exist yet on this machine — record in manifest and move on
            skippedCount++;
            manifestKeys.push({ key: regKey, file: null, existed: false });
            await writeLog(`Registry backup skipped non-existent key ${regKey}: ${err.message}`, 'DEBUG');
        }
    }

    const manifest = {
        version: 1,
        timestamp,
        reason,
        createdAt: new Date().toISOString(),
        exportedCount,
        skippedCount,
        keys: manifestKeys,
    };

    await fs.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    await writeLog(`Created registry snapshot [${timestamp}] (${reason}): ${exportedCount} key(s) exported to ${snapshotDir}`);

    return {
        dryRun: false,
        timestamp,
        snapshotDir,
        keys: uniqueKeys,
        exportedCount,
        skippedCount,
        manifest,
    };
}

export async function listSnapshots(baseDir) {
    const rootDir = getBackupBaseDir(baseDir);
    let entries;
    try {
        entries = await fs.readdir(rootDir, { withFileTypes: true });
    } catch {
        return [];
    }

    const snapshots = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(rootDir, entry.name);
        let manifest = null;
        try {
            const raw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
            manifest = JSON.parse(raw);
        } catch {
            // Snapshot without manifest is still supported
        }

        let regFiles = [];
        try {
            const dirFiles = await fs.readdir(dir);
            regFiles = dirFiles.filter((f) => f.toLowerCase().endsWith('.reg')).sort();
        } catch {
            // Ignore unreadable directory
        }

        snapshots.push({
            timestamp: entry.name,
            dir,
            reason: manifest?.reason || 'unknown',
            createdAt: manifest?.createdAt || entry.name,
            exportedCount: manifest?.exportedCount ?? regFiles.length,
            regFiles,
            manifest,
        });
    }

    return snapshots.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function restoreSnapshot(target, options = {}) {
    const {
        dryRun = false,
        baseDir,
        execCommand = runCommand,
    } = options;

    const snapshots = await listSnapshots(baseDir);
    if (snapshots.length === 0) {
        return { status: 'empty', snapshots: [], restoredCount: 0, failedCount: 0 };
    }

    const normalized = String(target || '').trim();
    if (!normalized || normalized.toLowerCase() === 'list') {
        return { status: 'list', snapshots, restoredCount: 0, failedCount: 0 };
    }

    // Prevent path traversal: only match against actual listed snapshot folder names
    let chosen = null;
    if (normalized.toLowerCase() === 'latest') {
        chosen = snapshots[0];
    } else {
        chosen = snapshots.find((s) => s.timestamp === normalized);
    }

    if (!chosen) {
        return {
            status: 'not_found',
            target: normalized,
            snapshots,
            restoredCount: 0,
            failedCount: 0,
        };
    }

    if (chosen.regFiles.length === 0) {
        return {
            status: 'no_reg_files',
            snapshot: chosen,
            restoredCount: 0,
            failedCount: 0,
        };
    }

    if (dryRun) {
        return {
            status: 'dry_run',
            snapshot: chosen,
            regFiles: chosen.regFiles.map((f) => path.join(chosen.dir, f)),
            restoredCount: 0,
            failedCount: 0,
        };
    }

    let restoredCount = 0;
    let failedCount = 0;
    const errors = [];

    for (const file of chosen.regFiles) {
        const fullPath = path.join(chosen.dir, file);
        try {
            await execCommand('reg.exe', ['import', `"${fullPath}"`]);
            restoredCount++;
            await writeLog(`Restored registry snapshot file: ${fullPath}`);
        } catch (err) {
            failedCount++;
            errors.push({ file, error: err.message });
            await writeLog(`Failed to restore ${fullPath}: ${err.message}`, 'ERROR');
        }
    }

    return {
        status: failedCount === 0 ? 'restored' : 'partial',
        snapshot: chosen,
        restoredCount,
        failedCount,
        errors,
    };
}

export function printSnapshotList(snapshots, baseDir) {
    const dir = getBackupBaseDir(baseDir);
    if (!snapshots || snapshots.length === 0) {
        console.log(chalk.yellow(`No registry backups found in ${dir}`));
        return;
    }
    console.log(chalk.bold.cyan(`\nAvailable Registry Snapshots (${dir}):\n`));
    snapshots.forEach((snap, idx) => {
        const latestTag = idx === 0 ? chalk.green(' [latest]') : '';
        console.log(
            `  ${chalk.bold(snap.timestamp)}${latestTag}  ` +
            chalk.gray(`reason: ${snap.reason} | ${snap.regFiles.length} .reg file(s)`)
        );
    });
    console.log(chalk.gray('\nRestore with: winslopr --restore <timestamp>  (or: winslopr --restore latest)'));
    console.log(chalk.gray('Preview with: winslopr --restore latest --dry-run'));
}
