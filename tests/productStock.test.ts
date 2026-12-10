import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.fn();
const hasError = vi.fn(() => false);

vi.mock("@common", () => ({
  api: (...args: any[]) => api(...args),
  commonUtil: { hasError: (...args: any[]) => (hasError as any)(...args) },
  logger: { error: vi.fn() },
  useSolrSearch: () => ({ runSolrQuery: vi.fn() }),
}));

import { productStore } from "../src/store/product";

const shipGroup = [
  { productId: "P1", facilityId: "STORE_1" },
  { productId: "P2", facilityId: "STORE_1" },
  { productId: "P1", facilityId: "STORE_1" },
];

describe("productStore.fetchStock", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    api.mockReset();
    hasError.mockReset();
    hasError.mockReturnValue(false);
  });

  it("reads the ship group's stock from oms/productFacilities/inventory in one request", async () => {
    api.mockResolvedValue({ data: [{ productId: "P1", facilityId: "STORE_1", availableToPromise: 4, quantityOnHand: 6 }] });
    const store = productStore();

    await store.fetchStock(shipGroup);

    expect(api).toHaveBeenCalledTimes(1);
    const config = api.mock.calls[0][0];
    expect(config.url).toBe("oms/productFacilities/inventory");
    expect(config.method).toBe("GET");
    expect(config.baseURL).toBeUndefined();
    expect(config.params).toEqual({ facilityId: "STORE_1", productId: "P1,P2", productId_op: "in", pageSize: 2, pageIndex: 0 });
    expect(store.getProductStock("P1", "STORE_1")).toEqual({ availableToPromiseTotal: 4, quantityOnHandTotal: 6 });
    // A product with no ProductFacility row at the facility has no stock there
    expect(store.getProductStock("P2", "STORE_1")).toEqual({ availableToPromiseTotal: 0, quantityOnHandTotal: 0 });
  });

  it("only requests products whose stock at the facility is not already loaded", async () => {
    api.mockResolvedValue({ data: [{ productId: "P1", availableToPromise: 1, quantityOnHand: 1 }] });
    const store = productStore();
    await store.fetchStock([{ productId: "P1", facilityId: "STORE_1" }]);

    api.mockResolvedValue({ data: [{ productId: "P2", availableToPromise: 2, quantityOnHand: 3 }] });
    await store.fetchStock(shipGroup);

    expect(api).toHaveBeenCalledTimes(2);
    expect(api.mock.calls[1][0].params.productId).toBe("P2");
    expect(store.getProductStock("P1", "STORE_1")).toEqual({ availableToPromiseTotal: 1, quantityOnHandTotal: 1 });

    await store.fetchStock(shipGroup);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("keeps stock at other facilities for the same product", async () => {
    api.mockResolvedValueOnce({ data: [{ productId: "P1", availableToPromise: 1, quantityOnHand: 1 }] });
    api.mockResolvedValueOnce({ data: [{ productId: "P1", availableToPromise: 9, quantityOnHand: 9 }] });
    const store = productStore();

    await store.fetchStock([{ productId: "P1", facilityId: "STORE_1" }]);
    await store.fetchStock([{ productId: "P1", facilityId: "STORE_2" }]);

    expect(store.getProductStock("P1", "STORE_1")).toEqual({ availableToPromiseTotal: 1, quantityOnHandTotal: 1 });
    expect(store.getProductStock("P1", "STORE_2")).toEqual({ availableToPromiseTotal: 9, quantityOnHandTotal: 9 });
  });

  it("caches nothing when the request fails, so the next call retries", async () => {
    api.mockRejectedValueOnce(new Error("network"));
    const store = productStore();

    await store.fetchStock([{ productId: "P1", facilityId: "STORE_1" }]);
    expect(store.getProductStock("P1", "STORE_1")).toEqual({});

    api.mockResolvedValueOnce({ data: [{ productId: "P1", availableToPromise: 5, quantityOnHand: 5 }] });
    await store.fetchStock([{ productId: "P1", facilityId: "STORE_1" }]);
    expect(store.getProductStock("P1", "STORE_1")).toEqual({ availableToPromiseTotal: 5, quantityOnHandTotal: 5 });
  });

  it("does nothing for an empty ship group", async () => {
    await productStore().fetchStock([]);
    expect(api).not.toHaveBeenCalled();
  });
});
