import { cn } from "@viktorbarzin/ui";
import { useEffect, useRef, useState } from "react";

import { photoUrl } from "#/lib/photo";

/** Pixel sizes: list rows on a phone, a page header, the product page. */
const SIZES = { sm: 40, md: 48, lg: 72, xl: 128 } as const;

export type PhotoSize = keyof typeof SIZES;

/**
 * product.photo, explore.photos: a Product's photo, or a Product type's,
 * as a fixed square so rows never move while it loads. The browser loads
 * it straight from the Chain's own address, lazily and with no referrer;
 * Basket never fetches it. With no address, or one that fails to load, a
 * neutral tile shows the first letter of `label` (the Category, or the
 * name). The photo is decoration beside a name the row already shows, so
 * its alt text is empty.
 */
export function ProductPhoto({
	src,
	label,
	size = "md",
	className,
}: {
	src: string | null | undefined;
	/** The Category or the item's name; its first letter fills the placeholder. */
	label: string;
	size?: PhotoSize;
	className?: string;
}) {
	const url = photoUrl(src);
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const img = useRef<HTMLImageElement>(null);
	const px = SIZES[size];

	// An image that failed before hydration fired its error event with no
	// listener: catch it from the element's state instead. A lazy image the
	// browser has not started to load yet has no currentSrc; some browsers
	// still call it complete, so it must not count as failed.
	useEffect(() => {
		const el = img.current;
		if (url && el?.complete && el.currentSrc !== "" && el.naturalWidth === 0)
			setFailedUrl(url);
	}, [url]);

	const frame = cn(
		"relative inline-grid shrink-0 place-items-center overflow-hidden rounded-md border",
		size === "xl" ? "rounded-lg" : null,
		className,
	);
	const style = { width: px, height: px };

	if (!url || failedUrl === url) {
		// The letter is drawn by CSS, so it stays out of the row's text.
		const initial = [...label.trim()][0]?.toLocaleUpperCase() ?? "";
		return (
			<span
				data-testid="photo-placeholder"
				data-initial={initial}
				aria-hidden="true"
				style={style}
				className={cn(
					frame,
					"border-dashed bg-muted bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklab,var(--border)_55%,transparent)_6px_7px)] font-heading font-bold text-muted-foreground/80 uppercase select-none after:content-[attr(data-initial)]",
					size === "sm" ? "text-base" : size === "md" ? "text-lg" : null,
					size === "lg" ? "text-2xl" : null,
					size === "xl" ? "text-5xl" : null,
				)}
			/>
		);
	}
	return (
		<span style={style} className={cn(frame, "bg-photo-matte")}>
			<img
				ref={img}
				data-testid="product-photo"
				src={url}
				alt=""
				width={px}
				height={px}
				loading="lazy"
				decoding="async"
				referrerPolicy="no-referrer"
				onError={() => setFailedUrl(url)}
				className={cn(
					// Absolute, so a portrait photo is sized by the frame, not by
					// its own aspect ratio, and object-contain fits it inside.
					"absolute inset-0 size-full object-contain",
					size === "xl" ? "p-2" : "p-0.5",
				)}
			/>
		</span>
	);
}
