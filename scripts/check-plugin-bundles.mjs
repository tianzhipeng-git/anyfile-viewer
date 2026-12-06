import { readdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPluginPolicies } from "./plugin-policies.mjs";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const policy = loadPluginPolicies(projectRoot);
const loadableManifest = JSON.parse(await readFile(
  join(projectRoot, ".next/react-loadable-manifest.json"),
  "utf8",
));
const viewHtml = await readFile(join(projectRoot, ".next/server/app/en/view.html"), "utf8");
const initialViewAssets = new Set(
  [...viewHtml.matchAll(/src="\/_next\/(static\/chunks\/[^"?]+\.js)/g)].map((match) => decodeURIComponent(match[1])),
);
const registrationEntryPattern = /(?:^|\/)(?:viewer-registrations|viewer\/registry\/src\/(?:index|groups\/[^/]+))\.ts -> /;

function assertDeferredFromInitialView(id, label, files) {
  const leaked = files.filter((file) => initialViewAssets.has(file));
  if (leaked.length > 0) {
    throw new Error(`${id} ${label} chunks leaked into /en/view initial JavaScript: ${leaked.join(", ")}`);
  }
}

function assertDistinctChunkGroups(id, leftLabel, leftFiles, rightLabel, rightFiles) {
  const leftSet = new Set(leftFiles);
  const rightSet = new Set(rightFiles);
  if (!leftFiles.some((file) => !rightSet.has(file))) {
    throw new Error(`${id} ${leftLabel} is not isolated from ${rightLabel}: ${leftFiles.join(", ")}`);
  }
  if (!rightFiles.some((file) => !leftSet.has(file))) {
    throw new Error(`${id} ${rightLabel} is not isolated from ${leftLabel}: ${rightFiles.join(", ")}`);
  }
}

async function entryGzipBytes(specifier) {
  const suffix = ` -> ${specifier}`;
  const entries = Object.entries(loadableManifest)
    .filter(([key]) => registrationEntryPattern.test(key) && key.endsWith(suffix));
  const files = new Set(entries.flatMap(([, entry]) => entry.files).filter((file) => file.endsWith(".js")));
  if (files.size === 0) throw new Error(`No client dynamic chunk group found for ${specifier}`);
  const contents = await Promise.all([...files].map((file) => readFile(join(projectRoot, ".next", file))));
  return {
    bytes: contents.reduce((total, content) => total + gzipSync(content, { level: 9 }).byteLength, 0),
    files: [...files].sort(),
  };
}

const report = { schemaVersion: 1, plugins: {} };
const manifestLimit = policy.budgets.manifestGzipKiB * 1024;
const probeLimit = policy.budgets.probeGzipKiB * 1024;
const viewerLimit = policy.budgets.viewerGzipKiB * 1024;
const chunkDirectory = join(projectRoot, ".next/static/chunks");
const oversizedChunks = [];
for (const file of await readdir(chunkDirectory)) {
  if (!file.endsWith(".js")) continue;
  const bytes = gzipSync(await readFile(join(chunkDirectory, file)), { level: 9 }).byteLength;
  if (bytes > viewerLimit) oversizedChunks.push({ file, bytes });
}
if (oversizedChunks.length > 0) {
  throw new Error(`Client JavaScript chunks exceed ${policy.budgets.viewerGzipKiB} KiB gzip: ${oversizedChunks.map(({ file, bytes }) => `${file} (${(bytes / 1024).toFixed(1)} KiB)`).join(", ")}`);
}

for (const [id, plugin] of Object.entries(policy.plugins)) {
  const { packageJson } = plugin;
  const manifestSource = await readFile(
    join(projectRoot, "viewer/plugins", plugin.directory, packageJson.exports["./manifest"]),
  );
  const manifestBytes = gzipSync(manifestSource, { level: 9 }).byteLength;
  if (manifestBytes > manifestLimit) {
    throw new Error(`${id} manifest source is ${(manifestBytes / 1024).toFixed(1)} KiB gzip; maximum is ${policy.budgets.manifestGzipKiB} KiB`);
  }

  const viewer = await entryGzipBytes(plugin.package);
  if (viewer.bytes > viewerLimit) {
    throw new Error(`${id} viewer entry is ${(viewer.bytes / 1024).toFixed(1)} KiB gzip; maximum is ${policy.budgets.viewerGzipKiB} KiB`);
  }
  assertDeferredFromInitialView(id, "viewer", viewer.files);

  const probe = packageJson.exports["./probe"]
    ? await entryGzipBytes(`${plugin.package}/probe`)
    : undefined;
  if (probe && probe.bytes > probeLimit) {
    throw new Error(`${id} probe entry is ${(probe.bytes / 1024).toFixed(1)} KiB gzip; maximum is ${policy.budgets.probeGzipKiB} KiB`);
  }
  if (probe) {
    assertDeferredFromInitialView(id, "probe", probe.files);
    assertDistinctChunkGroups(id, "probe", probe.files, "viewer", viewer.files);
  }

  const browserProbe = packageJson.exports["./browser-probe"]
    ? await entryGzipBytes(`${plugin.package}/browser-probe`)
    : undefined;
  if (browserProbe && browserProbe.bytes > probeLimit) {
    throw new Error(`${id} browser-probe entry is ${(browserProbe.bytes / 1024).toFixed(1)} KiB gzip; maximum is ${policy.budgets.probeGzipKiB} KiB`);
  }
  if (browserProbe) {
    assertDeferredFromInitialView(id, "browser-probe", browserProbe.files);
    assertDistinctChunkGroups(id, "browser-probe", browserProbe.files, "viewer", viewer.files);
    if (probe) {
      assertDistinctChunkGroups(id, "browser-probe", browserProbe.files, "probe", probe.files);
    }
  }

  report.plugins[id] = {
    manifestSourceGzipBytes: manifestBytes,
    probeGzipBytes: probe?.bytes ?? 0,
    probeFiles: probe?.files ?? [],
    browserProbeGzipBytes: browserProbe?.bytes ?? 0,
    browserProbeFiles: browserProbe?.files ?? [],
    viewerGzipBytes: viewer.bytes,
    viewerFiles: viewer.files,
  };
  console.log(`${id}: manifest ${(manifestBytes / 1024).toFixed(1)} KiB source gzip; probe ${((probe?.bytes ?? 0) / 1024).toFixed(1)} KiB; viewer ${(viewer.bytes / 1024).toFixed(1)} KiB`);
}

const viewerChunkOwners = new Map();
for (const [id, entry] of Object.entries(report.plugins)) {
  for (const file of entry.viewerFiles) {
    const owners = viewerChunkOwners.get(file) ?? [];
    owners.push(id);
    viewerChunkOwners.set(file, owners);
  }
}
for (const [id, entry] of Object.entries(report.plugins)) {
  if (!entry.viewerFiles.some((file) => viewerChunkOwners.get(file)?.length === 1)) {
    throw new Error(`${id} viewer has no plugin-unique dynamic chunk`);
  }
  for (const [label, files] of [["probe", entry.probeFiles], ["browser-probe", entry.browserProbeFiles]]) {
    for (const file of files) {
      const owners = viewerChunkOwners.get(file);
      if (owners?.length === 1 && owners[0] !== id) {
        throw new Error(`${id} ${label} shares plugin-unique viewer chunk ${file} belonging to ${owners[0]}`);
      }
    }
  }
}

for (const [id, ownMarker, otherMarker] of [
  ["mobi-reader", "anyfile-publication-reader__viewport", "Invalid EPUB media type."],
  ["mobi-reader", "anyfile-publication-reader__viewport", "anyfile-comic-reader__viewport"],
  ["epub-reader", "anyfile-publication-reader__viewport", "anyfile-comic-reader__viewport"],
  ["epub-reader", "anyfile-publication-reader__viewport", "FB2 structure limit exceeded."],
  ["fictionbook-reader", "anyfile-publication-reader__viewport", "Invalid EPUB media type."],
  ["comic-book-reader", "anyfile-comic-reader__viewport", "anyfile-publication-reader__viewport"],
]) {
  const entry = report.plugins[id];
  const code = (await Promise.all(entry.viewerFiles.map((file) => readFile(join(projectRoot, ".next", file), "utf8")))).join("\n");
  if (!code.includes(ownMarker) || code.includes(otherMarker)) throw new Error(`${id} renderer is not isolated in its own dynamic entry`);
  const probeCode = (await Promise.all(entry.probeFiles.map((file) => readFile(join(projectRoot, ".next", file), "utf8")))).join("\n");
  for (const marker of [ownMarker, otherMarker, "ZIP expansion limit exceeded.", "Chapter resource count exceeded."]) {
    if (probeCode.includes(marker)) throw new Error(`${id} probe imports a decoder or renderer: ${marker}`);
  }
}

await writeFile(
  join(projectRoot, ".next/diagnostics/viewer-bundle-report.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
