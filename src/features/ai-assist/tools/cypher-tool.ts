import type { AiToolDefinition } from "../../../../shared/ai-protocol";

export const CYPHER_TOOL_NAME = "draft_cypher";

export const cypherTool: AiToolDefinition = {
  name: CYPHER_TOOL_NAME,
  description:
    "Draft one read-only Kuzu Cypher query that answers the user's question. The draft is placed in the query editor for the user to review and run; it is not executed.",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "A single read-only Kuzu Cypher statement, using only tables and properties from the schema",
      },
      explanation: {
        type: "string",
        description: "One sentence saying what the query returns",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
};
