import { describe, expect, it } from "@effect/vitest";

import { GROK_COST_USD_TICKS_PER_DOLLAR, parseGrokLine } from "./grokTranscriptUsage.ts";

describe("parseGrokLine", () => {
  function turnCompleted(overrides?: {
    sessionId?: string;
    promptId?: string;
    timestamp?: number;
    agentTimestampMs?: number;
    usage?: Record<string, unknown>;
    modelUsage?: Record<string, Record<string, unknown>> | null;
  }): string {
    const modelUsage =
      overrides && "modelUsage" in overrides
        ? overrides.modelUsage
        : {
            "grok-4.5-build": {
              inputTokens: 20_272,
              outputTokens: 272,
              totalTokens: 20_544,
              cachedReadTokens: 11_264,
              cacheCreationTokens: 0,
              reasoningTokens: 180,
              costUsdTicks: 230_272_000,
            },
          };

    return JSON.stringify({
      timestamp: overrides?.timestamp ?? 1_786_372_566,
      method: "_x.ai/session/update",
      params: {
        sessionId: overrides?.sessionId ?? "019fec1a-12f7-72f2-9b1f-7778a00aea3c",
        update: {
          sessionUpdate: "turn_completed",
          prompt_id: overrides?.promptId ?? "prompt-1",
          stop_reason: "end_turn",
          usage: {
            inputTokens: 20_272,
            outputTokens: 272,
            totalTokens: 20_544,
            cachedReadTokens: 11_264,
            cacheCreationTokens: 0,
            reasoningTokens: 180,
            costUsdTicks: 230_272_000,
            ...(modelUsage === null ? {} : { modelUsage }),
            ...overrides?.usage,
          },
        },
        _meta: {
          eventId: "event-1",
          agentTimestampMs: overrides?.agentTimestampMs ?? 1_786_372_566_485,
        },
      },
    });
  }

  it("keeps turn usage when per-model entries contain only zero counters", () => {
    const modelUsage = { "grok-4.5": { inputTokens: 0, outputTokens: 0 } };
    expect(parseGrokLine(turnCompleted({ modelUsage }))).toEqual(
      parseGrokLine(turnCompleted({ modelUsage: null })),
    );
  });

  it("extracts per-model totals and provider-reported cost ticks", () => {
    const records = parseGrokLine(turnCompleted());

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record?.provider).toBe("grok");
    expect(record?.model).toBe("grok-4.5-build");
    expect(record?.sessionId).toBe("019fec1a-12f7-72f2-9b1f-7778a00aea3c");
    expect(record?.timestampMs).toBe(1_786_372_566_485);
    expect(record?.totals).toEqual({
      uncachedInputTokens: 20_272 - 11_264,
      cachedInputTokens: 11_264,
      cacheCreationTokens: 0,
      outputTokens: 272,
      reasoningTokens: 180,
    });
    expect(record?.reportedCostUsd).toBeCloseTo(230_272_000 / GROK_COST_USD_TICKS_PER_DOLLAR, 12);
    expect(record?.dedupeKey).toBe(
      "019fec1a-12f7-72f2-9b1f-7778a00aea3c:prompt-1:1786372566485:grok-4.5-build",
    );
  });

  it("emits one record per model when modelUsage has several entries", () => {
    const records = parseGrokLine(
      turnCompleted({
        modelUsage: {
          "grok-4.5": {
            inputTokens: 1000,
            outputTokens: 50,
            cachedReadTokens: 400,
            reasoningTokens: 20,
            costUsdTicks: 50_000_000,
            modelCalls: 8,
          },
          "grok-composer-2.5-fast": {
            inputTokens: 200,
            outputTokens: 30,
            cachedReadTokens: 100,
            reasoningTokens: 0,
            costUsdTicks: 10_000_000,
          },
        },
      }),
    );

    expect(records.map((record) => record.model).toSorted()).toEqual([
      "grok-4.5",
      "grok-composer-2.5-fast",
    ]);
    expect(records.every((record) => record.provider === "grok")).toBe(true);
    expect(records.find((record) => record.model === "grok-4.5")?.reportedCostUsd).toBeCloseTo(
      0.005,
      12,
    );
    expect(records.find((record) => record.model === "grok-4.5")?.modelCalls).toBe(8);
    expect(
      records.find((record) => record.model === "grok-composer-2.5-fast")?.modelCalls,
    ).toBeUndefined();
  });

  it("splits a turn's cost once when a model reports a negative cost", () => {
    const tokens = (outputTokens: number) => ({ inputTokens: 0, outputTokens });
    const records = parseGrokLine(
      turnCompleted({
        usage: { costUsdTicks: GROK_COST_USD_TICKS_PER_DOLLAR },
        modelUsage: {
          negative: { ...tokens(100), costUsdTicks: -1 },
          missing: tokens(300),
          free: { ...tokens(50), costUsdTicks: 0 },
        },
      }),
    );

    expect(records.map((record) => [record.model, record.reportedCostUsd])).toEqual([
      ["negative", 0.25],
      ["missing", 0.75],
      ["free", 0],
    ]);
  });

  it("keeps later turns that reuse a prompt id after the session resumes in a new process", () => {
    const first = parseGrokLine(turnCompleted({ promptId: "t3-xai-prompt-1" }))[0];
    const resumed = parseGrokLine(
      turnCompleted({ promptId: "t3-xai-prompt-1", agentTimestampMs: 1_786_459_000_000 }),
    )[0];
    const copied = parseGrokLine(turnCompleted({ promptId: "t3-xai-prompt-1" }))[0];

    expect(resumed?.dedupeKey).not.toBe(first?.dedupeKey);
    expect(copied?.dedupeKey).toBe(first?.dedupeKey);
  });
});

describe("parseGrokLine adapter captures", () => {
  /** An ACP update persisted by the Grok adapter: no `sessionUpdate` marker. */
  function grokLine(
    overrides: {
      costIsPartial?: boolean;
      costUsdTicks?: number;
      modelUsage?: Record<string, Record<string, unknown>>;
    } = {},
  ): string {
    return JSON.stringify({
      timestamp: 1_784_068_256,
      method: "_x.ai/session/update",
      params: {
        sessionId: "019f62c1-26b5-7c51-85a5-526cbc9c4449",
        _meta: {
          eventId: "019f62c1-26b5-7c51-85a5-526cbc9c4449-46",
          agentTimestampMs: 1_784_068_256_563,
        },
        update: {
          usage: {
            costIsPartial: overrides.costIsPartial,
            costUsdTicks: overrides.costUsdTicks,
            modelUsage: overrides.modelUsage ?? {
              "grok-4.5": {
                inputTokens: 13_887,
                cachedReadTokens: 11_264,
                cacheCreationTokens: 64,
                outputTokens: 49,
                reasoningTokens: 33,
                modelCalls: 2,
                costUsdTicks: 111_720_000,
              },
            },
          },
        },
      },
    });
  }

  it("extracts inclusive input, exact cost ticks, model calls, and event identity", () => {
    const [record] = parseGrokLine(grokLine());

    expect(record?.provider).toBe("grok");
    expect(record?.model).toBe("grok-4.5");
    expect(record?.timestampMs).toBe(1_784_068_256_563);
    expect(record?.totals).toEqual({
      uncachedInputTokens: 2_559,
      cachedInputTokens: 11_264,
      cacheCreationTokens: 64,
      outputTokens: 49,
      reasoningTokens: 33,
    });
    expect(record?.recordCount).toBe(2);
    expect(record?.reportedCostUsd).toBeCloseTo(0.011172, 9);
    expect(record?.dedupeKey).toContain("019f62c1-26b5-7c51-85a5-526cbc9c4449-46");
  });

  it("counts model calls per model row", () => {
    const records = parseGrokLine(
      grokLine({
        modelUsage: {
          "grok-build": { inputTokens: 100, outputTokens: 10, modelCalls: 1, costUsdTicks: 1e7 },
          "grok-build-fast": {
            inputTokens: 200,
            outputTokens: 20,
            modelCalls: 3,
            costUsdTicks: 2e7,
          },
        },
      }),
    );

    expect(records.map((record) => record.reportedCostUsd)).toEqual([0.001, 0.002]);
    expect(records.map((record) => record.recordCount)).toEqual([1, 3]);
  });

  it("does not present a partial provider cost as complete", () => {
    const [record] = parseGrokLine(grokLine({ costIsPartial: true }));
    expect(record?.reportedCostUsd).toBeNull();
  });

  it("does not deduplicate identity-less updates by their payload", () => {
    const parsed = JSON.parse(grokLine()) as {
      params: { sessionId?: string; _meta?: { eventId?: string } };
    };
    delete parsed.params.sessionId;
    delete parsed.params._meta;

    const [record] = parseGrokLine(JSON.stringify(parsed));

    expect(record?.dedupeKey).toBeNull();
  });
});
