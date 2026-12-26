import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findViewerRegistrations, resolveViewerRegistrations } from "@anyfile/viewer-protocol";
import { viewerRegistrations } from "../viewer-registrations";

describe("developer, data and archive routing", () => {
  it("resolves code, database, developer artifact and archive probes", async () => {
    const source = await resolveViewerRegistrations(
      new File(["export const answer = 42;\n"], "answer.ts"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(source.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["ace-code-text", 3], ["hex-viewer", 1]]);

    const sqlite = await resolveViewerRegistrations(
      new File(["SQLite format 3\0payload"], "database.db"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(sqlite.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["sqlite-database", 5], ["hex-viewer", 1]]);

    for (const name of ["iris.sav", "sample.por", "stata14_118.dta", "airline.sas7bdat", "paxraw_d_short.xpt"]) {
      const bytes = readFileSync(join(process.cwd(), "viewer/plugins/stat-data/examples", name));
      const stat = await resolveViewerRegistrations(new File([bytes], name), viewerRegistrations, { signal: new AbortController().signal });
      expect(stat.map(({ registration }) => registration.manifest.id), name).toEqual(["statistical-data", "hex-viewer"]);
    }

    const npyBytes = readFileSync(join(process.cwd(), "viewer/plugins/dev-array/examples/matrix.npy"));
    const npy = await resolveViewerRegistrations(
      new File([npyBytes], "matrix.npy"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(npy.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["dev-array-viewer", 3], ["hex-viewer", 1]]);

    const wasm = await resolveViewerRegistrations(
      new File([Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0)], "module.wasm"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(wasm.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["dev-wasm-viewer", 2], ["hex-viewer", 1]]);

    const sourceMap = await resolveViewerRegistrations(
      new File(['{"version":3,"sources":[],"names":[],"mappings":""}'], "bundle.js.map"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(sourceMap.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["dev-source-map-viewer", 3], ["hex-viewer", 1]]);

    const harBytes = readFileSync(join(process.cwd(), "viewer/plugins/har/examples/network.har"));
    const har = await resolveViewerRegistrations(
      new File([harBytes], "network.har"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(har.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["http-archive", 3], ["hex-viewer", 1]]);

    const torrentBytes = readFileSync(join(process.cwd(), "viewer/plugins/torrent/examples/sintel.torrent"));
    const torrent = await resolveViewerRegistrations(
      new File([torrentBytes], "sintel.torrent"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(torrent.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["bittorrent-metadata", 3], ["hex-viewer", 1]]);

    for (const nativeName of ["sample.elf", "sample.dll", "sample-universal.dylib", "sample.a", "sample.obj"]) {
      const nativeBytes = readFileSync(join(process.cwd(), "viewer/plugins/dev-native-binary/examples", nativeName));
      const nativeResolved = await resolveViewerRegistrations(
        new File([nativeBytes], nativeName),
        viewerRegistrations,
        { signal: new AbortController().signal },
      );
      expect(nativeResolved.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
        .toEqual([["dev-native-binary-viewer", 1], ["hex-viewer", 1]]);
    }

    const duckdb = await resolveViewerRegistrations(
      new File([], "database.duckdb"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(duckdb.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["duckdb-data", 3], ["hex-viewer", 1]]);

    const plistBytes = readFileSync(join(process.cwd(), "viewer/plugins/plist/examples/app-config.binary.plist"));
    const plist = await resolveViewerRegistrations(
      new File([plistBytes], "config.plist"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(plist.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["apple-plist", 3], ["hex-viewer", 1]]);

    const bsonBytes = readFileSync(join(process.cwd(), "viewer/plugins/self-describing-binary/examples/sample.bson"));
    const bson = await resolveViewerRegistrations(
      new File([bsonBytes], "payload.bson"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(bson.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["self-describing-binary", 4], ["hex-viewer", 1]]);

    const tgzBytes = readFileSync(join(process.cwd(), "viewer/plugins/archive/examples/package.tgz"));
    const tgz = await resolveViewerRegistrations(
      new File([tgzBytes], "package.tgz"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(tgz.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["archive-metadata-viewer", 2], ["hex-viewer", 1]]);

    const sevenZipBytes = readFileSync(join(process.cwd(), "viewer/plugins/archive/examples/archive.7z"));
    const sevenZip = await resolveViewerRegistrations(
      new File([sevenZipBytes], "archive.7z"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(sevenZip.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["archive-metadata-viewer", 2], ["hex-viewer", 1]]);

    const notebookBytes = readFileSync(join(process.cwd(), "viewer/plugins/jupyter-notebook/examples/demo.ipynb"));
    const notebook = await resolveViewerRegistrations(
      new File([notebookBytes], "demo.ipynb"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(notebook.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["jupyter-notebook", 3], ["hex-viewer", 1]]);

    const pickleBytes = readFileSync(join(process.cwd(), "viewer/plugins/pickle-inspector/examples/greeting.pkl"));
    const pickle = await resolveViewerRegistrations(
      new File([pickleBytes], "greeting.pkl"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(pickle.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["pickle-inspector", 2], ["hex-viewer", 1]]);

    const torchBytes = readFileSync(join(process.cwd(), "viewer/plugins/pickle-inspector/examples/tensors.pt"));
    const torch = await resolveViewerRegistrations(
      new File([torchBytes], "tensors.pt"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(torch.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["pickle-inspector", 2], ["hex-viewer", 1]]);

    const logBytes = readFileSync(join(process.cwd(), "viewer/plugins/large-log/examples/app-server.log"));
    const log = await resolveViewerRegistrations(
      new File([logBytes], "app-server.log"), viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(log[0].registration.manifest.id).toBe("large-log-stream");
    expect(log[0].supportLevel).toBe(4);

    // Oversized (>= 16 MiB) CSV / JSONL / TXT files automatically route to large-log-stream.
    const csvHead = new TextEncoder().encode("id,level,msg\n1,INFO,ok\n");
    const hugeCsv = {
      name: "production-dump.csv",
      size: 64 * 1024 * 1024,
      type: "text/csv",
      slice(start = 0, end = csvHead.byteLength) {
        return new Blob([csvHead.slice(Math.max(0, start), Math.min(csvHead.byteLength, end))]);
      },
    } as unknown as File;
    const hugeResolved = await resolveViewerRegistrations(
      hugeCsv, viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(hugeResolved[0].registration.manifest.id).toBe("large-log-stream");
    expect(hugeResolved[0].supportLevel).toBe(4);
  });

  it("orders developer, structured data and archive candidates ahead of hex fallback", async () => {
    expect(findViewerRegistrations("rows.csv.gz", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["duckdb-data", "archive-metadata-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("network.har", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["http-archive", "hex-viewer"]);
    expect(findViewerRegistrations("movie.torrent", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["bittorrent-metadata", "hex-viewer"]);
    const fit = await resolveViewerRegistrations(
      new File([readFileSync(join(process.cwd(), "viewer/plugins/garmin-fit/examples/running-45min.fit"))], "running-45min.fit"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(fit.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["garmin-fit", 3], ["hex-viewer", 1]]);
    const minidump = await resolveViewerRegistrations(
      new File([readFileSync(join(process.cwd(), "viewer/plugins/minidump/examples/windows-x86-crash.dmp"))], "windows-x86-crash.dmp"),
      viewerRegistrations,
      { signal: new AbortController().signal },
    );
    expect(minidump.map(({ registration, supportLevel }) => [registration.manifest.id, supportLevel]))
      .toEqual([["minidump", 3], ["hex-viewer", 1]]);
    for (const extension of ["safetensors", "gguf"]) {
      expect(findViewerRegistrations(`model.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["ml-weights", "hex-viewer"]);
    }
    for (const extension of ["pem", "crt", "cer", "der"]) {
      expect(findViewerRegistrations(`server.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["x509-certificate", "hex-viewer"]);
    }
    expect(findViewerRegistrations("Preferences.plist", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["apple-plist", "hex-viewer"]);
    expect(findViewerRegistrations("module.wasm", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["dev-wasm-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("bundle.js.map", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["dev-source-map-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("analysis.ipynb", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["jupyter-notebook", "hex-viewer"]);
    for (const extension of ["pkl", "pickle", "pt", "pth"]) {
      expect(findViewerRegistrations(`model.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["pickle-inspector", "hex-viewer"]);
    }
    expect(findViewerRegistrations("program.elf", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["dev-native-binary-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("addon.node", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["dev-native-binary-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("database.duckdb", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["duckdb-data", "hex-viewer"]);
    expect(findViewerRegistrations("backup.tar.gz", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["archive-metadata-viewer", "hex-viewer"]);
    for (const extension of ["h5", "hdf5", "nc", "nc4", "mat"]) {
      expect(findViewerRegistrations(`dataset.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["scientific-data", "hex-viewer"]);
    }
    expect(findViewerRegistrations("backup.rar", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["archive-metadata-viewer", "hex-viewer"]);
    expect(findViewerRegistrations("installer.iso", viewerRegistrations).map(({ manifest }) => manifest.id))
      .toEqual(["iso-image", "hex-viewer"]);
    for (const extension of ["bson", "cbor", "msgpack"]) {
      expect(findViewerRegistrations(`payload.${extension}`, viewerRegistrations).map(({ manifest }) => manifest.id))
        .toEqual(["self-describing-binary", "hex-viewer"]);
    }
  });
});
