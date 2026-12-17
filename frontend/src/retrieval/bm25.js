// A plain BM25 keyword index: the baseline RuleTrail is compared with (battle mode and
// the evaluation). Unlike RuleTrail, it needs every section of every source up front.
// Okapi BM25 with k1 = 1.2 and b = 0.75; title words count twice.

const STOPWORDS = new Set(("a an and are as at be by can do does for from has have how i if in is it its may my of on or " +
  "that the their there this to under what when where which who will with without you your must shall any each").split(" "));

export function tokenize(text) {
  return (String(text).toLowerCase().normalize("NFKD").match(/[a-z0-9]+/g) || [])
    .filter((t) => !STOPWORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us") && !t.endsWith("is") ? t.slice(0, -1) : t)); // crude plural folding
}

export class Bm25Index {
  constructor(documents, { k1 = 1.2, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.docs = documents.map((doc) => {
      const terms = [...tokenize(doc.title), ...tokenize(doc.title), ...tokenize(doc.text)];
      const tf = new Map();
      for (const t of terms) tf.set(t, (tf.get(t) || 0) + 1);
      return { doc, tf, length: terms.length };
    });
    this.avgLength = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
    this.df = new Map();
    for (const d of this.docs) for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
  }

  idf(term) {
    const n = this.docs.length, df = this.df.get(term) || 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  // Ranked documents with score > 0, best first; ties keep corpus order.
  search(query, { limit = 5 } = {}) {
    const terms = [...new Set(tokenize(query))];
    return this.docs
      .map((d, order) => {
        let score = 0;
        for (const t of terms) {
          const f = d.tf.get(t) || 0;
          if (f) score += this.idf(t) * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * d.length / this.avgLength));
        }
        return { ...d.doc, score, order };
      })
      .filter((r) => r.score > 0)
      .sort((x, y) => y.score - x.score || x.order - y.order)
      .slice(0, limit)
      .map(({ order, ...rest }) => rest);
  }
}
