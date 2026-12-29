/**
 * The price history of one Product type (explore.product-type-page): one
 * step line per Chain, each Chain's lowest in-band unit price per day over
 * the last 90 days. A stretch of days with only stale Prices is dashed.
 * Plain SVG: one line chart needs no chart library. Hover shows every
 * Chain's price that day; a table view carries the same numbers.
 */
import { type PointerEvent, useMemo, useState } from "react";

import { addDays, daysBetween } from "#/lib/dates";
import { type CountryCode, money, shortDate } from "#/lib/format";
import type { Language, Translate } from "#/lib/i18n";
import { type SizeUnit, unitPer } from "#/lib/units";
import type { getTypeHistory } from "#/server/explore.functions";

export type ChainHistory = Awaited<ReturnType<typeof getTypeHistory>>[number];

const W = 680;
const H = 260;
const PAD = { top: 12, right: 96, bottom: 26, left: 56 };
const SLOTS = 8;

/** Series colour by the Chain's place in a stable order, never by rank. */
function colourOf(index: number): string {
	return index < SLOTS
		? `var(--chart-${index + 1})`
		: "var(--muted-foreground)";
}

interface Segment {
	/** The first day of the segment, its key. */
	from: string;
	/** Where the segment's last day starts. */
	endX: number;
	d: string;
	stale: boolean;
}

/** Step segments, broken at missing days and where stale starts or ends. */
function segments(
	points: ChainHistory["points"],
	x: (day: string) => number,
	y: (v: number) => number,
	dayWidth: number,
	maxX: number,
): Segment[] {
	const out: Segment[] = [];
	let current: Segment | null = null;
	let prev: ChainHistory["points"][number] | null = null;
	for (const p of points) {
		const gap = prev ? daysBetween(prev.day, p.day) > 1 : true;
		const px = x(p.day);
		const py = y(p.unitPriceMinor);
		if (!current || gap || current.stale !== p.stale) {
			// Join a stale change to the previous line, so the step stays whole.
			const start: string =
				current && !gap && prev
					? `M${px.toFixed(1)},${y(prev.unitPriceMinor).toFixed(1)} V${py.toFixed(1)}`
					: `M${px.toFixed(1)},${py.toFixed(1)}`;
			current = { from: p.day, endX: px, d: start, stale: p.stale };
			out.push(current);
		} else {
			current.d += ` H${px.toFixed(1)} V${py.toFixed(1)}`;
			current.endX = px;
		}
		prev = p;
	}
	// Each day holds its price until the next day starts, within the plot.
	for (const s of out)
		s.d += ` h${Math.max(0, Math.min(dayWidth, maxX - s.endX)).toFixed(1)}`;
	return out;
}

export function TypeHistoryChart({
	history,
	unit,
	country,
	today,
	days = 90,
	language,
	t,
}: {
	history: readonly ChainHistory[];
	unit: SizeUnit;
	country: CountryCode;
	today: string;
	days?: number;
	language: Language;
	t: Translate;
}) {
	const [hover, setHover] = useState<string | null>(null);
	const from = addDays(today, -(days - 1));
	const chains = useMemo(
		() => [...history].sort((a, b) => a.chain.localeCompare(b.chain)),
		[history],
	);
	const values = chains.flatMap((c) => c.points.map((p) => p.unitPriceMinor));
	const per = unitPer(unit);
	const fmt = (v: number) => money(Math.round(v), country, language);

	if (values.length === 0)
		return (
			<p
				data-testid="type-history-empty"
				className="text-sm text-muted-foreground"
			>
				{t("explore.historyNone")}
			</p>
		);

	const lo = Math.min(...values);
	const hi = Math.max(...values);
	const span = hi - lo || hi * 0.1 || 1;
	const yMin = Math.max(0, lo - span * 0.15);
	const yMax = hi + span * 0.15;
	const plotW = W - PAD.left - PAD.right;
	const plotH = H - PAD.top - PAD.bottom;
	const x = (day: string) =>
		PAD.left + (daysBetween(from, day) / Math.max(1, days - 1)) * plotW;
	const y = (v: number) => PAD.top + (1 - (v - yMin) / (yMax - yMin)) * plotH;
	const ticks = Array.from(
		{ length: 4 },
		(_, i) => yMin + ((yMax - yMin) * i) / 3,
	);
	const xTicks = [0, 30, 60, days - 1].map((d) => addDays(from, d));

	const onMove = (e: PointerEvent<SVGRectElement>) => {
		const box = e.currentTarget.getBoundingClientRect();
		const share = (e.clientX - box.left) / box.width;
		const day = Math.round(share * (days - 1));
		setHover(addDays(from, Math.min(days - 1, Math.max(0, day))));
	};
	const at = (c: ChainHistory, day: string) =>
		[...c.points]
			.reverse()
			.find((p) => p.day <= day && daysBetween(p.day, day) <= 1);

	// End labels, nudged apart so they never overlap.
	const ends = chains
		.map((c, i) => {
			const last = c.points[c.points.length - 1];
			return last ? { c, i, y: y(last.unitPriceMinor) } : null;
		})
		.filter((e): e is { c: ChainHistory; i: number; y: number } => e !== null)
		.sort((a, b) => a.y - b.y);
	for (let k = 1; k < ends.length; k++) {
		const prev = ends[k - 1];
		const cur = ends[k];
		if (prev && cur && cur.y - prev.y < 12) cur.y = prev.y + 12;
	}

	return (
		<figure data-testid="type-history-chart" className="flex flex-col gap-2">
			<ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
				{chains.map((c, i) => (
					<li
						key={c.chain}
						data-testid="history-legend"
						className="flex items-center gap-1.5"
					>
						<span
							aria-hidden="true"
							className="inline-block h-0.5 w-4 rounded"
							style={{ background: colourOf(i) }}
						/>
						{c.chainName}
					</li>
				))}
			</ul>
			<div className="relative">
				<svg
					viewBox={`0 0 ${W} ${H}`}
					role="img"
					aria-label={t("explore.history")}
					className="h-auto w-full overflow-visible"
				>
					{ticks.map((v) => (
						<g key={v}>
							<line
								x1={PAD.left}
								x2={W - PAD.right}
								y1={y(v)}
								y2={y(v)}
								stroke="var(--border)"
								strokeDasharray="2 3"
							/>
							<text
								x={PAD.left - 6}
								y={y(v)}
								textAnchor="end"
								dominantBaseline="middle"
								className="tabular-nums fill-muted-foreground text-[10px]"
							>
								{fmt(v)}
							</text>
						</g>
					))}
					{xTicks.map((d) => (
						<text
							key={d}
							x={x(d)}
							y={H - 8}
							textAnchor="middle"
							className="fill-muted-foreground text-[10px]"
						>
							{shortDate(d, language)}
						</text>
					))}
					{chains.map((c, i) =>
						segments(
							c.points,
							x,
							y,
							plotW / Math.max(1, days - 1),
							W - PAD.right,
						).map((s) => (
							<path
								key={`${c.chain}-${s.from}`}
								data-stale={s.stale}
								d={s.d}
								fill="none"
								stroke={colourOf(i)}
								strokeWidth={2}
								strokeLinejoin="round"
								strokeDasharray={s.stale ? "4 4" : undefined}
								opacity={s.stale ? 0.7 : 1}
							/>
						)),
					)}
					{ends.map((e) => (
						<text
							key={e.c.chain}
							x={W - PAD.right + 8}
							y={e.y}
							dominantBaseline="middle"
							className="fill-foreground text-[10px] font-semibold"
						>
							{e.c.chainName}
						</text>
					))}
					{hover ? (
						<line
							x1={x(hover)}
							x2={x(hover)}
							y1={PAD.top}
							y2={H - PAD.bottom}
							stroke="var(--foreground)"
							strokeOpacity={0.4}
						/>
					) : null}
					<rect
						x={PAD.left}
						y={PAD.top}
						width={plotW}
						height={plotH}
						fill="transparent"
						onPointerMove={onMove}
						onPointerLeave={() => setHover(null)}
					/>
				</svg>
				{hover ? (
					<div
						role="tooltip"
						className="pointer-events-none absolute top-2 rounded-md border-2 border-foreground/80 bg-card px-2.5 py-1.5 text-xs shadow-[3px_3px_0_var(--foreground)]"
						style={
							x(hover) > W / 2
								? { right: `${((W - x(hover)) / W) * 100 + 2}%` }
								: { left: `${(x(hover) / W) * 100 + 2}%` }
						}
					>
						<p className="mb-1 font-semibold">{shortDate(hover, language)}</p>
						{chains.map((c, i) => {
							const p = at(c, hover);
							return p ? (
								<p key={c.chain} className="flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className="inline-block size-2 rounded-full"
										style={{ background: colourOf(i) }}
									/>
									<span className="flex-1">{c.chainName}</span>
									<span className="tabular-nums">
										{fmt(p.unitPriceMinor)} / {per}
										{p.stale ? ` (${t("label.stale")})` : ""}
									</span>
								</p>
							) : null;
						})}
					</div>
				) : null}
			</div>
			<figcaption className="text-xs text-muted-foreground">
				{t("explore.historyLead")}
			</figcaption>
			<details className="text-xs">
				<summary className="cursor-pointer text-muted-foreground">
					{t("explore.historyTable")}
				</summary>
				<table className="mt-2 w-full border-collapse">
					<thead>
						<tr className="border-b text-left">
							<th className="py-1 pr-2">{t("explore.col.chain")}</th>
							<th className="py-1 pr-2">{t("explore.col.seen")}</th>
							<th className="py-1 text-right">{t("explore.col.unitPrice")}</th>
						</tr>
					</thead>
					<tbody>
						{chains.flatMap((c) =>
							c.points
								.filter(
									(p, k) =>
										k === 0 ||
										p.unitPriceMinor !== c.points[k - 1]?.unitPriceMinor,
								)
								.map((p) => (
									<tr
										key={`${c.chain}-${p.day}`}
										className="border-b border-dashed"
									>
										<td className="py-1 pr-2">{c.chainName}</td>
										<td className="py-1 pr-2">{shortDate(p.day, language)}</td>
										<td className="tabular-nums py-1 text-right">
											{fmt(p.unitPriceMinor)} / {per}
											{p.stale ? ` (${t("label.stale")})` : ""}
										</td>
									</tr>
								)),
						)}
					</tbody>
				</table>
			</details>
		</figure>
	);
}
