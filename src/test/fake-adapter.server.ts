/**
 * A scriptable SourceAdapter for run-engine tests: it takes the slug of a
 * seeded Source and a script that yields Observations.
 */
import { z } from "zod";

import type {
	CollectContext,
	Observation,
	SourceAdapter,
} from "#/server/sources/types.server";

export type Script = (
	ctx: CollectContext<Record<string, unknown>>,
) => AsyncIterable<Observation>;

export function fakeAdapter(
	slug: string,
	script: Script,
	options: Partial<
		Pick<SourceAdapter, "coverage" | "transport" | "fixtureKey">
	> = {},
): SourceAdapter<Record<string, unknown>> {
	return {
		slug,
		settings: z.record(z.string(), z.unknown()),
		transport: options.transport ?? "direct",
		coverage: options.coverage ?? "partial",
		collect: script,
		fixtureKey: options.fixtureKey ?? (() => null),
	};
}

/** A UK online Observation for the whole Chain. */
export function chainPrice(
	code: string,
	amountMinor: number,
	extra: Partial<Observation> & {
		name?: string;
		sizeText?: string;
		imageUrl?: string;
	} = {},
): Observation {
	const { name, sizeText, imageUrl, ...rest } = extra;
	return {
		product: {
			code,
			name: name ?? `Product ${code} 1L`,
			...(sizeText !== undefined ? { sizeText } : {}),
			...(imageUrl !== undefined ? { imageUrl } : {}),
			raw: { code },
		},
		storeKey: null,
		kind: "shelf",
		amountMinor,
		...rest,
	};
}

export async function* yieldAll(
	items: readonly Observation[],
): AsyncIterable<Observation> {
	for (const item of items) yield item;
}

export const noRoutes = {
	fetchSidecarUrl: null,
	chromeCdpUrl: null,
	londonProxyUrl: null,
};
