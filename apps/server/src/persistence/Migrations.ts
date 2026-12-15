import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { DEFAULT_APP_DISPLAY_NAME } from "../appDisplayName.ts";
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

import Migration0001 from "./Migrations/001_OrchestrationEvents.ts";
import Migration0002 from "./Migrations/002_OrchestrationCommandReceipts.ts";
import Migration0003 from "./Migrations/003_CheckpointDiffBlobs.ts";
import Migration0004 from "./Migrations/004_ProviderSessionRuntime.ts";
import Migration0005 from "./Migrations/005_Projections.ts";
import Migration0006 from "./Migrations/006_ProjectionThreadSessionRuntimeModeColumns.ts";
import Migration0007 from "./Migrations/007_ProjectionThreadMessageAttachments.ts";
import Migration0008 from "./Migrations/008_ProjectionThreadActivitySequence.ts";
import Migration0009 from "./Migrations/009_ProviderSessionRuntimeMode.ts";
import Migration0010 from "./Migrations/010_ProjectionThreadsRuntimeMode.ts";
import Migration0011 from "./Migrations/011_OrchestrationThreadCreatedRuntimeMode.ts";
import Migration0012 from "./Migrations/012_ProjectionThreadsInteractionMode.ts";
import Migration0013 from "./Migrations/013_ProjectionThreadProposedPlans.ts";
import Migration0014 from "./Migrations/014_ProjectionThreadProposedPlanImplementation.ts";
import Migration0015 from "./Migrations/015_ProjectionTurnsSourceProposedPlan.ts";
import Migration0016 from "./Migrations/016_CanonicalizeModelSelections.ts";
import Migration0017 from "./Migrations/017_ProjectionThreadsArchivedAt.ts";
import Migration0018 from "./Migrations/018_ProjectionThreadsArchivedAtIndex.ts";
import Migration0019 from "./Migrations/019_ProjectionSnapshotLookupIndexes.ts";
import Migration0020 from "./Migrations/020_AuthAccessManagement.ts";
import Migration0021 from "./Migrations/021_AuthSessionClientMetadata.ts";
import Migration0022 from "./Migrations/022_AuthSessionLastConnectedAt.ts";
import Migration0023 from "./Migrations/023_ProjectionThreadShellSummary.ts";
import Migration0024 from "./Migrations/024_BackfillProjectionThreadShellSummary.ts";
import Migration0025 from "./Migrations/025_CleanupInvalidProjectionPendingApprovals.ts";
import Migration0026 from "./Migrations/026_CanonicalizeModelSelectionOptions.ts";
import Migration0027 from "./Migrations/027_ProviderSessionRuntimeInstanceId.ts";
import Migration0028 from "./Migrations/028_ProjectionThreadSessionInstanceId.ts";
import Migration0029 from "./Migrations/029_ProjectionThreadDetailOrderingIndexes.ts";
import Migration0030 from "./Migrations/030_ProjectionThreadShellArchiveIndexes.ts";
import Migration0031 from "./Migrations/031_AuthAuthorizationScopes.ts";
import Migration0032 from "./Migrations/032_AuthPairingProofKeyThumbprint.ts";
import Migration0033 from "./Migrations/033_ProjectionThreadsSettled.ts";
import Migration0034 from "./Migrations/034_ProjectionThreadsSnoozed.ts";
import Migration0035 from "./Migrations/035_ProjectionThreadTitleRegeneration.ts";
import Migration0036 from "./Migrations/036_ProjectionThreadsPinned.ts";
import Migration0037 from "./Migrations/037_ProjectionTurnsKeysetIndex.ts";
import Migration0038 from "./Migrations/038_ProjectionThreadsPinOrderKey.ts";
import Migration0039 from "./Migrations/039_ProjectionProjectsDefaultThreadEnvMode.ts";
import Migration0040 from "./Migrations/040_ProjectionProjectFaviconPath.ts";
import Migration0041 from "./Migrations/041_ProjectionThreadsGoal.ts";
import Migration0042 from "./Migrations/042_ProjectionThreadTurnQueue.ts";
import Migration0043 from "./Migrations/043_ProjectionThreadsActiveOrderKey.ts";
import Migration0044 from "./Migrations/044_ProjectionThreadMessageCorrections.ts";
import Migration0045 from "./Migrations/041_AuthSessionClientConnection.ts";
import Migration0046 from "./Migrations/046_ProjectionThreadLinkedPullRequest.ts";
import Migration0047 from "./Migrations/043_ProjectionThreadsUnsettledAt.ts";
import Migration0048 from "./Migrations/044_ClearAutomaticProjectModelDefaults.ts";
import Migration0049 from "./Migrations/045_ProjectionProjectsAutoPull.ts";
import Migration0050 from "./Migrations/046_RepairAutomaticSettlementTimestamps.ts";
import Migration0051 from "./Migrations/047_ProjectionProjectIcon.ts";
// Upstream 048; renumbered to the next free fork id. Upstream's
// 049_ProjectionThreadsActiveOrderKey duplicates fork migration 43, so it is not
// re-registered here.
import Migration0052 from "./Migrations/048_ProjectionThreadBranchPullRequest.ts";
// Upstream 050; renumbered to the next free fork id.
import Migration0053 from "./Migrations/050_ProjectionThreadPullRequests.ts";
// Upstream 051; renumbered to the next free fork id.
import Migration0054 from "./Migrations/051_ProjectionThreadMessageContext.ts";
// Upstream 052; renumbered to the next free fork id.
import Migration0055 from "./Migrations/052_ProjectionThreadTitleState.ts";
// Upstream 053 (PR #11215); renumbered to the next free fork id.
import Migration0056 from "./Migrations/053_ProjectionUsageLimitResume.ts";
// Upstream 053 (PR #11846); file renumbered to 055 and registered as the next free fork id.
import Migration0057 from "./Migrations/055_ProjectionThreadsAutoSettleDisabledAt.ts";
// Upstream 053 (PR #9124); file renumbered to 056 and registered as the next free fork id.
import Migration0058 from "./Migrations/056_ProjectionThreadsLastVisitedAt.ts";
// Fork migration for self-hosted push device registrations (ochen1 port).
import Migration0059 from "./Migrations/069_SelfHostedPushDevices.ts";
// Fork migration for native Pi lifecycle overrides (bdsqqq port).
import Migration0060 from "./Migrations/071_PiExternalLifecycleOverrides.ts";
// Fork-only: scheduled send time / recurrence on queued turns (KamiCode port).
import Migration0061 from "./Migrations/066_ProjectionThreadTurnQueueScheduledFor.ts";
import Migration0062 from "./Migrations/067_ProjectionThreadTurnQueueRecurrence.ts";
// Upstream 053 (PR #7721); registered as the next free fork id.
import Migration0063 from "./Migrations/053_PullRequestFilesViewed.ts";
import Migration0064 from "./Migrations/055_OrchestrationV2.ts";
import Migration0065 from "./Migrations/056_RemoveRedundantProjectionIndexes.ts";
// Upstream 057/058; registered as the next free fork ids.
import Migration0066 from "./Migrations/057_ScheduledTaskWebhooks.ts";
import Migration0067 from "./Migrations/058_WebhookRelayDeliveries.ts";
// Upstream 059; registered as the next free fork id.
import Migration0068 from "./Migrations/059_McpAppModelContext.ts";
// Upstream 060; registered as the next free fork id.
import Migration0069 from "./Migrations/060_ThreadSnapshotWindowIndexes.ts";
// Upstream 061 (PR review guides); registered as the next free fork id.
import Migration0070 from "./Migrations/061_PullRequestReviewGuides.ts";
// Upstream 062; registered as the next free fork id.
import Migration0071 from "./Migrations/062_ThreadFailureLookupIndex.ts";
// Upstream 063/064; registered as the next free fork ids.
import Migration0072 from "./Migrations/063_DropUnusedV1Projections.ts";
import Migration0073 from "./Migrations/064_CanonicalizeThreadPullRequestLinks.ts";
// Upstream 065; registered as the next free fork id.
import Migration0074 from "./Migrations/065_CodexUsageNativeTurnIndex.ts";
// Upstream 066 (repair client settlement timestamps); registered as the next free fork id.
import Migration0075 from "./Migrations/066_RepairClientSettlementTimestamps.ts";
// Upstream 067 (webhook dedupe); registered as the next free fork id.
import Migration0076 from "./Migrations/067_WebhookDedupe.ts";
// Upstream 068/069; registered as the next free fork ids.
import Migration0077 from "./Migrations/068_ShellStopRequestIndex.ts";
import Migration0078 from "./Migrations/069_ThreadMessageSearch.ts";
// Upstream 070-072 (peer links); registered as the next free fork ids.
import Migration0079 from "./Migrations/070_PeerLinks.ts";
import Migration0080 from "./Migrations/071_PeerLinkFence.ts";
import Migration0081 from "./Migrations/072_WaitingLinkRequestIndex.ts";
// Upstream 073 (active turn item indexes); registered as the next free fork id.
import Migration0082 from "./Migrations/073_ActiveTurnItemIndexes.ts";
// Upstream 074-076 (search placeholders, subagent delivery state, project pin/archive);
// registered as the next free fork ids.
import Migration0083 from "./Migrations/074_ExcludeAttachmentPlaceholdersFromSearch.ts";
import Migration0084 from "./Migrations/075_SubagentDeliveryState.ts";
import Migration0085 from "./Migrations/076_ProjectionProjectsPinArchive.ts";
// Upstream 077 (repair boolean settledOverride); registered as the next free fork id.
import Migration0086 from "./Migrations/077_RepairBooleanSettledOverride.ts";
// Upstream 078 (drop orchestration event correlation index); registered as the next free fork id.
import Migration0087 from "./Migrations/078_DropOrchestrationEventCorrelationIndex.ts";
// Upstream 079 (delegated recovery indexes); registered as the next free fork id.
import Migration0088 from "./Migrations/079_DelegatedRecoveryIndexes.ts";
// Upstream 080 (scheduled task thread mode); registered as the next free fork id.
import Migration0089 from "./Migrations/080_ScheduledTaskThreadMode.ts";
// Upstream 081-087; registered as the next free fork ids (90-96).
import Migration0090 from "./Migrations/081_ProjectionMessageSearchText.ts";
import Migration0091 from "./Migrations/082_TurnItemConversationIndex.ts";
import Migration0092 from "./Migrations/083_CommandReadIndexes.ts";
import Migration0093 from "./Migrations/084_LastExecutedRunIndex.ts";
import Migration0094 from "./Migrations/085_TurnItemCounts.ts";
import Migration0095 from "./Migrations/086_QueuedTurnInputIndex.ts";
import Migration0096 from "./Migrations/087_ProjectionProjectsCustomTitle.ts";
// Upstream 088-092; registered as the next free fork ids (97-101).
import Migration0097 from "./Migrations/088_TurnItemTypeStatusIndex.ts";
import Migration0098 from "./Migrations/089_ShellThreadReadIndexes.ts";
import Migration0099 from "./Migrations/090_AuthConnectDevices.ts";
import Migration0100 from "./Migrations/091_AuthConnectDeniedRequests.ts";
import Migration0101 from "./Migrations/092_QueuedTurnInputIndexJsonValid.ts";
import Migration0102 from "./Migrations/093_ProviderTurnAttemptIndex.ts";
import Migration0103 from "./Migrations/094_TurnItemMessageOrdinalIndex.ts";
// Upstream 095-098; registered as the next free fork ids.
import Migration0104 from "./Migrations/095_TurnItemInlineWorkOutput.ts";
import Migration0105 from "./Migrations/096_RepairStaleTitleRegeneration.ts";
import Migration0106 from "./Migrations/097_IssueTrackerBindings.ts";
import Migration0107 from "./Migrations/098_ActiveShellIndexIndexes.ts";
// Upstream 099-102; registered as the next free fork ids.
import Migration0108 from "./Migrations/099_BackgroundRecoveryIndexes.ts";
import Migration0109 from "./Migrations/100_TurnStartReadIndexes.ts";
import Migration0110 from "./Migrations/101_DelegatedTaskReadIndexes.ts";
import Migration0111 from "./Migrations/102_ThreadItemCounts.ts";
// Upstream 103-111; registered as the next free fork ids.
import Migration0112 from "./Migrations/103_IssueTrackerAdditionalScopes.ts";
import Migration0113 from "./Migrations/104_ProjectionProjectsTrackedFolders.ts";
import Migration0114 from "./Migrations/105_TaskFolders.ts";
import Migration0115 from "./Migrations/106_WorktreePathKeyIndex.ts";
import Migration0116 from "./Migrations/107_DeferredSlashCommandIndex.ts";
import Migration0117 from "./Migrations/108_AgentFeedback.ts";
import Migration0118 from "./Migrations/109_IssueTrackerAccounts.ts";
import Migration0119 from "./Migrations/110_Workflows.ts";
import Migration0120 from "./Migrations/111_SupersededRunAttemptIndex.ts";
// Upstream 112-117; registered as the next free fork ids.
import Migration0121 from "./Migrations/112_LayoutCommandApprovals.ts";
import Migration0122 from "./Migrations/113_WorkflowSkippedRuns.ts";
import Migration0123 from "./Migrations/114_WorkflowRunIndexes.ts";
import Migration0124 from "./Migrations/115_WorkflowRunTags.ts";
import Migration0125 from "./Migrations/116_ForkHistoryMembership.ts";
import Migration0126 from "./Migrations/117_WorkflowMailSender.ts";
// Upstream 118-119; registered as the next free fork ids.
import Migration0127 from "./Migrations/118_WorkflowPools.ts";
import Migration0128 from "./Migrations/119_WorkflowRunSubject.ts";
// Upstream 120-124; registered as the next free fork ids.
import Migration0129 from "./Migrations/120_PeerLinkReachabilityErrors.ts";
import Migration0130 from "./Migrations/121_AgentFeedbackErrorCode.ts";
import Migration0131 from "./Migrations/122_WorkflowOpenedRunReceipts.ts";
import Migration0132 from "./Migrations/123_WorkflowRunTagIndex.ts";
import Migration0133 from "./Migrations/124_PullRequestThreadIndex.ts";
// Upstream 125; registered as the next free fork id.
import Migration0134 from "./Migrations/125_WorkflowRunReferenceLookup.ts";
// Upstream 126-130; registered as the next free fork ids.
import Migration0135 from "./Migrations/126_ScheduledTaskPendingOutcome.ts";
import Migration0136 from "./Migrations/127_ScheduledRunPromptIndex.ts";
import Migration0137 from "./Migrations/128_RunRestartContinuationIndex.ts";
import Migration0138 from "./Migrations/129_PendingSettleScripts.ts";
import Migration0139 from "./Migrations/130_CleanMessageSearchIndex.ts";
// Upstream 131-133; registered as the next free fork ids.
import Migration0140 from "./Migrations/131_WorkflowRunResultPreviews.ts";
import Migration0141 from "./Migrations/132_DropCommandReceiptSequenceIndex.ts";
import Migration0142 from "./Migrations/133_StripStoredToolOutputImageBytes.ts";
// Upstream 134-135; registered as the next free fork ids.
import Migration0143 from "./Migrations/134_RefreshLinkLabelSearchText.ts";
import Migration0144 from "./Migrations/135_ScheduledTaskGateScript.ts";
// Upstream 136-146; registered as the next free fork ids.
import Migration0145 from "./Migrations/136_DropUnusedNodeAndTurnItemIndexes.ts";
import Migration0146 from "./Migrations/137_EffectClaimIndex.ts";
import Migration0147 from "./Migrations/138_ActiveShellIndexDelegatedFrom.ts";
import Migration0148 from "./Migrations/139_TurnItemFoldPlanningIndexes.ts";
import Migration0149 from "./Migrations/140_LimitRecoveryWakeIndex.ts";
import Migration0150 from "./Migrations/141_PendingHandoffIndex.ts";
import Migration0151 from "./Migrations/142_ThreadWorktreeLookupIndex.ts";
import Migration0152 from "./Migrations/143_IssueThreadIndex.ts";
import Migration0153 from "./Migrations/144_ScheduledTaskSendMode.ts";
import Migration0154 from "./Migrations/145_SubagentResultTransferIndex.ts";
import Migration0155 from "./Migrations/146_EffectOutboxPruneIndex.ts";
// Upstream 147; registered as the next free fork id.
import Migration0156 from "./Migrations/147_WorkflowStepThreadIndex.ts";

const migrationEntries = [
  [1, "OrchestrationEvents", Migration0001],
  [2, "OrchestrationCommandReceipts", Migration0002],
  [3, "CheckpointDiffBlobs", Migration0003],
  [4, "ProviderSessionRuntime", Migration0004],
  [5, "Projections", Migration0005],
  [6, "ProjectionThreadSessionRuntimeModeColumns", Migration0006],
  [7, "ProjectionThreadMessageAttachments", Migration0007],
  [8, "ProjectionThreadActivitySequence", Migration0008],
  [9, "ProviderSessionRuntimeMode", Migration0009],
  [10, "ProjectionThreadsRuntimeMode", Migration0010],
  [11, "OrchestrationThreadCreatedRuntimeMode", Migration0011],
  [12, "ProjectionThreadsInteractionMode", Migration0012],
  [13, "ProjectionThreadProposedPlans", Migration0013],
  [14, "ProjectionThreadProposedPlanImplementation", Migration0014],
  [15, "ProjectionTurnsSourceProposedPlan", Migration0015],
  [16, "CanonicalizeModelSelections", Migration0016],
  [17, "ProjectionThreadsArchivedAt", Migration0017],
  [18, "ProjectionThreadsArchivedAtIndex", Migration0018],
  [19, "ProjectionSnapshotLookupIndexes", Migration0019],
  [20, "AuthAccessManagement", Migration0020],
  [21, "AuthSessionClientMetadata", Migration0021],
  [22, "AuthSessionLastConnectedAt", Migration0022],
  [23, "ProjectionThreadShellSummary", Migration0023],
  [24, "BackfillProjectionThreadShellSummary", Migration0024],
  [25, "CleanupInvalidProjectionPendingApprovals", Migration0025],
  [26, "CanonicalizeModelSelectionOptions", Migration0026],
  [27, "ProviderSessionRuntimeInstanceId", Migration0027],
  [28, "ProjectionThreadSessionInstanceId", Migration0028],
  [29, "ProjectionThreadDetailOrderingIndexes", Migration0029],
  [30, "ProjectionThreadShellArchiveIndexes", Migration0030],
  [31, "AuthAuthorizationScopes", Migration0031],
  [32, "AuthPairingProofKeyThumbprint", Migration0032],
  [33, "ProjectionThreadsSettled", Migration0033],
  [34, "ProjectionThreadsSnoozed", Migration0034],
  [35, "ProjectionThreadTitleRegeneration", Migration0035],
  [36, "ProjectionThreadsPinned", Migration0036],
  [37, "ProjectionTurnsKeysetIndex", Migration0037],
  [38, "ProjectionThreadsPinOrderKey", Migration0038],
  [39, "ProjectionProjectsDefaultThreadEnvMode", Migration0039],
  [40, "ProjectionProjectFaviconPath", Migration0040],
  [41, "ProjectionThreadsGoal", Migration0041],
  [42, "ProjectionThreadTurnQueue", Migration0042],
  [43, "ProjectionThreadsActiveOrderKey", Migration0043],
  [44, "ProjectionThreadMessageCorrections", Migration0044],
  [45, "AuthSessionClientConnection", Migration0045],
  [46, "ProjectionThreadLinkedPullRequest", Migration0046],
  [47, "ProjectionThreadsUnsettledAt", Migration0047],
  [48, "ClearAutomaticProjectModelDefaults", Migration0048],
  [49, "ProjectionProjectsAutoPull", Migration0049],
  [50, "RepairAutomaticSettlementTimestamps", Migration0050],
  [51, "ProjectionProjectIcon", Migration0051],
  [52, "ProjectionThreadBranchPullRequest", Migration0052],
  [53, "ProjectionThreadPullRequests", Migration0053],
  [54, "ProjectionThreadMessageContext", Migration0054],
  [55, "ProjectionThreadTitleState", Migration0055],
  [56, "ProjectionUsageLimitResume", Migration0056],
  [57, "ProjectionThreadsAutoSettleDisabledAt", Migration0057],
  [58, "ProjectionThreadsLastVisitedAt", Migration0058],
  [59, "SelfHostedPushDevices", Migration0059],
  [60, "PiExternalLifecycleOverrides", Migration0060],
  [61, "ProjectionThreadTurnQueueScheduledFor", Migration0061],
  [62, "ProjectionThreadTurnQueueRecurrence", Migration0062],
  [63, "PullRequestFilesViewed", Migration0063],
  // Preserve this migration's schema. Future V2 schema changes need new migrations.
  [64, "OrchestrationV2", Migration0064],
  [65, "RemoveRedundantProjectionIndexes", Migration0065],
  // Upstream 057/058 (webhook tasks, #15085/#15086); registered as the next free fork ids.
  [66, "ScheduledTaskWebhooks", Migration0066],
  [67, "WebhookRelayDeliveries", Migration0067],
  // Upstream 059 (MCP app model context); registered as the next free fork id.
  [68, "McpAppModelContext", Migration0068],
  [69, "ThreadSnapshotWindowIndexes", Migration0069],
  // Upstream 061 (PR review guides); registered as the next free fork id.
  [70, "PullRequestReviewGuides", Migration0070],
  // Upstream 062 (thread failure lookup index); registered as the next free fork id.
  [71, "ThreadFailureLookupIndex", Migration0071],
  // Upstream 063/064 (drop unused V1 projections, canonicalize thread PR links);
  // registered as the next free fork ids.
  [72, "DropUnusedV1Projections", Migration0072],
  [73, "CanonicalizeThreadPullRequestLinks", Migration0073],
  // Upstream 065 (Codex usage native turn index); registered as the next free fork id.
  [74, "CodexUsageNativeTurnIndex", Migration0074],
  // Upstream 066 (repair client settlement timestamps); registered as the next free fork id.
  [75, "RepairClientSettlementTimestamps", Migration0075],
  // Upstream 067 (webhook dedupe); registered as the next free fork id.
  [76, "WebhookDedupe", Migration0076],
  // Upstream 068/069 (shell stop request index, thread message search); next free fork ids.
  [77, "ShellStopRequestIndex", Migration0077],
  [78, "ThreadMessageSearch", Migration0078],
  // Upstream 070-072 (peer links); next free fork ids.
  [79, "PeerLinks", Migration0079],
  [80, "PeerLinkFence", Migration0080],
  [81, "WaitingLinkRequestIndex", Migration0081],
  // Upstream 073 (active turn item indexes); next free fork id.
  [82, "ActiveTurnItemIndexes", Migration0082],
  // Upstream 074-076; next free fork ids.
  [83, "ExcludeAttachmentPlaceholdersFromSearch", Migration0083],
  [84, "SubagentDeliveryState", Migration0084],
  [85, "ProjectionProjectsPinArchive", Migration0085],
  // Upstream 077 (repair boolean settledOverride); next free fork id.
  [86, "RepairBooleanSettledOverride", Migration0086],
  // Upstream 078 (drop orchestration event correlation index); next free fork id.
  [87, "DropOrchestrationEventCorrelationIndex", Migration0087],
  // Upstream 079 (delegated recovery indexes); next free fork id.
  [88, "DelegatedRecoveryIndexes", Migration0088],
  // Upstream 080 (scheduled task thread mode); next free fork id.
  [89, "ScheduledTaskThreadMode", Migration0089],
  // Upstream 081-087; next free fork ids.
  [90, "ProjectionMessageSearchText", Migration0090],
  [91, "TurnItemConversationIndex", Migration0091],
  [92, "CommandReadIndexes", Migration0092],
  [93, "LastExecutedRunIndex", Migration0093],
  [94, "TurnItemCounts", Migration0094],
  [95, "QueuedTurnInputIndex", Migration0095],
  [96, "ProjectionProjectsCustomTitle", Migration0096],
  // Upstream 088-092; next free fork ids.
  [97, "TurnItemTypeStatusIndex", Migration0097],
  [98, "ShellThreadReadIndexes", Migration0098],
  [99, "AuthConnectDevices", Migration0099],
  [100, "AuthConnectDeniedRequests", Migration0100],
  [101, "QueuedTurnInputIndexJsonValid", Migration0101],
  [102, "ProviderTurnAttemptIndex", Migration0102],
  [103, "TurnItemMessageOrdinalIndex", Migration0103],
  // Upstream 095-098 (inline work output, stale title repair, issue trackers, shell indexes).
  [104, "TurnItemInlineWorkOutput", Migration0104],
  [105, "RepairStaleTitleRegeneration", Migration0105],
  [106, "IssueTrackerBindings", Migration0106],
  [107, "ActiveShellIndexIndexes", Migration0107],
  // Upstream 099-102 (recovery/turn-start/delegated-task indexes, thread item counts).
  [108, "BackgroundRecoveryIndexes", Migration0108],
  [109, "TurnStartReadIndexes", Migration0109],
  [110, "DelegatedTaskReadIndexes", Migration0110],
  [111, "ThreadItemCounts", Migration0111],
  // Upstream 103-111 (issue trackers, task folders, workflows, agent feedback, indexes).
  [112, "IssueTrackerAdditionalScopes", Migration0112],
  [113, "ProjectionProjectsTrackedFolders", Migration0113],
  [114, "TaskFolders", Migration0114],
  [115, "WorktreePathKeyIndex", Migration0115],
  [116, "DeferredSlashCommandIndex", Migration0116],
  [117, "AgentFeedback", Migration0117],
  [118, "IssueTrackerAccounts", Migration0118],
  [119, "Workflows", Migration0119],
  [120, "SupersededRunAttemptIndex", Migration0120],
  // Upstream 112-117 (layout command approvals, workflow runs, fork history).
  [121, "LayoutCommandApprovals", Migration0121],
  [122, "WorkflowSkippedRuns", Migration0122],
  [123, "WorkflowRunIndexes", Migration0123],
  [124, "WorkflowRunTags", Migration0124],
  [125, "ForkHistoryMembership", Migration0125],
  [126, "WorkflowMailSender", Migration0126],
  // Upstream 118-119 (workflow pools, workflow run subject).
  [127, "WorkflowPools", Migration0127],
  [128, "WorkflowRunSubject", Migration0128],
  // Upstream 120-124 (peer link errors, agent feedback code, workflow receipts/tags, PR thread index).
  [129, "PeerLinkReachabilityErrors", Migration0129],
  [130, "AgentFeedbackErrorCode", Migration0130],
  [131, "WorkflowOpenedRunReceipts", Migration0131],
  [132, "WorkflowRunTagIndex", Migration0132],
  [133, "PullRequestThreadIndex", Migration0133],
  // Upstream 125 (workflow run reference lookup).
  [134, "WorkflowRunReferenceLookup", Migration0134],
  // Upstream 126-130.
  [135, "ScheduledTaskPendingOutcome", Migration0135],
  [136, "ScheduledRunPromptIndex", Migration0136],
  [137, "RunRestartContinuationIndex", Migration0137],
  [138, "PendingSettleScripts", Migration0138],
  [139, "CleanMessageSearchIndex", Migration0139],
  // Upstream 131-133.
  [140, "WorkflowRunResultPreviews", Migration0140],
  [141, "DropCommandReceiptSequenceIndex", Migration0141],
  [142, "StripStoredToolOutputImageBytes", Migration0142],
  // Upstream 134-135.
  [143, "RefreshLinkLabelSearchText", Migration0143],
  [144, "ScheduledTaskGateScript", Migration0144],
  // Upstream 136-146; registered as the next free fork ids.
  [145, "DropUnusedNodeAndTurnItemIndexes", Migration0145],
  [146, "EffectClaimIndex", Migration0146],
  [147, "ActiveShellIndexDelegatedFrom", Migration0147],
  [148, "TurnItemFoldPlanningIndexes", Migration0148],
  [149, "LimitRecoveryWakeIndex", Migration0149],
  [150, "PendingHandoffIndex", Migration0150],
  [151, "ThreadWorktreeLookupIndex", Migration0151],
  [152, "IssueThreadIndex", Migration0152],
  [153, "ScheduledTaskSendMode", Migration0153],
  [154, "SubagentResultTransferIndex", Migration0154],
  [155, "EffectOutboxPruneIndex", Migration0155],
  // Upstream 147.
  [156, "WorkflowStepThreadIndex", Migration0156],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Each of these scans or rewrites every turn item, event, or message: 148 (upstream 139) took 38s
// on a 10 GB database. Startup screens warn before these, so tag new ones. Fork ids, mapped by name.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  69, 71, 73, 75, 77, 78, 81, 82, 90, 91, 94, 95, 97, 101, 103, 104, 108, 139, 142, 143, 148,
]);

const makeMigrationLoader = (throughId?: number) =>
  Migrator.fromRecord(
    Object.fromEntries(
      migrationEntries
        .filter(([id]) => throughId === undefined || id <= throughId)
        .map(([id, name, migration]) => [`${id}_${name}`, migration]),
    ),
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
    return yield* new Migrator.MigrationError({ kind: "BadState", message: result.reason });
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
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) ? { long: true } : {}),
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
      executedMigrations.push(...(yield* run({ loader: makeMigrationLoader(id) })));
    }
  }).pipe(
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));

  return executedMigrations;
});
