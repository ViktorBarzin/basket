/**
 * Receipts for the signed-in Shopper (contracts/ui.md "Server functions"):
 * each call reads and writes only the caller's own Receipts
 * (shopper.own-data). Writes publish to the owner's topic inside their
 * transaction; receipt Prices publish to every tab.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { sessionShopper, withStatus } from "./agent/session.server";
import { pool } from "./db.server";
import { webJobs } from "./jobs.server";
import { confirmReceipt as confirm } from "./receipts/confirm.server";
import {
	addLine as add,
	deleteLine as remove,
	updateLine as update,
	updateReceiptDetails as updateDetails,
} from "./receipts/lines.server";
import {
	listChains as chains,
	setReceiptStore as setStore,
} from "./receipts/store.server";
import { getReceiptView, listReceipts as list } from "./receipts/view.server";

const ReceiptId = z.object({ receiptId: z.uuid() });

const LineFields = z.object({
	name: z.string().trim().min(1).max(200).optional(),
	quantity: z.number().positive().max(10_000).optional(),
	quantityUnit: z.enum(["piece", "kg"]).optional(),
	amountMinor: z.number().int().min(-1_000_000).max(1_000_000).optional(),
	kind: z.enum(["item", "discount", "deposit"]).optional(),
	adjustsLineId: z.uuid().nullable().optional(),
	productId: z.uuid().nullable().optional(),
	productTypeId: z.uuid().nullable().optional(),
});

export const listReceipts = createServerFn({ method: "GET" })
	.validator(z.object({ cursor: z.string().max(40).optional() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return list(pool.getDb(), shopper.sub, data.cursor);
	});

export const getReceipt = createServerFn({ method: "GET" })
	.validator(ReceiptId)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() =>
			getReceiptView(pool.getDb(), shopper.sub, data.receiptId),
		);
	});

export const updateLine = createServerFn({ method: "POST" })
	.validator(LineFields.extend({ lineId: z.uuid() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		const { lineId, ...fields } = data;
		return withStatus(async () => {
			const receiptId = await update(pool.getDb(), shopper.sub, lineId, fields);
			return getReceiptView(pool.getDb(), shopper.sub, receiptId);
		});
	});

export const addLine = createServerFn({ method: "POST" })
	.validator(
		LineFields.extend({
			receiptId: z.uuid(),
			name: z.string().trim().min(1).max(200),
			quantity: z.number().positive().max(10_000),
			amountMinor: z.number().int().min(-1_000_000).max(1_000_000),
		}),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		const { receiptId, ...fields } = data;
		return withStatus(async () => {
			await add(pool.getDb(), shopper.sub, receiptId, fields);
			return getReceiptView(pool.getDb(), shopper.sub, receiptId);
		});
	});

export const deleteLine = createServerFn({ method: "POST" })
	.validator(z.object({ lineId: z.uuid() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(async () => {
			const receiptId = await remove(pool.getDb(), shopper.sub, data.lineId);
			return getReceiptView(pool.getDb(), shopper.sub, receiptId);
		});
	});

export const updateReceiptDetails = createServerFn({ method: "POST" })
	.validator(
		ReceiptId.extend({
			/** Older pages send an instant; kept so a tab opened before a deploy still saves. */
			purchasedAt: z.iso.datetime({ offset: true }).optional(),
			/** The time printed on the paper, read in the Receipt's Country. */
			purchasedLocal: z
				.string()
				.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
				.optional(),
			totalMinor: z.number().int().min(0).max(10_000_000).nullable().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(async () => {
			await updateDetails(pool.getDb(), shopper.sub, data.receiptId, {
				purchasedAt: data.purchasedAt ? new Date(data.purchasedAt) : undefined,
				purchasedLocal: data.purchasedLocal,
				totalMinor: data.totalMinor,
			});
			return getReceiptView(pool.getDb(), shopper.sub, data.receiptId);
		});
	});

export const setReceiptStore = createServerFn({ method: "POST" })
	.validator(
		z.union([
			ReceiptId.extend({ storeId: z.uuid() }),
			ReceiptId.extend({
				newStore: z.object({
					chainId: z.uuid(),
					name: z.string().trim().min(1).max(120),
					address: z.string().trim().max(300).nullable(),
					city: z.string().trim().min(1).max(80).optional(),
				}),
			}),
		]),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(async () => {
			await setStore(
				pool.getDb(),
				webJobs,
				shopper.sub,
				data.receiptId,
				"storeId" in data
					? { storeId: data.storeId }
					: { newStore: data.newStore },
			);
			return getReceiptView(pool.getDb(), shopper.sub, data.receiptId);
		});
	});

export const confirmReceipt = createServerFn({ method: "POST" })
	.validator(ReceiptId)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() => confirm(pool.getDb(), shopper.sub, data.receiptId));
	});

/** Every Chain, for the "add Store" form when the read found none. */
export const listChains = createServerFn({ method: "GET" }).handler(
	async () => {
		await sessionShopper();
		return chains(pool.getDb());
	},
);
