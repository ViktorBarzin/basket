import { cn, ToggleGroup, ToggleGroupItem } from "@viktorbarzin/ui";
import type { ComponentProps, ReactNode } from "react";

type ItemProps = Omit<
	ComponentProps<typeof ToggleGroupItem>,
	"value" | "children" | "disabled"
>;

/**
 * One of a few choices, always one pressed: the library's ToggleGroup with
 * a single value. Pressing the pressed item again keeps it.
 */
export function Segmented<T extends string>({
	label,
	value,
	options,
	onChange,
	testId,
	size = "sm",
	className,
}: {
	label: string;
	value: T;
	options: ReadonlyArray<{
		value: T;
		label: ReactNode;
		disabled?: boolean;
		/** Per-item attributes, such as a data attribute or `lang`. */
		props?: ItemProps;
	}>;
	onChange: (value: T) => void;
	testId?: string;
	size?: ComponentProps<typeof ToggleGroup>["size"];
	className?: string;
}) {
	return (
		<ToggleGroup
			aria-label={label}
			data-testid={testId}
			variant="outline"
			size={size}
			value={[value]}
			onValueChange={(next) => {
				const picked = options.find((o) => o.value === next[0]);
				if (picked) onChange(picked.value);
			}}
			className={cn("flex-wrap", className)}
		>
			{options.map((o) => (
				<ToggleGroupItem
					key={o.value}
					value={o.value}
					disabled={o.disabled}
					{...o.props}
				>
					{o.label}
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}
