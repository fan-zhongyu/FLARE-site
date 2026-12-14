// Where the files of a report come from.
//
// A source answers one question: give me the bytes of the file at this path
// inside the report, or null if there is no such file. The atlas reads from
// the site's data folder over the network; the report viewer reads from a zip
// archive or a folder the user picked, and nothing leaves the browser.

import { readZipDirectory, readZipEntry } from "./zip.js";

const decoder = new TextDecoder("utf-8");

export async function readText(source, path) {
  const bytes = await source.bytes(path);
  return bytes === null ? null : decoder.decode(bytes);
}

export async function readJson(source, path) {
  const text = await readText(source, path);
  return text === null ? null : JSON.parse(text);
}

// A report may sit at the top of what the user gave us or one or more folders
// down ("report/manifest.json", "myrun.run/report/manifest.json"). The report
// is the folder that holds the manifest closest to the top.
export function findReportRoot(paths) {
  let best = null;
  for (const path of paths) {
    if (path !== "manifest.json" && !path.endsWith("/manifest.json")) continue;
    const root = path.slice(0, path.length - "manifest.json".length);
    if (best === null || root.split("/").length < best.split("/").length) best = root;
  }
  return best;
}

export function zipSource(buffer) {
  const zip = readZipDirectory(buffer);
  const root = findReportRoot(zip.entries.keys());
  if (root === null) {
    throw new Error("No manifest.json in this archive, so it is not a FLARE report bundle.");
  }
  return {
    describe: "zip archive",
    paths: () => [...zip.entries.keys()].filter((p) => p.startsWith(root)).map((p) => p.slice(root.length)),
    bytes: (path) => readZipEntry(zip, root + path),
  };
}

// Files from a folder picker or from a folder dropped on the page. `files` is
// a list of { path, file } with path relative to what was picked.
export function fileSource(files) {
  const byPath = new Map(files.map((f) => [f.path.replace(/^\/+/, ""), f.file]));
  const root = findReportRoot(byPath.keys());
  if (root === null) {
    throw new Error("No manifest.json among these files, so this is not a FLARE report bundle.");
  }
  return {
    describe: "folder",
    paths: () => [...byPath.keys()].filter((p) => p.startsWith(root)).map((p) => p.slice(root.length)),
    bytes: async (path) => {
      const file = byPath.get(root + path);
      return file ? new Uint8Array(await file.arrayBuffer()) : null;
    },
  };
}

// Files below a base address. A missing file gives null; any other failure
// is an error, so that a network problem is not mistaken for "no such table".
export function urlSource(base, fetchFn = (...args) => fetch(...args)) {
  const prefix = base.endsWith("/") ? base : base + "/";
  return {
    describe: prefix,
    bytes: async (path) => {
      const response = await fetchFn(prefix + path);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Could not read ${prefix}${path} (status ${response.status}).`);
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}
