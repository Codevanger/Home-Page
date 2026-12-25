const SKILL_ALIASES: Record<string, readonly string[]> = {
  JavaScript: ['javascript', 'js'],
  TypeScript: ['typescript', 'ts'],
  Angular: ['angular'],
  React: ['react', 'react.js', 'reactjs'],
  'Next.js': ['next.js', 'nextjs'],
  Vue: ['vue', 'vue.js', 'vuejs'],
  Svelte: ['svelte'],
  'Node.js': ['node.js', 'nodejs', 'node'],
  NestJS: ['nestjs', 'nest.js', 'nest'],
  Python: ['python'],
  Django: ['django'],
  Flask: ['flask'],
  FastAPI: ['fastapi'],
  Java: ['java'],
  Kotlin: ['kotlin'],
  Swift: ['swift'],
  Go: ['go', 'golang'],
  Rust: ['rust'],
  WebAssembly: ['webassembly', 'wasm'],
  'C#': ['c#', 'c sharp'],
  'C++': ['c++'],
  '.NET': ['.net', 'dotnet'],
  'ASP.NET Core': ['asp.net core'],
  'ASP.NET': ['asp.net'],
  PHP: ['php'],
  Ruby: ['ruby'],
  Rails: ['rails', 'ruby on rails'],
  SQLite: ['sqlite', 'sqlite3'],
  SQL: ['sql', 't-sql'],
  'SQL Server': ['ms sql', 'mssql', 'sql server'],
  Deno: ['deno'],
  LLM: ['llm', 'llms', 'large language model'],
  RAG: ['rag', 'retrieval augmented generation'],
  PostgreSQL: ['postgresql', 'postgres'],
  MySQL: ['mysql'],
  MongoDB: ['mongodb', 'mongo'],
  Redis: ['redis'],
  RabbitMQ: ['rabbitmq'],
  Elasticsearch: ['elasticsearch'],
  Kafka: ['kafka'],
  Docker: ['docker'],
  Kubernetes: ['kubernetes', 'k8s'],
  AWS: ['aws', 'amazon web services'],
  Azure: ['azure'],
  GCP: ['gcp', 'google cloud'],
  Terraform: ['terraform'],
  'CI/CD': ['ci/cd', 'ci cd', 'continuous integration'],
  GraphQL: ['graphql'],
  REST: ['rest', 'rest api'],
  Microservices: ['microservices', 'microservice'],
  RxJS: ['rxjs'],
  NgRx: ['ngrx'],
  Redux: ['redux'],
  Electron: ['electron'],
  GIS: ['gis', 'гис'],
  Leaflet: ['leaflet'],
  IndexedDB: ['indexeddb'],
  WebSocket: ['websocket', 'websockets', 'web sockets'],
  SignalR: ['signalr'],
  HTML: ['html', 'html5'],
  CSS: ['css', 'css3'],
  SCSS: ['scss', 'sass'],
  Linux: ['linux'],
  Nginx: ['nginx'],
  Cypress: ['cypress'],
  Playwright: ['playwright'],
  Jest: ['jest'],
};

const ROLE_ALIASES: Record<string, readonly string[]> = {
  Frontend: ['frontend', 'front-end', 'front end', 'фронтенд', 'фронт-энд'],
  Backend: ['backend', 'back-end', 'back end', 'бэкенд', 'бэк-энд'],
  Fullstack: ['fullstack', 'full-stack', 'full stack', 'фулстек', 'фуллстек'],
  Lead: ['lead', 'tech lead', 'team lead', 'тимлид', 'руководитель'],
  Senior: ['senior', 'сеньор', 'синьор'],
  DevOps: ['devops', 'девопс'],
  GIS: ['gis', 'гис'],
};

const STOP_WORDS = new Set([
  'about',
  'after',
  'and',
  'are',
  'but',
  'for',
  'from',
  'have',
  'our',
  'the',
  'this',
  'that',
  'with',
  'will',
  'you',
  'your',
  'years',
  'experience',
  'работа',
  'требуется',
  'опыт',
  'лет',
  'или',
  'для',
  'наш',
  'наша',
  'мы',
  'который',
  'которые',
  'будет',
  'вакансия',
  'кандидат',
  'can',
  'has',
  'into',
  'its',
  'job',
  'not',
  'role',
  'skills',
  'their',
  'using',
  'we',
  'who',
  'work',
  'вам',
  'весь',
  'его',
  'как',
  'не',
  'нужен',
  'нужно',
  'по',
  'под',
  'при',
  'про',
  'роль',
  'с',
  'со',
  'так',
  'то',
  'уже',
  'что',
  'это',
  'умеете',
]);

// Longest alias first, before stop-word filtering. A dotted platform name
// stays one token, so "Node.js" cannot also match the standalone "JS".
function words(text: string): string[] {
  return (
    text
      .toLowerCase()
      .normalize('NFKC')
      .match(/\.?[\p{L}\p{N}]+(?:\.[\p{L}\p{N}]+)*(?:\+\+|#)?/gu) ?? []
  );
}
const aliases = new Map<string, string>();
let longest = 1;
for (const dictionary of [SKILL_ALIASES, ROLE_ALIASES]) {
  for (const [label, values] of Object.entries(dictionary)) {
    for (const term of values) {
      const phrase = words(term);
      longest = Math.max(longest, phrase.length);
      aliases.set(phrase.join(' '), label.toLowerCase());
    }
  }
}

export class Vocabulary {
  static tokenize(text: string) {
    const input = words(text);
    const tokens: string[] = [];
    for (let i = 0; i < input.length;) {
      let token = input[i];
      let size = 1;
      for (let n = Math.min(longest, input.length - i); n > 0; n--) {
        const alias = aliases.get(
          n === 1 ? input[i] : input.slice(i, i + n).join(' '),
        );
        if (alias) {
          token = alias;
          size = n;
          break;
        }
      }
      i += size;
      if (token.length > 1 && !STOP_WORDS.has(token) && !/^\d+$/.test(token))
        tokens.push(token);
    }
    return tokens;
  }

  static requirements(tokens: ReadonlySet<string>) {
    const matches = (name: string) => tokens.has(name.toLowerCase());
    return {
      skills: Object.keys(SKILL_ALIASES).filter(matches),
      roles: Object.keys(ROLE_ALIASES).filter(matches),
    };
  }
}
