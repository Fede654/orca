import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

spec = importlib.util.spec_from_file_location('publish_ci_release', Path(__file__).with_name('publish-ci-release.py'))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)

COMMIT = 'a' * 40
TAG = 'v1.4.292-hub.2'
ENV = dict(GITHUB_REPOSITORY='Fede654/orca', GITHUB_REPOSITORY_ID='1432470272',
           GITHUB_EVENT_NAME='push', GITHUB_REF=f'refs/tags/{TAG}', GITHUB_SHA=COMMIT,
           GITHUB_RUN_ID='31', GITHUB_RUN_ATTEMPT='2', GH_TOKEN='test-token')

REPO = 'repos/Fede654/orca'
RELEASE = f'{REPO}/releases/42'


class GitHub:
    def __init__(self):
        self.release = dict(id=42, tag_name=TAG, target_commitish=COMMIT,
                            body=f'Candidate {COMMIT}; verified run https://github.com/Fede654/orca/actions/runs/31', prerelease=False, draft=True, published_at=None,
                            html_url='https://github.com/Fede654/orca/releases/tag/' + TAG, assets=[])
        self.created = False
        self.newer = []
        self.mutations = []

    def api(self, path):
        if path == REPO:
            return {'id': 1432470272}
        if path == f'{REPO}/git/ref/tags/{TAG}':
            return {'ref': f'refs/tags/{TAG}', 'object': {'type': 'tag', 'sha': 'b' * 40}}
        if path == f'{REPO}/git/tags/{"b" * 40}':
            return {'sha': 'b' * 40, 'tag': TAG, 'object': {'type': 'commit', 'sha': COMMIT}}
        if path == RELEASE and self.created:
            return self.release
        raise AssertionError(path)

    def pages(self, path):
        assert path == f'{REPO}/releases?per_page=100'
        return [[self.release] if self.created else [], self.newer]

    def command(self, *args):
        assert args[:3] == ('gh', 'api', '-X')
        method, endpoint = args[3:5]
        if method == 'POST' and endpoint == f'{REPO}/releases':
            assert not self.created and 'draft=true' in args and f'tag_name={TAG}' in args
            self.created = True
            self.mutations.append('draft')
        elif method == 'POST':
            url = urlsplit(endpoint)
            assert url.netloc == 'uploads.github.com' and url.path == f'/{RELEASE}/assets'
            name = parse_qs(url.query)['name'][0]
            assert self.created and (self.release['draft'] == (name != 'orca-macos-arm64.dmg'))
            assert name not in {asset['name'] for asset in self.release['assets']}
            data = Path(args[-1]).read_bytes()
            assert f'Content-Length: {len(data)}' in args
            self.release['assets'].append(dict(name=name, size=len(data), state='uploaded',
                                               digest='sha256:' + hashlib.sha256(data).hexdigest()))
            self.mutations.append(name)
        elif method == 'PATCH' and endpoint == RELEASE:
            assert args[5:] == ('-F', 'draft=false', '-f', 'make_latest=true')
            assert self.release['draft'] and len(self.release['assets']) == 2
            self.release.update(draft=False, published_at='today')
            self.mutations.append('publish')
        else:
            raise AssertionError(args)
        return json.dumps(self.release)


class PublishCIReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        package = b'linux-package'
        (self.root / 'orca-linux.AppImage').write_bytes(package)
        (self.root / 'orca-macos-arm64.dmg').write_bytes(b'macos-package')
        sha = base64.b64encode(hashlib.sha512(package).digest()).decode()
        (self.root / 'latest-linux.yml').write_text(
            f'version: {TAG[1:]}\nfiles:\n  - url: orca-linux.AppImage\n'
            f'    sha512: {sha}\npath: orca-linux.AppImage\nsha512: {sha}\n'
        )
        for platform, attempt in [('linux', 1), ('macos', 2)]:
            receipt = publisher.promoter.assets.receipt(self.root, platform, COMMIT, TAG, '31', attempt)
            (self.root / f'{platform}.json').write_text(json.dumps(receipt))
        self.github = GitHub()
        for name in ('api', 'pages', 'command'):
            patcher = patch.object(publisher.promoter, name, getattr(self.github, name))
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_reconciles_partial_draft_and_does_not_mutate_public_rerun(self):
        self.github.created = True
        data = (self.root / 'orca-linux.AppImage').read_bytes()
        self.github.release['assets'].append({
            'name': 'orca-linux.AppImage', 'size': len(data), 'state': 'uploaded',
            'digest': 'sha256:' + hashlib.sha256(data).hexdigest()
        })
        self.assertFalse(publisher.publish(self.root, ENV)['draft'])
        publisher.publish(self.root, ENV)
        self.assertEqual(self.github.mutations, ['latest-linux.yml', 'publish'])

    def test_initial_publish_uses_verified_assets_under_the_new_draft_id(self):
        (self.root / 'macos.json').unlink()
        (self.root / 'orca-macos-arm64.dmg').unlink()
        self.assertEqual(publisher.publish(self.root, ENV)['id'], 42)
        self.assertEqual(self.github.mutations, [
            'draft', 'latest-linux.yml', 'orca-linux.AppImage', 'publish'
        ])

    def test_late_attachment_after_newer_release_never_republishes_or_overwrites(self):
        publisher.publish(self.root, ENV)
        self.github.mutations.clear()
        self.github.newer.append(dict(tag_name='v1.4.292-hub.10', draft=False, prerelease=False))
        publisher.publish(self.root, ENV, attach_to=42)
        publisher.publish(self.root, ENV, attach_to=42)
        publisher.publish(self.root, ENV)
        self.github.release['assets'][-1]['digest'] = 'sha256:wrong'
        with self.assertRaisesRegex(ValueError, 'remote asset integrity mismatch'):
            publisher.publish(self.root, ENV, attach_to=42)
        with self.assertRaisesRegex(ValueError, 'invalid existing DMG metadata'):
            publisher.publish(self.root, ENV)
        self.assertEqual(self.github.mutations, ['orca-macos-arm64.dmg'])

    def test_attachment_requires_original_public_release_run_and_verified_linux_bytes(self):
        with self.assertRaisesRegex(ValueError, 'Linux release ID'):
            publisher.publish(self.root, ENV, attach_to=42)
        self.github.created = True
        with self.assertRaisesRegex(ValueError, 'public Linux release'):
            publisher.publish(self.root, ENV, attach_to=42)
        publisher.publish(self.root, ENV)
        self.github.mutations.clear()
        with self.assertRaisesRegex(ValueError, 'Linux release ID'):
            publisher.publish(self.root, ENV, attach_to=43)
        self.github.release['assets'][0]['digest'] = 'sha256:wrong'
        with self.assertRaisesRegex(ValueError, 'remote asset integrity mismatch'):
            publisher.publish(self.root, ENV, attach_to=42)
        self.github.release['body'] = 'other run'
        with self.assertRaisesRegex(ValueError, 'identity'):
            publisher.publish(self.root, ENV, attach_to=42)
        self.assertEqual(self.github.mutations, [])

    def test_rejects_draft_with_mismatched_asset_before_mutation(self):
        self.github.created = True
        self.github.release['assets'].append({
            'name': 'orca-linux.AppImage', 'size': 13, 'state': 'uploaded', 'digest': 'sha256:wrong'
        })
        with self.assertRaisesRegex(ValueError, 'remote asset integrity mismatch'):
            publisher.publish(self.root, ENV)
        self.assertEqual(self.github.mutations, [])

    def test_rejects_older_release_and_invalid_workflow_before_mutation(self):
        self.github.newer.append(dict(tag_name='v1.4.292-hub.10', draft=False, prerelease=False))
        with self.assertRaisesRegex(ValueError, 'newer hub release'):
            publisher.publish(self.root, ENV)
        with self.assertRaisesRegex(ValueError, 'hub tag push workflow'):
            publisher.publish(self.root, dict(ENV, GITHUB_EVENT_NAME='workflow_dispatch'))
        with self.assertRaisesRegex(ValueError, 'invalid receipt attempt'):
            publisher.publish(self.root, dict(ENV, GITHUB_RUN_ATTEMPT='1'), attach_to=42)
        self.assertEqual(self.github.mutations, [])


if __name__ == '__main__':
    unittest.main()
