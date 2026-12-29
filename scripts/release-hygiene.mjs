import { readdirSync, readFileSync } from 'node:fs';

if (process.argv.length !== 3 || process.argv[2] !== '--check') {
  console.error('Usage: node scripts/release-hygiene.mjs --check');
  process.exit(2);
}

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const manifest = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const problems = [];

if (!manifest.version || lock.version !== manifest.version || lock.packages?.['']?.version !== manifest.version) {
  problems.push('package.json and both root versions in package-lock.json must agree.');
}

const latestRelease = read('CHANGELOG.md').match(/^## +\[([^\]]+)\] - (Unreleased|\d{4}-\d{2}-\d{2})\s*$/m);
if (!latestRelease || latestRelease[1] !== manifest.version) {
  problems.push(`The latest CHANGELOG.md version must match package.json version ${manifest.version}.`);
} else if (process.env.GITHUB_REF_TYPE === 'tag' && latestRelease[2] === 'Unreleased') {
  problems.push('Date the CHANGELOG.md entry before tagging the release.');
}

const workflowPath = '.github/workflows/';
const workflows = readdirSync(new URL(workflowPath, root)).filter((name) => /\.ya?ml$/i.test(name));
if (workflows.length === 0) problems.push('No GitHub Actions workflows found.');

for (const filename of workflows) {
  const path = workflowPath + filename;
  const lines = read(path).split(/\r?\n/);
  // Workflows use block mappings. Require a single, explicit read-only permission block.
  const permissionKeys = lines.filter((line) => /^\s*["']?permissions["']?\s*:/.test(line));
  const permissionStart = lines.findIndex((line) => /^permissions:\s*(?:#.*)?$/.test(line));
  const permissionEntries = [];
  for (const line of lines.slice(permissionStart + 1)) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    if (/^\S/.test(line)) break;
    permissionEntries.push(line);
  }
  if (permissionKeys.length !== 1 || permissionStart < 0 || permissionEntries.length !== 1 ||
      !/^\s+contents:\s+read\s*(?:#.*)?$/.test(permissionEntries[0])) {
    problems.push(`${path} must grant only top-level contents: read.`);
  }

  for (const [index, line] of lines.entries()) {
    if (/^\s*[^#]*(?:[,{]\s*)["']?(?:permissions|uses)["']?\s*:/.test(line)) {
      problems.push(`${path}:${index + 1} must use block mappings for permissions and uses.`);
    }
    const action = line.match(/^\s*(?:-\s+)?["']?uses["']?\s*:\s*(.*?)\s*(?:#.*)?$/);
    if (action && !/^[\w.-]+(?:\/[\w.-]+)+@[a-f0-9]{40}$/i.test(action[1])) {
      problems.push(`${path}:${index + 1} must pin uses to a full commit SHA.`);
    }
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Release hygiene passed for ${manifest.version} and ${workflows.length} workflows.`);
}
