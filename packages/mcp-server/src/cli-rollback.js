#!/usr/bin/env node
import { FileShardedStorage } from './storage.js';

function parseArgs(argv) {
  let dataDir = process.env.LAB_DATA_DIR || './lab-data';
  let list = false;
  let help = false;
  let logId = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i += 1;
    } else if (arg === '--list' || arg === '-l') {
      list = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (!arg.startsWith('-') && !logId) {
      logId = arg;
    }
  }
  return { dataDir, list, help, logId };
}

async function main() {
  const { dataDir, list, help, logId } = parseArgs(process.argv.slice(2));
  if (help || (!list && !logId)) {
    console.log(
      [
        '用法: lab-assistant-rollback [--dir <LAB_DATA_DIR>] [--list | <logId>]',
        '',
        '示例:',
        '  npm run rollback -- --dir ./lab-data --list',
        '  npm run rollback -- --dir ./lab-data audit-2026-12-15T...'
      ].join('\n')
    );
    process.exit(help ? 0 : 1);
  }

  const storage = new FileShardedStorage({ dataDir, mode: 'read-write' });

  if (list) {
    const logs = await storage.listEntities('audit_logs');
    if (logs.length === 0) {
      console.log(`(无审计日志: ${storage.dataDir}/audit_logs)`);
      return;
    }
    for (const log of logs) {
      const status = log.rolledBack ? '[已回滚]' : '[可回滚]';
      console.log(`${status} ${log.logId} | ${log.timestamp} | ${log.targetPath} | ${log.summary}`);
    }
    return;
  }

  const res = await storage.rollbackAuditLog(logId);
  console.log(`已回滚 ${res.targetPath} (日志 ${res.logId}, 时间 ${res.rolledBackAt})`);
}

main().catch((err) => {
  console.error(`回滚失败: ${err.message}`);
  process.exit(1);
});
