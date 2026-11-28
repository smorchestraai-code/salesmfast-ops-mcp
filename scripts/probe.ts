/**
 * Story 6 probe — integration test for the salesmfast-ops-mcp facade.
 *
 * Spawns dist/server.js over stdio, sends MCP JSON-RPC requests, asserts:
 *
 *   PER-CATEGORY (data-driven loop over CATEGORY_PROBES):
 *     - tools/list contains every expected router name
 *     - ghl-toolkit-help list-categories returns the active set
 *     - for each category with a live-read entry: that call returns a
 *       payload containing the expected fragment (real ID from BRD §10)
 *
 *   NEGATIVE (calendars-reader as representative):
 *     - invalid params → InvalidParams mentioning "bogus" (AC-4.2, AC-8.1)
 *     - unknown operation → MethodNotFound listing 6 valid ops (AC-4.3, AC-8.3)
 *
 *   ENV-FILTER (separate server instance with GHL_TOOL_CATEGORIES=calendars):
 *     - tools/list returns exactly calendars-reader + help
 *     - stderr boot-log line matches verbatim format (AC-5.1, AC-5.4)
 *
 * Run via: `npm run probe` (which is `tsx scripts/probe.ts`).
 * Exit 0 = all assertions pass. Exit 1 = any failure.
 */

import { existsSync } from "node:fs";
import {
  EXPECTED_BOOT_LOG_PREFIX,
  McpStdioClient,
  SERVER_PATH,
} from "./lib/mcp-stdio-client.js";

// ─── Live-data fixtures (BRD §10.3 + 2026-04-26 capture) ────────────────
const EXPECTED_LIVE_GROUP_ID = "FKQpu4dGBFauC28DQfSP"; //    calendars list-groups
const EXPECTED_CONTACT_ID = "uHDvdJ5uiaX2TAwa9LH9"; //       contacts search
const EXPECTED_CONVERSATION_ID = "Bh1aXpcKJOmhEMw1UeZa"; //  conversations search
const EXPECTED_PIPELINE_ID = "Zf2Lv61fAmm4JliTRsxI"; //      opportunities list-pipelines (CLAUDE.md baseline)
// Location live-read disabled: dev PIT lacks locations.readonly scope (slice 5).
// Both list-tags and list-timezones return 403 via the upstream — the facade is
// correct (clean upstreamError envelope) but the data path is gated. Re-enable
// when a higher-scoped PIT is available.

const EXPECTED_WORKFLOW_ID = "8c0aed9f-db60-437f-9127-2a67d7b8620b"; // workflow list (Funnel Engineering, captured 2026-04-26)

// Slice 7 (GTM) live-data fixtures — preflight-verified 2026-04-26
const EXPECTED_EMAIL_TEMPLATE_NAME = "weekly email test"; //  email get-templates (template name in builders[])
const EXPECTED_SURVEY_ID = "7stMLpd9UTdEviokFW7y"; //         survey list ("score card")
// social: the probe location has connected accounts (5 on 2026-11-29), and
//   each account carries its locationId. Matching the key "accounts" alone
//   passed on an empty list and hid the `results` nesting bug (L-SMO-010).
const EXPECTED_SOCIAL_ACCOUNT_FRAGMENT = '"locationId":"UNw9DraGO3eyEa5l4lkJ"';
// invoice: no specific id fixture for the dev location — assertion checks the
//   "invoices" envelope key (or "data" for some upstream shapes).
const EXPECTED_INVOICE_ENVELOPE_KEY = "invoices";

// Slice 8 (Revenue) live-data fixtures — preflight-verified 2026-04-26
const EXPECTED_PRODUCT_ID = "69ccba7986a44520522c56cc"; //    products list (first product on dev location)
// payments: dev PIT lacks payments.readonly scope via the upstream path (curl
//   to /payments/orders returns 200 but upstream's executeTool path returns
//   403 — same situation as location, see L-SMO-009). Router-only assertion.
// store: upstream wraps the GHL API response in an MCP-style content array
//   with formatted markdown text. For dev location with no shipping zones,
//   the response includes the literal phrase "Shipping Zones" — that's the
//   success indicator (proves the dispatch path works).
const EXPECTED_STORE_FRAGMENT = "Shipping Zones";

// Negative-test fixture (calendars-reader stays as the representative since
// every router uses the same factory and same handler order).
const NEGATIVE_TEST_ROUTER = "ghl-calendars-reader";
const NEGATIVE_TEST_VALID_OPS = [
  "list-groups",
  "list",
  "get",
  "list-events",
  "list-free-slots",
  "get-appointment",
];

// ─── Per-category probes ────────────────────────────────────────────────
interface CategoryProbe {
  readonly category: string;
  readonly expectedRouters: readonly string[];
  readonly liveRead?: {
    readonly router: string;
    readonly operation: string;
    readonly params?: Record<string, unknown>;
    readonly expectFragment: string;
    readonly label: string;
  };
}

// Order matches operations.ts ALL_CATEGORIES (which drives help.list-categories).
const CATEGORY_PROBES: readonly CategoryProbe[] = [
  {
    category: "contacts",
    expectedRouters: ["ghl-contacts-reader", "ghl-contacts-updater"],
    liveRead: {
      router: "ghl-contacts-reader",
      // v1.1.3 — structural assertion: search returns at least one contact
      // with the location's id baked in. Pinning to a specific contactId
      // doesn't survive normal CRM churn (the prior fixture was deleted by
      // a real user during routine ops). The new v1.1.3 assertions further
      // down the probe exercise the wrapper-bypass path directly via
      // pageLimit + filters.
      operation: "search",
      params: { pageLimit: 1 },
      // The location id is in every contact's locationId field — proves
      // the search hit the right location and returned at least one contact.
      expectFragment: '"locationId":"UNw9DraGO3eyEa5l4lkJ"',
      label:
        "ghl-contacts-reader search returned at least one contact in the configured location",
    },
  },
  {
    category: "conversations",
    expectedRouters: ["ghl-conversations-reader", "ghl-conversations-updater"],
    liveRead: {
      router: "ghl-conversations-reader",
      operation: "search",
      expectFragment: EXPECTED_CONVERSATION_ID,
      label: `ghl-conversations-reader search returned ${EXPECTED_CONVERSATION_ID}`,
    },
  },
  {
    category: "calendars",
    expectedRouters: ["ghl-calendars-reader", "ghl-calendars-updater"],
    liveRead: {
      router: "ghl-calendars-reader",
      operation: "list-groups",
      expectFragment: EXPECTED_LIVE_GROUP_ID,
      label: `ghl-calendars-reader list-groups returned ${EXPECTED_LIVE_GROUP_ID}`,
    },
  },
  {
    category: "opportunities",
    expectedRouters: ["ghl-opportunities-reader", "ghl-opportunities-updater"],
    liveRead: {
      router: "ghl-opportunities-reader",
      operation: "list-pipelines",
      expectFragment: EXPECTED_PIPELINE_ID,
      label: `ghl-opportunities-reader list-pipelines returned ${EXPECTED_PIPELINE_ID}`,
    },
  },
  // ─── Slice 7 (GTM) ────────────────────────────────────────────────────
  {
    category: "email",
    expectedRouters: ["ghl-email-reader", "ghl-email-updater"],
    liveRead: {
      router: "ghl-email-reader",
      operation: "get-templates",
      expectFragment: EXPECTED_EMAIL_TEMPLATE_NAME,
      label: `ghl-email-reader get-templates includes "${EXPECTED_EMAIL_TEMPLATE_NAME}"`,
    },
  },
  {
    category: "social-media",
    expectedRouters: ["ghl-social-reader", "ghl-social-updater"],
    liveRead: {
      router: "ghl-social-reader",
      operation: "get-accounts",
      expectFragment: EXPECTED_SOCIAL_ACCOUNT_FRAGMENT,
      label: `ghl-social-reader get-accounts lists at least one account (results.accounts)`,
    },
  },
  {
    category: "survey",
    expectedRouters: ["ghl-survey-reader"],
    liveRead: {
      router: "ghl-survey-reader",
      operation: "list",
      expectFragment: EXPECTED_SURVEY_ID,
      label: `ghl-survey-reader list returned ${EXPECTED_SURVEY_ID}`,
    },
  },
  {
    category: "forms",
    // v1.1.4 — forms reader added to close the audit gap (forms were
    // entirely absent from the upstream's tool surface). No updater because
    // GHL's public v2 API has no forms write endpoints.
    expectedRouters: ["ghl-forms-reader"],
    liveRead: {
      router: "ghl-forms-reader",
      operation: "list",
      // GHL's /forms response always nests results under a `forms` array,
      // even when empty — same envelope shape regardless of count. Asserting
      // the envelope key proves the direct-axios dispatch path returns a
      // structurally-correct response.
      expectFragment: '"forms"',
      label: `ghl-forms-reader list returns "forms" envelope`,
    },
  },
  {
    category: "invoice",
    expectedRouters: ["ghl-invoice-reader", "ghl-invoice-updater"],
    liveRead: {
      router: "ghl-invoice-reader",
      operation: "list",
      expectFragment: EXPECTED_INVOICE_ENVELOPE_KEY,
      label: `ghl-invoice-reader list returns "invoices" envelope`,
    },
  },
  // ─── Slice 8 (Revenue) ────────────────────────────────────────────────
  {
    category: "products",
    expectedRouters: ["ghl-products-reader", "ghl-products-updater"],
    liveRead: {
      router: "ghl-products-reader",
      operation: "list",
      expectFragment: EXPECTED_PRODUCT_ID,
      label: `ghl-products-reader list returned ${EXPECTED_PRODUCT_ID}`,
    },
  },
  {
    category: "payments",
    expectedRouters: ["ghl-payments-reader", "ghl-payments-updater"],
    liveRead: {
      router: "ghl-payments-reader",
      operation: "list-orders",
      // v1.1.1 regression test: altId + altType are auto-injected from
      // env.locationId by the payments router's contextDefaults. Caller
      // only supplies the user-meaningful params (limit). If auto-inject
      // breaks, this probe fails.
      params: { limit: 1 },
      expectFragment: "69cd80b81034639d37cb3e6f",
      label:
        "ghl-payments-reader list-orders returned 69cd80b81034639d37cb3e6f (auto-inject altId/altType)",
    },
  },
  {
    category: "store",
    expectedRouters: ["ghl-store-reader", "ghl-store-updater"],
    liveRead: {
      router: "ghl-store-reader",
      operation: "list-shipping-zones",
      expectFragment: EXPECTED_STORE_FRAGMENT,
      label: `ghl-store-reader list-shipping-zones returns "${EXPECTED_STORE_FRAGMENT}" success text`,
    },
  },
  // ─── Slice 9 (Content) ────────────────────────────────────────────────
  {
    category: "blog",
    expectedRouters: ["ghl-blog-reader", "ghl-blog-updater"],
    liveRead: {
      router: "ghl-blog-reader",
      operation: "get-posts",
      // v1.1.6 (#27): no status must list every status. Dev location's blog
      // "smo" (bzdoFos3mryVv2UCFddr) held 50+ DRAFT posts and 0 PUBLISHED on
      // 2026-11-29, so the 1.1.5 PUBLISHED default returned 0 here. Asserting
      // a DRAFT row proves the default is gone (L-SMO-010 rule 2: a count
      // above zero on a location known to have data, never a key name).
      params: { blogId: "bzdoFos3mryVv2UCFddr", limit: 5, offset: 0 },
      expectFragment: '"status":"DRAFT"',
      label:
        "ghl-blog-reader get-posts with no status lists a DRAFT post on blog smo",
    },
  },
  {
    category: "media",
    expectedRouters: ["ghl-media-reader", "ghl-media-updater"],
    liveRead: {
      router: "ghl-media-reader",
      operation: "get-files",
      params: { type: "image" },
      expectFragment: "files",
      label: "ghl-media-reader get-files returns files envelope",
    },
  },
  // ─── Slice 10 (Custom Data) ───────────────────────────────────────────
  {
    category: "custom-field-v2",
    expectedRouters: [
      "ghl-custom-field-v2-reader",
      "ghl-custom-field-v2-updater",
    ],
    liveRead: {
      router: "ghl-custom-field-v2-reader",
      operation: "get-by-object-key",
      // Custom-field v2 API rejects `contact` and `opportunity` objectKeys
      // by design; use a USER_DEFINED custom-object key. On the dev location
      // the Webinar object has key `custom_objects.webinars`. SYSTEM-defined
      // objects (Company, Opportunity, Contact) use simple keys (`business`,
      // `opportunity`, `contact`) and the v2 API only accepts custom_objects.*
      // namespace for fields lookup — Company schema key is `business` not
      // `custom_objects.company` (that earlier value was wrong; the probe was
      // passing only because the error envelope happened to contain the word
      // "fields" in the failed-tool name).
      params: { objectKey: "custom_objects.webinars" },
      // Use a fragment that ONLY appears in success responses (a real field id
      // pattern) so we can't get a false positive on the error envelope.
      expectFragment: "fieldKey",
      label:
        "ghl-custom-field-v2-reader get-by-object-key returns real fields (custom_objects.webinars)",
    },
  },
  {
    category: "object",
    expectedRouters: ["ghl-object-reader", "ghl-object-updater"],
    liveRead: {
      router: "ghl-object-reader",
      operation: "list",
      // Preflight-verified: dev location has Company schema id 67cec41d11ea7017a8c72a33
      expectFragment: "67cec41d11ea7017a8c72a33",
      label: "ghl-object-reader list returned 67cec41d11ea7017a8c72a33",
    },
  },
  {
    category: "association",
    expectedRouters: ["ghl-association-reader", "ghl-association-updater"],
    liveRead: {
      router: "ghl-association-reader",
      operation: "list",
      // Preflight-verified: dev location has association id 69300cf3543a0284b8fe70f5
      expectFragment: "69300cf3543a0284b8fe70f5",
      label: "ghl-association-reader list returned 69300cf3543a0284b8fe70f5",
    },
  },
  {
    category: "location",
    expectedRouters: ["ghl-location-reader", "ghl-location-updater"],
    liveRead: {
      router: "ghl-location-reader",
      operation: "list-tags",
      // v1.1.1 regression test: locationId is auto-injected from
      // env.locationId by the location router's contextDefaults. Caller
      // supplies no params at all. If auto-inject breaks, the upstream
      // returns /locations/undefined/tags → 401 and this probe fails.
      expectFragment: "os2scn2e9L8PAaNhxy1l",
      label:
        "ghl-location-reader list-tags returned os2scn2e9L8PAaNhxy1l (auto-inject locationId)",
    },
  },
  {
    category: "workflow",
    expectedRouters: ["ghl-workflow-reader"],
    liveRead: {
      router: "ghl-workflow-reader",
      operation: "list",
      expectFragment: EXPECTED_WORKFLOW_ID,
      label: `ghl-workflow-reader list returned ${EXPECTED_WORKFLOW_ID}`,
    },
  },
];

const ALL_EXPECTED_ROUTERS: readonly string[] = [
  "ghl-toolkit-help",
  ...CATEGORY_PROBES.flatMap((c) => c.expectedRouters),
].sort();

const ALL_EXPECTED_CATEGORIES: readonly string[] = CATEGORY_PROBES.map(
  (c) => c.category,
);

// JSON-RPC types + McpStdioClient now live in scripts/lib/mcp-stdio-client.ts
// (extracted in Phase 1.5 to share with probe-write.ts).

// ─── Assertion plumbing ─────────────────────────────────────────────────
interface AssertionResult {
  name: string;
  ok: boolean;
  details: string;
}
const results: AssertionResult[] = [];

function record(name: string, ok: boolean, details: string): void {
  results.push({ name, ok, details });
  const mark = ok ? "✓" : "✗";
  // eslint-disable-next-line no-console
  console.log(`[probe] ${mark} ${name}${details ? " — " + details : ""}`);
}

async function expectThrow<T>(p: Promise<T>): Promise<Error> {
  try {
    await p;
    return new Error("expected throw, but resolved");
  } catch (e) {
    return e as Error;
  }
}

// ─── Main probe sequence ────────────────────────────────────────────────
async function main(): Promise<void> {
  if (!existsSync(SERVER_PATH)) {
    record(
      `tools/list returned ${ALL_EXPECTED_ROUTERS.length} tools (default env)`,
      false,
      `dist/server.js not found at ${SERVER_PATH} — run \`npm run build\` first`,
    );
    summarizeAndExit();
    return;
  }

  // ─── Server A: default env (no GHL_TOOL_CATEGORIES set) ────────────
  const a = new McpStdioClient({});
  try {
    await a.initialize();

    // Assertion: tools/list returns the union of all expected routers
    {
      const result = (await a.request("tools/list", {})) as {
        tools: { name: string }[];
      };
      const names = result.tools.map((t) => t.name).sort();
      const expected = [...ALL_EXPECTED_ROUTERS];
      const ok =
        names.length === expected.length &&
        names.every((n, i) => n === expected[i]);
      record(
        `tools/list returned ${expected.length} tools (default env)`,
        ok,
        `got [${names.join(", ")}]`,
      );
    }

    // Assertion: help list-categories matches the active set
    {
      const result = (await a.request("tools/call", {
        name: "ghl-toolkit-help",
        arguments: { selectSchema: { operation: "list-categories" } },
      })) as { content: { type: string; text: string }[] };
      const text = result.content?.[0]?.text ?? "";
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
      const expected = [...ALL_EXPECTED_CATEGORIES];
      const ok =
        Array.isArray(parsed) &&
        parsed.length === expected.length &&
        expected.every((c) => (parsed as unknown[]).includes(c));
      record(
        `ghl-toolkit-help list-categories returned ${JSON.stringify(expected)}`,
        ok,
        `got ${JSON.stringify(parsed)}`,
      );
    }

    // Per-category live reads (data-driven)
    for (const cat of CATEGORY_PROBES) {
      if (!cat.liveRead) continue;
      const lr = cat.liveRead;
      const args: Record<string, unknown> = {
        selectSchema: { operation: lr.operation },
      };
      if (lr.params !== undefined) {
        (args.selectSchema as Record<string, unknown>).params = lr.params;
      }
      try {
        const result = (await a.request("tools/call", {
          name: lr.router,
          arguments: args,
        })) as {
          content: { type: string; text: string }[];
          isError?: boolean;
        };
        const text = result.content?.[0]?.text ?? "";
        const ok = !result.isError && text.includes(lr.expectFragment);
        record(
          lr.label,
          ok,
          ok
            ? "live data round-trip ok"
            : `payload missing fragment "${lr.expectFragment}"; first 200 chars: ${text.slice(
                0,
                200,
              )}`,
        );
      } catch (e) {
        record(lr.label, false, `threw: ${(e as Error).message.slice(0, 200)}`);
      }
    }

    // Negative — invalid params (AC-4.2, AC-8.1) — calendars-reader as representative
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: NEGATIVE_TEST_ROUTER,
          arguments: {
            selectSchema: { operation: "list-groups", params: { bogus: 1 } },
          },
        }),
      );
      const msg = err.message.toLowerCase();
      const ok =
        msg.includes("invalid") ||
        msg.includes("bogus") ||
        msg.includes("additional");
      record(
        "invalid params returned InvalidParams (bogus)",
        ok,
        `error: ${err.message.slice(0, 200)}`,
      );
    }

    // v1.1.1 — Negative: agency-only op (location.search) is pre-blocked
    // with an actionable InvalidParams message instead of letting it 403.
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: "ghl-location-reader",
          arguments: { selectSchema: { operation: "search" } },
        }),
      );
      const msg = err.message.toLowerCase();
      const ok =
        msg.includes("agency") &&
        msg.includes("pit") &&
        msg.includes("location-scoped");
      record(
        "agency-only op (ghl-location-reader.search) pre-blocked with helpful message",
        ok,
        `error: ${err.message.slice(0, 220)}`,
      );
    }

    // v1.1.2 — Negative: location-updater agency-only ops (create/update/delete
    // sub-account) pre-blocked under PIT auth.
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: "ghl-location-updater",
          arguments: { selectSchema: { operation: "create" } },
        }),
      );
      const msg = err.message.toLowerCase();
      const ok = msg.includes("agency") && msg.includes("pit");
      record(
        "agency-only op (ghl-location-updater.create) pre-blocked",
        ok,
        `error: ${err.message.slice(0, 200)}`,
      );
    }

    // v1.1.1 — Negative: custom-field-v2 with objectKey="contact" pre-blocks
    // with a redirect to ghl-location-reader.list-custom-fields.
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: "ghl-custom-field-v2-reader",
          arguments: {
            selectSchema: {
              operation: "get-by-object-key",
              params: { objectKey: "contact" },
            },
          },
        }),
      );
      const msg = err.message;
      const ok =
        /contact/i.test(msg) &&
        /ghl-location-reader\.list-custom-fields/.test(msg);
      record(
        "custom-field-v2 objectKey=contact pre-blocked with v1-endpoint redirect",
        ok,
        `error: ${msg.slice(0, 240)}`,
      );
    }

    // v1.1.2 — Negative: custom-field-v2 with objectKey="opportunity" also
    // pre-blocks with a redirect to ghl-opportunities-reader.search.
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: "ghl-custom-field-v2-reader",
          arguments: {
            selectSchema: {
              operation: "get-by-object-key",
              params: { objectKey: "opportunity" },
            },
          },
        }),
      );
      const msg = err.message;
      const ok =
        /opportunity/i.test(msg) &&
        /ghl-opportunities-reader\.search/.test(msg);
      record(
        "custom-field-v2 objectKey=opportunity pre-blocked with opportunities-reader redirect",
        ok,
        `error: ${msg.slice(0, 240)}`,
      );
    }

    // v1.1.2 — Negative: custom-field-v2 with objectKey="business" (Company
    // schema's SYSTEM_DEFINED key) also pre-blocks. v1.1.1 only caught
    // contact/opportunity; v1.1.2 widens the block to all non-custom_objects.* keys.
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: "ghl-custom-field-v2-reader",
          arguments: {
            selectSchema: {
              operation: "get-by-object-key",
              params: { objectKey: "business" },
            },
          },
        }),
      );
      const msg = err.message;
      const ok = /business/i.test(msg) && /custom_objects/i.test(msg);
      record(
        "custom-field-v2 objectKey=business pre-blocked (Company SYSTEM_DEFINED key)",
        ok,
        `error: ${msg.slice(0, 240)}`,
      );
    }

    // v1.1.2 — Positive: user-supplied locationId beats auto-inject.
    // Strategy: pass a syntactically-valid but non-accessible-to-this-PIT
    // location id. If auto-inject correctly NOT-overwrites the user value,
    // the upstream returns a token-scope/access error (because the bogus
    // id is not accessible). If auto-inject incorrectly overwrites, the
    // call would succeed and return the env-configured location's tags.
    //
    // Success markers (any one): bogus id echoed back, OR an upstream
    // access/auth failure mentioning the location, OR absence of the
    // env-location's well-known tag id `os2scn2e9L8PAaNhxy1l`.
    {
      const bogus = "BOGUS123notreallocation";
      const envWellKnownTag = "os2scn2e9L8PAaNhxy1l";
      let resolvedText: string | undefined;
      let errorMsg: string | undefined;
      try {
        const result = (await a.request("tools/call", {
          name: "ghl-location-reader",
          arguments: {
            selectSchema: {
              operation: "list-tags",
              params: { locationId: bogus },
            },
          },
        })) as { content: { type: string; text: string }[] };
        resolvedText = result.content?.[0]?.text ?? "";
      } catch (e) {
        errorMsg = (e as Error).message ?? "";
      }
      const haystack = (resolvedText ?? "") + " " + (errorMsg ?? "");
      // The override won iff: we did NOT receive env-location's well-known
      // tag (which auto-inject would have produced) AND we received either
      // the bogus id echoed back or an upstream access/auth failure.
      const overwritten = haystack.includes(envWellKnownTag);
      const upstreamRejected =
        haystack.includes(bogus) ||
        /does not have access|not authorized|invalid.*location|unauthorized/i.test(
          haystack,
        );
      const ok = !overwritten && upstreamRejected;
      record(
        "override-wins: user-supplied locationId reaches upstream (auto-inject does not overwrite)",
        ok,
        ok
          ? "upstream rejected bogus override (proves user value reached upstream, not env-overwritten)"
          : overwritten
            ? "FAIL: env-location tag returned — auto-inject silently overwrote user value"
            : `inconclusive; haystack first 240: ${haystack.slice(0, 240)}`,
      );
    }

    // v1.1.3 — Positive: contacts.search filters now reach upstream.
    // Pre-v1.1.3 the upstream wrapper dropped `filters` on the floor; with
    // a never-existing tag in the filter, the result MUST be 0 contacts.
    // If filters were silently dropped, we'd get the location's full first
    // page instead.
    {
      const noSuchTag = "v113-probe-no-such-tag-zzz";
      const result = (await a.request("tools/call", {
        name: "ghl-contacts-reader",
        arguments: {
          selectSchema: {
            operation: "search",
            params: { filters: { tags: [noSuchTag] }, pageLimit: 50 },
          },
        },
      })) as { content: { type: string; text: string }[] };
      const text = result.content?.[0]?.text ?? "";
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      const contacts =
        (parsed &&
          typeof parsed === "object" &&
          (parsed as { contacts?: unknown[] }).contacts) ||
        [];
      const ok = Array.isArray(contacts) && contacts.length === 0;
      record(
        "v1.1.3 contacts.search filters honored (tag-not-exists → 0 results)",
        ok,
        ok
          ? "filters reached upstream (0 results for impossible tag)"
          : `expected 0 contacts; got ${Array.isArray(contacts) ? contacts.length : "non-array"}; first 200: ${text.slice(0, 200)}`,
      );
    }

    // v1.1.3 — Positive: contacts.search pageLimit:1 honored (proves we
    // forward pageLimit to upstream, not silently capping at 25).
    {
      const result = (await a.request("tools/call", {
        name: "ghl-contacts-reader",
        arguments: {
          selectSchema: {
            operation: "search",
            params: { pageLimit: 1 },
          },
        },
      })) as { content: { type: string; text: string }[] };
      const text = result.content?.[0]?.text ?? "";
      let parsed: { contacts?: unknown[] } | null = null;
      try {
        parsed = JSON.parse(text) as { contacts?: unknown[] };
      } catch {
        parsed = null;
      }
      const contacts = parsed?.contacts ?? [];
      const ok = Array.isArray(contacts) && contacts.length === 1;
      record(
        "v1.1.3 contacts.search pageLimit:1 honored (returns exactly 1)",
        ok,
        ok
          ? "pageLimit reached upstream"
          : `expected 1 contact; got ${Array.isArray(contacts) ? contacts.length : "non-array"}`,
      );
    }

    // v1.1.3 — Positive: survey.list-submissions hits the correct endpoint
    // (axios bypass). Pre-v1.1.3 this returned 404 from the wrong upstream
    // URL. Now we expect a clean { submissions, meta } envelope.
    {
      const result = (await a.request("tools/call", {
        name: "ghl-survey-reader",
        arguments: {
          selectSchema: {
            operation: "list-submissions",
            params: { limit: 5 },
          },
        },
      })) as { content: { type: string; text: string }[] };
      const text = result.content?.[0]?.text ?? "";
      const ok =
        text.includes('"submissions"') &&
        text.includes('"meta"') &&
        !text.toLowerCase().includes("cannot get") &&
        !text.includes("404");
      record(
        "v1.1.3 survey.list-submissions hits correct GHL v2 URL (no 404)",
        ok,
        ok
          ? "envelope returned"
          : `expected submissions+meta envelope; got: ${text.slice(0, 240)}`,
      );
    }

    // Negative — unknown op (AC-4.3, AC-8.3)
    {
      const err = await expectThrow(
        a.request("tools/call", {
          name: NEGATIVE_TEST_ROUTER,
          arguments: { selectSchema: { operation: "fly-to-the-moon" } },
        }),
      );
      const msg = err.message;
      const missing = NEGATIVE_TEST_VALID_OPS.filter((op) => !msg.includes(op));
      const ok = missing.length === 0;
      record(
        `unknown operation returned MethodNotFound listing ${NEGATIVE_TEST_VALID_OPS.length} ops`,
        ok,
        ok
          ? "all valid ops listed"
          : `missing: ${missing.join(", ")}; got: ${msg.slice(0, 200)}`,
      );
    }
  } finally {
    await a.close();
  }

  // ─── Server B: GHL_TOOL_CATEGORIES=calendars (env-filter assertion) ─
  const b = new McpStdioClient({ GHL_TOOL_CATEGORIES: "calendars" });
  try {
    await b.initialize();
    const result = (await b.request("tools/list", {})) as {
      tools: { name: string }[];
    };
    const names = result.tools.map((t) => t.name).sort();
    const expected = [
      "ghl-calendars-reader",
      "ghl-calendars-updater",
      "ghl-toolkit-help",
    ].sort();
    const toolsOk =
      names.length === expected.length &&
      names.every((n, i) => n === expected[i]);
    const stderrOk = b.stderr.includes(EXPECTED_BOOT_LOG_PREFIX);
    record(
      `env-filter (GHL_TOOL_CATEGORIES=calendars) registered ${expected.length} tools, stderr line matched`,
      toolsOk && stderrOk,
      toolsOk && stderrOk
        ? `tools=${expected.length}, stderr ok`
        : `tools=[${names.join(", ")}], stderrHasPrefix=${stderrOk}; stderr first 300: ${b.stderr.slice(
            0,
            300,
          )}`,
    );
  } finally {
    await b.close();
  }

  summarizeAndExit();
}

function summarizeAndExit(): never {
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) {
    // eslint-disable-next-line no-console
    console.log("[probe] All assertions passed.");
    process.exit(0);
  }
  // eslint-disable-next-line no-console
  console.log(`[probe] ${failed.length} assertion(s) failed.`);
  process.exit(1);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[probe] unhandled error:", err);
  process.exit(1);
});
