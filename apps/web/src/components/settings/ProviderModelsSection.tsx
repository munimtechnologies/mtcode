import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  DragOverlay,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  type SortingStrategy,
} from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import { GripVerticalIcon, MoreVertical, PlusIcon, StarIcon } from "lucide-react";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { memo, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import {
  customModelPlaceholder,
  customModelSlugProblem,
  supportsCustomModels,
} from "@t3tools/client-runtime/custom-model-editor";
import {
  bulkHideModels,
  describeModelCapabilities,
  foldProviderModels,
  type ListedModel,
  listProviderModels,
  providerModelCounts,
} from "@t3tools/client-runtime/provider-models";
import type { CustomModelDefinition } from "@t3tools/shared/model";

import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { CustomModelEditor } from "./CustomModelEditor";
import { SettingsSection } from "./settingsLayout";

const UNDO_TOAST_MS = 10_000;
const NO_SLUGS: ReadonlySet<string> = new Set();
const NO_HELD_PLACEMENTS: ReadonlyMap<string, boolean> = new Map();

/**
 * The list is one flat sortable flow, labels included, so a drop is a plain array move whose
 * landing segment decides the row's favorite and hidden state.
 */
export const ALL_LABEL_ID = "label:all";
export const HIDDEN_LABEL_ID = "label:hidden";
/** Drop slots shown in place of an empty segment; they take part in the flow like the labels. */
const ENABLED_SLOT_ID = "label:enabled-slot";
export const HIDDEN_SLOT_ID = "label:hidden-slot";
const MARKER_IDS = new Set([ALL_LABEL_ID, HIDDEN_LABEL_ID, ENABLED_SLOT_ID, HIDDEN_SLOT_ID]);
const isMarkerId = (id: string) => MARKER_IDS.has(id);

export type ModelListSegment = "favorites" | "enabled" | "hidden";

/** The flat list after moving `activeId` onto `overId`; the same array when that is a no-op. */
function moveModelListItem(
  items: ReadonlyArray<string>,
  activeId: string,
  overId: string,
): ReadonlyArray<string> {
  const from = items.indexOf(activeId);
  const to = items.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return items;
  return arrayMove([...items], from, to);
}

function modelListSegment(items: ReadonlyArray<string>, id: string): ModelListSegment {
  const index = items.indexOf(id);
  const allIndex = items.indexOf(ALL_LABEL_ID);
  if (index > items.indexOf(HIDDEN_LABEL_ID)) return "hidden";
  return allIndex >= 0 && index < allIndex ? "favorites" : "enabled";
}

export interface ModelListDrop {
  /** Sortable ids in display order, labels included. */
  readonly items: ReadonlyArray<string>;
  readonly activeId: string;
  readonly overId: string;
  readonly favoriteModels: ReadonlyArray<string>;
  readonly hiddenModels: ReadonlyArray<string>;
  readonly customSlugs: ReadonlySet<string>;
}

/**
 * Preferences after a drop, or null when it changes nothing or would hide a custom model.
 * Entries for slugs not in the list are kept, as is the hidden flag of a favorite.
 */
export function resolveModelListDrop(input: ModelListDrop): {
  readonly modelOrder: string[];
  readonly favoriteModels: string[];
  readonly hiddenModels: string[];
} | null {
  const moved = moveModelListItem(input.items, input.activeId, input.overId);
  if (moved === input.items) return null;
  const modelOrder = moved.filter((id) => !isMarkerId(id));
  const inSegment = (segment: ModelListSegment) =>
    modelOrder.filter((slug) => modelListSegment(moved, slug) === segment);
  const hidden = inSegment("hidden");
  if (hidden.some((slug) => input.customSlugs.has(slug))) return null;

  const listed = new Set(modelOrder);
  const enabled = new Set(inSegment("enabled"));
  return {
    modelOrder,
    favoriteModels: [
      ...input.favoriteModels.filter((slug) => !listed.has(slug)),
      ...inSegment("favorites"),
    ],
    hiddenModels: [
      ...new Set([...input.hiddenModels.filter((slug) => !enabled.has(slug)), ...hidden]),
    ],
  };
}

/** The sortable flow of the `shown` rows. An empty group of `all` rows gets a slot to drop on. */
export function modelListItems(
  shown: ReadonlyArray<ListedModel>,
  all: ReadonlyArray<ListedModel>,
): string[] {
  const slugs = (group: ListedModel["group"]) =>
    shown.flatMap((row) => (row.group === group ? [row.model.slug] : []));
  const has = (group: ListedModel["group"]) => all.some((row) => row.group === group);
  return [
    ...slugs("favorite"),
    ...(has("favorite") ? [ALL_LABEL_ID] : []),
    ...slugs("visible"),
    ...(has("favorite") || has("visible") ? [] : [ENABLED_SLOT_ID]),
    HIDDEN_LABEL_ID,
    ...slugs("hidden"),
    ...(has("hidden") ? [] : [HIDDEN_SLOT_ID]),
  ];
}

interface ProviderModelsSectionProps {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind | null;
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly customModels: ReadonlyArray<CustomModelDefinition>;
  readonly canManageCustomModels: boolean;
  readonly canWritePreferences?: boolean;
  readonly hiddenModels: ReadonlyArray<string>;
  readonly favoriteModels: ReadonlyArray<string>;
  readonly modelOrder: ReadonlyArray<string>;
  /** Resolves true once the custom models are saved. */
  readonly onChange: (next: ReadonlyArray<CustomModelDefinition>) => Promise<boolean>;
  /**
   * Hidden models and order are stored together and a drop can change both, so they are always
   * one write. May resolve false when it was not saved, so no success is announced.
   */
  readonly onModelPreferencesChange: (next: {
    readonly hiddenModels: ReadonlyArray<string>;
    readonly modelOrder: ReadonlyArray<string>;
  }) => void | Promise<boolean>;
  readonly onFavoriteModelsChange: (next: ReadonlyArray<string>) => void;
  readonly onToggleFavorite: (model: string) => void;
}

// Only the grip handle starts a drag so the star, switch, and edit controls
// on the row keep working as plain clicks.
type ModelDragHandle = Pick<
  ReturnType<typeof useSortable>,
  "attributes" | "listeners" | "setActivatorNodeRef"
>;

function SortableModelRow(props: {
  readonly slug: string;
  readonly children: (handle: ModelDragHandle) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.slug });
  // The DragOverlay carries the lifted copy and animates it into the new
  // slot on drop; the source row only holds the space.
  return (
    <div
      ref={setNodeRef}
      style={{ transform: DndCSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "opacity-0")}
    >
      {props.children({ attributes, listeners, setActivatorNodeRef })}
    </div>
  );
}

// Takes the handle's parts as separate props: the compiler reads an object whose member goes to
// `ref` as a ref itself, and would skip the whole row.
function ModelDragGrip({
  attributes,
  listeners,
  setActivatorNodeRef,
  label,
}: ModelDragHandle & { readonly label: string }) {
  return (
    <Button
      ref={setActivatorNodeRef}
      size="icon-xs"
      variant="ghost-muted"
      {...attributes}
      {...listeners}
      aria-label={label}
      className="cursor-grab touch-none active:cursor-grabbing"
    >
      <GripVerticalIcon />
    </Button>
  );
}

// Group labels and empty-segment slots take part in the sortable flow so
// rows can shift around them; they cannot be picked up.
function SortableMarker(props: {
  readonly id: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const { setNodeRef, transform, transition } = useSortable({
    id: props.id,
    disabled: { draggable: true },
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: DndCSS.Translate.toString(transform), transition }}
      className={props.className}
    >
      {props.children}
    </div>
  );
}

// Integer line height: half a pixel of overflow makes dnd-kit's auto-scroll flash a scrollbar.
const groupLabelClassName = (first: boolean, isDropTarget = false) =>
  cn(
    "px-2 pb-1 text-xs leading-4 text-muted-foreground",
    first ? "pt-1" : "pt-4",
    isDropTarget && "text-primary",
  );

const emptySlotClassName = (isDropTarget: boolean) =>
  cn(
    "mx-2 flex min-h-8 items-center justify-center rounded-md border border-dashed border-foreground/15 px-2 text-center text-xs text-muted-foreground",
    isDropTarget && "border-primary/40 bg-primary/5 text-primary",
  );

export function ProviderModelsSection({
  instanceId,
  driverKind,
  models,
  customModels,
  canManageCustomModels,
  canWritePreferences = true,
  hiddenModels,
  favoriteModels,
  modelOrder,
  onChange,
  onModelPreferencesChange,
  onFavoriteModelsChange,
  onToggleFavorite,
}: ProviderModelsSectionProps) {
  const gt = useGT();
  const m = useMessages();
  const [input, setInput] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const addAttemptRef = useRef(0);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const inputId = useId();
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const editAttemptRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollToSlugRef = useRef<string | null>(null);
  const addFormRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // A row that was just moved or unstarred stays on screen even if it lands below the fold.
  const [keptSlugs, setKeptSlugs] = useState(NO_SLUGS);
  // Groups are the hidden state itself, since a drop rewrites it from them, so a toggled row
  // moves to its new group at once instead of holding its old placement.
  const listing = listProviderModels(
    { models, hiddenModels, favoriteModels, modelOrder },
    NO_HELD_PLACEMENTS,
    filter,
  );
  const {
    rows,
    shown,
    favoriteCount,
    flagMissingReasoning,
    filterable: showFilter,
    filtering: isFiltering,
  } = listing;
  const bulk = bulkHideModels(listing);
  const folded = foldProviderModels(shown, keptSlugs);
  const canFold = folded.length < shown.length;
  const visibleRows = showAll ? shown : folded;
  // Reordering a filtered view would be ambiguous, so it is a plain list.
  const canDrag = canWritePreferences && !isFiltering && rows.length > 0;
  // A drop is resolved on the whole list, so folded rows keep their place in the saved order.
  const allItems = modelListItems(rows, rows);
  // dnd-kit keys its layout animations on the identity of the sortable ids array.
  const sortableIds = modelListItems(visibleRows, rows);

  // The segment the lifted row would land in, so the target can highlight
  // and the overlay can preview the row's resulting state.
  const [drag, setDrag] = useState<{
    readonly activeId: string;
    readonly target: ModelListSegment;
  } | null>(null);
  const dropTarget = drag?.target ?? null;
  const draggedRow = drag && rows.find((row) => row.model.slug === drag.activeId);
  const trackDrag = (event: DragStartEvent | DragOverEvent) => {
    const activeId = String(event.active.id);
    const overId = "over" in event && event.over ? String(event.over.id) : activeId;
    setDrag({
      activeId,
      target: modelListSegment(moveModelListItem(allItems, activeId, overId), activeId),
    });
  };
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // An empty slot stays put while the rows around it shift, so it reads as
  // the place the row will land instead of opening a second gap.
  const dndSortingStrategy: SortingStrategy = (args) => {
    const overId = sortableIds[args.overIndex];
    if (
      args.index === args.overIndex &&
      (overId === ENABLED_SLOT_ID || overId === HIDDEN_SLOT_ID)
    ) {
      return null;
    }
    return verticalListSortingStrategy(args);
  };
  const customSlugs = new Set(customModels.map((entry) => entry.slug));
  // Custom models are always shown in the picker, so the gap never opens in the hidden segment
  // for one. An empty hidden segment's slot is its only target, so its label does not steal the hover.
  const dndCollisionDetection: CollisionDetection = (args) => {
    const excluded = new Set<string>(sortableIds.includes(HIDDEN_SLOT_ID) ? [HIDDEN_LABEL_ID] : []);
    if (customSlugs.has(String(args.active.id))) {
      for (const id of sortableIds.slice(sortableIds.indexOf(HIDDEN_LABEL_ID))) excluded.add(id);
    }
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (container) => !excluded.has(String(container.id)),
      ),
    });
  };

  // An added model lands in a later commit, so each commit looks for the pending row.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the pending model's DOM row into view once a later commit renders it
  useEffect(() => {
    const slug = scrollToSlugRef.current;
    if (slug === null) return;
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-model-slug="${CSS.escape(slug)}"]`,
    );
    if (!row) return;
    scrollToSlugRef.current = null;
    row.scrollIntoView({ block: "nearest" });
  });

  // Not from the listing: the editor's option-array cache needs it derived after the effect.
  const builtInModels = models.filter((model) => !model.isCustom);
  const canAddModels = canManageCustomModels && supportsCustomModels(driverKind);

  const keepOnScreen = (slug: string) =>
    setKeptSlugs((current) => (current.has(slug) ? current : new Set(current).add(slug)));

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDrag(null);
    if (!canWritePreferences || !over) return;
    const slug = String(active.id);
    const result = resolveModelListDrop({
      items: allItems,
      activeId: slug,
      overId: String(over.id),
      favoriteModels,
      hiddenModels,
      customSlugs,
    });
    if (!result) return;
    keepOnScreen(slug);
    void onModelPreferencesChange({
      hiddenModels: result.hiddenModels,
      modelOrder: result.modelOrder,
    });
    if (result.favoriteModels.includes(slug) !== favoriteModels.includes(slug)) {
      onFavoriteModelsChange(result.favoriteModels);
    }
  };

  // Stable because Undo runs later and must act on the lists as they are by then.
  const setModelsHidden = useStableCallback((slugs: ReadonlyArray<string>, hide: boolean) => {
    const changed = new Set(slugs);
    const others = hiddenModels.filter((model) => !changed.has(model));
    return onModelPreferencesChange({
      hiddenModels: hide ? [...others, ...slugs] : others,
      modelOrder,
    });
  });

  const closeAdd = () => {
    if (addFormRef.current?.contains(document.activeElement)) {
      addButtonRef.current?.focus({ preventScroll: true });
    }
    setInput("");
    setError(null);
    setIsAdding(false);
  };

  const handleAdd = async () => {
    if (!canAddModels || isSaving) return;
    const normalized = input.trim();
    const problem = customModelSlugProblem(normalized, models, customModels, m);
    if (problem !== null) {
      setError(problem);
      return;
    }

    addAttemptRef.current += 1;
    const attempt = addAttemptRef.current;
    setIsSaving(true);
    const saved = await onChange([
      ...customModels,
      { slug: normalized, name: normalized, capabilities: null },
    ]);
    setIsSaving(false);
    // Cancel bumps the attempt, so a late save cannot close the draft opened after it.
    if (!saved || attempt !== addAttemptRef.current) return;
    scrollToSlugRef.current = normalized;
    setFilter("");
    closeAdd();
  };

  const cancelAdd = () => {
    addAttemptRef.current += 1;
    closeAdd();
  };

  // Stable because both run after an await and must act on the lists as they are by then.
  const forgetModel = useStableCallback((slug: string) => {
    if (!canWritePreferences) return;
    if (modelOrder.includes(slug)) {
      void onModelPreferencesChange({
        hiddenModels,
        modelOrder: modelOrder.filter((model) => model !== slug),
      });
    }
    if (favoriteModels.includes(slug)) {
      onFavoriteModelsChange(favoriteModels.filter((model) => model !== slug));
    }
  });
  const removeModel = useStableCallback(async (slug: string) => {
    if (!canManageCustomModels) return;
    if (editingSlug === slug) {
      editAttemptRef.current += 1;
      setEditingSlug(null);
    }
    if (await onChange(customModels.filter((entry) => entry.slug !== slug))) forgetModel(slug);
  });

  const handleRemove = async (slug: string) => {
    const name = customModels.find((entry) => entry.slug === slug)?.name ?? slug;
    const question = gt`Remove ${{ name }}?`;
    const consequence = gt`This also removes its options, favorite and place in the list.`;
    const confirmed = await ensureLocalApi().dialogs.confirm(`${question}\n${consequence}`, {
      variant: "destructive",
    });
    if (confirmed) await removeModel(slug);
  };

  const handleBulk = async () => {
    const { hidden, slugs } = bulk;
    const count = slugs.length;
    setIsBulkSaving(true);
    const saved = await setModelsHidden(slugs, hidden);
    setIsBulkSaving(false);
    if (saved === false) return;
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "success",
        title: hidden
          ? gt`${plural({ count }, { one: part`${{ count }} model hidden from the model picker`, other: part`${{ count }} models hidden from the model picker` })}`
          : gt`${plural({ count }, { one: part`${{ count }} model shown in the model picker`, other: part`${{ count }} models shown in the model picker` })}`,
        timeout: UNDO_TOAST_MS,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            toastManager.close(toastId);
            void setModelsHidden(slugs, !hidden);
          },
        },
      }),
    );
  };

  const handleSaveEdit = async (next: CustomModelDefinition) => {
    if (!canManageCustomModels) return;
    const attempt = ++editAttemptRef.current;
    const saved = await onChange(
      customModels.map((entry) => (entry.slug === next.slug ? next : entry)),
    );
    if (saved && attempt === editAttemptRef.current) setEditingSlug(null);
  };

  const setHidden = (slug: string, hidden: boolean) => {
    if (!canWritePreferences || hidden === hiddenModels.includes(slug)) return;
    keepOnScreen(slug);
    void setModelsHidden([slug], hidden);
  };

  const handleToggleFavorite = (slug: string) => {
    if (!canWritePreferences) return;
    keepOnScreen(slug);
    onToggleFavorite(slug);
  };

  const handleToggleEdit = useStableCallback((slug: string) => {
    if (!canManageCustomModels) return;
    editAttemptRef.current += 1;
    setEditingSlug((current) => (current === slug ? null : slug));
  });
  const rowHandlers = {
    onToggleFavorite: useStableCallback(handleToggleFavorite),
    onSetHidden: useStableCallback(setHidden),
    onToggleEdit: handleToggleEdit,
    onRemove: useStableCallback(handleRemove),
  };

  const count = bulk.slugs.length;
  const bulkLabel = isFiltering
    ? bulk.hidden
      ? gt`${plural({ count }, { one: part`Hide ${{ count }} match`, other: part`Hide ${{ count }} matches` })}`
      : gt`${plural({ count }, { one: part`Show ${{ count }} match`, other: part`Show ${{ count }} matches` })}`
    : bulk.hidden
      ? gt`Hide all`
      : gt`Show all`;

  const groupLabel = (group: ListedModel["group"] | undefined) =>
    group === "hidden"
      ? gt`Hidden from picker`
      : favoriteCount === 0
        ? null
        : group === "favorite"
          ? gt`Favorites`
          : gt({ context: "group of all visible models" })`All`;

  const bulkButton =
    canWritePreferences && builtInModels.length > 1 && count > 0 ? (
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={isBulkSaving}
        onClick={() => void handleBulk()}
      >
        {isBulkSaving ? <Spinner aria-hidden /> : null}
        {bulkLabel}
      </Button>
    ) : null;

  // `preview` shows the state the row will have when dropped in that segment. A favorite can
  // still be hidden, and its switch says so even though it sits among favorites.
  const renderRow = (
    { model, group, hidden }: ListedModel,
    dragHandle: ModelDragHandle | "overlay" | null,
    preview: ModelListSegment | null = null,
  ) => (
    <ProviderModelRow
      model={model}
      isHidden={preview === "hidden" || (preview !== "enabled" && hidden)}
      isFavorite={preview === null ? group === "favorite" : preview === "favorites"}
      dragHandle={dragHandle}
      hasMenuColumn={customModels.length > 0}
      flagMissingReasoning={flagMissingReasoning}
      canWritePreferences={canWritePreferences}
      canManageCustomModels={canManageCustomModels}
      {...rowHandlers}
    />
  );

  const renderEditor = (model: ServerProviderModel) => {
    const editingEntry =
      canManageCustomModels && model.isCustom && editingSlug === model.slug
        ? customModels.find((entry) => entry.slug === model.slug)
        : undefined;
    return editingEntry ? (
      <CustomModelEditor
        instanceId={instanceId}
        driverKind={driverKind}
        entry={editingEntry}
        builtInModels={builtInModels}
        onSave={handleSaveEdit}
        onDraftChange={() => {
          editAttemptRef.current += 1;
        }}
        onCancel={() => {
          editAttemptRef.current += 1;
          setEditingSlug(null);
        }}
      />
    ) : null;
  };

  // The editor sits inside the sortable node so the gap it opens is measured.
  const renderSortableRows = (group: ListedModel["group"]) =>
    visibleRows
      .filter((row) => row.group === group)
      .map((row) => (
        <SortableModelRow key={`${instanceId}:${row.model.slug}`} slug={row.model.slug}>
          {(handle) => (
            <>
              {renderRow(row, handle)}
              {renderEditor(row.model)}
            </>
          )}
        </SortableModelRow>
      ));

  return (
    <SettingsSection
      title={gt`Models`}
      description={
        rows.length === 0 ? (
          <T>No models yet. They appear here once this provider is set up.</T>
        ) : !canWritePreferences ? (
          <T>This connection lacks permission to change settings on the selected environment.</T>
        ) : builtInModels.length > 0 ? (
          <T>Turn a model off to hide it from the model picker.</T>
        ) : null
      }
      headerAction={
        <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
          {showFilter ? null : bulkButton}
          {canAddModels ? (
            <Button
              ref={addButtonRef}
              type="button"
              size="xs-multiline"
              variant="outline"
              className="max-w-full"
              aria-expanded={isAdding}
              onClick={() => {
                if (isAdding) addFormRef.current?.querySelector("input")?.focus();
                else setIsAdding(true);
              }}
            >
              <PlusIcon />
              <T>Add custom model</T>
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="@container/models flex flex-col gap-2 px-3 pb-3 sm:px-4">
        {canAddModels && isAdding ? (
          <div
            ref={addFormRef}
            className="flex flex-col gap-3 rounded-md border border-border bg-muted/20 p-3"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor={inputId} className="text-xs text-muted-foreground">
                <T>Model ID</T>
              </label>
              <Input
                id={inputId}
                aria-invalid={error !== null}
                aria-describedby={error ? errorId : undefined}
                size="sm"
                className="@min-[32rem]/models:w-96"
                autoFocus
                readOnly={isSaving}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelAdd();
                    return;
                  }
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void handleAdd();
                }}
                placeholder={customModelPlaceholder(driverKind)}
                spellCheck={false}
              />
              {error ? (
                <p id={errorId} role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={isSaving} onClick={() => void handleAdd()}>
                {isSaving ? <Spinner aria-hidden /> : null}
                {gt({ context: "verb, adds a custom model" })`Add`}
              </Button>
              <Button size="sm" variant="ghost" onClick={cancelAdd}>
                <T>Cancel</T>
              </Button>
            </div>
          </div>
        ) : null}

        {showFilter ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full @min-[28rem]/models:w-56">
              <Input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key !== "Escape" ||
                    event.nativeEvent.isComposing ||
                    event.keyCode === 229
                  )
                    return;
                  if (!filter && !event.repeat) return;
                  event.stopPropagation();
                  setFilter("");
                }}
                placeholder={gt`Filter models`}
                size="sm"
                spellCheck={false}
                aria-label={gt`Filter models`}
              />
            </div>
            <span className="text-xs text-muted-foreground">
              {providerModelCounts(models, listing, m)}
            </span>
            {bulkButton ? <div className="ms-auto flex">{bulkButton}</div> : null}
          </div>
        ) : null}

        {isFiltering && shown.length === 0 ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">
              <T>No models match.</T>
            </p>
            <Button size="sm" variant="outline" onClick={() => setFilter("")}>
              <T>Clear filter</T>
            </Button>
          </div>
        ) : null}

        <div ref={listRef} className="-mx-2">
          {canDrag ? (
            <DndContext
              sensors={dndSensors}
              collisionDetection={dndCollisionDetection}
              modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
              onDragStart={trackDrag}
              onDragOver={trackDrag}
              onDragEnd={handleDragEnd}
              onDragCancel={() => setDrag(null)}
            >
              <SortableContext items={sortableIds} strategy={dndSortingStrategy}>
                {favoriteCount > 0 ? (
                  <>
                    <div className={groupLabelClassName(true, dropTarget === "favorites")}>
                      {groupLabel("favorite")}
                    </div>
                    {renderSortableRows("favorite")}
                    <SortableMarker
                      id={ALL_LABEL_ID}
                      className={groupLabelClassName(false, dropTarget === "enabled")}
                    >
                      {groupLabel("visible")}
                    </SortableMarker>
                  </>
                ) : null}
                {renderSortableRows("visible")}
                {sortableIds.includes(ENABLED_SLOT_ID) ? (
                  <SortableMarker
                    id={ENABLED_SLOT_ID}
                    className={emptySlotClassName(dropTarget === "enabled")}
                  >
                    <T>Drop models here to show them in the picker</T>
                  </SortableMarker>
                ) : null}
                <SortableMarker
                  id={HIDDEN_LABEL_ID}
                  className={groupLabelClassName(false, dropTarget === "hidden")}
                >
                  {groupLabel("hidden")}
                </SortableMarker>
                {renderSortableRows("hidden")}
                {sortableIds.includes(HIDDEN_SLOT_ID) ? (
                  <SortableMarker
                    id={HIDDEN_SLOT_ID}
                    className={emptySlotClassName(dropTarget === "hidden")}
                  >
                    <T>Drop models here to hide them from the picker</T>
                  </SortableMarker>
                ) : null}
              </SortableContext>
              {/* In the body: a containing block around the list would offset a fixed overlay. */}
              {createPortal(
                <DragOverlay>
                  {draggedRow ? (
                    <div className="@container/models rounded-md border border-primary/30 bg-popover shadow-lg">
                      {renderRow(draggedRow, "overlay", dropTarget)}
                    </div>
                  ) : null}
                </DragOverlay>,
                document.body,
              )}
            </DndContext>
          ) : (
            visibleRows.map((row, index) => {
              const label =
                index === 0 || visibleRows[index - 1]?.group !== row.group
                  ? groupLabel(row.group)
                  : null;
              return (
                <div key={`${instanceId}:${row.model.slug}`}>
                  {label === null ? null : (
                    <div className={groupLabelClassName(index === 0)}>{label}</div>
                  )}
                  {renderRow(row, null)}
                  {renderEditor(row.model)}
                </div>
              );
            })
          )}
        </div>

        {canFold ? (
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            aria-expanded={showAll}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll
              ? gt`Show less`
              : isFiltering
                ? gt`Show all ${{ count: shown.length }} matches`
                : gt`Show all ${{ count: shown.length }} models`}
          </Button>
        ) : null}
      </div>
    </SettingsSection>
  );
}

/** Whether the ID only repeats the name: "Claude Opus 5.6" and "claude-opus-5-6". */
function slugRepeatsName({ name, slug }: ServerProviderModel) {
  const fold = (text: string) => text.toLowerCase().replaceAll(/[\s._-]+/g, "-");
  return fold(name) === fold(slug);
}

const REVEALED_ON_ROW =
  "opacity-0 group-hover/model:opacity-100 group-has-[:focus-visible]/model:opacity-100 pointer-coarse:opacity-100";

const ProviderModelRow = memo(function ProviderModelRow({
  model,
  isHidden,
  isFavorite,
  dragHandle,
  hasMenuColumn,
  flagMissingReasoning,
  canWritePreferences,
  canManageCustomModels,
  onToggleFavorite,
  onSetHidden,
  onToggleEdit,
  onRemove,
}: {
  readonly model: ServerProviderModel;
  readonly isHidden: boolean;
  readonly isFavorite: boolean;
  /** The sortable activator, an inert grip on the lifted copy, or null where rows can't move. */
  readonly dragHandle: ModelDragHandle | "overlay" | null;
  /** Another row has a menu, so this one keeps the space and the columns line up. */
  readonly hasMenuColumn: boolean;
  readonly flagMissingReasoning: boolean;
  readonly canWritePreferences: boolean;
  readonly canManageCustomModels: boolean;
  readonly onToggleFavorite: (slug: string) => void;
  readonly onSetHidden: (slug: string, hidden: boolean) => void;
  readonly onToggleEdit: (slug: string) => void;
  readonly onRemove: (slug: string) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const capLabels = describeModelCapabilities(model, flagMissingReasoning, m);
  const pickerTooltip = model.isCustom
    ? gt`Custom models are always shown in the picker`
    : isHidden
      ? gt`Hidden from picker`
      : gt`Shown in picker`;

  return (
    <div
      data-model-slug={model.slug}
      className="group/model flex min-h-8 items-center gap-1 @min-[28rem]/models:gap-2 rounded-md px-2 py-0.5 transition-colors hover:bg-muted/30 pointer-coarse:min-h-11"
    >
      <SharedTooltipTrigger
        render={
          <span
            tabIndex={0}
            className="flex min-w-0 flex-1 flex-col rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[28rem]/models:flex-row @min-[28rem]/models:items-baseline @min-[28rem]/models:gap-2"
          />
        }
        label={<span className="select-all">{model.slug}</span>}
        variant="code"
        align="start"
        selectable
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            dir="auto"
            className={cn(
              "text-sm [overflow-wrap:anywhere] @min-[28rem]/models:truncate",
              isHidden ? "text-muted-foreground" : "text-foreground/90",
            )}
          >
            {model.name}
          </span>
          {model.isCustom ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {gt({ context: "badge, user-added model" })`custom`}
            </span>
          ) : null}
        </span>
        {/* A narrow row wraps the slug. A wide one cuts it before the name: the tooltip has it. */}
        {slugRepeatsName(model) ? null : (
          <code className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere] @min-[28rem]/models:shrink-99 @min-[28rem]/models:truncate">
            {model.slug}
          </code>
        )}
        {capLabels.length > 0 ? (
          <span className="hidden shrink-0 text-xs text-muted-foreground @min-[28rem]/models:inline">
            {capLabels.join(" · ")}
          </span>
        ) : null}
      </SharedTooltipTrigger>
      {dragHandle === "overlay" ? (
        <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground sm:size-6">
          <GripVerticalIcon className="size-4" />
        </span>
      ) : dragHandle ? (
        <span className={cn("flex shrink-0", REVEALED_ON_ROW)}>
          <ModelDragGrip
            attributes={dragHandle.attributes}
            listeners={dragHandle.listeners}
            setActivatorNodeRef={dragHandle.setActivatorNodeRef}
            label={gt`Drag to reorder ${{ name: model.name }}`}
          />
        </span>
      ) : null}
      {model.isCustom && canManageCustomModels ? (
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`More actions for ${{ name: model.name }}`}
                  />
                }
              />
            }
            label={gt`More actions`}
          >
            <MoreVertical />
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => onToggleEdit(model.slug)}>
              <T>Edit name and options</T>
            </MenuItem>
            <MenuItem variant="destructive" onClick={() => void onRemove(model.slug)}>
              {gt({ context: "verb, removes a custom model" })`Remove`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : hasMenuColumn && canManageCustomModels ? (
        <span aria-hidden className="hidden size-8 shrink-0 sm:size-7 @min-[28rem]/models:block" />
      ) : null}
      <span
        className={cn(
          "flex shrink-0",
          !isFavorite && (canWritePreferences ? REVEALED_ON_ROW : "invisible"),
        )}
      >
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={!canWritePreferences}
              onClick={() => onToggleFavorite(model.slug)}
              aria-label={
                isFavorite
                  ? gt`Remove ${{ name: model.name }} from favorites`
                  : gt`Add ${{ name: model.name }} to favorites`
              }
            />
          }
          label={isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
        >
          <StarIcon className={cn(isFavorite && "fill-current text-warning")} />
        </SharedTooltipTrigger>
      </span>
      {/* Disabled switches receive no pointer events; wrap the tooltip trigger. */}
      <SharedTooltipTrigger
        render={<span className="flex shrink-0 items-center" />}
        label={pickerTooltip}
      >
        <Switch
          size="sm"
          checked={!isHidden}
          disabled={!canWritePreferences || model.isCustom}
          onCheckedChange={(checked) => onSetHidden(model.slug, !checked)}
          aria-label={gt`Show ${{ name: model.name }} in the model picker`}
        />
      </SharedTooltipTrigger>
    </div>
  );
});
