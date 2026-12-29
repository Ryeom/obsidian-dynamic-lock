// Shared offline tooling. Update in Ryeom/obsidian-action-cards first.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export function readObject(path) {
	let value;
	try {
		value = JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		throw new Error(`${path}: ${error.message}`, { cause: error });
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new Error(`${path}: expected a JSON object`);
	}
	return value;
}

export function requireVersion(field, value) {
	if (typeof value !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
		throw new Error(`${field}: expected x.y.z, got ${JSON.stringify(value)}`);
	}
}

function match(field, actual, expected) {
	if (actual !== expected) {
		throw new Error(`${field}: expected ${expected}, got ${JSON.stringify(actual)}`);
	}
}

export function checkRelease(root, { tag, assets = false } = {}) {
	const { version, minAppVersion } = readObject(join(root, "manifest.json"));
	requireVersion("manifest.json version", version);
	requireVersion("manifest.json minAppVersion", minAppVersion);
	const pkg = readObject(join(root, "package.json"));
	const lock = readObject(join(root, "package-lock.json"));
	const versions = readObject(join(root, "versions.json"));

	match("package.json version", pkg.version, version);
	match("package-lock.json version", lock.version, version);
	match('package-lock.json packages[""].version', lock.packages?.[""]?.version, version);
	match(`versions.json[${version}]`, versions[version], minAppVersion);
	if (tag !== undefined) match("release tag", tag, version);

	if (assets) {
		for (const file of ["main.js", "styles.css"]) {
			const stat = statSync(join(root, file), { throwIfNoEntry: false });
			if (!stat?.isFile() || stat.size === 0) throw new Error(`${file}: missing or empty release asset`);
		}
	}
	return { version, minAppVersion };
}
