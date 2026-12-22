/**
 * The Shopper's language, English or Bulgarian. The choice lives in a
 * cookie (server/language.functions.ts), so the server renders the page in
 * it; GLOSSARY.md gives the English words. Client-safe: no server imports.
 */
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useMemo,
	useState,
} from "react";

export type Language = "en" | "bg";
export const LANGUAGE_COOKIE = "basket-lang";

export function parseLanguage(value: string | null | undefined): Language {
	return value === "bg" ? "bg" : "en";
}

const en = {
	"nav.types": "Product types",
	"nav.sources": "Sources",
	"nav.language": "Language",
	"nav.signOut": "Sign out",
	"nav.admin": "Admin",
	"nav.agents": "Agents",
	"agents.title": "Agents",
	"agents.lead":
		"Link an AI agent to your account. It reads what you can read, and changes nothing.",
	"agents.makeCode": "Make a link code",
	"agents.codeHelp":
		"Give this code to the agent. It works once, for 10 minutes.",
	"agents.linked": "Linked agents",
	"agents.none": "No agents linked yet.",
	"agents.linkedOn": "Linked",
	"agents.lastUsed": "Last used",
	"agents.unlink": "Unlink",
	"agents.guide": "Guide for agents",
	"country.GB": "UK",
	"country.BG": "Bulgaria",
	"country.label": "Country",
	"search.label": "Search Product types",
	"search.loading": "Loading...",
	"search.error": "Could not load Product types.",
	"search.none": "No Product types match.",
	"home.lead": "Find a Product type to compare its Prices.",
	"home.sources": "See where Prices come from",
	"types.title": "Product types",
	"type.band": "Size band",
	"type.ranked": "Ranked by unit price",
	"type.none": "No fresh Prices for this Product type yet.",
	"type.notFound": "This Product type does not exist.",
	"type.outside": "Outside the size band",
	"type.outsideLead":
		"Fresh Prices for Products outside the band or with no size. Not ranked.",
	"type.stale": "Stale",
	"type.staleLead":
		"Their source has had no good run within its limit. Not ranked.",
	"type.more": "More at",
	"type.store": "Store",
	"type.allStores": "All Stores",
	"type.cheapest": "Cheapest",
	"price.shelf": "Shelf price",
	"price.promo": "Promo price",
	"price.card": "Card price",
	"price.cardNamed": "{card} price",
	"price.pack": "Pack",
	"price.seen": "Seen",
	"price.source": "Source",
	"price.until": "until",
	"label.online": "online",
	"label.stale": "stale",
	"label.mayNeedCard": "may need a card",
	"product.code": "Code",
	"product.brand": "Brand",
	"product.size": "Size",
	"product.noSize": "No size",
	"product.type": "Product type",
	"product.noType": "No Product type yet",
	"product.history": "Price history",
	"product.noHistory": "No Prices yet.",
	"product.notFound": "This Product does not exist.",
	"product.open": "open",
	"product.byShopper": "set by a Shopper",
	"sources.title": "Sources",
	"sources.lead":
		"Where Prices come from, and whether each source still works.",
	"sources.all": "All",
	"sources.lastGood": "Last good run",
	"sources.lastOutcome": "Last run",
	"sources.never": "never",
	"sources.governmentFile": "Government price file",
	"sources.receipts": "Receipts",
	"status.ok": "ok",
	"status.stale": "stale",
	"status.blocked": "blocked",
	"status.failing": "failing",
	"status.stopped": "stopped",
	"status.no_route": "no route",
	"error.load": "Could not load this page.",
} as const;

export type MessageKey = keyof typeof en;

const bg: Record<MessageKey, string> = {
	"nav.types": "Видове продукти",
	"nav.sources": "Източници",
	"nav.language": "Език",
	"nav.signOut": "Изход",
	"nav.admin": "Админ",
	"nav.agents": "Агенти",
	"agents.title": "Агенти",
	"agents.lead":
		"Свържете AI агент с профила си. Той чете това, което виждате вие, и не променя нищо.",
	"agents.makeCode": "Нов код за свързване",
	"agents.codeHelp": "Дайте кода на агента. Важи веднъж, 10 минути.",
	"agents.linked": "Свързани агенти",
	"agents.none": "Още няма свързани агенти.",
	"agents.linkedOn": "Свързан",
	"agents.lastUsed": "Последно ползван",
	"agents.unlink": "Премахни",
	"agents.guide": "Ръководство за агенти",
	"country.GB": "Великобритания",
	"country.BG": "България",
	"country.label": "Държава",
	"search.label": "Търсене на вид продукт",
	"search.loading": "Зареждане...",
	"search.error": "Видовете продукти не се заредиха.",
	"search.none": "Няма такъв вид продукт.",
	"home.lead": "Намерете вид продукт и сравнете цените му.",
	"home.sources": "Откъде идват цените",
	"types.title": "Видове продукти",
	"type.band": "Размер",
	"type.ranked": "По цена за единица",
	"type.none": "Още няма свежи цени за този вид продукт.",
	"type.notFound": "Този вид продукт не съществува.",
	"type.outside": "Извън размера",
	"type.outsideLead":
		"Свежи цени на продукти извън размера или без размер. Не се класират.",
	"type.stale": "Остарели",
	"type.staleLead":
		"Източникът им няма успешно четене в срока. Не се класират.",
	"type.more": "Още в",
	"type.store": "Магазин",
	"type.allStores": "Всички магазини",
	"type.cheapest": "Най-евтино",
	"price.shelf": "Цена на рафта",
	"price.promo": "Промо цена",
	"price.card": "Цена с карта",
	"price.cardNamed": "Цена с {card}",
	"price.pack": "Опаковка",
	"price.seen": "Видяна",
	"price.source": "Източник",
	"price.until": "до",
	"label.online": "онлайн",
	"label.stale": "остаряла",
	"label.mayNeedCard": "може да иска карта",
	"product.code": "Код",
	"product.brand": "Марка",
	"product.size": "Размер",
	"product.noSize": "Без размер",
	"product.type": "Вид продукт",
	"product.noType": "Още без вид продукт",
	"product.history": "История на цената",
	"product.noHistory": "Още няма цени.",
	"product.notFound": "Този продукт не съществува.",
	"product.open": "текуща",
	"product.byShopper": "избран от купувач",
	"sources.title": "Източници",
	"sources.lead": "Откъде идват цените и дали всеки източник още работи.",
	"sources.all": "Всички",
	"sources.lastGood": "Последно успешно",
	"sources.lastOutcome": "Последно четене",
	"sources.never": "никога",
	"sources.governmentFile": "Държавен ценови файл",
	"sources.receipts": "Касови бележки",
	"status.ok": "работи",
	"status.stale": "остарял",
	"status.blocked": "блокиран",
	"status.failing": "с грешки",
	"status.stopped": "спрян",
	"status.no_route": "без достъп",
	"error.load": "Страницата не се зареди.",
};

const messages: Record<Language, Record<MessageKey, string>> = { en, bg };

export type Translate = (
	key: MessageKey,
	vars?: Record<string, string>,
) => string;

export function translator(language: Language): Translate {
	return (key, vars) => {
		const text = messages[language][key];
		return vars
			? text.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? "")
			: text;
	};
}

interface LanguageState {
	language: Language;
	t: Translate;
	setLanguage: (language: Language) => void;
}

const LanguageContext = createContext<LanguageState>({
	language: "en",
	t: translator("en"),
	setLanguage: () => {},
});

export function LanguageProvider({
	initial,
	save,
	children,
}: {
	initial: Language;
	/** Keeps the choice for the next page load (a cookie, server-side). */
	save: (language: Language) => Promise<unknown>;
	children: ReactNode;
}) {
	const [language, setState] = useState<Language>(initial);
	const setLanguage = useCallback(
		(next: Language) => {
			document.documentElement.lang = next;
			setState(next);
			void save(next);
		},
		[save],
	);
	const value = useMemo(
		() => ({ language, t: translator(language), setLanguage }),
		[language, setLanguage],
	);
	return (
		<LanguageContext.Provider value={value}>
			{children}
		</LanguageContext.Provider>
	);
}

export function useLanguage(): LanguageState {
	return useContext(LanguageContext);
}

/** A Product type's name in the Shopper's language. */
export function typeName(
	type: { nameEn: string; nameBg: string },
	language: Language,
): string {
	return language === "bg" ? type.nameBg : type.nameEn;
}
