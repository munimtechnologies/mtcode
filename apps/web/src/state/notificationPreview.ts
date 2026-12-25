import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { ThreadSnapshotLoader } from "@t3tools/client-runtime/state/threads";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadDetailSnapshot } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { connectionAtomRuntime } from "../connection/runtime";

export const completionNotificationSnapshot = createEnvironmentQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "environment-data:thread:completion-notification-snapshot",
    staleTimeMs: 60_000,
    idleTtlMs: 30_000,
    execute: Effect.fn("execute")(function* (input: {
      readonly threadId: ThreadId;
      /** Makes each completed shell state a distinct query cache entry. */
      readonly updatedAt: string;
    }) {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const loader = yield* ThreadSnapshotLoader;
      const prepared = yield* SubscriptionRef.get(supervisor.prepared);
      if (Option.isNone(prepared)) {
        return Option.none<OrchestrationV2ThreadDetailSnapshot>();
      }
      const result = yield* loader.load(prepared.value, input.threadId);
      return result._tag === "present"
        ? Option.some(result.snapshot)
        : Option.none<OrchestrationV2ThreadDetailSnapshot>();
    }),
  },
);
