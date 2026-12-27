// The rules of the screen that need no browser: names, formats and what an edit may contain.

export type ActionType = "add_comment" | "update_status" | "update_priority" | "create_task";
export type ActionStatus = "proposed" | "approved" | "rejected" | "applying" | "applied";

export interface Action {
  id: string;
  place: number;
  type: ActionType;
  proposed_value: string;
  approved_value: string | null;
  reason: string;
  status: ActionStatus;
  record_id: string | null;
}

export interface Claim {
  text: string;
  source: string;
  quote: string;
}

export interface Facts {
  subject?: string;
  description?: string;
  status?: string;
  priority?: string;
  account?: { name: string; service_level?: string | null } | null;
  contact?: { name: string } | null;
  response_deadline?: { due_at: string; overdue: boolean; hours_left: number } | null;
  link?: string;
  amount_at_stake?: number | null;
  currency?: string;
  next_renewal_date?: string | null;
}

export interface Run {
  id: string;
  case_number: string;
  created_at: string;
  brief: {
    status: "cause_found" | "needs_evidence";
    cause: string | null;
    explanation: string;
    claims: Claim[];
    missing: string[];
    reply: string;
    problems?: string[];
    facts?: Facts;
  };
  actions: Action[];
}

export const ACTION_TITLES: Record<ActionType, string> = {
  add_comment: "Add an internal comment to the case",
  update_status: "Change the case status",
  update_priority: "Change the case priority",
  create_task: "Create a follow-up task",
};

// The same lists as in the MCP server, which refuses anything else.
export const CHOICES: Partial<Record<ActionType, string[]>> = {
  update_status: ["New", "Working", "Escalated", "Closed"],
  update_priority: ["Low", "Medium", "High"],
};

export const STATUS_TEXT: Record<ActionStatus, string> = {
  proposed: "Waiting for you",
  approved: "Approved. The agent writes it to Salesforce when it continues.",
  applying: "Approved. The agent is writing it to Salesforce now.",
  applied: "Written to Salesforce",
  rejected: "Rejected. Nothing will be written.",
};

export const waiting = (run: Run) => run.actions.filter((action) => action.status === "proposed").length;

/** A task subject and a comment have a size limit in Salesforce. Returns what is wrong, or null. */
export function problemWith(type: ActionType, value: string): string | null {
  const text = value.trim();
  if (!text) return "Write something first, or reject the change.";
  const limit = type === "create_task" ? 255 : type === "add_comment" ? 4000 : null;
  if (limit && new TextEncoder().encode(text).length > limit) return `This is too long for Salesforce. The limit is ${limit} characters.`;
  if (CHOICES[type] && !CHOICES[type].includes(text)) return "Choose one of the values in the list.";
  return null;
}

/** Only web links are made clickable, because the text of a brief comes from a model. */
export function safeLink(url: string | null | undefined): string | null {
  try {
    const parsed = new URL(url ?? "");
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** The one-time token in a pasted sign-in link. Mail apps can wrap the link in one of their own. */
export function tokenOf(pasted: string, authHost: string, wrapped = false): string | null {
  const url = safeLink(pasted.trim());
  if (!url) return null;
  const { host, pathname, searchParams } = new URL(url);
  if (host === authHost && pathname === "/auth/v1/verify") return searchParams.get("token");
  const inner = searchParams.get("q") ?? searchParams.get("url");
  return inner && !wrapped ? tokenOf(inner, authHost, true) : null;
}

export function recordLink(caseLink: string | undefined, recordId: string | null): string | null {
  const base = safeLink(caseLink);
  return base && recordId ? `${new URL(base).origin}/${recordId}` : null;
}

export function sourceName(source: string, caseLink?: string): string {
  if (source === caseLink) return "This case";
  if (source && !safeLink(source)) return source; // the public demo names a private record instead of linking it
  const article = source.match(/\/(KB-\d+)\.md$/);
  if (article) return `Article ${article[1]}`;
  if (source.includes("/issues/")) return "Engineering ticket";
  if (/\/006\w+$/.test(source)) return "Renewal in Salesforce";
  if (/\/800\w+$/.test(source)) return "Contract in Salesforce";
  if (/\/500\w+$/.test(source)) return "Another case";
  return "Source";
}

export function money(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
}

export function dateText(value: string, withTime = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", timeZoneName: "short" } : {}),
  }).format(new Date(value));
}
