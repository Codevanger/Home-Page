import { test } from 'node:test';
import assert from 'node:assert/strict';
import raw from '../resume-source/resume.json' with { type: 'json' };
import {
  ResumeDataParser,
  ResumeBuilder,
} from '../util/classes/resume/data.ts';
import { ResumeMatcher } from '../util/classes/resume/matcher.ts';
import { Vocabulary } from '../util/classes/resume/vocabulary.ts';
import { BM25F } from '../util/classes/resume/bm25f.ts';

test('normalizes multiword and punctuated skills without inventing JavaScript or Java', () => {
  const text =
    'Front-end Full Stack бэк-энд React.js Node.js Nest.js NextJS .NET C++ C# CI/CD K8s WASM';
  const tokens = Vocabulary.tokenize(text);
  assert.deepEqual(tokens, [
    'frontend',
    'fullstack',
    'backend',
    'react',
    'node.js',
    'nestjs',
    'next.js',
    '.net',
    'c++',
    'c#',
    'ci/cd',
    'kubernetes',
    'webassembly',
  ]);
  assert.deepEqual(
    Vocabulary.requirements(new Set(Vocabulary.tokenize('Next.js'))).skills,
    ['Next.js'],
  );
});

test('BM25F rewards a skill more than a passing mention', () => {
  const index = new BM25F([
    { id: 'a', skills: 'Rust', text: 'systems' },
    { id: 'b', skills: 'TypeScript', text: 'Rust' },
  ]);
  const scores = index.score(new Set(['rust']));
  assert.ok(scores.get('a') > scores.get('b'));
  assert.equal(index.score(new Set(['none'])).size, 0);
});

test('selects bilingual experience, facts and projects, even at the last PDF compression level', () => {
  const data = ResumeDataParser.parse(raw);
  const original = structuredClone(data);
  const matcher = new ResumeMatcher();
  const options = {
    maxJobs: 1,
    maxFactsPerJob: 1,
    maxProjects: 1,
    maxSkills: 2,
    includePublications: false,
  };
  for (const locale of ['ru', 'en']) {
    const result = matcher.tailor(data, 'Rust WASM IndexedDB', locale, options);
    const built = ResumeBuilder.build(result, locale);
    assert.equal(result.employment[0].id, 'big3');
    assert.match(built.work[0].highlights[0], /rust/i);
    assert.deepEqual(
      built.skills.flatMap((g) => g.keywords),
      ['Rust', 'WebAssembly'],
    );
    assert.ok(built.projects[0].keywords.includes('Rust'));
    assert.equal(built.publications.length, 0);
  }
  assert.equal(
    matcher.tailor(data, 'NestJS Next.js PostgreSQL', 'en', options)
      .employment[0].id,
    'vs',
  );
  assert.equal(
    matcher.tailor(data, 'C# .NET', 'en', options).employment[0].id,
    'etai',
  );
  assert.equal(
    matcher.tailor(data, '', 'en', { maxJobs: 0 }).employment.length,
    0,
  );
  assert.deepEqual(matcher.tailor(data, '', 'en'), data);
  assert.deepEqual(data, original);
});

test('match percentage includes evidence in facts and lists missing skills', () => {
  const data = ResumeDataParser.parse(raw);
  const matcher = new ResumeMatcher();
  const result = matcher.analyze(data, 'WASM, wasm, IndexedDB and C++');
  assert.deepEqual(result.matched, ['WebAssembly', 'IndexedDB']);
  assert.deepEqual(result.missing, ['C++']);
  assert.equal(result.score, 67);
  assert.equal(matcher.analyze(data, 'and the для вакансии').recognized, false);
});
