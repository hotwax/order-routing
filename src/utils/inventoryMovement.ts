import {
  cartOutline,
  swapHorizontalOutline,
  fileTrayFullOutline,
  returnDownBackOutline,
  clipboardOutline,
  repeatOutline,
  downloadOutline,
  createOutline,
  pencilOutline,
  cubeOutline
} from "ionicons/icons";
import { buildAppUrl } from "@common";

/**
 * Decodes a raw InventoryItemDetail row (from the inventory-history endpoint,
 * oms/products/{productId}/facilities/{facilityId}/inventoryDetail) into a classified "movement"
 * that explains WHICH record impacted inventory — a sales order reservation/shipment, a transfer
 * order, a purchase receipt, a return, a cycle-count variance, an item rollover, the initial
 * receipt, or a manual adjustment.
 *
 * The raw row only carries reference ids (orderId, physicalInventoryId, returnId, …) plus the
 * ATP/QOH/accounting deltas. Order *type* (sales vs transfer vs purchase) is not on the row, so the
 * caller resolves orderId → OrderSummary first (see orderRoutingStore.fetchOrderSummaries) and
 * passes the map in as context. reasonEnumId descriptions include ledger operations and historical variance causes.
 */

export type MovementTypeKey =
  | "SALES_ORDER"
  | "TRANSFER"
  | "PURCHASE"
  | "RETURN"
  | "CYCLE_COUNT"
  | "MANUAL_VARIANCE"
  | "ROLLOVER"
  | "RECEIPT"
  | "ADJUSTMENT";

export interface OrderSummary {
  orderId: string;
  orderName?: string;
  orderTypeId?: string;
  orderStatusId?: string;
  orderStatusDesc?: string;
  orderDate?: string | number;
  customerPartyName?: string;
}

export interface ReturnSummary {
  orderName?: string;
  orderId?: string;
}

export interface MovementContext {
  orderSummaries?: Record<string, OrderSummary>;
  reasonDescById?: Record<string, string>;
  returnSummaries?: Record<string, ReturnSummary>;
}

export interface ClassifiedMovement {
  raw: any;
  typeKey: MovementTypeKey;
  label: string;          // translation key for the movement type chip
  icon: string;
  color: string;          // Ionic color name
  referenceLabel: string; // human reference shown in the collapsed header (order name, reason, …)
  order?: OrderSummary;
  reasonDesc?: string;
  link: string | null;    // deep link into the owning app, or null when unavailable
  linkLabel: string;      // translation key for the link button
  searchText: string;     // lowercased haystack used by the order-name/id search box
}

interface TypePresentation {
  label: string;
  icon: string;
  color: string;
  linkLabel: string;
}

// Type chip presentation. `label`/`linkLabel` are translation keys resolved in the component.
const TYPE_PRESENTATION: Record<MovementTypeKey, TypePresentation> = {
  SALES_ORDER: { label: "Sales order", icon: cartOutline, color: "primary", linkLabel: "Open in Order Manager" },
  TRANSFER:    { label: "Transfer order", icon: swapHorizontalOutline, color: "tertiary", linkLabel: "Open in Transfers" },
  PURCHASE:    { label: "Purchase order", icon: fileTrayFullOutline, color: "secondary", linkLabel: "Open in PreOrder" },
  RETURN:      { label: "Return", icon: returnDownBackOutline, color: "warning", linkLabel: "Open in Order Manager" },
  CYCLE_COUNT: { label: "Cycle count", icon: clipboardOutline, color: "medium", linkLabel: "Open in Cycle Count" },
  MANUAL_VARIANCE: { label: "Manual variance", icon: pencilOutline, color: "warning", linkLabel: "" },
  ROLLOVER:    { label: "Rollover", icon: repeatOutline, color: "medium", linkLabel: "" },
  RECEIPT:     { label: "Receipt", icon: downloadOutline, color: "success", linkLabel: "" },
  ADJUSTMENT:  { label: "Adjustment", icon: createOutline, color: "medium", linkLabel: "" }
};

function classifyType(row: any, order?: OrderSummary): MovementTypeKey {
  if (row.physicalInventoryId) {
    // A cycle count applies a variance through a count session (WorkEffort); a manual variance is a
    // person directly logging one. Split them so each row shows the right audit (counted + accepted
    // vs logged-by + reason) and gets its own filter chip. The count-session signal is a workEffortId
    // or the CYCLE_COUNT reason; everything else with a physicalInventoryId is a manual variance.
    if (row.workEffortId || row.reasonEnumId === "CYCLE_COUNT") return "CYCLE_COUNT";
    return "MANUAL_VARIANCE";
  }
  if (row.reasonEnumId === "INV_ROLLOVER") return "ROLLOVER";
  if (row.returnId) return "RETURN";
  if (row.orderId) {
    const type = order?.orderTypeId;
    if (type === "TRANSFER_ORDER") return "TRANSFER";
    if (type === "PURCHASE_ORDER") return "PURCHASE";
    return "SALES_ORDER"; // default for orders, including unresolved/unknown types
  }
  if (row.shipmentId) return "RECEIPT";
  // The row whose detail seq id equals the inventory item id (and carries no other reference) is
  // the original receipt that created the inventory item.
  if (row.inventoryItemDetailSeqId && row.inventoryItemDetailSeqId === row.inventoryItemId) return "RECEIPT";
  return "ADJUSTMENT";
}

// Deep-link a movement into the app that owns its source record, via the Fast Travel registry
// (buildAppUrl returns null when that app has no URL configured for the deployment). Path templates
// follow the standard HotWax app routes; adjust here if an instance differs.
function buildLink(typeKey: MovementTypeKey, row: any): string | null {
  switch (typeKey) {
    case "SALES_ORDER":
      return row.orderId ? buildAppUrl("order-manager", `/orders/${row.orderId}`) : null;
    case "RETURN":
      return row.returnId ? buildAppUrl("order-manager", `/returns/${row.returnId}`) : null;
    case "PURCHASE":
      return row.orderId ? buildAppUrl("preorder", `/purchase-order/${row.orderId}`) : null;
    case "TRANSFER":
      return row.orderId ? buildAppUrl("transfers", `/transfer-order-details/${row.orderId}`) : null;
    case "CYCLE_COUNT":
      return row.physicalInventoryId ? buildAppUrl("cycle-count", `/count/${row.physicalInventoryId}`) : null;
    default:
      return null;
  }
}

function buildReferenceLabel(typeKey: MovementTypeKey, row: any, order?: OrderSummary, reasonDesc?: string, returnSummary?: ReturnSummary): string {
  switch (typeKey) {
    case "SALES_ORDER":
    case "TRANSFER":
    case "PURCHASE":
      return order?.orderName || row.orderId || "-";
    case "RETURN":
      // A return is easier to place by the order it came back from than by its own id, so lead with
      // the order once resolved — falling back to its raw id when the header carries no display
      // name, exactly as order rows do. The returnId stays in searchText and the expanded detail.
      return returnSummary?.orderName || returnSummary?.orderId || row.returnId || "-";
    case "CYCLE_COUNT":
      return reasonDesc || row.reasonEnumId || "Cycle count";
    case "MANUAL_VARIANCE":
      return reasonDesc || row.reasonEnumId || "Manual variance";
    case "ROLLOVER":
      return row.description || reasonDesc || "Rollover";
    case "RECEIPT":
      return row.description || reasonDesc || "Receipt";
    default:
      return row.description || reasonDesc || "Adjustment";
  }
}

export function classifyMovement(row: any, ctx: MovementContext = {}): ClassifiedMovement {
  const order = row.orderId ? ctx.orderSummaries?.[row.orderId] : undefined;
  const reasonDesc = row.reasonEnumId ? ctx.reasonDescById?.[row.reasonEnumId] : undefined;
  const returnSummary = row.returnId ? ctx.returnSummaries?.[row.returnId] : undefined;
  const typeKey = classifyType(row, order);
  const presentation = TYPE_PRESENTATION[typeKey];
  const referenceLabel = buildReferenceLabel(typeKey, row, order, reasonDesc, returnSummary);

  const searchText = [row.orderId, order?.orderName, row.returnId, returnSummary?.orderName, returnSummary?.orderId, row.physicalInventoryId, referenceLabel]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return {
    raw: row,
    typeKey,
    label: presentation.label,
    icon: presentation.icon,
    color: presentation.color,
    referenceLabel,
    order,
    reasonDesc,
    link: buildLink(typeKey, row),
    linkLabel: presentation.linkLabel,
    searchText
  };
}

// Stable order for the type-filter chips, used by the component to build "present types" options.
export const MOVEMENT_TYPE_ORDER: MovementTypeKey[] = [
  "SALES_ORDER",
  "TRANSFER",
  "PURCHASE",
  "RETURN",
  "CYCLE_COUNT",
  "MANUAL_VARIANCE",
  "ROLLOVER",
  "RECEIPT",
  "ADJUSTMENT"
];

export function movementTypeLabel(typeKey: MovementTypeKey): string {
  return TYPE_PRESENTATION[typeKey].label;
}

export function movementTypeIcon(typeKey: MovementTypeKey): string {
  return TYPE_PRESENTATION[typeKey].icon;
}

export function movementTypeColor(typeKey: MovementTypeKey): string {
  return TYPE_PRESENTATION[typeKey].color;
}

export { cubeOutline };

export interface MovementBalance {
  atp: number | null;
  qoh: number | null;
}

function toFiniteOrNull(value: any): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);

  return Number.isFinite(n) ? n : null;
}

function balanceAfter(last: any, diff: any): number | null {
  const base = toFiniteOrNull(last);
  if (base === null) return null;

  return base + (toFiniteOrNull(diff) ?? 0);
}

/**
 * Stock balance a movement left behind.
 *
 * The scoped history endpoint (products/{productId}/facilities/{facilityId}/inventoryDetail)
 * returns lastQuantityOnHand / lastAvailableToPromise — the balance immediately *before* the
 * movement — so the resulting balance is that figure plus the row's diff. These are the backend's
 * own numbers rather than a reconstruction, which matters because the deltas alone do not form a
 * continuous chain: a row can end at -1 while the next reports a prior balance of 0, so summing
 * diffs drifts away from the truth.
 *
 * Do not substitute quantityOnHandTotal / availableToPromiseTotal. Those come from the parent
 * InventoryItem and are identical on every row (the item's *current* total), not a per-row balance.
 *
 * Issue #469 pulled an earlier version of this display because it invented the balance from a fake
 * 0 baseline back when the older oms/inventoryItem/detail endpoint omitted these keys. That is why
 * a missing `last` yields null here instead of falling back to 0: an unknown balance is omitted,
 * never fabricated.
 */
export function movementBalance(row: any): MovementBalance {
  return {
    atp: balanceAfter(row?.lastAvailableToPromise, row?.availableToPromiseDiff),
    qoh: balanceAfter(row?.lastQuantityOnHand, row?.quantityOnHandDiff)
  };
}
