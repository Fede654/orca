#!/usr/bin/env python3
"""Publish smoke-checked assets from this fork's successful hub tag workflow."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
from urllib.parse import urlencode

spec = importlib.util.spec_from_file_location('promote_release', Path(__file__).with_name('promote-release.py'))
promoter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(promoter)

REPO = 'Fede654/orca'
REPO_ID = 1432470272
REPO_API = f'repos/{REPO}'
TAG = re.compile(r'v([0-9]+)\.([0-9]+)\.([0-9]+)-hub\.([0-9]+)')
SHA = re.compile(r'[0-9a-f]{40}')


def tag_object(tag, commit):
    ref = promoter.api(f'{REPO_API}/git/ref/tags/{tag}')
    if ref['ref'] != f'refs/tags/{tag}' or not SHA.fullmatch(ref['object']['sha']):
        raise ValueError('unexpected hub tag ref')
    obj = ref['object']
    if obj['type'] == 'tag':
        annotation = promoter.api(f'{REPO_API}/git/tags/{obj["sha"]}')
        if annotation['sha'] != obj['sha'] or annotation['tag'] != tag:
            raise ValueError('unexpected hub tag annotation')
        target = annotation['object']
    else:
        target = obj
    if target['type'] != 'commit' or target['sha'] != commit:
        raise ValueError('hub tag does not point at workflow SHA')
    return obj['sha']


def list_releases():
    return [release for page in promoter.pages(f'{REPO_API}/releases?per_page=100') for release in page]


def reject_newer_release(releases, version):
    for release in releases:
        match = TAG.fullmatch(release['tag_name'])
        if match and not release['draft'] and not release['prerelease']:
            if tuple(map(int, match.groups())) > version:
                raise ValueError(f'newer hub release is already public: {release["tag_name"]}')


def verify_remote_assets(release, expected, *, linux_retry=False):
    names = set()
    for asset in release['assets']:
        name = asset['name']
        if linux_retry and name in promoter.assets.ASSETS['macos'] and name not in names:
            if (asset['state'] != 'uploaded' or asset['size'] <= 0
                    or not re.fullmatch(r'sha256:[0-9a-f]{64}', asset.get('digest') or '')):
                raise ValueError(f'invalid existing DMG metadata: {name}')
            names.add(name)
            continue
        if name in names or name not in expected:
            raise ValueError(f'unexpected release asset: {name}')
        names.add(name)
        size, digest = expected[name]
        if asset['state'] != 'uploaded' or asset['size'] != size or asset.get('digest') != f'sha256:{digest}':
            raise ValueError(f'remote asset integrity mismatch: {name}')
    return expected.keys() - names


def publish(root, env, *, attach_to=None):
    attaching = attach_to is not None
    if attaching and (type(attach_to) is not int or attach_to <= 0):
        raise ValueError('expected Linux release ID')
    ref = env.get('GITHUB_REF', '')
    tag = ref.removeprefix('refs/tags/')
    match = TAG.fullmatch(tag)
    commit = env.get('GITHUB_SHA', '')
    run = env.get('GITHUB_RUN_ID', '')
    attempt = env.get('GITHUB_RUN_ATTEMPT', '')
    if (env.get('GITHUB_REPOSITORY') != REPO or env.get('GITHUB_REPOSITORY_ID') != str(REPO_ID)
            or env.get('GITHUB_EVENT_NAME') != 'push' or ref != f'refs/tags/{tag}'
            or not match or not SHA.fullmatch(commit) or not env.get('GH_TOKEN')
            or not all(re.fullmatch(r'[1-9][0-9]*', value) for value in (run, attempt))):
        raise ValueError('expected authenticated Fede654/orca hub tag push workflow')

    digests = promoter.assets.verify(root, commit, tag, run, linux_only=not attaching,
                                     max_attempt=int(attempt))
    expected = {name: ((root / name).stat().st_size, digest) for name, digest in digests.items()}
    if promoter.api(REPO_API)['id'] != REPO_ID:
        raise ValueError('unexpected GitHub repository ID')
    original_tag_object = tag_object(tag, commit)
    version = tuple(map(int, match.groups()))
    releases = list_releases()
    matches = [release for release in releases if release['tag_name'] == tag]
    if len(matches) > 1:
        raise ValueError('ambiguous release')
    if attaching and (not matches or matches[0]['id'] != attach_to):
        raise ValueError('expected the published Linux release ID')
    body = f'Candidate {commit}; verified run https://github.com/{REPO}/actions/runs/{run}'
    if not matches:
        reject_newer_release(releases, version)
        created = json.loads(promoter.command(
            'gh', 'api', '-X', 'POST', f'{REPO_API}/releases',
            '-f', f'tag_name={tag}', '-f', f'target_commitish={commit}', '-f', f'name={tag}',
            '-F', 'draft=true', '-F', 'prerelease=false',
            '-f', f'body={body}'
        ))
        matches = [created]

    release_id = matches[0]['id']
    if type(release_id) is not int or release_id <= 0:
        raise ValueError('invalid release ID')
    endpoint = f'{REPO_API}/releases/{release_id}'

    def read_release():
        release = promoter.api(endpoint)
        if (release['id'] != release_id or release['tag_name'] != tag or release['prerelease']
                or release['target_commitish'] != commit or release['body'] != body):
            raise ValueError('unexpected GitHub release identity')
        return release

    release = read_release()
    missing = verify_remote_assets(release, expected, linux_retry=not attaching and not release['draft'])
    if attaching:
        if (release['draft'] or not release['published_at']
                or missing.intersection(promoter.assets.ASSETS['linux'])):
            raise ValueError('expected complete public Linux release')
    elif not release['draft']:
        if missing or not release['published_at']:
            raise ValueError('public release is incomplete')
        return release
    else:
        reject_newer_release(releases, version)

    if tag_object(tag, commit) != original_tag_object:
        raise ValueError('hub tag changed before upload')
    for name in sorted(missing):
        size, _ = expected[name]
        query = urlencode({'name': name})
        promoter.command(
            'gh', 'api', '-X', 'POST', f'https://uploads.github.com/{endpoint}/assets?{query}',
            '-H', 'Content-Type: application/octet-stream', '-H', f'Content-Length: {size}',
            '--input', str(root / name)
        )

    release = read_release()
    if attaching:
        if (release['draft'] or not release['published_at'] or verify_remote_assets(release, expected)
                or tag_object(tag, commit) != original_tag_object):
            raise ValueError('DMG attachment could not be confirmed')
        return release
    if not release['draft'] or verify_remote_assets(release, expected):
        raise ValueError('draft release assets are incomplete or draft changed')
    reject_newer_release(list_releases(), version)
    if tag_object(tag, commit) != original_tag_object:
        raise ValueError('hub tag changed during publication')
    promoter.command('gh', 'api', '-X', 'PATCH', endpoint, '-F', 'draft=false', '-f', 'make_latest=true')
    final = read_release()
    if final['draft'] or not final['published_at'] or verify_remote_assets(final, expected):
        raise ValueError('release publication could not be confirmed')
    return final


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--platform', required=True, choices=promoter.assets.ASSETS)
    parser.add_argument('--release-id', type=int)
    args = parser.parse_args()
    if (args.platform == 'macos') != (args.release_id is not None):
        parser.error('--release-id is required exclusively for macOS')
    release = publish(args.root, os.environ, attach_to=args.release_id)
    if args.platform == 'linux':
        with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
            print(f'release_id={release["id"]}', file=output)
    print(release['html_url'])


if __name__ == '__main__':
    main()
