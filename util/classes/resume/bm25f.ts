import { Vocabulary } from './vocabulary.ts';

export interface Document {
  id: string;
  title?: string;
  skills?: string;
  text?: string;
}

const fields = [
  { key: 'title', weight: 2, b: 0.3 },
  { key: 'skills', weight: 3, b: 0.3 },
  { key: 'text', weight: 1, b: 0.75 },
] as const;

// Normalize each field independently, combine evidence, then saturate once.
// The posting lists hold final term contributions, independent of the query.
export class BM25F {
  private readonly index = new Map<string, Map<string, number>>();

  constructor(documents: readonly Document[]) {
    for (const { key, weight, b } of fields) {
      const tokens = documents.map((doc) =>
        Vocabulary.tokenize(doc[key] || ''),
      );
      const total = tokens.reduce((sum, row) => sum + row.length, 0);
      if (!total) continue;
      const avg = total / documents.length;
      tokens.forEach((row, i) => {
        const id = documents[i].id;
        const contribution = weight / (1 - b + (b * row.length) / avg);
        for (const term of row) {
          let postings = this.index.get(term);
          if (!postings) {
            postings = new Map();
            this.index.set(term, postings);
          }
          postings.set(id, (postings.get(id) ?? 0) + contribution);
        }
      });
    }
    const k = 1.2;
    for (const postings of this.index.values()) {
      const idf = Math.log1p(
        (documents.length - postings.size + 0.5) / (postings.size + 0.5),
      );
      for (const [id, tf] of postings)
        postings.set(id, (idf * (k + 1) * tf) / (k + tf));
    }
  }

  score(query: ReadonlySet<string>) {
    const scores = new Map<string, number>();
    for (const term of query) {
      const postings = this.index.get(term);
      if (postings)
        for (const [id, value] of postings)
          scores.set(id, (scores.get(id) ?? 0) + value);
    }
    return scores;
  }
}
