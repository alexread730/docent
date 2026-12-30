export type State = 'draft' | 'open' | 'merged' | 'closed';
/** Where a PR stands with its reviewers. "none" is a finished PR that nobody approved. */
export type Review = 'approved' | 'changes' | 'waiting' | 'none';
/** Where a PR sits in the sidebar. */
export type Group = 'review' | 'mine' | 'bots' | 'reviewed' | 'archive' | 'opened';

export interface Pr {
  id: string; repo: string; n: number; title: string; ticket: string | null; state: State;
  /** GitHub's own id, for asking about many PRs at once. */
  node: string;
  /** Null until GitHub has answered. */
  review: Review | null;
  author: string; mine: boolean; bot: boolean; group: Group; head: string; branch: string; base: string;
  add: number; del: number; files: number; updated: string; merged: string | null; url: string;
}

/** One diff row: kind ("@" is a gap), old line, new line, text. */
export type Row = [kind: ' ' | '+' | '-' | '@', old: number, now: number, text: string];
export interface DiffFile { path: string; from: string | null; status: 'new' | 'changed' | 'deleted' | 'renamed' | 'binary'; add: number; del: number; role: Role; rows: Row[] }
export type Role = 'contract' | 'entry' | 'logic' | 'data' | 'other' | 'config' | 'test' | 'generated';

export interface Stop { path: string; name: string; title: string; note: string; start: number; end: number }
export interface FlowStep {
  lane: number; leg: 'out' | 'turn' | 'back'; label: string; detail: string; title: string; text: string; path: string; line: number;
  caption: string; fields: { name: string; note: string; changed: boolean }[]; rows: { id: string; label: string; value: number }[];
}
export interface Tour { summary: string; stops: Stop[]; flow: { title: string; intro: string; lanes: string[]; steps: FlowStep[] } | null }

export interface Note { id: string; path: string; a: string; b: string; text: string; qa: { q: string | null; a: string }[] }

/** A result of a review, with changes that would settle it. Findings saved before Docent had edits miss the last two fields. */
export interface Finding { path: string; line: number; level: 'fix' | 'check' | 'note'; title: string; detail: string; id?: string; edits?: { label: string; detail: string }[] }
/** A question that a report leaves to the user, with the answers to pick from. */
export interface Decision { id: string; question: string; detail: string; options: { label: string; detail: string; recommended: boolean }[] }
export interface Approval { id: string; title: string; detail: string; why: string }
export interface Run {
  id: string; pr: string; head: string; skill: string; deep: boolean; status: 'preparing' | 'running' | 'waiting' | 'done' | 'stopped' | 'failed';
  activity: string; items: { who: 'claude' | 'you' | 'docent'; text: string }[]; findings: Finding[]; approvals: Approval[];
  /** Missing on runs saved before Docent had choices. */
  decisions?: Decision[];
  /** The finding whose edit the user picked last. It stays in the list until Claude reports the change as done. */
  fixing?: string;
  started: number; ended: number | null; tokens: number; session: string | null;
  /** The session's totals that are already in the usage table, by model. A resumed session goes on from them. */
  counted?: Record<string, { f: number; c: number }>;
  /** True from the end of a run until the user opens its report. */
  unseen?: boolean;
}
/** The dot beside a PR. "running" is at work, "waiting" needs an approval, and the others have a report that nobody opened. */
export interface Mark { state: 'running' | 'waiting' | 'done' | 'failed'; skill: string }
/** What is open for a PR in cmux. "ready" is false when Docent cannot reach cmux, and the note says why. */
export interface Terminal { ready: boolean; note: string; open: boolean; session: 'busy' | 'idle' | null }
/** Auto-fix on one PR, as the checkbox shows it. 'you' means it waits for the user. */
export interface AutoFix { state: 'watching' | 'fixing' | 'you'; note: string }
/** A coworker's PR that the user reviewed. "report" means that Docent still has its own review of it. */
export interface Reviewed { id: string; repo: string; n: number; title: string; author: string; state: State; verdict: string; at: number; report: boolean }

/** A Jira item's kind. A Dev Task is 'task'; a Feature is Jira's level above a Story. */
export type ItemType = 'feature' | 'story' | 'task' | 'bug';
/** The column of the Sprint board. */
export type Column = 'todo' | 'doing' | 'accept' | 'done';
export interface Item {
  key: string; type: ItemType; title: string; status: string; column: Column;
  /** True for Jira's Closed status: the work will not be done. */
  closed: boolean;
  /** The Story of a Dev Task. */
  parent: string | null;
  feature: { key: string; title: string } | null;
  assignee: string | null; mine: boolean;
  /** The repository that the title names, when you have a clone of it. */
  repo: string | null; url: string;
}
/** One block of a Jira text: a heading, a paragraph, or a list item with its depth. */
export interface Block { kind: 'h' | 'p' | 'li'; depth: number; text: string }
/** Whether Docent can read Jira. The note says what is missing. */
export interface JiraState { ready: boolean; setup: boolean; note: string }
