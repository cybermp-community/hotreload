import { describe, expect, it } from 'vitest';
import { planWatch, resourcesDirFrom } from './manifest.js';

const dir = '/r/hud';
const base = { resourceName: 'hud', selfName: 'hotreload', resourceDir: dir };

describe('resourcesDirFrom', () => {
  it('reads -rdir from the server arguments', () => {
    expect(resourcesDirFrom(['-run', '-rdir=/opt/custom-rdir'], '/srv/project')).toBe('/opt/custom-rdir');
    expect(resourcesDirFrom(['-run', '-rdir=resources'], '/srv/project')).toBe('/srv/project/resources');
    expect(resourcesDirFrom(['-run', '-rdir', '/opt/two-token'], '/srv/project')).toBe('/opt/two-token');
  });

  it('falls back to resources next to the project root', () => {
    expect(resourcesDirFrom(['-run'], '/srv/project')).toBe('/srv/project/resources');
  });
});

describe('planWatch', () => {
  it('accepts string and array forms of the three script keys', () => {
    const plan = planWatch({
      ...base,
      manifestText: [
        'hotreload = true',
        'client_script = "./client.js"',
        'server_script = ["./server.js", "./extra.js"]',
        'shared_script = "./shared.js"',
      ].join('\n'),
    });
    expect(plan).toEqual({
      kind: 'watch',
      files: ['/r/hud/client.js', '/r/hud/server.js', '/r/hud/extra.js', '/r/hud/shared.js'],
    });
  });

  it('dedupes a file named by two keys', () => {
    const plan = planWatch({
      ...base,
      manifestText: 'hotreload = true\nserver_script = "./server.js"\nshared_script = "./server.js"',
    });
    expect(plan).toEqual({ kind: 'watch', files: ['/r/hud/server.js'] });
  });

  it('skips a resource that did not opt in', () => {
    expect(planWatch({ ...base, manifestText: 'server_script = "./server.js"' }))
      .toEqual({ kind: 'skip', reason: 'not-enabled' });
    expect(planWatch({ ...base, manifestText: 'hotreload = false' }))
      .toEqual({ kind: 'skip', reason: 'not-enabled' });
  });

  it('skips an opted-in resource with no script targets', () => {
    expect(planWatch({ ...base, manifestText: 'hotreload = true' }))
      .toEqual({ kind: 'skip', reason: 'no-targets' });
  });

  it('skips the addon itself before parsing anything', () => {
    expect(planWatch({ ...base, resourceName: 'hotreload', manifestText: 'not toml [' }))
      .toEqual({ kind: 'skip', reason: 'self' });
  });

  it('reports invalid TOML instead of throwing', () => {
    expect(planWatch({ ...base, manifestText: 'server_script = ' }))
      .toEqual({ kind: 'skip', reason: 'invalid-manifest' });
  });

  it('ignores non-string entries', () => {
    const plan = planWatch({
      ...base,
      manifestText: 'hotreload = true\nserver_script = [1, "./server.js", true]',
    });
    expect(plan).toEqual({ kind: 'watch', files: ['/r/hud/server.js'] });
  });
});
