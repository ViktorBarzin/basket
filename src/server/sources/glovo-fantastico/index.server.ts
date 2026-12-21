/**
 * `glovo-fantastico`: Fantastico's Online prices from its Sofia store on Glovo
 * (collect.bg-online-shops). The shared reader is src/server/sources/glovo/.
 */
import { createGlovoAdapter } from "../glovo/adapter.server";

export const glovoFantastico = createGlovoAdapter({
	slug: "glovo-fantastico",
	storeSlug: "fantastico-sof",
});
