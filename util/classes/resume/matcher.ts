import { BM25F } from './bm25f.ts';
import type {
  BilingualText,
  InternalResumeData,
  Locale,
} from '../../interfaces/resume.ts';
import { Vocabulary } from './vocabulary.ts';

export interface ResumeMatchResult {
  score: number;
  matched: string[];
  missing: string[];
  roles: string[];
  matchedRoles: string[];
  recognized: boolean;
}

export interface TailorOptions {
  maxJobs?: number;
  maxFactsPerJob?: number;
  maxProjects?: number;
  maxSkills?: number;
  includePublications?: boolean;
}

function both(text: BilingualText) {
  return [...new Set([text.en, text.ru])].filter(Boolean).join(' ');
}

function buildIndex(data: InternalResumeData) {
  // Ranking should work across languages independently of the PDF locale.
  const byId = new Map(data.facts.map((f) => [f.id, both(f.text)]));
  const jobs = data.employment.map((job) => ({
    id: job.id,
    title: [
      both(job.position),
      ...(job.rolePeriods ?? []).map((r) => both(r.position)),
    ].join(' '),
    skills: job.skills.join(' '),
    text: [both(job.summary), ...job.factIds.map((id) => byId.get(id))].join(
      ' ',
    ),
  }));
  const facts = data.employment.flatMap((job) =>
    job.factIds.map((id) => ({ id, text: byId.get(id) })),
  );
  const projects = data.projects.map((p) => ({
    id: p.id,
    title: p.name + ' ' + both(p.roles),
    skills: p.keywords.join(' '),
    text: both(p.description),
  }));
  const keywords = [...new Set(data.skills.flatMap((group) => group.keywords))];
  const evidence = [
    both(data.profile.headline),
    both(data.profile.summary),
    ...keywords,
    ...jobs.flatMap((j) => [j.title, j.skills, j.text]),
    ...projects.flatMap((p) => [p.title, p.skills, p.text]),
  ];
  const candidate = new Set(
    evidence.flatMap((text) => Vocabulary.tokenize(text)),
  );
  if (candidate.has('asp.net core')) candidate.add('asp.net');
  if (candidate.has('asp.net')) candidate.add('.net');
  if (candidate.has('sql server')) candidate.add('sql');
  return {
    jobs: new BM25F(jobs),
    facts: new BM25F(facts),
    projects: new BM25F(projects),
    skills: new BM25F(keywords.map((id) => ({ id, skills: id }))),
    candidate,
  };
}

function ranked(
  ids: string[],
  scores: ReadonlyMap<string, number>,
  limit = Infinity,
) {
  return [...ids]
    .sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0))
    .slice(0, Math.max(0, limit));
}

function match(index: ReturnType<typeof buildIndex>, vacancy: string) {
  const tokens = new Set(Vocabulary.tokenize(vacancy));
  const { skills, roles } = Vocabulary.requirements(tokens);
  if (tokens.has('.net')) {
    tokens.add('asp.net');
    tokens.add('asp.net core');
  }
  if (tokens.has('sql')) tokens.add('sql server');
  const supported = (name: string) => index.candidate.has(name.toLowerCase());
  const matched = skills.filter(supported);
  const matchedRoles = roles.filter(supported);
  const roleScore = roles.length ? matchedRoles.length / roles.length : 0;
  const skillWeight = skills.length ? (roles.length ? 90 : 100) : 0;
  const analysis: ResumeMatchResult = {
    score: Math.round(
      (skillWeight * matched.length) / Math.max(1, skills.length) +
        (100 - skillWeight) * roleScore,
    ),
    matched,
    missing: skills.filter((s) => !supported(s)),
    roles,
    matchedRoles,
    recognized: skills.length + roles.length > 0,
  };
  return {
    analysis,
    jobs: index.jobs.score(tokens),
    facts: index.facts.score(tokens),
    projects: index.projects.score(tokens),
    skills: index.skills.score(tokens),
  };
}

export class ResumeMatcher {
  private readonly indexes = new WeakMap<
    InternalResumeData,
    ReturnType<typeof buildIndex>
  >();
  private previous?: {
    data: InternalResumeData;
    vacancy: string;
    result: ReturnType<typeof match>;
  };

  private rank(data: InternalResumeData, vacancy: string) {
    if (this.previous?.data === data && this.previous.vacancy === vacancy)
      return this.previous.result;
    let index = this.indexes.get(data);
    if (!index) {
      index = buildIndex(data);
      this.indexes.set(data, index);
    }
    const result = match(index, vacancy);
    this.previous = { data, vacancy, result };
    return result;
  }

  analyze(data: InternalResumeData, vacancy: string): ResumeMatchResult {
    return this.rank(data, vacancy).analysis;
  }

  tailor(
    data: InternalResumeData,
    vacancy: string,
    _locale: Locale,
    options: TailorOptions = {},
  ): InternalResumeData {
    const scores = this.rank(data, vacancy);
    const chosen = new Set(
      ranked(
        data.employment.map((j) => j.id),
        scores.jobs,
        options.maxJobs,
      ),
    );
    const projects = new Map(data.projects.map((p) => [p.id, p]));
    const keywords = new Set(
      ranked(
        data.skills.flatMap((g) => g.keywords),
        scores.skills,
        options.maxSkills,
      ),
    );
    return {
      ...data,
      // Preserve chronology once the strongest entries have been selected.
      employment: data.employment
        .filter((job) => chosen.has(job.id))
        .map((job) => ({
          ...job,
          factIds: ranked(job.factIds, scores.facts, options.maxFactsPerJob),
        })),
      projects: ranked(
        [...projects.keys()],
        scores.projects,
        options.maxProjects,
      ).map((id) => projects.get(id)!),
      publications:
        options.includePublications === false ? [] : [...data.publications],
      skills: data.skills
        .map((group) => ({
          ...group,
          keywords: ranked(
            group.keywords.filter((k) => keywords.has(k)),
            scores.skills,
          ),
        }))
        .filter((group) => group.keywords.length),
    };
  }
}
