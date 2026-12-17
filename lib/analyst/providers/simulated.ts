// Simulated analyst (ADR-088): no network, no key and always the same answers, so the
// preview environments and the tests can go through the whole flow. It asks two questions
// and then proposes a sample description; after an owner's comment (ADR-091) it asks
// once more and proposes again. Its token counts approximate a real call (about four
// characters per token), so the spending cap works as it would with a real model.
import type { AnalystContext, AnalystProvider, AnalystTurn, Usage } from "../types.ts";

const LABEL = "(analista simulado)";
/** Stand-in for the size of the real analyst's instructions. */
const INSTRUCTION_TOKENS = 1_500;

const QUESTIONS = [
  "¿Quién va a usar esto y qué problema le resuelve?",
  "¿Cómo sabrás que funciona? Cuéntame qué tendrías que poder hacer al terminar.",
];
const AFTER_COMMENT = "He leído el comentario del propietario. ¿Hay algo más que deba tener en cuenta?";

function tokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function inputTokens(context: AnalystContext): number {
  const text = [context.title, context.body, ...context.messages.map((message) => message.content)].join("\n");
  return INSTRUCTION_TOKENS + tokens(text);
}

function nextTurn(context: AnalystContext): AnalystTurn {
  const lastOwner = context.messages.findLastIndex((message) => message.author === "owner");
  const clientMessages = context.messages.slice(lastOwner + 1).filter((message) => message.author === "client").length;
  if (lastOwner === -1 && clientMessages <= QUESTIONS.length) {
    return { kind: "reply", text: `${QUESTIONS[Math.max(clientMessages - 1, 0)]} ${LABEL}` };
  }
  if (lastOwner !== -1 && clientMessages === 0) return { kind: "reply", text: `${AFTER_COMMENT} ${LABEL}` };
  return {
    kind: "proposal",
    text: `Con lo que me has contado, propongo esta descripción. ${LABEL}`,
    description: {
      scope: `Ejemplo del analista simulado para «${context.title}».`,
      outOfScope: "Todo lo que no figura en «Qué se hará».",
      acceptanceCriteria:
        "El propietario prueba el resultado en el entorno de prueba y comprueba que hace lo descrito.",
    },
  };
}

export class SimulatedProvider implements AnalystProvider {
  readonly model = "simulated";

  async countInputTokens(context: AnalystContext): Promise<number> {
    return inputTokens(context);
  }

  async respond(context: AnalystContext): Promise<{ turn: AnalystTurn; usage: Usage }> {
    const turn = nextTurn(context);
    const output = turn.kind === "proposal" ? `${turn.text}${Object.values(turn.description).join("")}` : turn.text;
    return {
      turn,
      usage: {
        inputTokens: inputTokens(context),
        outputTokens: tokens(output),
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      },
    };
  }
}
