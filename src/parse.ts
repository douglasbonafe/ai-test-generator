/**
 * parse.ts
 *
 * Turns raw model output into trusted data. Models wrap JSON and code in
 * markdown fences and drift from the requested schema, so nothing the model
 * returns is used before it passes through here.
 */

import { z } from "zod";
import { UserFlow } from "./types";

const FlowSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, "name must be snake_case"),
  description: z.string().min(1),
  steps: z.array(z.string().min(1)).min(1),
  expectedOutcome: z.string().min(1),
  priority: z.enum(["high", "medium", "low"]),
});

const FlowsResponseSchema = z.object({
  flows: z.array(FlowSchema).min(1, "the model returned no flows"),
});

/** Removes one surrounding markdown fence (```lang ... ```), if present. */
export function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```[\w-]*\s*\n([\s\S]*?)\n?```$/);
  return (fenced ? fenced[1] : trimmed).trim();
}

/**
 * Parses the flow-identification response. Throws with a readable reason when
 * the JSON is malformed, a field is missing or of the wrong type, or two flows
 * share a name (test names are derived from flow names, so they must be unique).
 */
export function parseFlows(raw: string): UserFlow[] {
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFences(raw));
  } catch (err) {
    throw new Error(`flows response is not valid JSON: ${(err as Error).message}`);
  }
  const result = FlowsResponseSchema.safeParse(json);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new Error(`flows response does not match the schema at ${first.path.join(".") || "(root)"}: ${first.message}`);
  }
  const seen = new Set<string>();
  for (const flow of result.data.flows) {
    if (seen.has(flow.name)) throw new Error(`duplicate flow name: ${flow.name}`);
    seen.add(flow.name);
  }
  return result.data.flows;
}
