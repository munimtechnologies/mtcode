import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

layer("055_OrchestrationV2", (it) => {
  it.effect("keeps released migrations contiguous", () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        migrationManifest.map(([id]) => id),
        Array.from({ length: 201 }, (_, index) => index + 1),
      );
    }),
  );

  // MT Code registers upstream's 055/056 as fork ids 64/65 after the fork's own
  // migrations; 63 is the last schema MT Code released before the V2 engine.
  it.effect("upgrades released schema 63 through the latest migrations", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 63 });

      const executed = yield* runMigrations();
      assert.deepStrictEqual(executed, [
        [64, "OrchestrationV2"],
        [65, "RemoveRedundantProjectionIndexes"],
        [66, "ScheduledTaskWebhooks"],
        [67, "WebhookRelayDeliveries"],
        [68, "McpAppModelContext"],
        [69, "ThreadSnapshotWindowIndexes"],
        [70, "PullRequestReviewGuides"],
        [71, "ThreadFailureLookupIndex"],
        [72, "DropUnusedV1Projections"],
        [73, "CanonicalizeThreadPullRequestLinks"],
        [74, "CodexUsageNativeTurnIndex"],
        [75, "RepairClientSettlementTimestamps"],
        [76, "WebhookDedupe"],
        [77, "ShellStopRequestIndex"],
        [78, "ThreadMessageSearch"],
        [79, "PeerLinks"],
        [80, "PeerLinkFence"],
        [81, "WaitingLinkRequestIndex"],
        [82, "ActiveTurnItemIndexes"],
        [83, "ExcludeAttachmentPlaceholdersFromSearch"],
        [84, "SubagentDeliveryState"],
        [85, "ProjectionProjectsPinArchive"],
        [86, "RepairBooleanSettledOverride"],
        [87, "DropOrchestrationEventCorrelationIndex"],
        [88, "DelegatedRecoveryIndexes"],
        [89, "ScheduledTaskThreadMode"],
        [90, "ProjectionMessageSearchText"],
        [91, "TurnItemConversationIndex"],
        [92, "CommandReadIndexes"],
        [93, "LastExecutedRunIndex"],
        [94, "TurnItemCounts"],
        [95, "QueuedTurnInputIndex"],
        [96, "ProjectionProjectsCustomTitle"],
        [97, "TurnItemTypeStatusIndex"],
        [98, "ShellThreadReadIndexes"],
        [99, "AuthConnectDevices"],
        [100, "AuthConnectDeniedRequests"],
        [101, "QueuedTurnInputIndexJsonValid"],
        [102, "ProviderTurnAttemptIndex"],
        [103, "TurnItemMessageOrdinalIndex"],
        [104, "TurnItemInlineWorkOutput"],
        [105, "RepairStaleTitleRegeneration"],
        [106, "IssueTrackerBindings"],
        [107, "ActiveShellIndexIndexes"],
        [108, "BackgroundRecoveryIndexes"],
        [109, "TurnStartReadIndexes"],
        [110, "DelegatedTaskReadIndexes"],
        [111, "ThreadItemCounts"],
        [112, "IssueTrackerAdditionalScopes"],
        [113, "ProjectionProjectsTrackedFolders"],
        [114, "TaskFolders"],
        [115, "WorktreePathKeyIndex"],
        [116, "DeferredSlashCommandIndex"],
        [117, "AgentFeedback"],
        [118, "IssueTrackerAccounts"],
        [119, "Workflows"],
        [120, "SupersededRunAttemptIndex"],
        [121, "LayoutCommandApprovals"],
        [122, "WorkflowSkippedRuns"],
        [123, "WorkflowRunIndexes"],
        [124, "WorkflowRunTags"],
        [125, "ForkHistoryMembership"],
        [126, "WorkflowMailSender"],
        [127, "WorkflowPools"],
        [128, "WorkflowRunSubject"],
        [129, "PeerLinkReachabilityErrors"],
        [130, "AgentFeedbackErrorCode"],
        [131, "WorkflowOpenedRunReceipts"],
        [132, "WorkflowRunTagIndex"],
        [133, "PullRequestThreadIndex"],
        [134, "WorkflowRunReferenceLookup"],
        [135, "ScheduledTaskPendingOutcome"],
        [136, "ScheduledRunPromptIndex"],
        [137, "RunRestartContinuationIndex"],
        [138, "PendingSettleScripts"],
        [139, "CleanMessageSearchIndex"],
        [140, "WorkflowRunResultPreviews"],
        [141, "DropCommandReceiptSequenceIndex"],
        [142, "StripStoredToolOutputImageBytes"],
        [143, "RefreshLinkLabelSearchText"],
        [144, "ScheduledTaskGateScript"],
        [145, "DropUnusedNodeAndTurnItemIndexes"],
        [146, "EffectClaimIndex"],
        [147, "ActiveShellIndexDelegatedFrom"],
        [148, "TurnItemFoldPlanningIndexes"],
        [149, "LimitRecoveryWakeIndex"],
        [150, "PendingHandoffIndex"],
        [151, "ThreadWorktreeLookupIndex"],
        [152, "IssueThreadIndex"],
        [153, "ScheduledTaskSendMode"],
        [154, "SubagentResultTransferIndex"],
        [155, "EffectOutboxPruneIndex"],
        [156, "WorkflowStepThreadIndex"],
        [157, "HomeWidgets"],
        [158, "HomeWidgetInlineWorkOutput"],
        [159, "ActiveThreadGroupIndex"],
        [160, "WebhookTaskDueIndex"],
        [161, "GuestShareLookupIndex"],
        [162, "RunUpdatedEventIndex"],
        [163, "WorkflowRunsByWorkflowIndex"],
        [164, "WorkflowExpiryIndexes"],
        [165, "WorkflowRunningStepIndex"],
        [166, "FreshContextRunIndex"],
        [167, "WorkflowRunsParentWaitIndex"],
        [168, "LiveRunForkIndex"],
        [169, "ProjectSettledThreadsIndex"],
        [170, "TimelineHistoryReadIndexes"],
        [171, "LegacyCommandReceiptsIndex"],
        [172, "ThreadMessageCjkSearch"],
        [173, "ProviderThreadNativeIdIndex"],
        [174, "ProviderTurnUsageIndex"],
        [175, "PendingMergeBackTransferIndex"],
        [176, "RemoteDelegatedTaskIndex"],
        [177, "TurnPlanningIndexes"],
        [178, "LiveWindowReadIndexes"],
        [179, "TaskFolderBaseBranch"],
        [180, "DeletedThreadWorktreeIndex"],
        [181, "PullRequestWatchCandidateIndex"],
        [182, "RemoteResultIndex"],
        [183, "DeletedThreadIndex"],
        [184, "RunProviderInstanceIndex"],
        [185, "WorkflowStepThreadIndexes"],
        [186, "ProviderAutoUpdateReleases"],
        [187, "ScheduledTaskCreatedFrom"],
        [188, "ContextHandoffWindowIndex"],
        [189, "ScopedMessageSearchThreadTriggers"],
        [190, "RefreshEscapeSearchText"],
        [191, "WorkflowStepMessage"],
        [192, "DeletedThreadCleanupClaims"],
        [193, "LatestAuthoredMessageIndex"],
        [194, "FewerEventIndexWrites"],
        [195, "ResumingMessageIndex"],
        [196, "RunningNativeSubagentIndex"],
        [197, "RefreshMultilineInlineCodeSearchText"],
        [198, "SharedSessionSubagentIndexes"],
        [199, "LaunchNotices"],
        [200, "SubagentThreadIndex"],
        [201, "RunInstanceExecutionOrder"],
      ]);
      assert.deepStrictEqual(yield* runMigrations(), []);

      const migrations = yield* sql<{
        readonly migration_id: number;
        readonly name: string;
      }>`
        SELECT migration_id, name
        FROM effect_sql_migrations
        WHERE migration_id >= 62
        ORDER BY migration_id
      `;
      assert.deepStrictEqual(migrations, [
        { migration_id: 62, name: "ProjectionThreadTurnQueueRecurrence" },
        { migration_id: 63, name: "PullRequestFilesViewed" },
        { migration_id: 64, name: "OrchestrationV2" },
        { migration_id: 65, name: "RemoveRedundantProjectionIndexes" },
        { migration_id: 66, name: "ScheduledTaskWebhooks" },
        { migration_id: 67, name: "WebhookRelayDeliveries" },
        { migration_id: 68, name: "McpAppModelContext" },
        { migration_id: 69, name: "ThreadSnapshotWindowIndexes" },
        { migration_id: 70, name: "PullRequestReviewGuides" },
        { migration_id: 71, name: "ThreadFailureLookupIndex" },
        { migration_id: 72, name: "DropUnusedV1Projections" },
        { migration_id: 73, name: "CanonicalizeThreadPullRequestLinks" },
        { migration_id: 74, name: "CodexUsageNativeTurnIndex" },
        { migration_id: 75, name: "RepairClientSettlementTimestamps" },
        { migration_id: 76, name: "WebhookDedupe" },
        { migration_id: 77, name: "ShellStopRequestIndex" },
        { migration_id: 78, name: "ThreadMessageSearch" },
        { migration_id: 79, name: "PeerLinks" },
        { migration_id: 80, name: "PeerLinkFence" },
        { migration_id: 81, name: "WaitingLinkRequestIndex" },
        { migration_id: 82, name: "ActiveTurnItemIndexes" },
        { migration_id: 83, name: "ExcludeAttachmentPlaceholdersFromSearch" },
        { migration_id: 84, name: "SubagentDeliveryState" },
        { migration_id: 85, name: "ProjectionProjectsPinArchive" },
        { migration_id: 86, name: "RepairBooleanSettledOverride" },
        { migration_id: 87, name: "DropOrchestrationEventCorrelationIndex" },
        { migration_id: 88, name: "DelegatedRecoveryIndexes" },
        { migration_id: 89, name: "ScheduledTaskThreadMode" },
        { migration_id: 90, name: "ProjectionMessageSearchText" },
        { migration_id: 91, name: "TurnItemConversationIndex" },
        { migration_id: 92, name: "CommandReadIndexes" },
        { migration_id: 93, name: "LastExecutedRunIndex" },
        { migration_id: 94, name: "TurnItemCounts" },
        { migration_id: 95, name: "QueuedTurnInputIndex" },
        { migration_id: 96, name: "ProjectionProjectsCustomTitle" },
        { migration_id: 97, name: "TurnItemTypeStatusIndex" },
        { migration_id: 98, name: "ShellThreadReadIndexes" },
        { migration_id: 99, name: "AuthConnectDevices" },
        { migration_id: 100, name: "AuthConnectDeniedRequests" },
        { migration_id: 101, name: "QueuedTurnInputIndexJsonValid" },
        { migration_id: 102, name: "ProviderTurnAttemptIndex" },
        { migration_id: 103, name: "TurnItemMessageOrdinalIndex" },
        { migration_id: 104, name: "TurnItemInlineWorkOutput" },
        { migration_id: 105, name: "RepairStaleTitleRegeneration" },
        { migration_id: 106, name: "IssueTrackerBindings" },
        { migration_id: 107, name: "ActiveShellIndexIndexes" },
        { migration_id: 108, name: "BackgroundRecoveryIndexes" },
        { migration_id: 109, name: "TurnStartReadIndexes" },
        { migration_id: 110, name: "DelegatedTaskReadIndexes" },
        { migration_id: 111, name: "ThreadItemCounts" },
        { migration_id: 112, name: "IssueTrackerAdditionalScopes" },
        { migration_id: 113, name: "ProjectionProjectsTrackedFolders" },
        { migration_id: 114, name: "TaskFolders" },
        { migration_id: 115, name: "WorktreePathKeyIndex" },
        { migration_id: 116, name: "DeferredSlashCommandIndex" },
        { migration_id: 117, name: "AgentFeedback" },
        { migration_id: 118, name: "IssueTrackerAccounts" },
        { migration_id: 119, name: "Workflows" },
        { migration_id: 120, name: "SupersededRunAttemptIndex" },
        { migration_id: 121, name: "LayoutCommandApprovals" },
        { migration_id: 122, name: "WorkflowSkippedRuns" },
        { migration_id: 123, name: "WorkflowRunIndexes" },
        { migration_id: 124, name: "WorkflowRunTags" },
        { migration_id: 125, name: "ForkHistoryMembership" },
        { migration_id: 126, name: "WorkflowMailSender" },
        { migration_id: 127, name: "WorkflowPools" },
        { migration_id: 128, name: "WorkflowRunSubject" },
        { migration_id: 129, name: "PeerLinkReachabilityErrors" },
        { migration_id: 130, name: "AgentFeedbackErrorCode" },
        { migration_id: 131, name: "WorkflowOpenedRunReceipts" },
        { migration_id: 132, name: "WorkflowRunTagIndex" },
        { migration_id: 133, name: "PullRequestThreadIndex" },
        { migration_id: 134, name: "WorkflowRunReferenceLookup" },
        { migration_id: 135, name: "ScheduledTaskPendingOutcome" },
        { migration_id: 136, name: "ScheduledRunPromptIndex" },
        { migration_id: 137, name: "RunRestartContinuationIndex" },
        { migration_id: 138, name: "PendingSettleScripts" },
        { migration_id: 139, name: "CleanMessageSearchIndex" },
        { migration_id: 140, name: "WorkflowRunResultPreviews" },
        { migration_id: 141, name: "DropCommandReceiptSequenceIndex" },
        { migration_id: 142, name: "StripStoredToolOutputImageBytes" },
        { migration_id: 143, name: "RefreshLinkLabelSearchText" },
        { migration_id: 144, name: "ScheduledTaskGateScript" },
        { migration_id: 145, name: "DropUnusedNodeAndTurnItemIndexes" },
        { migration_id: 146, name: "EffectClaimIndex" },
        { migration_id: 147, name: "ActiveShellIndexDelegatedFrom" },
        { migration_id: 148, name: "TurnItemFoldPlanningIndexes" },
        { migration_id: 149, name: "LimitRecoveryWakeIndex" },
        { migration_id: 150, name: "PendingHandoffIndex" },
        { migration_id: 151, name: "ThreadWorktreeLookupIndex" },
        { migration_id: 152, name: "IssueThreadIndex" },
        { migration_id: 153, name: "ScheduledTaskSendMode" },
        { migration_id: 154, name: "SubagentResultTransferIndex" },
        { migration_id: 155, name: "EffectOutboxPruneIndex" },
        { migration_id: 156, name: "WorkflowStepThreadIndex" },
        { migration_id: 157, name: "HomeWidgets" },
        { migration_id: 158, name: "HomeWidgetInlineWorkOutput" },
        { migration_id: 159, name: "ActiveThreadGroupIndex" },
        { migration_id: 160, name: "WebhookTaskDueIndex" },
        { migration_id: 161, name: "GuestShareLookupIndex" },
        { migration_id: 162, name: "RunUpdatedEventIndex" },
        { migration_id: 163, name: "WorkflowRunsByWorkflowIndex" },
        { migration_id: 164, name: "WorkflowExpiryIndexes" },
        { migration_id: 165, name: "WorkflowRunningStepIndex" },
        { migration_id: 166, name: "FreshContextRunIndex" },
        { migration_id: 167, name: "WorkflowRunsParentWaitIndex" },
        { migration_id: 168, name: "LiveRunForkIndex" },
        { migration_id: 169, name: "ProjectSettledThreadsIndex" },
        { migration_id: 170, name: "TimelineHistoryReadIndexes" },
        { migration_id: 171, name: "LegacyCommandReceiptsIndex" },
        { migration_id: 172, name: "ThreadMessageCjkSearch" },
        { migration_id: 173, name: "ProviderThreadNativeIdIndex" },
        { migration_id: 174, name: "ProviderTurnUsageIndex" },
        { migration_id: 175, name: "PendingMergeBackTransferIndex" },
        { migration_id: 176, name: "RemoteDelegatedTaskIndex" },
        { migration_id: 177, name: "TurnPlanningIndexes" },
        { migration_id: 178, name: "LiveWindowReadIndexes" },
        { migration_id: 179, name: "TaskFolderBaseBranch" },
        { migration_id: 180, name: "DeletedThreadWorktreeIndex" },
        { migration_id: 181, name: "PullRequestWatchCandidateIndex" },
        { migration_id: 182, name: "RemoteResultIndex" },
        { migration_id: 183, name: "DeletedThreadIndex" },
        { migration_id: 184, name: "RunProviderInstanceIndex" },
        { migration_id: 185, name: "WorkflowStepThreadIndexes" },
        { migration_id: 186, name: "ProviderAutoUpdateReleases" },
        { migration_id: 187, name: "ScheduledTaskCreatedFrom" },
        { migration_id: 188, name: "ContextHandoffWindowIndex" },
        { migration_id: 189, name: "ScopedMessageSearchThreadTriggers" },
        { migration_id: 190, name: "RefreshEscapeSearchText" },
        { migration_id: 191, name: "WorkflowStepMessage" },
        { migration_id: 192, name: "DeletedThreadCleanupClaims" },
        { migration_id: 193, name: "LatestAuthoredMessageIndex" },
        { migration_id: 194, name: "FewerEventIndexWrites" },
        { migration_id: 195, name: "ResumingMessageIndex" },
        { migration_id: 196, name: "RunningNativeSubagentIndex" },
        { migration_id: 197, name: "RefreshMultilineInlineCodeSearchText" },
        { migration_id: 198, name: "SharedSessionSubagentIndexes" },
        { migration_id: 199, name: "LaunchNotices" },
        { migration_id: 200, name: "SubagentThreadIndex" },
        { migration_id: 201, name: "RunInstanceExecutionOrder" },
      ]);

      const tables = yield* sql<{ readonly name: string }>`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name IN (
            'orchestration_v2_projection_threads',
            'orchestration_v2_projection_subagents',
            'orchestration_v2_effect_outbox',
            'orchestration_v2_turn_item_positions',
            'orchestration_v2_projection_metadata',
            'orchestration_v2_projection_provider_session_bindings',
            'orchestration_v2_thread_launch_workflows',
            'orchestration_v2_legacy_imports',
            'scheduled_tasks'
          )
        ORDER BY name
      `;
      assert.deepStrictEqual(
        tables.map(({ name }) => name),
        [
          "orchestration_v2_effect_outbox",
          "orchestration_v2_legacy_imports",
          "orchestration_v2_projection_metadata",
          "orchestration_v2_projection_provider_session_bindings",
          "orchestration_v2_projection_subagents",
          "orchestration_v2_projection_threads",
          "orchestration_v2_thread_launch_workflows",
          "orchestration_v2_turn_item_positions",
          "scheduled_tasks",
        ],
      );

      const eventColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_events)
      `;
      const receiptColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_command_receipts)
      `;
      const threadColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_v2_projection_threads)
      `;
      const subagentColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_v2_projection_subagents)
      `;
      assert.ok(eventColumns.some(({ name }) => name === "application_event_version"));
      assert.ok(receiptColumns.some(({ name }) => name === "command_type"));
      assert.ok(threadColumns.some(({ name }) => name === "provider_instance_id"));
      assert.ok(subagentColumns.some(({ name }) => name === "driver"));
      assert.ok(subagentColumns.some(({ name }) => name === "provider_instance_id"));

      const indexes = yield* sql<{ readonly name: string }>`
        SELECT name
        FROM sqlite_master
        WHERE type = 'index'
          AND name IN (
            'idx_orchestration_events_application_high_water',
            'orchestration_events_v2_created_threads_idx',
            'orchestration_v2_projection_turn_items_shell_pending_idx'
          )
        ORDER BY name
      `;
      assert.deepStrictEqual(
        indexes.map(({ name }) => name),
        [
          "idx_orchestration_events_application_high_water",
          "orchestration_events_v2_created_threads_idx",
          "orchestration_v2_projection_turn_items_shell_pending_idx",
        ],
      );
    }),
  );
});

it.effect("indexes batched Codex native turns without discarding duplicate candidates", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 73 });
    for (const [id, driver, nativeId] of [
      ["match", "codex", "requested"],
      ["duplicate", "codex", "requested"],
      ["second", "codex", "requested-second"],
      ["other-provider", "claudeAgent", "requested"],
      ["unrelated", "codex", "unrelated"],
    ] as const) {
      yield* sql`INSERT INTO orchestration_v2_projection_run_attempts ${sql.insert({
        attempt_id: `attempt-${id}`,
        thread_id: `thread-${id}`,
        run_id: `run-${id}`,
        attempt_ordinal: 1,
        root_node_id: `node-${id}`,
        provider: driver,
        provider_thread_id: `provider-thread-${id}`,
        status: "completed",
        payload_json: "{}",
      })}`;
      yield* sql`INSERT INTO orchestration_v2_projection_provider_turns ${sql.insert({
        provider_turn_id: `turn-${id}`,
        thread_id: `thread-${id}`,
        provider_thread_id: `provider-thread-${id}`,
        node_id: `node-${id}`,
        run_attempt_id: `attempt-${id}`,
        ordinal: 1,
        status: "completed",
        payload_json: encodeJson({ nativeTurnRef: { driver, nativeId, strength: "strong" } }),
      })}`;
    }
    const lookup = sql<{ readonly provider_turn_id: string }>`
      SELECT turn.provider_turn_id
      FROM orchestration_v2_projection_provider_turns AS turn
      JOIN orchestration_v2_projection_run_attempts AS attempt
        ON attempt.attempt_id = turn.run_attempt_id
        AND attempt.thread_id = turn.thread_id
        AND attempt.provider_thread_id = turn.provider_thread_id
      WHERE json_extract(turn.payload_json, '$.nativeTurnRef.driver') = 'codex'
        AND json_extract(turn.payload_json, '$.nativeTurnRef.nativeId') IN (
          SELECT value FROM json_each(${encodeJson(["requested", "requested-second", "missing"])})
        )
    `;
    const before = (yield* lookup).map((row) => row.provider_turn_id).toSorted();
    assert.deepStrictEqual(before, ["turn-duplicate", "turn-match", "turn-second"]);
    yield* runMigrations();
    assert.deepStrictEqual((yield* lookup).map((row) => row.provider_turn_id).toSorted(), before);

    const [statement, parameters] = lookup.compile();
    const plan = yield* sql.unsafe<{ readonly detail: string }>(
      `EXPLAIN QUERY PLAN ${statement}`,
      parameters,
    );
    assert.isTrue(
      plan.some(({ detail }) =>
        /SEARCH turn USING INDEX orchestration_v2_provider_turns_codex_native_id_idx\b/.test(
          detail,
        ),
      ),
      plan.map(({ detail }) => detail).join("\n"),
    );
    assert.isFalse(plan.some(({ detail }) => /SCAN turn\b/.test(detail)));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
