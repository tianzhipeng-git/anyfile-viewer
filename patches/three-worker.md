# Three.js 0.185.1 FBX Worker patch

The bundled FBX parser references `window` in two places that break in dedicated
Workers without a window shim:
- `window.URL.createObjectURL` for binary embedded images — use `URL` directly.
- `window.innerWidth` / `window.innerHeight` in `createCamera()` — guard with
  `typeof window !== 'undefined'` and fall back to `1` when aspect dimensions
  are absent.

In `loadTexture()`, fall back to `RelativeFilename || ''` when `FileName` is
missing and guard `connections.get( textureNode.id )?.children` so orphan or
minimal texture nodes do not throw `TypeError`.

The loader also discards `sceneGraph.userData.unitScaleFactor` when collapsing a
single root group. Preserve that metadata so the adapter can convert centimeters
per source unit to meters without altering imported transforms or animation tracks.

These changes are exercised by binary/ASCII FBX fixtures and unit tests,
including camera nodes, single group roots, embedded images and centimeter units.
Remove each hunk when a locked upstream Three.js release includes the equivalent
fix. Patched JS is bundled in the local dynamic Worker, never served as original
upstream code through jsDelivr.
