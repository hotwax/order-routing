import { beforeEach, describe, expect, it, vi } from "vitest";

const runSolrQuery = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => vi.fn());
const loggerError = vi.hoisted(() => vi.fn());
const currentProductStore = vi.hoisted(() => ({ value: { productStoreId: "SANDBOX_STORE" } as any }));

vi.mock("@common", () => ({
  api,
  commonUtil: { hasError: (response: any) => !!response.data?.errors },
  useSolrSearch: () => ({ runSolrQuery }),
  logger: { error: loggerError },
}));

vi.mock("@/store/atpProductStore", () => ({
  useAtpProductStore: () => ({ currentProductStore: currentProductStore.value }),
}));

import { useProductSearch } from "../src/composables/useProductSearch";

const solr = (docs: any[], numFound = docs.length) => ({ data: { response: { docs, numFound } } });
const grouped = (docs: any[], ngroups = docs.length) => ({ data: { grouped: { groupId: {
  ngroups, matches: docs.length, groups: docs.map((doc) => ({ groupValue: doc.groupId ?? null, doclist: { docs: [doc], numFound: 1 } }))
} } } });

describe("useProductSearch.searchStyles", () => {
  beforeEach(() => {
    api.mockReset();
    runSolrQuery.mockReset();
    loggerError.mockReset();
    currentProductStore.value = { productStoreId: "SANDBOX_STORE" };
  });

  it("quotes and escapes exact product identifiers", async () => {
    runSolrQuery.mockResolvedValue(solr([]));
    await useProductSearch().fetchProductSummaries(["SKU:XS", "A OR B"]);
    expect(runSolrQuery.mock.calls[0][0].json.filter).toContain('productId:("SKU:XS" OR "A OR B")');
  });

  it("keeps the store's configured identifiers during enrichment", async () => {
    runSolrQuery.mockResolvedValueOnce(solr([{ productId: "P1", internalName: "internal", goodIdentifications: ["SKU/ABC"] }]));
    const result = await useProductSearch().fetchProductSummaries(["P1"]);
    expect(result.P1).toMatchObject({ internalName: "internal", goodIdentifications: ["SKU/ABC"] });
  });

  it("paginates distinct styles on the server instead of truncating variant matches", async () => {
    runSolrQuery.mockResolvedValueOnce(grouped([{ productId: "V26", groupId: "S26" }], 250));
    runSolrQuery.mockResolvedValueOnce(solr([{ productId: "S26", productName: "Style 26" }]));
    const result = await useProductSearch().searchStyles("shirt", { pageIndex: 1 });
    expect(runSolrQuery.mock.calls[0][0].json.params).toMatchObject({ rows: 25, start: 25, group: true, "group.field": "groupId", "group.ngroups": true, "group.limit": 1 });
    expect(result).toMatchObject({ styles: [{ productId: "S26" }], total: 250 });
  });

  // A retailer reaches for whatever is on the label — a SKU, a barcode, a bare productId. Restricting
  // the match to isVirtual documents made all of those return nothing, because they only exist on the
  // variant.
  it("matches any product document, not just styles", async () => {
    runSolrQuery.mockResolvedValueOnce(grouped([{ productId: "M107432", groupId: "M107431" }]));
    runSolrQuery.mockResolvedValueOnce(solr([{ productId: "M107431", productName: "CARA T-SHIRT - LIPSTICK HEARTS" }]));

    await useProductSearch().searchStyles("203-321-244244:XS");

    const sent = runSolrQuery.mock.calls[0][0].json;
    expect(sent.filter).toEqual(["docType:PRODUCT", 'productStoreIds:"SANDBOX_STORE"']);
    expect(sent.filter).not.toContain("isVirtual:true");
    expect(sent.params.qf).toContain("sku");
    expect(sent.params.qf).toContain("upc");
    expect(sent.params.qf).toContain("goodIdentifications");
  });

  it("resolves a variant hit to the style that owns it", async () => {
    runSolrQuery.mockResolvedValueOnce(grouped([{ productId: "M107432", groupId: "M107431" }]));
    runSolrQuery.mockResolvedValueOnce(solr([{ productId: "M107431", productName: "CARA T-SHIRT - LIPSTICK HEARTS" }]));

    const { styles } = await useProductSearch().searchStyles("M107432");

    expect(styles).toHaveLength(1);
    expect(styles[0]).toEqual(expect.objectContaining({ productId: "M107431", productName: "CARA T-SHIRT - LIPSTICK HEARTS" }));
  });

  it("collapses many variants of one style into a single row, keeping relevance order", async () => {
    runSolrQuery.mockResolvedValueOnce(grouped([
      { productId: "V1", groupId: "STYLE_B" },
      { productId: "V3", groupId: "STYLE_A" },
    ]));
    runSolrQuery.mockResolvedValueOnce(solr([
      { productId: "STYLE_A", productName: "A" },
      { productId: "STYLE_B", productName: "B" },
    ]));

    const { styles, total } = await useProductSearch().searchStyles("shirt");

    expect(styles.map((s: any) => s.productId)).toEqual(["STYLE_B", "STYLE_A"]);
    expect(total).toBe(2);
  });

  // A style's groupId is its own productId, so a direct style hit needs no special case — but a doc
  // without one must still resolve to itself rather than being dropped.
  it("falls back to the productId when a hit carries no groupId", async () => {
    runSolrQuery.mockResolvedValueOnce(grouped([{ productId: "STYLE_ONLY" }]));
    runSolrQuery.mockResolvedValueOnce(solr([{ productId: "STYLE_ONLY", productName: "Solo" }]));

    const { styles } = await useProductSearch().searchStyles("solo");

    expect(styles.map((s: any) => s.productId)).toEqual(["STYLE_ONLY"]);
  });

  it("lists styles directly when there is no keyword, so paging stays accurate", async () => {
    runSolrQuery.mockResolvedValueOnce(solr([{ productId: "S1" }, { productId: "S2" }], 500));

    const { styles, total } = await useProductSearch().searchStyles("");

    expect(runSolrQuery).toHaveBeenCalledTimes(1);
    expect(runSolrQuery.mock.calls[0][0].json.filter).toEqual(["docType:PRODUCT", "isVirtual:true", 'productStoreIds:"SANDBOX_STORE"']);
    expect(styles).toHaveLength(2);
    expect(total).toBe(500);
  });

  it("exposes search failures so the modal can offer retry", async () => {
    runSolrQuery.mockRejectedValueOnce(new Error("solr down"));

    await expect(useProductSearch().searchStyles("cara")).rejects.toThrow("solr down");
    expect(loggerError).toHaveBeenCalled();
  });

  // Store membership comes from ProductStoreProduct, folded into the index as productStoreIds.
  // Without it the modal offered products belonging to another store entirely.
  describe("store scope", () => {
    it("restricts a keyword search to the selected store", async () => {
      runSolrQuery.mockResolvedValueOnce(solr([]));

      await useProductSearch().searchStyles("MH09");

      expect(runSolrQuery.mock.calls[0][0].json.filter).toEqual(["docType:PRODUCT", 'productStoreIds:"SANDBOX_STORE"']);
    });

    it("restricts the keyword-less style listing too", async () => {
      runSolrQuery.mockResolvedValueOnce(solr([]));

      await useProductSearch().searchStyles("");

      expect(runSolrQuery.mock.calls[0][0].json.filter).toEqual(["docType:PRODUCT", "isVirtual:true", 'productStoreIds:"SANDBOX_STORE"']);
    });

    it("uses the selected parent's outgoing variant links and filters those products by store", async () => {
      api.mockResolvedValue({ data: { associations: [
        { productId: "US:Style", productIdTo: "US-SKU", productAssocTypeId: "PRODUCT_VARIANT" },
        { productId: "US:Style", productIdTo: "US-SKU", productAssocTypeId: "PRODUCT_VARIANT" },
        { productId: "US:Style", productIdTo: "OUTLET-SKU", productAssocTypeId: "PRODUCT_VARIANT" },
        { productId: "US:Style", productIdTo: "SUBSTITUTE", productAssocTypeId: "PRODUCT_SUBSTITUTE" },
        { productId: "OTHER", productIdTo: "US:Style", productAssocTypeId: "PRODUCT_VARIANT" },
      ] } });
      runSolrQuery.mockResolvedValueOnce(solr([{ productId: "US-SKU", groupId: "OUTLET-STYLE", sku: "SKU-XS" }]));

      const variants = await useProductSearch().fetchVariants("US:Style");

      expect(api).toHaveBeenCalledWith({ url: "oms/products/US%3AStyle/associations", method: "get" });
      expect(runSolrQuery.mock.calls[0][0].json.filter).toEqual([
        "docType:PRODUCT", 'productStoreIds:"SANDBOX_STORE"', 'productId:("OUTLET-SKU" OR "US-SKU")',
      ]);
      expect(variants).toEqual([expect.objectContaining({ productId: "US-SKU", sku: "SKU-XS" })]);
    });

    it("loads a large style in bounded Solr batches", async () => {
      const associations = Array.from({ length: 201 }, (_, i) => ({
        productId: "STYLE", productIdTo: `V${String(i).padStart(3, "0")}`, productAssocTypeId: "PRODUCT_VARIANT",
      }));
      api.mockResolvedValue({ data: { associations } });
      runSolrQuery.mockResolvedValueOnce(solr([])).mockResolvedValueOnce(solr([{ productId: "V200" }]));

      const variants = await useProductSearch().fetchVariants("STYLE");

      expect(api).toHaveBeenCalledTimes(1);
      expect(runSolrQuery).toHaveBeenCalledTimes(2);
      expect(runSolrQuery.mock.calls[1][0].json.filter).toContain('productId:("V200")');
      expect(variants).toEqual([expect.objectContaining({ productId: "V200" })]);
    });

    // Before a store is chosen, scoping on an empty id would match nothing at all, which reads as a
    // broken search rather than an empty store.
    it("adds no clause when no store is selected yet", async () => {
      currentProductStore.value = null;
      runSolrQuery.mockResolvedValueOnce(solr([]));

      await useProductSearch().searchStyles("cara");

      expect(runSolrQuery.mock.calls[0][0].json.filter).toEqual(["docType:PRODUCT"]);
    });
  });
});
