import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { cn, Label, RadioGroup, RadioGroupItem } from "@viktorbarzin/ui";
import { ModeSwitch } from "@viktorbarzin/ui/mode";

import { Page, PageTitle } from "#/components/page";
import { type Language, useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { settingsKeys } from "#/lib/query-keys";
import { getSettings, setLanguage } from "#/server/settings.functions";

function settingsQuery() {
	return queryOptions({
		queryKey: settingsKeys.detail(),
		queryFn: () => getSettings(),
	});
}

const CHOICES: ReadonlyArray<{ code: Language; name: string; sample: string }> =
	[
		{ code: "en", name: "English", sample: "semi-skimmed milk, 2 pints" },
		{ code: "bg", name: "Български", sample: "прясно мляко 3%, 1 л" },
	];

/**
 * The Shopper's settings (shopper.language): pages and Product types show
 * in English or Bulgarian; Receipt lines keep the shop's wording. The
 * colour mode (light, dark or the device's) is kept in this browser.
 */
export const Route = createFileRoute("/settings")({
	loader: async ({ context, location }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureQueryData(settingsQuery());
		return { status };
	},
	component: SettingsPage,
});

function SettingsPage() {
	const { language, setLanguage: show, t } = useLanguage();
	const queryClient = useQueryClient();
	const settings = useQuery(settingsQuery());
	const save = useMutation({
		mutationFn: (next: Language) => setLanguage({ data: { language: next } }),
		onSuccess: (saved) => {
			queryClient.setQueryData(settingsKeys.detail(), saved);
			show(saved.language);
		},
	});
	const current = save.variables ?? settings.data?.language ?? language;

	return (
		<Page>
			<PageTitle title={t("settings.title")} />
			<fieldset data-testid="language-setting" className="flex flex-col gap-3">
				<legend className="mb-1 font-heading text-lg font-bold uppercase">
					{t("settings.language")}
				</legend>
				<p className="text-sm text-muted-foreground">
					{t("settings.languageLead")}
				</p>
				<RadioGroup
					aria-label={t("settings.language")}
					value={current}
					disabled={save.isPending}
					onValueChange={(next) => {
						const choice = CHOICES.find((c) => c.code === next);
						if (choice) save.mutate(choice.code);
					}}
					className="gap-2 sm:grid-cols-2"
				>
					{CHOICES.map((c) => (
						<Label
							key={c.code}
							htmlFor={`language-${c.code}`}
							lang={c.code}
							className={cn(
								"cursor-pointer items-start gap-3 rounded-lg border-2 bg-card px-4 py-3 text-base leading-normal font-normal transition-colors",
								current === c.code
									? "border-foreground"
									: "border-transparent hover:border-foreground/30",
							)}
						>
							<RadioGroupItem
								id={`language-${c.code}`}
								value={c.code}
								className="mt-1"
							/>
							<span className="flex flex-col">
								<span className="font-semibold">{c.name}</span>
								<span className="text-xs text-muted-foreground">
									{c.sample}
								</span>
							</span>
						</Label>
					))}
				</RadioGroup>
				{save.isSuccess ? (
					<output className="text-sm text-muted-foreground">
						{t("settings.saved")}
					</output>
				) : null}
			</fieldset>
			<section className="flex items-center justify-between gap-3">
				<div className="flex flex-col">
					<h2 className="font-heading text-lg font-bold uppercase">
						{t("settings.appearance")}
					</h2>
					<p className="text-sm text-muted-foreground">
						{t("settings.colourMode")}
					</p>
				</div>
				<ModeSwitch
					label={t("settings.colourMode")}
					labels={{
						light: t("settings.modeLight"),
						dark: t("settings.modeDark"),
						system: t("settings.modeDevice"),
					}}
				/>
			</section>
		</Page>
	);
}
