#!/usr/bin/env node
import { executePageDataProgram } from './node';
import { gatewayConfig, readPageInput } from './program-input';

try {
  const metadata = await readPageInput(process.stdin);
  const result = await executePageDataProgram(metadata, gatewayConfig(process.env));
  process.stdout.write(JSON.stringify(result) + '\n');
} catch {
  // stdout is the complete artifact channel. stderr does not expose transport credentials.
  process.stderr.write('页面取数程序无法执行，请检查页面参数与部署配置。\n');
  process.exitCode = 1;
}
