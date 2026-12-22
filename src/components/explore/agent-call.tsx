/**
 * "Use from an agent" (agent.same-queries): the View on screen as a curl
 * call to /api/v1/query and as an MCP tool call, so an agent asks the same
 * question and gets the same rows.
 */
import { agentCall } from "#/lib/explore-url";
import type { Translate } from "#/lib/i18n";
import type { View } from "#/lib/view";

export function AgentCall({
	origin,
	view,
	t,
}: {
	origin: string;
	view: View;
	t: Translate;
}) {
	const call = agentCall(origin, view);
	return (
		<details className="group rounded-lg border bg-paper text-sm">
			<summary className="cursor-pointer px-3.5 py-2 font-medium select-none">
				{t("explore.agent")}
			</summary>
			<div
				data-testid="agent-call"
				className="flex flex-col gap-2 border-t border-dashed p-3.5"
			>
				<p className="text-xs text-muted-foreground">
					{t("explore.agentLead")}
				</p>
				<pre className="overflow-x-auto rounded-md bg-foreground p-3 text-xs text-background">
					{call.curl}
				</pre>
				<pre className="overflow-x-auto rounded-md bg-foreground p-3 text-xs text-background">
					{`MCP ${origin}/api/mcp\ntools/call ${call.mcp.name}\n${JSON.stringify(call.mcp.arguments, null, 2)}`}
				</pre>
			</div>
		</details>
	);
}
