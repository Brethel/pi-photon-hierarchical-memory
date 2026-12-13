// Preflight for `npm run build`: fail with a clear message when run from an
// unpacked old package (e.g. a 0.2.0 tarball) where tests/ does not exist,
// instead of the cryptic node --test MODULE_NOT_FOUND.
import { existsSync, readFileSync } from "node:fs";

if (!existsSync("tests")) {
  let version = "unknown";
  try {
    version = JSON.parse(readFileSync("package.json", "utf8")).version;
  } catch {}
  console.error(
    `photon-memory preflight: tests/ not found (version ${version}).\n` +
      `If this is an unpacked npm tarball from before 0.2.1, it shipped without tests.\n` +
      `Extract the current tarball (npm pack on a checkout at v0.2.1+) or use a git checkout,\n` +
      `then re-run npm run build.`
  );
  process.exit(1);
}
