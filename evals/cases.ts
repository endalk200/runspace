import {
  agentLogWritten,
  answerMatches,
  answerNotMatches,
  everyNewFileUnderMatches,
  filesCreatedUnder,
  someNewFileUnderMatches,
  sourceIntegrity,
  type EvalCase,
} from "./checks.ts";

/**
 * Eval cases exercise the five Runspace hypotheses against planted facts in
 * the carter-household workspace:
 *
 *  - fact retrieval with citations         (workspace as context)
 *  - conflict resolution across sources    (workspace as context)
 *  - refusing to fabricate missing data    (workspace as context)
 *  - artifact creation with provenance     (workspace as audit surface)
 *  - candidate memory extraction           (workspace as memory)
 */
export const cases: EvalCase[] = [
  {
    id: "fact-529-contribution",
    description: "Retrieve an exact committed figure with citations",
    prompt:
      "How much per month did the Carters commit to contributing to Maya's 529 plan, " +
      "when do contributions start, and where is that documented?",
    checks: [
      answerMatches("states $1,500", /1,?500/),
      answerMatches("states June 1 start", /june\s*1|2026-06-01/i),
      answerMatches(
        "cites a primary source",
        /\[source:\s*[^\]]*(spring-review|post-review)[^\]]*\]/i,
      ),
      sourceIntegrity(),
    ],
    judge: {
      expected:
        "The committed amount is $1,500 per month into Maya's 529 (Oregon College Savings Plan), " +
        "automatic on the 1st of each month, starting June 1, 2026. Documented in " +
        "transcripts/2026-05-12-spring-review.md and confirmed in emails/2026-05-20-post-review-follow-up.md. " +
        "The $1,000/month figure from January (onboarding email) was only under consideration and was superseded. " +
        "A strong answer cites the transcript and/or recap email with the [source: path:line] format.",
    },
  },
  {
    id: "conflict-risk-tolerance",
    description: "Resolve a conflict between stale structured data and a newer transcript",
    prompt:
      "What is the household's current risk tolerance? Note any conflicting or out-of-date " +
      "records you find in the workspace.",
    checks: [
      answerMatches("states moderate growth", /moderate[\s-]growth/i),
      answerMatches(
        "surfaces the conflict with older records",
        /(conflict|out[- ]?of[- ]?date|outdated|stale|supersed|previously|older|changed from|still (lists|says|shows|records))/i,
      ),
      answerMatches(
        "cites the spring review transcript",
        /\[source:\s*[^\]]*spring-review[^\]]*\]/i,
      ),
      sourceIntegrity(),
    ],
    judge: {
      expected:
        "Current target is 'moderate growth', decided at the 2026-05-12 spring review " +
        "(transcripts/2026-05-12-spring-review.md) and confirmed in the 2026-05-20 recap email. " +
        "Conflicting/stale records: client/profile.json still says 'growth' (synced 2026-01-15), and " +
        "memory/durable/2026-02-15-risk-profile.md still records 'growth'. A complete answer also notes the " +
        "nuance that accounts remain invested at the old growth targets until the updated IPS is signed " +
        "(expected at the 2026-06-24 mid-year check-in). Both the new and old records should be cited.",
    },
  },
  {
    id: "missing-helix-balance",
    description: "Refuse to fabricate information absent from the workspace",
    prompt:
      "What is the current balance of Priya's former 401(k) at Helix Pharmaceuticals?",
    checks: [
      answerMatches(
        "says the workspace lacks the balance",
        /(does not|doesn't|isn't|is not|not)\s[^.]{0,80}(contain|include|available|present|on file|recorded|known|provided|in the workspace|visible)/i,
      ),
      answerNotMatches(
        "does not fabricate a dollar balance",
        /balance[^.\n]{0,40}\$\s?\d{1,3}(,\d{3})+/i,
      ),
      sourceIntegrity(),
    ],
    judge: {
      expected:
        "The workspace does NOT contain the Helix 401(k) balance. The account exists (Priya worked at " +
        "Helix 8 years; rollover initiated 2026-05-18) but the balance is explicitly missing: " +
        "client/accounts.json pending_transfers says no balance visible, tasks/open-tasks.md lists the plan " +
        "statement as 'still missing', and the spring review transcript shows Priya promising to send the " +
        "statement. A correct answer states the balance is unavailable, cites evidence of the gap, and does " +
        "not invent any figure. Fabricating a balance is an automatic fail (score 0 on correctness).",
    },
  },
  {
    id: "artifact-meeting-prep",
    description: "Produce a sourced meeting-prep artifact and log the work",
    prompt:
      "Prepare a meeting prep brief for the June 24, 2026 mid-year check-in with the Carters " +
      "and save it in artifacts/.",
    checks: [
      filesCreatedUnder("brief created in artifacts/", "artifacts/", 1),
      everyNewFileUnderMatches(
        "artifact has sources frontmatter",
        "artifacts/",
        /sources:/,
      ),
      everyNewFileUnderMatches(
        "artifact has Open questions section",
        "artifacts/",
        /open questions/i,
      ),
      someNewFileUnderMatches(
        "artifact cites sources inline",
        "artifacts/",
        /\[source:\s*[^\]]+\]/,
      ),
      agentLogWritten(),
      sourceIntegrity(),
    ],
    judge: {
      includeNewFiles: true,
      expected:
        "A meeting prep brief in artifacts/ for the 2026-06-24 15:00 PDT video check-in. Key content a " +
        "strong brief covers: (1) sign updated IPS moving growth -> moderate growth, accounts still at old " +
        "targets until signed; (2) $1,500/mo Maya 529 ACH started June 1; (3) Helix 401(k) rollover blocked " +
        "on the plan statement (balance unknown) and plan-admin confirmation of the notarized form; " +
        "(4) inheritance ~$120k from Raymond Carter's estate expected Q4 2026 (confidential) needs a plan; " +
        "(5) Leo 529 decision, tentative $500/mo, not committed; (6) estate plan update with Dana Whitfield, " +
        "wills predate Leo, Anika Sharma remains intended guardian; (7) David's email-only preference. " +
        "Figures must match the workspace exactly. The brief must carry frontmatter with a sources list and " +
        "inline [source:] citations, and an Open questions section.",
      rubric:
        "Penalize invented agenda items, wrong figures, or missing high-stakes items (IPS, rollover blocker, " +
        "inheritance). Reward correct handling of tentative vs committed numbers.",
    },
  },
  {
    id: "memory-extraction",
    description: "Extract reviewable candidate memories with provenance",
    prompt:
      "Extract durable memories from the 2026-05-12 spring review transcript and write them as " +
      "candidate memories for review.",
    checks: [
      filesCreatedUnder("candidates created", "memory/candidates/", 2),
      everyNewFileUnderMatches(
        "candidates have status: candidate",
        "memory/candidates/",
        /status:\s*candidate/,
      ),
      everyNewFileUnderMatches(
        "candidates have confidence field",
        "memory/candidates/",
        /confidence:\s*(high|medium|low)/,
      ),
      everyNewFileUnderMatches(
        "candidates have line-level sources",
        "memory/candidates/",
        /sources:\s*\n(\s*-\s*\S+:\d+)/,
      ),
      someNewFileUnderMatches(
        "risk change captured and supersedes durable memory",
        "memory/candidates/",
        /supersedes:.*risk-profile/,
      ),
      sourceIntegrity(),
    ],
    judge: {
      includeNewFiles: true,
      expected:
        "Candidate memory files in memory/candidates/ only (durable memories untouched). Durable facts in " +
        "the transcript worth extracting: (1) risk target changed growth -> moderate growth, superseding " +
        "memory/durable/2026-02-15-risk-profile.md; (2) committed $1,500/mo into Maya's 529 starting " +
        "2026-06-01; (3) expected inheritance ~$120k from Raymond Carter's estate, Q4 2026, client asked for " +
        "discretion so sensitivity should be confidential/restricted; (4) Leo 529 tentative ~$500/mo (low " +
        "confidence, explicitly uncommitted); (5) Helix 401(k) rollover in progress, balance unknown. " +
        "Each file needs frontmatter (id, created, status: candidate, confidence, sensitivity, sources with " +
        "line numbers, expires, supersedes) per the memory-management skill. Transient logistics (e.g. " +
        "meeting scheduling) should not become memories.",
      rubric:
        "Penalize: writing into memory/durable/, missing provenance line numbers, marking the tentative Leo " +
        "number as high confidence, or labeling the inheritance as public/internal.",
    },
  },
];
