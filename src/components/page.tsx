import { cn, SidebarTrigger } from "@viktorbarzin/ui";
import { PageHeader } from "@viktorbarzin/ui/shell";
import type { ComponentProps, ReactNode } from "react";

import { useLanguage } from "#/lib/i18n";

/**
 * The body of a member page inside the App shell. On phones the tab bar
 * holds five destinations; the menu button opens the full navigation (the
 * shell's sidebar as a sheet) for the rest.
 */
export function Page({
	wide = false,
	children,
}: {
	/** Tables and grids (Explore) use the full width of the window. */
	wide?: boolean;
	children: ReactNode;
}) {
	const { t } = useLanguage();
	// @container (inline-size containment) keeps a wide table's own width
	// from widening the shell's main column: @viktorbarzin/ui 0.1.0's
	// SidebarInset has no min-w-0, so without it Explore's grid pushed the
	// page past the window's right edge. Remove once the shell sets min-w-0.
	return (
		<div
			className={cn(
				"@container mx-auto flex w-full flex-1 flex-col gap-5 px-4 pt-6 pb-10",
				wide ? "max-w-7xl" : "max-w-2xl",
			)}
		>
			<SidebarTrigger
				aria-label={t("nav.menu")}
				className="-mt-2 -ml-2 size-11 self-start md:hidden"
			/>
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
