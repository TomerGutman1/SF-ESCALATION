// Clients for the outside systems. Tools use them only through the Services interface.

export interface SearchHit {
  id: string;
  title: string;
  area: string;
  body: string;
  similarity: number;
}

export interface Issue {
  title: string;
  state: string;
  labels: string[];
  body: string;
  updated_at: string;
  url: string;
}

export interface Services {
  now(): Date;
  salesforce: {
    query<T>(soql: string): Promise<T[]>;
    link(recordId: string): Promise<string>;
  };
  search(query: string, kind: "case" | "article", limit: number): Promise<SearchHit[]>;
  issue(ticket: string): Promise<Issue | null>;
  articleLink(id: string): string;
}

const API_VERSION = "v68.0";
const TIMEOUT_MS = 30_000;
const REQUIRED = [
  "SF_LOGIN_URL",
  "SF_CLIENT_ID",
  "SF_CLIENT_SECRET",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "GITHUB_REPOSITORY",
] as const;

async function readJson(url: string, init: RequestInit, service: string): Promise<any> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`${service} answered HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  return response.json();
}

export function createServices(env: NodeJS.ProcessEnv): Services {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  const loginUrl = env.SF_LOGIN_URL!.replace(/\/$/, "");
  const repository = env.GITHUB_REPOSITORY!;

  let session: Promise<{ access_token: string; instance_url: string }> | null = null;
  const signIn = () => {
    session ??= readJson(
      `${loginUrl}/services/oauth2/token`,
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: env.SF_CLIENT_ID!,
          client_secret: env.SF_CLIENT_SECRET!,
        }),
      },
      "Salesforce sign-in",
    ).catch((error) => {
      session = null;
      throw error;
    });
    return session;
  };

  return {
    // The sample data has a fixed "today". AS_OF keeps deadlines and evals the same on any day.
    now: () => (env.AS_OF ? new Date(env.AS_OF) : new Date()),

    salesforce: {
      async query(soql) {
        const run = async () => {
          const { access_token, instance_url } = await signIn();
          return fetch(`${instance_url}/services/data/${API_VERSION}/query?q=${encodeURIComponent(soql)}`, {
            headers: { Authorization: `Bearer ${access_token}` },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
        };
        let response = await run();
        if (response.status === 401) {
          // The session has expired. Sign in once more.
          session = null;
          response = await run();
        }
        if (!response.ok) {
          throw new Error(`Salesforce answered HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
        }
        return ((await response.json()) as { records: never[] }).records;
      },
      link: async (recordId) => `${(await signIn()).instance_url}/${recordId}`,
    },

    async search(query, kind, limit) {
      const answer = await readJson(
        `${env.SUPABASE_URL}/functions/v1/search`,
        {
          method: "POST",
          headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY!, "Content-Type": "application/json" },
          body: JSON.stringify({ query, kind, limit }),
        },
        "Search",
      );
      return answer.results;
    },

    async issue(ticket) {
      const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
      if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
      const issues: any[] = await readJson(
        `https://api.github.com/repos/${repository}/issues?labels=engineering&state=all&per_page=100`,
        { headers },
        "GitHub",
      );
      const found = issues.find((issue) => !issue.pull_request && issue.title.startsWith(`${ticket}:`));
      return found
        ? {
            title: found.title,
            state: found.state,
            labels: found.labels.map((label: { name: string }) => label.name),
            body: found.body ?? "",
            updated_at: found.updated_at,
            url: found.html_url,
          }
        : null;
    },

    articleLink: (id) => `https://github.com/${repository}/blob/main/data/articles/${id}.md`,
  };
}
