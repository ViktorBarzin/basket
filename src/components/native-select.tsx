import { Input } from "@viktorbarzin/ui";
import type { ComponentProps, ReactElement } from "react";

/**
 * A native <select> in the look of the library's Input. @viktorbarzin/ui
 * 0.1.1 has no NativeSelect (a gap to close in app-stack); Basket keeps
 * native selects for the phone's own picker, form posts and e2e's
 * selectOption. The library Input is Base UI's Field.Control, which renders
 * the element its `render` prop names, so the select takes the Input's
 * classes and focus ring with no style of Basket's own. The library types
 * Input with input props only, hence the cast. Replace this with the
 * library's NativeSelect when it ships.
 */
const Control = Input as unknown as (
	props: ComponentProps<"select"> & { render: ReactElement },
) => ReactElement;

export function NativeSelect(props: ComponentProps<"select">) {
	return <Control render={<select />} {...props} />;
}
