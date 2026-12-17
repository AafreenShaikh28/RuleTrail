// Reads this site's own public rulebook files. Used by the page and by the bridge.
const BASE = new URL("./", import.meta.url);
async function getJson(name) {
  const response = await fetch(new URL(name, BASE), { credentials: "omit" });
  if (!response.ok) throw new Error(`${name} answered HTTP ${response.status}`);
  return response.json();
}
export async function getOutline() {
  const tree = await getJson("tree.json");
  const flat = [];
  const walk = (nodes, depth) => nodes.forEach((n) => { flat.push({ id: n.id, title: n.title, summary: n.summary, depth }); walk(n.children || [], depth + 1); });
  walk(tree.nodes, 0);
  return { title: tree.title, sections: flat };
}
export async function readSection(id) {
  const sections = await getJson("sections.json");
  if (!Object.hasOwn(sections, id)) return { ok: false, reason: `No section with id ${id}. Use ids from website_get_outline.` };
  return { ok: true, id, text: sections[id] };
}
