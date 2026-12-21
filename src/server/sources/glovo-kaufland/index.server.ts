/**
 * `glovo-kaufland`: Kaufland's Online prices from its Sofia store on Glovo
 * (collect.bg-online-shops). The shared reader is src/server/sources/glovo/.
 */
import { createGlovoAdapter } from "../glovo/adapter.server";

export const glovoKaufland = createGlovoAdapter({
	slug: "glovo-kaufland",
	storeSlug: "kaufland-sof",
});
