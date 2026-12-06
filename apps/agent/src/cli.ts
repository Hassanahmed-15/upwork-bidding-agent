/**
 * uba-agent CLI. Run via:  npm run agent -- <command>
 */
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_PREFERENCES, isRunDue } from '@uba/shared';
import { HttpAgentApi } from './core/api';
import { loadConfig, secretValues } from './core/config';
import { checkAll } from './core/integrations';
import { installDaemon, launchdStatus, LOG_DIR, syncSearchSchedule, uninstallAll } from './core/launchd';
import { errorMessage, logger, setRedactions } from './core/log';
import { recommendModels } from './core/models';
import { keychainDelete, keychainGet, keychainSet } from './core/secrets';
import { upworkLogin, upworkLogout, UpworkSession } from './upwork/mcp';
import { planSearch } from './upwork/discovery';
import { sendSearchReminder } from './core/reminders';
import { Notifier } from './notify/telegram';

const log = logger('cli');
const SECRET_NAMES = ['AGENT_TOKEN', 'GITHUB_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'TELEGRAM_BOT_TOKEN', 'PEXELS_API_KEY'];

const HELP = `Upwork Bidding Agent (local)

Usage: npm run agent -- <command> [options]

Daemon & scheduling
  daemon                     Run the background agent (launchd runs this)
  launchd:install            Install + start the launchd agent (starts at login, restarts on crash)
  launchd:uninstall          Stop and remove launchd jobs
  launchd:status             Show launchd job state
  search:now                 Run a job search now (user-directed; the only way searches start)
  search:scheduled           (launchd) Send a search reminder if one is due

Integrations
  doctor                     Check Ollama, Upwork MCP, GitHub, Cloudflare, Telegram, Playwright, sandbox
  models:recommend           Recommend Ollama models for this Mac
  upwork:login               Sign in to the official Upwork MCP server (OAuth in your browser)
  upwork:tools               List the MCP tools available to your Upwork account
  upwork:logout              Remove stored Upwork tokens
  secrets:set <NAME>         Store a secret in the macOS Keychain (${SECRET_NAMES.join(', ')})
  secrets:list               Show which secrets are set (values are never printed)
  secrets:delete <NAME>      Remove a secret from the Keychain

Local test mode (no cloud needed)
  local:run --job <file.json> [--approve] [--requirements "..."] [--model qwen3.5:9b] [--force] [--deploy] [--serve]
`;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(name);

async function readHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8').trim();
  }
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput.bind(rl);
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => write(s.startsWith(prompt) ? s : '');
    rl.question(prompt, (v) => {
      rl.close();
      process.stdout.write('\n');
      resolve(v.trim());
    });
  });
}

function api() {
  const cfg = loadConfig();
  if (!cfg.dashboardUrl || !cfg.agentToken) throw new Error('DASHBOARD_URL and AGENT_TOKEN must be set (see SETUP.md)');
  return new HttpAgentApi(cfg.dashboardUrl, cfg.agentToken);
}

async function main() {
  const cmd = process.argv[2];
  try {
    setRedactions(secretValues(loadConfig()));
  } catch (err) {
    if (cmd !== 'secrets:set') throw err;
  }
  switch (cmd) {
    case 'daemon': {
      const { runDaemon } = await import('./daemon');
      await runDaemon();
      return;
    }
    case 'doctor': {
      const cfg = loadConfig();
      let prefs = DEFAULT_PREFERENCES;
      if (cfg.dashboardUrl && cfg.agentToken) {
        try {
          prefs = (await api().config()).preferences;
          console.log(`Dashboard API: connected (${cfg.dashboardUrl})`);
        } catch (err) {
          console.log(`Dashboard API: ERROR ${errorMessage(err)}`);
        }
      } else console.log('Dashboard API: not configured (DASHBOARD_URL / AGENT_TOKEN)');
      const states = await checkAll(cfg, prefs);
      for (const [k, v] of Object.entries(states)) console.log(`${k.padEnd(12)} ${v!.status.toUpperCase().padEnd(15)} ${v!.detail}`);
      console.log(`\nWorkspaces: ${cfg.workspacesDir}\nData: ${cfg.dataDir}\nLogs: ${LOG_DIR}`);
      return;
    }
    case 'models:recommend': {
      const r = recommendModels();
      console.log(`${r.chip}, ${r.memoryGb} GB unified memory\nDefault model: ${r.defaultModel}\nWebsite coder: ${r.coderModel}\n- ${r.notes.join('\n- ')}\n\n${r.pullCommands.join('\n')}`);
      return;
    }
    case 'upwork:login': {
      const tools = await upworkLogin(loadConfig());
      const { reason } = planSearch(tools);
      console.log(`\nConnected to Upwork MCP. ${tools.length} tools available:\n${tools.map((t) => `  - ${t.name}: ${t.description.slice(0, 100)}`).join('\n')}\n\nJob discovery: ${reason}`);
      return;
    }
    case 'upwork:tools': {
      const s = new UpworkSession(loadConfig());
      await s.connect();
      for (const t of s.tools) console.log(`- ${t.name}\n    ${t.description.slice(0, 200)}\n    input: ${JSON.stringify(t.inputSchema).slice(0, 300)}`);
      console.log(`\nJob discovery: ${planSearch(s.tools).reason}`);
      await s.close();
      return;
    }
    case 'upwork:logout':
      upworkLogout(loadConfig());
      console.log('Upwork tokens removed from Keychain.');
      return;
    case 'secrets:set': {
      const name = process.argv[3];
      if (!name || !SECRET_NAMES.includes(name)) throw new Error(`Usage: secrets:set <${SECRET_NAMES.join('|')}>`);
      const value = await readHidden(`Value for ${name} (input hidden): `);
      if (!value) throw new Error('Empty value');
      keychainSet(name, value);
      console.log(`${name} stored in the macOS Keychain (service "uba-agent"). Restart the agent to pick it up.`);
      return;
    }
    case 'secrets:list':
      for (const n of SECRET_NAMES) console.log(`${n.padEnd(22)} ${process.env[n] ? 'set in .env' : keychainGet(n) ? 'set in Keychain' : 'not set'}`);
      return;
    case 'secrets:delete':
      keychainDelete(process.argv[3] ?? '');
      console.log('Removed (if it existed).');
      return;
    case 'launchd:install': {
      const path = installDaemon();
      console.log(`Installed and started ${path}\nLogs: ${LOG_DIR}/agent.log\nThe search calendar job is created automatically from your dashboard schedule once the agent connects.`);
      return;
    }
    case 'launchd:uninstall':
      uninstallAll();
      console.log('launchd jobs removed.');
      return;
    case 'launchd:status':
      console.log(launchdStatus());
      return;
    case 'search:now': {
      const id = await api().enqueueTask({ type: 'search_jobs', payload: { trigger: 'cli' }, dedupe_key: 'search_jobs', priority: 40 });
      console.log(`Search queued (task ${id}).`);
      return;
    }
    case 'search:scheduled': {
      const a = api();
      const remote = await a.config();
      syncSearchSchedule(remote.schedules);
      const due = remote.schedules.filter((s) => isRunDue({ time_of_day: s.time_of_day, timezone: s.timezone, enabled: s.enabled }, s.last_run_at ? new Date(s.last_run_at) : null, new Date(), 240));
      if (!due.length) {
        console.log('No reminder due (already sent or disabled).');
        return;
      }
      // Reminder only (Upwork API & MCP Terms: searches must be user-directed).
      const s = due[0]!;
      const cfg = loadConfig();
      await sendSearchReminder(a, new Notifier(a, cfg.telegramBotToken, remote.preferences), s, remote.preferences.dashboard_url || cfg.dashboardUrl);
      console.log(`Search reminder sent for ${s.time_of_day} ${s.timezone}.`);
      return;
    }
    case 'local:run': {
      const jobArg = arg('--job');
      if (!jobArg) throw new Error('local:run requires --job <file.json>');
      // `npm run agent` executes in apps/agent; resolve relative to where the user ran it.
      const jobFile = resolve(process.env.INIT_CWD ?? process.cwd(), jobArg);
      const { localRun } = await import('./local-run');
      await localRun({ jobFile, approve: flag('--approve'), requirements: arg('--requirements'), model: arg('--model'), force: flag('--force'), deploy: flag('--deploy'), keepServer: flag('--serve') });
      return;
    }
    default:
      console.log(HELP);
      if (cmd && cmd !== 'help' && cmd !== '--help') process.exitCode = 1;
  }
}

main().catch((err) => {
  log.error(errorMessage(err));
  process.exit(1);
});
