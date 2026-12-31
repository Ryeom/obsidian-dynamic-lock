import { writeFileSync } from "node:fs";
import { readObject, requireVersion } from "./scripts/release.mjs";

const target = process.env.npm_package_version;
requireVersion("npm_package_version", target);
const manifest = readObject("manifest.json");
const versions = readObject("versions.json");
requireVersion("manifest.json minAppVersion", manifest.minAppVersion);

// Each plugin release needs a key, even when the minimum app version is unchanged.
manifest.version = target;
versions[target] = manifest.minAppVersion;
writeFileSync("manifest.json", JSON.stringify(manifest, null, "\t") + "\n");
writeFileSync("versions.json", JSON.stringify(versions, null, "\t") + "\n");
