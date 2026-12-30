import {
  isManagedSettingPath,
  type ManagedPolicySummary,
  managedRuntimeModeDenial,
} from "@t3tools/contracts/managedPolicy";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { useGT, useMessages } from "gt-react";

import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "./settingsLayout";

const INHERIT = "inherit";

/** The permission mode new threads start in, for one provider or for every provider without its own. */
export function NewThreadPermissionsRow({
  description,
  ariaLabel,
  settingPath,
  managedPolicy,
  value,
  inheritedMode,
  disabled,
  onChange,
}: {
  readonly description: string;
  readonly ariaLabel: string;
  readonly settingPath: "defaultRuntimeMode" | "providerRuntimeModeDefaults";
  readonly managedPolicy: ManagedPolicySummary | undefined;
  /** Null where the provider follows `inheritedMode`. */
  readonly value: RuntimeMode | null;
  /** Offers following this mode instead of choosing one. */
  readonly inheritedMode?: RuntimeMode | undefined;
  readonly disabled: boolean;
  readonly onChange: (next: RuntimeMode | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const modeLabel = (mode: RuntimeMode) => m(runtimeModeConfig[mode].label);
  const inheritLabel =
    inheritedMode === undefined ? null : gt`Default (${{ mode: modeLabel(inheritedMode) }})`;
  return (
    <SettingsRow
      title={gt`New thread permissions`}
      description={description}
      managed={
        managedPolicy !== undefined && isManagedSettingPath(managedPolicy, settingPath)
          ? gt`Managed by ${{ organization: managedPolicy.organization }}.`
          : undefined
      }
      control={
        <Select
          value={value ?? INHERIT}
          disabled={disabled}
          onValueChange={(next) => {
            if (next === INHERIT) {
              onChange(null);
              return;
            }
            const mode = runtimeModeOptions.find((option) => option === next);
            if (mode !== undefined) onChange(mode);
          }}
        >
          <SelectTrigger size="sm" aria-label={ariaLabel}>
            <SelectValue>{value === null ? inheritLabel : modeLabel(value)}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {inheritLabel === null ? null : <SelectItem value={INHERIT}>{inheritLabel}</SelectItem>}
            {runtimeModeOptions.map((mode) => (
              <SelectItem
                key={mode}
                value={mode}
                disabled={managedRuntimeModeDenial(managedPolicy, mode) !== undefined}
              >
                {modeLabel(mode)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
