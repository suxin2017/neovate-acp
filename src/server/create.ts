import fs from 'node:fs/promises';
import path from 'node:path';
import portfinder from 'portfinder';
import { isDev } from '../env';
import {
  PORT_RANGE_END,
  PORT_RANGE_START,
} from './constants';
import type { ServerInstance } from './types';
import { parseArgs, runNeovate } from '@neovate/code';


export async function createNeovateServer(): Promise<ServerInstance> {
  // Fake error for UI testing - set NEOVATE_FAKE_ERROR to trigger
  if (process.env.NEOVATE_FAKE_ERROR) {
    throw new Error(
      process.env.NEOVATE_FAKE_ERROR || 'Fake server error for testing',
    );
  }

  const hostname = '127.0.0.1';
  const port = await portfinder.getPortPromise({
    port: PORT_RANGE_START,
    stopPort: PORT_RANGE_END,
  });


  const argv = await parseArgs([
    'server',
    '--port',
    String(port),
    '--hostname',
    hostname,
    '--quiet',
  ]);

  const { shutdown } = await runNeovate({
    productName: "neovate",
    version: process.env.npm_package_version || '0.1.0',
    plugins: [],
    argv,
  });
  if (!shutdown) {
    throw new Error('Server did not return shutdown function');
  }

  const url = `ws://${hostname}:${port}/ws`;

  return {
    url,
    close() {
      shutdown();
    },
  };
}

