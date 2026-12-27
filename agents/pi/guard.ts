/**
 * Guard rails for pi sessions started by agents/collab.js.
 * Limits writes to the scope of the role's active task and blocks commands a worker should never run.
 * It catches mistakes; it is not a sandbox (a shell command can always be disguised).
 */
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SECRET = /(^|\/|\s|["'=])(\.env(?!\.example)(\.[\w-]+)?|credentials\.json|token\.json|[\w.-]+\.(key|pem))($|\s|["';|&)])/;

const BLOCKED_COMMANDS: [RegExp, string][] = [
	[/\bgit\b[^;&|]*\s(commit|push|reset|checkout|restore|switch|clean|stash|rebase|merge)\b/, "changes git history or discards work"],
	[/\brm\s+(-\w*[rf]|--recursive|--force)/, "bulk deletion"],
	[/(^|[;&|]\s*)(sudo|ssh|scp|curl|wget|nc)\b/, "network or privileged access"],
	[/(^|[;&|]\s*)(mysql|mariadb|mysqldump|mariadb-dump)\b/, "database access (participant data)"],
	[/\b(npm|yarn|pnpm)\s+(install|i|add|publish|update)\b/, "changes dependencies"],
	[/\bherdr\b/, "only the supervisor controls herdr"],
];

export default function (pi: ExtensionAPI) {
	pi.registerFlag("collab-role", { description: "frontend, backend or reviewer", type: "string", default: "reviewer" });

	pi.on("tool_call", async (event, ctx) => {
		const role = String(pi.getFlag("collab-role"));
		const deny = (reason: string) => ({ block: true, reason: `Blocked by collaboration guard: ${reason}` });

		if (event.toolName === "bash") {
			const command = String(event.input.command ?? "");
			if (SECRET.test(command)) return deny("secret files are off limits");
			const hit = BLOCKED_COMMANDS.find(([pattern]) => pattern.test(command));
			return hit ? deny(hit[1]) : undefined;
		}

		const path = String(event.input.path ?? "");
		if (SECRET.test(path)) return deny("secret files are off limits");
		if (event.toolName !== "write" && event.toolName !== "edit") return undefined;

		let active: { task: string; scope: string[] };
		try {
			active = JSON.parse(readFileSync(join(ctx.cwd, `.agents/collab/state/active-${role}.json`), "utf8"));
		} catch {
			return deny("no task has been dispatched");
		}
		const target = relative(ctx.cwd, resolve(ctx.cwd, path));
		const folder = role === "reviewer" ? "reviews" : "reports";
		if (target === `.agents/collab/${folder}/${active.task}.md`) return undefined;
		const inScope = active.scope.some((s) => (s.endsWith("/") ? target.startsWith(s) : target === s));
		if (role !== "reviewer" && inScope) return undefined;
		return deny(`${target} is outside what a ${role} may write for ${active.task}`);
	});
}
