import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import { Button } from "#/components/ui/button";
import { shortDateTime } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { agentKeys } from "#/lib/query-keys";
import {
	createAgentLinkCode,
	listAgentLinks,
	unlinkAgent,
} from "#/server/agents.functions";
import guide from "../../docs/agents.md?raw";

function linksQuery() {
	return queryOptions({
		queryKey: agentKeys.links(),
		queryFn: () => listAgentLinks(),
	});
}

/**
 * Agents (agent.token-required, agent.guide): the Shopper makes a one-time
 * link code, sees the agents linked to them and unlinks one; below, the
 * agent guide that /api/v1/guide.md serves.
 */
export const Route = createFileRoute("/agents")({
	loader: async ({ context, location }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureQueryData(linksQuery());
		return { status };
	},
	component: AgentsPage,
});

function AgentsPage() {
	const { status } = Route.useLoaderData();
	const { language, t } = useLanguage();
	const queryClient = useQueryClient();
	const links = useQuery({
		...linksQuery(),
		refetchInterval: status.realtime ? false : app.pollMs,
	});
	const code = useMutation({ mutationFn: () => createAgentLinkCode() });
	const remove = useMutation({
		mutationFn: (agentSub: string) => unlinkAgent({ data: { agentSub } }),
		onSuccess: (left) => queryClient.setQueryData(agentKeys.links(), left),
	});

	return (
		<AppShell status={status}>
			<header className="flex flex-col gap-2">
				<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
					{t("agents.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("agents.lead")}</p>
			</header>

			<section className="flex flex-col gap-2">
				<Button
					className="self-start"
					onClick={() => code.mutate()}
					disabled={code.isPending}
				>
					{t("agents.makeCode")}
				</Button>
				{code.data ? (
					<div className="flex flex-col gap-1 rounded-lg border bg-paper p-3.5">
						<p
							data-testid="link-code"
							className="figures font-display text-2xl font-bold tracking-widest"
						>
							{code.data.code}
						</p>
						<p className="text-xs text-muted-foreground">
							{t("agents.codeHelp")}
						</p>
					</div>
				) : null}
			</section>

			<section className="flex flex-col gap-2">
				<h2 className="font-display text-lg font-bold uppercase">
					{t("agents.linked")}
				</h2>
				{links.data && links.data.length > 0 ? (
					<ul data-testid="agent-links" className="flex flex-col gap-2">
						{links.data.map((l) => (
							<li
								key={l.agentSub}
								data-testid="agent-link-row"
								className="flex items-center justify-between gap-3 rounded-lg border bg-paper p-3.5"
							>
								<div className="min-w-0">
									<p className="font-bold break-all">{l.agentUsername}</p>
									<p className="figures text-xs text-muted-foreground">
										{t("agents.linkedOn")}:{" "}
										{shortDateTime(l.createdAt, "GB", language)} ·{" "}
										{t("agents.lastUsed")}:{" "}
										{l.lastUsedAt
											? shortDateTime(l.lastUsedAt, "GB", language)
											: "-"}
									</p>
								</div>
								<Button
									variant="outline"
									size="sm"
									onClick={() => remove.mutate(l.agentSub)}
									disabled={remove.isPending}
								>
									{t("agents.unlink")}
								</Button>
							</li>
						))}
					</ul>
				) : (
					<p data-testid="no-agent-links" className="text-muted-foreground">
						{t("agents.none")}
					</p>
				)}
			</section>

			<section className="flex flex-col gap-2">
				<h2 className="font-display text-lg font-bold uppercase">
					{t("agents.guide")}
				</h2>
				<pre
					data-testid="agent-guide"
					className="overflow-x-auto rounded-lg border bg-paper p-3.5 text-xs whitespace-pre-wrap"
				>
					{guide}
				</pre>
			</section>
		</AppShell>
	);
}
