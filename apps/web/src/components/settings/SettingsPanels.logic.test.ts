import { describe, expect, it } from "vite-plus/test";
import {
  autoSettleDaysField,
  type AutoSettleDaysField,
  commitAutoSettleDaysField,
  editAutoSettleDaysField,
  normalizeProviderHealthIntervalSeconds,
  PROVIDER_HEALTH_INTERVAL_MIN_SECONDS,
  syncAutoSettleDaysField,
} from "./SettingsPanels.logic";

describe("normalizeProviderHealthIntervalSeconds", () => {
  const min = PROVIDER_HEALTH_INTERVAL_MIN_SECONDS;

  it("keeps zero and values at or above the minimum", () => {
    expect(normalizeProviderHealthIntervalSeconds(0, min)).toBe(0);
    expect(normalizeProviderHealthIntervalSeconds(min, 0)).toBe(min);
    expect(normalizeProviderHealthIntervalSeconds(600, min)).toBe(600);
  });

  it("snaps a value typed below the minimum down to disabled when decreasing", () => {
    expect(normalizeProviderHealthIntervalSeconds(min - 15, min)).toBe(0);
  });

  it("snaps a value typed below the minimum up to the minimum when increasing", () => {
    expect(normalizeProviderHealthIntervalSeconds(15, 0)).toBe(min);
  });

  it("treats a negative value as disabled", () => {
    expect(normalizeProviderHealthIntervalSeconds(-5, min)).toBe(0);
  });
});

describe("auto-settle days field", () => {
  const type = (field: AutoSettleDaysField, ...drafts: string[]) =>
    drafts.reduce(editAutoSettleDaysField, field);

  it("saves only the finished edit, never a value typed on the way", () => {
    const typed = type(autoSettleDaysField(14), "1", "", "3", "30");
    expect(typed.pending).toBeNull();

    const committed = commitAutoSettleDaysField(typed);
    expect(committed.submit).toBe(30);
    expect(commitAutoSettleDaysField(committed.field).submit).toBeNull();

    const confirmed = syncAutoSettleDaysField(committed.field, 30);
    expect(confirmed).toMatchObject({ saved: 30, draft: "30", pending: null });
  });

  it.each(["0", "91"])("restores the saved value for %j", (draft) => {
    const committed = commitAutoSettleDaysField(type(autoSettleDaysField(14), draft));
    expect(committed.submit).toBeNull();
    expect(committed.field.draft).toBe("14");
  });
});
