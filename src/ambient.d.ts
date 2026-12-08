/**
 * Ambient type declarations for the upstream `ghl-mcp-upstream` package.
 *
 * The upstream is JS-only (no .d.ts shipped) and exports its tools as deep
 * imports under `dist/`. We declare only the surface this project actually
 * uses: GHLApiClient + CalendarTools.executeTool. If a future slice needs
 * additional categories (ContactTools, etc.), extend this file.
 */

declare module "ghl-mcp-upstream/dist/clients/ghl-api-client.js" {
  export interface GHLConfig {
    accessToken: string;
    baseUrl: string;
    version: string;
    locationId: string;
  }
  /** Wrapped response shape returned by every client method. */
  export interface ClientResponse<T = unknown> {
    success: boolean;
    data?: T;
    error?: { message?: string; statusCode?: number };
  }
  /**
   * Search-contacts param surface — what the api-client method actually
   * supports (vs. what the broken contact-tools wrapper exposes).
   * Used by routers/contacts.ts to bypass the wrapper for `search` op.
   */
  export interface SearchContactsParams {
    locationId?: string;
    query?: string;
    pageLimit?: number;
    limit?: number;
    startAfterId?: string;
    startAfter?: number;
    filters?: {
      email?: string;
      phone?: string;
      tags?: string[];
      dateAdded?: { startDate?: string; endDate?: string };
      [k: string]: unknown;
    };
  }
  /**
   * Minimal axios-shaped surface we use directly. Not a full Axios import
   * dependency — just the call signatures for `get` and `post`.
   */
  export interface AxiosLike {
    get<T = unknown>(
      url: string,
      config?: { params?: Record<string, unknown> },
    ): Promise<{ status: number; data: T }>;
    post<T = unknown>(
      url: string,
      body?: unknown,
      config?: {
        params?: Record<string, unknown>;
        headers?: Record<string, string>;
        timeout?: number;
      },
    ): Promise<{ status: number; data: T }>;
  }
  export class GHLApiClient {
    constructor(config: GHLConfig);
    /** v1.1.3 — direct axios for ops where upstream's wrapper is broken. */
    readonly axiosInstance: AxiosLike;
    getConfig(): GHLConfig;
    /** v1.1.3 — bypasses broken contact-tools.searchContacts wrapper. */
    searchContacts(params: SearchContactsParams): Promise<ClientResponse>;
    /**
     * v1.1.5 — social reads called on the client, not SocialMediaTools: the
     * tool class reads `data.accounts` / `data.posts` / `data.post`, but the
     * API nests each under `results`. `data` is the raw response body.
     */
    getSocialAccounts(): Promise<{ success: boolean; data: unknown }>;
    searchSocialPosts(
      body: Record<string, unknown>,
    ): Promise<{ success: boolean; data: unknown }>;
    getSocialPost(postId: string): Promise<{ success: boolean; data: unknown }>;
    /**
     * v1.1.6: POST /blogs/posts, called on the client: BlogTools reads
     * `data.data._id` and throws after a successful write (#26).
     */
    createBlogPost(
      body: Record<string, unknown>,
    ): Promise<{ success: boolean; data: unknown }>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/calendar-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class CalendarTools {
    constructor(client: GHLApiClient);
    /**
     * Returns whatever the underlying upstream method returns. We pass it
     * through verbatim and serialize at the router boundary.
     */
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/contact-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class ContactTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/conversation-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class ConversationTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/opportunity-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class OpportunityTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/location-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class LocationTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/workflow-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class WorkflowTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: WorkflowTools uses `executeWorkflowTool`, NOT `executeTool`.
     * Per CLAUDE.md "Common pitfalls" — verify per upstream class.
     */
    executeWorkflowTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

// ─── Slice 7 (GTM) ──────────────────────────────────────────────────────

declare module "ghl-mcp-upstream/dist/tools/social-media-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class SocialMediaTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/email-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class EmailTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/email-isv-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class EmailISVTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/survey-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class SurveyTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: SurveyTools uses `executeSurveyTool`, NOT `executeTool` (quirk).
     */
    executeSurveyTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/invoices-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class InvoicesTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: InvoicesTools uses `handleToolCall`, NOT `executeTool` (quirk).
     */
    handleToolCall(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

// ─── Slice 8 (Revenue) ──────────────────────────────────────────────────

declare module "ghl-mcp-upstream/dist/tools/products-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class ProductsTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: ProductsTools uses `executeProductsTool`, NOT `executeTool` (quirk).
     */
    executeProductsTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/payments-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class PaymentsTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: PaymentsTools uses `handleToolCall`, NOT `executeTool` (quirk).
     */
    handleToolCall(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/store-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class StoreTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: StoreTools uses `executeStoreTool`, NOT `executeTool` (quirk).
     */
    executeStoreTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

// ─── Slice 9 (Content) ──────────────────────────────────────────────────

declare module "ghl-mcp-upstream/dist/tools/blog-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class BlogTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/media-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class MediaTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

// ─── Slice 10 (Custom Data) ─────────────────────────────────────────────

declare module "ghl-mcp-upstream/dist/tools/custom-field-v2-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class CustomFieldV2Tools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: CustomFieldV2Tools uses `executeCustomFieldV2Tool` (quirk).
     */
    executeCustomFieldV2Tool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/object-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class ObjectTools {
    constructor(client: GHLApiClient);
    executeTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  }
}

declare module "ghl-mcp-upstream/dist/tools/association-tools.js" {
  import { GHLApiClient } from "ghl-mcp-upstream/dist/clients/ghl-api-client.js";
  export class AssociationTools {
    constructor(client: GHLApiClient);
    /**
     * NOTE: AssociationTools uses `executeAssociationTool` (quirk).
     */
    executeAssociationTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}
