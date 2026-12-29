import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkRelease } from "../scripts/release.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function fixture(t) {
	const dir = mkdtempSync(join(tmpdir(), "obsidian-release-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const write = (file, data) => writeFileSync(join(dir, file), JSON.stringify(data));
	const read = file => JSON.parse(readFileSync(join(dir, file), "utf8"));
	const run = (script, env, ...args) => spawnSync(process.execPath, [join(root, script), ...args], {
		cwd: dir, env, encoding: "utf8",
	});
	const version = "2.0.1";
	write("package.json", { version });
	write("package-lock.json", { version, packages: { "": { version } } });
	write("manifest.json", { id: "example", version, minAppVersion: "1.5.7" });
	write("versions.json", { "2.0.0": "1.5.7", [version]: "1.5.7" });
	return { dir, write, read, run };
}

test("the checked-in release metadata agrees", () => {
	checkRelease(root);
});

test("a patch release with the same minimum gets its own key and preserves older mappings", t => {
	const { dir, write, read, run } = fixture(t);
	write("manifest.json", { ...read("manifest.json"), version: "2.0.0" });
	const history = { "1.0.0": "0.15.0", "2.0.0": "1.5.7" };
	write("versions.json", history);
	const result = run("version-bump.mjs", { npm_package_version: "2.0.1" });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(read("versions.json"), { ...history, "2.0.1": "1.5.7" });
	assert.equal(read("manifest.json").id, "example");
	checkRelease(dir);
});

test("invalid bump inputs leave both files untouched", t => {
	const { read, run } = fixture(t);
	for (const target of [undefined, "v2.0.2", "2.0.2-beta", "02.0.2"]) {
		const before = read("manifest.json");
		const history = read("versions.json");
		const result = run("version-bump.mjs", { npm_package_version: target });
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(read("manifest.json"), before);
		assert.deepEqual(read("versions.json"), history);
	}
});

test("unreadable version history cannot cause a partial manifest bump", t => {
	const { dir, read, run } = fixture(t);
	const before = read("manifest.json");
	for (const content of ["{", "[]", "null"]) {
		writeFileSync(join(dir, "versions.json"), content);
		assert.throws(() => checkRelease(dir), /versions\.json/);
		const result = run("version-bump.mjs", { npm_package_version: "2.0.2" });
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(read("manifest.json"), before);
		assert.equal(readFileSync(join(dir, "versions.json"), "utf8"), content);
	}
});

for (const [reason, file, change, field] of [
	["a missing key", "versions.json", v => delete v["2.0.1"], /versions\.json\[2\.0\.1\]/],
	["the wrong minimum", "versions.json", v => v["2.0.1"] = "1.5.6", /versions\.json/],
	["a nonstandard version", "manifest.json", m => m.version = "v2.0.1", /manifest\.json version/],
	["a missing minimum", "manifest.json", m => delete m.minAppVersion, /minAppVersion/],
	["a stale version", "package.json", p => p.version = "2.0.0", /package\.json/],
	["a stale version", "package-lock.json", p => p.version = "2.0.0", /package-lock\.json version/],
	["a missing root package", "package-lock.json", p => delete p.packages[""], /packages\[""\]/],
]) {
	test(`reject ${reason} in ${file}`, t => {
		const { dir, read, write } = fixture(t);
		const data = read(file);
		change(data);
		write(file, data);
		assert.throws(() => checkRelease(dir), field);
		assert.deepEqual(read(file), data);
	});
}

test("the CLI rejects mismatched tags and missing or empty build assets", t => {
	const { dir, run } = fixture(t);
	const cli = "scripts/check-release.mjs";
	assert.equal(run(cli, {}, "--tag", "2.0.1").status, 0);
	for (const result of [
		run(cli, {}, "--tag", "v2.0.1"),
		run(cli, { RELEASE_TAG: "2.0.0" }),
		run(cli, { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "2.0.2" }),
	]) {
		assert.equal(result.status, 1);
		assert.match(result.stderr, /release tag/);
	}
	assert.throws(() => checkRelease(dir, { assets: true }), /main\.js/);
	writeFileSync(join(dir, "main.js"), "/* bundle */");
	writeFileSync(join(dir, "styles.css"), "");
	assert.throws(() => checkRelease(dir, { assets: true }), /styles\.css/);
	writeFileSync(join(dir, "styles.css"), "/* styles */");
	assert.equal(run(cli, {}, "--assets").status, 0);
});
