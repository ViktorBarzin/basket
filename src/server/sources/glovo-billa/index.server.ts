/**
 * `glovo-billa`: Billa's Online prices from its Sofia store on Glovo
 * (collect.bg-online-shops). The shared reader is src/server/sources/glovo/.
 */
import { createGlovoAdapter } from "../glovo/adapter.server";

export const glovoBilla = createGlovoAdapter({
	slug: "glovo-billa",
	storeSlug: "billa-sof1",
});
