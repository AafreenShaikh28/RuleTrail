// fetch stand-in that serves the built demo bundles (publishers/*/dist) under fake
// https origins, like three static hosts. `overrides` replaces specific URLs' bodies.
import { readFile } from "node:fs/promises";

export const DEMO_SOURCES = [
  { id: "brightwater-cottage-food", label: "Brightwater Cottage Food Rules", level: "state", base_url: "https://state.test/", description: "State rules" },
  { id: "alder-county-food-code", label: "Alder County Food Code", level: "county", base_url: "https://county.test/", description: "County rules" },
  { id: "fernhill-weekend-markets", label: "Fernhill Weekend Markets", level: "city", base_url: "https://city.test/", description: "City rules" },
];
const ROOTS = { "https://state.test": "state", "https://county.test": "county", "https://city.test": "city" };

export function demoFetch(overrides = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (url in overrides) {
      return new Response(typeof overrides[url] === "string" ? overrides[url] : JSON.stringify(overrides[url]),
        { status: 200, headers: { "content-type": "application/json" } });
    }
    const parsed = new URL(url);
    const folder = ROOTS[parsed.origin];
    try {
      const body = await readFile(new URL(`../../../publishers/${folder}/dist${decodeURIComponent(parsed.pathname)}`, import.meta.url), "utf-8");
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    } catch {
      return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    }
  };
  return { impl, calls };
}
