#!/usr/bin/env node
/**
 * Fails an image build whose native code was made for another processor or C library.
 *
 * The application is compiled once on the build machine and copied into the image of every
 * platform, so this runs inside each target image: every ELF file under the given folders
 * (and every given file) must be for this processor, and every Node addon must load here.
 * When it fails, the package it names needs installing in the Dockerfile's `native` stage.
 */
import { closeSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MACHINES = { x64: 62, arm64: 183, arm: 40, ia32: 3, ppc64: 21, s390x: 22, riscv64: 243 };
const expected = MACHINES[process.arch];

function elfMachine(file) {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(20);
    if (readSync(fd, head, 0, head.length, 0) < head.length) return null;
    if (head[0] !== 0x7f || head[1] !== 0x45 || head[2] !== 0x4c || head[3] !== 0x46) return null;
    return head[5] === 2 ? head.readUInt16BE(18) : head.readUInt16LE(18);
  } finally {
    closeSync(fd);
  }
}

const seen = new Set();
const problems = [];
const addons = [];
let binaries = 0;

function visit(path) {
  let real;
  try {
    real = realpathSync(path);
  } catch {
    return;
  }
  if (seen.has(real)) return;
  seen.add(real);
  const stats = statSync(real);
  if (stats.isDirectory()) {
    for (const name of readdirSync(real)) visit(join(real, name));
    return;
  }
  if (!stats.isFile() || stats.size < 20) return;
  const machine = elfMachine(real);
  if (machine === null) return;
  binaries += 1;
  if (machine !== expected) problems.push(`${real}: built for ELF machine ${machine}, this image is ${process.arch} (${expected})`);
  else if (real.endsWith('.node')) addons.push(real);
}

for (const path of process.argv.slice(2)) visit(path);

for (const addon of addons) {
  try {
    process.dlopen({ exports: {} }, addon);
  } catch (error) {
    problems.push(`${addon}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (problems.length > 0) {
  console.error(`native-check: ${problems.length} native file(s) do not fit linux/${process.arch}:`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`native-check: ${binaries} native files, ${addons.length} addons loaded, all linux/${process.arch}`);
