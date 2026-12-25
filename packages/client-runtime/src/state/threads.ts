import type {
  EnvironmentId as EnvironmentIdType,
  ThreadId as ThreadIdType,
} from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";

import { parseThreadKey, threadKey } from "./entities.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "./threadState.ts";

export function createEnvironmentThreadStateAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentThreads.EnvironmentThreads | R, E>,
) {
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return runtime
      .atom(
        Stream.unwrap(
          Effect.map(EnvironmentThreads.EnvironmentThreads, (threads) => threads.changes(ref)),
        ),
        { initialValue: EMPTY_ENVIRONMENT_THREAD_STATE },
      )
      .pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-thread-state:${key}`));
  });

  return {
    stateAtom: (environmentId: EnvironmentIdType, threadId: ThreadIdType) =>
      family(threadKey({ environmentId, threadId })),
  };
}

/**
 * Fork (MT Code): per-thread capability gate for externally backed threads
 * (Pi external sessions). Orchestration-v2 threads carry no backing, so they
 * allow every action except Pi streaming behaviors.
 * NEEDS PORT: external backings were carried on the deleted v1 thread shell.
 */
export type ThreadCapabilityAction =
  | "send"
  | "attachments"
  | "steer"
  | "followUp"
  | "interrupt"
  | "stop"
  | "rename"
  | "archive"
  | "settle"
  | "unsettle"
  | "delete"
  | "changeModel"
  | "changeRuntimeMode"
  | "changeInteractionMode"
  | "checkpoints"
  | "lifecycle"
  | "approval"
  | "userInput";

type BackedThreadCapability = Exclude<
  ThreadCapabilityAction,
  "steer" | "followUp" | "lifecycle" | "approval" | "userInput"
>;

export interface ThreadCapabilityBacking {
  readonly capabilities: {
    readonly streamingBehaviors: ReadonlyArray<string>;
  } & { readonly [K in BackedThreadCapability]?: boolean };
}

export function threadAllows(
  thread: { readonly backing?: ThreadCapabilityBacking | null | undefined },
  action: ThreadCapabilityAction,
): boolean {
  const backing = thread.backing ?? undefined;
  if (action === "steer" || action === "followUp") {
    // Streaming behaviors belong to external backings (Pi). Internal threads
    // queue or steer through their own turn flow, and the server rejects the
    // field for them.
    return backing?.capabilities.streamingBehaviors.includes(action) === true;
  }
  if (backing === undefined) return true;
  if (action === "lifecycle" || action === "approval" || action === "userInput") {
    return false;
  }
  return backing.capabilities[action] === true;
}

export { threadErrorText } from "./environmentThreads.ts";
export * as EnvironmentThreads from "./environmentThreads.ts";
export * as ThreadCommandQueue from "./threadCommandQueue.ts";
export * as ThreadShellUpdates from "./threadShellUpdates.ts";
export * from "./archivedThreads.ts";
export * from "./checkpointDiff.ts";
export * as BoundedThreadSnapshotLoader from "./boundedThreadSnapshotHttp.ts";
export * as ThreadHistoryController from "./threadHistoryController.ts";
export type { ThreadHistoryLoadEarlierResult } from "./threadHistoryController.ts";
export * from "./threadHistoryAutoLoad.ts";
export * from "./threadHistoryMerge.ts";
export * from "./threadSnapshotHttp.ts";
export * from "./composerPathSearch.ts";
export * from "./threadCommands.ts";
export * from "./threadFeedback.ts";
export * from "./threadDetail.ts";
export * from "./threadFamilies.ts";
export * from "./olderSettledThreads.ts";
export * from "./threadShell.ts";
export * from "./threadState.ts";
export * from "./threadTagFilter.ts";
export * from "./idleThreadPages.ts";
