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
	"nav.explore": "Explore",
	"nav.categories": "Categories",
	"explore.title": "Explore",
	"explore.lead":
		"Which Chain is cheapest, Category by Category, and every Price behind it.",
	"explore.tab.index": "Price index",
	"explore.tab.prices": "Prices",
	"explore.tab.groups": "Groups",
	"explore.tab.pivot": "Pivot",
	"explore.copyLink": "Copy link",
	"explore.copied": "Link copied",
	"explore.export": "Export CSV",
	"explore.agent": "Use from an agent",
	"explore.agentLead":
		"An agent with a token gets the same rows with either call.",
	"explore.loading": "Loading...",
	"explore.error": "This view could not load.",
	"explore.ignored":
		"Some parts of this link were not understood and were left out: {keys}.",
	"explore.both": "Both",
	"explore.bothIndex":
		"The Price index compares Chains in one Country at a time.",
	"explore.myCards": "My cards",
	"explore.myCardsHelp": "Use Card prices of the Loyalty cards you hold.",
	"explore.noCards": "You hold no Loyalty cards yet.",
	"explore.asOf": "as of {day}",
	"explore.cheapest": "cheapest",
	"explore.covers": "covers {n} of {m}",
	"explore.coverage": "{n} of {m}",
	"explore.card": "card",
	"explore.tooFew": "too few shared items to rank",
	"explore.indexLead":
		"Each cell is what the Chain charges for the same set of Product types in that Category. Lower is cheaper.",
	"explore.indexEmpty": "No Price index for this Country yet.",
	"explore.filters": "Filters",
	"explore.clearAll": "Clear all",
	"explore.filter.countries": "Country",
	"explore.filter.chains": "Chains",
	"explore.filter.stores": "Stores",
	"explore.filter.categories": "Categories",
	"explore.filter.types": "Product types",
	"explore.filter.brands": "Brands",
	"explore.filter.kinds": "Kinds",
	"explore.filter.sources": "Sources",
	"explore.filter.sourceKinds": "Source kinds",
	"explore.filter.q": "Search text",
	"explore.filter.when": "Dates",
	"explore.filter.stale": "Stale Prices",
	"explore.when.current": "Current",
	"explore.when.range": "Date range",
	"explore.when.from": "From",
	"explore.when.to": "To",
	"explore.stale.include": "Show",
	"explore.stale.exclude": "Hide",
	"explore.stale.only": "Only",
	"explore.brandAdd": "Add a brand",
	"explore.textPlaceholder": "Product, brand or type name",
	"explore.any": "Any",
	"explore.empty": "No prices match.",
	"explore.emptiedBy": "The {filter} filter removed the last rows.",
	"explore.clearFilter": "Clear {filter}",
	"explore.groupBy": "Group by",
	"explore.groupMax": "Up to 3 fields.",
	"explore.pivotRows": "Rows",
	"explore.pivotCols": "Columns",
	"explore.pivotValue": "Value",
	"explore.mixedUnits": "mixed units",
	"explore.value.min": "Lowest unit price",
	"explore.value.median": "Median unit price",
	"explore.value.max": "Highest unit price",
	"explore.value.count": "Number of Prices",
	"explore.rows": "{n} rows",
	"explore.firstPage": "First page",
	"explore.nextPage": "Next page",
	"explore.countryFirst":
		"Prices are never added up across Countries, so Country comes first.",
	"explore.col.product": "Product",
	"explore.col.chain": "Chain",
	"explore.col.store": "Store",
	"explore.col.type": "Product type",
	"explore.col.category": "Category",
	"explore.col.kind": "Kind",
	"explore.col.price": "Price",
	"explore.col.unitPrice": "Unit price",
	"explore.col.source": "Source",
	"explore.col.seen": "Seen",
	"explore.col.count": "Prices",
	"explore.col.min": "Min",
	"explore.col.median": "Median",
	"explore.col.max": "Max",
	"explore.allChains": "Chain-wide",
	"explore.field.country": "Country",
	"explore.field.brand": "Brand",
	"explore.field.sourceKind": "Source kind",
	"explore.field.unit": "Per",
	"explore.kind.shelf": "Shelf",
	"explore.kind.promo": "Promo",
	"explore.kind.card": "Card",
	"explore.sourceKind.in_store": "In store",
	"explore.sourceKind.online": "Online",
	"explore.sourceKind.leaflet": "Leaflet",
	"explore.sourceKind.receipt": "Receipt",
	"explore.history": "Price history, last 90 days",
	"explore.historyLead":
		"Each Chain's lowest unit price in the size band, per day. Dashed: only stale Prices that day.",
	"explore.historyNone": "No price history yet.",
	"explore.historyTable": "Show as a table",
	"explore.seeInExplore": "Compare in Explore",
	"type.category": "Category",
	"type.changeCategory": "change",
	"search.products": "Products",
	"search.types": "Product types",
	"search.catalogNone": "Nothing matches.",
	"categories.title": "Categories",
	"categories.lead":
		"Every Product type sits in one Category. The Price index compares Chains per Category. Moving a type changes it for every Shopper.",
	"categories.moveTo": "Move to",
	"categories.moved": "Moved",
	"categories.empty": "No Product types.",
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
	"nav.explore": "Сравнение",
	"nav.categories": "Категории",
	"explore.title": "Сравнение",
	"explore.lead":
		"Коя верига е най-евтина във всяка категория и всички цени зад това.",
	"explore.tab.index": "Ценови индекс",
	"explore.tab.prices": "Цени",
	"explore.tab.groups": "Групи",
	"explore.tab.pivot": "Таблица",
	"explore.copyLink": "Копирай връзката",
	"explore.copied": "Връзката е копирана",
	"explore.export": "Експорт в CSV",
	"explore.agent": "Ползвай от агент",
	"explore.agentLead":
		"Агент с токен получава същите редове с всяко от двете извиквания.",
	"explore.loading": "Зареждане...",
	"explore.error": "Изгледът не се зареди.",
	"explore.ignored":
		"Части от връзката не бяха разбрани и са пропуснати: {keys}.",
	"explore.both": "И двете",
	"explore.bothIndex": "Ценовият индекс сравнява вериги в една държава.",
	"explore.myCards": "Моите карти",
	"explore.myCardsHelp": "Използвай цените с картите за лоялност, които имате.",
	"explore.noCards": "Още нямате карти за лоялност.",
	"explore.asOf": "към {day}",
	"explore.cheapest": "най-евтино",
	"explore.covers": "има {n} от {m}",
	"explore.coverage": "{n} от {m}",
	"explore.card": "карта",
	"explore.tooFew": "твърде малко общи продукти за класиране",
	"explore.indexLead":
		"Всяка клетка е колко взима веригата за един и същ набор видове продукти в категорията. По-малко е по-евтино.",
	"explore.indexEmpty": "Още няма ценови индекс за тази държава.",
	"explore.filters": "Филтри",
	"explore.clearAll": "Изчисти всички",
	"explore.filter.countries": "Държава",
	"explore.filter.chains": "Вериги",
	"explore.filter.stores": "Магазини",
	"explore.filter.categories": "Категории",
	"explore.filter.types": "Видове продукти",
	"explore.filter.brands": "Марки",
	"explore.filter.kinds": "Вид цена",
	"explore.filter.sources": "Източници",
	"explore.filter.sourceKinds": "Вид източник",
	"explore.filter.q": "Текст",
	"explore.filter.when": "Дати",
	"explore.filter.stale": "Остарели цени",
	"explore.when.current": "Текущи",
	"explore.when.range": "Период",
	"explore.when.from": "От",
	"explore.when.to": "До",
	"explore.stale.include": "Покажи",
	"explore.stale.exclude": "Скрий",
	"explore.stale.only": "Само те",
	"explore.brandAdd": "Добави марка",
	"explore.textPlaceholder": "Продукт, марка или вид",
	"explore.any": "Всички",
	"explore.empty": "Няма такива цени.",
	"explore.emptiedBy": "Филтърът {filter} премахна последните редове.",
	"explore.clearFilter": "Изчисти {filter}",
	"explore.groupBy": "Групирай по",
	"explore.groupMax": "До 3 полета.",
	"explore.pivotRows": "Редове",
	"explore.pivotCols": "Колони",
	"explore.pivotValue": "Стойност",
	"explore.mixedUnits": "различни мерки",
	"explore.value.min": "Най-ниска цена за единица",
	"explore.value.median": "Медианна цена за единица",
	"explore.value.max": "Най-висока цена за единица",
	"explore.value.count": "Брой цени",
	"explore.rows": "{n} реда",
	"explore.firstPage": "Първа страница",
	"explore.nextPage": "Следваща страница",
	"explore.countryFirst":
		"Цените от различни държави не се събират, затова държавата е първа.",
	"explore.col.product": "Продукт",
	"explore.col.chain": "Верига",
	"explore.col.store": "Магазин",
	"explore.col.type": "Вид продукт",
	"explore.col.category": "Категория",
	"explore.col.kind": "Вид",
	"explore.col.price": "Цена",
	"explore.col.unitPrice": "Цена за единица",
	"explore.col.source": "Източник",
	"explore.col.seen": "Видяна",
	"explore.col.count": "Цени",
	"explore.col.min": "Мин.",
	"explore.col.median": "Медиана",
	"explore.col.max": "Макс.",
	"explore.allChains": "За цялата верига",
	"explore.field.country": "Държава",
	"explore.field.brand": "Марка",
	"explore.field.sourceKind": "Вид източник",
	"explore.field.unit": "За",
	"explore.kind.shelf": "Рафт",
	"explore.kind.promo": "Промо",
	"explore.kind.card": "С карта",
	"explore.sourceKind.in_store": "В магазина",
	"explore.sourceKind.online": "Онлайн",
	"explore.sourceKind.leaflet": "Брошура",
	"explore.sourceKind.receipt": "Касова бележка",
	"explore.history": "История на цените, последните 90 дни",
	"explore.historyLead":
		"Най-ниската цена за единица в размера, за всяка верига и ден. Пунктир: само остарели цени този ден.",
	"explore.historyNone": "Още няма история на цените.",
	"explore.historyTable": "Покажи като таблица",
	"explore.seeInExplore": "Сравни",
	"type.category": "Категория",
	"type.changeCategory": "промени",
	"search.products": "Продукти",
	"search.types": "Видове продукти",
	"search.catalogNone": "Няма съвпадения.",
	"categories.title": "Категории",
	"categories.lead":
		"Всеки вид продукт е в една категория. Ценовият индекс сравнява веригите по категории. Преместването важи за всички купувачи.",
	"categories.moveTo": "Премести в",
	"categories.moved": "Преместен",
	"categories.empty": "Няма видове продукти.",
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
