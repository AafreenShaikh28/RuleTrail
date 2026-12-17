// Shape checks for publisher files fetched from other origins. Fetched JSON is
// untrusted: anything unexpected is rejected with a reason, never repaired.

export const SECTION_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const HASH = /^[0-9a-f]{64}$/;
const PUBLISHER_ID = /^[a-z0-9][a-z0-9-]{1,62}$/;

export class InvalidPublisherData extends Error {
  constructor(file, reason) {
    super(`${file} is invalid: ${reason}`);
    this.name = "InvalidPublisherData";
  }
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v, max = 2000) => typeof v === "string" && v.length <= max;

export function validatePublisher(data, expectedId) {
  const f = "publisher.json";
  if (!isObject(data) || data.format !== "ruletrail-bundle/1") throw new InvalidPublisherData(f, "not a ruletrail-bundle/1 file");
  if (!isObject(data.publisher) || !PUBLISHER_ID.test(data.publisher.id || "")) throw new InvalidPublisherData(f, "missing publisher.id");
  if (data.publisher.id !== expectedId) throw new InvalidPublisherData(f, `publisher id "${data.publisher.id}" does not match the directory entry "${expectedId}"`);
  if (!isObject(data.document) || !str(data.document.title, 300) || !str(data.document.version, 50) || !str(data.document.effective_date, 10)) {
    throw new InvalidPublisherData(f, "document title, version or effective_date missing");
  }
  if (!isObject(data.terms) || !str(data.terms.license, 200)) throw new InvalidPublisherData(f, "terms.license missing");
  return data;
}

export function validateTree(data, { maxDepth = 12, maxNodes = 2000 } = {}) {
  const f = "tree.json";
  if (!isObject(data) || data.format !== "ruletrail-tree/1" || !Array.isArray(data.nodes)) throw new InvalidPublisherData(f, "not a ruletrail-tree/1 file");
  const ids = new Set();
  const walk = (nodes, depth) => {
    if (depth > maxDepth) throw new InvalidPublisherData(f, `tree deeper than ${maxDepth} levels`);
    for (const node of nodes) {
      if (!isObject(node) || !SECTION_ID.test(node.id || "")) throw new InvalidPublisherData(f, "a node has an invalid id");
      if (ids.has(node.id)) throw new InvalidPublisherData(f, `duplicate section id ${node.id}`);
      ids.add(node.id);
      if (ids.size > maxNodes) throw new InvalidPublisherData(f, `more than ${maxNodes} sections`);
      if (!HASH.test(node.hash || "")) throw new InvalidPublisherData(f, `node ${node.id} has no valid hash`);
      if (!str(node.title, 300) || !str(node.summary, 600)) throw new InvalidPublisherData(f, `node ${node.id} title or summary invalid`);
      if (node.pages !== null && !(Array.isArray(node.pages) && node.pages.length === 2 && node.pages.every(Number.isInteger) && node.pages[0] <= node.pages[1])) {
        throw new InvalidPublisherData(f, `node ${node.id} has an invalid page range`);
      }
      if (!Array.isArray(node.children)) throw new InvalidPublisherData(f, `node ${node.id} children missing`);
      walk(node.children, depth + 1);
    }
  };
  walk(data.nodes, 1);
  return data;
}

export function validateSection(data, expectedId) {
  const f = `sections/${expectedId}.json`;
  if (!isObject(data) || data.id !== expectedId) throw new InvalidPublisherData(f, "id does not match the requested section");
  if (!str(data.text, 200_000)) throw new InvalidPublisherData(f, "text missing or too long");
  if (!HASH.test(data.hash || "")) throw new InvalidPublisherData(f, "hash missing");
  return data;
}

export function validateRefs(data) {
  const f = "refs.json";
  if (!isObject(data) || data.format !== "ruletrail-refs/1" || !Array.isArray(data.refs)) throw new InvalidPublisherData(f, "not a ruletrail-refs/1 file");
  for (const ref of data.refs) {
    if (!isObject(ref) || !/^r\d+$/.test(ref.id || "") || !SECTION_ID.test(ref.from || "") || !SECTION_ID.test(ref.target_section || "")) {
      throw new InvalidPublisherData(f, "a reference is malformed");
    }
  }
  return data;
}

export function validateAuthority(data) {
  const f = "authority.json";
  if (!isObject(data) || data.format !== "ruletrail-authority/1" || !Array.isArray(data.relations)) throw new InvalidPublisherData(f, "not a ruletrail-authority/1 file");
  for (const r of data.relations) {
    if (!isObject(r) || !["overrides", "defers_to"].includes(r.type) || !PUBLISHER_ID.test(r.target_publisher || "")) {
      throw new InvalidPublisherData(f, "a relation is malformed");
    }
  }
  return data;
}
