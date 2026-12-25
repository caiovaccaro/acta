import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { readProductionWorkflow } from '../validate-production-workflow.mjs';

const root = path.resolve(import.meta.dirname, '../../..');

function run(command, env) {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

test('production validation can execute after a production-mode tool install', async () => {
  const source = await readProductionWorkflow(root);
  assert.match(source, /npm ci --include=dev/);

  const tsxBinary = path.join(root, 'node_modules/.bin/tsx');
  await access(tsxBinary);

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1:5432/acta',
    ADMIN_EMAIL: 'admin@example.invalid',
    ADMIN_PASSWORD: 'synthetic-password-123',
    ADMIN_SESSION_SECRET: 'synthetic-session-secret-1234567890',
  };
  const validate = await run('npm run config:validate:production', env);
  assert.equal(validate.code, 0, validate.stderr);
  assert.match(validate.stdout, /Production configuration is valid/);
  assert.doesNotMatch(`${validate.stdout}\n${validate.stderr}`, /tsx: not found/);
});
