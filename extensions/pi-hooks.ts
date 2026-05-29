import { exec } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const execAsync = promisify(exec);

type HookConfig = {
	name?: string;
	command?: string;
	bash?: string;
	script?: string;
	event?: string;
	tools?: string[];
	paths?: string | string[];
	cwd?: string;
	timeoutMs?: number;
};

type LoadedHook = HookConfig & {
	file: string;
	index: number;
};

type ToolEvent = {
	toolName: string;
	input?: unknown;
	content: Array<{ type: string; text?: string; [key: string]: unknown }>;
	isError?: boolean;
};

function findHooksDir(start: string): string | undefined {
	let current = path.resolve(start);
	while (true) {
		const hooksDir = path.join(current, ".pi", "pi-hooks");
		if (existsSync(hooksDir)) return hooksDir;

		const parent = path.dirname(current);
		if (parent === current) return undefined;
		current = parent;
	}
}

function findHooksDirForEdit(cwd: string, changedPaths: string[]): string | undefined {
	for (const changedPath of changedPaths) {
		const hooksDir = findHooksDir(path.dirname(changedPath));
		if (hooksDir) return hooksDir;
	}
	return findHooksDir(cwd);
}

function normalizeHookData(data: unknown, file: string): LoadedHook[] {
	const configs = Array.isArray(data)
		? data
		: typeof data === "object" && data !== null && Array.isArray((data as { hooks?: unknown }).hooks)
			? (data as { hooks: unknown[] }).hooks
			: [data];

	return configs
		.filter((item): item is HookConfig => typeof item === "object" && item !== null)
		.map((hook, index) => ({ ...hook, file, index }));
}

function loadHooks(hooksDir: string): LoadedHook[] {
	const files = readdirSync(hooksDir)
		.filter((file) => file.endsWith(".json"))
		.sort();

	const hooks: LoadedHook[] = [];
	for (const fileName of files) {
		const file = path.join(hooksDir, fileName);
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8"));
			hooks.push(...normalizeHookData(parsed, file));
		} catch (error) {
			hooks.push({
				name: `invalid:${fileName}`,
				command: `echo ${JSON.stringify(`Invalid hook JSON in ${file}: ${String(error)}`)} >&2; exit 1`,
				file,
				index: 0,
			});
		}
	}
	return hooks;
}

function commandFor(hook: HookConfig): string | undefined {
	return hook.command ?? hook.bash ?? hook.script;
}

function inputPaths(input: unknown, cwd: string): string[] {
	if (typeof input !== "object" || input === null) return [];
	const value = (input as { path?: unknown; paths?: unknown }).path ?? (input as { paths?: unknown }).paths;
	const paths = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
	return paths.map((item) => path.resolve(cwd, item));
}

function globToRegExp(pattern: string): RegExp {
	let out = "^";
	for (let i = 0; i < pattern.length; i++) {
		const char = pattern[i];
		const next = pattern[i + 1];
		if (char === "*" && next === "*") {
			out += ".*";
			i++;
		} else if (char === "*") {
			out += "[^/]*";
		} else if (char === "?") {
			out += "[^/]";
		} else {
			out += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
		}
	}
	return new RegExp(`${out}$`);
}

function pathMatches(hook: HookConfig, changedPaths: string[], repoRoot: string): boolean {
	if (!hook.paths) return true;
	const patterns = Array.isArray(hook.paths) ? hook.paths : [hook.paths];
	const relativePaths = changedPaths.map((changedPath) => path.relative(repoRoot, changedPath).split(path.sep).join("/"));
	return patterns.some((pattern) => {
		const regex = globToRegExp(pattern.split(path.sep).join("/"));
		return relativePaths.some((relativePath) => regex.test(relativePath));
	});
}

function hookApplies(hook: HookConfig, eventName: string, toolName: string, changedPaths: string[], repoRoot: string): boolean {
	if ((hook.event ?? eventName) !== eventName) return false;
	if (hook.tools && !hook.tools.includes(toolName)) return false;
	return pathMatches(hook, changedPaths, repoRoot);
}

function outputText(stdout: string, stderr: string): string {
	return [stdout.trim(), stderr.trim()].filter(Boolean).join("\n").trim();
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_result", async (event, ctx) => {
		const toolEvent = event as ToolEvent;
		const eventName = "edit";
		const defaultTools = ["edit"];
		if (!defaultTools.includes(toolEvent.toolName) || toolEvent.isError) return;

		const changedPaths = inputPaths(toolEvent.input, ctx.cwd);
		const hooksDir = findHooksDirForEdit(ctx.cwd, changedPaths);
		if (!hooksDir) return;

		const repoRoot = path.dirname(path.dirname(hooksDir));
		const hooks = loadHooks(hooksDir).filter((hook) =>
			hookApplies(hook, eventName, toolEvent.toolName, changedPaths, repoRoot),
		);
		if (hooks.length === 0) return;

		const failures: string[] = [];
		for (const hook of hooks) {
			const command = commandFor(hook);
			if (!command) continue;

			const hookName = hook.name ?? `${path.basename(hook.file)}#${hook.index}`;
			const hookCwd = hook.cwd ? path.resolve(repoRoot, hook.cwd) : repoRoot;
			try {
				await execAsync(command, {
					cwd: hookCwd,
					timeout: hook.timeoutMs ?? 120_000,
					maxBuffer: 1024 * 1024 * 10,
					shell: "/bin/bash",
					env: {
						...process.env,
						PI_HOOK_EVENT: eventName,
						PI_HOOK_NAME: hookName,
						PI_HOOK_FILE: hook.file,
						PI_TOOL_NAME: toolEvent.toolName,
						PI_REPO_ROOT: repoRoot,
						PI_CWD: ctx.cwd,
						PI_CHANGED_PATHS: changedPaths.join("\n"),
					},
				});
			} catch (error) {
				const failed = error as { code?: unknown; stdout?: string; stderr?: string; message?: string };
				const text = outputText(failed.stdout ?? "", failed.stderr ?? "") || failed.message || String(error);
				failures.push(`### ${hookName}\n\nExit code: ${String(failed.code ?? "unknown")}\n\n${text}`);
			}
		}

		if (failures.length === 0) return;

		const message = `pi-hooks: ${failures.length} edit hook(s) failed\n\n${failures.join("\n\n---\n\n")}`;
		if (ctx.hasUI) ctx.ui.notify(message, "error");

		return {
			isError: true,
			content: [
				...toolEvent.content,
				{ type: "text", text: `\n\n${message}` },
			],
		};
	});
}
