import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parent


class IntegrationGuardTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='orca-integration-guard-')
        self.root = Path(self.temp.name) / 'repo'
        self.root.mkdir()
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.name', 'Guard test')
        self.git('config', 'user.email', 'guard@example.invalid')
        self.git('config', 'rerere.enabled', 'true')
        (self.root / 'payload').write_text('original\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'base')
        base = self.git('rev-parse', 'HEAD').strip()
        self.git('tag', 'v1.0.0')
        self.git('branch', 'fork/topic')
        self.git('checkout', '-qb', 'adapt/topic')
        (self.root / 'payload').write_text('retained\n')
        workflows = self.root / '.github/workflows'
        workflows.mkdir(parents=True)
        (workflows / 'hub-release.yml').write_text('name: hub release\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'topic behavior')
        adapted = self.git('rev-parse', 'HEAD').strip()
        self.git('checkout', '-q', 'main')
        fork = self.root / 'fork'
        fork.mkdir()
        for name in ('integrate.sh', 'actions-guard.sh', 'verify-integration-plan.py'):
            shutil.copy(SOURCE / name, fork / name)
        series = 'topic\tfork/topic@adapt/topic\tfork-only\tfixture\n'
        (fork / 'series').write_text(series)
        plan = {'schemaVersion': 1, 'base': 'v1.0.0', 'baseCommit': base,
                'historicalTarget': adapted, 'seriesSha256': hashlib.sha256(series.encode()).hexdigest(),
                'topics': [{'selector': 'fork/topic@adapt/topic',
                            'refs': {'fork/topic': base, 'adapt/topic': adapted}}],
                'retainedFiles': {'payload': hashlib.sha256(b'retained\n').hexdigest()}}
        (fork / 'integration-plan.json').write_text(json.dumps(plan))
        (self.root / 'FORK.md').write_text('fixture\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'reviewed preparation')
        self.git('branch', 'feat/integration')
        self.git('remote', 'add', 'origin', str(self.root))
        self.env = {**os.environ, 'FORK_REMOTE': 'origin', 'FORK_WORKTREE': str(self.root.parent / 'verify')}

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.root), *args], stderr=subprocess.DEVNULL, text=True)

    def reject(self, message, *args):
        before = self.git('show-ref')
        result = subprocess.run(['bash', 'fork/integrate.sh', *args], cwd=self.root,
                                env=self.env, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn(message, result.stdout + result.stderr)
        # Integration and published tags must survive a rejected operation.
        after = self.git('show-ref')
        protected = lambda text: [line for line in text.splitlines() if ' refs/tags/' in line or ' refs/heads/feat/integration' in line]
        self.assertEqual(protected(before), protected(after))

    def test_missing_plan_rejects_publish_before_effects(self):
        (self.root / 'fork/integration-plan.json').unlink()
        self.reject('reviewed plan and verifier are required', '--publish', 'v1.0.0-hub.1')

    def test_legacy_push_is_rejected_before_effects(self):
        self.reject('--push fue retirado', 'v1.0.0', '--push')
        self.assertFalse(Path(self.env['FORK_WORKTREE']).exists())

    def test_alternate_series_with_backport_is_rejected(self):
        alternate = self.root.parent / 'alternate-series'
        alternate.write_text((self.root / 'fork/series').read_text() + 'backport\tHEAD\tupstream\tinjected\n')
        self.env['FORK_SERIES'] = str(alternate)
        self.reject('series bytes differ', 'v1.0.0', '--dry-run')

    def test_matching_hash_does_not_allow_unsupported_backport(self):
        series = self.root / 'fork/series'
        series.write_text(series.read_text() + 'backport\tHEAD\tupstream\tinjected\n')
        plan = self.root / 'fork/integration-plan.json'
        data = json.loads(plan.read_text())
        data['seriesSha256'] = hashlib.sha256(series.read_bytes()).hexdigest()
        plan.write_text(json.dumps(data))
        self.git('add', '.')
        self.git('commit', '-qm', 'unsupported plan')
        self.reject('unsupported series entry', 'v1.0.0', '--dry-run')

    def test_dirty_metadata_is_rejected(self):
        (self.root / 'FORK.md').write_text('unreviewed\n')
        self.reject('metadata has uncommitted changes', 'v1.0.0', '--dry-run')

    def test_resolved_ref_moved_after_ls_remote_is_rejected(self):
        binary = Path(shutil.which('git')).resolve()
        tools = self.root.parent / 'tools'
        tools.mkdir()
        wrapper = tools / 'git'
        wrapper.write_text('#!/usr/bin/env python3\nimport os,subprocess,sys\na=sys.argv[1:]\n'
                           f'b={str(binary)!r}\n'
                           "if 'fetch' in a and any('refs/heads/adapt/topic:' in x for x in a):\n"
                           f" subprocess.run([b,'-C',{str(self.root)!r},'update-ref','refs/heads/adapt/topic','main'],check=True)\n"
                           'os.execv(b,[b,*a])\n')
        wrapper.chmod(0o755)
        self.env['PATH'] = str(tools) + os.pathsep + self.env['PATH']
        self.reject('resolved reference adapt/topic moved', 'v1.0.0', '--dry-run')

    def test_candidate_with_lost_behavior_cannot_publish(self):
        self.git('tag', 'v1.0.0-hub.1')
        # The candidate lost the retained payload. Reproduction must reject it before push.
        self.reject('retained adjustment', '--publish', 'v1.0.0-hub.1')


    def test_publication_requires_registered_active_release_workflow(self):
        remote = self.root.parent / 'fork.git'
        subprocess.run(['git', 'clone', '-q', '--bare', str(self.root), str(remote)], check=True)
        self.git('remote', 'add', 'test-fork', str(remote))
        self.env['FORK_REMOTE'] = 'test-fork'
        tools = self.root.parent / 'tools'
        tools.mkdir()
        state_file = tools / 'state.json'
        state = {'hub': None, 'upstream': 'active', 'fail_enable': False}
        state_file.write_text(json.dumps(state))
        gh = tools / 'gh'
        gh.write_text('''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
p = Path(os.environ['TEST_GH_STATE'])
state = json.loads(p.read_text())
args = sys.argv[1:]
endpoint = next(a for a in args if a.startswith('repos/'))
if endpoint.endswith('/actions/workflows?per_page=100'):
    print('2\t' + state['upstream'] + '\t.github/workflows/pr.yml')
    if state['hub'] is not None:
        print('1\t' + state['hub'] + '\t.github/workflows/hub-release.yml')
elif endpoint.endswith('/actions/workflows/2/disable'):
    state['upstream'] = 'disabled_manually'
elif endpoint.endswith('/actions/workflows/1/enable'):
    if state['fail_enable']:
        sys.exit(1)
    state['hub'] = 'active'
elif '-X' in args and '/actions/permissions' in endpoint:
    pass
elif endpoint.endswith('/actions/permissions'):
    print('true selected')
elif endpoint.endswith('/actions/permissions/selected-actions'):
    print('true false pnpm/setup@*')
elif endpoint == 'repos/Fede654/orca':
    print('feat/integration')
else:
    raise SystemExit('unexpected API endpoint ' + endpoint)
p.write_text(json.dumps(state))
''')
        gh.chmod(0o755)
        self.env['PATH'] = str(tools) + os.pathsep + self.env['PATH']
        self.env['TEST_GH_STATE'] = str(state_file)

        def run(script, *args):
            return subprocess.run(['bash', 'fork/' + script, *args], cwd=self.root,
                                  env=self.env, capture_output=True, text=True)

        def remote_tag():
            return subprocess.run(['git', '--git-dir', str(remote), 'rev-parse', '--verify',
                                   'refs/tags/v1.0.0-hub.1'], capture_output=True, text=True)

        result = run('integrate.sh', 'v1.0.0')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        result = run('integrate.sh', '--publish', 'v1.0.0-hub.1')
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('hub-release no está listo', result.stdout + result.stderr)
        self.assertNotEqual(remote_tag().returncode, 0)
        self.assertEqual(json.loads(state_file.read_text())['upstream'],
                         'disabled_manually')
        self.assertEqual(self.git('rev-parse', 'feat/integration').strip(),
                         subprocess.check_output(['git', '--git-dir', str(remote), 'rev-parse',
                                                  'feat/integration'], text=True).strip())

        state = json.loads(state_file.read_text())
        state.update(hub='disabled_manually', fail_enable=True)
        state_file.write_text(json.dumps(state))
        result = run('actions-guard.sh', '--check')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(state_file.read_text()), state)
        result = run('integrate.sh', '--publish', 'v1.0.0-hub.1')
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('actions-guard falló', result.stdout + result.stderr)
        self.assertNotEqual(remote_tag().returncode, 0)

        state['fail_enable'] = False
        state_file.write_text(json.dumps(state))
        result = run('integrate.sh', '--publish', 'v1.0.0-hub.1')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(remote_tag().returncode, 0)
        self.assertEqual(json.loads(state_file.read_text())['hub'], 'active')
        self.assertEqual(run('actions-guard.sh', '--check').returncode, 0)

    def test_sync_main_ssh_only_fast_forwards_main_and_restores_actions(self):
        upstream = self.root.parent / 'upstream.git'
        remote = self.root.parent / 'fork.git'
        for path in (upstream, remote):
            subprocess.run(['git', 'clone', '-q', '--bare', str(self.root), str(path)], check=True)
        self.git('remote', 'set-url', 'origin', str(upstream))
        self.git('remote', 'add', 'pr-fede654-orca', str(remote))
        initial = self.git('rev-parse', 'main').strip()
        self.git('commit', '--allow-empty', '-qm', 'upstream advances')
        advanced = self.git('rev-parse', 'main').strip()
        self.git('push', 'origin', 'main')
        tools = self.root.parent / 'tools'
        tools.mkdir()
        state = tools / 'state'
        state.write_text('true')
        gh = tools / 'gh'
        gh.write_text('''#!/usr/bin/env bash
case "$*" in
  "repo sync "*) exit 1 ;;
  *enabled=false*) echo false > "$TEST_GH_STATE" ;;
  *enabled=true*) echo true > "$TEST_GH_STATE" ;;
  *workflows*) printf '1\tactive\t.github/workflows/hub-release.yml\n' ;;
esac
''')
        gh.chmod(0o755)
        git = tools / 'git'
        binary = shutil.which('git')
        git.write_text(f'''#!/usr/bin/env bash
case "$*" in
  "remote get-url --all origin") echo git@github.com:stablyai/orca.git; exit ;;
  "remote get-url --all pr-fede654-orca"|"remote get-url --push --all pr-fede654-orca")
    echo git@github.com:Fede654/orca.git; exit ;;
  "fetch "*)
    {binary} "$@" || exit
    # Interleave a second fetch that replaces FETCH_HEAD before the caller can read it.
    {binary} fetch --no-tags origin refs/heads/feat/integration >/dev/null
    exit ;;
  "push "*)
    test "$(cat "$TEST_GH_STATE")" = false || exit 1
    if [ -n "${{TEST_RACE_MAIN:-}}" ]; then
      {binary} --git-dir "$TEST_FORK_DIR" update-ref refs/heads/main "$TEST_RACE_MAIN" || exit
    fi
    ;;
esac
exec {binary} "$@"
''')
        git.chmod(0o755)
        self.env['PATH'] = str(tools) + os.pathsep + self.env['PATH']
        self.env['TEST_GH_STATE'] = str(state)
        self.env['TEST_FORK_DIR'] = str(remote)

        def remote_ref(ref):
            return subprocess.check_output(['git', '--git-dir', str(remote), 'rev-parse', ref], text=True).strip()

        def sync(*args):
            return subprocess.run(['bash', 'fork/actions-guard.sh', *args], cwd=self.root,
                                  env=self.env, capture_output=True, text=True)

        result = sync("--sync-main")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(remote_ref('main'), advanced)
        self.assertEqual(remote_ref('feat/integration'), initial)
        self.assertEqual(state.read_text().strip(), 'true')

        self.git('checkout', '-qb', 'divergent', initial)
        self.git('commit', '--allow-empty', '-qm', 'fork diverges')
        divergent = self.git('rev-parse', 'HEAD').strip()
        self.git('push', '--force', 'pr-fede654-orca', 'HEAD:main')
        result = sync("--sync-main")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(remote_ref('main'), divergent)
        self.assertEqual(remote_ref('feat/integration'), initial)
        self.assertEqual(state.read_text().strip(), 'true')

        result = sync('--recover-main', advanced)
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(remote_ref('main'), divergent)
        self.assertEqual(state.read_text().strip(), 'true')

        self.env['TEST_RACE_MAIN'] = initial
        result = sync('--recover-main', divergent)
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(remote_ref('main'), initial)
        self.assertEqual(state.read_text().strip(), 'true')
        del self.env['TEST_RACE_MAIN']
        self.git('push', '--force', 'pr-fede654-orca', 'HEAD:main')

        result = sync('--recover-main', divergent)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(remote_ref('main'), advanced)
        self.assertEqual(remote_ref('feat/integration'), initial)
        self.assertEqual(state.read_text().strip(), 'true')
        self.assertEqual(remote_ref('refs/tags/v1.0.0'), self.git('rev-parse', 'v1.0.0').strip())
        self.assertEqual(self.git('for-each-ref', 'refs/orca-actions-guard/'), '')


if __name__ == '__main__':
    unittest.main()
