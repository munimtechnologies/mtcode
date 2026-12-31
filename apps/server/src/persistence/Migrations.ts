import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import { DEFAULT_APP_DISPLAY_NAME } from "../appDisplayName.ts";
import * as CliError from "effect/cli/CliError";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
  formatDatabaseMigrationProgress,
} from "@t3tools/shared/databaseMigrationLog";
import {
  reconciledV2PreviewHistory,
  reconcileV2PreviewMigration,
} from "./reconcileV2PreviewMigration.ts";

const migrationEntries = [
  [1, "OrchestrationEvents", () => import("./Migrations/001_OrchestrationEvents.ts")],
  [
    2,
    "OrchestrationCommandReceipts",
    () => import("./Migrations/002_OrchestrationCommandReceipts.ts"),
  ],
  [3, "CheckpointDiffBlobs", () => import("./Migrations/003_CheckpointDiffBlobs.ts")],
  [4, "ProviderSessionRuntime", () => import("./Migrations/004_ProviderSessionRuntime.ts")],
  [5, "Projections", () => import("./Migrations/005_Projections.ts")],
  [
    6,
    "ProjectionThreadSessionRuntimeModeColumns",
    () => import("./Migrations/006_ProjectionThreadSessionRuntimeModeColumns.ts"),
  ],
  [
    7,
    "ProjectionThreadMessageAttachments",
    () => import("./Migrations/007_ProjectionThreadMessageAttachments.ts"),
  ],
  [
    8,
    "ProjectionThreadActivitySequence",
    () => import("./Migrations/008_ProjectionThreadActivitySequence.ts"),
  ],
  [9, "ProviderSessionRuntimeMode", () => import("./Migrations/009_ProviderSessionRuntimeMode.ts")],
  [
    10,
    "ProjectionThreadsRuntimeMode",
    () => import("./Migrations/010_ProjectionThreadsRuntimeMode.ts"),
  ],
  [
    11,
    "OrchestrationThreadCreatedRuntimeMode",
    () => import("./Migrations/011_OrchestrationThreadCreatedRuntimeMode.ts"),
  ],
  [
    12,
    "ProjectionThreadsInteractionMode",
    () => import("./Migrations/012_ProjectionThreadsInteractionMode.ts"),
  ],
  [
    13,
    "ProjectionThreadProposedPlans",
    () => import("./Migrations/013_ProjectionThreadProposedPlans.ts"),
  ],
  [
    14,
    "ProjectionThreadProposedPlanImplementation",
    () => import("./Migrations/014_ProjectionThreadProposedPlanImplementation.ts"),
  ],
  [
    15,
    "ProjectionTurnsSourceProposedPlan",
    () => import("./Migrations/015_ProjectionTurnsSourceProposedPlan.ts"),
  ],
  [
    16,
    "CanonicalizeModelSelections",
    () => import("./Migrations/016_CanonicalizeModelSelections.ts"),
  ],
  [
    17,
    "ProjectionThreadsArchivedAt",
    () => import("./Migrations/017_ProjectionThreadsArchivedAt.ts"),
  ],
  [
    18,
    "ProjectionThreadsArchivedAtIndex",
    () => import("./Migrations/018_ProjectionThreadsArchivedAtIndex.ts"),
  ],
  [
    19,
    "ProjectionSnapshotLookupIndexes",
    () => import("./Migrations/019_ProjectionSnapshotLookupIndexes.ts"),
  ],
  [20, "AuthAccessManagement", () => import("./Migrations/020_AuthAccessManagement.ts")],
  [21, "AuthSessionClientMetadata", () => import("./Migrations/021_AuthSessionClientMetadata.ts")],
  [
    22,
    "AuthSessionLastConnectedAt",
    () => import("./Migrations/022_AuthSessionLastConnectedAt.ts"),
  ],
  [
    23,
    "ProjectionThreadShellSummary",
    () => import("./Migrations/023_ProjectionThreadShellSummary.ts"),
  ],
  [
    24,
    "BackfillProjectionThreadShellSummary",
    () => import("./Migrations/024_BackfillProjectionThreadShellSummary.ts"),
  ],
  [
    25,
    "CleanupInvalidProjectionPendingApprovals",
    () => import("./Migrations/025_CleanupInvalidProjectionPendingApprovals.ts"),
  ],
  [
    26,
    "CanonicalizeModelSelectionOptions",
    () => import("./Migrations/026_CanonicalizeModelSelectionOptions.ts"),
  ],
  [
    27,
    "ProviderSessionRuntimeInstanceId",
    () => import("./Migrations/027_ProviderSessionRuntimeInstanceId.ts"),
  ],
  [
    28,
    "ProjectionThreadSessionInstanceId",
    () => import("./Migrations/028_ProjectionThreadSessionInstanceId.ts"),
  ],
  [
    29,
    "ProjectionThreadDetailOrderingIndexes",
    () => import("./Migrations/029_ProjectionThreadDetailOrderingIndexes.ts"),
  ],
  [
    30,
    "ProjectionThreadShellArchiveIndexes",
    () => import("./Migrations/030_ProjectionThreadShellArchiveIndexes.ts"),
  ],
  [31, "AuthAuthorizationScopes", () => import("./Migrations/031_AuthAuthorizationScopes.ts")],
  [
    32,
    "AuthPairingProofKeyThumbprint",
    () => import("./Migrations/032_AuthPairingProofKeyThumbprint.ts"),
  ],
  [33, "ProjectionThreadsSettled", () => import("./Migrations/033_ProjectionThreadsSettled.ts")],
  [34, "ProjectionThreadsSnoozed", () => import("./Migrations/034_ProjectionThreadsSnoozed.ts")],
  [
    35,
    "ProjectionThreadTitleRegeneration",
    () => import("./Migrations/035_ProjectionThreadTitleRegeneration.ts"),
  ],
  [36, "ProjectionThreadsPinned", () => import("./Migrations/036_ProjectionThreadsPinned.ts")],
  [
    37,
    "ProjectionTurnsKeysetIndex",
    () => import("./Migrations/037_ProjectionTurnsKeysetIndex.ts"),
  ],
  [
    38,
    "ProjectionThreadsPinOrderKey",
    () => import("./Migrations/038_ProjectionThreadsPinOrderKey.ts"),
  ],
  [
    39,
    "ProjectionProjectsDefaultThreadEnvMode",
    () => import("./Migrations/039_ProjectionProjectsDefaultThreadEnvMode.ts"),
  ],
  [
    40,
    "ProjectionProjectFaviconPath",
    () => import("./Migrations/040_ProjectionProjectFaviconPath.ts"),
  ],
  [41, "ProjectionThreadsGoal", () => import("./Migrations/041_ProjectionThreadsGoal.ts")],
  [42, "ProjectionThreadTurnQueue", () => import("./Migrations/042_ProjectionThreadTurnQueue.ts")],
  [
    43,
    "ProjectionThreadsActiveOrderKey",
    () => import("./Migrations/043_ProjectionThreadsActiveOrderKey.ts"),
  ],
  [
    44,
    "ProjectionThreadMessageCorrections",
    () => import("./Migrations/044_ProjectionThreadMessageCorrections.ts"),
  ],
  [
    45,
    "AuthSessionClientConnection",
    () => import("./Migrations/041_AuthSessionClientConnection.ts"),
  ],
  [
    46,
    "ProjectionThreadLinkedPullRequest",
    () => import("./Migrations/046_ProjectionThreadLinkedPullRequest.ts"),
  ],
  [
    47,
    "ProjectionThreadsUnsettledAt",
    () => import("./Migrations/043_ProjectionThreadsUnsettledAt.ts"),
  ],
  [
    48,
    "ClearAutomaticProjectModelDefaults",
    () => import("./Migrations/044_ClearAutomaticProjectModelDefaults.ts"),
  ],
  [
    49,
    "ProjectionProjectsAutoPull",
    () => import("./Migrations/045_ProjectionProjectsAutoPull.ts"),
  ],
  [
    50,
    "RepairAutomaticSettlementTimestamps",
    () => import("./Migrations/046_RepairAutomaticSettlementTimestamps.ts"),
  ],
  [51, "ProjectionProjectIcon", () => import("./Migrations/047_ProjectionProjectIcon.ts")],
  // Upstream 048; renumbered to the next free fork id. Upstream's
  // 049_ProjectionThreadsActiveOrderKey duplicates fork migration 43, so it is not
  // re-registered here.
  [
    52,
    "ProjectionThreadBranchPullRequest",
    () => import("./Migrations/048_ProjectionThreadBranchPullRequest.ts"),
  ],
  // Upstream 050; renumbered to the next free fork id.
  [
    53,
    "ProjectionThreadPullRequests",
    () => import("./Migrations/050_ProjectionThreadPullRequests.ts"),
  ],
  // Upstream 051; renumbered to the next free fork id.
  [
    54,
    "ProjectionThreadMessageContext",
    () => import("./Migrations/051_ProjectionThreadMessageContext.ts"),
  ],
  // Upstream 052; renumbered to the next free fork id.
  [
    55,
    "ProjectionThreadTitleState",
    () => import("./Migrations/052_ProjectionThreadTitleState.ts"),
  ],
  // Upstream 053 (PR #11215); renumbered to the next free fork id.
  [
    56,
    "ProjectionUsageLimitResume",
    () => import("./Migrations/053_ProjectionUsageLimitResume.ts"),
  ],
  // Upstream 053 (PR #11846); file renumbered to 055 and registered as the next free fork id.
  [
    57,
    "ProjectionThreadsAutoSettleDisabledAt",
    () => import("./Migrations/055_ProjectionThreadsAutoSettleDisabledAt.ts"),
  ],
  // Upstream 053 (PR #9124); file renumbered to 056 and registered as the next free fork id.
  [
    58,
    "ProjectionThreadsLastVisitedAt",
    () => import("./Migrations/056_ProjectionThreadsLastVisitedAt.ts"),
  ],
  // Fork migration for self-hosted push device registrations (ochen1 port).
  [59, "SelfHostedPushDevices", () => import("./Migrations/069_SelfHostedPushDevices.ts")],
  // Fork migration for native Pi lifecycle overrides (bdsqqq port).
  [
    60,
    "PiExternalLifecycleOverrides",
    () => import("./Migrations/071_PiExternalLifecycleOverrides.ts"),
  ],
  // Fork-only: scheduled send time / recurrence on queued turns (KamiCode port).
  [
    61,
    "ProjectionThreadTurnQueueScheduledFor",
    () => import("./Migrations/066_ProjectionThreadTurnQueueScheduledFor.ts"),
  ],
  [
    62,
    "ProjectionThreadTurnQueueRecurrence",
    () => import("./Migrations/067_ProjectionThreadTurnQueueRecurrence.ts"),
  ],
  // Upstream 053 (PR #7721); registered as the next free fork id.
  [63, "PullRequestFilesViewed", () => import("./Migrations/053_PullRequestFilesViewed.ts")],
  // Preserve this migration's schema. Future V2 schema changes need new migrations.
  [64, "OrchestrationV2", () => import("./Migrations/055_OrchestrationV2.ts")],
  [
    65,
    "RemoveRedundantProjectionIndexes",
    () => import("./Migrations/056_RemoveRedundantProjectionIndexes.ts"),
  ],
  // Upstream 057/058 (webhook tasks, #15085/#15086); registered as the next free fork ids.
  [66, "ScheduledTaskWebhooks", () => import("./Migrations/057_ScheduledTaskWebhooks.ts")],
  [67, "WebhookRelayDeliveries", () => import("./Migrations/058_WebhookRelayDeliveries.ts")],
  // Upstream 059 (MCP app model context); registered as the next free fork id.
  [68, "McpAppModelContext", () => import("./Migrations/059_McpAppModelContext.ts")],
  [
    69,
    "ThreadSnapshotWindowIndexes",
    () => import("./Migrations/060_ThreadSnapshotWindowIndexes.ts"),
  ],
  // Upstream 061 (PR review guides); registered as the next free fork id.
  [70, "PullRequestReviewGuides", () => import("./Migrations/061_PullRequestReviewGuides.ts")],
  // Upstream 062 (thread failure lookup index); registered as the next free fork id.
  [71, "ThreadFailureLookupIndex", () => import("./Migrations/062_ThreadFailureLookupIndex.ts")],
  // Upstream 063/064 (drop unused V1 projections, canonicalize thread PR links);
  // registered as the next free fork ids.
  [72, "DropUnusedV1Projections", () => import("./Migrations/063_DropUnusedV1Projections.ts")],
  [
    73,
    "CanonicalizeThreadPullRequestLinks",
    () => import("./Migrations/064_CanonicalizeThreadPullRequestLinks.ts"),
  ],
  // Upstream 065 (Codex usage native turn index); registered as the next free fork id.
  [74, "CodexUsageNativeTurnIndex", () => import("./Migrations/065_CodexUsageNativeTurnIndex.ts")],
  // Upstream 066 (repair client settlement timestamps); registered as the next free fork id.
  [
    75,
    "RepairClientSettlementTimestamps",
    () => import("./Migrations/066_RepairClientSettlementTimestamps.ts"),
  ],
  // Upstream 067 (webhook dedupe); registered as the next free fork id.
  [76, "WebhookDedupe", () => import("./Migrations/067_WebhookDedupe.ts")],
  // Upstream 068/069 (shell stop request index, thread message search); next free fork ids.
  [77, "ShellStopRequestIndex", () => import("./Migrations/068_ShellStopRequestIndex.ts")],
  [78, "ThreadMessageSearch", () => import("./Migrations/069_ThreadMessageSearch.ts")],
  // Upstream 070-072 (peer links); next free fork ids.
  [79, "PeerLinks", () => import("./Migrations/070_PeerLinks.ts")],
  [80, "PeerLinkFence", () => import("./Migrations/071_PeerLinkFence.ts")],
  [81, "WaitingLinkRequestIndex", () => import("./Migrations/072_WaitingLinkRequestIndex.ts")],
  // Upstream 073 (active turn item indexes); next free fork id.
  [82, "ActiveTurnItemIndexes", () => import("./Migrations/073_ActiveTurnItemIndexes.ts")],
  // Upstream 074-076; next free fork ids.
  [
    83,
    "ExcludeAttachmentPlaceholdersFromSearch",
    () => import("./Migrations/074_ExcludeAttachmentPlaceholdersFromSearch.ts"),
  ],
  [84, "SubagentDeliveryState", () => import("./Migrations/075_SubagentDeliveryState.ts")],
  [
    85,
    "ProjectionProjectsPinArchive",
    () => import("./Migrations/076_ProjectionProjectsPinArchive.ts"),
  ],
  // Upstream 077 (repair boolean settledOverride); next free fork id.
  [
    86,
    "RepairBooleanSettledOverride",
    () => import("./Migrations/077_RepairBooleanSettledOverride.ts"),
  ],
  // Upstream 078 (drop orchestration event correlation index); next free fork id.
  [
    87,
    "DropOrchestrationEventCorrelationIndex",
    () => import("./Migrations/078_DropOrchestrationEventCorrelationIndex.ts"),
  ],
  // Upstream 079 (delegated recovery indexes); next free fork id.
  [88, "DelegatedRecoveryIndexes", () => import("./Migrations/079_DelegatedRecoveryIndexes.ts")],
  // Upstream 080 (scheduled task thread mode); next free fork id.
  [89, "ScheduledTaskThreadMode", () => import("./Migrations/080_ScheduledTaskThreadMode.ts")],
  // Upstream 081-087; next free fork ids.
  [
    90,
    "ProjectionMessageSearchText",
    () => import("./Migrations/081_ProjectionMessageSearchText.ts"),
  ],
  [91, "TurnItemConversationIndex", () => import("./Migrations/082_TurnItemConversationIndex.ts")],
  [92, "CommandReadIndexes", () => import("./Migrations/083_CommandReadIndexes.ts")],
  [93, "LastExecutedRunIndex", () => import("./Migrations/084_LastExecutedRunIndex.ts")],
  [94, "TurnItemCounts", () => import("./Migrations/085_TurnItemCounts.ts")],
  [95, "QueuedTurnInputIndex", () => import("./Migrations/086_QueuedTurnInputIndex.ts")],
  [
    96,
    "ProjectionProjectsCustomTitle",
    () => import("./Migrations/087_ProjectionProjectsCustomTitle.ts"),
  ],
  // Upstream 088-092; next free fork ids.
  [97, "TurnItemTypeStatusIndex", () => import("./Migrations/088_TurnItemTypeStatusIndex.ts")],
  [98, "ShellThreadReadIndexes", () => import("./Migrations/089_ShellThreadReadIndexes.ts")],
  [99, "AuthConnectDevices", () => import("./Migrations/090_AuthConnectDevices.ts")],
  [100, "AuthConnectDeniedRequests", () => import("./Migrations/091_AuthConnectDeniedRequests.ts")],
  [
    101,
    "QueuedTurnInputIndexJsonValid",
    () => import("./Migrations/092_QueuedTurnInputIndexJsonValid.ts"),
  ],
  [102, "ProviderTurnAttemptIndex", () => import("./Migrations/093_ProviderTurnAttemptIndex.ts")],
  [
    103,
    "TurnItemMessageOrdinalIndex",
    () => import("./Migrations/094_TurnItemMessageOrdinalIndex.ts"),
  ],
  // Upstream 095-098 (inline work output, stale title repair, issue trackers, shell indexes).
  [104, "TurnItemInlineWorkOutput", () => import("./Migrations/095_TurnItemInlineWorkOutput.ts")],
  [
    105,
    "RepairStaleTitleRegeneration",
    () => import("./Migrations/096_RepairStaleTitleRegeneration.ts"),
  ],
  [106, "IssueTrackerBindings", () => import("./Migrations/097_IssueTrackerBindings.ts")],
  [107, "ActiveShellIndexIndexes", () => import("./Migrations/098_ActiveShellIndexIndexes.ts")],
  // Upstream 099-102 (recovery/turn-start/delegated-task indexes, thread item counts).
  [108, "BackgroundRecoveryIndexes", () => import("./Migrations/099_BackgroundRecoveryIndexes.ts")],
  [109, "TurnStartReadIndexes", () => import("./Migrations/100_TurnStartReadIndexes.ts")],
  [110, "DelegatedTaskReadIndexes", () => import("./Migrations/101_DelegatedTaskReadIndexes.ts")],
  [111, "ThreadItemCounts", () => import("./Migrations/102_ThreadItemCounts.ts")],
  // Upstream 103-111 (issue trackers, task folders, workflows, agent feedback, indexes).
  [
    112,
    "IssueTrackerAdditionalScopes",
    () => import("./Migrations/103_IssueTrackerAdditionalScopes.ts"),
  ],
  [
    113,
    "ProjectionProjectsTrackedFolders",
    () => import("./Migrations/104_ProjectionProjectsTrackedFolders.ts"),
  ],
  [114, "TaskFolders", () => import("./Migrations/105_TaskFolders.ts")],
  [115, "WorktreePathKeyIndex", () => import("./Migrations/106_WorktreePathKeyIndex.ts")],
  [116, "DeferredSlashCommandIndex", () => import("./Migrations/107_DeferredSlashCommandIndex.ts")],
  [117, "AgentFeedback", () => import("./Migrations/108_AgentFeedback.ts")],
  [118, "IssueTrackerAccounts", () => import("./Migrations/109_IssueTrackerAccounts.ts")],
  [119, "Workflows", () => import("./Migrations/110_Workflows.ts")],
  [120, "SupersededRunAttemptIndex", () => import("./Migrations/111_SupersededRunAttemptIndex.ts")],
  // Upstream 112-117 (layout command approvals, workflow runs, fork history).
  [121, "LayoutCommandApprovals", () => import("./Migrations/112_LayoutCommandApprovals.ts")],
  [122, "WorkflowSkippedRuns", () => import("./Migrations/113_WorkflowSkippedRuns.ts")],
  [123, "WorkflowRunIndexes", () => import("./Migrations/114_WorkflowRunIndexes.ts")],
  [124, "WorkflowRunTags", () => import("./Migrations/115_WorkflowRunTags.ts")],
  [125, "ForkHistoryMembership", () => import("./Migrations/116_ForkHistoryMembership.ts")],
  [126, "WorkflowMailSender", () => import("./Migrations/117_WorkflowMailSender.ts")],
  // Upstream 118-119 (workflow pools, workflow run subject).
  [127, "WorkflowPools", () => import("./Migrations/118_WorkflowPools.ts")],
  [128, "WorkflowRunSubject", () => import("./Migrations/119_WorkflowRunSubject.ts")],
  // Upstream 120-124 (peer link errors, agent feedback code, workflow receipts/tags, PR thread index).
  [
    129,
    "PeerLinkReachabilityErrors",
    () => import("./Migrations/120_PeerLinkReachabilityErrors.ts"),
  ],
  [130, "AgentFeedbackErrorCode", () => import("./Migrations/121_AgentFeedbackErrorCode.ts")],
  [131, "WorkflowOpenedRunReceipts", () => import("./Migrations/122_WorkflowOpenedRunReceipts.ts")],
  [132, "WorkflowRunTagIndex", () => import("./Migrations/123_WorkflowRunTagIndex.ts")],
  [133, "PullRequestThreadIndex", () => import("./Migrations/124_PullRequestThreadIndex.ts")],
  // Upstream 125 (workflow run reference lookup).
  [
    134,
    "WorkflowRunReferenceLookup",
    () => import("./Migrations/125_WorkflowRunReferenceLookup.ts"),
  ],
  // Upstream 126-130.
  [
    135,
    "ScheduledTaskPendingOutcome",
    () => import("./Migrations/126_ScheduledTaskPendingOutcome.ts"),
  ],
  [136, "ScheduledRunPromptIndex", () => import("./Migrations/127_ScheduledRunPromptIndex.ts")],
  [
    137,
    "RunRestartContinuationIndex",
    () => import("./Migrations/128_RunRestartContinuationIndex.ts"),
  ],
  [138, "PendingSettleScripts", () => import("./Migrations/129_PendingSettleScripts.ts")],
  [139, "CleanMessageSearchIndex", () => import("./Migrations/130_CleanMessageSearchIndex.ts")],
  // Upstream 131-133.
  [140, "WorkflowRunResultPreviews", () => import("./Migrations/131_WorkflowRunResultPreviews.ts")],
  [
    141,
    "DropCommandReceiptSequenceIndex",
    () => import("./Migrations/132_DropCommandReceiptSequenceIndex.ts"),
  ],
  [
    142,
    "StripStoredToolOutputImageBytes",
    () => import("./Migrations/133_StripStoredToolOutputImageBytes.ts"),
  ],
  // Upstream 134-135.
  [
    143,
    "RefreshLinkLabelSearchText",
    () => import("./Migrations/134_RefreshLinkLabelSearchText.ts"),
  ],
  [144, "ScheduledTaskGateScript", () => import("./Migrations/135_ScheduledTaskGateScript.ts")],
  // Upstream 136-146; registered as the next free fork ids.
  [
    145,
    "DropUnusedNodeAndTurnItemIndexes",
    () => import("./Migrations/136_DropUnusedNodeAndTurnItemIndexes.ts"),
  ],
  [146, "EffectClaimIndex", () => import("./Migrations/137_EffectClaimIndex.ts")],
  [
    147,
    "ActiveShellIndexDelegatedFrom",
    () => import("./Migrations/138_ActiveShellIndexDelegatedFrom.ts"),
  ],
  [
    148,
    "TurnItemFoldPlanningIndexes",
    () => import("./Migrations/139_TurnItemFoldPlanningIndexes.ts"),
  ],
  [149, "LimitRecoveryWakeIndex", () => import("./Migrations/140_LimitRecoveryWakeIndex.ts")],
  [150, "PendingHandoffIndex", () => import("./Migrations/141_PendingHandoffIndex.ts")],
  [151, "ThreadWorktreeLookupIndex", () => import("./Migrations/142_ThreadWorktreeLookupIndex.ts")],
  [152, "IssueThreadIndex", () => import("./Migrations/143_IssueThreadIndex.ts")],
  [153, "ScheduledTaskSendMode", () => import("./Migrations/144_ScheduledTaskSendMode.ts")],
  [
    154,
    "SubagentResultTransferIndex",
    () => import("./Migrations/145_SubagentResultTransferIndex.ts"),
  ],
  [155, "EffectOutboxPruneIndex", () => import("./Migrations/146_EffectOutboxPruneIndex.ts")],
  // Upstream 147.
  [156, "WorkflowStepThreadIndex", () => import("./Migrations/147_WorkflowStepThreadIndex.ts")],
  // Upstream 148-154; registered as the next free fork ids (157-163).
  [157, "HomeWidgets", () => import("./Migrations/148_HomeWidgets.ts")],
  [
    158,
    "HomeWidgetInlineWorkOutput",
    () => import("./Migrations/149_HomeWidgetInlineWorkOutput.ts"),
  ],
  [159, "ActiveThreadGroupIndex", () => import("./Migrations/150_ActiveThreadGroupIndex.ts")],
  [160, "WebhookTaskDueIndex", () => import("./Migrations/151_WebhookTaskDueIndex.ts")],
  [161, "GuestShareLookupIndex", () => import("./Migrations/152_GuestShareLookupIndex.ts")],
  [162, "RunUpdatedEventIndex", () => import("./Migrations/153_RunUpdatedEventIndex.ts")],
  [
    163,
    "WorkflowRunsByWorkflowIndex",
    () => import("./Migrations/154_WorkflowRunsByWorkflowIndex.ts"),
  ],
  // Upstream 155-161; registered as the next free fork ids (164-170).
  [164, "WorkflowExpiryIndexes", () => import("./Migrations/155_WorkflowExpiryIndexes.ts")],
  [165, "WorkflowRunningStepIndex", () => import("./Migrations/156_WorkflowRunningStepIndex.ts")],
  [166, "FreshContextRunIndex", () => import("./Migrations/157_FreshContextRunIndex.ts")],
  [
    167,
    "WorkflowRunsParentWaitIndex",
    () => import("./Migrations/158_WorkflowRunsParentWaitIndex.ts"),
  ],
  [168, "LiveRunForkIndex", () => import("./Migrations/159_LiveRunForkIndex.ts")],
  [
    169,
    "ProjectSettledThreadsIndex",
    () => import("./Migrations/160_ProjectSettledThreadsIndex.ts"),
  ],
  [
    170,
    "TimelineHistoryReadIndexes",
    () => import("./Migrations/161_TimelineHistoryReadIndexes.ts"),
  ],
  // Upstream 162-173; next free fork ids.
  [
    171,
    "LegacyCommandReceiptsIndex",
    () => import("./Migrations/162_LegacyCommandReceiptsIndex.ts"),
  ],
  [172, "ThreadMessageCjkSearch", () => import("./Migrations/163_ThreadMessageCjkSearch.ts")],
  [
    173,
    "ProviderThreadNativeIdIndex",
    () => import("./Migrations/164_ProviderThreadNativeIdIndex.ts"),
  ],
  [174, "ProviderTurnUsageIndex", () => import("./Migrations/165_ProviderTurnUsageIndex.ts")],
  [
    175,
    "PendingMergeBackTransferIndex",
    () => import("./Migrations/166_PendingMergeBackTransferIndex.ts"),
  ],
  [176, "RemoteDelegatedTaskIndex", () => import("./Migrations/167_RemoteDelegatedTaskIndex.ts")],
  [177, "TurnPlanningIndexes", () => import("./Migrations/168_TurnPlanningIndexes.ts")],
  [178, "LiveWindowReadIndexes", () => import("./Migrations/169_LiveWindowReadIndexes.ts")],
  [179, "TaskFolderBaseBranch", () => import("./Migrations/170_TaskFolderBaseBranch.ts")],
  [
    180,
    "DeletedThreadWorktreeIndex",
    () => import("./Migrations/171_DeletedThreadWorktreeIndex.ts"),
  ],
  [
    181,
    "PullRequestWatchCandidateIndex",
    () => import("./Migrations/172_PullRequestWatchCandidateIndex.ts"),
  ],
  [182, "RemoteResultIndex", () => import("./Migrations/173_RemoteResultIndex.ts")],
  [183, "DeletedThreadIndex", () => import("./Migrations/174_DeletedThreadIndex.ts")],
  [184, "RunProviderInstanceIndex", () => import("./Migrations/175_RunProviderInstanceIndex.ts")],
  [185, "WorkflowStepThreadIndexes", () => import("./Migrations/176_WorkflowStepThreadIndexes.ts")],
  [
    186,
    "ProviderAutoUpdateReleases",
    () => import("./Migrations/177_ProviderAutoUpdateReleases.ts"),
  ],
  [187, "ScheduledTaskCreatedFrom", () => import("./Migrations/178_ScheduledTaskCreatedFrom.ts")],
  [188, "ContextHandoffWindowIndex", () => import("./Migrations/179_ContextHandoffWindowIndex.ts")],
  [
    189,
    "ScopedMessageSearchThreadTriggers",
    () => import("./Migrations/180_ScopedMessageSearchThreadTriggers.ts"),
  ],
  [190, "RefreshEscapeSearchText", () => import("./Migrations/181_RefreshEscapeSearchText.ts")],
  [191, "WorkflowStepMessage", () => import("./Migrations/182_WorkflowStepMessage.ts")],
  [
    192,
    "DeletedThreadCleanupClaims",
    () => import("./Migrations/183_DeletedThreadCleanupClaims.ts"),
  ],
  [
    193,
    "LatestAuthoredMessageIndex",
    () => import("./Migrations/184_LatestAuthoredMessageIndex.ts"),
  ],
  [194, "FewerEventIndexWrites", () => import("./Migrations/185_FewerEventIndexWrites.ts")],
  [195, "ResumingMessageIndex", () => import("./Migrations/186_ResumingMessageIndex.ts")],
  [
    196,
    "RunningNativeSubagentIndex",
    () => import("./Migrations/187_RunningNativeSubagentIndex.ts"),
  ],
  [
    197,
    "RefreshMultilineInlineCodeSearchText",
    () => import("./Migrations/188_RefreshMultilineInlineCodeSearchText.ts"),
  ],
  [
    198,
    "SharedSessionSubagentIndexes",
    () => import("./Migrations/189_SharedSessionSubagentIndexes.ts"),
  ],
  [199, "LaunchNotices", () => import("./Migrations/190_LaunchNotices.ts")],
  [200, "SubagentThreadIndex", () => import("./Migrations/191_SubagentThreadIndex.ts")],
  // Upstream 192; next free fork id.
  [201, "RunInstanceExecutionOrder", () => import("./Migrations/192_RunInstanceExecutionOrder.ts")],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Each of these scans or rewrites every turn item, event, or message: 148 (upstream 139) took 38s
// on a 10 GB database. Startup screens warn before these, so tag new ones. Fork ids, mapped by name.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  69, 71, 73, 75, 77, 78, 81, 82, 90, 91, 94, 95, 97, 101, 103, 104, 108, 139, 142, 143, 148, 158,
  162, 170, 172, 174, 177, 190, 193, 194, 195, 197,
]);

// The newest migration that can outlast the fixed 30-minute deadline of older service launchers on
// a large database. Under one, a remote update refuses a large database with it pending. Move this
// to a newer migration that rebuilds indexes over every turn item, event, or message.
// Fork id of upstream 139.
export const LATEST_DEADLINE_BREAKING_MIGRATION_ID = 148;

// Node accounts for the process's cgroup limit. Leave room for the WAL and other allocations.
export const migrationPrefetchBytes = (availableBytes: number) => Math.floor(availableBytes * 0.75);

// SQLite skips overflow pages during index builds, defeating filesystem read-ahead.
// Closing another descriptor here would drop SQLite's POSIX locks. Only a child opens the file.
const migrationPrefetch = Effect.fn("migrationPrefetch")(
  function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return;
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    if (Option.isNone(spawner)) return;
    const sql = yield* SqlClient.SqlClient;
    const [db] = yield* sql<{ file: string; bytes: number }>`
      SELECT file, page_count * page_size AS bytes
      FROM pragma_database_list, pragma_page_count, pragma_page_size
      WHERE name = 'main'
    `;
    const MiB = 1024 * 1024;
    if (!db?.file || db.bytes < 128 * MiB) return;
    const readCommand = (skip: number, count: number) =>
      ChildProcess.make(
        "/bin/dd",
        [`if=${db.file}`, "of=/dev/null", `bs=${MiB}`, `skip=${skip}`, `count=${count}`],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          ...(platform === "linux" ? { forceKillAfter: "2 seconds" } : {}),
        },
      );

    if (platform === "darwin") {
      const totalMemory = yield* HostProcess.TotalMemoryBytes;
      yield* spawner.value.spawn(readCommand(0, Math.floor(totalMemory() / 2 / MiB)));
      return;
    }

    const available = yield* HostProcess.AvailableMemoryBytes;
    const count = Math.min(
      Math.ceil(db.bytes / (4 * MiB)),
      Math.floor(migrationPrefetchBytes(available()) / (4 * MiB)),
    );
    if (count < 1) return;
    // exitCode scopes each child to its read so a failure stops the other readers before migrations run.
    const read = Effect.fn("Migrations.readRange")(function* (skip: number) {
      const code = yield* spawner.value.exitCode(readCommand(skip, count));
      if (code !== 0) return yield* Effect.fail(code);
    });
    return Effect.forEach([0, count, 2 * count, 3 * count], read, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.ignore);
  },
  Effect.catch(() => Effect.undefined),
);

const makeMigrationLoader = (throughId?: number): Migrator.Loader<never> =>
  Effect.succeed(
    migrationEntries
      .filter(([id]) => throughId === undefined || id <= throughId)
      .map(([id, name, load]) => [id, name, Effect.promise(load)] as const),
  );

// Fork: upstream's V2 id is 55; the fork's own migrations run 55-63 before V2 at 64.
const FIRST_V2_MIGRATION_ID = 64;
const manifestNames = new Map<number, string>(migrationManifest);
export const BUILD_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));
type MigrationRow = { readonly id: number; readonly name: string };

// A track switch is safe only when this build knows the recorded V2 history. Older
// databases can have site-local migrations before V2, so those remain warnings.
export function checkMigrationHistory(
  recorded: ReadonlyArray<MigrationRow>,
  throughId = BUILD_MIGRATION_HEAD,
) {
  const unknown = recorded.findLast(
    ({ id }) => id >= FIRST_V2_MIGRATION_ID && !manifestNames.has(id),
  );
  if (unknown) {
    return {
      reason: `This ${DEFAULT_APP_DISPLAY_NAME} build does not support database migration ${unknown.id}_${unknown.name}. Its latest migration is ${BUILD_MIGRATION_HEAD}. Start the build that wrote the database or update to a release that includes this migration.`,
    };
  }

  // Preview ids move before the migrator skips everything up to the highest recorded id.
  const history =
    throughId < FIRST_V2_MIGRATION_ID ? recorded : reconciledV2PreviewHistory(recorded);
  if (history === null) {
    return {
      reason:
        "Cannot upgrade V2 preview with unexpected later migrations. Start the build that wrote this database.",
    };
  }
  const latest = history.at(-1)?.id ?? 0;
  const names = new Map(history.map(({ id, name }) => [id, name]));
  for (const [id, name] of migrationManifest) {
    if (id < FIRST_V2_MIGRATION_ID || id > latest || id > throughId) continue;
    const actual = names.get(id);
    if (actual !== name) {
      return {
        reason: `This database's migration history would skip ${id}_${name} (recorded: ${actual ?? "nothing"}). Start the build that wrote it, or report this migration history so an upgrade path can be added.`,
      };
    }
  }
  return { history, latest, preview: history !== recorded };
}

/**
 * Callers check the tag of Effect's error, so this extends it. The message says which build to
 * start, so the CLI prints it without a stack trace.
 */
class UnsupportedMigrationHistoryError extends Migrator.MigrationError {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

export const checkMigrations = Effect.fn("checkMigrations")(function* (throughId?: number) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return { latest: 0, preview: false };
  const recorded = yield* sql<MigrationRow>`
    SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  const result = checkMigrationHistory(recorded, throughId);
  if (result.reason !== undefined) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "BadState",
      message: result.reason,
    });
  }
  const divergent = result.history.flatMap(({ id, name }) => {
    const expected = manifestNames.get(id);
    return expected === name ? [] : [`${id}:${name} (this build: ${expected ?? "unknown"})`];
  });
  if (divergent.length > 0) {
    yield* Effect.logWarning(
      "Database migration history diverges from this build; recorded migration ids are skipped, not reconciled by name.",
    ).pipe(Effect.annotateLogs({ divergent }));
  }
  return { latest: result.latest, preview: result.preview };
});

export const isDatabaseBusy = (cause: unknown) =>
  SqlError.isSqlError(cause) && cause.reason._tag === "LockTimeoutError";

// Closing a writer can checkpoint a WAL left by a crashed server, even without a single write.
export const checkDatabaseFile = Effect.fn("checkDatabaseFile")(function* (
  filename: string,
  options?: {
    readonly writerWorker?: boolean;
    readonly sqliteClientLayer?: typeof NodeSqliteClient.layer;
  },
) {
  const clientLayer = options?.sqliteClientLayer ?? NodeSqliteClient.layer;
  yield* checkMigrations().pipe(
    Effect.provide(
      clientLayer({
        ...(options?.writerWorker === undefined ? {} : { writerWorker: options.writerWorker }),
        filename,
        readonly: true,
      }),
    ),
  );
});

const run = Migrator.make({});

export interface RunMigrationsOptions {
  readonly toMigrationInclusive?: number | undefined;
}

export const runMigrations = Effect.fn("runMigrations")(function* ({
  toMigrationInclusive,
}: RunMigrationsOptions = {}) {
  const progress = yield* Effect.serviceOption(DatabaseMigrationProgress.DatabaseMigrationProgress);
  const { latest: latestRecordedId, preview } = yield* checkMigrations(toMigrationInclusive);
  // The desktop waits past its readiness budget until the finished line follows this one.
  if (preview || latestRecordedId < (toMigrationInclusive ?? BUILD_MIGRATION_HEAD)) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  }
  const previewMigrations = preview ? yield* reconcileV2PreviewMigration() : [];
  const pending = migrationEntries.filter(
    ([id]) =>
      id > latestRecordedId && (toMigrationInclusive === undefined || id <= toMigrationInclusive),
  );
  // One transaction per migration: an index build on a large database can take minutes, and a
  // restart then resumes after the last finished migration instead of rolling all of them back.
  const executedMigrations: Array<readonly [id: number, name: string]> = [...previewMigrations];
  yield* Effect.gen(function* () {
    const prefetch =
      latestRecordedId > 0 &&
      pending.some(([id]) => id === 148 || id === 158 || id === 162 || id === 194)
        ? yield* migrationPrefetch()
        : undefined;
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) || (index === 0 && prefetch) ? { long: true } : {}),
      };
      if (Option.isSome(progress)) {
        yield* Ref.set(progress.value.current, step);
      }
      if (latestRecordedId > 0) {
        yield* Effect.log(formatDatabaseMigrationProgress(step)).pipe(
          Effect.annotateLogs({
            migration: `${id}_${name}`,
            progress: `${index + 1} of ${pending.length}`,
          }),
        );
      }
      if (index === 0 && prefetch) yield* prefetch;
      executedMigrations.push(...(yield* run({ loader: makeMigrationLoader(id) })));
    }
  }).pipe(
    Effect.scoped,
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));

  return executedMigrations;
});
