/**
 * The gate for member pages, run in a route loader: a signed-out visitor
 * goes to sign-in and comes back, someone not yet approved goes to
 * /pending. The server functions check again (requireMember); this is only
 * where the page sends people.
 */
import { redirect } from "@tanstack/react-router";

import { getAccessStatus, type PageAccess } from "#/server/access.functions";

export async function memberAccess(returnTo: string): Promise<PageAccess> {
	const status = await getAccessStatus({ data: { returnTo } });
	if (!status.signedIn)
		throw redirect({ href: status.signInUrl, reloadDocument: true });
	if (!status.member) throw redirect({ to: "/pending" });
	return status;
}
