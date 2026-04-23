import type { APIRoute } from "astro";
import { renderDefaultOg } from "../../lib/og";

export const prerender = true;

export const GET: APIRoute = async () => {
  const png = await renderDefaultOg();
  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
};
