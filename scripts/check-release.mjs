import process from "node:process";
import { parseArgs } from "node:util";
import { checkRelease } from "./release.mjs";

try {
	const { values } = parseArgs({ options: { tag: { type: "string" }, assets: { type: "boolean" } } });
	const { RELEASE_TAG, GITHUB_REF_TYPE, GITHUB_REF_NAME } = process.env;
	const tag = values.tag ?? RELEASE_TAG ?? (GITHUB_REF_TYPE === "tag" ? GITHUB_REF_NAME ?? "" : undefined);
	const { version, minAppVersion } = checkRelease(process.cwd(), { tag, assets: values.assets });
	console.log(`Release ${version} verified (Obsidian >= ${minAppVersion}).`);
} catch (error) {
	console.error(`Release check failed: ${error.message}`);
	process.exitCode = 1;
}
