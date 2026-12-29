import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { tool } from "langchain";
import { z } from "zod";
import { ANALYZE_RESEARCH_TOOL_NAME } from "../constants";
import { buildAnalysisSystemPrompt } from "../prompts";
import type { ResearchRunState } from "./run-state";

const MAX_ANALYSES_PER_RUN = 2;
const MAX_SOURCES_IN_PROMPT = 10;
const MAX_EXCERPT_CHARS = 900;

export const analyzeResearchInputSchema = z.object({
  focus: z
    .string()
    .min(3)
    .max(400)
    .describe(
      "The specific question or comparison to analyse using the sources already collected this turn, e.g. 'Compare LangChain and LlamaIndex on tool calling, ecosystem and learning curve'.",
    ),
});

export type AnalyzeResearchInput = z.infer<typeof analyzeResearchInputSchema>;

/** Shape returned by the analysis model (all fields required for Gemini JSON schema). */
const analysisResultSchema = z.object({
  overview: z
    .string()
    .describe("Two to four sentences summarising what the collected sources say about the focus."),
  key_findings: z
    .array(
      z.object({
        statement: z.string().describe("One specific finding supported by the cited sources."),
        source_ids: z.array(z.string()).describe("Ids such as S1 that support the finding."),
      }),
    )
    .describe("The most important facts from the excerpts, each tied to source ids."),
  points_of_agreement: z
    .array(
      z.object({
        statement: z.string().describe("Something at least two distinct sources agree on."),
        source_ids: z.array(z.string()).describe("Ids of the agreeing sources (at least two)."),
      }),
    )
    .describe("Points where multiple sources agree."),
  differences: z
    .array(
      z.object({
        topic: z.string().describe("Short label for the issue."),
        description: z.string().describe("How the sources differ or conflict on this issue."),
        source_ids: z.array(z.string()).describe("Ids of the sources involved."),
      }),
    )
    .describe("Points where sources differ or conflict."),
  information_gaps: z
    .array(z.string())
    .describe("Important aspects of the focus that the excerpts do not cover."),
});

export interface AnalyzeResearchToolOptions {
  state: ResearchRunState;
  /** Lazily provides the chat model used for the analysis call. */
  getModel: () => BaseChatModel;
}

function cleanSourceIds(ids: unknown, validIds: Set<string>): string[] {
  if (!Array.isArray(ids)) return [];
  const cleaned: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim().toUpperCase();
    if (validIds.has(id) && !cleaned.includes(id)) {
      cleaned.push(id);
    }
  }
  return cleaned;
}

function cleanStatement(value: unknown, maxLength = 400): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

/**
 * Research / analysis tool.
 *
 * Runs a separate, structured LangChain model call over the sources that the
 * agent has already collected in this turn. It never fetches new data and every
 * returned claim is checked against the captured source ids, so the tool cannot
 * introduce fabricated citations.
 */
export function createAnalyzeResearchTool({
  state,
  getModel,
}: AnalyzeResearchToolOptions) {
  return tool(
    async ({ focus }: AnalyzeResearchInput): Promise<string> => {
      const sources = Array.from(state.sources.values());

      if (sources.length === 0) {
        return JSON.stringify({
          error: "no_sources",
          message:
            "No sources have been collected yet in this turn. Call web_search first, then use analyze_research.",
        });
      }

      if (state.analysisCount >= MAX_ANALYSES_PER_RUN) {
        return JSON.stringify({
          error: "analysis_limit_reached",
          message:
            "analyze_research has already been run for this turn. Use the previous analysis together with the original search results, or write the answer now.",
        });
      }

      const usable = sources
        .filter((source) => source.snippet && source.snippet.trim().length > 0)
        .slice(0, MAX_SOURCES_IN_PROMPT);

      if (usable.length === 0) {
        return JSON.stringify({
          error: "no_content",
          message:
            "The collected sources have no usable excerpts to analyse. Use the original web_search results directly.",
        });
      }

      const validIds = new Set(sources.map((source) => source.id));
      const corpus = usable
        .map((source) => {
          const excerpt =
            source.snippet && source.snippet.length > MAX_EXCERPT_CHARS
              ? `${source.snippet.slice(0, MAX_EXCERPT_CHARS)}…`
              : source.snippet ?? "";
          return `[${source.id}] ${source.title} — ${source.domain}\nURL: ${source.url}\nExcerpt: ${excerpt || "(no excerpt available)"}`;
        })
        .join("\n\n---\n\n");

      const cleanFocus = focus.replace(/\s+/g, " ").trim().slice(0, 400);
      state.analysisCount += 1;

      try {
        const extractor = getModel().withStructuredOutput(analysisResultSchema, {
          method: "jsonSchema",
        });

        const raw = await extractor.invoke([
          new SystemMessage(buildAnalysisSystemPrompt()),
          new HumanMessage(
            `Focus for the analysis:\n${cleanFocus}\n\nCollected sources (${usable.length} of ${sources.length}):\n\n${corpus}\n\nProduce the structured analysis using only these excerpts. Cite source ids exactly as shown in brackets.`,
          ),
        ]);

        const parsed = analysisResultSchema.safeParse(raw);
        if (!parsed.success) {
          return JSON.stringify({
            error: "analysis_failed",
            message:
              "The analysis step returned an invalid result. Synthesize the answer yourself from the original web_search results.",
          });
        }

        const data = parsed.data;
        let removed = 0;

        const keyFindings = data.key_findings
          .map((item) => ({
            statement: cleanStatement(item.statement),
            source_ids: cleanSourceIds(item.source_ids, validIds),
          }))
          .filter((item) => {
            const keep = item.statement.length > 0 && item.source_ids.length > 0;
            if (!keep) removed += 1;
            return keep;
          })
          .slice(0, 10);

        const agreements = data.points_of_agreement
          .map((item) => ({
            statement: cleanStatement(item.statement),
            source_ids: cleanSourceIds(item.source_ids, validIds),
          }))
          .filter((item) => {
            // An agreement needs at least two distinct, real sources.
            const keep = item.statement.length > 0 && item.source_ids.length >= 2;
            if (!keep) removed += 1;
            return keep;
          })
          .slice(0, 6);

        const differences = data.differences
          .map((item) => ({
            topic: cleanStatement(item.topic, 120),
            description: cleanStatement(item.description),
            source_ids: cleanSourceIds(item.source_ids, validIds),
          }))
          .filter((item) => {
            const keep =
              item.topic.length > 0 &&
              item.description.length > 0 &&
              item.source_ids.length > 0;
            if (!keep) removed += 1;
            return keep;
          })
          .slice(0, 6);

        const gaps = data.information_gaps
          .map((gap) => cleanStatement(gap, 300))
          .filter(Boolean)
          .slice(0, 6);

        return JSON.stringify({
          focus: cleanFocus,
          sources_analyzed: usable.length,
          overview: cleanStatement(data.overview, 800),
          key_findings: keyFindings,
          points_of_agreement: agreements,
          differences,
          information_gaps: gaps,
          unsupported_items_removed: removed,
          note: "This analysis only organises the collected excerpts. Verify each point against the original web_search results before citing, and use only source ids that appear in those results.",
        });
      } catch {
        return JSON.stringify({
          error: "analysis_failed",
          message:
            "The analysis step failed. Continue by synthesizing the answer yourself from the original web_search results.",
        });
      }
    },
    {
      name: ANALYZE_RESEARCH_TOOL_NAME,
      description:
        "Organise and analyse the web sources already collected in this turn. Returns key findings, points of agreement, differences between sources, and information gaps, each tied to collected source ids. Use it after one or more web_search calls for comparisons, synthesis, or research reports. It cannot fetch new information; call web_search first. Never invents sources: claims without a valid collected source are discarded.",
      schema: analyzeResearchInputSchema,
    },
  );
}
