/**
 * The published index with what the search page adds to it, as a static file.
 * The search box of every page reads it on first focus.
 */
import type { APIRoute } from "astro";
import { getSearchFiles } from "../lib/data";

export const prerender = true;

export const GET: APIRoute = () => {
  return new Response(JSON.stringify(getSearchFiles().index), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
