import { extractFile, listPackage } from '@electron/asar'
import ts from 'typescript-api'
import { pathToFileURL } from 'node:url'

export function containsForkIdentity(source, version, repo) {
  const parsed = ts.createSourceFile(
    'bundle.js',
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS
  )
  if (parsed.parseDiagnostics.length) {
    throw new Error('Packaged JavaScript could not be parsed')
  }
  const pending = [parsed]
  while (pending.length) {
    const node = pending.pop()
    if (ts.isObjectLiteralExpression(node) && node.properties.length === 2) {
      const values = new Map()
      for (const property of node.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) &&
          ts.isStringLiteralLike(property.initializer)
        ) {
          values.set(property.name.text, property.initializer.text)
        }
      }
      if (values.get('version') === version && values.get('repo') === repo) {
        return true
      }
    }
    ts.forEachChild(node, (child) => {
      pending.push(child)
    })
  }
  return false
}

export function verifyPackagedForkIdentity(archive, version, repo) {
  if (!/^\d+\.\d+\.\d+-hub\.\d+$/.test(version) || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) {
    throw new Error('Expected fork version/repo is invalid')
  }
  const matched = {}
  for (const entry of listPackage(archive)) {
    const path = entry.replaceAll('\\', '/').replace(/^\/+/, '')
    const scope = /^out\/(main|renderer)\/.*\.js$/.exec(path)?.[1]
    if (!scope || matched[scope]) {
      continue
    }
    const source = extractFile(archive, entry.replace(/^[\\/]+/, '')).toString('utf8')
    // Only candidate files need an AST; encoded values still work because the property names survive.
    if (!source.includes('version') || !source.includes('repo')) {
      continue
    }
    if (containsForkIdentity(source, version, repo)) {
      matched[scope] = path
    }
  }
  if (!matched.main || !matched.renderer) {
    throw new Error(`Packaged fork identity missing in main/renderer: ${JSON.stringify(matched)}`)
  }
  return { version, repo, matched }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(verifyPackagedForkIdentity(...process.argv.slice(2))))
}
