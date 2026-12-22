/**
 * View errors (contracts/view.md "Errors"): the runtime error envelope with
 * the zod issues in `details` for `invalid_view`. The API answers them as
 * JSON; MCP tools answer the same code and message with `isError`.
 */
import { ApiError } from "@viktorbarzin/runtime";
import type { z } from "zod";

export type ViewErrorCode =
	| "invalid_view"
	| "invalid_link"
	| "bad_cursor"
	| "view_too_large"
	| "agent_not_linked"
	| "link_code_invalid"
	| "not_found"
	| "not_available_yet";

export interface IssueDetail {
	path: string;
	message: string;
}

export class ViewError extends ApiError {
	readonly details: IssueDetail[] | undefined;
	readonly extra: Record<string, unknown> | undefined;
	constructor(
		status: number,
		code: ViewErrorCode,
		message: string,
		opts: { details?: IssueDetail[]; extra?: Record<string, unknown> } = {},
	) {
		super(status, code, message);
		this.details = opts.details;
		this.extra = opts.extra;
	}
}

/** zod issues as `{path, message}`, never echoing the input. */
export function issueDetails(error: z.ZodError): IssueDetail[] {
	return error.issues.map((issue) => ({
		path: issue.path.map(String).join("."),
		message: issue.message,
	}));
}

export function invalidView(error: z.ZodError): ViewError {
	const details = issueDetails(error);
	return new ViewError(
		400,
		"invalid_view",
		details.map((d) => `${d.path || "view"}: ${d.message}`).join("; "),
		{ details },
	);
}

/** The envelope `{error: {code, message, details?, ...}}` for a ViewError. */
export function viewErrorResponse(err: ViewError): Response {
	return Response.json(
		{
			error: {
				code: err.code,
				message: err.message,
				...(err.details ? { details: err.details } : {}),
				...(err.extra ?? {}),
			},
		},
		{ status: err.status },
	);
}

/** True for Postgres' statement timeout (SQLSTATE 57014), however the driver wraps it. */
export function isStatementTimeout(err: unknown): boolean {
	for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
		if (typeof e !== "object") return false;
		const record = e as { errno?: unknown; code?: unknown; message?: unknown };
		if (record.errno === "57014" || record.code === "57014") return true;
		if (
			typeof record.message === "string" &&
			record.message.includes("statement timeout")
		)
			return true;
		e = (e as { cause?: unknown }).cause;
	}
	return false;
}
