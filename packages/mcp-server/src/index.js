#!/usr/bin/env node
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { FileShardedStorage } from './storage.js';
import { TOOL_DEFINITIONS, createToolExecutor } from './tools.js';

function sendJsonRpc(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendResult(id, result) {
  sendJsonRpc({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data = undefined) {
  sendJsonRpc({
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) }
  });
}

export async function startMcpServer({
  dataDir = process.env.LAB_DATA_DIR || './lab-data',
  mode = process.env.MCP_MODE || 'read-write',
  allowDelete = process.env.ALLOW_DELETE === 'true',
  input = process.stdin
} = {}) {
  const storage = new FileShardedStorage({ dataDir, mode, allowDelete });
  await storage.ensureDirs();
  const executeTool = createToolExecutor(storage);

  console.error(
    `[lab-assistant-mcp] ready | dataDir=${storage.dataDir} | mode=${storage.mode} | allowDelete=${storage.allowDelete}`
  );

  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch (err) {
      sendError(null, -32700, `JSON Parse error: ${err.message}`);
      return;
    }

    const { id, method, params } = msg;
    // Ignore notifications without id (e.g. notifications/initialized)
    if (id === undefined || id === null) {
      return;
    }

    try {
      if (method === 'initialize') {
        sendResult(id, {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'lab-assistant-mcp',
            version: '0.9.0'
          }
        });
      } else if (method === 'ping') {
        sendResult(id, {});
      } else if (method === 'tools/list') {
        sendResult(id, { tools: TOOL_DEFINITIONS });
      } else if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const result = await executeTool(toolName, toolArgs);
          sendResult(id, {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: false
          });
        } catch (toolErr) {
          sendResult(id, {
            content: [{ type: 'text', text: `ERROR: ${toolErr.message}` }],
            isError: true
          });
        }
      } else {
        sendError(id, -32601, `Method not found: ${method}`);
      }
    } catch (err) {
      sendError(id, -32603, err.message || 'Internal error');
    }
  });

  return rl;
}

const isMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  startMcpServer().catch((err) => {
    console.error(`[lab-assistant-mcp] fatal: ${err.message}`);
    process.exit(1);
  });
}
