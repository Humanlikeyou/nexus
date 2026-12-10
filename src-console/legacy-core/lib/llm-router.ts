/**
 * LLM Router — TypeScript helpers for cost estimation and provider utilities.
 * Mirrors the pricing tables and token estimation logic in llm_router.rs.
 */

import type { ComputeMode, LlmRouterConfig, RouterResponse } from "./types";

// ─── Token estimation ─────────────────────────────────────────────────────────
/** Rough estimate: ~1 token per 4 characters. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ─── Config builder ───────────────────────────────────────────────────────────
/** Build a RouterConfig from NexusConfig (with sensible defaults). */
export const DEFAULT_OLLAMA_MODEL = "qwen3.6-35b-uncensored:latest";
/** Compute mode "amara": every call goes to the Amara Router, which picks fast or deep. */
export const DEFAULT_COMPUTE_MODE: ComputeMode = "amara";

export function buildRouterConfig(cfg: {
  compute_mode?: string | null;
  llm_ollama_model?: string | null;
  llm_anthropic_model?: string | null;
  llm_token_threshold?: number | null;
  llm_daily_cap_usd?: number | null;
  llm_per_task_cap_usd?: number | null;
  llm_show_cost_estimate?: boolean | null;
  amara_router_url?: string | null;
}): LlmRouterConfig {
  return {
    // Default: the Amara Router (local models only unless Claude is explicitly allowed).
    // The retired OpenClaw "gateway" mode (saved by older builds) maps to local.
    mode: cfg.compute_mode === "gateway" ? "local" : ((cfg.compute_mode as ComputeMode) ?? DEFAULT_COMPUTE_MODE),
    ollama_model: cfg.llm_ollama_model ?? DEFAULT_OLLAMA_MODEL,
    anthropic_model: cfg.llm_anthropic_model ?? "claude-haiku-4-5-20251001",
    token_threshold: cfg.llm_token_threshold ?? 8000,
    daily_cap_usd: cfg.llm_daily_cap_usd ?? 5.0,
    per_task_cap_usd: cfg.llm_per_task_cap_usd ?? 0.10,
    show_cost_estimate: cfg.llm_show_cost_estimate ?? true,
    router_url: cfg.amara_router_url ?? null,
  };
}

/** Session-log provider/model for a router reply: the tier stands in for the model name. */
export function tierSource(resp: Pick<RouterResponse, "tier">): { provider: string; model: string } {
  return { provider: resp.tier === "claude" ? "anthropic" : "ollama", model: resp.tier };
}
