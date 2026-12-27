const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const script = path.resolve(__dirname, '../../scripts/news-snapshot-branch.sh');
describe('rolling news snapshot publication', function () {
  this.timeout(20000);
  it('reuses one branch, keeps an in-flight PR, fails on permission or foreign changes, never pushes main', function () {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'weaver-news-'));
    const repo = path.join(temp, 'repo');
    const remote = path.join(temp, 'remote.git');
    const output = path.join(temp, 'output');
    const calls = path.join(temp, 'calls');
    const bin = path.join(temp, 'bin');
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim();
    const generated = ['data/news.json', 'js/data/news-snapshot.js', 'dist/bundle.js', 'dist/bundle.min.js', 'docs/status-ledger.yml', 'docs/security/evidence/gitleaks-changeset-scan.json'];
    function write(name, value) {
      const p = path.join(repo, name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, value);
    }
    function run(action, extra = {}) {
      fs.writeFileSync(output, '');
      return spawnSync('bash', [script, action], { cwd: repo, encoding: 'utf8', env: {
        ...process.env, PATH: bin + ':' + process.env.PATH, GITHUB_REPOSITORY: 'fixture/repo',
        GITHUB_OUTPUT: output, CALLS: calls, PR_COUNT: '0', ...extra,
      } });
    }
    try {
      fs.mkdirSync(repo); fs.mkdirSync(bin);
      execFileSync('git', ['init', '--bare', remote], { stdio: 'ignore' });
      git('init', '-b', 'main'); git('config', 'user.name', 'fixture'); git('config', 'user.email', 'fixture@example.invalid');
      for (const p of generated) write(p, 'baseline');
      git('add', '.'); git('commit', '-m', 'baseline'); git('remote', 'add', 'origin', remote); git('push', 'origin', 'main');
      const baseline = git('rev-parse', 'HEAD');
      fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/bash\necho "$*" >> "$CALLS"\nif [ "$2" = list ]; then if [[ "$*" == *"--state closed"* ]]; then echo "${CLOSED_COUNT:-0}"; else echo "$PR_COUNT"; fi; else exit "${PR_FAIL:-0}"; fi\n', { mode: 0o755 });
      let result = run('gate');
      assert.equal(result.status, 0, result.stderr); assert.match(fs.readFileSync(output, 'utf8'), /refresh=true/);
      write('data/news.json', 'updated');
      result = run('publish', { PR_FAIL: '1' });
      assert.notEqual(result.status, 0);
      let refs = git('ls-remote', '--heads', 'origin');
      assert.match(refs, /refs\/heads\/bot\/news-snapshot/);
      assert.equal(refs.split('\n').length, 2);
      assert.match(refs, new RegExp(baseline + '\\s+refs/heads/main'));
      git('reset', '--hard', baseline); // simulate next checkout of protected main
      result = run('gate', { PR_FAIL: '1' });
      assert.notEqual(result.status, 0); assert.equal(git('ls-remote', '--heads', 'origin'), refs);
      result = run('gate', { CLOSED_COUNT: '1', PR_FAIL: '1' });
      assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /not be reopened/);
      result = run('gate', { PR_COUNT: '1' });
      assert.equal(result.status, 0, result.stderr); assert.match(fs.readFileSync(output, 'utf8'), /refresh=false/);
      assert.equal(git('ls-remote', '--heads', 'origin'), refs);
      git('fetch', 'origin', 'refs/heads/bot/news-snapshot');
      git('merge', '--ff-only', 'FETCH_HEAD'); git('push', 'origin', 'main'); // owner merge
      result = run('gate');
      assert.equal(result.status, 0, result.stderr); assert.match(fs.readFileSync(output, 'utf8'), /refresh=true/);
      write('data/news.json', 'next snapshot'); result = run('publish');
      assert.equal(result.status, 0, result.stderr); assert.equal(git('ls-remote', '--heads', 'origin').split('\n').length, 2);
      write('unrelated.txt', 'manual edit'); git('add', 'unrelated.txt'); git('commit', '-m', 'foreign commit');
      git('push', 'origin', 'HEAD:refs/heads/bot/news-snapshot');
      git('reset', '--hard', 'origin/main');
      result = run('gate'); assert.notEqual(result.status, 0); assert.match(result.stdout, /non-bot commits/);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  });
});
