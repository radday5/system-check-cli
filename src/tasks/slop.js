import chalk from 'chalk';
import { runPowerShell, runTask } from '../utils/helpers.js';
import { createRegistrySnapshot } from '../utils/backup.js';

export const SLOP_REGISTRY_ENTRIES = [
    // Copilot & Windows AI Features (Windows 11 24H2 / 25H2 / 26H2: Recall, Click to Do, Copilot Key)
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot', name: 'TurnOffWindowsCopilot', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsCopilot', name: 'TurnOffWindowsCopilot', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows AI', name: 'DisableAIDataAnalysis', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Windows AI', name: 'DisableAIDataAnalysis', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows AI', name: 'DisableClickToDo', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Windows AI', name: 'DisableClickToDo', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ClickToDo', value: 0, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows AI', name: 'DisableRecallSnapshots', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Windows AI', name: 'DisableRecallSnapshots', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows AI', name: 'AllowRecallEnablement', value: 0, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows AI', name: 'TurnOffSavingSnapshots', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Windows AI', name: 'TurnOffSavingSnapshots', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Recall', name: 'DisableRecall', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Recall', name: 'DisableRecall', value: 1, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowCopilotButton', value: 0, type: 'DWord' },
    { category: 'AI & Copilot', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'CopilotEnabled', value: 0, type: 'DWord' },

    // Win 11 25H2/26H2 Inbox App AI Hooks (Notepad Cowriter/Rewrite & Paint Cocreator/Generative Fill)
    { category: '25H2/26H2 App AI', path: 'HKLM:\\SOFTWARE\\Policies\\WindowsNotepad', name: 'DisableAIFeatures', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKCU:\\Software\\Policies\\WindowsNotepad', name: 'DisableAIFeatures', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: 'DisableCocreator', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: 'DisableImageCreator', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: 'DisableGenerativeFill', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: 'DisableCocreator', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: 'DisableImageCreator', value: 1, type: 'DWord' },
    { category: '25H2/26H2 App AI', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: 'DisableGenerativeFill', value: 1, type: 'DWord' },

    // Start Menu Web Search, Bing, & Recommendations / Account Badging
    { category: 'Search & Start', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search', name: 'BingSearchEnabled', value: 0, type: 'DWord' },
    { category: 'Search & Start', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer', name: 'DisableSearchBoxSuggestions', value: 1, type: 'DWord' },
    { category: 'Search & Start', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Explorer', name: 'DisableAccountNotifications', value: 1, type: 'DWord' },
    { category: 'Search & Start', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search', name: 'CortanaConsent', value: 0, type: 'DWord' },
    { category: 'Search & Start', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\SearchSettings', name: 'IsDynamicSearchBoxEnabled', value: 0, type: 'DWord' },
    { category: 'Search & Start', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows Search', name: 'EnableSearchHighlights', value: 0, type: 'DWord' },
    { category: 'Search & Start', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Start_AccountNotifications', value: 0, type: 'DWord' },
    { category: 'Search & Start', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowRecommendations', value: 0, type: 'DWord' },
    { category: 'Search & Start', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Start_IrisRecommendations', value: 0, type: 'DWord' },

    // Telemetry & Diagnostic Data
    { category: 'Telemetry', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', name: 'AllowTelemetry', value: 0, type: 'DWord' },
    { category: 'Telemetry', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy', name: 'TailoredExperiencesWithDiagnosticDataEnabled', value: 0, type: 'DWord' },

    // Cloud Bloatware & Spotlight / Lockscreen / Settings Recommendations
    { category: 'Cloud & Spotlight', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableWindowsConsumerFeatures', value: 1, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SilentInstalledAppsEnabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SystemPaneSuggestionsEnabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SoftLandingEnabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'RotatingLockScreenEnabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'RotatingLockScreenOverlayEnabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-310093Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338387Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338388Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338389Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338393Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-353636Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-353694Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-353696Enabled', value: 0, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement', name: 'ScoobeSystemSettingEnabled', value: 0, type: 'DWord' },

    // Desktop Windows Spotlight Icon ("Learn about this picture" bloat)
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\HideDesktopIcons\\NewStartPanel', name: '{2cc5ca98-6485-489a-920e-b3e88a6ccce3}', value: 1, type: 'DWord' },
    { category: 'Cloud & Spotlight', path: 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Personalization', name: 'NoSpotlightOnDesktop', value: 1, type: 'DWord' },

    // File Explorer Promotions / Sync Notifications
    { category: 'Explorer', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowSyncProviderNotifications', value: 0, type: 'DWord' },

    // Microsoft Edge Slop (Copilot Sidebar, Background Running, Startup Boost, Shopping)
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'HubsSidebarEnabled', value: 0, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'ShowAIFeatures', value: 0, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'EdgeShoppingAssistantEnabled', value: 0, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'PersonalizationReportingEnabled', value: 0, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'BackgroundModeEnabled', value: 0, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'StartupBoostEnabled', value: 0, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'HideFirstRunExperience', value: 1, type: 'DWord' },
    { category: 'Edge', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge', name: 'ShowCopilotButton', value: 0, type: 'DWord' },

    // Game DVR / Background Capture Overhead
    { category: 'Gaming & Ads', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR', name: 'AllowGameDVR', value: 0, type: 'DWord' },
    { category: 'Gaming & Ads', path: 'HKCU:\\System\\GameConfigStore', name: 'GameDVR_Enabled', value: 0, type: 'DWord' },

    // Advertising ID
    { category: 'Gaming & Ads', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo', name: 'Enabled', value: 0, type: 'DWord' },

    // Feedback & Diagnostics
    { category: 'Telemetry', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', name: 'DoNotShowFeedbackNotifications', value: 1, type: 'DWord' },

    // News & Interests (Widgets) & Taskbar Slop (Widgets, Chat/Meet icons)
    { category: 'Taskbar & Widgets', path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh', name: 'AllowNewsAndInterests', value: 0, type: 'DWord' },
    { category: 'Taskbar & Widgets', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarDa', value: 0, type: 'DWord' },
    { category: 'Taskbar & Widgets', path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarMn', value: 0, type: 'DWord' },
];

export const TELEMETRY_SERVICES = ['DiagTrack', 'dmwappushservice'];

function psEscape(str) {
    return String(str).replace(/"/g, '`"');
}

export function buildSlopRemovalScript(entries = SLOP_REGISTRY_ENTRIES, services = TELEMETRY_SERVICES) {
    const regLines = entries
        .map((e) => `@{ Path = "${psEscape(e.path)}"; Name = "${psEscape(e.name)}"; Value = ${e.value}; Type = "${psEscape(e.type)}" }`)
        .join(',\n                ');

    const svcList = services.map((s) => `"${psEscape(s)}"`).join(', ');

    return `
        $registryPaths = @(
                ${regLines}
        )

        foreach ($reg in $registryPaths) {
            if (-not (Test-Path $reg.Path)) {
                New-Item -Path $reg.Path -Force | Out-Null
            }
            Set-ItemProperty -Path $reg.Path -Name $reg.Name -Value $reg.Value -Type $reg.Type -Force
            Write-Host "  Set $($reg.Name) to $($reg.Value) in $($reg.Path)"
        }

        # Disable Connected User Experiences & Telemetry Services
        $telemetryServices = @(${svcList})
        foreach ($svc in $telemetryServices) {
            $service = Get-Service -Name $svc -ErrorAction SilentlyContinue
            if ($service) {
                Stop-Service -Name $svc -Force -ErrorAction SilentlyContinue
                Set-Service -Name $svc -StartupType Disabled -ErrorAction SilentlyContinue
                Write-Host "  Disabled Telemetry Service: $svc"
            }
        }
    `;
}

export async function runSlopRemoval(argv = {}) {
    return runTask('Removing Windows Slop (AI, Telemetry, Bing, 25H2/26H2)', async () => {
        const uniqueKeyPaths = SLOP_REGISTRY_ENTRIES.map((e) => e.path);

        if (argv.dryRun) {
            const snapPreview = await createRegistrySnapshot(uniqueKeyPaths, { reason: 'slop', dryRun: true });
            const byCategory = new Map();
            for (const entry of SLOP_REGISTRY_ENTRIES) {
                byCategory.set(entry.category, (byCategory.get(entry.category) || 0) + 1);
            }
            console.log(chalk.cyan(`  [DRY-RUN] Would snapshot ${snapPreview.keys.length} unique registry key(s) into %LOCALAPPDATA%\\winslopr-backups\\`));
            console.log(chalk.cyan(`  [DRY-RUN] Would apply ${SLOP_REGISTRY_ENTRIES.length} registry policies across ${byCategory.size} categories:`));
            for (const [cat, count] of byCategory.entries()) {
                console.log(chalk.gray(`    - ${cat}: ${count} value(s)`));
            }
            console.log(chalk.cyan(`  [DRY-RUN] Would stop & disable telemetry services: ${TELEMETRY_SERVICES.join(', ')}`));
            return { message: `[DRY-RUN] Previewed ${SLOP_REGISTRY_ENTRIES.length} slop policies & ${TELEMETRY_SERVICES.length} services (no changes made).` };
        }

        const snapshot = await createRegistrySnapshot(uniqueKeyPaths, { reason: 'slop' });
        if (snapshot.timestamp) {
            console.log(chalk.gray(`  Registry backup saved: ${snapshot.timestamp} (${snapshot.exportedCount} key(s) exported, restore via: winslopr --restore ${snapshot.timestamp})`));
        }

        const script = buildSlopRemovalScript();
        await runPowerShell(script);
        return { message: 'AI (Copilot/Recall/Notepad/Paint), Bing search, diagnostic telemetry, Edge/Explorer ads, and telemetry services disabled.' };
    });
}
