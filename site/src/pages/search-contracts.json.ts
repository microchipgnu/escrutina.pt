/** Recent, listed and cited contracts, as a static file. Only the search page reads it. */
import type { APIRoute } from "astro";
import { getSearchFiles } from "../lib/data";

export const prerender = true;

export const GET: APIRoute = () => {
  return new Response(JSON.stringify(getSearchFiles().contracts), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
