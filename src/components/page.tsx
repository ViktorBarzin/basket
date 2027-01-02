import { cn } from "@viktorbarzin/ui";
import { PageHeader } from "@viktorbarzin/ui/shell";
import type { ComponentProps, ReactNode } from "react";

/**
 * The body of a member page inside the App shell. On phones the tab bar
 * holds four destinations and More, whose sheet holds the rest.
 */
export function Page({
	wide = false,
	children,
}: {
	/** Tables and grids (Explore) use the full width of the window. */
	wide?: boolean;
	children: ReactNode;
}) {
	return (
		<div
			className={cn(
				"mx-auto flex w-full flex-1 flex-col gap-5 px-4 pt-6 pb-10",
				wide ? "max-w-7xl" : "max-w-2xl",
			)}
		>
			{children}
		</div>
	);
}

/**
 * The library's PageHeader inside a Page: Page already pads the column, so
 * the header drops its own padding.
 */
export function PageTitle({
	className,
	...props
}: ComponentProps<typeof PageHeader>) {
	return <PageHeader className={cn("p-0 md:p-0", className)} {...props} />;
}
