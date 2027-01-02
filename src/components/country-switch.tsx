import { Link } from "@tanstack/react-router";
import { ToggleGroup, ToggleGroupItem } from "@viktorbarzin/ui";

import type { CountryCode } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";

const COUNTRIES: readonly CountryCode[] = ["GB", "BG"];

/**
 * The Country of a page kept in its URL (?country=): the library's
 * ToggleGroup whose items are links, so a pick works before hydration and
 * the pressed item follows the URL.
 */
export function CountrySwitch({
	to,
	country,
}: {
	to: "/due" | "/split" | "/stores";
	country: CountryCode;
}) {
	const { t } = useLanguage();
	return (
		<ToggleGroup
			aria-label={t("country.label")}
			data-testid="country-switch"
			variant="outline"
			size="sm"
			value={[country]}
		>
			{COUNTRIES.map((code) => (
				<ToggleGroupItem
					key={code}
					value={code}
					data-country={code}
					nativeButton={false}
					render={<Link to={to} search={{ country: code }} />}
				>
					{t(`country.${code}`)}
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}
